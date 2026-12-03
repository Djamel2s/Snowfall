import { readFileSync } from "node:fs";
import { z } from "zod";
import type { VaultAuthSettings } from "./crypto/vault.js";
import { presetProviderIds, type ModelSelection, type ProviderId } from "./llm/types.js";
import { assertSocketInProduction } from "./security/local-endpoint.js";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().positive().default(3001),
  APP_ORIGIN: z.url().default("http://localhost:5173"),
  OIDC_ISSUER: z.url(),
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: z.string().min(32),
  SNOWFALL_MASTER_KEY: z.string().min(1),
  TRUST_PROXY: z.string().optional(),
  REDIS_URL: z.string().optional(),
  MISTRAL_API_KEY: z.string().optional(),
  MISTRAL_MODEL: z.string().min(1).default("mistral-small-latest"),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  GOOGLE_API_KEY: z.string().optional(),
  // Gemini 3+ : niveau de réflexion imposé (les modèles « lite » ne réfléchissent pas par défaut). Vide : celui du modèle.
  GOOGLE_THINKING_LEVEL: z.union([z.enum(["minimal", "low", "medium", "high"]), z.literal("")]).optional(),
  LOCAL_LLM_BASE_URL: z.union([z.url(), z.literal("")]).optional(),
  LOCAL_LLM_API_KEY: z.string().optional(),
  // Le modèle local sait appeler des outils (Ollama, vLLM avec un modèle compatible).
  LOCAL_LLM_TOOLS: z.enum(["true", "false"]).default("false"),
  // Serveurs locaux ajoutés depuis l'interface (Ollama, LM Studio, vLLM…) : seuls ces
  // hôtes sont acceptés (« hôte » ou « hôte:port », séparés par des virgules).
  // Absent : localhost en développement, aucun en production (fonction coupée).
  LOCAL_LLM_ALLOWED_HOSTS: z.string().max(2_000).optional(),
  // Boucle d'agent : aller-retour modèle ↔ outils au maximum par réponse.
  AGENT_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(6),
  // Plafonds par réponse : tokens (toutes étapes) et durée d'exécution active (hors pauses de validation).
  AGENT_MAX_TOKENS: z.coerce.number().int().min(10_000).max(5_000_000).default(400_000),
  AGENT_MAX_SECONDS: z.coerce.number().int().min(30).max(3_600).default(600),
  // "fournisseur:modèle" des conversations sans agent, ex. "mistral:mistral-small-latest".
  LLM_DEFAULT_MODEL: z
    .string()
    .regex(new RegExp(String.raw`^(mistral|openai|anthropic|google|local|${presetProviderIds.join("|")}):[\w.:\/-]{1,120}$`))
    .optional()
    .or(z.literal("")),
  // Inclut le raisonnement des modèles qui « réfléchissent » avant de répondre.
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(64_000).default(16_000),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(60_000),
  // Scopes OIDC en plus de "openid profile email" ; "organization" active le
  // SSO par organisation (le scope doit être assigné au client dans Keycloak).
  OIDC_EXTRA_SCOPES: z.string().regex(/^[a-z_:-]*( [a-z_:-]+)*$/).default(""),
  // Chiffrement des clés d'organisation : "local" (KEK dérivée de
  // SNOWFALL_MASTER_KEY) ou "vault" (HashiCorp Vault / OpenBao Transit).
  KMS_PROVIDER: z.enum(["local", "vault"]).default("local"),
  VAULT_ADDR: z.url().optional(),
  // Authentification au KMS : AppRole (production) ou jeton statique (dev).
  VAULT_AUTH: z.enum(["token", "approle"]).optional(),
  VAULT_TOKEN: z.string().optional(),
  VAULT_ROLE_ID: z.string().optional(),
  VAULT_SECRET_ID: z.string().optional(),
  VAULT_SECRET_ID_FILE: z.string().optional(),
  VAULT_APPROLE_MOUNT: z.string().regex(/^[\w-]+$/).default("approle"),
  VAULT_NAMESPACE: z.string().optional(),
  VAULT_TRANSIT_MOUNT: z.string().regex(/^[\w-]+$/).default("transit"),
  VAULT_TRANSIT_KEY: z.string().regex(/^[\w-]+$/).default("snowfall"),
  // Copie des événements d'audit vers un SIEM (en plus de la base).
  AUDIT_STDOUT: z.enum(["true", "false"]).default("true"),
  SIEM_WEBHOOK_URL: z.union([z.url(), z.literal("")]).optional(),
  SIEM_WEBHOOK_TOKEN: z.string().optional(),
  SIEM_FORMAT: z.enum(["json", "splunk-hec"]).default("json"),
  // Bases de connaissances : modèle d'embeddings par fournisseur. Le local
  // (Ollama, vLLM…) n'est proposé que si LOCAL_EMBEDDING_MODEL est défini.
  EMBEDDING_MODEL_MISTRAL: z.string().regex(/^[\w.:\/-]{1,120}$/).default("mistral-embed"),
  EMBEDDING_MODEL_OPENAI: z.string().regex(/^[\w.:\/-]{1,120}$/).default("text-embedding-3-small"),
  EMBEDDING_MODEL_GOOGLE: z.string().regex(/^[\w.:\/-]{1,120}$/).default("gemini-embedding-001"),
  LOCAL_EMBEDDING_MODEL: z.union([z.string().regex(/^[\w.:\/-]{1,120}$/), z.literal("")]).optional(),
  // Serveur d'embeddings dédié (Text Embeddings Inference, vLLM…), compatible
  // OpenAI ; à défaut, celui du modèle de chat local (LOCAL_LLM_BASE_URL).
  LOCAL_EMBEDDING_BASE_URL: z.union([z.url(), z.literal("")]).optional(),
  LOCAL_EMBEDDING_API_KEY: z.string().optional(),
  // Import de pages web (à couper si la plateforme n'a pas d'accès sortant contrôlé).
  KNOWLEDGE_LINKS: z.enum(["on", "off"]).default("on"),
  // Reclassement des passages (cross-encoder servi par vLLM, Infinity ou TEI).
  RERANK_BASE_URL: z.union([z.url(), z.literal("")]).optional(),
  RERANK_MODEL: z.string().regex(/^[\w.:\/-]{1,120}$/).default("BAAI/bge-reranker-v2-m3"),
  RERANK_API_KEY: z.string().optional(),
  RERANK_API: z.enum(["cohere", "tei"]).default("cohere"),
  // "local" : service hébergé par la plateforme (utilisable pour les bases
  // confidentielles) ; "external" : jamais pour une base confidentielle.
  RERANK_SCOPE: z.enum(["local", "external"]).default("local"),
  RERANK_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.02),
  RERANK_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(8_000),
  // Passages reclassés par question : 10 suffit au CPU, 30 avec un GPU.
  RERANK_CANDIDATES: z.coerce.number().int().min(2).max(50).default(10),
  // Antivirus des fichiers reçus (ClamAV). Par défaut : actif en production
  // (refus si le service est injoignable), désactivé en développement.
  ANTIVIRUS: z.enum(["clamav", "off"]).optional(),
  CLAMAV_HOST: z.string().regex(/^[\w.-]{1,253}$/).default("clamav"),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
  // ClamAV derrière son mandataire TLS (production) : connexion chiffrée, certificat vérifié.
  CLAMAV_TLS: z.enum(["true", "false"]).default("false"),
  // TLS de l'API elle-même (production : nginx, Keycloak et Prometheus lui parlent en TLS 1.3).
  TLS_CERT_FILE: z.string().optional(),
  // Limite par adresse et par minute : seulement pour un banc de charge (refusée en production).
  RATE_LIMIT_MAX: z.coerce.number().int().positive().optional(),
  TLS_KEY_FILE: z.string().optional(),
  ANTIVIRUS_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(60_000),
  // Proxy de sortie (Squid) pour l'import de liens ; les SDK des fournisseurs
  // passent par HTTPS_PROXY (NODE_USE_ENV_PROXY=1).
  EGRESS_PROXY_URL: z.union([z.url(), z.literal("")]).optional(),
  // Métriques Prometheus sur un port dédié (jamais publié par nginx).
  METRICS_PORT: z.coerce.number().int().min(0).max(65_535).default(9464),
  METRICS_HOST: z.string().default("127.0.0.1"),
  METRICS_TOKEN: z.string().optional(),
  // Recherche web des agents : SearXNG auto-hébergé (ex. http://searxng:8080). Absent : indisponible.
  WEB_SEARCH_URL: z.union([z.url(), z.literal("")]).optional(),
  // Interpréteur de code : socket Unix du bac à sable (ex. /run/sandbox/sandbox.sock). Absent : indisponible.
  SANDBOX_SOCKET: z.string().optional(),
  // OCR local des documents numérisés : socket Unix du service (ex. /run/ocr/ocr.sock). Absent : non lus.
  OCR_SOCKET: z.string().optional(),
  // Voix locale (API audio compatible OpenAI, ex. Speaches) : dictée et lecture. Absent : désactivée.
  STT_URL: z.url().optional(),
  STT_MODEL: z.string().min(1).max(200).optional(),
  TTS_URL: z.url().optional(),
  TTS_MODEL: z.string().min(1).max(200).optional(),
  TTS_VOICE: z.string().min(1).max(100).optional(),
  // Génération d'images locale (API images compatible OpenAI). Absent : indisponible.
  IMAGE_URL: z.url().optional(),
  IMAGE_MODEL: z.string().min(1).max(200).optional(),
  // Service de décision local (routage des modèles) : socket Unix. Absent : heuristique seule.
  DECISION_SOCKET: z.string().optional(),
  // Serveurs d'outils MCP (ajoutés et approuvés par les admins). Désactivé par défaut.
  MCP_ENABLED: z.enum(["true", "false"]).default("false"),
  // Traces des agents (OpenTelemetry → Langfuse auto-hébergé). Absent : aucune trace.
  LANGFUSE_BASE_URL: z.union([z.url(), z.literal("")]).optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY_FILE: z.string().optional(),
  // Contenu des traces : masqué (données personnelles retirées) ou aucun.
  TRACE_CONTENT: z.enum(["masked", "none"]).default("masked"),
  TRACE_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
});

