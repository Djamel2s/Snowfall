import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Agent, AgentStore } from "../agents/store.js";
import type { AuthenticatedUser } from "../auth/auth.js";
import { providerIds, type ModelSelection } from "../llm/types.js";
import { nextRun, validTimezone, type Cadence } from "../schedules/rule.js";
import { MAX_SCHEDULES_PER_USER, type ScheduleStore } from "../schedules/store.js";
import type { WorkflowStore } from "../workflows/store.js";
import type { RouteKit } from "./kit.js";

// Tâches (chacun les siennes) : un agent, un modèle d'IA ou un workflow, lancé
// chaque jour, chaque semaine, quand un document arrive dans une base, à la main,
// ou quand une application appelle l'adresse secrète de la tâche. Un agent ou un
// modèle écrit dans SA conversation ; chaque exécution d'un workflow a la sienne.

export type ScheduleDependencies = {
  store: ScheduleStore;
  agents: AgentStore;
  /** Conversation dédiée, au nom de l'auteur, avec cet agent ou ce modèle. */
  createConversation(user: AuthenticatedUser, title: string, target: { agent: Agent } | { model: ModelSelection }): Promise<{ id: string }>;
  /** Modèle publié, d'un fournisseur autorisé par l'organisation (absent : pas de tâche « modèle »). */
  modelAllowed?(user: AuthenticatedUser, selection: ModelSelection): Promise<boolean>;
  /** Modèle de la conversation d'une tâche « modèle » (affichage). */
  conversationModel?(user: AuthenticatedUser, conversationId: string): Promise<ModelSelection | null>;
  /** Workflows de l'auteur (absent : tâches d'agent seulement). */
  workflows?: WorkflowStore;
  /** Lance tout de suite une tâche « à la main » (ou un essai de « webhook »). */
  runNow?(user: AuthenticatedUser, id: string): Promise<void>;
  /** Adresse publique d'un jeton de tâche (appel d'une application). */
  hookUrl(token: string): string;
};

/** Empreinte gardée en base : le jeton lui-même n'est jamais enregistré. */
export const hookHash = (token: string) => createHash("sha256").update(token).digest("hex");

const inputSchema = z
  .object({
    agentId: z.uuid().optional(),
    workflowId: z.uuid().optional(),
    model: z.object({ provider: z.enum(providerIds), model: z.string().trim().min(1).max(200) }).strict().optional(),
    name: z.string().trim().min(1).max(60),
    prompt: z.string().trim().min(3).max(4_000),
    kind: z.enum(["schedule", "knowledge", "manual", "webhook"]),
    cadence: z.enum(["daily", "weekly"]).optional(),
    hour: z.number().int().min(0).max(23).optional(),
    weekday: z.number().int().min(0).max(6).optional(),
    timezone: z.string().min(1).max(64).refine(validTimezone),
  })
  .strict()
  // Un agent, un workflow OU un modèle : exactement un.
  .refine((body) => [body.agentId, body.workflowId, body.model].filter((value) => value !== undefined).length === 1);

