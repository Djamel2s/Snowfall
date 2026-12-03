import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
import { pseudonymizingModel } from "../privacy/pseudonymize.js";
import { Annotation, Command, END, Send, START, StateGraph, interrupt, isGraphInterrupt, type BaseCheckpointSaver } from "@langchain/langgraph";
import { exposureOf, gateOutbound, mergeExposure, type Exposure } from "../agent/exposure.js";
import { knownNumbers } from "../agent/fidelity.js";
import { toolDiscovery } from "../agent/discovery.js";
import type { AgentTrace } from "../observability/tracing.js";
import { INJECTION_NOTICE } from "../security/injection.js";
import { runTool, toolSpec, type AgentTool, type Approver, type ToolPreview, type ToolSpec } from "../agent/tools.js";

/** Image jointe, transmise en base64 aux modèles multimodaux. */
export type ModelImage = { mediaType: "image/png" | "image/jpeg" | "image/webp"; data: string };

/**
 * Appel d'outil demandé par le modèle. providerData garde ce que certains
 * fournisseurs exigent de recevoir à nouveau tel quel (ex. signature de
 * raisonnement de Gemini).
 */
export type ToolCall = {
  id: string;
  name: string;
  arguments: unknown;
  providerData?: Record<string, unknown>;
};

/**
 * Tour de conversation, sous une forme neutre que chaque adaptateur traduit
 * dans le format de son fournisseur. Le texte des documents joints est déjà
 * intégré à content (balises <document>) ; les images sont passées à part.
 */
export type ChatTurn =
  | { role: "user"; content: string; images?: ModelImage[] }
  | {
      role: "assistant";
      content: string;
      toolCalls?: ToolCall[];
      /**
       * Ce que le fournisseur exige de recevoir à nouveau tel quel dans la même
       * réponse (ex. blocs de réflexion signés d'Anthropic pendant une boucle d'outils).
       */
      providerData?: Record<string, unknown>;
    }
  | { role: "tool"; toolCallId: string; name: string; content: string; isError?: boolean; data?: unknown };

export type TokenUsage = {
  /** Tokens d'entrée au total (servis par le cache compris). */
  inputTokens: number;
  outputTokens: number;
  /** Part de l'entrée relue depuis le cache du fournisseur (moins chère, plus rapide). */
  cachedInputTokens?: number;
};

export type ChatChunk =
  | { type: "token"; text: string }
  /** Réflexion du modèle (résumée par le fournisseur), affichée mais jamais enregistrée. */
  | { type: "reasoning"; text: string }
  | { type: "tool_call"; call: ToolCall }
  /** Données à rattacher au tour de l'assistant (voir ChatTurn.providerData). */
  | { type: "provider_data"; data: Record<string, unknown> }
  /** Réponse coupée par la longueur maximale (elle peut être continuée). */
  | { type: "truncated" }
  | ({ type: "usage" } & TokenUsage);

export type ChatRequest = {
  history: ChatTurn[];
  message: string;
  /** Images jointes au message courant. */
  images?: ModelImage[] | undefined;
  /** Instructions de l'agent, ajoutées au prompt système de la plateforme. */
  instructions?: string | undefined;
  /** Résumé des échanges anciens (compaction), donné comme contexte. */
  summary?: string | undefined;
  /** Mémoire de l'utilisateur (s'il l'a activée) : faits courts, donnés comme contexte. */
  memories?: string[] | undefined;
  /** Instructions personnalisées de l'utilisateur (qui il est, comment lui répondre). */
  profile?: string | undefined;
  /** Composants de maquette de l'organisation (noms), pour les réutiliser. */
  components?: string[] | undefined;
  /** Transcription complète (boucle d'agent) : remplace history + message. */
  turns?: ChatTurn[] | undefined;
  /** Outils proposés au modèle pour ce tour. */
  tools?: ToolSpec[] | undefined;
  /** Réglages de génération (agent) ; absents : ceux du fournisseur. */
  generation?: GenerationOptions | undefined;
};

/** Température (0 à 1) et longueur maximale ; plafonnées par la plateforme. */
export type GenerationOptions = { temperature?: number; maxOutputTokens?: number };

