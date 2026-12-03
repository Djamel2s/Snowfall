import { createHash } from "node:crypto";
import { createChatRunner, ProviderUnavailableError, type ChatModel, type ChatRunner } from "../graph/chat-graph.js";
import { createAnthropicModel, listAnthropicModels } from "./anthropic.js";
import { splitCustomModel, type CustomEndpoint } from "./custom-providers.js";
import { createGoogleModel, listGoogleModels } from "./google.js";
import { createMistralModel, listMistralModels } from "./mistral.js";
import { createOpenAiCompatibleModel, listOpenAiCompatibleModels } from "./openai.js";
import { listPresetModels, openAiPresets } from "./presets.js";
import {
  providerIds,
  type ModelInfo,
  type ModelSelection,
  type ProviderId,
  type ProviderSettings,
} from "./types.js";

export type ProviderCatalog = {
  id: ProviderId;
  available: boolean;
  models: ModelInfo[];
}[];

// Définie avec le graphe (les adaptateurs la lèvent aussi), réexportée ici pour les appelants.
export { ProviderUnavailableError };

export interface ModelRegistry {
  catalog(): Promise<ProviderCatalog>;
  /** Modèles d'un seul fournisseur (null : non configuré ou injoignable). */
  listModels?(id: ProviderId): Promise<ModelInfo[] | null>;
  /** Liste blanche : seul un modèle publié par un fournisseur configuré est accepté. */
  isAllowed(selection: ModelSelection): Promise<boolean>;
  /** Sans sélection : modèle par défaut de la plateforme. */
  runner(selection?: ModelSelection): ChatRunner;
  /** Fournisseur qui servira la sélection ("echo" : modèle local de développement). */
  providerFor(selection?: ModelSelection): ProviderId | "echo";
  /** Modèle des conversations sans agent ni modèle choisi. */
  defaultSelection?(): ModelSelection | undefined;
  /** Le modèle sait appeler des outils (boucle d'agent). */
  supportsTools?(selection?: ModelSelection): boolean;
  /** Origine de la clé qui sert ce fournisseur (vue d'une personne) ; absent : la plateforme. */
  keySource?(provider: ProviderId | "echo"): KeySource;
}

/** Registre vu par une personne (ou celui de la plateforme). */
export type ScopedModels = ModelRegistry;

export const isScopable = (registry: ModelRegistry): registry is ScopableRegistry => typeof (registry as Partial<ScopableRegistry>).withKeys === "function";

const CATALOG_TTL_MS = 10 * 60 * 1000;
/**
 * Échec mémorisé : un fournisseur injoignable ou une clé refusée n'est pas
 * réinterrogé à chaque ouverture (sinon chaque page attend son délai d'expiration).
 */
const FAILURE_TTL_MS = 60 * 1000;
/** Entrées gardées en mémoire par cache (une par clé et modèle) : bornées, les plus anciennes sortent. */
const CACHE_MAX = 500;

export type ProviderAdapter = {
  create(model: string): ChatModel;
  list(): Promise<ModelInfo[]>;
};

/** D'où vient la clé qui sert un fournisseur. */
export type KeySource = "platform" | "organization" | "personal";
/** Clés d'une personne (sa clé, sinon celle de son organisation), par fournisseur. */
export type ScopedKeys = Partial<Record<ProviderId, { apiKey: string; source: "organization" | "personal" }>>;

export interface ScopableRegistry extends ModelRegistry {
  /**
   * Vue d'une personne : ses clés remplacent celles de la plateforme pour ces fournisseurs ;
   * les fournisseurs personnalisés de son organisation sont publiés sous « custom ».
   */
  withKeys(keys: ScopedKeys, custom?: CustomEndpoint[]): ScopedModels;
  /** Vérifie un fournisseur personnalisé (liste ses modèles) ; lève s'il ne répond pas. */
  checkEndpoint(endpoint: Omit<CustomEndpoint, "id" | "name">): Promise<number>;
  /** Vérifie une clé auprès du fournisseur (liste ses modèles) ; lève si elle est refusée. */
  checkKey(provider: ProviderId, apiKey: string): Promise<number>;
  /** Fournisseurs configurés par la plateforme. */
  platformProviders(): ProviderId[];
}

