// Contrôle avant mise en production : une installation correcte passe, et chaque
// erreur d'installation courante est attrapée (sans jamais afficher un secret).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { preflight, ready, weakSecret, type PreflightInput } from "./preflight.js";

// Certificat de test autosigné, valide du 21/11/2026 au 18/11/2036.
const CERT = `-----BEGIN CERTIFICATE-----
MIIBhjCCAS2gAwIBAgIUGz/CjIk94JwFfs8p+/mLECaNqYUwCgYIKoZIzj0EAwIw
GTEXMBUGA1UEAwwOcHJlZmxpZ2h0LXRlc3QwHhcNMjYxMTIxMjAxMzAxWhcNMzYx
MTE4MjAxMzAxWjAZMRcwFQYDVQQDDA5wcmVmbGlnaHQtdGVzdDBZMBMGByqGSM49
AgEGCCqGSM49AwEHA0IABDv63Tfj1rs+joZJM709oo52/02reqDCyCAwvcT5iOsT
XbzsC3HefoYUJ+tO8dqu6pNOIfKFJ7/Ziwr8q6i5qQajUzBRMB0GA1UdDgQWBBTf
GhplXQv8yxt54U7DUeG9QhvbYjAfBgNVHSMEGDAWgBTfGhplXQv8yxt54U7DUeG9
QhvbYjAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0cAMEQCIGwhVB1suLG3
M9DUStqd+FEgRlTXZ/6/RAoEewEbYJUqAiBYLq+SCHt/4930lbInnE4UlQe4y5KK
i5dd6cXfTv7nHQ==
-----END CERTIFICATE-----
`;

const SECRET_NAMES = [
  "SNOWFALL_DB_PASSWORD",
  "KEYCLOAK_DB_PASSWORD",
  "KEYCLOAK_ADMIN_PASSWORD",
  "OIDC_CLIENT_SECRET",
  "METRICS_TOKEN",
  "MONITOR_DB_PASSWORD",
  "BACKUP_DB_PASSWORD",
  "SEARXNG_SECRET",
];
// Valeurs factices, longues et distinctes (ce ne sont pas de vrais secrets).
const fake = (i: number) => `Kq7xP2mVz9LrT4wYb8NcHd3J-${i}-fakeValue`;
const masterKey = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256)).toString("base64");
const ageKey = (c: string) => `age1${c.repeat(58)}`;

function base(): PreflightInput {
  const env: Record<string, string> = {
    NODE_ENV: "production",
    SNOWFALL_MASTER_KEY: masterKey,
    DATABASE_URL: "postgres://app@db:5432/snowfall?sslmode=verify-full&sslrootcert=/etc/snowfall/ca.crt",
    DATABASE_MIGRATION_URL: "postgres://mig@db:5432/snowfall?sslmode=verify-full",
    KMS_PROVIDER: "vault",
    VAULT_AUTH: "approle",
    APP_ORIGIN: "https://chat.entreprise.fr",
    OIDC_ISSUER: "https://auth.entreprise.fr/realms/snowfall",
    KC_HOSTNAME: "https://auth.entreprise.fr",
    BACKUP_REMOTE: "s3:snowfall-backups",
    SIEM_WEBHOOK_URL: "https://siem.entreprise.fr/hook",
  };
  SECRET_NAMES.forEach((name, i) => (env[name] = fake(i)));
  return {
    env,
    example: { SNOWFALL_DB_PASSWORD: "change_me_superuser_password", OIDC_CLIENT_SECRET: "change_me_with_openssl_rand_base64_32" },
    secretFiles: {
      vault_secret_id: "id",
      metrics_token: env.METRICS_TOKEN!,
      backup_db_password: "x",
      monitor_db_password: "x",
      grafana_admin_password: "x",
      backup_recipients: `${ageKey("q")}\n${ageKey("p")}\n`,
      "rclone.conf": "[s3]\ntype = s3\n",
    },
    certs: { "infra/tls/api/api.crt": CERT },
    caKeyPresent: false,
    dockerRuntimes: ["runc", "runsc"],
    now: new Date("2027-06-01T00:00:00Z"),
  };
}

