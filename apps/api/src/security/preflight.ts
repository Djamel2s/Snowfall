// Contrôle avant mise en production (npm run prod:preflight).
//
// L'API refuse déjà de démarrer sur une configuration dangereuse (HTTP, jeton
// KMS statique, modèle echo…). Ce contrôle couvre ce qu'elle ne peut pas voir :
// mots de passe d'exemple, secrets réutilisés, sauvegarde hors site absente,
// clé de l'autorité interne restée sur le serveur, certificats qui expirent,
// gVisor absent de l'hôte.
//
// Fonction pure : le script lit les fichiers et l'hôte, puis lui passe tout.
// Règle : un résultat ne contient JAMAIS la valeur d'un secret, seulement son nom.
import { X509Certificate } from "node:crypto";

export type Level = "block" | "warn";
export type CheckResult = { id: string; level: Level; ok: boolean; detail: string };

export type PreflightInput = {
  env: Record<string, string | undefined>;
  /** Valeurs de .env.example : une copie telle quelle est un secret connu de tous. */
  example: Record<string, string>;
  /** Contenu des fichiers de infra/secrets (null : absent). */
  secretFiles: Record<string, string | null>;
  /** Certificats PEM de infra/tls (chemin relatif → contenu). */
  certs: Record<string, string>;
  /** La clé privée de l'autorité interne est-elle encore sur le serveur ? */
  caKeyPresent: boolean;
  /** Runtimes Docker de l'hôte (null : Docker injoignable). */
  dockerRuntimes: string[] | null;
  now: Date;
};

/** Secrets passés par l'environnement : forts, différents, jamais ceux de l'exemple. */
const ENV_SECRETS = [
  "SNOWFALL_DB_PASSWORD",
  "KEYCLOAK_DB_PASSWORD",
  "KEYCLOAK_ADMIN_PASSWORD",
  "OIDC_CLIENT_SECRET",
  "METRICS_TOKEN",
  "MONITOR_DB_PASSWORD",
  "BACKUP_DB_PASSWORD",
  "SEARXNG_SECRET",
] as const;

/** Fichiers de secrets exigés par compose.prod.yaml (non vides). */
const REQUIRED_FILES = ["vault_secret_id", "metrics_token", "backup_db_password", "monitor_db_password", "grafana_admin_password"] as const;

const PLACEHOLDER = /change_?me|changeme|example|placeholder|xxxx|todo/i;
const CERT_WARN_DAYS = 30;
const DAY = 86_400_000;

/** Un secret est faible s'il est court, peu varié, ou visiblement un exemple. */
export function weakSecret(value: string, exampleValue?: string): string | null {
  if (exampleValue && value === exampleValue) return "identique à .env.example";
  if (PLACEHOLDER.test(value)) return "valeur d'exemple";
  if (value.length < 20) return "trop court (20 caractères minimum)";
  if (new Set(value).size < 10) return "trop peu varié";
  return null;
}

function localHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(host) || /(^|\.)example\.(com|org|net)$/.test(host) || host.endsWith(".local");
  } catch {
    return true;
  }
}