export interface ChatModel {
  /** Identifiant tracé dans l'audit, ex. "mistral:mistral-small-latest". */
  readonly id: string;
  /** Le modèle sait demander des appels d'outils. */
  readonly supportsTools?: boolean;
  stream(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ChatChunk>;
}

/** Fournisseur indisponible : non configuré, en panne (5xx), ou réponse coupée en cours de route. */
export class ProviderUnavailableError extends Error {
  constructor() {
    super("PROVIDER_UNAVAILABLE");
  }
}

/** Le fournisseur limite le débit (HTTP 429 : quota par minute ou par jour atteint). */
export class ProviderRateLimitError extends Error {
  /** Quota dépassé, si le fournisseur le nomme (identifiant fixe, jamais montré à l'utilisateur). */
  constructor(readonly quota?: string) {
    super("PROVIDER_RATE_LIMITED");
  }
}

/**
 * Erreur 429 d'un fournisseur, quelle que soit sa forme : erreur dédiée,
 * erreur des SDK OpenAI / Anthropic / Mistral (champ status), ou code texte.
 */
export function isRateLimit(error: unknown): boolean {
  if (error instanceof ProviderRateLimitError) return true;
  if (typeof error !== "object" || error === null) return false;
  const status = (error as { status?: unknown; statusCode?: unknown }).status ?? (error as { statusCode?: unknown }).statusCode;
  if (status === 429) return true;
  const message = error instanceof Error ? error.message : "";
  return /\b429\b|rate.?limit|too many requests/i.test(message);
}

/** Le modèle a décliné la demande (filtres de sécurité du fournisseur). */
export class ModelRefusalError extends Error {
  constructor() {
    super("MODEL_REFUSAL");
  }
}

/** Action d'écriture en attente de validation (pause durable du run). */
export type PendingApproval = { id: string; callId: string; name: string; preview: ToolPreview };

export type ChatResult = {
  content: string;
  model: string;
  usage?: TokenUsage;
  /** Étapes (appels d'outils) effectuées pour produire la réponse. */
  steps?: number;
  /** Run en pause : validations attendues (la réponse n'est pas terminée). */
  pending?: PendingApproval[];
  /** Transcription complète (résultats d'outils compris), pour les sources. */
  turns?: ChatTurn[];
  /** Dernière étape coupée par la longueur maximale. */
  truncated?: true;
};

/** Événement d'outil diffusé à l'interface pendant l'exécution. */
export type ToolEvent = {
  id: string;
  name: string;
  /** denied : l'utilisateur a refusé (outil d'écriture). */
  status: "running" | "done" | "error" | "denied";
  summary?: string | undefined;
  /** Étape d'un sous-agent : son nom, et l'appel de délégation qui l'a lancé. */
  agent?: string | undefined;
  parent?: string | undefined;
  /** Début et fin de l'étape (ms depuis l'époque Unix). */
  startedAt?: number | undefined;
  endedAt?: number | undefined;
  /** Numéros des sources trouvées par l'étape (provenance des citations). */
  found?: number[] | undefined;
  /** Résultat signalé comme suspect (injection) : l'agent a reçu l'avertissement. */
  flagged?: boolean | undefined;
  /** Action validée par l'utilisateur. */
  approved?: boolean | undefined;
  /** Recherche sans résultat. */
  empty?: boolean | undefined;
};

/** Sources numérotées d'un résultat d'outil (passages, pages web) : leurs numéros. */
function foundIn(data: unknown) {
  if (!Array.isArray(data)) return undefined;
  const numbers = data.map((item) => (item && typeof item === "object" ? (item as { n?: unknown }).n : undefined)).filter((n): n is number => typeof n === "number" && n > 0);
  return numbers.length ? [...new Set(numbers)].slice(0, 20) : undefined;
}

/**
 * Exécution durable : l'état du graphe est enregistré après chaque étape
 * (checkpointer), une validation met le run en pause (interrupt) et resume
 * le reprend avec les décisions, par identifiant de demande.
 */
export type DurableOptions = {
  checkpointer: BaseCheckpointSaver;
  /** Identifiant du run (thread LangGraph). */
  threadId: string;
  /** Reprise : décision par demande de validation. Absent : nouveau run. */
  resume?: Record<string, boolean>;
  /** Reprise après une panne : on repart du dernier point de reprise, sans nouvelle entrée. */
  continue?: boolean;
};

export type ChatRunner = (
  input: {
    message: string;
    history?: ChatTurn[];
    images?: ModelImage[] | undefined;
    instructions?: string | undefined;
    /** Résumé des échanges anciens (compaction). */
    summary?: string | undefined;
    memories?: string[] | undefined;
    /** Instructions personnalisées de l'utilisateur. */
    profile?: string | undefined;
    components?: string[] | undefined;
    /** Outils disponibles : active la boucle d'agent. */
    tools?: AgentTool[] | undefined;
    /** Nombre maximal d'aller-retour modèle ↔ outils. */
    maxSteps?: number | undefined;
    /**
     * Budget de tokens (entrée + sortie, toutes étapes) : une fois dépassé, le
     * modèle est rappelé SANS outils et doit conclure. Borne le coût d'une réponse.
     */
    maxTokens?: number | undefined;
    generation?: GenerationOptions | undefined;
    /** Exposition héritée (sous-agent lancé par une réponse déjà exposée) : règle de deux. */
    exposure?: Exposure | undefined;
    /** Fournisseur externe : données personnelles remplacées par des jetons, restituées au retour. */
    pseudonymize?: boolean | undefined;
    /**
     * Découverte progressive des outils de connecteur (agent/discovery.ts). Pas par
     * défaut : mesurée le 27 novembre, elle empêche le cache du fournisseur de servir
     * (la liste d'outils change en cours de réponse) et coûte un tour de plus.
     */
    discovery?: boolean | undefined;
  },
  options?: {
    onToken?: (text: string) => void;
    /** Réflexion du modèle, au fil de l'eau. */
    onReasoning?: (text: string) => void;
    onTool?: (event: ToolEvent) => void;
    /** Validation humaine en mémoire (sans exécution durable). Absente : écritures refusées. */
    approve?: Approver;
    durable?: DurableOptions;
    /** Traces (OpenTelemetry) : un span par appel au modèle et par outil. */
    trace?: AgentTrace;
    signal?: AbortSignal;
  },
) => Promise<ChatResult>;

/**
 * Exécute une boucle d'agent hors du contexte du graphe en cours. LangGraph
 * propage implicitement son contexte (flux, pauses) : un sous-agent lancé depuis
 * un outil se croirait sous-graphe du parent — ses jetons s'afficheraient comme
 * la réponse principale et sa pause interromprait le parent sans passer par la
 * remontée « pour le compte de ». Ici, il démarre dans un contexte vierge.
 */
export function isolated<T>(run: () => Promise<T>): Promise<T> {
  return AsyncLocalStorageProviderSingleton.getInstance().run(undefined as never, run);
}

/** Appels d'outils exécutés en parallèle par étape (au-delà, refusés). */
export const MAX_TOOL_CALLS_PER_STEP = 8;
export const DEFAULT_MAX_STEPS = 6;
export const DEFAULT_MAX_TOKENS = 400_000;

/** Modèle de développement : aucune donnée ne sort de la machine. */
export const echoModel: ChatModel = {
  id: "echo",
  async *stream({ message, turns }) {
    const last = turns ? [...turns].reverse().find((turn) => turn.role === "user")?.content : message;
    const words = `Snowfall a reçu ton message : ${last ?? ""}`.split(/(?<= )/);
    for (const word of words) yield { type: "token", text: word };
  },
};

const sum = (a: TokenUsage | undefined, b: TokenUsage | undefined): TokenUsage | undefined => {
  if (!a && !b) return undefined;
  const cached = (a?.cachedInputTokens ?? 0) + (b?.cachedInputTokens ?? 0);
  return {
    inputTokens: (a?.inputTokens ?? 0) + (b?.inputTokens ?? 0),
    outputTokens: (a?.outputTokens ?? 0) + (b?.outputTokens ?? 0),
    ...(cached ? { cachedInputTokens: cached } : {}),
  };
};

const AgentState = Annotation.Root({
  /**
   * Transcription : historique, message, puis réponses et résultats d'outils.
   * Chaque nœud ajoute ses tours (les appels d'outils parallèles aussi).
   */
  turns: Annotation<ChatTurn[]>({ reducer: (current, added) => current.concat(added), default: () => [] }),
  instructions: Annotation<string | undefined>,
  summary: Annotation<string | undefined>,
  memories: Annotation<string[] | undefined>,
  profile: Annotation<string | undefined>,
  components: Annotation<string[] | undefined>,
  /** Texte visible produit par le modèle, toutes étapes confondues. */
  response: Annotation<string>,
  usage: Annotation<TokenUsage | undefined>,
  /** Aller-retour modèle → outils déjà demandés. */
  steps: Annotation<number>,
  /** Dernière réponse coupée par la longueur maximale. */
  truncated: Annotation<boolean | undefined>,
  /** Exposition héritée de la réponse qui a lancé ce sous-agent. */
  seed: Annotation<Exposure | undefined>,
});

type State = typeof AgentState.State;

/** Appels demandés par le dernier tour du modèle (suivi, au plus, de refus immédiats). */
const lastCalls = (turns: ChatTurn[]) => {
  const last = [...turns].reverse().find((turn) => turn.role !== "tool");
  return last?.role === "assistant" ? (last.toolCalls ?? []) : [];
};

/**
 * Boucle d'agent :
 *
 *   START → model ──(appels d'outils ?)──► tool ×N (en parallèle) ──► model … ──► END
 *
 * Le nœud « model » demande une réponse ; chaque appel d'outil devient une
 * tâche « tool » distincte (Send). Avec un checkpointer, le résultat de chaque
 * tâche est enregistré dès qu'il existe : à la reprise (après une validation
 * ou une panne), une tâche terminée n'est JAMAIS relancée, seule celle qui
 * attendait l'est. Au-delà de maxSteps, le modèle est rappelé SANS outils.
 */
export function buildAgentGraph(
  model: ChatModel,
  tools: AgentTool[],
  maxSteps: number,
  options: { approve?: Approver; checkpointer?: BaseCheckpointSaver; trace?: AgentTrace; maxTokens?: number; generation?: GenerationOptions; discovery?: boolean } = {},
) {
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const specs = tools.map(toolSpec);
  // Découverte progressive (sur demande) : les outils des connecteurs ne sont décrits
  // au modèle qu'une fois chargés (agent/discovery.ts). Exécution inchangée pour tous.
  const discovery = options.discovery === true ? toolDiscovery(tools) : null;
  const runnable = discovery?.tools ?? tools;
  // Exécution durable : la validation est une pause du graphe, enregistrée.
  const approve: Approver | undefined = options.checkpointer
    ? async ({ callId, name, preview }) => interrupt<Omit<PendingApproval, "id">, boolean>({ callId, name, preview }) === true
    : options.approve;

  return new StateGraph(AgentState)
    .addNode("model", async (state, config) => {
      let text = "";
      let usage: TokenUsage | undefined;
      let providerData: Record<string, unknown> | undefined;
      let truncated = false;
      const calls: ToolCall[] = [];
      // Plus d'outils au-delà des étapes OU du budget de tokens : le modèle conclut.
      const spent = (state.usage?.inputTokens ?? 0) + (state.usage?.outputTokens ?? 0);
      const offerTools = specs.length > 0 && model.supportsTools && state.steps < maxSteps && spent < maxTokens;

      const request: ChatRequest = {
        history: [],
        message: "",
        turns: state.turns,
        instructions: state.instructions,
        summary: state.summary,
        ...(state.memories?.length ? { memories: state.memories } : {}),
        ...(state.profile ? { profile: state.profile } : {}),
        ...(state.components?.length ? { components: state.components } : {}),
        ...(offerTools ? { tools: discovery ? discovery.specs(state.turns) : specs } : {}),
        ...(options.generation ? { generation: options.generation } : {}),
      };
      const span = options.trace?.model({ step: state.steps });
      try {
        for await (const chunk of model.stream(request, config.signal)) {
          if (chunk.type === "token") {
            text += chunk.text;
            config.writer?.({ token: chunk.text });
          } else if (chunk.type === "reasoning") {
            config.writer?.({ reasoning: chunk.text });
          } else if (chunk.type === "tool_call") {
            // Sans outils proposés (limite d'étapes, budget), un appel est ignoré : le
            // modèle doit conclure. L'exécuter relancerait la boucle sans fin.
            if (offerTools) calls.push(chunk.call);
          } else if (chunk.type === "provider_data") {
            providerData = { ...providerData, ...chunk.data };
          } else if (chunk.type === "truncated") {
            truncated = true;
          } else {
            const { type: _type, ...counted } = chunk;
            usage = counted;
          }
        }
      } catch (error) {
        span?.end({ usage, output: text, error });
        throw error;
      }
      span?.end({ usage, output: text, toolCalls: calls.map((call) => call.name) });

      const turn: ChatTurn = {
        role: "assistant",
        content: text,
        ...(calls.length ? { toolCalls: calls } : {}),
        ...(providerData ? { providerData } : {}),
      };
      // Au-delà de la limite par étape : refus immédiat, sans tâche.
      const refused: ChatTurn[] = calls.slice(MAX_TOOL_CALLS_PER_STEP).map((call) => ({
        role: "tool",
        toolCallId: call.id,
        name: call.name,
        content: "Trop d'appels simultanés : réessaie avec moins d'outils.",
        isError: true,
      }));
      // Le texte d'une étape d'outil (« Je vais chercher… ») est séparé de la suite.
      const response = text ? (state.response ? `${state.response}\n\n${text}` : text) : state.response;
      return {
        turns: [turn, ...refused],
        response,
        usage: sum(state.usage, usage),
        steps: calls.length ? state.steps + 1 : state.steps,
        // Seule compte la dernière étape (celle qui conclut, sans appel d'outil).
        truncated: truncated && !calls.length,
      };
    })
    .addNode("tool", async (input: { call: ToolCall; exposure?: Exposure; known?: number[] }, config) => {
      const { call } = input;
      const signal = config.signal ?? new AbortController().signal;
      const startedAt = Date.now();
      config.writer?.({ tool: { id: call.id, name: call.name, status: "running", startedAt } satisfies ToolEvent });
      const span = options.trace?.tool({ name: call.name, callId: call.id, input: call.arguments });
      let result: Awaited<ReturnType<typeof runTool>>;
      try {
        // Règle de deux : réponse exposée → les appels sortants demandent l'accord.
        result = await runTool(gateOutbound(runnable, input.exposure), call, signal, approve, (step) => config.writer?.({ tool: step }), input.exposure, input.known);
      } catch (error) {
        // Pause pour validation : ce n'est pas une erreur (l'outil reprendra après la décision).
        span?.end({ status: isGraphInterrupt(error) ? "waiting" : "error" });
        throw error;
      }
      span?.end({ status: result.denied ? "denied" : result.isError ? "error" : "done", output: result.content });
      const status = result.denied ? "denied" : result.isError ? "error" : "done";
      const found = foundIn(result.data);
      config.writer?.({
        tool: {
          id: call.id,
          name: call.name,
          status,
          summary: result.summary,
          startedAt,
          endedAt: Date.now(),
          ...(found ? { found } : {}),
          ...(result.content.includes(INJECTION_NOTICE) ? { flagged: true } : {}),
          ...(result.approved ? { approved: true } : {}),
          ...(result.empty ? { empty: true } : {}),
        } satisfies ToolEvent,
      });
      const turn: ChatTurn = {
        role: "tool",
        toolCallId: call.id,
        name: call.name,
        content: result.content,
        ...(result.isError ? { isError: true } : {}),
        ...(result.data !== undefined ? { data: result.data } : {}),
      };
      return { turns: [turn] };
    })
    .addEdge(START, "model")
    .addConditionalEdges(
      "model",
      (state: State) => {
        const calls = lastCalls(state.turns).slice(0, MAX_TOOL_CALLS_PER_STEP);
        // Exposition calculée sur les tours déjà écrits : même décision à la reprise.
        const exposure = mergeExposure(exposureOf(state.turns), state.seed);
        // Contrôle de fidélité : seulement pour les outils qui le demandent, et une petite
        // liste de nombres (pas le texte) car l'appel est enregistré avec la reprise.
        const grounded = (call: ToolCall) => runnable.find((tool) => tool.name === call.name)?.grounded === true;
        const known = calls.some(grounded) ? knownNumbers([state.summary ?? "", ...state.turns.map((turn) => turn.content)].join("\n")) : undefined;
        return calls.length ? calls.map((call) => new Send("tool", { call, exposure, ...(known && grounded(call) ? { known } : {}) })) : END;
      },
      ["tool", END],
    )
    .addEdge("tool", "model")
    .compile(options.checkpointer ? { checkpointer: options.checkpointer } : {});
}

export function createChatRunner(base: ChatModel = echoModel): ChatRunner {
  return async (input, options = {}) => {
    const model = input.pseudonymize ? pseudonymizingModel(base) : base;
    const tools = model.supportsTools ? (input.tools ?? []) : [];
    const maxSteps = input.maxSteps ?? DEFAULT_MAX_STEPS;
    const durable = options.durable;
    const graph = buildAgentGraph(model, tools, maxSteps, {
      ...(input.maxTokens ? { maxTokens: input.maxTokens } : {}),
      ...(input.generation ? { generation: input.generation } : {}),
      ...(options.approve ? { approve: options.approve } : {}),
      ...(durable ? { checkpointer: durable.checkpointer } : {}),
      ...(options.trace ? { trace: options.trace } : {}),
      ...(input.discovery === true ? { discovery: true } : {}),
    });
    const turns: ChatTurn[] = [
      ...(input.history ?? []),
      { role: "user", content: input.message, ...(input.images?.length ? { images: input.images } : {}) },
    ];
    const config = {
      // Chaque étape compte deux super-étapes (model + outils), plus la conclusion.
      recursionLimit: 2 * maxSteps + 4,
      ...(durable ? { configurable: { thread_id: durable.threadId } } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    };

    const stream = await graph.stream(
      durable?.resume
        ? new Command({ resume: durable.resume })
        : durable?.continue
          ? null
          : { turns, instructions: input.instructions, summary: input.summary, memories: input.memories, profile: input.profile, components: input.components, response: "", usage: undefined, steps: 0, seed: input.exposure },
      { ...config, streamMode: ["custom", "values"] },
    );

    let final: State | undefined;
    for await (const [mode, chunk] of stream) {
      if (mode === "custom") {
        const event = chunk as { token?: unknown; reasoning?: unknown; tool?: ToolEvent };
        if (typeof event.token === "string") options.onToken?.(event.token);
        if (typeof event.reasoning === "string") options.onReasoning?.(event.reasoning);
        if (event.tool) options.onTool?.(event.tool);
      } else {
        final = chunk as State;
      }
    }

    // Pause : des tâches attendent une validation (état enregistré).
    if (durable) {
      const snapshot = await graph.getState(config);
      final = snapshot.values as State;
      const waiting = new Set(snapshot.next);
      const pending = snapshot.tasks
        .filter((task) => waiting.has(task.name))
        .flatMap((task) => task.interrupts)
        .filter((item) => item.id)
        .map((item) => ({ id: item.id!, ...(item.value as Omit<PendingApproval, "id">) }));
      if (pending.length) {
        return {
          content: final.response,
          model: model.id,
          steps: final.steps,
          pending,
          turns: final.turns,
          ...(final.usage ? { usage: final.usage } : {}),
        };
      }
    }

    const content = final?.response.trim() ?? "";
    if (!content) throw new Error("EMPTY_MODEL_RESPONSE");

    return {
      content: final!.response,
      model: model.id,
      steps: final!.steps,
      turns: final!.turns,
      ...(final?.usage ? { usage: final.usage } : {}),
      ...(final?.truncated ? { truncated: true as const } : {}),
    };
  };
}
