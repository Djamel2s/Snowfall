import { z } from "zod";
import { BRIDGE_REPLY_CHARS, CODE_SECONDS, deliverRun, MAX_GROUP_CALLS, MAX_RUNS, RUNS_EXHAUSTED, type SandboxDeps } from "./code-tool.js";
import { exposureAfter, needsConsent, type Exposure } from "./exposure.js";
import { defineTool, runTool, toolSpec, type AgentTool } from "./tools.js";
import { datamark, stripTags } from "../security/neutralize.js";

// Mode code : au lieu d'appeler ses outils un par un (chaque résultat repasse
// par le modèle), l'agent écrit un petit programme Python qui les enchaîne.
// Les données intermédiaires restent dans le bac à sable ; seul ce que le
// programme affiche revient au modèle. Moins de jetons, moins d'allers-retours.
//
// Le bac à sable reste SANS réseau : quand le programme appelle un outil, la
// demande remonte à l'API par le canal de l'exécution, et c'est l'API qui
// l'exécute, avec les mêmes contrôles qu'un appel direct :
//   - seuls les outils de LECTURE de cette réponse sont appelables (une écriture
//     demande l'accord de la personne : elle reste un appel direct) ;
//   - quotas et budgets de chaque outil (ils sont déjà comptés) ;
//   - règle de deux, appel par appel : dès que le programme a lu un contenu non
//     fiable ET des données internes, tout appel sortant est refusé (l'agent doit
//     le faire directement, avec l'accord de la personne) ;
//   - arguments validés, résultats bornés et marqués s'ils semblent piégés.

export const CODE_MODE_TOOL = "run_code_with_tools";
/** Appels d'outils au plus par exécution. */
export const MAX_BRIDGE_CALLS = 20;

/** Jamais appelables depuis le code : exécution imbriquée, sous-agents, fichiers produits. */
const EXCLUDED = new Set(["run_code", CODE_MODE_TOOL, "run_skill_script", "delegate_task", "generate_image"]);

/** Outils que le programme peut appeler : lecture seule, hors exclusions. */
export function bridgeableTools(tools: AgentTool[]) {
  return tools.filter((tool) => tool.access === "read" && !EXCLUDED.has(tool.name));
}

/** Signature lisible d'un outil pour le modèle : web_search(query: string, limit?: integer). */
function signature(tool: AgentTool) {
  const { properties = {}, required = [] } = toolSpec(tool).parameters as { properties?: Record<string, { type?: unknown }>; required?: string[] };
  const args = Object.entries(properties).map(([name, schema]) => `${name}${required.includes(name) ? "" : "?"}: ${typeof schema.type === "string" ? schema.type : "valeur"}`);
  const purpose = tool.description.split(/(?<=\.)\s/)[0]!.slice(0, 160);
  return `- ${tool.name}(${args.join(", ")}) — ${purpose}`;
}

/** Balises de la plateforme : une sortie de programme ne doit pas pouvoir en imiter. */
const PLATFORM_TAGS = /<\/?\s*(web_results|web_result|web_page|knowledge|source|document|mcp_result|agent_result)\b[^>]*>/gi;
const markOutput = (text: string) => datamark(stripTags(text, PLATFORM_TAGS));

export const OUTBOUND_REFUSED =
  "Appel refusé dans le programme : il a déjà lu un contenu externe et des données internes (règle de deux). " +
  "Fais cet appel directement, hors du programme : la personne devra l'accepter.";

/** Lectures gardées pour la réponse en cours, au plus (chacune bornée à BRIDGE_REPLY_CHARS). */
export const MAX_REMEMBERED_READS = 20;

