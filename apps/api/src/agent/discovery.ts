import { z } from "zod";
import type { ChatTurn } from "../graph/chat-graph.js";
import { defineTool, toolSpec, type AgentTool, type ToolSpec } from "./tools.js";

// Découverte progressive des outils.
//
// Chaque outil proposé au modèle envoie sa description et son schéma à CHAQUE
// appel, même s'il ne sert pas. Un connecteur en apporte souvent des dizaines :
// des milliers de jetons relus à chaque tour. Ici, les outils des connecteurs ne
// sont d'abord présentés que par une ligne (nom, première phrase) dans la
// description de load_tools. Le modèle charge ceux dont il a besoin ; leur
// définition complète est proposée dès le tour suivant.
//
// Ce n'est PAS une frontière de sécurité : un outil chargé ou non s'exécute par
// le même chemin (validation des arguments, règle de deux, accord pour une
// écriture, quotas). La découverte ne change que ce que le modèle lit.

export const LOAD_TOOLS = "load_tools";
/**
 * En dessous (≈ 1 500 jetons de descriptions de connecteurs), tout est décrit
 * d'emblée : la découverte coûterait un aller-retour pour presque rien.
 */
export const DISCOVERY_MIN_CHARS = 6_000;
export const MAX_LOAD = 10;

/** Outils d'un connecteur : nombreux, et rarement tous utiles à une question. */
const deferrable = (tool: AgentTool) => tool.origin !== undefined;

const catalogLine = (tool: AgentTool) => `- ${tool.name} — ${tool.description.split(/(?<=\.)\s/)[0]!.slice(0, 160)}`;

/** Outils déjà chargés dans cette réponse, ou déjà appelés : relus des tours écrits (même résultat à la reprise). */
function loadedNames(turns: ChatTurn[]) {
  const names = new Set<string>();
  for (const turn of turns) {
    if (turn.role === "assistant") for (const call of turn.toolCalls ?? []) names.add(call.name);
    if (turn.role === "tool" && turn.name === LOAD_TOOLS && !turn.isError) {
      const loaded = (turn.data as { loaded?: unknown } | undefined)?.loaded;
      if (Array.isArray(loaded)) for (const name of loaded) if (typeof name === "string") names.add(name);
    }
  }
  return names;
}

export type Discovery = {
  /** Outils exécutables : tous, plus load_tools. */
  tools: AgentTool[];
  /** Ce qui est décrit au modèle pour ce tour. */
  specs(turns: ChatTurn[]): ToolSpec[];
};

/** null : pas assez d'outils de connecteurs pour que la découverte vaille la peine. */
export function toolDiscovery(tools: AgentTool[], minChars = DISCOVERY_MIN_CHARS): Discovery | null {
  const deferred = tools.filter(deferrable);
  if (!deferred.length || tools.some((tool) => tool.name === LOAD_TOOLS)) return null;
  const specOf = new Map(deferred.map((tool) => [tool.name, toolSpec(tool)]));
  if (JSON.stringify([...specOf.values()]).length < minChars) return null;

  const loader = defineTool({
    name: LOAD_TOOLS,
    description:
      "Outils des connecteurs : pour économiser ton contexte, seuls leurs noms sont listés ci-dessous. " +
      "Avant d'en appeler un, charge-le avec load_tools : tu reçois sa description complète, et tu peux l'appeler juste après. " +
      `Charge en une fois tous ceux dont tu as besoin (${MAX_LOAD} au plus). Outils disponibles :\n` +
      deferred.map(catalogLine).join("\n"),
    parameters: z
      .object({ names: z.array(z.string().max(64)).min(1).max(MAX_LOAD).describe("Noms exacts des outils à charger, tels que listés.") })
      .strict(),
    access: "read",
    async execute({ names }) {
      const found = [...new Set(names)].filter((name) => specOf.has(name));
      const unknown = names.filter((name) => !specOf.has(name));
      if (!found.length) return { content: `Aucun de ces outils n'existe : ${unknown.join(", ")}. Reprends un nom exact de la liste.`, summary: "aucun outil", isError: true };
      return {
        content:
          `Chargés, appelables maintenant : ${found.join(", ")}.` +
          (unknown.length ? ` Introuvables (nom inexact ?) : ${unknown.join(", ")}.` : ""),
        summary: found.length === 1 ? found[0]! : `${found.length} outils`,
        data: { loaded: found },
      };
    },
  });

  const core = tools.filter((tool) => !deferrable(tool)).map(toolSpec);
  const loaderSpec = toolSpec(loader);
  return {
    tools: [...tools, loader],
    specs(turns) {
      const loaded = loadedNames(turns);
      return [...core, loaderSpec, ...deferred.filter((tool) => loaded.has(tool.name)).map((tool) => specOf.get(tool.name)!)];
    },
  };
}

/** Descriptions envoyées au premier tour (cercle de contexte de l'interface). */
export function initialSpecs(tools: AgentTool[]): ToolSpec[] {
  return toolDiscovery(tools)?.specs([]) ?? tools.map(toolSpec);
}