export type AppConfig = {
  nodeEnv: "development" | "test" | "production";
  host: string;
  port: number;
  appOrigin: string;
  oidc: { issuer: string; clientId: string; clientSecret: string };
  masterKey: string;
  trustProxy: boolean | string;
  redisUrl: string | undefined;
  cookieSecure: boolean;
  llm: {
    mistralApiKey: string | undefined;
    openaiApiKey: string | undefined;
    anthropicApiKey: string | undefined;
    googleApiKey: string | undefined;
    googleThinkingLevel: "minimal" | "low" | "medium" | "high" | undefined;
    localBaseUrl: string | undefined;
    localApiKey: string | undefined;
    localTools: boolean;
    /** Hôtes autorisés pour les serveurs locaux ajoutés depuis l'interface (vide : coupé). */
    localAllowedHosts: string[];
    agentMaxSteps: number;
    agentMaxTokens: number;
    agentMaxSeconds: number;
    defaultSelection: ModelSelection | undefined;
    maxOutputTokens: number;
    timeoutMs: number;
  };
  oidcExtraScopes: string[];
  kms:
    | { provider: "local" }
    | {
        provider: "vault";
        address: string;
        auth: VaultAuthSettings;
        namespace: string | undefined;
        mount: string;
        key: string;
      };
  audit: {
    stdout: boolean;
    siem: { url: string; token: string | undefined; format: "json" | "splunk-hec" } | undefined;
  };
  antivirus: { host: string; port: number; timeoutMs: number; tls: boolean } | undefined;
  /** Certificat de l'API (TLS 1.3) ; absent : HTTP (développement). */
  tls: { certFile: string; keyFile: string } | undefined;
  rateLimitMax: number | undefined;
  egressProxy: string | undefined;
  metrics: { host: string; port: number; token: string | undefined } | undefined;
  tracing: { baseUrl: string; publicKey: string; secretKey: string; content: "masked" | "none"; retentionDays: number } | undefined;
  webSearchUrl: string | undefined;
  sandboxSocket: string | undefined;
  ocrSocket: string | undefined;
  speech: { stt?: { baseUrl: string; model: string }; tts?: { baseUrl: string; model: string; voice?: string } };
  images: { baseUrl: string; model: string } | undefined;
  decisionSocket: string | undefined;
  mcpEnabled: boolean;
  knowledge: {
    embeddingModels: { mistral: string; openai: string; google: string; local: string | undefined };
    localEmbedding: { baseUrl: string; apiKey: string } | undefined;
    links: boolean;
    rerank:
      | { baseUrl: string; model: string; apiKey: string | undefined; api: "cohere" | "tei"; local: boolean; minScore: number; timeoutMs: number; candidates: number }
      | undefined;
  };
};