export function preflight(input: PreflightInput): CheckResult[] {
  const { env } = input;
  const results: CheckResult[] = [];
  const add = (id: string, level: Level, problems: string[], okDetail: string) =>
    results.push({ id, level, ok: problems.length === 0, detail: problems.length ? problems.join(" ; ") : okDetail });
  const set = (name: string) => (env[name] ?? "").trim() !== "";
  const is = (name: string, value: string) => (env[name] ?? "").trim().toLowerCase() === value;

  add("mode", "block", is("NODE_ENV", "production") ? [] : ["NODE_ENV doit valoir production"], "NODE_ENV=production");

  // Secrets : faibles, absents ou réutilisés (une fuite en ouvrirait plusieurs).
  const secretProblems: string[] = [];
  const seen = new Map<string, string>();
  for (const name of ENV_SECRETS) {
    const value = env[name]?.trim();
    if (!value) {
      secretProblems.push(`${name} absent`);
      continue;
    }
    const weak = weakSecret(value, input.example[name]);
    if (weak) secretProblems.push(`${name} ${weak}`);
    const twin = seen.get(value);
    if (twin) secretProblems.push(`${name} identique à ${twin}`);
    else seen.set(value, name);
  }
  add("secrets", "block", secretProblems, `${ENV_SECRETS.length} secrets forts et distincts`);

  // Clé maîtresse : 32 octets aléatoires (pas une suite répétée).
  const master = Buffer.from(env.SNOWFALL_MASTER_KEY ?? "", "base64");
  const masterProblems: string[] = [];
  if (master.length !== 32) masterProblems.push("SNOWFALL_MASTER_KEY doit contenir 32 octets en base64");
  else if (new Set(master).size < 16) masterProblems.push("SNOWFALL_MASTER_KEY n'a pas l'air aléatoire");
  else if (env.SNOWFALL_MASTER_KEY === input.example.SNOWFALL_MASTER_KEY) masterProblems.push("SNOWFALL_MASTER_KEY identique à .env.example");
  add("master-key", "block", masterProblems, "clé maîtresse de 32 octets");

  // Base : TLS vérifié (nom et autorité), pas seulement « chiffré ».
  const dbProblems = ["DATABASE_URL", "DATABASE_MIGRATION_URL"]
    .filter((name) => !/[?&]sslmode=verify-full(&|$)/.test(env[name] ?? ""))
    .map((name) => `${name} sans sslmode=verify-full`);
  add("database-tls", "block", dbProblems, "connexions à la base en verify-full");

  // KMS : AppRole, jamais de jeton statique.
  const kmsProblems: string[] = [];
  if (!is("KMS_PROVIDER", "vault") && set("KMS_PROVIDER")) kmsProblems.push("KMS_PROVIDER doit valoir vault");
  if (!is("VAULT_AUTH", "approle")) kmsProblems.push("VAULT_AUTH doit valoir approle");
  if (set("VAULT_TOKEN")) kmsProblems.push("VAULT_TOKEN doit rester vide");
  if (is("VAULT_ALLOW_STATIC_TOKEN", "true")) kmsProblems.push("VAULT_ALLOW_STATIC_TOKEN doit être retiré");
  add("kms", "block", kmsProblems, "KMS en AppRole");

  // Adresses publiques : HTTPS, et un vrai nom (pas localhost ni example.com).
  const urlProblems: string[] = [];
  for (const name of ["APP_ORIGIN", "OIDC_ISSUER", "KC_HOSTNAME"]) {
    const value = env[name] ?? "";
    if (!value.startsWith("https://")) urlProblems.push(`${name} doit être en https://`);
    else if (localHost(value)) urlProblems.push(`${name} pointe vers une adresse locale ou d'exemple`);
  }
  add("public-urls", "block", urlProblems, "adresses publiques en HTTPS");

  // Garde-fous qu'on désactive en développement et qu'on oublie de remettre.
  const guardProblems: string[] = [];
  if (is("SANDBOX_REQUIRE_GVISOR", "false")) guardProblems.push("SANDBOX_REQUIRE_GVISOR=false");
  if (is("ANTIVIRUS", "off")) guardProblems.push("ANTIVIRUS=off");
  if (set("RATE_LIMIT_MAX")) guardProblems.push("RATE_LIMIT_MAX (banc de charge) présent");
  add("guards", "block", guardProblems, "garde-fous actifs");

  // Fichiers de secrets montés par compose.prod.yaml.
  const fileProblems: string[] = REQUIRED_FILES.filter((name) => !input.secretFiles[name]?.trim()).map((name) => `infra/secrets/${name} absent ou vide`);
  const metricsFile = input.secretFiles.metrics_token?.trim();
  if (metricsFile && env.METRICS_TOKEN && metricsFile !== env.METRICS_TOKEN.trim()) fileProblems.push("infra/secrets/metrics_token différent de METRICS_TOKEN");
  add("secret-files", "block", fileProblems, "fichiers de secrets présents");

  // Sauvegardes : deux destinataires age (hors site + test) et une copie hors site.
  const backupProblems: string[] = [];
  const recipients = (input.secretFiles.backup_recipients ?? "").split(/\r?\n/).filter((line) => /^age1[0-9a-z]{20,}$/.test(line.trim()));
  if (recipients.length < 2) backupProblems.push("infra/secrets/backup_recipients : 2 clés publiques age attendues");
  if (!set("BACKUP_REMOTE")) backupProblems.push("BACKUP_REMOTE vide : aucune copie hors site");
  else if (!input.secretFiles["rclone.conf"]?.trim()) backupProblems.push("infra/secrets/rclone.conf absent");
  add("backups", "block", backupProblems, "sauvegardes chiffrées et copiées hors site");

  // Autorité interne : sa clé sert à émettre, elle va au coffre.
  add("ca-key", "block", input.caKeyPresent ? ["infra/tls/ca.key encore sur le serveur : la mettre au coffre"] : [], "clé de l'autorité hors du serveur");

  // Certificats : expirés (bloquant) ou bientôt (avertissement).
  const expired: string[] = [];
  const soon: string[] = [];
  for (const [path, pem] of Object.entries(input.certs)) {
    let validTo: Date;
    try {
      validTo = new Date(new X509Certificate(pem).validTo);
    } catch {
      expired.push(`${path} illisible`);
      continue;
    }
    const days = Math.floor((validTo.getTime() - input.now.getTime()) / DAY);
    if (days < 0) expired.push(`${path} expiré`);
    else if (days < CERT_WARN_DAYS) soon.push(`${path} expire dans ${days} j`);
  }
  if (Object.keys(input.certs).length === 0) expired.push("aucun certificat dans infra/tls (scripts/internal-tls.sh)");
  add("certificates", "block", expired, `${Object.keys(input.certs).length} certificats valides`);
  if (soon.length) add("certificates-renewal", "warn", soon, "");

  // gVisor : sans lui, l'interpréteur de code ne démarre pas (ou n'est pas isolé).
  if (input.dockerRuntimes === null) add("gvisor", "warn", ["Docker injoignable : gVisor non vérifié"], "");
  else add("gvisor", "block", input.dockerRuntimes.includes("runsc") ? [] : ["runtime runsc absent (RUNBOOK § 16)"], "gVisor (runsc) installé");

  // Ancre du journal d'audit hors de la base : recommandé, pas bloquant.
  add("siem", "warn", (env.SIEM_WEBHOOK_URL ?? "").startsWith("https://") ? [] : ["SIEM_WEBHOOK_URL absent : l'empreinte du journal n'est ancrée nulle part"], "journal envoyé au SIEM");

  return results;
}

/** Vrai si rien de bloquant n'échoue. */
export function ready(results: CheckResult[]): boolean {
  return results.every((r) => r.ok || r.level === "warn");
}