/** Empreinte d'une clé : sépare les caches (jamais la clé elle-même en mémoire de cache ni en journal). */
const fingerprint = (apiKey: string) => createHash("sha256").update(apiKey).digest("hex").slice(0, 32);

function remember<V>(map: Map<string, V>, key: string, value: V) {
  map.delete(key);
  map.set(key, value);
  if (map.size > CACHE_MAX) map.delete(map.keys().next().value!);
  return value;
}

/** Caches partagés par toutes les vues, rangés par fournisseur ET empreinte de clé : une clé ne sert qu'à elle-même. */
class RegistryCore {
  readonly adapters = new Map<string, ProviderAdapter>();
  readonly catalogs = new Map<string, { at: number; models: ModelInfo[] }>();
  /** Dernier échec de liste, par fournisseur et empreinte de clé. */
  readonly failures = new Map<string, number>();
  readonly chatModels = new Map<string, ChatModel | undefined>();
  readonly runners = new Map<string, ChatRunner>();
}

type RegistryOptions = {
  /** Modèle des conversations sans agent. */
  defaultSelection?: ModelSelection | undefined;
  /** Repli de développement quand aucun modèle par défaut n'est configuré. */
  fallback?: ChatModel | undefined;
  /** Réglages d'un fournisseur servi par une clé de l'organisation ou personnelle (plafonds, délai, réflexion). */
  defaults?: Omit<ProviderSettings, "apiKey" | "baseUrl" | "tools"> | undefined;
  /** Tests : fabrique d'adaptateurs (sans réseau). */
  adapter?: ((id: ProviderId, settings: ProviderSettings) => ProviderAdapter) | undefined;
  /**
   * Fournisseurs personnalisés : fetch qui vérifie avant chaque appel que l'adresse
   * est publique et refuse les redirections (absent : derrière le proxy de sortie, ou tests).
   */
  customFetch?: typeof fetch | undefined;
  /** Serveurs locaux ajoutés depuis l'interface : fetch limité à la liste blanche (local-endpoints.ts). */
  localFetch?: typeof fetch | undefined;
  /** Serveurs locaux : le modèle sait appeler des outils (LOCAL_LLM_TOOLS). */
  localTools?: boolean | undefined;
};

class RegistryView implements ModelRegistry {
  constructor(
    protected readonly core: RegistryCore,
    protected readonly platform: Partial<Record<ProviderId, ProviderSettings>>,
    protected readonly options: RegistryOptions,
    private readonly keys: ScopedKeys = {},
    private readonly custom: CustomEndpoint[] = [],
  ) {}

  /**
   * Adaptateur d'un serveur ajouté par l'organisation, rangé par type, adresse ET
   * empreinte de clé. Service en ligne : fetch anti-SSRF (adresse publique) ;
   * serveur local : fetch limité à la liste blanche de la plateforme.
   */
  private endpointAdapter(endpoint: CustomEndpoint) {
    const local = endpoint.kind === "local";
    const key = `${local ? "local" : "custom"}:${endpoint.id}:${fingerprint(`${endpoint.baseUrl}\n${endpoint.apiKey ?? ""}`)}`;
    const settings: ProviderSettings = {
      maxOutputTokens: 4096,
      timeoutMs: 60_000,
      ...this.options.defaults,
      // Le client exige une clé : un serveur sans clé reçoit une valeur neutre.
      apiKey: endpoint.apiKey ?? "none",
      baseUrl: endpoint.baseUrl,
      tools: local ? this.options.localTools === true : true,
      fetch: local ? this.options.localFetch : this.options.customFetch,
    };
    const adapter = this.core.adapters.get(key) ?? remember(this.core.adapters, key, (this.options.adapter ?? adapterFor)(local ? "local" : "custom", settings));
    return { key, adapter };
  }

  private endpointsOf(kind: "custom" | "local") {
    return this.custom.filter((endpoint) => (endpoint.kind ?? "custom") === kind);
  }

  /** Modèles des serveurs de l'organisation : « <id>/<modèle> », libellés « <nom> · <modèle> ». */
  private async endpointModels(kind: "custom" | "local"): Promise<ModelInfo[] | null> {
    const endpoints = this.endpointsOf(kind);
    if (!endpoints.length) return null;
    const lists = await Promise.all(endpoints.map((endpoint) => this.modelsOfEndpoint(endpoint)));
    return lists.flat();
  }

