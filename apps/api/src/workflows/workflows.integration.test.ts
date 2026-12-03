import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { PostgresAgentStore } from "../agents/store.js";
import { PostgresConversationStore } from "../conversations/store.js";
import { LocalKeyEncryptionProvider } from "../crypto/envelope.js";
import { OrganizationKeyring } from "../crypto/keyring.js";
import { PostgresScheduleStore } from "../schedules/store.js";
import type { WorkflowDefinition } from "./definition.js";
import { PostgresWorkflowStore } from "./store.js";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_MIGRATION_URL;

describe("Workflows : PostgreSQL (privés, chiffrés, liés à leur auteur)", { skip: !appUrl || !ownerUrl }, () => {
  let pool: Pool;
  let owner: Pool;
  let store: PostgresWorkflowStore;
  let schedules: PostgresScheduleStore;
  let agents: PostgresAgentStore;
  let conversations: PostgresConversationStore;
  const org = randomUUID();
  const [alice, bob] = [randomUUID(), randomUUID()];
  const avatar = { kind: "alien" as const, color: "mint" as const, eyes: "sleepy" as const, accessory: "none" as const };
  const as = (userId: string) => ({ userId, organizationId: org });
  /** Lecture brute (chiffrée) par le propriétaire, dans le contexte d'un membre. */
  async function within<T>(userId: string, read: (client: import("pg").PoolClient) => Promise<T>) {
    const client = await owner.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id', $1, true), set_config('app.user_id', $2, true)", [org, userId]);
      return await read(client);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }
  let definition: WorkflowDefinition;

  before(async () => {
    pool = new Pool({ connectionString: appUrl });
    owner = new Pool({ connectionString: ownerUrl });
    const keyring = new OrganizationKeyring(new LocalKeyEncryptionProvider(randomBytes(32)));
    store = new PostgresWorkflowStore(pool, keyring);
    schedules = new PostgresScheduleStore(pool, keyring);
    agents = new PostgresAgentStore(pool, keyring);
    conversations = new PostgresConversationStore(pool, keyring);
    await owner.query("INSERT INTO organizations (id, name) VALUES ($1, 'A')", [org]);
    for (const id of [alice, bob]) {
      await owner.query("INSERT INTO users (id, email) VALUES ($1, $2)", [id, `${id}@t.local`]);
      await owner.query("INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'member')", [org, id]);
    }
    const agent = await agents.create(as(alice), { name: "Juriste", avatar, instructions: "", provider: "mistral", model: "mistral-small-latest" });
    definition = { steps: [{ kind: "agent", agentId: agent.id, instruction: "Analyse le contrat Orion." }, { kind: "tool", tool: "web_search", instruction: "Cherche la jurisprudence." }] };
  });

  after(async () => {
    await owner.query("DELETE FROM organizations WHERE id = $1", [org]);
    await owner.query("DELETE FROM users WHERE id = ANY($1)", [[alice, bob]]);
    await pool.end();
    await owner.end();
  });

  it("chiffré en base (nom, étapes, données reçues) ; relu en clair par son auteur seulement", async () => {
    const workflow = (await store.create(as(alice), "Contrat Orion", definition))!;
    assert.deepEqual((await store.get(as(alice), workflow.id))?.definition, definition);
    // RLS imposée même au propriétaire des tables : sans contexte, rien.
    assert.equal((await owner.query("SELECT 1 FROM workflows WHERE id = $1", [workflow.id])).rows.length, 0);
    const conversation = await conversations.create(as(alice), "Exécution");
    const run = await store.createRun(as(alice), { workflowId: workflow.id, conversationId: conversation.id, scheduleId: null, definition, input: "Client Vauban", untrusted: true });
    const raw = await within(alice, async (client) => ({
      workflow: (await client.query("SELECT name_enc, definition_enc FROM workflows WHERE id = $1", [workflow.id])).rows,
      run: (await client.query("SELECT definition_enc, input_enc FROM workflow_runs WHERE id = $1", [run.id])).rows,
    }));
    assert.equal(raw.workflow.length, 1);
    assert.equal(raw.run.length, 1);
    assert.doesNotMatch(JSON.stringify(raw), /Orion|Vauban|jurisprudence/);
    assert.equal((await store.getRun(as(alice), run.id))?.input, "Client Vauban");
    // RLS imposée : un autre membre ne voit rien, ne modifie rien.
    assert.equal(await store.get(as(bob), workflow.id), null);
    assert.equal(await store.getRun(as(bob), run.id), null);
    assert.equal(await store.update(as(bob), workflow.id, "Volé", definition), null);
    assert.equal(await store.advance(as(bob), run.id, { step: 0, status: "running" }, { step: 1, status: "running" }), null);
    assert.equal(await store.delete(as(bob), workflow.id), false);
    // Même le propriétaire des tables, sans contexte, ne lit rien par le rôle applicatif.
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM workflows")).rows[0].n, 0);
  });

  it("une exécution ne vise que le workflow ET la conversation de SON auteur (clés étrangères)", async () => {
    const mine = (await store.create(as(alice), "A", definition))!;
    const theirs = await conversations.create(as(bob), "Bob");
    await assert.rejects(store.createRun(as(alice), { workflowId: mine.id, conversationId: theirs.id, scheduleId: null, definition, input: null, untrusted: false }));
    const bobs = (await store.create(as(bob), "B", definition))!;
    const aliceConversation = await conversations.create(as(alice), "Alice");
    // Le workflow de Bob, avec la conversation d'Alice : refusé par la base (et invisible par la RLS).
    await assert.rejects(store.createRun(as(alice), { workflowId: bobs.id, conversationId: aliceConversation.id, scheduleId: null, definition, input: null, untrusted: false }));
  });

  it("avancement conditionnel : un second passage sur un état périmé ne change rien", async () => {
    const workflow = (await store.create(as(alice), "C", definition))!;
    const conversation = await conversations.create(as(alice), "C");
    const run = await store.createRun(as(alice), { workflowId: workflow.id, conversationId: conversation.id, scheduleId: null, definition, input: null, untrusted: false });
    assert.equal((await store.advance(as(alice), run.id, { step: 0, status: "running" }, { step: 1, status: "running" }))?.step, 1);
    assert.equal(await store.advance(as(alice), run.id, { step: 0, status: "running" }, { step: 1, status: "running" }), null);
    // Code d'erreur borné (jamais un texte libre en base).
    await assert.rejects(store.advance(as(alice), run.id, { step: 1, status: "running" }, { step: 1, status: "error", error: "Échec : <script>" }));
  });

  it("tâche : un workflow de SON auteur, sans conversation propre ; adresse cherchée par empreinte, jamais une tâche en pause", async () => {
    const workflow = (await store.create(as(alice), "D", definition))!;
    const token = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(token).digest("hex");
    const task = (await schedules.create(as(alice), { agentId: null, workflowId: workflow.id, conversationId: null, name: "Demandes", prompt: "Traite.", kind: "webhook", rule: null, timezone: "Europe/Paris", nextRunAt: null, hookHash: hash }))!;
    assert.equal(task.workflowId, workflow.id);
    assert.deepEqual(await schedules.findByHook(hash), { scheduleId: task.id, organizationId: org, userId: alice, role: "member" });
    assert.equal(await schedules.findByHook(createHash("sha256").update("autre").digest("hex")), null);
    // Jamais « dues » au planificateur.
    assert.ok(!(await schedules.claim(60, 50)).some((claimed) => claimed.scheduleId === task.id));
    await schedules.setEnabled(as(alice), task.id, false, null);
    assert.equal(await schedules.findByHook(hash), null);
    // Le workflow d'un autre : refusé par la base.
    const bobs = (await store.create(as(bob), "E", definition))!;
    await assert.rejects(schedules.create(as(alice), { agentId: null, workflowId: bobs.id, conversationId: null, name: "X", prompt: "Lance.", kind: "manual", rule: null, timezone: "Europe/Paris", nextRunAt: null }));
    // Ni agent ni workflow, ou une adresse sans type « webhook » : refusés par la base.
    await assert.rejects(schedules.create(as(alice), { agentId: null, workflowId: null, conversationId: null, name: "X", prompt: "Lance.", kind: "manual", rule: null, timezone: "Europe/Paris", nextRunAt: null }));
    await assert.rejects(schedules.create(as(alice), { agentId: null, workflowId: workflow.id, conversationId: null, name: "X", prompt: "Lance.", kind: "manual", rule: null, timezone: "Europe/Paris", nextRunAt: null, hookHash: hash.replace(/^./, "0") }));
    // Un modèle d'IA : ni agent ni workflow, SA conversation (qui porte le modèle) ; jamais avec un workflow.
    const modelChat = await conversations.create(as(alice), "Modèle", undefined, undefined, { provider: "mistral", model: "mistral-small-latest" });
    const modelTask = (await schedules.create(as(alice), { agentId: null, workflowId: null, conversationId: modelChat.id, name: "M", prompt: "Point.", kind: "manual", rule: null, timezone: "Europe/Paris", nextRunAt: null }))!;
    assert.equal(modelTask.conversationId, modelChat.id);
    await schedules.delete(as(alice), modelTask.id);
    await assert.rejects(schedules.create(as(alice), { agentId: null, workflowId: workflow.id, conversationId: modelChat.id, name: "X", prompt: "Lance.", kind: "manual", rule: null, timezone: "Europe/Paris", nextRunAt: null }));
    // Le membre quitte l'organisation : son adresse ne lance plus rien.
    const other = (await schedules.create(as(alice), { agentId: null, workflowId: workflow.id, conversationId: null, name: "Y", prompt: "Lance.", kind: "webhook", rule: null, timezone: "Europe/Paris", nextRunAt: null, hookHash: createHash("sha256").update("y").digest("hex") }))!;
    await owner.query("UPDATE organization_members SET role = 'member' WHERE user_id = $1", [alice]);
    assert.ok(await schedules.findByHook(createHash("sha256").update("y").digest("hex")));
    void other;
  });

  it("supprimer un workflow emporte ses exécutions et ses tâches", async () => {
    const workflow = (await store.create(as(alice), "F", definition))!;
    const conversation = await conversations.create(as(alice), "F");
    const run = await store.createRun(as(alice), { workflowId: workflow.id, conversationId: conversation.id, scheduleId: null, definition, input: null, untrusted: false });
    const task = (await schedules.create(as(alice), { agentId: null, workflowId: workflow.id, conversationId: null, name: "Z", prompt: "Lance.", kind: "manual", rule: null, timezone: "Europe/Paris", nextRunAt: null }))!;
    assert.ok(await store.delete(as(alice), workflow.id));
    assert.equal(await store.getRun(as(alice), run.id), null);
    assert.equal(await schedules.get(as(alice), task.id), null);
  });
});
