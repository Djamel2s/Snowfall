import type { Agent } from "../agents/store.js";
import type { AuthenticatedUser } from "../auth/auth.js";
import type { ModelSelection } from "../llm/types.js";
import { stepMessage, toolStepAgent, type PassStep, type WorkflowDefinition } from "./definition.js";
import type { Workflow, WorkflowRun, WorkflowStore } from "./store.js";

// Moteur des workflows : une étape à la fois, dans la conversation de l'exécution.
//
//   lancé ─► étape 1 ─► étape 2 ─► … ─► terminé
//               │
//               └─ une écriture attend l'accord de la personne : « en attente ».
//                  La réponse reprend après sa décision ; l'étape suivante part alors.
//
// Chaque étape est un message envoyé par la route habituelle (send) : mêmes quotas,
// même règle de deux, mêmes validations, même audit que si la personne l'écrivait.

/** Issue d'un envoi : réponse finie, en attente d'accord, conversation occupée, ou échec. */
export type SendOutcome = "done" | "paused" | "busy" | "error";

export type Responder = { agent: Agent; toolStep?: PassStep };

export type WorkflowEngineDeps = {
  store: WorkflowStore;
  /** Agent de l'organisation que l'auteur peut utiliser (null : supprimé ou inaccessible). */
  agent(user: AuthenticatedUser, id: string): Promise<Agent | null>;
  /** Modèle par défaut (étapes « outil »). */
  defaultSelection(user: AuthenticatedUser): Promise<ModelSelection | null>;
  /** Conversation dédiée à une exécution. */
  createConversation(user: AuthenticatedUser, title: string): Promise<string>;
  /** Envoie le message d'une étape par la route des messages, au nom de l'auteur. */
  send(user: AuthenticatedUser, conversationId: string, content: string, responder: Responder, options: { untrusted: boolean }): Promise<SendOutcome>;
  /** Une réponse est-elle en cours (ou en attente d'accord) dans la conversation ? */
  busy(user: AuthenticatedUser, conversationId: string): Promise<boolean>;
  /** Trace d'audit (sans contenu). */
  record(user: AuthenticatedUser, event: { eventType: string; targetId: string; outcome?: "failure"; details: Record<string, string | number | boolean> }): Promise<void>;
};

/** Attente sans envoi (conversation occupée) : l'étape sera renvoyée, pas sautée. */
export const NOT_SENT = "not_sent";

export class WorkflowEngine {
  /** Exécutions menées par CETTE instance : jamais deux boucles sur la même. */
  private readonly driving = new Set<string>();

  constructor(private readonly deps: WorkflowEngineDeps) {}

  /** Lance une exécution ; les étapes s'enchaînent ensuite en arrière-plan. */
  async start(user: AuthenticatedUser, workflow: Workflow, options: { scheduleId?: string | null; input?: string | null; untrusted?: boolean; title?: string } = {}): Promise<WorkflowRun> {
    const conversationId = await this.deps.createConversation(user, options.title ?? workflow.name);
    const run = await this.deps.store.createRun(user, {
      workflowId: workflow.id,
      conversationId,
      scheduleId: options.scheduleId ?? null,
      definition: workflow.definition,
      input: options.input ?? null,
      untrusted: options.untrusted === true,
    });
    await this.deps.record(user, { eventType: "workflow.run_start", targetId: workflow.id, details: { steps: workflow.definition.steps.length, trigger: options.scheduleId ? "task" : "manual", untrusted: run.untrusted } });
    void this.drive(user, run.id);
    return run;
  }

  /** Mène l'exécution jusqu'au bout, ou jusqu'à une attente (accord, conversation occupée). */
  async drive(user: AuthenticatedUser, runId: string): Promise<void> {
    if (this.driving.has(runId)) return;
    this.driving.add(runId);
    // Mis en attente : on revérifie à la sortie (l'accord a pu être donné entre-temps).
    let recheck: string | null = null;
    try {
      for (;;) {
        const run = await this.deps.store.getRun(user, runId);
        if (!run || run.status !== "running") return;
        if (run.step >= run.definition.steps.length) {
          await this.finish(user, run, "done");
          return;
        }
        const responder = await this.responder(user, run.definition, run.step);
        if (!responder) {
          await this.finish(user, run, "error", "step_unavailable");
          return;
        }
        const outcome = await this.deps
          .send(user, run.conversationId, stepMessage(run.definition, run.step, run.input), responder, { untrusted: run.untrusted })
          .catch((): SendOutcome => "error");
        if (outcome === "done") {
          // Un autre passage a déjà avancé (reprise ailleurs) : on s'arrête ici.
          if (!(await this.deps.store.advance(user, run.id, { step: run.step, status: "running" }, { step: run.step + 1, status: "running" }))) return;
          continue;
        }
        if (outcome === "paused" || outcome === "busy") {
          // Une écriture attend l'accord : l'étape a répondu, la suivante partira après.
          // Conversation occupée (la personne y écrit) : l'étape n'est PAS partie, on la renverra.
          if (await this.deps.store.advance(user, run.id, { step: run.step, status: "running" }, { step: run.step, status: "waiting", error: outcome === "busy" ? NOT_SENT : null })) recheck = run.conversationId;
          return;
        }
        await this.finish(user, run, "error", "step_failed");
        return;
      }
    } finally {
      this.driving.delete(runId);
      if (recheck) void this.resume(user, recheck);
    }
  }

