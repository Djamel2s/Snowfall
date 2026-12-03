import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { OrganizationKeyring } from "../crypto/keyring.js";
import { withTenant, type TenantContext } from "../db/tenant.js";
import { MAX_WORKFLOWS_PER_USER, readDefinition, type WorkflowDefinition } from "./definition.js";

// Workflows et exécutions : privés à leur auteur (RLS imposée), contenus chiffrés.

export type Workflow = { id: string; name: string; definition: WorkflowDefinition; createdAt: string; updatedAt: string };

export type WorkflowRunStatus = "running" | "waiting" | "done" | "error" | "stopped";
export type WorkflowRun = {
  id: string;
  workflowId: string;
  conversationId: string;
  scheduleId: string | null;
  definition: WorkflowDefinition;
  input: string | null;
  untrusted: boolean;
  /** Prochaine étape à lancer (= nombre d'étapes terminées). */
  step: number;
  status: WorkflowRunStatus;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type WorkflowRunInput = { workflowId: string; conversationId: string; scheduleId: string | null; definition: WorkflowDefinition; input: string | null; untrusted: boolean };

/** Exécutions gardées par personne (les plus anciennes effacées au-delà). */
export const MAX_KEPT_RUNS = 50;

export interface WorkflowStore {
  list(tenant: TenantContext): Promise<Workflow[]>;
  get(tenant: TenantContext, id: string): Promise<Workflow | null>;
  /** null : plafond atteint. */
  create(tenant: TenantContext, name: string, definition: WorkflowDefinition): Promise<Workflow | null>;
  update(tenant: TenantContext, id: string, name: string, definition: WorkflowDefinition): Promise<Workflow | null>;
  delete(tenant: TenantContext, id: string): Promise<boolean>;
  createRun(tenant: TenantContext, input: WorkflowRunInput): Promise<WorkflowRun>;
  getRun(tenant: TenantContext, id: string): Promise<WorkflowRun | null>;
  /** Exécutions récentes (d'un workflow, ou toutes), les plus récentes d'abord. */
  listRuns(tenant: TenantContext, workflowId?: string, limit?: number): Promise<WorkflowRun[]>;
  /** Avancement ; `from` : l'état attendu (null si un autre passage l'a déjà changé). */
  advance(tenant: TenantContext, id: string, from: { step: number; status: WorkflowRunStatus }, to: { step: number; status: WorkflowRunStatus; error?: string | null }): Promise<WorkflowRun | null>;
}

export const workflowAad = (organizationId: string, id: string, field: "name" | "definition") => `workflow:${organizationId}:${id}:${field}`;
export const workflowRunAad = (organizationId: string, id: string, field: "definition" | "input") => `workflow-run:${organizationId}:${id}:${field}`;

type WorkflowRow = { id: string; name_enc: string; definition_enc: string; created_at: Date; updated_at: Date };
type RunRow = {
  id: string;
  workflow_id: string;
  conversation_id: string;
  schedule_id: string | null;
  definition_enc: string;
  input_enc: string | null;
  untrusted: boolean;
  step: number;
  status: WorkflowRunStatus;
  error: string | null;
  created_at: Date;
  updated_at: Date;
};
const RUN_COLUMNS = "id, workflow_id, conversation_id, schedule_id, definition_enc, input_enc, untrusted, step, status, error, created_at, updated_at";

/** Définition déchiffrée illisible : une erreur franche (jamais un workflow à moitié). */
function definitionOf(json: string): WorkflowDefinition {
  const definition = readDefinition(json);
  if (!definition) throw new Error("WORKFLOW_DEFINITION_INVALID");
  return definition;
}

export class PostgresWorkflowStore implements WorkflowStore {
  constructor(
    private readonly pool: Pool,
    private readonly keyring: OrganizationKeyring,
  ) {}

  private async workflowView(client: PoolClient, tenant: TenantContext, row: WorkflowRow): Promise<Workflow> {
    const open = (value: string, field: "name" | "definition") => this.keyring.decrypt(client, tenant.organizationId, value, workflowAad(tenant.organizationId, row.id, field));
    return { id: row.id, name: await open(row.name_enc, "name"), definition: definitionOf(await open(row.definition_enc, "definition")), createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString() };
  }

  private async runView(client: PoolClient, tenant: TenantContext, row: RunRow): Promise<WorkflowRun> {
    const open = (value: string, field: "definition" | "input") => this.keyring.decrypt(client, tenant.organizationId, value, workflowRunAad(tenant.organizationId, row.id, field));
    return {
      id: row.id,
      workflowId: row.workflow_id,
      conversationId: row.conversation_id,
      scheduleId: row.schedule_id,
      definition: definitionOf(await open(row.definition_enc, "definition")),
      input: row.input_enc ? await open(row.input_enc, "input") : null,
      untrusted: row.untrusted,
      step: row.step,
      status: row.status,
      error: row.error,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  list(tenant: TenantContext) {
    return withTenant(this.pool, tenant, async (client) => {
      const rows = (await client.query<WorkflowRow>("SELECT id, name_enc, definition_enc, created_at, updated_at FROM workflows WHERE organization_id = $1 AND user_id = $2 ORDER BY updated_at DESC", [tenant.organizationId, tenant.userId])).rows;
      const items: Workflow[] = [];
      for (const row of rows) items.push(await this.workflowView(client, tenant, row));
      return items;
    });
  }

  get(tenant: TenantContext, id: string) {
    return withTenant(this.pool, tenant, async (client) => {
      const row = (await client.query<WorkflowRow>("SELECT id, name_enc, definition_enc, created_at, updated_at FROM workflows WHERE id = $1 AND organization_id = $2 AND user_id = $3", [id, tenant.organizationId, tenant.userId])).rows[0];
      return row ? this.workflowView(client, tenant, row) : null;
    });
  }

  create(tenant: TenantContext, name: string, definition: WorkflowDefinition) {
    return withTenant(this.pool, tenant, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`workflows:${tenant.organizationId}:${tenant.userId}`]);
      const count = Number((await client.query<{ count: string }>("SELECT count(*) FROM workflows WHERE organization_id = $1 AND user_id = $2", [tenant.organizationId, tenant.userId])).rows[0]!.count);
      if (count >= MAX_WORKFLOWS_PER_USER) return null;
      const id = randomUUID();
      const seal = (value: string, field: "name" | "definition") => this.keyring.encrypt(client, tenant.organizationId, value, workflowAad(tenant.organizationId, id, field));
      const row = (
        await client.query<WorkflowRow>(
          "INSERT INTO workflows (id, organization_id, user_id, name_enc, definition_enc) VALUES ($1, $2, $3, $4, $5) RETURNING id, name_enc, definition_enc, created_at, updated_at",
          [id, tenant.organizationId, tenant.userId, await seal(name, "name"), await seal(JSON.stringify(definition), "definition")],
        )
      ).rows[0]!;
      return this.workflowView(client, tenant, row);
    });
  }

  update(tenant: TenantContext, id: string, name: string, definition: WorkflowDefinition) {
    return withTenant(this.pool, tenant, async (client) => {
      const seal = (value: string, field: "name" | "definition") => this.keyring.encrypt(client, tenant.organizationId, value, workflowAad(tenant.organizationId, id, field));
      const row = (
        await client.query<WorkflowRow>(
          "UPDATE workflows SET name_enc = $4, definition_enc = $5, updated_at = now() WHERE id = $1 AND organization_id = $2 AND user_id = $3 RETURNING id, name_enc, definition_enc, created_at, updated_at",
          [id, tenant.organizationId, tenant.userId, await seal(name, "name"), await seal(JSON.stringify(definition), "definition")],
        )
      ).rows[0];
      return row ? this.workflowView(client, tenant, row) : null;
    });
  }

  delete(tenant: TenantContext, id: string) {
    return withTenant(this.pool, tenant, async (client) => {
      const result = await client.query("DELETE FROM workflows WHERE id = $1 AND organization_id = $2 AND user_id = $3", [id, tenant.organizationId, tenant.userId]);
      return (result.rowCount ?? 0) > 0;
    });
  }

  createRun(tenant: TenantContext, input: WorkflowRunInput) {
    return withTenant(this.pool, tenant, async (client) => {
      const id = randomUUID();
      const seal = (value: string, field: "definition" | "input") => this.keyring.encrypt(client, tenant.organizationId, value, workflowRunAad(tenant.organizationId, id, field));
      const row = (
        await client.query<RunRow>(
          `INSERT INTO workflow_runs (id, organization_id, user_id, workflow_id, conversation_id, schedule_id, definition_enc, input_enc, untrusted, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'running') RETURNING ${RUN_COLUMNS}`,
          [id, tenant.organizationId, tenant.userId, input.workflowId, input.conversationId, input.scheduleId, await seal(JSON.stringify(input.definition), "definition"), input.input === null ? null : await seal(input.input, "input"), input.untrusted],
        )
      ).rows[0]!;
      // Historique borné : les plus anciennes exécutions (terminées) sont effacées.
      await client.query(
        `DELETE FROM workflow_runs WHERE organization_id = $1 AND user_id = $2 AND status IN ('done', 'error', 'stopped')
           AND id NOT IN (SELECT id FROM workflow_runs WHERE organization_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT ${MAX_KEPT_RUNS})`,
        [tenant.organizationId, tenant.userId],
      );
      return this.runView(client, tenant, row);
    });
  }

  getRun(tenant: TenantContext, id: string) {
    return withTenant(this.pool, tenant, async (client) => {
      const row = (await client.query<RunRow>(`SELECT ${RUN_COLUMNS} FROM workflow_runs WHERE id = $1 AND organization_id = $2 AND user_id = $3`, [id, tenant.organizationId, tenant.userId])).rows[0];
      return row ? this.runView(client, tenant, row) : null;
    });
  }

  listRuns(tenant: TenantContext, workflowId?: string, limit = 20) {
    return withTenant(this.pool, tenant, async (client) => {
      const rows = (
        await client.query<RunRow>(
          `SELECT ${RUN_COLUMNS} FROM workflow_runs WHERE organization_id = $1 AND user_id = $2 AND ($3::uuid IS NULL OR workflow_id = $3) ORDER BY created_at DESC LIMIT $4`,
          [tenant.organizationId, tenant.userId, workflowId ?? null, Math.min(Math.max(limit, 1), MAX_KEPT_RUNS)],
        )
      ).rows;
      const items: WorkflowRun[] = [];
      for (const row of rows) items.push(await this.runView(client, tenant, row));
      return items;
    });
  }

  advance(tenant: TenantContext, id: string, from: { step: number; status: WorkflowRunStatus }, to: { step: number; status: WorkflowRunStatus; error?: string | null }) {
    return withTenant(this.pool, tenant, async (client) => {
      const row = (
        await client.query<RunRow>(
          `UPDATE workflow_runs SET step = $6, status = $7, error = $8, updated_at = now()
           WHERE id = $1 AND organization_id = $2 AND user_id = $3 AND step = $4 AND status = $5 RETURNING ${RUN_COLUMNS}`,
          [id, tenant.organizationId, tenant.userId, from.step, from.status, to.step, to.status, to.error ?? null],
        )
      ).rows[0];
      return row ? this.runView(client, tenant, row) : null;
    });
  }
}

