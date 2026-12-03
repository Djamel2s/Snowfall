// Contrôle avant mise en production : npm run prod:preflight [-- chemin/.env]
// À lancer sur le serveur, depuis le dépôt. Lecture seule : ne modifie rien.
// Affiche le nom des problèmes, jamais la valeur d'un secret.
// Code de sortie 1 si un point bloquant échoue.
import dotenv from "dotenv";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { preflight, ready } from "../src/security/preflight.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const envFile = process.argv[2] ?? process.env.SNOWFALL_ENV_FILE ?? join(root, ".env");
const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);

// Le fichier est lu à part (dotenv.parse) : rien ne fuit dans l'environnement du processus.
const envText = read(envFile);
if (envText === null) {
  console.error(`Fichier introuvable : ${envFile}`);
  process.exit(1);
}

const secretsDir = join(root, "infra/secrets");
const secretFiles = Object.fromEntries(
  ["vault_secret_id", "metrics_token", "backup_db_password", "monitor_db_password", "grafana_admin_password", "backup_recipients", "rclone.conf"].map(
    (name) => [name, read(join(secretsDir, name))],
  ),
);

function crtFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return crtFiles(path);
    return name.endsWith(".crt") ? [path] : [];
  });
}
const tlsDir = join(root, "infra/tls");
const certs = Object.fromEntries(crtFiles(tlsDir).map((path) => [relative(root, path).replaceAll("\\", "/"), readFileSync(path, "utf8")]));

let dockerRuntimes: string[] | null = null;
try {
  const out = execFileSync("docker", ["info", "--format", "{{json .Runtimes}}"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
  dockerRuntimes = Object.keys(JSON.parse(out) as Record<string, unknown>);
} catch {
  dockerRuntimes = null;
}

const results = preflight({
  env: dotenv.parse(envText),
  example: dotenv.parse(read(join(root, ".env.example")) ?? ""),
  secretFiles,
  certs,
  caKeyPresent: existsSync(join(tlsDir, "ca.key")),
  dockerRuntimes,
  now: new Date(),
});

for (const r of results) {
  const mark = r.ok ? "OK  " : r.level === "block" ? "BLOQUE" : "ATTENTION";
  console.log(`${mark.padEnd(10)} ${r.id.padEnd(22)} ${r.detail}`);
}
const ok = ready(results);
console.log(ok ? "\nPrêt pour la production (points bloquants : aucun)." : "\nPas prêt : corriger les lignes BLOQUE.");
if (!ok) process.exitCode = 1;
