import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FastifyRequest } from "fastify";
import { FanoutAuditLog, type AuditRecord } from "./audit.js";

// La copie externe (SIEM, journal JSON) porte le maillon de la chaîne : si la
// base était entièrement réécrite, ses empreintes ne correspondraient plus.
describe("Journal d'audit : témoin externe", () => {
  it("chaque événement copié vers le SIEM porte son numéro et son empreinte", async () => {
    const published: AuditRecord[] = [];
    const log = new FanoutAuditLog({ record: async () => ({ seq: 42, hash: "a".repeat(64) }) }, [{ publish: (record) => void published.push(record) }]);
    const link = await log.record({ ip: "203.0.113.7", id: "req-1" } as FastifyRequest, { eventType: "auth.login", outcome: "success" });
    assert.deepEqual(link, { seq: 42, hash: "a".repeat(64) });
    assert.deepEqual(published[0]?.chain, { seq: 42, hash: "a".repeat(64) });
  });

  it("journal sans chaîne (développement) : rien d'inventé", async () => {
    const published: AuditRecord[] = [];
    const log = new FanoutAuditLog({ record: async () => undefined }, [{ publish: (record) => void published.push(record) }]);
    await log.record({ ip: "203.0.113.7", id: "req-2" } as FastifyRequest, { eventType: "auth.login", outcome: "success" });
    assert.equal(published[0]?.chain, undefined);
  });
});
