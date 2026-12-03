import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ToolId } from "../agent/catalog.js";
import type { AgentStore } from "../agents/store.js";
import type { AuthenticatedUser } from "../auth/auth.js";
import type { ModelSelection } from "../llm/types.js";
import { WORKFLOW_TEMPLATES, workflowTemplateById } from "../workflows/catalog.js";
import { definitionSchema, MAX_INSTRUCTION, MAX_WORKFLOWS_PER_USER, type WorkflowDefinition, type WorkflowStep } from "../workflows/definition.js";
import type { WorkflowEngine } from "../workflows/engine.js";
import type { WorkflowRun, WorkflowStore } from "../workflows/store.js";
import type { RouteKit } from "./kit.js";

// Workflows (chacun les siens) : créer, modifier, lancer, suivre. Chaque étape est
// vérifiée à l'enregistrement (un agent que l'auteur peut utiliser, un outil de
// l'organisation, un connecteur approuvé), puis de nouveau à l'exécution : la route
// des messages applique ses propres contrôles à chaque étape.

export type WorkflowDependencies = {
  store: WorkflowStore;
  engine: WorkflowEngine;
  agents: AgentStore;
  organizationTools(user: AuthenticatedUser): Promise<readonly ToolId[]>;
  /** Connecteurs approuvés par l'administrateur, et leurs fonctionnalités approuvées. */
  approvedServers(user: AuthenticatedUser): Promise<{ id: string; tools: string[] }[]>;
  /** Modèle publié, d'un fournisseur autorisé par l'organisation. */
  modelAllowed(user: AuthenticatedUser, selection: ModelSelection): Promise<boolean>;
  /** Installe un modèle d'agent par la route habituelle ; son identifiant (null : refusé). */
  installAgentTemplate(user: AuthenticatedUser, templateId: string): Promise<string | null>;
};

const nameSchema = z.string().trim().min(1).max(60).regex(/^[^\p{Cc}]+$/u);
const bodySchema = z.object({ name: nameSchema, definition: definitionSchema }).strict();
const idParams = z.object({ id: z.uuid() });

/** Ce que l'interface reçoit d'une exécution : jamais les données du déclencheur. */
export function runView(run: WorkflowRun) {
  return { id: run.id, workflowId: run.workflowId, conversationId: run.conversationId, scheduleId: run.scheduleId, step: run.step, steps: run.definition.steps.length, status: run.status, error: run.error, createdAt: run.createdAt, updatedAt: run.updatedAt };
}

