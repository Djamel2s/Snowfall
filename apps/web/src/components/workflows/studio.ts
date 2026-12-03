import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { api, toolIds, workflowTools, type Agent, type McpServer, type ProviderCatalog, type Workflow, type WorkflowLook, type WorkflowRun, type WorkflowStep, type WorkflowTool } from '../../lib/api'
import { usableProviders } from '../../lib/responder'
import { blocker } from '../../lib/workflow-edit'
import { lookOf } from '../../lib/workflow-look'

// Le studio d'un workflow : le brouillon en cours d'édition, partagé entre le
// formulaire (barre latérale, comme « Nouvel agent ») et le schéma (zone
// principale). Cliquer un bloc du schéma ouvre son étape dans le formulaire.

export type WorkflowDraft = {
  /** Version enregistrée (null : nouveau, jamais enregistré). */
  saved: Workflow | null
  name: string
  look: WorkflowLook
  steps: WorkflowStep[]
  selected: number | null
  /** Exécution dont l'état est dessiné sur le schéma. */
  shownRun: string | null
}

export type WorkflowStudio = {
  draft: WorkflowDraft | undefined
  /** Zone principale : le schéma du brouillon, la carte de tous les workflows, ou rien. */
  view: 'draft' | 'map' | null
  agents: Agent[]
  workflows: Workflow[]
  tools: WorkflowTool[]
  servers: McpServer[]
  /** Modèles d'IA proposés (configurés et autorisés), comme dans le chat. */
  providers: ProviderCatalog[]
  runs: WorkflowRun[]
  busy: boolean
  /** Ce qui empêche d'enregistrer (null : prêt), et s'il y a des changements. */
  problem: ReturnType<typeof blocker>
  dirty: boolean
  open: (workflow: Workflow | null) => void
  openMap: () => void
  close: () => void
  update: (change: (draft: WorkflowDraft) => WorkflowDraft) => void
  save: () => Promise<void>
  launch: () => Promise<void>
  remove: () => Promise<void>
  stopRun: (id: string) => Promise<void>
  automate: () => void
  openConversation: (id: string) => void
  /** Sur téléphone : montrer le menu latéral (où l'on règle une étape). */
  showSidebar: () => void
}

const Context = createContext<WorkflowStudio | null>(null)
export const WorkflowStudioProvider = Context.Provider

export function useWorkflowStudio() {
  const studio = useContext(Context)
  if (!studio) throw new Error('WorkflowStudioProvider manquant')
  return studio
}

const draftOf = (workflow: Workflow | null): WorkflowDraft => ({
  saved: workflow,
  name: workflow?.name ?? '',
  look: lookOf(workflow?.definition.look, workflow?.id ?? 'nouveau'),
  steps: workflow?.definition.steps ?? [],
  selected: workflow?.definition.steps.length ? 0 : null,
  shownRun: null,
})

