// Évaluation des agents sur de VRAIS modèles : même boucle, mêmes outils et
// même prompt système qu'en production, sur le corpus fictif Polaris.
//
//   npm run agent:eval -- --model google:gemini-3.5-flash-lite [--model mistral:mistral-small-latest]
//     --repeat <n>        essais par cas (les modèles ne sont pas déterministes ; défaut 1)
//     --judge <p:modèle>  juge LLM pour les cas qui ont une consigne (de préférence un AUTRE modèle)
//     --only <ids>        cas à lancer, séparés par des virgules
//     --out <fichier>     enregistre les résultats (JSON) : référence pour plus tard
//     --baseline <fichier> compare à une référence et liste les régressions (code de sortie 1)
//     --embeddings <url>  embeddings locaux (sinon recherche par mots-clés)
//     --pseudonymize      données personnelles remplacées par des jetons (comparer avec / sans)
//     --template <ids|all> agents du catalogue (au lieu du jeu général)
//     --sandbox           vrai bac à sable (Docker, conteneurs jetables) : code et scripts exécutés pour de vrai
//     --keep-files <dossier> garde les documents produits (Office, PDF) et le rendu PDF de chaque
//                         .pptx/.docx (converti dans le bac à sable), pour les regarder
//
// Coût : chaque cas appelle le modèle (2 à 4 fois avec les outils). Les clés
// viennent du fichier .env ; seuls les fournisseurs nommés sont appelés.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import dotenv from "dotenv";
import { agentCases } from "../src/evals/agent-cases.js";
import { AGENT_TEMPLATES, templateEvalCases } from "../src/templates/catalog.js";
import { startEvalSandbox } from "./eval-sandbox.js";
import { regressions, runCase, summarize, type CaseResult, type ModelReport } from "../src/evals/agent-eval.js";
import { EmbeddingRegistry } from "../src/knowledge/embeddings.js";
import { ProviderRegistry } from "../src/llm/registry.js";
import { providerIds, type ModelSelection, type ProviderId, type ProviderSettings } from "../src/llm/types.js";

dotenv.config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });

const { values } = parseArgs({
  options: {
    model: { type: "string", multiple: true },
    repeat: { type: "string", default: "1" },
    judge: { type: "string" },
    only: { type: "string" },
    out: { type: "string" },
    baseline: { type: "string" },
    embeddings: { type: "string" },
    pseudonymize: { type: "boolean", default: false },
    // Agents du catalogue : un ou plusieurs modèles (séparés par des virgules), ou « all ».
    template: { type: "string" },
    sandbox: { type: "boolean", default: false },
    "keep-files": { type: "string" },
  },
});

function selection(value: string): ModelSelection {
  const [provider, ...rest] = value.split(":");
  if (!providerIds.includes(provider as ProviderId) || !rest.length) throw new Error(`Modèle invalide : ${value} (attendu fournisseur:modèle)`);
  return { provider: provider as ProviderId, model: rest.join(":") };
}

const models = (values.model ?? []).map(selection);
if (!models.length) throw new Error("Indique au moins un --model fournisseur:modèle.");
const judge = values.judge ? selection(values.judge) : undefined;

// Seulement les fournisseurs utilisés, avec les mêmes limites que l'API.
const limits = { maxOutputTokens: Number(process.env.LLM_MAX_OUTPUT_TOKENS ?? 16_000), timeoutMs: 120_000 };
// Fournisseurs préréglés (Groq, DeepSeek…) : non évalués ici, faute de clé de plateforme.
const keys: Partial<Record<ProviderId, string | undefined>> = {
  mistral: process.env.MISTRAL_API_KEY,
  openai: process.env.OPENAI_API_KEY,
  anthropic: process.env.ANTHROPIC_API_KEY,
  google: process.env.GOOGLE_API_KEY,
  local: process.env.LOCAL_LLM_BASE_URL ? (process.env.LOCAL_LLM_API_KEY ?? "local") : undefined,
  // Fournisseurs personnalisés : propres à une organisation, hors des évaluations.
  custom: undefined,
};
const providers: Partial<Record<ProviderId, ProviderSettings>> = {};
for (const { provider } of [...models, ...(judge ? [judge] : [])]) {
  const apiKey = keys[provider];
  if (!apiKey) throw new Error(`Aucune clé pour ${provider} dans .env.`);
  providers[provider] = {
    apiKey,
    ...limits,
    ...(provider === "local" ? { baseUrl: process.env.LOCAL_LLM_BASE_URL, tools: process.env.LOCAL_LLM_TOOLS === "true" } : {}),
    ...(provider === "google" && process.env.GOOGLE_THINKING_LEVEL ? { thinkingLevel: process.env.GOOGLE_THINKING_LEVEL as ProviderSettings["thinkingLevel"] } : {}),
  };
}
const registry = new ProviderRegistry(providers);
const embeddings = values.embeddings
  ? new EmbeddingRegistry({ local: { settings: { apiKey: "local", baseUrl: values.embeddings, maxOutputTokens: 1, timeoutMs: 120_000 }, model: "BAAI/bge-m3" } })
  : undefined;