export function registerWorkflowRoutes(api: FastifyInstance, kit: RouteKit, deps: WorkflowDependencies) {
  /** Raison du refus d'une étape, ou null si toutes sont permises à cet auteur. */
  async function invalidStep(user: AuthenticatedUser, definition: WorkflowDefinition): Promise<string | null> {
    const tools = await deps.organizationTools(user);
    const servers = definition.steps.some((step) => step.kind === "tool" && step.tool === "mcp")
      ? new Map((await deps.approvedServers(user)).map((server) => [server.id, server.tools]))
      : new Map<string, string[]>();
    for (const step of definition.steps) {
      if (step.kind === "agent") {
        if (!(await deps.agents.get(user, step.agentId))) return "agent";
      } else if (step.kind === "model") {
        if (!(await deps.modelAllowed(user, { provider: step.provider, model: step.model }))) return "model";
      } else {
        const id: ToolId = step.tool;
        if (!tools.includes(id)) return "tool";
        if (step.tool !== "mcp") continue;
        const approved = servers.get(step.serverId!);
        if (!approved) return "connector";
        // Une fonctionnalité approuvée de CE connecteur (retirée depuis : refusée).
        if (step.mcpTool !== undefined && !approved.includes(step.mcpTool)) return "connector_feature";
      }
    }
    return null;
  }

  async function save(request: FastifyRequest, reply: FastifyReply, id?: string) {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const params = id === undefined ? null : idParams.safeParse(request.params);
    const body = bodySchema.safeParse(request.body);
    if ((params && !params.success) || !body.success) return reply.code(400).send({ error: "Invalid request" });
    const reason = await invalidStep(user, body.data.definition);
    if (reason) return reply.code(400).send({ error: "Invalid request", reason });
    const saved = params?.success
      ? await deps.store.update(user, params.data.id, body.data.name, body.data.definition)
      : await deps.store.create(user, body.data.name, body.data.definition);
    if (!saved) return params ? reply.code(404).send({ error: "Not found" }) : reply.code(409).send({ error: "Conflict", reason: "workflow_limit" });
    await kit.record(request, user, {
      eventType: params ? "workflow.update" : "workflow.create",
      targetType: "workflow",
      targetId: saved.id,
      details: { steps: saved.definition.steps.length, agents: saved.definition.steps.filter((step) => step.kind === "agent").length },
    });
    return reply.code(params ? 200 : 201).send({ workflow: saved });
  }

  api.get("/workflows", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    return { workflows: await deps.store.list(user) };
  });

  api.post("/workflows", async (request, reply) => save(request, reply));
  api.put("/workflows/:id", async (request, reply) => save(request, reply, (request.params as { id?: string }).id ?? ""));

  api.delete("/workflows/:id", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const params = idParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid request" });
    if (!(await deps.store.delete(user, params.data.id))) return reply.code(404).send({ error: "Not found" });
    await kit.record(request, user, { eventType: "workflow.delete", targetType: "workflow", targetId: params.data.id });
    return reply.code(204).send();
  });

  // Lancer à la main : la consigne facultative est celle de l'auteur (pas un contenu externe).
  api.post("/workflows/:id/run", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const params = idParams.safeParse(request.params);
    const body = z.object({ input: z.string().trim().max(MAX_INSTRUCTION).optional() }).strict().safeParse(request.body ?? {});
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    const workflow = await deps.store.get(user, params.data.id);
    if (!workflow) return reply.code(404).send({ error: "Not found" });
    // Un agent a pu être supprimé ou un outil retiré depuis l'enregistrement.
    const reason = await invalidStep(user, workflow.definition);
    if (reason) return reply.code(409).send({ error: "Conflict", reason });
    const run = await deps.engine.start(user, workflow, { input: body.data.input || null });
    return reply.code(202).send({ run: runView(run) });
  });

  api.get("/workflows/:id/runs", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    const params = idParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid request" });
    return { runs: (await deps.store.listRuns(user, params.data.id)).map(runView) };
  });

  api.get("/me/workflow-runs", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    return { runs: (await deps.store.listRuns(user)).map(runView) };
  });

  api.post("/workflow-runs/:id/stop", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const params = idParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid request" });
    const stopped = await deps.engine.stop(user, params.data.id);
    if (!stopped) return reply.code(404).send({ error: "Not found" });
    return { run: runView(stopped) };
  });

  // ---- Catalogue ----------------------------------------------------------------
  api.get("/workflow-templates", async (request, reply) => {
    kit.privateResponse(reply);
    return { templates: WORKFLOW_TEMPLATES };
  });

  // Installer : les agents des étapes (par la route des modèles d'agents), puis le workflow.
  api.post("/workflow-templates/:id/install", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const params = z.object({ id: z.string().regex(/^[a-z0-9-]{1,60}$/) }).safeParse(request.params);
    const template = params.success ? workflowTemplateById(params.data.id) : undefined;
    if (!template) return reply.code(404).send({ error: "Not found" });
    const tools = await deps.organizationTools(user);
    const missing = template.steps.flatMap((step) => (step.kind === "tool" && !tools.includes(step.tool) ? [step.tool] : []));
    if (missing.length) return reply.code(409).send({ error: "Conflict", reason: "tool", missingTools: missing });
    if ((await deps.store.list(user)).length >= MAX_WORKFLOWS_PER_USER) return reply.code(409).send({ error: "Conflict", reason: "workflow_limit" });
    // Un même modèle d'agent utilisé deux fois : installé une seule fois.
    const installed = new Map<string, string>();
    const steps: WorkflowStep[] = [];
    for (const step of template.steps) {
      if (step.kind === "tool") {
        steps.push({ kind: "tool", tool: step.tool, instruction: step.instruction });
        continue;
      }
      let agentId = installed.get(step.template);
      if (!agentId) {
        const id = await deps.installAgentTemplate(user, step.template);
        if (!id) return reply.code(422).send({ error: "Install failed", reason: "agent" });
        installed.set(step.template, id);
        agentId = id;
      }
      steps.push({ kind: "agent", agentId, instruction: step.instruction });
    }
    const workflow = await deps.store.create(user, template.name, { steps, look: template.look });
    if (!workflow) return reply.code(409).send({ error: "Conflict", reason: "workflow_limit" });
    await kit.record(request, user, { eventType: "workflow.template_install", targetType: "workflow", targetId: workflow.id, details: { template: template.id, agents: installed.size } });
    return reply.code(201).send({ workflow, trigger: template.trigger });
  });
}
