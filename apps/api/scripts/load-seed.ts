// Banc de charge : une organisation et N membres ; chacun a son agent sur le faux
// modèle (fournisseur « local ») et sa clé d'API (comme N utilisateurs réels :
// la limite de 20 messages par minute s'applique par utilisateur).
// À lancer UNIQUEMENT sur une base jetable. Écrit { clients: [{ agentId, key }] } en JSON.
//   tsx scripts/load-seed.ts <membres> <fichier.json>
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Pool } from "pg";
import { PostgresAgentStore } from "../src/agents/store.js";
import { PostgresApiKeyStore } from "../src/apikeys/store.js";
import { LocalKeyEncryptionProvider, parseMasterKey } from "../src/crypto/envelope.js";
import { OrganizationKeyring } from "../src/crypto/keyring.js";

const [count = "20", out = "load-seed.json"] = process.argv.slice(2);
const appUrl = process.env.DATABASE_URL;
const ownerUrl = process.env.DATABASE_MIGRATION_URL;
const masterKey = process.env.SNOWFALL_MASTER_KEY;
if (!appUrl || !ownerUrl || !masterKey) throw new Error("DATABASE_URL, DATABASE_MIGRATION_URL et SNOWFALL_MASTER_KEY sont obligatoires.");

const app = new Pool({ connectionString: appUrl });
const owner = new Pool({ connectionString: ownerUrl });
const keyring = new OrganizationKeyring(new LocalKeyEncryptionProvider(parseMasterKey(masterKey)));
const organizationId = randomUUID();

try {
  await owner.query("INSERT INTO organizations (id, name) VALUES ($1, 'Banc de charge')", [organizationId]);
  const agents = new PostgresAgentStore(app, keyring);
  const store = new PostgresApiKeyStore(app);
  const clients: { agentId: string; key: string }[] = [];
  for (let index = 0; index < Number(count); index++) {
    const userId = randomUUID();
    const tenant = { organizationId, userId };
    await owner.query("INSERT INTO users (id, email) VALUES ($1, $2)", [userId, `charge-${index}-${userId}@example.invalid`]);
    await owner.query("INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'admin')", [organizationId, userId]);
    const agent = await agents.create(tenant, {
      name: `Agent de charge ${index}`,
      avatar: { kind: "alien", color: "mint", eyes: "sleepy", accessory: "none" },
      instructions: "Réponds brièvement.",
      provider: "local",
      model: "fake",
    });
    const created = await store.create(tenant, { name: `client-${index}`, agentIds: [agent.id], expiresAt: new Date(Date.now() + 86_400_000) });
    if (!created) throw new Error("Création de clé refusée.");
    clients.push({ agentId: agent.id, key: created.key });
  }
  writeFileSync(out, JSON.stringify({ clients }));
  console.log(`Amorçage : organisation ${organizationId}, ${clients.length} membres avec agent et clé.`);
} finally {
  await app.end();
  await owner.end();
}
