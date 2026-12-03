import type { ScheduleKind } from "../schedules/store.js";
import { templateById } from "../templates/catalog.js";
import type { WorkflowDefinition, WorkflowTool } from "./definition.js";

// Catalogue de workflows prêts à l'emploi. Une étape « agent » désigne un modèle
// d'agent du catalogue : installé (par la route habituelle) au moment où l'on
// installe le workflow. Le déclencheur conseillé se règle ensuite dans Tâches.

export type WorkflowTemplateStep = { kind: "agent"; template: string; instruction: string } | { kind: "tool"; tool: Exclude<WorkflowTool, "mcp">; instruction: string };

export type WorkflowTemplate = {
  id: string;
  name: string;
  description: string;
  /** Déclencheur conseillé (réglé dans Tâches). */
  trigger: ScheduleKind;
  steps: WorkflowTemplateStep[];
  /** Son flocon, repris à l'installation. */
  look: NonNullable<WorkflowDefinition["look"]>;
};

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "veille-hebdomadaire",
    name: "Veille de la semaine",
    description: "Cherche l'actualité d'un sujet sur le web, puis en rédige une note d'une page.",
    trigger: "schedule",
    look: { color: "sky", style: "cristal", glyph: "globe" },
    steps: [
      { kind: "tool", tool: "web_search", instruction: "Cherche les actualités importantes de la semaine sur le sujet de la tâche ; garde les sources." },
      { kind: "agent", template: "redacteur", instruction: "Rédige une note de synthèse d'une page à partir des résultats ci-dessus : l'essentiel d'abord, sources citées." },
    ],
  },
  {
    id: "contrat-recu",
    name: "Contrat reçu",
    description: "Quand un contrat arrive dans la base : ses clauses à risque, puis un courriel de réponse prêt à envoyer.",
    trigger: "knowledge",
    look: { color: "lavender", style: "fine", glyph: "file" },
    steps: [
      { kind: "agent", template: "juriste-contrats", instruction: "Analyse le nouveau contrat : clauses à risque, points à négocier, ce qui manque." },
      { kind: "agent", template: "redacteur", instruction: "Rédige un courriel au cocontractant qui reprend ces points, courtois et précis." },
    ],
  },
  {
    id: "demande-support",
    name: "Demande de support",
    description: "Une application envoie une demande client : elle est qualifiée, puis une réponse est rédigée.",
    trigger: "webhook",
    look: { color: "coral", style: "rond", glyph: "ticket" },
    steps: [
      { kind: "agent", template: "support-client", instruction: "Qualifie la demande reçue : sujet, urgence, ce qu'il faut répondre." },
      { kind: "agent", template: "redacteur", instruction: "Rédige la réponse au client, claire et chaleureuse, en une dizaine de lignes." },
    ],
  },
  {
    id: "point-projet",
    name: "Point projet de la semaine",
    description: "Le chef de projet fait le point des risques, puis un compte rendu est mis au propre.",
    trigger: "schedule",
    look: { color: "gold", style: "cristal", glyph: "calendar" },
    steps: [
      { kind: "agent", template: "chef-de-projet", instruction: "Fais le point de la semaine : avancement, risques, décisions à prendre." },
      { kind: "agent", template: "redacteur", instruction: "Mets ce point au propre en compte rendu court, prêt à partager à l'équipe." },
    ],
  },
  {
    id: "analyse-chiffres",
    name: "Analyse de chiffres",
    description: "Calcule les indicateurs d'un jeu de données, trace un graphique, puis en tire les conclusions.",
    trigger: "manual",
    look: { color: "mint", style: "fine", glyph: "chart" },
    steps: [
      { kind: "tool", tool: "code_interpreter", instruction: "Calcule les principaux indicateurs des données fournies et trace un graphique clair." },
      { kind: "agent", template: "analyste-donnees", instruction: "Interprète ces résultats : tendances, écarts, trois recommandations." },
    ],
  },
];

export const workflowTemplateById = (id: string) => WORKFLOW_TEMPLATES.find((template) => template.id === id);

/** Modèles dont tous les agents existent dans le catalogue d'agents (vérifié par un test). */
export const missingAgentTemplates = () =>
  WORKFLOW_TEMPLATES.flatMap((template) => template.steps.flatMap((step) => (step.kind === "agent" && !templateById(step.template) ? [`${template.id}:${step.template}`] : [])));