export function codeModeTool(deps: SandboxDeps & { tools: AgentTool[] }) {
  const inner = bridgeableTools(deps.tools);
  const names = inner.map((tool) => tool.name);
  // Lectures déjà faites dans CETTE réponse (même outil, mêmes arguments) : un programme
  // suivant les relit ici, sans rien envoyer au connecteur. Rien ne sort, donc la règle
  // de deux n'a rien à juger ; sans cela, après avoir lu deux connecteurs, un second
  // programme ne pouvait plus relire les données qu'il venait d'inspecter.
  const remembered = new Map<string, { content: string; untrusted: boolean }>();
  return defineTool({
    name: CODE_MODE_TOOL,
    description:
      "Mode code : écris un programme Python 3.13 qui ENCHAÎNE plusieurs outils, au lieu de les appeler un par un. " +
      "À préférer quand il faut plusieurs appels, une boucle, un filtrage ou un calcul sur leurs résultats : les données " +
      "restent dans le programme, seul ce que tu affiches avec print() te revient (résume, ne recopie pas tout). " +
      "Appel d'un outil : from snowfall_tools import tools, ToolError ; texte = tools.NOM(argument=valeur) ; " +
      "le résultat est un texte (souvent du JSON : json.loads). Une erreur lève ToolError. " +
      "Plusieurs outils INDÉPENDANTS (ex. deux connecteurs à croiser) : appelle-les ENSEMBLE, avant de lire leurs résultats, avec " +
      "from snowfall_tools import parallel ; a, b = parallel((\"NOM1\", {\"argument\": valeur}), (\"NOM2\", {})) — résultats dans l'ordre, " +
      `une erreur y figure comme ToolError (au plus ${MAX_GROUP_CALLS} appels) ; appelés l'un après l'autre, le second connecteur peut être refusé (règle de deux). ` +
      "Forme du résultat inconnue : n'affiche qu'un aperçu (les clés, le premier élément, le nombre d'éléments), JAMAIS le résultat entier, puis relance avec le calcul : " +
      "un appel déjà fait dans cette réponse (même outil, mêmes arguments) est relu en mémoire, sans être refusé. " +
      `Au plus ${MAX_BRIDGE_CALLS} appels par exécution. Bac à sable sans réseau, mêmes bibliothèques que run_code, ` +
      "fichiers produits rendus à l'utilisateur comme avec run_code. Les écritures (enregistrer, envoyer) ne se font PAS ici : " +
      "appelle-les directement, la personne doit les accepter. Outils appelables :\n" +
      inner.map(signature).join("\n"),
    parameters: z.object({ code: z.string().min(1).max(50_000).describe("Programme Python complet.") }).strict(),
    access: "read",
    grounded: true,
    timeoutMs: (CODE_SECONDS * 3 + 30) * 1000,
    async execute({ code }, context) {
      if (!deps.sandbox.runWithTools) return { content: "Mode code indisponible sur cette plateforme : utilise run_code ou les outils directement.", isError: true };
      if (deps.runs.count >= MAX_RUNS) return { content: RUNS_EXHAUSTED, summary: "limite" };
      deps.runs.count++;
      let exposure: Exposure = { untrusted: false, sensitive: false, ...context.exposure };
      const calls: string[] = [];
      const steps: string[] = [];
      let rawUntrusted = false;
      // Appels groupés (parallel) : jugés sur ce que le programme savait AVANT le groupe.
      // Le répartiteur garantit qu'il n'a lu aucune réponse du groupe en écrivant les autres.
      const before = new Map<number, Exposure>();
      const result = await deps.sandbox.runWithTools(code, {
        timeoutSeconds: CODE_SECONDS,
        signal: context.signal,
        tools: names,
        maxCalls: MAX_BRIDGE_CALLS,
        onCall: async (call) => {
          const tool = inner.find((item) => item.name === call.name);
          if (!tool) return { content: `Outil inconnu ou non permis : ${call.name}.`, isError: true };
          const key = JSON.stringify([call.name, call.args ?? {}]);
          const known = remembered.get(key);
          if (known) {
            if (known.untrusted) rawUntrusted = true;
            calls.push(tool.name);
            steps.push(`${tool.name} (relu)`);
            context.report?.({ id: `${context.callId ?? "code"}-${call.id}`, name: tool.name, status: "done", summary: "déjà lu", agent: "Mode code", parent: context.callId ?? "" });
            return { content: known.content, isError: false };
          }
          // Règle de deux, appel par appel : rien ne sort d'un programme exposé.
          // Même exception qu'un appel direct : relire le seul connecteur déjà lu reste permis.
          const judged = call.group ? (before.get(call.group.id) ?? before.set(call.group.id, exposure).get(call.group.id)!) : exposure;
          if (needsConsent(tool, judged, deps.tools)) {
            steps.push(`${tool.name} refusé`);
            context.report?.({ id: `${context.callId ?? "code"}-${call.id}`, name: tool.name, status: "denied", summary: "règle de deux", agent: "Mode code", parent: context.callId ?? "" });
            return { content: OUTBOUND_REFUSED, isError: true };
          }
          const startedAt = Date.now();
          const outcome = await runTool(inner, { id: `${context.callId ?? "code"}-${call.id}`, name: call.name, arguments: call.args }, context.signal, undefined, undefined, exposure, context.known);
          if (!outcome.isError) {
            exposure = exposureAfter(exposure, tool.name);
            calls.push(tool.name);
          }
          steps.push(tool.name);
          // Visible dans l'activité de la réponse : ce que le programme a appelé.
          context.report?.({
            id: `${context.callId ?? "code"}-${call.id}`,
            name: tool.name,
            status: outcome.isError ? "error" : "done",
            summary: outcome.summary,
            agent: "Mode code",
            parent: context.callId ?? "",
            startedAt,
            endedAt: Date.now(),
          });
          // Texte brut si l'outil en donne un (JSON d'un connecteur) : le programme peut le lire.
          const text = !outcome.isError && typeof outcome.raw === "string" ? outcome.raw : outcome.content;
          if (text === outcome.raw && outcome.rawUntrusted) rawUntrusted = true;
          const content = text.length > BRIDGE_REPLY_CHARS ? `${text.slice(0, BRIDGE_REPLY_CHARS)}\n[… résultat tronqué]` : text;
          if (!outcome.isError && remembered.size < MAX_REMEMBERED_READS) remembered.set(key, { content, untrusted: text === outcome.raw && outcome.rawUntrusted === true });
          return { content, isError: outcome.isError };
        },
      });
      // Le programme a lu un texte brut écrit par un inconnu : ce qu'il affiche peut en
      // reprendre une consigne. Sa sortie est donc marquée comme une donnée externe
      // (même marquage que le web et les connecteurs), et nos balises en sont retirées.
      const shown = rawUntrusted ? { ...result, stdout: markOutput(result.stdout), stderr: markOutput(result.stderr) } : result;
      const delivered = await deliverRun(shown, deps, context.known);
      const count = steps.length;
      return {
        ...delivered,
        summary: `${count} appel${count > 1 ? "s" : ""} d'outils · ${delivered.summary}`,
        // `calls` : outils lus par le programme (règle de deux pour la suite de la réponse).
        data: { ...delivered.data, calls },
      };
    },
  });
}
