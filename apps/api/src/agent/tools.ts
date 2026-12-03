import { isGraphInterrupt } from "@langchain/langgraph";
import { z } from "zod";

// Un outil = un nom, une description (que le modèle lit pour décider de
// l'utiliser), un schéma d'arguments, et une fonction exécutée par NOTRE code.
// Le modèle ne fait que demander l'appel : il ne touche jamais au système.

export type ToolResult = {
  /** Texte renvoyé au modèle (donnée non fiable, balisée par la boucle). */
  content: string;
  /** Résumé d'une ligne affiché à l'utilisateur pendant l'exécution. */
  summary?: string;
  /**
   * Données structurées gardées dans la transcription (et ses points de
   * reprise), jamais envoyées au modèle : ex. passages cités, pour les sources.
   */
  data?: unknown;
  /**
   * L'outil a échoué de lui-même (introuvable, refus, entrée inutilisable) : le
   * tour est marqué en erreur (et ne compte pas comme une lecture pour la règle de deux).
   */
  isError?: boolean;
  /** Recherche sans résultat : affiché dans l'activité (« aucun résultat »), sans être une erreur. */
  empty?: boolean;
  /**
   * Texte brut, sans balises ni marquage, pour un PROGRAMME (Mode code : json.loads
   * sur le résultat d'un connecteur). Jamais montré au modèle tel quel : la sortie
   * d'un programme qui l'a lu est marquée à son tour (agent/code-mode-tool.ts).
   */
  raw?: string;
  /** Le texte brut vient d'un inconnu (ticket, page) : la sortie du programme sera marquée. */
  rawUntrusted?: boolean;
};

/** Ce que l'utilisateur voit avant d'approuver : construit par NOTRE code à partir des arguments validés. */
export type ToolPreview = {
  title: string;
  detail?: string;
  /** Un contenu suspect (injection possible) a précédé la demande : l'interface prévient l'utilisateur. */
  warning?: boolean;
  /** Appel sortant d'une réponse exposée (contenu externe + données internes) : à valider. */
  exposure?: boolean;
  /** Demande faite par un sous-agent : son nom (« pour le compte de »). */
  onBehalfOf?: string;
};

/** Étape d'un sous-agent, remontée à l'interface pendant qu'il travaille. */
export type SubStep = {
  id: string;
  name: string;
  status: "running" | "done" | "error" | "denied";
  summary?: string | undefined;
  agent: string;
  parent: string;
  startedAt?: number | undefined;
  endedAt?: number | undefined;
  flagged?: boolean | undefined;
  approved?: boolean | undefined;
  empty?: boolean | undefined;
};

/** Ce que reçoit un outil pendant son exécution. */
export type ToolContext = {
  signal: AbortSignal;
  /** Identifiant de l'appel (stable : sert de clé aux sous-exécutions). */
  callId?: string | undefined;
  /** Validation humaine de la réponse en cours (un sous-agent y fait remonter ses écritures). */
  approve?: Approver | undefined;
  /** Remonte une étape d'un sous-agent à l'interface. */
  report?: ((step: SubStep) => void) | undefined;
  /** Exposition de la réponse à cette étape (règle de deux), héritée par un sous-agent. */
  exposure?: { untrusted: boolean; sensitive: boolean; connectors?: string[] | undefined } | undefined;
  /** Outil « grounded » : nombres que le modèle a reçus jusque-là (contrôle de fidélité). */
  known?: number[] | undefined;
};

export interface AgentTool<Args extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  parameters: Args;
  /** « read » : lecture seule ; « write » : modifie ou envoie, exige la validation de l'utilisateur. */
  access: "read" | "write";
  /** Aperçu montré à l'utilisateur (obligatoire pour un outil d'écriture). */
  preview?(args: z.infer<Args>): ToolPreview;
  execute(args: z.infer<Args>, context: ToolContext): Promise<ToolResult>;
  /** Délai propre à l'outil (défaut : TOOL_TIMEOUT_MS) ; un sous-agent travaille plus longtemps. */
  timeoutMs?: number;
  /** Connecteur (serveur MCP) qui reçoit les appels et fournit les résultats : règle de deux. */
  origin?: string;
  /** Reçoit les nombres connus de la conversation (contrôle de fidélité des documents produits). */
  grounded?: boolean;
}

/**
 * Demande l'accord de l'utilisateur pour un appel d'écriture et attend sa
 * réponse. true : approuvé ; false : refusé, expiré ou réponse arrêtée.
 */