const failing = (input: PreflightInput) => preflight(input).filter((r) => !r.ok);
const failed = (input: PreflightInput, id: string) => failing(input).find((r) => r.id === id);

describe("contrôle avant mise en production", () => {
  it("une installation correcte est prête, sans aucun avertissement", () => {
    const results = preflight(base());
    assert.deepEqual(results.filter((r) => !r.ok), []);
    assert.equal(ready(results), true);
  });

  it("refuse un mot de passe copié de .env.example, ou une valeur d'exemple", () => {
    const input = base();
    input.env.SNOWFALL_DB_PASSWORD = "change_me_superuser_password";
    input.env.KEYCLOAK_ADMIN_PASSWORD = "ChangeMe-please-1234567890";
    const r = failed(input, "secrets");
    assert.ok(r);
    assert.match(r.detail, /SNOWFALL_DB_PASSWORD identique à \.env\.example/);
    assert.match(r.detail, /KEYCLOAK_ADMIN_PASSWORD valeur d'exemple/);
    assert.equal(ready(preflight(input)), false);
  });

  it("refuse un secret court, peu varié, absent ou réutilisé", () => {
    const input = base();
    input.env.METRICS_TOKEN = "short";
    input.secretFiles.metrics_token = "short";
    input.env.MONITOR_DB_PASSWORD = "aaaaaaaaaabbbbbbbbbbcccc";
    delete input.env.SEARXNG_SECRET;
    input.env.BACKUP_DB_PASSWORD = input.env.OIDC_CLIENT_SECRET;
    const detail = failed(input, "secrets")!.detail;
    assert.match(detail, /METRICS_TOKEN trop court/);
    assert.match(detail, /MONITOR_DB_PASSWORD trop peu varié/);
    assert.match(detail, /SEARXNG_SECRET absent/);
    assert.match(detail, /BACKUP_DB_PASSWORD identique à OIDC_CLIENT_SECRET/);
  });

  it("n'affiche jamais la valeur d'un secret", () => {
    const input = base();
    input.env.KEYCLOAK_DB_PASSWORD = "change_me_LEAKED_VALUE_123";
    input.env.SNOWFALL_MASTER_KEY = "bm90LWEta2V5";
    const text = JSON.stringify(preflight(input));
    assert.doesNotMatch(text, /LEAKED_VALUE/);
    assert.doesNotMatch(text, /bm90LWEta2V5/);
    for (const name of SECRET_NAMES) assert.doesNotMatch(text, new RegExp(input.env[name]!.replace(/[-]/g, "\\-")));
  });

  it("refuse une clé maîtresse de mauvaise taille ou répétitive", () => {
    const input = base();
    input.env.SNOWFALL_MASTER_KEY = Buffer.alloc(16, 7).toString("base64");
    assert.match(failed(input, "master-key")!.detail, /32 octets/);
    input.env.SNOWFALL_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");
    assert.match(failed(input, "master-key")!.detail, /aléatoire/);
  });

  it("refuse une base sans TLS vérifié (require n'authentifie pas le serveur)", () => {
    const input = base();
    input.env.DATABASE_URL = "postgres://app@db/snowfall?sslmode=require";
    input.env.DATABASE_MIGRATION_URL = "postgres://mig@db/snowfall?sslmode=verify-fullx";
    const detail = failed(input, "database-tls")!.detail;
    assert.match(detail, /DATABASE_URL/);
    assert.match(detail, /DATABASE_MIGRATION_URL/);
  });

  it("refuse un KMS en jeton statique", () => {
    const input = base();
    input.env.VAULT_AUTH = "token";
    input.env.VAULT_TOKEN = "hvs.x";
    input.env.VAULT_ALLOW_STATIC_TOKEN = "true";
    const detail = failed(input, "kms")!.detail;
    assert.match(detail, /approle/);
    assert.match(detail, /VAULT_TOKEN/);
    assert.match(detail, /VAULT_ALLOW_STATIC_TOKEN/);
  });

  it("refuse des adresses publiques en HTTP, locales ou d'exemple", () => {
    const input = base();
    input.env.APP_ORIGIN = "http://chat.entreprise.fr";
    input.env.OIDC_ISSUER = "https://localhost:8080/realms/snowfall";
    input.env.KC_HOSTNAME = "https://auth.example.com";
    const detail = failed(input, "public-urls")!.detail;
    assert.match(detail, /APP_ORIGIN doit être en https/);
    assert.match(detail, /OIDC_ISSUER pointe vers une adresse locale/);
    assert.match(detail, /KC_HOSTNAME pointe vers une adresse locale ou d'exemple/);
  });

  it("refuse les garde-fous de développement restés désactivés", () => {
    const input = base();
    input.env.SANDBOX_REQUIRE_GVISOR = "false";
    input.env.ANTIVIRUS = "off";
    input.env.RATE_LIMIT_MAX = "100000";
    assert.equal(failed(input, "guards")!.detail.split(" ; ").length, 3);
  });

  it("refuse une sauvegarde sans copie hors site ou sans ses deux clés age", () => {
    const input = base();
    input.env.BACKUP_REMOTE = "";
    input.secretFiles.backup_recipients = `${ageKey("q")}\n# age1commentaire\n`;
    const detail = failed(input, "backups")!.detail;
    assert.match(detail, /2 clés publiques age/);
    assert.match(detail, /BACKUP_REMOTE vide/);
    const remote = base();
    remote.secretFiles["rclone.conf"] = null;
    assert.match(failed(remote, "backups")!.detail, /rclone\.conf absent/);
  });

  it("refuse des fichiers de secrets absents, et un jeton de métriques désaccordé", () => {
    const input = base();
    input.secretFiles.vault_secret_id = null;
    input.secretFiles.grafana_admin_password = "  \n";
    input.secretFiles.metrics_token = "un-autre-jeton";
    const detail = failed(input, "secret-files")!.detail;
    assert.match(detail, /vault_secret_id/);
    assert.match(detail, /grafana_admin_password/);
    assert.match(detail, /metrics_token différent/);
  });

  it("refuse la clé de l'autorité interne restée sur le serveur", () => {
    const input = base();
    input.caKeyPresent = true;
    assert.ok(failed(input, "ca-key"));
  });

  it("bloque un certificat expiré ou illisible, prévient 30 jours avant", () => {
    const expired = base();
    expired.now = new Date("2037-01-01T00:00:00Z");
    assert.match(failed(expired, "certificates")!.detail, /expiré/);

    const soon = base();
    soon.now = new Date("2036-11-01T00:00:00Z");
    const results = preflight(soon);
    assert.equal(results.find((r) => r.id === "certificates")!.ok, true);
    assert.match(results.find((r) => r.id === "certificates-renewal")!.detail, /expire dans 17 j/);
    assert.equal(ready(results), true, "un renouvellement proche avertit sans bloquer");

    const broken = base();
    broken.certs["infra/tls/x.crt"] = "pas un certificat";
    assert.match(failed(broken, "certificates")!.detail, /x\.crt illisible/);

    const none = base();
    none.certs = {};
    assert.match(failed(none, "certificates")!.detail, /aucun certificat/);
  });

  it("bloque sans gVisor ; Docker injoignable n'est qu'un avertissement", () => {
    const input = base();
    input.dockerRuntimes = ["runc"];
    assert.equal(failed(input, "gvisor")!.level, "block");
    input.dockerRuntimes = null;
    const r = failed(input, "gvisor")!;
    assert.equal(r.level, "warn");
    assert.equal(ready(preflight(input)), true);
  });

  it("prévient sans bloquer si le journal n'est ancré dans aucun SIEM", () => {
    const input = base();
    delete input.env.SIEM_WEBHOOK_URL;
    assert.equal(failed(input, "siem")!.level, "warn");
    assert.equal(ready(preflight(input)), true);
  });

  it("refuse le mode développement", () => {
    const input = base();
    input.env.NODE_ENV = "development";
    assert.ok(failed(input, "mode"));
  });

  it("weakSecret accepte une valeur aléatoire réaliste", () => {
    assert.equal(weakSecret("q3J9vX2bL7mR4tW8yZ1cN6pD"), null);
  });
});