/**
 * Réglages KMS seuls (scripts d'exploitation : rotation des clés), sans
 * exiger le reste de la configuration de l'API.
 */
export function loadKmsConfig(env: NodeJS.ProcessEnv = process.env): { masterKey: string; kms: AppConfig["kms"] } {
  const parsed = envSchema
    .pick({
      NODE_ENV: true,
      SNOWFALL_MASTER_KEY: true,
      KMS_PROVIDER: true,
      VAULT_ADDR: true,
      VAULT_AUTH: true,
      VAULT_TOKEN: true,
      VAULT_ROLE_ID: true,
      VAULT_SECRET_ID: true,
      VAULT_SECRET_ID_FILE: true,
      VAULT_APPROLE_MOUNT: true,
      VAULT_NAMESPACE: true,
      VAULT_TRANSIT_MOUNT: true,
      VAULT_TRANSIT_KEY: true,
    })
    .safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuration KMS invalide : ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
  }
  const e = parsed.data;
  const production = e.NODE_ENV === "production";
  const method = e.VAULT_AUTH ?? (e.VAULT_ROLE_ID ? "approle" : "token");
  if (e.KMS_PROVIDER === "vault") {
    if (!e.VAULT_ADDR) throw new Error("KMS_PROVIDER=vault exige VAULT_ADDR.");
    if (method === "token" && !e.VAULT_TOKEN) throw new Error("VAULT_AUTH=token exige VAULT_TOKEN.");
    if (method === "approle" && (!e.VAULT_ROLE_ID || !(e.VAULT_SECRET_ID || e.VAULT_SECRET_ID_FILE))) {
      throw new Error("VAULT_AUTH=approle exige VAULT_ROLE_ID et VAULT_SECRET_ID_FILE (ou VAULT_SECRET_ID).");
    }
    // Un jeton statique ne s'expire ni ne se renouvelle : refusé en production.
    if (production && method === "token" && process.env.VAULT_ALLOW_STATIC_TOKEN !== "true") {
      throw new Error("En production, utiliser VAULT_AUTH=approle (jeton statique refusé).");
    }
  }
  const auth: VaultAuthSettings =
    method === "approle"
      ? { method, roleId: e.VAULT_ROLE_ID!, secretId: e.VAULT_SECRET_ID, secretIdFile: e.VAULT_SECRET_ID_FILE, mount: e.VAULT_APPROLE_MOUNT }
      : { method, token: e.VAULT_TOKEN ?? "" };
  return {
    masterKey: e.SNOWFALL_MASTER_KEY,
    kms:
      e.KMS_PROVIDER === "vault"
        ? {
            provider: "vault",
            address: e.VAULT_ADDR!.replace(/\/$/, ""),
            auth,
            namespace: e.VAULT_NAMESPACE || undefined,
            mount: e.VAULT_TRANSIT_MOUNT,
            key: e.VAULT_TRANSIT_KEY,
          }
        : { provider: "local" },
  };
}

