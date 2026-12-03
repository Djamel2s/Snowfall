// Fournisseurs préréglés : des services cloud compatibles OpenAI, servis par une
// clé (de l'organisation ou personnelle) comme Mistral ou OpenAI.
// - Adresse FIXÉE ici : ni l'utilisateur ni la base ne peuvent la changer (une clé
//   ne part jamais ailleurs que chez son fournisseur).
// - Une clé n'est gardée qu'après vérification : la liste des modèles doit répondre
//   avec cette clé. Quand cette liste est publique (elle répondrait à n'importe
//   quelle clé), on vérifie sur une adresse qui exige la clé (`verify`).
// Retenus : adresse ET liste des modèles confirmées dans la documentation du
// fournisseur (novembre 2026). Écartés pour l'instant : OVHcloud, Z.ai, Qwen (pas de
// liste de modèles à l'adresse compatible) et NVIDIA (liste publique, sans
// adresse de vérification de clé).

import { presetProviderIds, type ModelInfo } from "./types.js";

export type PresetId = (typeof presetProviderIds)[number];

export type OpenAiPreset = {
  label: string;
  baseUrl: string;
  /** Adresse qui exige la clé, quand la liste des modèles est publique. */
  verify?: string;
};

export const openAiPresets = {
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  xai: { label: "xAI", baseUrl: "https://api.x.ai/v1" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", verify: "https://openrouter.ai/api/v1/key" },
  together: { label: "Together AI", baseUrl: "https://api.together.xyz/v1" },
  fireworks: { label: "Fireworks", baseUrl: "https://api.fireworks.ai/inference/v1" },
  cerebras: { label: "Cerebras", baseUrl: "https://api.cerebras.ai/v1" },
  deepinfra: { label: "DeepInfra", baseUrl: "https://api.deepinfra.com/v1/openai" },
  huggingface: { label: "Hugging Face", baseUrl: "https://router.huggingface.co/v1", verify: "https://huggingface.co/api/whoami-v2" },
  sambanova: { label: "SambaNova", baseUrl: "https://api.sambanova.ai/v1" },
  moonshot: { label: "Moonshot (Kimi)", baseUrl: "https://api.moonshot.ai/v1" },
  scaleway: { label: "Scaleway", baseUrl: "https://api.scaleway.ai/v1" },
} as const satisfies Record<PresetId, OpenAiPreset>;

export const isPreset = (id: string): id is PresetId => (presetProviderIds as readonly string[]).includes(id);

const MAX_LISTED = 500;
const MAX_MODEL_ID = 120;
/** Modèles qui ne discutent pas : embeddings, voix, image, modération, reclassement. */
const NOT_CHAT = /(embed|whisper|tts|speech|audio|transcri|image|dall-e|flux|stable-diffusion|sdxl|moderation|guard|rerank|ocr)/i;

/**
 * Modèles d'un fournisseur préréglé. Accepte les deux formes de réponse vues chez
 * ces fournisseurs : `{ data: [...] }` (OpenAI) et un tableau nu (Together).
 * Un seul essai, 5 s au plus ; aucune redirection suivie.
 */
export async function listPresetModels(id: PresetId, apiKey: string, fetcher: typeof fetch = fetch): Promise<ModelInfo[]> {
  const preset: OpenAiPreset = openAiPresets[id];
  const get = async (url: string) => {
    const response = await fetcher(url, {
      headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  };
  if (preset.verify) await get(preset.verify);
  const body = (await (await get(`${preset.baseUrl}/models`)).json()) as unknown;
  const items = Array.isArray(body) ? body : Array.isArray((body as { data?: unknown })?.data) ? (body as { data: unknown[] }).data : [];
  const ids = items
    .slice(0, MAX_LISTED)
    .map((item) => (item as { id?: unknown })?.id)
    .filter((value): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_MODEL_ID && !NOT_CHAT.test(value));
  return [...new Set(ids)].sort().map((model) => ({ id: model, label: model }));
}
