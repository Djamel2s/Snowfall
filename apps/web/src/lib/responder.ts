import type { Agent, ModelSelection, ProviderCatalog, ProviderId } from './api'
import { providerLabels } from './provider-labels'

/** Qui répond dans une conversation : un agent, un modèle choisi, ou le modèle par défaut. */
export type Responder =
  | { kind: 'agent'; agent: Agent }
  | { kind: 'model'; provider: ProviderId; model: string; label: string }
  | { kind: 'default' }

/** Choix fait dans le sélecteur (ou mémorisé pour la prochaine conversation). */
export type ResponderChoice = { kind: 'agent'; agentId: string } | { kind: 'model'; selection: ModelSelection } | { kind: 'auto' }

export type ResponderOption =
  | { key: 'auto'; kind: 'auto' }
  | { key: string; kind: 'agent'; agent: Agent }
  | { key: string; kind: 'model'; provider: ProviderId; model: string; label: string }

const AUTO_KEY = 'snowfall:auto-conversations'
const AUTO_MAX = 200

export function modelLabel(providers: ProviderCatalog[], selection: ModelSelection) {
  const provider = providers.find((item) => item.id === selection.provider)
  return provider?.models.find((model) => model.id === selection.model)?.label ?? selection.model
}

/**
 * Auteur d'une réponse déjà écrite (l'agent ou le modèle peut avoir changé
 * depuis) ; null : inconnu (réponse ancienne), on montre le répondeur actuel.
 */
export function authorOf(author: string | undefined, agents: Agent[], providers: ProviderCatalog[]): Responder | null {
  if (!author) return null
  if (author.startsWith('agent:')) {
    const agent = agents.find((item) => item.id === author.slice(6))
    return agent ? { kind: 'agent', agent } : null
  }
  const [, provider, ...rest] = author.split(':')
  const model = rest.join(':')
  if (!provider) return null
  if (!model) return { kind: 'default' }
  return { kind: 'model', provider: provider as ProviderId, model, label: modelLabel(providers, { provider: provider as ProviderId, model }) }
}

/** Résout l'agent / le modèle d'une conversation pour l'affichage. */
export function resolveResponder(
  conversation: { agentId: string | null; model: ModelSelection | null; sensitive?: boolean } | undefined,
  agents: Agent[],
  providers: ProviderCatalog[],
  defaultModel: ModelSelection | null,
): Responder {
  const agent = conversation?.agentId ? agents.find((item) => item.id === conversation.agentId) : undefined
  if (agent) return { kind: 'agent', agent }
  let selection = conversation?.model ?? defaultModel
  // Conversation sensible : c'est un modèle local qui répond, quoi qu'on ait choisi.
  if (conversation?.sensitive && selection?.provider !== 'local') {
    const local = providers.find((provider) => provider.id === 'local' && provider.available)?.models[0]
    selection = local ? { provider: 'local', model: local.id } : selection
  }
  if (selection) return { kind: 'model', ...selection, label: modelLabel(providers, selection) }
  return { kind: 'default' }
}

/** Fournisseurs proposés : configurés et autorisés par l'organisation. */
export function usableProviders(providers: ProviderCatalog[]) {
  return providers.filter((provider) => provider.available && provider.allowed !== false && provider.models.length > 0)
}

const normalize = (value: string) =>
  value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/** Agents d'abord, puis les modèles par fournisseur ; filtrés par la recherche. */
export function responderOptions(agents: Agent[], providers: ProviderCatalog[], query: string): ResponderOption[] {
  const needle = normalize(query.trim())
  const matches = (...values: string[]) => !needle || values.some((value) => normalize(value).includes(needle))

  // Choix automatique (« ? ») en tête, dès qu'il y a de quoi choisir.
  const options: ResponderOption[] = matches('auto', 'automatique', '?') ? [{ key: 'auto', kind: 'auto' }] : []
  for (const agent of agents) if (matches(agent.name)) options.push({ key: `agent:${agent.id}`, kind: 'agent', agent })

  for (const provider of usableProviders(providers)) {
    for (const model of provider.models) {
      if (!matches(model.label, model.id, providerLabels[provider.id])) continue
      options.push({ key: `model:${provider.id}:${model.id}`, kind: 'model', provider: provider.id, model: model.id, label: model.label })
    }
  }
  return options
}

export function isCurrent(option: ResponderOption, current: Responder, auto = false) {
  if (option.kind === 'auto') return auto
  if (auto) return false
  if (option.kind === 'agent') return current.kind === 'agent' && current.agent.id === option.agent.id
  return current.kind === 'model' && current.provider === option.provider && current.model === option.model
}

export function choiceOf(option: ResponderOption): ResponderChoice {
  if (option.kind === 'auto') return { kind: 'auto' }
  return option.kind === 'agent'
    ? { kind: 'agent', agentId: option.agent.id }
    : { kind: 'model', selection: { provider: option.provider, model: option.model } }
}

/** Conversations en choix automatique (préférence d'affichage, gardée dans ce navigateur). */
export function readAutoConversations(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(AUTO_KEY) ?? '[]') as unknown
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

export function saveAutoConversations(ids: Set<string>) {
  try {
    // Les plus récentes seulement : la liste ne grossit pas sans fin.
    localStorage.setItem(AUTO_KEY, JSON.stringify([...ids].slice(-AUTO_MAX)))
  } catch {
    // Non mémorisé : sans gravité.
  }
}

/** Mention « @… » juste avant le curseur (début de texte ou après une espace). */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const match = /(^|\s)@([^\s@]{0,40})$/.exec(text.slice(0, caret))
  if (!match) return null
  const query = match[2] ?? ''
  return { start: caret - query.length - 1, query }
}