/** Traces : base Langfuse et clés du projet ; secret lu de préférence dans un fichier (secret Docker). */
function tracingConfig(e: z.infer<typeof envSchema>): AppConfig["tracing"] {
  if (!e.LANGFUSE_BASE_URL) return undefined;
  const secretKey = e.LANGFUSE_SECRET_KEY_FILE ? readFileSync(e.LANGFUSE_SECRET_KEY_FILE, "utf8").trim() : e.LANGFUSE_SECRET_KEY;
  if (!e.LANGFUSE_PUBLIC_KEY || !secretKey) {
    throw new Error("LANGFUSE_BASE_URL exige LANGFUSE_PUBLIC_KEY et LANGFUSE_SECRET_KEY_FILE (ou LANGFUSE_SECRET_KEY).");
  }
  return {
    baseUrl: e.LANGFUSE_BASE_URL.replace(/\/$/, ""),
    publicKey: e.LANGFUSE_PUBLIC_KEY,
    secretKey,
    content: e.TRACE_CONTENT,
    retentionDays: e.TRACE_RETENTION_DAYS,
  };
}

// Liste explicite d'IP/CIDR des reverse proxies (ex. "10.0.0.5,10.0.1.0/24").
// "true" fait confiance à tout X-Forwarded-For : à éviter hors réseau maîtrisé.
function parseTrustProxy(value: string | undefined): boolean | string {
  if (!value || value === "false") return false;
  if (value === "true") return true;
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);

  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Configuration invalide ou incomplète : ${fields}`);
  }

  const e = parsed.data;
  const appOrigin = new URL(e.APP_ORIGIN).origin;
  const production = e.NODE_ENV === "production";

  if (production && !appOrigin.startsWith("https://")) {
    throw new Error("APP_ORIGIN doit être en HTTPS en production.");
  }
  // Sans modèle par défaut explicite : Mistral si sa clé est fournie.
  const defaultSelection: ModelSelection | undefined = e.LLM_DEFAULT_MODEL
    ? {
        provider: e.LLM_DEFAULT_MODEL.split(":")[0] as ProviderId,
        model: e.LLM_DEFAULT_MODEL.slice(e.LLM_DEFAULT_MODEL.indexOf(":") + 1),
      }
    : e.MISTRAL_API_KEY
      ? { provider: "mistral", model: e.MISTRAL_MODEL }
      : undefined;

  if (production && !defaultSelection) {
    throw new Error(
      "LLM_DEFAULT_MODEL (ou MISTRAL_API_KEY) est obligatoire en production : le modèle echo est réservé au développement.",
    );
  }
  if (production && e.RATE_LIMIT_MAX) {
    throw new Error("RATE_LIMIT_MAX sert au banc de charge : refusé en production.");
  }
  if (production && !e.OIDC_ISSUER.startsWith("https://")) {
    throw new Error("OIDC_ISSUER doit être en HTTPS en production.");
  }
  if (production && e.KMS_PROVIDER === "vault" && !e.VAULT_ADDR!.startsWith("https://")) {
    throw new Error("VAULT_ADDR doit être en HTTPS en production.");
  }
  // Services isolés : socket Unix ; tcp://127.0.0.1 seulement en développement (pont local).
  assertSocketInProduction("SANDBOX_SOCKET", e.SANDBOX_SOCKET, production);
  assertSocketInProduction("OCR_SOCKET", e.OCR_SOCKET, production);
  assertSocketInProduction("DECISION_SOCKET", e.DECISION_SOCKET, production);
  // MCP : en production, les serveurs ne sont joints QUE par le proxy de sortie
  // (liste de domaines, résolution DNS et refus des adresses internes chez lui).
  if (production && e.MCP_ENABLED === "true" && (!env.HTTPS_PROXY || env.NODE_USE_ENV_PROXY !== "1")) {
    throw new Error("MCP_ENABLED exige en production le proxy de sortie (HTTPS_PROXY et NODE_USE_ENV_PROXY=1).");
  }
  if (production && e.SIEM_WEBHOOK_URL && !e.SIEM_WEBHOOK_URL.startsWith("https://")) {
    throw new Error("SIEM_WEBHOOK_URL doit être en HTTPS en production.");
  }

  return {
    nodeEnv: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    appOrigin,
    oidc: {
      issuer: e.OIDC_ISSUER.replace(/\/$/, ""),
      clientId: e.OIDC_CLIENT_ID,
      clientSecret: e.OIDC_CLIENT_SECRET,
    },
    masterKey: e.SNOWFALL_MASTER_KEY,
    trustProxy: parseTrustProxy(e.TRUST_PROXY),
    redisUrl: e.REDIS_URL || undefined,
    cookieSecure: appOrigin.startsWith("https://"),
    llm: {
      mistralApiKey: e.MISTRAL_API_KEY || undefined,
      openaiApiKey: e.OPENAI_API_KEY || undefined,
      anthropicApiKey: e.ANTHROPIC_API_KEY || undefined,
      googleApiKey: e.GOOGLE_API_KEY || undefined,
      googleThinkingLevel: e.GOOGLE_THINKING_LEVEL || undefined,
      localBaseUrl: e.LOCAL_LLM_BASE_URL || undefined,
      localApiKey: e.LOCAL_LLM_API_KEY || undefined,
      localTools: e.LOCAL_LLM_TOOLS === "true",
      localAllowedHosts: localAllowedHosts(e.LOCAL_LLM_ALLOWED_HOSTS, production),
      agentMaxSteps: e.AGENT_MAX_STEPS,
      agentMaxTokens: e.AGENT_MAX_TOKENS,
      agentMaxSeconds: e.AGENT_MAX_SECONDS,
      defaultSelection,
      maxOutputTokens: e.LLM_MAX_OUTPUT_TOKENS,
      timeoutMs: e.LLM_TIMEOUT_MS,
    },
    oidcExtraScopes: e.OIDC_EXTRA_SCOPES.split(" ").filter(Boolean),
    kms: loadKmsConfig(env).kms,
    audit: {
      stdout: e.AUDIT_STDOUT === "true",
      siem: e.SIEM_WEBHOOK_URL
        ? { url: e.SIEM_WEBHOOK_URL, token: e.SIEM_WEBHOOK_TOKEN || undefined, format: e.SIEM_FORMAT }
        : undefined,
    },
    antivirus:
      (e.ANTIVIRUS ?? (production ? "clamav" : "off")) === "clamav"
        ? { host: e.CLAMAV_HOST, port: e.CLAMAV_PORT, timeoutMs: e.ANTIVIRUS_TIMEOUT_MS, tls: e.CLAMAV_TLS === "true" }
        : undefined,
    tls: e.TLS_CERT_FILE && e.TLS_KEY_FILE ? { certFile: e.TLS_CERT_FILE, keyFile: e.TLS_KEY_FILE } : undefined,
    rateLimitMax: e.RATE_LIMIT_MAX,
    egressProxy: e.EGRESS_PROXY_URL || undefined,
    // METRICS_PORT=0 désactive l'exposition.
    metrics: e.METRICS_PORT ? { host: e.METRICS_HOST, port: e.METRICS_PORT, token: e.METRICS_TOKEN || undefined } : undefined,
    tracing: tracingConfig(e),
    webSearchUrl: e.WEB_SEARCH_URL ? e.WEB_SEARCH_URL.replace(/\/$/, "") : undefined,
    sandboxSocket: e.SANDBOX_SOCKET || undefined,
    ocrSocket: e.OCR_SOCKET || undefined,
    images: e.IMAGE_URL && e.IMAGE_MODEL ? { baseUrl: e.IMAGE_URL, model: e.IMAGE_MODEL } : undefined,
    decisionSocket: e.DECISION_SOCKET || undefined,
    speech: {
      ...(e.STT_URL && e.STT_MODEL ? { stt: { baseUrl: e.STT_URL, model: e.STT_MODEL } } : {}),
      ...(e.TTS_URL && e.TTS_MODEL ? { tts: { baseUrl: e.TTS_URL, model: e.TTS_MODEL, ...(e.TTS_VOICE ? { voice: e.TTS_VOICE } : {}) } } : {}),
    },
    mcpEnabled: e.MCP_ENABLED === "true",
    knowledge: {
      embeddingModels: {
        mistral: e.EMBEDDING_MODEL_MISTRAL,
        openai: e.EMBEDDING_MODEL_OPENAI,
        google: e.EMBEDDING_MODEL_GOOGLE,
        local: e.LOCAL_EMBEDDING_MODEL || undefined,
      },
      links: e.KNOWLEDGE_LINKS === "on",
      localEmbedding:
        e.LOCAL_EMBEDDING_BASE_URL || e.LOCAL_LLM_BASE_URL
          ? {
              baseUrl: (e.LOCAL_EMBEDDING_BASE_URL || e.LOCAL_LLM_BASE_URL)!,
              apiKey: e.LOCAL_EMBEDDING_API_KEY || e.LOCAL_LLM_API_KEY || "local",
            }
          : undefined,
      rerank: e.RERANK_BASE_URL
        ? {
            baseUrl: e.RERANK_BASE_URL,
            model: e.RERANK_MODEL,
            apiKey: e.RERANK_API_KEY || undefined,
            api: e.RERANK_API,
            local: e.RERANK_SCOPE === "local",
            minScore: e.RERANK_MIN_SCORE,
            timeoutMs: e.RERANK_TIMEOUT_MS,
            candidates: e.RERANK_CANDIDATES,
          }
        : undefined,
    },
  };
}

/**
 * Liste blanche des serveurs locaux ajoutés depuis l'interface. Une adresse privée
 * tapée par un administrateur ferait du serveur une sonde du réseau interne (SSRF) :
 * seuls les hôtes choisis par l'exploitant de la plateforme sont acceptés.
 */
export function localAllowedHosts(raw: string | undefined, production: boolean): string[] {
  // Absente ou vide (le .env.example la laisse vide) : la valeur par défaut.
  if (raw === undefined || !raw.trim()) return production ? [] : ["localhost", "127.0.0.1", "host.docker.internal"];
  const hosts = raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  for (const host of hosts) {
    if (!/^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(host)) throw new Error(`LOCAL_LLM_ALLOWED_HOSTS : hôte invalide « ${host} ».`);
  }
  return hosts;
}
