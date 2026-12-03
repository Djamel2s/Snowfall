import { LinkError, validateUrl } from "../knowledge/safe-fetch.js";

// Recherche web par SearXNG auto-hébergé : un métamoteur qui interroge les
// moteurs publics à notre place, via le proxy de sortie. Les moteurs voient la
// requête, jamais l'utilisateur (ni son adresse, ni ses cookies).

export type WebResult = { title: string; url: string; snippet: string };

export type SearchOptions = {
  language?: string | undefined;
  signal?: AbortSignal | undefined;
  /** Garde seulement les résultats utiles (pertinence) AVANT de juger s'il y en a assez. */
  keep?: ((result: WebResult) => boolean) | undefined;
};

/** Résultats ; `unresponsive` : moteurs muets alors que les résultats sont maigres (réponse peut-être incomplète). */
export type WebResults = WebResult[] & { unresponsive?: string[] };

export interface WebSearchEngine {
  search(query: string, options: SearchOptions): Promise<WebResults>;
}

export const MAX_WEB_RESULTS = 6;
/** En dessous, avec des moteurs muets, la recherche est jugée partielle : on réessaie. */
export const FEW_RESULTS = 3;

/**
 * Aucun résultat ET des moteurs qui n'ont pas répondu (« too many requests »,
 * CAPTCHA, délai) : ce n'est pas « rien n'existe », c'est « on n'a pas pu chercher ».
 */
export class SearchUnavailableError extends Error {
  constructor(readonly engines: string[]) {
    super("SEARCH_UNAVAILABLE");
  }
}

type SearxngResponse = { results?: { title?: unknown; url?: unknown; content?: unknown }[]; unresponsive_engines?: unknown };

/** Moteurs qui n'ont pas répondu (SearXNG : [[nom, raison], …]). */
export function unresponsiveEngines(body: SearxngResponse): string[] {
  if (!Array.isArray(body.unresponsive_engines)) return [];
  return body.unresponsive_engines.map((item) => (Array.isArray(item) && typeof item[0] === "string" ? item[0].slice(0, 40) : "")).filter(Boolean);
}

/** Résultats bruts → liens publics http(s) uniquement, sans doublons, texte borné. */
export function cleanResults(raw: SearxngResponse["results"], limit = MAX_WEB_RESULTS): WebResult[] {
  const seen = new Set<string>();
  const results: WebResult[] = [];
  for (const item of raw ?? []) {
    if (typeof item.url !== "string" || typeof item.title !== "string") continue;
    let url: string;
    try {
      url = validateUrl(item.url).href;
    } catch (error) {
      if (error instanceof LinkError) continue;
      throw error;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    results.push({
      title: item.title.replace(/\s+/g, " ").trim().slice(0, 200) || new URL(url).hostname,
      url,
      snippet: typeof item.content === "string" ? item.content.replace(/\s+/g, " ").trim().slice(0, 500) : "",
    });
    if (results.length >= limit) break;
  }
  return results;
}

export class SearxngClient implements WebSearchEngine {
  constructor(
    private readonly baseUrl: string,
    private readonly fetcher: typeof fetch = fetch,
    /** Attente avant la seconde tentative (tests : 0). */
    private readonly retryDelayMs = 1_500,
  ) {}

  private async once(query: string, options: SearchOptions) {
    const params = new URLSearchParams({ q: query, format: "json", safesearch: "1", language: options.language ?? "auto" });
    const timeout = AbortSignal.timeout(15_000);
    const response = await this.fetcher(`${this.baseUrl}/search?${params}`, {
      headers: { Accept: "application/json" },
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error(`SEARXNG_${response.status}`);
    const body = (await response.json()) as SearxngResponse;
    const keep = options.keep ?? (() => true);
    return { results: cleanResults(body.results, 50).filter(keep).slice(0, MAX_WEB_RESULTS), unresponsive: unresponsiveEngines(body) };
  }

  /**
   * Des moteurs muets et peu de résultats utiles (constaté le 24 novembre : un seul,
   * hors sujet, quand Google et Bing refusaient) : seconde tentative un peu plus tard,
   * résultats fusionnés. Toujours rien : « indisponible » (jamais « aucun résultat »).
   * Toujours maigre : les moteurs muets sont signalés, la réponse est peut-être incomplète.
   */
  async search(query: string, options: SearchOptions): Promise<WebResults> {
    const first = await this.once(query, options);
    if (first.results.length >= FEW_RESULTS || !first.unresponsive.length) return first.results;
    if (this.retryDelayMs) await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
    options.signal?.throwIfAborted();
    const second = await this.once(query, options);
    const seen = new Set<string>();
    const merged = [...first.results, ...second.results].filter((result) => !seen.has(result.url) && seen.add(result.url)).slice(0, MAX_WEB_RESULTS);
    if (!second.unresponsive.length || merged.length >= FEW_RESULTS) return merged;
    if (!merged.length) throw new SearchUnavailableError(second.unresponsive);
    return Object.assign(merged, { unresponsive: second.unresponsive });
  }
}