export type Approver = (request: { callId: string; name: string; preview: ToolPreview }, signal: AbortSignal) => Promise<boolean>;

/** Renvoyé au modèle quand l'utilisateur refuse : il ne doit pas insister. */
export const DENIED_RESULT = "L'utilisateur a refusé cette action. Ne la retente pas : continue sans elle ou demande-lui ce qu'il souhaite.";

/** Ce que le fournisseur reçoit : nom, description, schéma JSON des arguments. */
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

export function toolSpec(tool: AgentTool): ToolSpec {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(tool.parameters) as Record<string, unknown>;
  return { name: tool.name, description: tool.description, parameters };
}

export const TOOL_TIMEOUT_MS = 30_000;
/** Résultat d'outil renvoyé au modèle (au-delà, tronqué) : protège le contexte. */
export const TOOL_RESULT_CHARS = 24_000;

const NAME = /^[a-z][a-z0-9_]{0,63}$/;

export function defineTool<Args extends z.ZodType>(tool: AgentTool<Args>): AgentTool<Args> {
  if (!NAME.test(tool.name)) throw new Error(`Nom d'outil invalide : ${tool.name}`);
  if (tool.access === "write" && !tool.preview) throw new Error(`Outil d'écriture sans aperçu : ${tool.name}`);
  return tool;
}

/** approved : action d'écriture (ou appel sortant) validée par l'utilisateur. */
export type ToolOutcome = ToolResult & { isError: boolean; denied?: boolean; approved?: boolean };

/**
 * Exécute un appel demandé par le modèle, sans jamais lever d'exception :
 * outil inconnu, arguments invalides, délai dépassé ou erreur deviennent un
 * résultat d'erreur que le modèle lit et peut corriger au tour suivant.
 *
 * Un outil d'écriture n'est exécuté qu'avec l'accord de l'utilisateur, demandé
 * APRÈS validation des arguments : ce qu'il approuve est exactement ce qui
 * s'exécute. Sans moyen de demander (approve absent), l'appel est refusé.
 */
export async function runTool(
  tools: AgentTool[],
  call: { id?: string; name: string; arguments: unknown },
  signal: AbortSignal,
  approve?: Approver,
  report?: (step: SubStep) => void,
  exposure?: ToolContext["exposure"],
  known?: number[],
): Promise<ToolOutcome> {
  const tool = tools.find((item) => item.name === call.name);
  if (!tool) return { content: `Outil inconnu : ${call.name}.`, isError: true };

  // Le modèle peut produire des arguments faux : toujours valider.
  const parsed = tool.parameters.safeParse(call.arguments);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(racine)"} : ${issue.message}`).join(" ; ");
    return { content: `Arguments invalides pour ${tool.name} — ${issues.slice(0, 500)}`, isError: true };
  }

  if (tool.access === "write") {
    const preview = tool.preview!(parsed.data);
    const approved = approve ? await approve({ callId: call.id ?? "", name: tool.name, preview }, signal) : false;
    if (signal.aborted) throw signal.reason;
    if (!approved) return { content: DENIED_RESULT, summary: preview.title, isError: false, denied: true };
  }
  const approved = tool.access === "write" ? { approved: true } : {};

  // Le délai court après l'accord : l'attente de l'utilisateur n'est pas comptée.
  const timeout = AbortSignal.timeout(tool.timeoutMs ?? TOOL_TIMEOUT_MS);
  try {
    const result = await tool.execute(parsed.data, { signal: AbortSignal.any([signal, timeout]), callId: call.id, approve, report, exposure, known });
    const content = result.content.length > TOOL_RESULT_CHARS ? `${result.content.slice(0, TOOL_RESULT_CHARS)}\n[… résultat tronqué]` : result.content;
    return { ...result, ...approved, content, isError: result.isError ?? false };
  } catch (error) {
    if (signal.aborted) throw error;
    // Pause de validation demandée DEPUIS l'outil (sous-agent) : elle doit remonter
    // jusqu'au graphe, jamais être prise pour un échec (l'action serait perdue).
    if (isGraphInterrupt(error)) throw error;
    // Détails internes jamais renvoyés au modèle (ni à l'utilisateur).
    return { content: timeout.aborted ? `${tool.name} : délai dépassé.` : `${tool.name} : échec de l'exécution.`, isError: true };
  }
}
