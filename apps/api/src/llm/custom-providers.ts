import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { OrganizationKeyring } from "../crypto/keyring.js";
import { withTenant, type TenantContext } from "../db/tenant.js";
import { API_KEY_PATTERN, keyHint } from "./keys.js";

// Fournisseurs personnalisés : un serveur compatible OpenAI (OpenRouter, Groq,
// Together, Azure…) ajouté par un administrateur pour son organisation.
// - Adresse HTTPS publique, vérifiée à l'ajout ET avant chaque appel (anti-SSRF) ;
//   les serveurs internes restent ceux de la plateforme (fournisseur « local »).
// - Clé facultative, chiffrée ; l'AAD lie la clé à l'organisation, au fournisseur
//   ET à son adresse : changer l'adresse en base ne détourne pas la clé.
// - Les modèles sont publiés sous le fournisseur « custom », nommés « <id>/<modèle> ».

/** Au plus 20 fournisseurs personnalisés par organisation. */
export const MAX_CUSTOM_PROVIDERS = 20;

/** custom : service en ligne (HTTPS publique) ; local : serveur de la liste blanche (local-endpoints.ts). */
export type EndpointKind = "custom" | "local";
/** icon : photo choisie comme logo (data URL), chiffrée en base ; null : logo par défaut. */
export type CustomProviderInfo = { id: string; name: string; kind: EndpointKind; baseUrl: string; hint: string | null; icon: string | null; createdAt: string };
export type CustomEndpoint = { id: string; name: string; kind?: EndpointKind | undefined; baseUrl: string; apiKey?: string | undefined };

export interface CustomProviderStore {
  /** Métadonnées : jamais la clé. */
  list(tenant: TenantContext): Promise<CustomProviderInfo[]>;
  /** Adresse et clé en clair, pour le serveur seulement. */
  endpoints(tenant: TenantContext): Promise<CustomEndpoint[]>;
  create(tenant: TenantContext, input: NewEndpoint): Promise<string>;
  remove(tenant: TenantContext, id: string): Promise<boolean>;
  /** Photo du fournisseur (déjà validée par la route) ; false : introuvable dans l'organisation. */
  setIcon(tenant: TenantContext, id: string, icon: string | null): Promise<boolean>;
  rename(tenant: TenantContext, id: string, name: string): Promise<boolean>;
}

export type NewEndpoint = { name: string; kind?: EndpointKind | undefined; baseUrl: string; apiKey?: string | undefined };

export const customProviderAad = (organizationId: string, id: string, baseUrl: string) => `model-provider:${organizationId}:${id}:${baseUrl}`;
/** La photo est liée à l'organisation et au fournisseur : recopiée ailleurs, elle ne se déchiffre pas. */
export const customProviderIconAad = (organizationId: string, id: string) => `model-provider-icon:${organizationId}:${id}`;

/** Sélection d'un modèle personnalisé : « <id du fournisseur>/<modèle> ». */
export function splitCustomModel(model: string): { endpointId: string; model: string } | null {
  const index = model.indexOf("/");
  if (index <= 0 || index === model.length - 1) return null;
  return { endpointId: model.slice(0, index), model: model.slice(index + 1) };
}

/**
 * fetch d'un fournisseur personnalisé : HTTPS seulement, adresse publique vérifiée
 * avant CHAQUE appel (le nom peut changer d'adresse après l'ajout), aucune
 * redirection suivie (sinon un serveur public renverrait vers le réseau interne).
 * Résiduel : entre la vérification et la connexion, le DNS peut changer ; en
 * production la sortie passe par le proxy, qui refuse lui-même les adresses internes.
 */
export function guardedFetch(checkAddress: (hostname: string) => Promise<void>, base: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.protocol !== "https:") throw new Error("INVALID_URL");
    await checkAddress(url.hostname);
    return base(input, { ...init, redirect: "error" });
  };
}

type Row = { id: string; name: string; kind: EndpointKind; baseUrl: string; apiKey: string | null; hint: string | null; icon: string | null; createdAt: Date };

function checkInput(input: NewEndpoint) {
  if (!input.name || input.name.length > 60) throw new Error("INVALID_NAME");
  // Local : http accepté (serveur de la liste blanche, vérifiée par la route) ; sinon HTTPS seulement.
  const scheme = input.kind === "local" ? /^https?:\/\// : /^https:\/\//;
  if (!scheme.test(input.baseUrl) || input.baseUrl.length > 500) throw new Error("INVALID_URL");
  if (input.apiKey !== undefined && !API_KEY_PATTERN.test(input.apiKey)) throw new Error("INVALID_API_KEY");
}

export class PostgresCustomProviderStore implements CustomProviderStore {
  constructor(
    private readonly pool: Pool,
    private readonly keyring: OrganizationKeyring,
  ) {}

  list(tenant: TenantContext) {
    return withTenant(this.pool, tenant, async (client) => {
      const result = await client.query<Row>(
        `SELECT id, name, kind, base_url AS "baseUrl", hint, icon, created_at AS "createdAt"
         FROM organization_model_providers WHERE organization_id = $1 ORDER BY created_at, id`,
        [tenant.organizationId],
      );
      const items: CustomProviderInfo[] = [];
      for (const row of result.rows) {
        const icon = row.icon ? await this.keyring.decrypt(client, tenant.organizationId, row.icon, customProviderIconAad(tenant.organizationId, row.id)) : null;
        items.push({ id: row.id, name: row.name, kind: row.kind, baseUrl: row.baseUrl, hint: row.hint, icon, createdAt: new Date(row.createdAt).toISOString() });
      }
      return items;
    });
  }