  /**
   * Une réponse s'est terminée dans une conversation : si une exécution y attendait
   * (accord donné ou refusé, conversation libérée), l'étape en attente est finie et
   * la suivante part. Rien si la conversation est encore occupée.
   */
  async resume(user: AuthenticatedUser, conversationId: string): Promise<void> {
    const waiting = (await this.deps.store.listRuns(user)).find((run) => run.conversationId === conversationId && run.status === "waiting");
    if (!waiting || (await this.deps.busy(user, conversationId))) return;
    const next = waiting.error === NOT_SENT ? waiting.step : waiting.step + 1;
    if (!(await this.deps.store.advance(user, waiting.id, { step: waiting.step, status: "waiting" }, { step: next, status: "running" }))) return;
    void this.drive(user, waiting.id);
  }

  /**
   * Fin d'une réponse dans une conversation (appelée pour TOUTE réponse, une fois la
   * conversation libérée). Réponse finie : l'exécution qui y attendait reprend.
   * Échec : elle s'arrête en erreur. Arrêtée par la personne : l'exécution aussi.
   */
  async settle(user: AuthenticatedUser, conversationId: string, outcome: "done" | "error" | "cancelled"): Promise<void> {
    if (outcome === "done") return this.resume(user, conversationId);
    const run = (await this.deps.store.listRuns(user)).find((item) => item.conversationId === conversationId && (item.status === "waiting" || item.status === "running"));
    if (!run) return;
    // Échec pendant une boucle en cours : elle le voit elle-même (réponse « error »).
    if (outcome === "error" && run.status === "running") return;
    const ended = await this.deps.store.advance(user, run.id, { step: run.step, status: run.status }, { step: run.step, status: outcome === "cancelled" ? "stopped" : "error", error: outcome === "cancelled" ? null : "step_failed" });
    if (ended) await this.deps.record(user, { eventType: outcome === "cancelled" ? "workflow.run_stop" : "workflow.run_end", targetId: run.workflowId, ...(outcome === "error" ? { outcome: "failure" as const } : {}), details: { step: run.step, status: ended.status } });
  }

  /** Arrêt demandé par l'auteur : plus aucune étape ne part. */
  async stop(user: AuthenticatedUser, runId: string): Promise<WorkflowRun | null> {
    const run = await this.deps.store.getRun(user, runId);
    if (!run || (run.status !== "running" && run.status !== "waiting")) return null;
    const stopped = await this.deps.store.advance(user, run.id, { step: run.step, status: run.status }, { step: run.step, status: "stopped" });
    if (stopped) await this.deps.record(user, { eventType: "workflow.run_stop", targetId: run.workflowId, details: { step: run.step } });
    return stopped;
  }

  private async responder(user: AuthenticatedUser, definition: WorkflowDefinition, index: number): Promise<Responder | null> {
    const step = definition.steps[index]!;
    if (step.kind === "agent") {
      const agent = await this.deps.agent(user, step.agentId);
      return agent ? { agent } : null;
    }
    // Étape « modèle » : le modèle choisi (son autorisation est revérifiée par la route des messages).
    if (step.kind === "model") return { agent: toolStepAgent(step, { provider: step.provider, model: step.model }), toolStep: step };
    const selection = await this.deps.defaultSelection(user);
    return selection ? { agent: toolStepAgent(step, selection), toolStep: step } : null;
  }

  private async finish(user: AuthenticatedUser, run: WorkflowRun, status: "done" | "error", error?: string) {
    const ended = await this.deps.store.advance(user, run.id, { step: run.step, status: "running" }, { step: run.step, status, error: error ?? null });
    if (ended) {
      await this.deps.record(user, {
        eventType: "workflow.run_end",
        targetId: run.workflowId,
        ...(status === "error" ? { outcome: "failure" as const } : {}),
        details: { status, step: run.step, ...(error ? { reason: error } : {}) },
      });
    }
  }
}
