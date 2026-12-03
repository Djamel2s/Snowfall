import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { LocalKeyEncryptionProvider } from "../crypto/envelope.js";
import { OrganizationKeyring } from "../crypto/keyring.js";
import { withTenant } from "../db/tenant.js";
import { DesignComponentConflict, PostgresDesignComponentStore } from "./components.js";

const appUrl = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_DATABASE_MIGRATION_URL;

describe("Composants de maquette : PostgreSQL (RLS, chiffrement)", { skip: !appUrl || !ownerUrl }, () => {
  let pool: Pool;
  let owner: Pool;
  let store: PostgresDesignComponentStore;
  const org = randomUUID();
  const other = randomUUID();
  const [alice, bob, boss, eve] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const a = { userId: alice, organizationId: org };
  const b = { userId: bob, organizationId: org };
  const admin = { userId: boss, organizationId: org };
  const e = { userId: eve, organizationId: other };

  before(async () => {
    pool = new Pool({ connectionString: appUrl });
    owner = new Pool({ connectionString: ownerUrl });
    store = new PostgresDesignComponentStore(pool, new OrganizationKeyring(new LocalKeyEncryptionProvider(randomBytes(32))));
    await owner.query("INSERT INTO organizations (id, name) VALUES ($1, 'A'), ($2, 'B')", [org, other]);
    const people = [alice, bob, boss, eve];
    await owner.query("INSERT INTO users (id, email) SELECT unnest($1::uuid[]), unnest($2::text[])", [people, people.map((id) => `${id}@t.local`)]);
    await owner.query(
      "INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $3, 'member'), ($1, $4, 'member'), ($1, $5, 'admin'), ($2, $6, 'member')",
      [org, other, alice, bob, boss, eve],
    );
  });

  after(async () => {
    await owner.query("DELETE FROM organizations WHERE id = ANY($1)", [[org, other]]);
    await owner.query("DELETE FROM users WHERE id = ANY($1)", [[alice, bob, boss, eve]]);
    await pool.end();
    await owner.end();
  });

  it("lisible par l'organisation seule, supprimé par l'auteur ou un administrateur, jamais modifié, chiffré", async () => {
    const card = await store.create(a, { name: "Carte Orion", html: '<div class="card">Prix plancher 4,2 M€</div>' });
    const other = await store.create(b, { name: "En-tête", html: '<div class="topbar">Bob</div>' });
    assert.deepEqual((await store.list(b)).map((item) => [item.name, item.mine]), [["En-tête", true], ["Carte Orion", false]]);
    assert.deepEqual(await store.names(b), ["En-tête", "Carte Orion"]);
    assert.deepEqual(await store.list(e), []);
    await assert.rejects(store.create(b, { name: " carte orion", html: "<p>x</p>" }), (error) => error instanceof DesignComponentConflict && error.reason === "duplicate");

    // Un collègue ne supprime pas ; une autre organisation non plus ; l'administrateur, oui.
    assert.equal(await store.delete(b, card.id), false);
    assert.equal(await store.delete(e, card.id), false);
    // En SQL direct : ni modification (même par l'auteur), ni ajout au nom d'un autre.
    const tampered = await withTenant(pool, a, (client) => client.query("UPDATE design_components SET html = html WHERE id = $1", [card.id]));
    assert.equal(tampered.rowCount, 0);
    await assert.rejects(
      withTenant(pool, a, (client) =>
        client.query("INSERT INTO design_components (organization_id, user_id, name, html) SELECT organization_id, $1, name, html FROM design_components WHERE id = $2", [bob, card.id]),
      ),
      /row-level security/,
    );
    const foreign = await withTenant(pool, e, (client) => client.query("SELECT id FROM design_components WHERE id = ANY($1)", [[card.id, other.id]]));
    assert.equal(foreign.rowCount, 0);
    // Chiffré au repos ; un texte en clair est refusé par la base.
    const raw = await withTenant(owner, a, (client) => client.query("SELECT name, html FROM design_components WHERE id = $1", [card.id]));
    assert.ok(!/orion|4,2/i.test(JSON.stringify(raw.rows)));
    // Seule une tâche système (rotation des clés, sans utilisateur) modifie, et toujours chiffré.
    const system = { organizationId: org, userId: "" };
    await assert.rejects(withTenant(owner, system, (client) => client.query("UPDATE design_components SET html = 'clair' WHERE id = $1", [card.id])), /design_components_encrypted_check/);
    assert.equal((await withTenant(owner, system, (client) => client.query("UPDATE design_components SET html = html WHERE id = $1", [card.id]))).rowCount, 1);

    assert.equal(await store.delete(admin, card.id), true);
    assert.equal(await store.delete(b, other.id), true);
    assert.deepEqual(await store.list(a), []);
  });
});