export function registerScheduleRoutes(api: FastifyInstance, kit: RouteKit, deps: ScheduleDependencies) {
  /** Premier agent d'un workflow (celui dont les bases déclenchent « document »). */
  async function firstAgent(user: AuthenticatedUser, steps: { kind: string; agentId?: string }[]) {
    const step = steps.find((item) => item.kind === "agent");
    return step?.agentId ? deps.agents.get(user, step.agentId) : null;
  }

  api.get("/me/schedules", async (request) => {
    const user = kit.principal(request);
    const schedules = await deps.store.list(user);
    // Tâche « modèle » : le modèle de sa conversation (affiché ; il répond à chaque passage).
    return {
      schedules: await Promise.all(
        schedules.map(async (schedule) =>
          !schedule.agentId && !schedule.workflowId && schedule.conversationId && deps.conversationModel
            ? { ...schedule, model: await deps.conversationModel(user, schedule.conversationId) }
            : schedule,
        ),
      ),
    };
  });

  api.post("/me/schedules", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const body = inputSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    const input = body.data;
    let rule: Cadence | null = null;
    if (input.kind === "schedule") {
      if (input.cadence === undefined || input.hour === undefined || (input.cadence === "weekly" && input.weekday === undefined)) return reply.code(400).send({ error: "Invalid request" });
      rule = input.cadence === "daily" ? { cadence: "daily", hour: input.hour } : { cadence: "weekly", hour: input.hour, weekday: input.weekday! };
    }
    // Un agent de l'organisation que l'auteur peut utiliser, un de SES workflows, ou un
    // modèle autorisé (revérifié à chaque passage par la route des messages).
    const agent = input.agentId ? await deps.agents.get(user, input.agentId) : null;
    const workflow = input.workflowId && deps.workflows ? await deps.workflows.get(user, input.workflowId) : null;
    const model = input.model && deps.modelAllowed && (await deps.modelAllowed(user, input.model)) ? input.model : null;
    if (input.model && !model) return reply.code(400).send({ error: "Invalid request", reason: "model" });
    if (!agent && !workflow && !model) return reply.code(404).send({ error: "Not found" });
    // Déclencheur « document » : les bases de l'agent (pour un workflow, de son premier agent ;
    // un modèle seul n'a pas de base).
    if (input.kind === "knowledge") {
      const watched = agent ?? (workflow ? await firstAgent(user, workflow.definition.steps) : null);
      if (!watched?.tools.includes("search_knowledge")) return reply.code(400).send({ error: "Invalid request", reason: "no_knowledge" });
    }
    if ((await deps.store.list(user)).length >= MAX_SCHEDULES_PER_USER) return reply.code(409).send({ error: "Conflict", reason: "schedule_limit" });

    // Appel d'une application : jeton de 256 bits, montré UNE fois ; seule son empreinte est gardée.
    const token = input.kind === "webhook" ? randomBytes(32).toString("base64url") : null;
    const conversation = agent ? await deps.createConversation(user, input.name, { agent }) : model ? await deps.createConversation(user, input.name, { model }) : null;
    const created = await deps.store.create(user, {
      agentId: agent?.id ?? null,
      workflowId: workflow?.id ?? null,
      hookHash: token ? hookHash(token) : null,
      conversationId: conversation?.id ?? null,
      name: input.name,
      prompt: input.prompt,
      kind: input.kind,
      rule,
      timezone: input.timezone,
      nextRunAt: rule ? nextRun(rule, input.timezone, new Date()) : null,
    });
    if (!created) return reply.code(409).send({ error: "Conflict", reason: "schedule_limit" });
    await kit.record(request, user, {
      eventType: "agent.schedule_create",
      targetType: agent ? "agent" : workflow ? "workflow" : "conversation",
      targetId: (agent?.id ?? workflow?.id ?? conversation?.id)!,
      details: { kind: input.kind, cadence: rule?.cadence ?? "trigger" },
    });
    return reply.code(201).send({ schedule: created, ...(token ? { hook: { url: deps.hookUrl(token) } } : {}) });
  });

  api.patch("/me/schedules/:id", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    const body = z.object({ enabled: z.boolean() }).strict().safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    const current = await deps.store.get(user, params.data.id);
    if (!current) return reply.code(404).send({ error: "Not found" });
    // Réactivée : la prochaine échéance repart de maintenant (pas de rattrapage en rafale).
    const next = body.data.enabled && current.rule ? nextRun(current.rule, current.timezone, new Date()) : null;
    const updated = await deps.store.setEnabled(user, params.data.id, body.data.enabled, next);
    return { schedule: updated };
  });

  api.post("/me/schedules/:id/run", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid request" });
    const current = await deps.store.get(user, params.data.id);
    if (!current || !current.enabled) return reply.code(404).send({ error: "Not found" });
    // « À la main » et « appel d'une application » (essai) : tout de suite, sans attendre le planificateur.
    if ((current.kind === "manual" || current.kind === "webhook") && deps.runNow) {
      void deps.runNow(user, current.id).catch((error: unknown) => request.log.error({ err: error }, "Tâche impossible"));
      return reply.code(202).send({ ok: true });
    }
    if (!(await deps.store.runSoon(user, params.data.id))) return reply.code(404).send({ error: "Not found" });
    return reply.code(202).send({ ok: true });
  });

  api.delete("/me/schedules/:id", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid request" });
    if (!(await deps.store.delete(user, params.data.id))) return reply.code(404).send({ error: "Not found" });
    await kit.record(request, user, { eventType: "agent.schedule_delete", targetType: "agent_schedule", targetId: params.data.id });
    return reply.code(204).send();
  });
}
