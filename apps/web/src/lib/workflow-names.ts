import type { Agent, McpServer, ProviderCatalog, WorkflowStep } from './api'
import type { MessageKey } from './i18n'
import { modelLabel } from './responder'

// Noms affichés d'une étape de workflow : l'agent, le modèle d'IA, l'outil, ou le
// connecteur et SA fonctionnalité. Fonctions pures (testées à part).

/** Nom lisible d'un outil sans titre : « create_issue » → « Create issue ». */
export function readableName(name: string) {
  const spaced = name.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** Nom d'une fonctionnalité de connecteur : son titre, sinon son nom rendu lisible. */
export const featureName = (tool: { name: string; title: string | null }) => tool.title || readableName(tool.name)

/** Valeur d'une option « agent ou modèle » d'une liste déroulante, et sa lecture. */
export const responderValue = (step: WorkflowStep) => (step.kind === 'agent' ? `agent:${step.agentId}` : step.kind === 'model' ? `model:${step.provider}:${step.model}` : '')

export function stepFromResponder(value: string, instruction: string): WorkflowStep | null {
  if (value.startsWith('agent:') && value.length > 6) return { kind: 'agent', agentId: value.slice(6), instruction }
  const [kind, provider, ...rest] = value.split(':')
  const model = rest.join(':')
  if (kind === 'model' && provider && model) return { kind: 'model', provider: provider as ProviderCatalog['id'], model, instruction }
  return null
}

type Context = { agents: Agent[]; servers?: McpServer[]; providers?: ProviderCatalog[]; t: (key: MessageKey) => string }

export function stepTitle(step: WorkflowStep, { agents, servers = [], providers = [], t }: Context) {
  if (step.kind === 'agent') return agents.find((agent) => agent.id === step.agentId)?.name ?? t('workflows.agentMissing')
  if (step.kind === 'model') return modelLabel(providers, step)
  if (step.tool !== 'mcp') return t(`workflows.tool.${step.tool}` as MessageKey)
  const server = servers.find((item) => item.id === step.serverId)
  if (!server) return t('workflows.tool.mcp')
  const feature = step.mcpTool ? server.tools.find((tool) => tool.name === step.mcpTool) : undefined
  // Le connecteur ET sa fonctionnalité : « Jira · Chercher des tickets ».
  return step.mcpTool ? `${server.name} · ${feature ? featureName(feature) : readableName(step.mcpTool)}` : server.name
}
