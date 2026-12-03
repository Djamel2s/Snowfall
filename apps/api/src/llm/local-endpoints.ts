// Serveurs locaux ajoutés depuis l'interface (Ollama, LM Studio, vLLM, llama.cpp…).
// Ils tournent à une adresse privée (localhost, réseau interne) : laisser taper
// n'importe quelle adresse ferait du serveur Snowfall une sonde du réseau interne
// (SSRF). Seuls les hôtes de la liste blanche de la plateforme sont acceptés
// (LOCAL_LLM_ALLOWED_HOSTS), à l'ajout ET avant chaque appel, sans redirection.
// Leurs modèles sont publiés sous le fournisseur « local » : ils servent aux
// données sensibles et ne sont pas pseudonymisés, comme le serveur de la configuration.

/** Hôte autorisé : « hôte » (tout port) ou « hôte:port » exact. */
function allowedHost(url: URL, allowed: readonly string[]) {
  const host = url.hostname.toLowerCase();
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return allowed.includes(host) || allowed.includes(`${host}:${port}`);
}

/**
 * Adresse de base d'un serveur local, normalisée ; lève sinon.
 * LOCAL_DISABLED : aucune liste blanche (production par défaut) ;
 * INVALID_URL : pas http(s), identifiants, paramètres ou fragment ;
 * HOST_NOT_ALLOWED : hôte hors de la liste blanche.
 */
export function checkLocalUrl(raw: string, allowed: readonly string[]): string {
  if (!allowed.length) throw new Error("LOCAL_DISABLED");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("INVALID_URL");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) throw new Error("INVALID_URL");
  if (!allowedHost(url, allowed)) throw new Error("HOST_NOT_ALLOWED");
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/** fetch des serveurs locaux : hôte revérifié à CHAQUE appel, aucune redirection suivie. */
export function localFetch(allowed: readonly string[], base: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !allowedHost(url, allowed)) throw new Error("HOST_NOT_ALLOWED");
    return base(input, { ...init, redirect: "error" });
  };
}