  endpoints(tenant: TenantContext) {
    return withTenant(this.pool, tenant, async (client) => {
      const result = await client.query<Row>(
        `SELECT id, name, kind, base_url AS "baseUrl", api_key AS "apiKey" FROM organization_model_providers WHERE organization_id = $1 ORDER BY created_at, id`,
        [tenant.organizationId],
      );
      const endpoints: CustomEndpoint[] = [];
      for (const row of result.rows) {
        const apiKey = row.apiKey ? await this.keyring.decrypt(client, tenant.organizationId, row.apiKey, customProviderAad(tenant.organizationId, row.id, row.baseUrl)) : undefined;
        endpoints.push({ id: row.id, name: row.name, kind: row.kind, baseUrl: row.baseUrl, apiKey });
      }
      return endpoints;
    });
  }

  create(tenant: TenantContext, input: NewEndpoint) {
    checkInput(input);
    return withTenant(this.pool, tenant, async (client) => {
      // Verrou de l'organisation : deux ajouts simultanés ne dépassent pas la limite.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('model-providers:' || $1))", [tenant.organizationId]);
      const count = await client.query<{ count: string }>("SELECT count(*) AS count FROM organization_model_providers WHERE organization_id = $1", [tenant.organizationId]);
      if (Number(count.rows[0]?.count ?? 0) >= MAX_CUSTOM_PROVIDERS) throw new Error("TOO_MANY_PROVIDERS");
      const id = randomUUID();
      const apiKey = input.apiKey ? await this.keyring.encrypt(client, tenant.organizationId, input.apiKey, customProviderAad(tenant.organizationId, id, input.baseUrl)) : null;
      await client.query(
        `INSERT INTO organization_model_providers (id, organization_id, name, kind, base_url, api_key, hint, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, tenant.organizationId, input.name, input.kind ?? "custom", input.baseUrl, apiKey, input.apiKey ? keyHint(input.apiKey) : null, tenant.userId],
      );
      return id;
    });
  }

  remove(tenant: TenantContext, id: string) {
    return withTenant(this.pool, tenant, async (client) => {
      const result = await client.query("DELETE FROM organization_model_providers WHERE organization_id = $1 AND id = $2", [tenant.organizationId, id]);
      return (result.rowCount ?? 0) > 0;
    });
  }

  setIcon(tenant: TenantContext, id: string, icon: string | null) {
    return withTenant(this.pool, tenant, async (client) => {
      const sealed = icon === null ? null : await this.keyring.encrypt(client, tenant.organizationId, icon, customProviderIconAad(tenant.organizationId, id));
      const result = await client.query("UPDATE organization_model_providers SET icon = $3 WHERE organization_id = $1 AND id = $2", [tenant.organizationId, id, sealed]);
      return (result.rowCount ?? 0) > 0;
    });
  }

  rename(tenant: TenantContext, id: string, name: string) {
    return withTenant(this.pool, tenant, async (client) => {
      const result = await client.query("UPDATE organization_model_providers SET name = $3 WHERE organization_id = $1 AND id = $2", [tenant.organizationId, id, name]);
      return (result.rowCount ?? 0) > 0;
    });
  }
}

/** Tests et développement sans base. */
export class MemoryCustomProviderStore implements CustomProviderStore {
  private readonly items = new Map<string, CustomEndpoint & { organizationId: string; createdAt: string; icon?: string | null }>();

  private of(tenant: TenantContext) {
    return [...this.items.values()].filter((item) => item.organizationId === tenant.organizationId);
  }

  async list(tenant: TenantContext) {
    return this.of(tenant).map((item) => ({ id: item.id, name: item.name, kind: item.kind ?? "custom", baseUrl: item.baseUrl, hint: item.apiKey ? keyHint(item.apiKey) : null, icon: item.icon ?? null, createdAt: item.createdAt }));
  }

  async endpoints(tenant: TenantContext) {
    return this.of(tenant).map(({ id, name, kind, baseUrl, apiKey }) => ({ id, name, kind: kind ?? "custom", baseUrl, apiKey }));
  }

  async create(tenant: TenantContext, input: NewEndpoint) {
    checkInput(input);
    if (this.of(tenant).length >= MAX_CUSTOM_PROVIDERS) throw new Error("TOO_MANY_PROVIDERS");
    const id = randomUUID();
    this.items.set(id, { id, organizationId: tenant.organizationId, name: input.name, kind: input.kind ?? "custom", baseUrl: input.baseUrl, apiKey: input.apiKey, createdAt: new Date().toISOString() });
    return id;
  }

  async remove(tenant: TenantContext, id: string) {
    const item = this.items.get(id);
    if (!item || item.organizationId !== tenant.organizationId) return false;
    return this.items.delete(id);
  }

  async setIcon(tenant: TenantContext, id: string, icon: string | null) {
    const item = this.items.get(id);
    if (!item || item.organizationId !== tenant.organizationId) return false;
    item.icon = icon;
    return true;
  }

  async rename(tenant: TenantContext, id: string, name: string) {
    const item = this.items.get(id);
    if (!item || item.organizationId !== tenant.organizationId) return false;
    item.name = name;
    return true;
  }
}
