import OpenAI from "openai";
import type { ChatCompletionMessageParam, ChatCompletionTool } from "openai/resources/chat/completions";
import type { ToolSpec } from "../agent/tools.js";
import type { ChatModel, ChatTurn, ToolCall } from "../graph/chat-graph.js";
import { conversationTurns, imageDataUrl, parseToolArguments } from "./content.js";
import { buildSystemPrompt } from "./system-prompt.js";
import type { PresetId } from "./presets.js";
import type { ModelInfo, ProviderSettings } from "./types.js";

// Sert à OpenAI, aux serveurs locaux compatibles (Ollama, vLLM, LM Studio) et aux
// fournisseurs personnalisés d'une organisation (OpenRouter, Groq, Azure…).
export type OpenAiCompatibleProvider = "openai" | "local" | "custom" | PresetId;

function client(settings: ProviderSettings, timeout = settings.timeoutMs, maxRetries = 2) {
  return new OpenAI({
    apiKey: settings.apiKey,
    ...(settings.baseUrl ? { baseURL: settings.baseUrl } : {}),
    ...(settings.fetch ? { fetch: settings.fetch } : {}),
    maxRetries,
    timeout,
  });
}

/**
 * Transcription neutre → messages OpenAI. Un appel d'outil est porté par le
 * message de l'assistant (tool_calls, arguments en texte JSON) ; chaque
 * résultat est un message de rôle « tool » relié par tool_call_id.
 */
export function toOpenAiMessages(turns: ChatTurn[]): ChatCompletionMessageParam[] {
  return turns.map((turn): ChatCompletionMessageParam => {
    if (turn.role === "tool") {
      return { role: "tool", tool_call_id: turn.toolCallId, content: turn.isError ? `[erreur] ${turn.content}` : turn.content };
    }
    if (turn.role === "assistant") {
      return {
        role: "assistant",
        content: turn.content || null,
        ...(turn.toolCalls?.length
          ? {
              tool_calls: turn.toolCalls.map((call) => ({
                id: call.id,
                type: "function" as const,
                function: { name: call.name, arguments: typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {}) },
              })),
            }
          : {}),
      };
    }
    return {
      role: "user",
      content: turn.images?.length
        ? [{ type: "text", text: turn.content }, ...turn.images.map((image) => ({ type: "image_url" as const, image_url: { url: imageDataUrl(image) } }))]
        : turn.content,
    };
  });
}

/** Modèles de raisonnement d'OpenAI : température imposée par le fournisseur. */
const REASONING_MODEL = /^(o\d|gpt-5)/;

export const toOpenAiTools = (tools: ToolSpec[]): ChatCompletionTool[] =>
  tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters } }));

export function createOpenAiCompatibleModel(
  provider: OpenAiCompatibleProvider,
  model: string,
  settings: ProviderSettings,
  options: { tools?: boolean } = {},
): ChatModel {
  const openai = client(settings);

  return {
    id: `${provider}:${model}`,
    // Les serveurs locaux ne gèrent pas tous les outils : activé par la configuration.
    supportsTools: provider === "openai" || options.tools === true,

    async *stream(request, signal) {
      const stream = await openai.chat.completions.create(
        {
          model,
          stream: true,
          stream_options: { include_usage: true },
          // Les serveurs locaux ne connaissent souvent que max_tokens.
          ...(provider === "openai"
            ? { max_completion_tokens: Math.min(request.generation?.maxOutputTokens ?? settings.maxOutputTokens, settings.maxOutputTokens) }
            : { max_tokens: Math.min(request.generation?.maxOutputTokens ?? settings.maxOutputTokens, settings.maxOutputTokens) }),
          // Les modèles de raisonnement (o1…, gpt-5…) n'acceptent pas de température.
          ...(request.generation?.temperature !== undefined && !REASONING_MODEL.test(model) ? { temperature: request.generation.temperature } : {}),
          // Prompt système puis historique, à l'identique d'un tour à l'autre : le cache
          // automatique d'OpenAI relit ce début de requête (moins cher, plus rapide).
          messages: [{ role: "system", content: buildSystemPrompt(request.instructions, request.summary, request.memories, request.profile, request.components) }, ...toOpenAiMessages(conversationTurns(request))],
          ...(request.tools?.length ? { tools: toOpenAiTools(request.tools) } : {}),
        },
        signal ? { signal } : {},
      );

      // Les appels d'outils arrivent par fragments, indexés : on les reconstitue.
      const pending = new Map<number, { id: string; name: string; arguments: string }>();
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta;
        if (chunk.choices[0]?.finish_reason === "length") yield { type: "truncated" };
        // Serveurs locaux (vLLM, Ollama, LM Studio) : réflexion dans un champ non standard.
        const reasoning = (delta as { reasoning_content?: unknown; reasoning?: unknown } | undefined)?.reasoning_content ?? (delta as { reasoning?: unknown } | undefined)?.reasoning;
        if (typeof reasoning === "string" && reasoning) yield { type: "reasoning", text: reasoning };
        if (delta?.content) yield { type: "token", text: delta.content };
        for (const part of delta?.tool_calls ?? []) {
          const current = pending.get(part.index) ?? { id: "", name: "", arguments: "" };
          if (part.id) current.id = part.id;
          if (part.function?.name) current.name += part.function.name;
          if (part.function?.arguments) current.arguments += part.function.arguments;
          pending.set(part.index, current);
        }
        if (chunk.usage) {
          const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
          yield {
            type: "usage",
            inputTokens: chunk.usage.prompt_tokens,
            outputTokens: chunk.usage.completion_tokens,
            ...(cached ? { cachedInputTokens: cached } : {}),
          };
        }
      }

      for (const [index, call] of [...pending.entries()].sort((a, b) => a[0] - b[0])) {
        const toolCall: ToolCall = { id: call.id || `call_${index}`, name: call.name, arguments: parseToolArguments(call.arguments) };
        yield { type: "tool_call", call: toolCall };
      }
    },
  };
}

// L'API OpenAI liste aussi les modèles audio, image, embeddings… : on ne
// garde que les modèles de chat textuel.
const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/;
/** Modèles gardés par fournisseur, et longueur d'un nom (« <id>/<modèle> » tient en 120 caractères). */
const MAX_LISTED_MODELS = 500;
const MAX_MODEL_ID = 80;
const OPENAI_EXCLUDED = /(audio|realtime|tts|transcribe|whisper|image|embedding|search|instruct|moderation|codex|computer)/;

export async function listOpenAiCompatibleModels(
  provider: OpenAiCompatibleProvider,
  settings: ProviderSettings,
): Promise<ModelInfo[]> {
  const ids: string[] = [];
  // Liste : un seul essai, 5 s au plus (un serveur éteint ne fait pas attendre 3 × 5 s).
  for await (const item of client(settings, 5_000, 0).models.list()) {
    ids.push(item.id);
    // Un catalogue tiers peut être immense (ou hostile) : borné.
    if (ids.length >= MAX_LISTED_MODELS) break;
  }

  return ids
    .filter((id) => (provider === "openai" ? OPENAI_CHAT.test(id) && !OPENAI_EXCLUDED.test(id) : id.length > 0 && id.length <= MAX_MODEL_ID))
    .sort()
    .reverse()
    .map((id) => ({ id, label: id }));
}
