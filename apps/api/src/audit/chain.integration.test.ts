import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyBaseLogger, FastifyRequest } from "fastify";
import { Pool } from "pg";
import { PostgresAuditLog } from "./audit.js";
import { verifyAuditChain } from "./chain.js";
import { findSchemaDrift } from "../db/schema-check.js";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_MIGRATION_URL;

// Chaîne d'intégrité du journal d'audit : la base numérote et chaîne chaque
// événement ; une modification ou une suppression se voit à la vérification.
describe("Journal d'audit : chaîne d'intégrité", { skip: !appUrl || !ownerUrl }, () => {
  let pool: Pool;
  let owner: Pool;
  let audit: PostgresAuditLog;
  const failures: unknown[] = [];
  const request = (id: string) => ({ ip: "203.0.113.7", id }) as FastifyRequest;
  const write = (marker: string) => audit.record(request(marker), { eventType: "test.chain", outcome: "success", details: { marker } });

  before(() => {
    pool = new Pool({ connectionString: appUrl });
    owner = new Pool({ connectionString: ownerUrl });
    audit = new PostgresAuditLog(pool, { error: (...args: unknown[]) => failures.push(args) } as unknown as FastifyBaseLogger);
  });

  after(async () => {
    await pool.end();
    await owner.end();
  });

  it("chaque événement reçoit un numéro et l'empreinte du précédent ; écritures simultanées : chaîne intacte", async () => {
    const links = await Promise.all(Array.from({ length: 25 }, (_, index) => write(`parallele-${index}-${randomUUID()}`)));
    assert.deepEqual(failures, []);
    const seqs = links.map((link) => link!.seq).sort((a, b) => a - b);
    for (let index = 1; index < seqs.length; index++) assert.ok(seqs[index]! > seqs[index - 1]!);
    for (const link of links) assert.match(link!.hash, /^[0-9a-f]{64}$/);
    const client = await owner.connect();
    try {
      const report = await verifyAuditChain(client);
      assert.equal(report.ok, true, JSON.stringify(report.problems));
      assert.ok(report.checked >= 25);
    } finally {
      client.release();
    }
  });

  it("le contrôle de démarrage voit les tables sans droit applicatif (pas de faux « non migrée »)", async () => {
    // audit_chain_head : aucun droit pour le rôle applicatif, mais présente et complète.
    assert.deepEqual(await findSchemaDrift(pool), []);
  });

  it("l'application ne choisit ni numéro ni empreinte, ne relit pas le contenu, ne modifie rien", async () => {
    await assert.rejects(pool.query("UPDATE audit_events SET details = '{}' WHERE seq = 1"), /permission denied/);
    await assert.rejects(pool.query("SELECT details FROM audit_events LIMIT 1"), /permission denied/);
    await assert.rejects(pool.query("UPDATE audit_chain_head SET seq = 0"), /permission denied/);
    // Valeurs fournies par l'appelant : remplacées par la base.
    const forced = await pool.query<{ seq: string; hash: string }>(
      "INSERT INTO audit_events (event_type, outcome, seq, prev_hash, hash) VALUES ('test.forced', 'success', 1, NULL, $1) RETURNING seq, hash",
      ["0".repeat(64)],
    );
    assert.notEqual(forced.rows[0]!.seq, "1");
    assert.notEqual(forced.rows[0]!.hash, "0".repeat(64));
  });

  it("événement modifié ou supprimé (même par le propriétaire, déclencheurs désactivés) : la vérification le montre", async () => {
    const [a, b, c] = [await write("a"), await write("b"), await write("c")];
    const client = await owner.connect();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update_delete");
      // Contenu réécrit : l'empreinte ne correspond plus.
      await client.query(`UPDATE audit_events SET details = '{"marker":"falsifié"}' WHERE seq = $1`, [a!.seq]);
      // Événement supprimé au milieu : maillon rompu sur le suivant.
      await client.query("DELETE FROM audit_events WHERE seq = $1", [b!.seq]);
      await client.query("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update_delete");
      // Vérifié dans la transaction, puis annulé : le test se rejoue sur la même base.
      const report = await verifyAuditChain(client, 1_000);
      assert.equal(report.ok, false);
      assert.ok(report.problems.some((problem) => problem.kind === "tampered" && problem.seq === a!.seq));
      assert.ok(report.problems.some((problem) => problem.kind === "broken" && problem.seq === c!.seq));
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  });
});
