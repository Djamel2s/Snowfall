import type { AgentSchedule, ModelSelection, WorkflowRun, WorkflowStep, WorkflowTool } from './api'

// Édition d'un workflow : fonctions pures (sans React), testées à part.

export const MAX_STEPS = 8
export const MAX_INSTRUCTION = 2_000

/** Ajoute une étape à la position voulue (bornée), sans dépasser le plafond. */
export function insertStep(steps: WorkflowStep[], index: number, step: WorkflowStep): WorkflowStep[] {
  if (steps.length >= MAX_STEPS) return steps
  const at = Math.max(0, Math.min(index, steps.length))
  return [...steps.slice(0, at), step, ...steps.slice(at)]
}

/** Déplace une étape d'un cran (‑1 : vers la gauche, +1 : vers la droite). */
export function moveStep(steps: WorkflowStep[], index: number, by: -1 | 1): WorkflowStep[] {
  const target = index + by
  if (index < 0 || index >= steps.length || target < 0 || target >= steps.length) return steps
  const next = [...steps]
  ;[next[index], next[target]] = [next[target]!, next[index]!]
  return next
}

export const removeStep = (steps: WorkflowStep[], index: number) => steps.filter((_, at) => at !== index)

export const replaceStep = (steps: WorkflowStep[], index: number, step: WorkflowStep) => steps.map((item, at) => (at === index ? step : item))

/**
 * Étape nouvelle : un agent (le premier proposé ; sans agent, le premier modèle
 * d'IA) ou un outil (le premier permis).
 */
export function blankStep(kind: 'agent' | 'tool', options: { agentId?: string; model?: ModelSelection; tool?: WorkflowTool }): WorkflowStep | null {
  if (kind === 'agent') {
    if (options.agentId) return { kind: 'agent', agentId: options.agentId, instruction: '' }
    return options.model ? { kind: 'model', ...options.model, instruction: '' } : null
  }
  return options.tool ? { kind: 'tool', tool: options.tool, instruction: '' } : null
}

/** Étape « outil » avec cette fonctionnalité de connecteur (absente : à choisir). */
export function withFeature(step: Extract<WorkflowStep, { kind: 'tool' }>, mcpTool: string | undefined) {
  const next = { ...step }
  if (mcpTool) next.mcpTool = mcpTool
  else delete next.mcpTool
  return next
}

export type Blocker = 'name' | 'empty' | 'instruction' | 'agent' | 'model' | 'connector' | 'feature'

/** Ce qui empêche d'enregistrer (null : tout est prêt), dans l'ordre où l'on corrige. */
export function blocker(
  name: string,
  steps: WorkflowStep[],
  known: { agents: Set<string>; servers: Set<string>; models?: Set<string>; features?: Map<string, Set<string>> },
): Blocker | null {
  if (!name.trim()) return 'name'
  if (!steps.length) return 'empty'
  for (const step of steps) {
    if (step.instruction.trim().length < 3) return 'instruction'
    if (step.kind === 'agent' && !known.agents.has(step.agentId)) return 'agent'
    // Modèles pas encore lus : on laisse le serveur trancher.
    if (step.kind === 'model' && known.models && !known.models.has(`${step.provider}:${step.model}`)) return 'model'
    if (step.kind === 'tool' && step.tool === 'mcp') {
      if (!(step.serverId && known.servers.has(step.serverId))) return 'connector'
      // UNE fonctionnalité du connecteur, approuvée.
      const features = known.features?.get(step.serverId)
      if (!step.mcpTool || (features && !features.has(step.mcpTool))) return 'feature'
    }
  }
  return null
}

/** État d'une étape dans une exécution : faite, en cours, en attente d'accord, en échec, à venir. */
export function stepState(run: Pick<WorkflowRun, 'step' | 'status'> | null, index: number): 'done' | 'current' | 'waiting' | 'error' | 'idle' {
  if (!run) return 'idle'
  if (index < run.step) return 'done'
  if (index > run.step) return 'idle'
  if (run.status === 'running') return 'current'
  if (run.status === 'waiting') return 'waiting'
  if (run.status === 'error') return 'error'
  return run.status === 'done' ? 'done' : 'idle'
}

/** Déclencheur d'une tâche, pour son schéma. */
export const triggerOf = (kind: AgentSchedule['kind']) => ({ schedule: 'time', knowledge: 'document', manual: 'manual', webhook: 'webhook' })[kind] as 'time' | 'document' | 'manual' | 'webhook'
