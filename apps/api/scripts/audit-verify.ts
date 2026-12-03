// Vérifie la chaîne d'intégrité du journal d'audit (npm run audit:verify).
// Lancé avec le compte de migration. Code de sortie 1 si la chaîne est rompue.
// Comparer l'empreinte de tête affichée à la dernière reçue par le SIEM : un écart
// révèle une réécriture complète (seul un super-utilisateur le pourrait).
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { verifyAuditChain } from "../src/audit/chain.js";

dotenv.config({ path: process.env.SNOWFALL_ENV_FILE ?? fileURLToPath(new URL("../../../.env", import.meta.url)) });
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
if (!migrationUrl) throw new Error("DATABASE_MIGRATION_URL est obligatoire.");

const client = new Client({ connectionString: migrationUrl });
await client.connect();
try {
  const report = await verifyAuditChain(client);
  console.log(`Événements vérifiés : ${report.checked} (n° ${report.first ?? "-"} à ${report.last ?? "-"}).`);
  console.log(`Empreinte de tête : ${report.head ?? "-"}`);
  if (report.ok) console.log("Chaîne intacte.");
  else {
    for (const problem of report.problems) console.error(`Problème : ${problem.kind} au n° ${problem.seq}`);
    process.exitCode = 1;
  }
} finally {
  await client.end();
}