  /** Modèles d'un seul serveur ajouté (vide : il ne répond pas). */
  async modelsOfEndpoint(endpoint: CustomEndpoint): Promise<ModelInfo[]> {
    const models = (await this.cachedList(this.endpointAdapter(endpoint))) ?? [];
    return models.map((model) => ({ id: `${endpoint.id}/${model.id}`, label: `${endpoint.name} · ${model.label}` }));
  }

  private async cachedList(found: { key: string; adapter: ProviderAdapter }): Promise<ModelInfo[] | null> {
    const cached = this.core.catalogs.get(found.key);
    if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.models;
    const failed = this.core.failures.get(found.key);
    if (failed !== undefined && Date.now() - failed < FAILURE_TTL_MS) return cached?.models ?? null;
    try {
      const models = await found.adapter.list();
      remember(this.core.catalogs, found.key, { at: Date.now(), models });
      this.core.failures.delete(found.key);
      return models;
    } catch {
      // Fournisseur injoignable ou clé refusée : on garde l'ancienne liste
      // si elle existe, sinon le fournisseur apparaît indisponible.
      remember(this.core.failures, found.key, Date.now());
      return cached?.models ?? null;
    }
  }

  /** Clé qui sert ce fournisseur dans cette vue : la sienne, sinon celle de la plateforme. */
  private entry(id: ProviderId): { key: string; settings: ProviderSettings; source: KeySource } | null {
    if (id === "custom") return null;
    const own = id === "local" ? undefined : this.keys[id];
    if (own) {
      const base = this.platform[id] ?? { maxOutputTokens: 4096, timeoutMs: 60_000, ...this.options.defaults };
      // Adresse officielle du fournisseur : jamais celle d'un serveur configuré pour la plateforme.
      const settings: ProviderSettings = { ...base, apiKey: own.apiKey };
      delete settings.baseUrl;
      return { key: `${id}:${fingerprint(own.apiKey)}`, settings, source: own.source };
    }
    const settings = this.platform[id];
    return settings ? { key: `${id}:platform`, settings, source: "platform" } : null;
  }

  private adapter(id: ProviderId) {
    const entry = this.entry(id);
    if (!entry) return null;
    const adapter = this.core.adapters.get(entry.key) ?? remember(this.core.adapters, entry.key, (this.options.adapter ?? adapterFor)(id, entry.settings));
    return { key: entry.key, adapter };
  }

  keySource(provider: ProviderId | "echo"): KeySource {
    if (provider === "custom") return "organization";
    return provider === "echo" ? "platform" : (this.entry(provider)?.source ?? "platform");
  }

  async listModels(id: ProviderId): Promise<ModelInfo[] | null> {
    if (id === "custom") return this.endpointModels("custom");
    const found = this.adapter(id);
    const listed = found ? this.cachedList(found) : Promise.resolve(null);
    if (id !== "local") return listed;
    // Local : le serveur de la configuration, puis ceux ajoutés depuis l'interface.
    const [platform, added] = await Promise.all([listed, this.endpointModels("local")]);
    return platform === null && added === null ? null : [...(platform ?? []), ...(added ?? [])];
  }

  async catalog(): Promise<ProviderCatalog> {
    return Promise.all(
      providerIds.map(async (id) => {
        const models = await this.listModels(id);
        return { id, available: models !== null && models.length > 0, models: models ?? [] };
      }),
    );
  }

  async isAllowed({ provider, model }: ModelSelection) {
    const models = await this.listModels(provider);
    return models?.some((item) => item.id === model) ?? false;
  }

  defaultSelection() {
    return this.options.defaultSelection;
  }

  providerFor(selection?: ModelSelection): ProviderId | "echo" {
    return (selection ?? this.options.defaultSelection)?.provider ?? "echo";
  }