/** Développement et tests : mêmes règles, sans chiffrement ni base. */
export class MemoryWorkflowStore implements WorkflowStore {
  private readonly workflows: (Workflow & { tenant: string })[] = [];
  private readonly runs: (WorkflowRun & { tenant: string })[] = [];
  private key = (tenant: TenantContext) => `${tenant.organizationId}:${tenant.userId}`;
  private stripWorkflow = ({ tenant: _t, ...item }: Workflow & { tenant: string }): Workflow => structuredClone(item);
  private stripRun = ({ tenant: _t, ...item }: WorkflowRun & { tenant: string }): WorkflowRun => structuredClone(item);

  async list(tenant: TenantContext) {
    return this.workflows.filter((item) => item.tenant === this.key(tenant)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(this.stripWorkflow);
  }
  async get(tenant: TenantContext, id: string) {
    const item = this.workflows.find((entry) => entry.tenant === this.key(tenant) && entry.id === id);
    return item ? this.stripWorkflow(item) : null;
  }
  async create(tenant: TenantContext, name: string, definition: WorkflowDefinition) {
    if (this.workflows.filter((item) => item.tenant === this.key(tenant)).length >= MAX_WORKFLOWS_PER_USER) return null;
    const now = new Date().toISOString();
    const item = { id: randomUUID(), name, definition: structuredClone(definition), createdAt: now, updatedAt: now, tenant: this.key(tenant) };
    this.workflows.push(item);
    return this.stripWorkflow(item);
  }
  async update(tenant: TenantContext, id: string, name: string, definition: WorkflowDefinition) {
    const item = this.workflows.find((entry) => entry.tenant === this.key(tenant) && entry.id === id);
    if (!item) return null;
    Object.assign(item, { name, definition: structuredClone(definition), updatedAt: new Date().toISOString() });
    return this.stripWorkflow(item);
  }
  async delete(tenant: TenantContext, id: string) {
    const index = this.workflows.findIndex((entry) => entry.tenant === this.key(tenant) && entry.id === id);
    if (index === -1) return false;
    this.workflows.splice(index, 1);
    // Comme la base : ses exécutions partent avec lui.
    for (let at = this.runs.length - 1; at >= 0; at--) if (this.runs[at]!.workflowId === id) this.runs.splice(at, 1);
    return true;
  }
  async createRun(tenant: TenantContext, input: WorkflowRunInput) {
    if (!this.workflows.some((entry) => entry.tenant === this.key(tenant) && entry.id === input.workflowId)) throw new Error("WORKFLOW_NOT_FOUND");
    const now = new Date().toISOString();
    const run = { id: randomUUID(), ...structuredClone(input), step: 0, status: "running" as const, error: null, createdAt: now, updatedAt: now, tenant: this.key(tenant) };
    this.runs.push(run);
    return this.stripRun(run);
  }
  async getRun(tenant: TenantContext, id: string) {
    const run = this.runs.find((entry) => entry.tenant === this.key(tenant) && entry.id === id);
    return run ? this.stripRun(run) : null;
  }
  async listRuns(tenant: TenantContext, workflowId?: string, limit = 20) {
    return this.runs
      .filter((entry) => entry.tenant === this.key(tenant) && (!workflowId || entry.workflowId === workflowId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(this.stripRun);
  }
  async advance(tenant: TenantContext, id: string, from: { step: number; status: WorkflowRunStatus }, to: { step: number; status: WorkflowRunStatus; error?: string | null }) {
    const run = this.runs.find((entry) => entry.tenant === this.key(tenant) && entry.id === id && entry.step === from.step && entry.status === from.status);
    if (!run) return null;
    Object.assign(run, { step: to.step, status: to.status, error: to.error ?? null, updatedAt: new Date().toISOString() });
    return this.stripRun(run);
  }
}