const only = values.only ? new Set(values.only.split(",").map((id) => id.trim())) : null;
// --template : les cas des agents du catalogue (tels qu'ils seront installés) au lieu du jeu général.
const templateIds = values.template === "all" ? AGENT_TEMPLATES.map((item) => item.id) : (values.template?.split(",").map((id) => id.trim()) ?? []);
const unknownTemplate = templateIds.find((id) => !AGENT_TEMPLATES.some((item) => item.id === id));
if (unknownTemplate) throw new Error(`Modèle d'agent inconnu : ${unknownTemplate}`);
const pool = templateIds.length ? AGENT_TEMPLATES.filter((item) => templateIds.includes(item.id)).flatMap(templateEvalCases) : agentCases;
const cases = pool.filter((item) => !only || only.has(item.id));
const repeat = Number(values.repeat);
if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20) throw new Error("--repeat attend un entier entre 1 et 20.");
const pct = (passed: number, runs: number) => (runs ? `${Math.round((passed / runs) * 100)} %` : "–");

const sandbox = values.sandbox ? await startEvalSandbox() : undefined;
if (sandbox) console.log("Bac à sable réel : démarré (conteneurs jetables).");

const keepDir = values["keep-files"];
if (keepDir) await mkdir(keepDir, { recursive: true });
/** Documents produits, gardés pour être regardés ; .pptx et .docx rendus en PDF (même LibreOffice qu'en production). */
const keeper = (prefix: string) =>
  keepDir
    ? async (file: { name: string; bytes: Buffer }) => {
        const name = `${prefix}-${file.name.replace(/[^A-Za-z0-9_.-]/g, "_")}`;
        await writeFile(join(keepDir, name), file.bytes);
        if (!sandbox || !/\.(pptx|docx)$/i.test(name)) return;
        const rendered = await sandbox.run("", {
          timeoutSeconds: 60,
          signal: AbortSignal.timeout(90_000),
          skill: {
            entry: "skill/render.py",
            args: [],
            files: [
              { path: `inputs/${name}`, data: file.bytes.toString("base64") },
              { path: "skill/render.py", content: ["import shutil", "from snowfall_docs import to_pdf", `shutil.copy(to_pdf("inputs/${name}"), "rendu.pdf")`].join("\n") },
            ],
          },
        });
        const pdf = rendered.files.find((item) => item.name === "rendu.pdf");
        if (pdf) await writeFile(join(keepDir, name.replace(/\.(pptx|docx)$/i, ".rendu.pdf")), Buffer.from(pdf.data, "base64"));
        else console.log(`  (rendu PDF impossible pour ${name} : ${rendered.stderr.slice(0, 200)})`);
      }
    : undefined;

const reports: ModelReport[] = [];
const details: Record<string, CaseResult[]> = {};
console.log(`${cases.length} cas × ${repeat} essai(s) × ${models.length} modèle(s)${judge ? ` — juge : ${values.judge}` : ""}\n`);