  private model(selection?: ModelSelection) {
    const target = selection ?? this.options.defaultSelection;
    if (!target) return { key: "fallback", model: this.options.fallback };
    // Local « <id>/<modèle> » : un serveur ajouté par l'organisation ; sinon celui de la configuration
    // (un modèle comme « Qwen/Qwen3-8B » n'a pas d'identifiant de serveur devant).
    const localParts = target.provider === "local" ? splitCustomModel(target.model) : null;
    const localEndpoint = localParts && this.endpointsOf("local").find((item) => item.id === localParts.endpointId);
    if (localParts && localEndpoint) {
      const found = this.endpointAdapter(localEndpoint);
      const key = `${found.key}:${localParts.model}`;
      if (!this.core.chatModels.has(key)) remember(this.core.chatModels, key, found.adapter.create(localParts.model));
      return { key, model: this.core.chatModels.get(key) };
    }
    if (target.provider === "custom") {
      // « <id>/<modèle> » : seulement un fournisseur de cette organisation.
      const parts = splitCustomModel(target.model);
      const endpoint = parts && this.endpointsOf("custom").find((item) => item.id === parts.endpointId);
      if (!parts || !endpoint) return { key: "custom:none", model: undefined };
      const found = this.endpointAdapter(endpoint);
      const key = `${found.key}:${parts.model}`;
      if (!this.core.chatModels.has(key)) remember(this.core.chatModels, key, found.adapter.create(parts.model));
      return { key, model: this.core.chatModels.get(key) };
    }
    const found = this.adapter(target.provider);
    if (!found) return { key: `${target.provider}:none`, model: undefined };
    const key = `${found.key}:${target.model}`;
    if (!this.core.chatModels.has(key)) remember(this.core.chatModels, key, found.adapter.create(target.model));
    return { key, model: this.core.chatModels.get(key) };
  }

  supportsTools(selection?: ModelSelection) {
    return this.model(selection).model?.supportsTools ?? false;
  }

  runner(selection?: ModelSelection): ChatRunner {
    const { key, model } = this.model(selection);
    if (!model) {
      return async () => {
        throw new ProviderUnavailableError();
      };
    }
    return this.core.runners.get(key) ?? remember(this.core.runners, key, createChatRunner(model));
  }
}

/** Registre de la plateforme (clés de la configuration) ; withKeys donne la vue d'une personne. */
export class ProviderRegistry extends RegistryView implements ScopableRegistry {
  constructor(providers: Partial<Record<ProviderId, ProviderSettings>>, options: RegistryOptions = {}) {
    const platform: Partial<Record<ProviderId, ProviderSettings>> = {};
    for (const id of providerIds) if (providers[id]) platform[id] = providers[id];
    super(new RegistryCore(), platform, options);
  }

  platformProviders() {
    return providerIds.filter((id) => this.platform[id] !== undefined);
  }

  withKeys(keys: ScopedKeys, custom: CustomEndpoint[] = []) {
    return new RegistryView(this.core, this.platform, this.options, keys, custom);
  }

  async checkEndpoint(endpoint: Omit<CustomEndpoint, "id" | "name">) {
    const view = new RegistryView(new RegistryCore(), this.platform, this.options);
    const models = await view.modelsOfEndpoint({ ...endpoint, id: "check", name: "check" });
    if (!models.length) throw new Error("ENDPOINT_REJECTED");
    return models.length;
  }

  async checkKey(provider: ProviderId, apiKey: string) {
    const view = new RegistryView(new RegistryCore(), this.platform, this.options, { [provider]: { apiKey, source: "personal" } });
    const models = await view.listModels(provider);
    if (!models?.length) throw new Error("KEY_REJECTED");
    return models.length;
  }
}

function adapterFor(id: ProviderId, settings: ProviderSettings): ProviderAdapter {
  switch (id) {
    case "mistral":
      return {
        create: (model) => createMistralModel(model, settings),
        list: () => listMistralModels(settings),
      };
    case "anthropic":
      return {
        create: (model) => createAnthropicModel(model, settings),
        list: () => listAnthropicModels(settings),
      };
    case "google":
      return {
        create: (model) => createGoogleModel(model, settings),
        list: () => listGoogleModels(settings),
      };
    case "openai":
    case "local":
    case "custom":
      return {
        create: (model) => createOpenAiCompatibleModel(id, model, settings, { tools: settings.tools === true }),
        list: () => listOpenAiCompatibleModels(id, settings),
      };
    default: {
      // Préréglé : adresse officielle imposée, quelle que soit la configuration.
      const fixed: ProviderSettings = { ...settings, baseUrl: openAiPresets[id].baseUrl, fetch: undefined };
      return {
        create: (model) => createOpenAiCompatibleModel(id, model, fixed, { tools: true }),
        list: () => listPresetModels(id, settings.apiKey),
      };
    }
  }
}