/** État et actions du studio, tenus par l'application. */
export function useWorkflowStudioState(options: {
  agents: Agent[]
  workflows: Workflow[]
  setWorkflows: (next: Workflow[] | ((current: Workflow[]) => Workflow[])) => void
  onAutomate: (workflow: Workflow) => void
  onOpenConversation: (id: string) => void
  onError: (message: string) => void
  /** Menu latéral sur téléphone : le montrer (régler une étape) ou le cacher (voir la carte). */
  onSidebar: (open: boolean) => void
}): WorkflowStudio {
  const { agents, workflows, setWorkflows, onAutomate, onOpenConversation, onError, onSidebar } = options
  const [draft, setDraft] = useState<WorkflowDraft | undefined>(undefined)
  const [view, setView] = useState<'draft' | 'map' | null>(null)
  const [tools, setTools] = useState<WorkflowTool[]>([])
  const [servers, setServers] = useState<McpServer[]>([])
  const [providers, setProviders] = useState<ProviderCatalog[] | null>(null)
  const [runs, setRuns] = useState<WorkflowRun[]>([])
  const [busy, setBusy] = useState(false)
  const active = view !== null || draft !== undefined

  // Outils seuls permis (organisation ET plateforme) et connecteurs approuvés : lus à l'ouverture.
  useEffect(() => {
    if (!active) return
    let cancelled = false
    api
      .getOrganization()
      .then((organization) => {
        if (cancelled) return
        const available = organization.settings.tools.filter((id) => (organization.platformTools ?? toolIds).includes(id))
        setTools(workflowTools.filter((tool) => available.includes(tool)))
        if (available.includes('mcp')) {
          api
            .listMcpServers()
            .then((items) => !cancelled && setServers(items.filter((server) => server.status === 'approved')))
            .catch(() => undefined)
        }
      })
      .catch(() => undefined)
    // Modèles d'IA : une étape peut en choisir un, sans agent.
    api
      .listModels()
      .then((items) => !cancelled && setProviders(usableProviders(items)))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [active])

  // Exécutions du workflow ouvert : relues tant qu'une étape est en cours ou attend un accord.
  const savedId = draft?.saved?.id
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      if (!savedId) return setRuns([])
      api
        .workflowRuns(savedId)
        .then((items) => {
          if (cancelled) return
          setRuns(items)
          if (items.some((run) => run.status === 'running' || run.status === 'waiting')) timer = setTimeout(load, 2500)
        })
        .catch(() => undefined)
    }
    load()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [savedId, busy])

  const known = useMemo(
    () => ({
      agents: new Set(agents.map((agent) => agent.id)),
      servers: new Set(servers.map((server) => server.id)),
      features: new Map(servers.map((server) => [server.id, new Set(server.tools.map((tool) => tool.name))])),
      // Pas encore lus : pas de blocage (le serveur vérifie de toute façon).
      ...(providers ? { models: new Set(providers.flatMap((provider) => provider.models.map((model) => `${provider.id}:${model.id}`))) } : {}),
    }),
    [agents, servers, providers],
  )
  const problem = draft ? blocker(draft.name, draft.steps, known) : null
  const dirty = Boolean(
    draft &&
      (!draft.saved ||
        draft.saved.name !== draft.name.trim() ||
        JSON.stringify(draft.saved.definition.steps) !== JSON.stringify(draft.steps) ||
        JSON.stringify(lookOf(draft.saved.definition.look, draft.saved.id)) !== JSON.stringify(draft.look)),
  )

  async function act(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return {
    draft,
    view,
    agents,
    workflows,
    tools,
    servers,
    providers: providers ?? [],
    runs,
    busy,
    problem,
    dirty,
    open: (workflow) => {
      setDraft(draftOf(workflow))
      setView('draft')
    },
    openMap: () => {
      setDraft(undefined)
      setView('map')
      onSidebar(false)
    },
    showSidebar: () => onSidebar(true),
    close: () => {
      setDraft(undefined)
      setView(null)
    },
    update: (change) => setDraft((current) => (current ? change(current) : current)),
    save: () =>
      act(async () => {
        if (!draft) return
        const definition = { steps: draft.steps.map((step) => ({ ...step, instruction: step.instruction.trim() })), look: draft.look }
        const saved = await api.saveWorkflow({ name: draft.name.trim(), definition }, draft.saved?.id)
        setWorkflows((list) => [saved, ...list.filter((item) => item.id !== saved.id)])
        setDraft((current) => (current ? { ...current, saved, name: saved.name, steps: saved.definition.steps, look: lookOf(saved.definition.look, saved.id) } : current))
      }),
    launch: () =>
      act(async () => {
        if (!draft?.saved) return
        const started = await api.runWorkflow(draft.saved.id)
        setRuns((current) => [started, ...current])
        setDraft((current) => (current ? { ...current, shownRun: started.id } : current))
      }),
    remove: () =>
      act(async () => {
        if (!draft?.saved) return
        const id = draft.saved.id
        await api.deleteWorkflow(id)
        setWorkflows((list) => list.filter((item) => item.id !== id))
        setDraft(undefined)
        setView(null)
      }),
    stopRun: (id) =>
      act(async () => {
        const stopped = await api.stopWorkflowRun(id)
        setRuns((current) => current.map((run) => (run.id === stopped.id ? stopped : run)))
      }),
    // Le formulaire de tâche prend la place du studio, ce workflow choisi.
    automate: () => {
      if (!draft?.saved) return
      onAutomate(draft.saved)
      setDraft(undefined)
      setView(null)
    },
    openConversation: (id) => {
      setDraft(undefined)
      setView(null)
      onOpenConversation(id)
    },
  }
}