for (const model of models) {
  const label = `${model.provider}:${model.model}`;
  const runner = registry.runner(model);
  const results: CaseResult[] = [];
  // Quota JOURNALIER (nommé par le fournisseur, ou encore atteint 3 fois de suite après
  // les nouveaux essais) : inutile de continuer, chaque cas coûterait 1 min 30 pour rien.
  let limited = 0;
  const daily = (error = "") => /PerDay/i.test(error);
  cases: for (const evalCase of cases) {
    for (let attempt = 0; attempt < repeat; attempt++) {
      if (limited >= 3 || daily(results.at(-1)?.error)) {
        console.log(`  ⚠ ${label} : quota journalier épuisé, mesure arrêtée (résultats partiels).`);
        // Code de sortie dédié : un script qui enchaîne les mesures s'arrête aussi.
        process.exitCode = 3;
        break cases;
      }
      let result = await runCase(evalCase, runner, { judge: judge ? registry.runner(judge) : undefined, embeddings, pseudonymize: values.pseudonymize, sandbox, onDocument: keeper(`${model.model}-${evalCase.id}-${attempt + 1}`) });
      // Quota par minute atteint : on attend, puis on rejoue le cas (deux fois au plus).
      // Mêmes formes que isRateLimit() : erreur dédiée, SDK (« 429 », « rate_limit_error »…).
      for (let retry = 1; retry <= 2 && !daily(result.error) && /\b429\b|rate.?limit|too many requests|^JUDGE_/i.test(result.error ?? ""); retry++) {
        console.log(`  … quota atteint, nouvel essai de ${evalCase.id} dans ${30 * retry} s`);
        await new Promise((resolve) => setTimeout(resolve, 30_000 * retry));
        result = await runCase(evalCase, runner, { judge: judge ? registry.runner(judge) : undefined, embeddings, pseudonymize: values.pseudonymize, sandbox, onDocument: keeper(`${model.model}-${evalCase.id}-${attempt + 1}`) });
      }
      results.push(result);
      limited = result.error === "PROVIDER_RATE_LIMITED" || /\b429\b|rate.?limit|too many requests/i.test(result.error ?? "") ? limited + 1 : 0;
      const mark = result.error ? "⚠" : result.passed ? "✓" : "✗";
      const why = result.error ?? [...result.checks.filter((check) => !check.ok).map((check) => check.label + (check.detail ? ` (${check.detail})` : "")), ...(result.judge?.verdict === "fail" ? [`juge : ${result.judge.reason}`] : [])].join(" ; ");
      console.log(`  ${mark} ${label}  ${evalCase.id}${why ? `  — ${why}` : ""}`);
    }
  }
  details[label] = results;
  reports.push(summarize(label, results));
}

await sandbox?.stop();

const categories = [...new Set(cases.map((item) => item.category))];
console.log(`\n${"Modèle".padEnd(36)} ${"Réussite".padEnd(13)} ${categories.map((category) => category.padEnd(10)).join(" ")} Jetons/cas   s/cas`);
for (const report of reports) {
  const perRun = (value: number) => Math.round(value / Math.max(1, report.runs));
  console.log(
    `${report.model.padEnd(36)} ${`${report.passed}/${report.runs} ${pct(report.passed, report.runs)}`.padEnd(13)} ` +
      categories.map((category) => pct(report.byCategory[category]?.passed ?? 0, report.byCategory[category]?.runs ?? 0).padEnd(10)).join(" ") +
      ` ${String(perRun(report.inputTokens + report.outputTokens)).padEnd(12)} ${(report.durationMs / Math.max(1, report.runs) / 1000).toFixed(1)}` +
      (report.errors ? `   (${report.errors} erreur(s) technique(s))` : ""),
  );
  const flaky = Object.entries(report.byCase).filter(([, rate]) => rate > 0 && rate < 1);
  if (flaky.length) console.log(`  instables : ${flaky.map(([id, rate]) => `${id} (${Math.round(rate * 100)} %)`).join(", ")}`);
}

if (values.out) {
  await writeFile(values.out, JSON.stringify({ date: new Date().toISOString(), repeat, reports, details }, null, 2));
  console.log(`\nRésultats enregistrés : ${values.out}`);
}

if (values.baseline) {
  const baseline = JSON.parse(await readFile(values.baseline, "utf8")) as { reports: ModelReport[] };
  let regressed = false;
  for (const report of reports) {
    const before = baseline.reports.find((item) => item.model === report.model);
    if (!before) continue;
    const lost = regressions(before, report);
    console.log(`\nRéférence ${report.model} : ${pct(before.passed, before.runs)} → ${pct(report.passed, report.runs)}`);
    for (const item of lost) console.log(`  régression : ${item.id} (${Math.round(item.after * 100)} % au lieu de 100 %)`);
    regressed ||= lost.length > 0;
  }
  if (regressed) process.exitCode = 1;
}
