import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import { dayLabel, fullLabel, startsNewDay, timeLabel } from './lib/message-time'
import { compactTokens, responseCost, smallEuros } from './lib/money'
import { USAGE_EVENT } from './hooks/useUsage'
import { ContextRing } from './components/ContextRing'
import { getSession, logout as endSession } from './auth/session'
import {
  api,
  type Agent,
  type AttachmentMeta,
  type ConversationSettings,
  isPaused,
  type KnowledgeOwnerKind,
  type Message,
  type MessageSource,
  type GeneratedFile,
  type McpServer,
  type Prompt,
  type MessageFeedback as Feedback,
  type ModelSelection,
  type Preferences,
  type ProviderCatalog,
  type Project,
  type SearchHit,
  type Workflow,
} from './lib/api'
import { setLocale, useI18n, type MessageKey } from './lib/i18n'
import { toAttachmentImage } from './lib/image'
import './App.css'
import './agents.css'
import './workspace.css'
// Thème clair : généré (scripts/generate-light-theme.mjs) puis retouché ; actif sous data-theme="light".
import './theme-light.css'
import './theme-light-fixes.css'
// Couleur de l'interface choisie par l'organisation : générée (scripts/generate-accent-theme.mjs), active sous data-accent.
import './theme-accent.css'
import { ProjectIcon } from './components/ui/EntityIcon'
import { ArrowUp, BookOpen, MessageSquare, Check, Copy, GitFork, Hourglass, Menu, Paperclip, Pencil, RefreshCw, SlidersHorizontal, Square, SquareDashedMousePointer, StepForward, X } from 'lucide-react'
import Sidebar, { type SidebarPanel } from './components/Sidebar'
import { accentOf } from './lib/alien'
import ConversationPanel from './components/ConversationPanel'
import { CompareMenu, ComparePair } from './components/Compare'
import LanguageSwitcher from './components/LanguageSwitcher'
import { AgentAvatar, MessageAgentAvatar, ProviderLogo } from './components/AgentAvatar'
import AttachmentChip from './components/AttachmentChip'
import Markdown from './components/Markdown'
import Activity from './components/Activity'
import { SourcesBar } from './components/Citations'
import { Citations, citationScope, type CitationIssue } from './lib/citations'
import { DocumentViewer } from './lib/document-view'
import { sourceLabel } from './lib/activity'
import DocumentPanel from './components/DocumentPanel'
import FilePreviewPanel from './components/FilePreviewPanel'
import Reasoning from './components/Reasoning'
import MessageFiles from './components/MessageFiles'
import BranchSwitcher from './components/BranchSwitcher'
import ConversationMenu from './components/ConversationMenu'
import SharedView from './components/SharedView'
import PromptPicker from './components/PromptPicker'
import PromptVariables from './components/PromptVariables'
import { askedVariables, automaticValues, fillPrompt, slashQuery } from './lib/prompts'
import MessageFeedback from './components/MessageFeedback'
import { DictationButton, ReadAloudButton } from './components/Voice'
import AgentGraph from './components/AgentGraph'
import WorkflowCanvas from './components/workflows/WorkflowCanvas'
import WorkflowMap from './components/workflows/WorkflowMap'
import { WorkflowStudioProvider, useWorkflowStudioState } from './components/workflows/studio'
import type { TaskDraft } from './components/TasksPanel'
import MyUsage from './components/MyUsage'
import ArtifactPanel from './components/ArtifactPanel'
import type { PrototypeTarget } from './components/ArtifactPanel'
import { EDIT_LANG, resolveEdits, splitTarget } from './lib/prototype-edit'
import { replaceElement } from './lib/prototype-dom'
import { ArtifactContext, PrototypeEdits, artifactTitle, artifactsIn, wantsCode } from './lib/artifacts'
import { LinkTrust, trustedHosts } from './lib/link-trust'
import { useArtifactPanel } from './hooks/useArtifactPanel'
import { useRun } from './hooks/useRun'
import { usePinToBottom } from './hooks/usePinToBottom'
import { useGeneratedFiles } from './hooks/useGeneratedFiles'
import { usePinnedConversations } from './hooks/usePinnedConversations'
import { migrateLegacyProjects } from './lib/legacy-projects'
import ResponderPicker, { type PickerControl } from './components/ResponderPicker'
import type { NewProject } from './components/modals/NewProjectModal'
import { useBranding } from './lib/branding'
import {
  authorOf,
  mentionAt,
  modelLabel,
  readAutoConversations,
  resolveResponder,
  saveAutoConversations,
  type ResponderChoice,
} from './lib/responder'

type Conversation = {
  id: string
  title: string
  agentId: string | null
  model: ModelSelection | null
  /** Bases de connaissances consultées (agent, projet). */
  knowledge: { agent: boolean; project: boolean }
  projectId: string | null
  /** Hors historique, sans contenu dans les traces, effacée sous 24 h. */
  temporary?: boolean
  /** Donnée sensible détectée : modèle local, définitivement. */
  sensitive?: boolean
  settings?: ConversationSettings
  archived?: boolean
  tags?: string[]
  /** Ouverte, rien d'envoyé : pas dans l'historique (comme côté serveur). */
  draft?: boolean
  messages: Message[]
  updatedAt: number
}

type PendingFile = {
  localId: string
  conversationId: string
  name: string
  size: number
  kind: 'document' | 'image'
  status: 'uploading' | 'ready' | 'error'
  preview?: string
  attachment?: AttachmentMeta
}

const defaultPreferences: Preferences = { locale: null, sendOnEnter: true, reduceMotion: 'system', memory: false, theme: 'system', instructions: '' }
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const ACCEPT = '.pdf,.docx,.txt,.md,.csv,.json,image/png,image/jpeg,image/webp'
const DOCUMENT_MAX = 10 * 1024 * 1024

function Snowfall() {
  return (
    <div className="snow-layer" aria-hidden="true">
      {Array.from({ length: 32 }, (_, i) => (
        <span
          key={i}
          className="snowflake"
          style={{
            left: `${(i * 37 + 7) % 100}%`,
            animationDelay: `${(i * 1.73) % 16}s`,
            animationDuration: `${12 + ((i * 7) % 15)}s`,
            opacity: 0.15 + ((i * 3) % 5) * 0.08,
            width: `${2 + (i % 3)}px`,
            height: `${2 + (i % 3)}px`,
          }}
        />
      ))}
    </div>
  )
}

/** Jeton d'un lien de partage, dans le fragment de l'adresse (jamais envoyé au serveur avec elle). */
/** Retour du fournisseur OAuth sur /mcp/callback (code et state), ou null. */
const readMcpCallback = () => {
  if (window.location.pathname !== '/mcp/callback') return null
  const params = new URLSearchParams(window.location.search)
  return { state: params.get('state'), code: params.get('code') }
}

const readShareToken = () => /^#partage=([A-Za-z0-9_-]{43})$/.exec(window.location.hash)?.[1] ?? null

const toConversation = (item: {
  id: string
  title: string
  agentId: string | null
  model?: ModelSelection | null
  knowledge?: { agent: boolean; project: boolean }
  projectId: string | null
  temporary?: boolean
  sensitive?: boolean
  settings?: ConversationSettings
  archived?: boolean
  tags?: string[]
  updatedAt: string
}): Conversation => ({
  ...(item.temporary ? { temporary: true } : {}),
  ...(item.sensitive ? { sensitive: true } : {}),
  ...(item.settings ? { settings: item.settings } : {}),
  ...(item.archived ? { archived: true } : {}),
  ...(item.tags?.length ? { tags: item.tags } : {}),
  id: item.id,
  title: item.title,
  agentId: item.agentId,
  model: item.model ?? null,
  knowledge: item.knowledge ?? { agent: true, project: true },
  projectId: item.projectId,
  messages: [],
  updatedAt: new Date(item.updatedAt).getTime(),
})

function App() {
  const { t, locale } = useI18n()
  const brand = useBranding()
  // Retour d'une connexion OAuth à un outil externe (lu une fois, au chargement).
  const [mcpCallback] = useState(readMcpCallback)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [loadedId, setLoadedId] = useState<string | null>(null)
  // Conversations créées ici : rien à charger depuis le serveur (sinon le message en cours d'envoi serait écrasé).
  const freshIds = useRef(new Set<string>())
  // Voix locale (dictée, lecture) : seulement si la plateforme l'a installée.
  const [voice, setVoice] = useState({ dictation: false, speech: false })
  useEffect(() => {
    api.audioCapabilities().then(setVoice).catch(() => undefined)
  }, [])
  // Carte des agents (graphe animé), ouverte depuis la section Agents.
  const [graphOpen, setGraphOpen] = useState(false)
  const [graphServers, setGraphServers] = useState<McpServer[]>([])
  // Ma consommation (page ouverte depuis le graphique de « Consommation ») : remplace la conversation, comme la carte.
  const [usageOpen, setUsageOpen] = useState(false)
  // Workflows : la liste (barre latérale) ; « Automatiser » ouvre Tâches, ce workflow choisi.
  const [workflows, setWorkflows] = useState<Workflow[]>([])
  const [taskDraftRequest, setTaskDraftRequest] = useState<TaskDraft | null>(null)
  // Fermer le studio des workflows depuis les fonctions écrites plus haut que lui :
  // une référence stable, tenue à jour après chaque rendu.
  const closeStudioRef = useRef<() => void>(() => undefined)
  const closeWorkflowStudio = () => closeStudioRef.current()
  function openUsage() {
    setUsageOpen(true)
    setGraphOpen(false)
    closeWorkflowStudio()
    setSidebarOpen(false)
  }
  function openGraph() {
    setGraphOpen(true)
    setUsageOpen(false)
    closeWorkflowStudio()
    setSidebarOpen(false)
    api.listMcpServers().then(setGraphServers).catch(() => setGraphServers([]))
  }
  // Mode temporaire : s'applique aux nouvelles conversations jusqu'à ce qu'on le coupe.
  const [temporaryMode, setTemporaryMode] = useState(false)
  // Retour d'une connexion OAuth (page /mcp/callback) : message affiché dans Mon compte.
  const [connectionNotice, setConnectionNotice] = useState<string | undefined>(() =>
    mcpCallback && (!mcpCallback.state || !mcpCallback.code) ? t('connections.failed') : undefined,
  )
  const [creating, setCreating] = useState(false)
  const [input, setInput] = useState('')
  // Élément de maquette choisi dans l'aperçu (« Modifier dans le chat ») : joint au prochain message.
  const [target, setTarget] = useState<PrototypeTarget | null>(null)
  const { artifact, openArtifact: showArtifact, closeArtifact } = useArtifactPanel()
  // Document cité ouvert à côté de la conversation : un seul panneau à la fois.
  const [openedDocument, setOpenedDocument] = useState<{ source: MessageSource; opening: number } | null>(null)
  // Aperçu d'un document produit (pages en images) : lui aussi seul panneau ouvert.
  const [previewedFile, setPreviewedFile] = useState<{ conversationId: string; file: GeneratedFile } | null>(null)
  const openArtifact = useCallback((next: Parameters<typeof showArtifact>[0]) => {
    setOpenedDocument(null)
    setPreviewedFile(null)
    showArtifact(next)
  }, [showArtifact])
  const openDocument = useCallback((source: MessageSource) => {
    closeArtifact()
    setPreviewedFile(null)
    setOpenedDocument((current) => ({ source, opening: (current?.opening ?? 0) + 1 }))
  }, [closeArtifact])
  const closeDocument = useCallback(() => setOpenedDocument(null), [])
  const previewFile = useCallback((conversationId: string, file: GeneratedFile) => {
    closeArtifact()
    setOpenedDocument(null)
    setPreviewedFile({ conversationId, file })
  }, [closeArtifact])
  const closePreview = useCallback(() => setPreviewedFile(null), [])
  // Lien de partage ouvert (#partage=…) : vue en lecture seule à la place de la conversation.
  const [sharedToken, setSharedToken] = useState(readShareToken)
  useEffect(() => {
    const onHash = () => setSharedToken(readShareToken())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const closeShared = () => {
    history.replaceState(null, '', window.location.pathname)
    setSharedToken(null)
  }
  // Copie des conversations lisible à la fin d'une réponse (ouverture de son artifact).
  const conversationsRef = useRef({ conversations, activeId })
  useEffect(() => {
    conversationsRef.current = { conversations, activeId }
  }, [conversations, activeId])
  const { generatedFiles, refreshFiles } = useGeneratedFiles()
  // Réponse en cours (flux, étapes, réflexion, validations, reprise) : voir hooks/useRun.ts.
  const run = useRun({
    updateMessages: (conversationId, update) => updateConversation(conversationId, (conversation) => ({ ...conversation, messages: update(conversation.messages) })),
    onFinished: finishAnswer,
    onFailed: (cause) => fail(cause, 'error.send'),
    onStart: () => setError(''),
  })
  const { sending, streamingText, agentSteps, paused, regenerating, reasoning, reasoningByMessage } = run
  // Réponse terminée : la jauge de consommation (barre latérale) se relit.
  const wasSending = useRef(false)
  useEffect(() => {
    if (wasSending.current && !sending) window.dispatchEvent(new Event(USAGE_EVENT))
    wasSending.current = sending
  }, [sending])
  // Réponse en cours de continuation : son début, affiché avant la suite.
  const [continuing, setContinuing] = useState<string | null>(null)
  // Comparaison : la réponse d'avant (à gauche) et celle du modèle comparé (à droite).
  const [comparison, setComparison] = useState<{ conversationId: string; left: Message; leftLabel: string; rightLabel: string; rightId: string | null } | null>(null)
  // L'avatar réfléchit en attendant le premier mot, puis « parle » pendant la réponse.
  const agentMood = sending ? (streamingText ? 'talking' : 'thinking') : 'idle'
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(Boolean(mcpCallback))
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState<SearchHit[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null)
  const [agents, setAgents] = useState<Agent[]>([])
  // undefined = studio fermé, null = création, Agent = édition.
  const [studioAgent, setStudioAgent] = useState<Agent | null | undefined>(undefined)
  const [studioNotice, setStudioNotice] = useState<string | undefined>(undefined)
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences)
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [catalog, setCatalog] = useState<{ providers: ProviderCatalog[]; defaultModel: ModelSelection | null }>({
    providers: [],
    defaultModel: null,
  })
  const [pickerOpen, setPickerOpen] = useState(false)
  // Choix automatique (« ? ») : conversations concernées (ref : lue juste après une création), et tirage en cours.
  const [autoIds, setAutoIds] = useState<Set<string>>(() => readAutoConversations())
  const autoRef = useRef(autoIds)
  const [spin, setSpin] = useState<{ conversationId: string; target: string | null; onLocked: () => void } | null>(null)
  // Mention « @… » en cours dans le message : position du « @ » et texte tapé.
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null)
  // Bibliothèque de prompts : « / » en début de saisie, puis variables à renseigner.
  const [prompts, setPrompts] = useState<Prompt[]>([])
  const [promptQuery, setPromptQuery] = useState<string | null>(null)
  const [pendingPrompt, setPendingPrompt] = useState<Prompt | null>(null)
  const promptPickerRef = useRef<PickerControl>(null)
  const pickerRef = useRef<PickerControl>(null)
  // Sources prêtes par base (« agents:<id> », « projects:<id> ») : affiche les bascules.
  const [knowledgeCounts, setKnowledgeCounts] = useState<Record<string, number>>({})

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const messagesLoading = activeId !== null && loadedId !== activeId
  const activeConversation = conversations.find((conversation) => conversation.id === activeId)
  // Liens des réponses : cliquables seulement vers les domaines déjà apparus dans la conversation.
  const linkHosts = useMemo(() => trustedHosts(activeConversation?.messages ?? []), [activeConversation?.messages])
  // Agents au travail pendant la réponse : l'agent de la conversation et ses sous-agents actifs.
  const workingAgentIds = useMemo(() => {
    const ids = new Set<string>()
    if (!run.sending) return ids
    if (activeConversation?.agentId) ids.add(activeConversation.agentId)
    for (const step of run.agentSteps) {
      const member = step.agent && step.status === 'running' ? agents.find((agent) => agent.name === step.agent) : undefined
      if (member) ids.add(member.id)
    }
    return ids
  }, [run.sending, run.agentSteps, activeConversation?.agentId, agents])
  const reduceMotion = preferences.reduceMotion === 'on' || (preferences.reduceMotion === 'system' && typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const listedConversations = useMemo(() => conversations.filter((conversation) => !conversation.temporary && !conversation.draft), [conversations])
  const temporaryShown = Boolean(activeConversation?.temporary || (!activeConversation && temporaryMode))
  const responder = resolveResponder(activeConversation, agents, catalog.providers, catalog.defaultModel)
  const activeAgent = responder.kind === 'agent' ? responder.agent : null
  const agentKnowledge = activeAgent ? (knowledgeCounts[`agents:${activeAgent.id}`] ?? 0) : 0
  const projectKnowledge = activeConversation?.projectId ? (knowledgeCounts[`projects:${activeConversation.projectId}`] ?? 0) : 0

  const conversationIsEmpty = !activeConversation || activeConversation.messages.length === 0
  // Ouverture d'une conversation (ou retour sur la discussion) : tout en bas, tout de suite.
  const [scrollArea, setScrollArea] = useState<HTMLDivElement | null>(null)
  usePinToBottom(scrollArea, historyLoading || messagesLoading || conversationIsEmpty ? null : (activeId ?? null))
  // Pièces jointes en attente de la conversation affichée uniquement.
  const activeFiles = pendingFiles.filter((file) => file.conversationId === activeId)
  const shownResults = search.trim().length >= 2 ? searchResults : []

  const session = getSession()
  const { profile } = session
  const username = profile.name ?? profile.username ?? 'Utilisateur'
  const canWrite = session.user.role !== 'reader'

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [sidebarPanel, setSidebarPanel] = useState<SidebarPanel>(mcpCallback ? 'connectors' : 'chats')
  const { pinnedIds, togglePinned } = usePinnedConversations()

  // Animations réduites à la demande, en plus de la préférence système.
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', preferences.reduceMotion === 'on')
  }, [preferences.reduceMotion])

  // Thème : choisi, ou celui du système (suivi en direct s'il change).
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: light)')
    const apply = () => {
      const light = preferences.theme === 'light' || (preferences.theme === 'system' && Boolean(media?.matches))
      document.documentElement.dataset.theme = light ? 'light' : 'dark'
      document.documentElement.style.colorScheme = light ? 'light' : 'dark'
    }
    apply()
    media?.addEventListener('change', apply)
    return () => media?.removeEventListener('change', apply)
  }, [preferences.theme])

  function fail(cause: unknown, fallback: Parameters<typeof t>[0]) {
    setError(cause instanceof Error ? cause.message : t(fallback))
  }

  useEffect(() => {
    // Pendant le streaming, défilement instantané : un défilement animé à
    // chaque fragment saccaderait.
    // Vrai bas de la zone (marge du bas comprise, qui passe au-dessus du bonhomme du composer).
    scrollArea?.scrollTo({ top: scrollArea.scrollHeight, behavior: streamingText ? 'auto' : 'smooth' })
  }, [activeConversation?.messages, sending, streamingText, scrollArea])

  // Retour du fournisseur OAuth : code et state repartent au serveur en POST
  // (même site), puis l'adresse est nettoyée (le code ne reste ni dans
  // l'historique ni dans les journaux).
  // Un seul envoi : le state est à usage unique (le mode strict de React rejoue les effets).
  const callbackSent = useRef(false)
  const [returnedServerId, setReturnedServerId] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (!mcpCallback || callbackSent.current) return
    callbackSent.current = true
    history.replaceState(null, '', '/')
    if (!mcpCallback.state || !mcpCallback.code) return
    api
      .finishMcpConnection(mcpCallback.state, mcpCallback.code)
      .then((result) => {
        setConnectionNotice(t('connections.done', { name: result.name }))
        // Au retour : la fiche du connecteur s'ouvre (choix des outils, ou prêt).
        setReturnedServerId(result.serverId)
      })
      .catch(() => setConnectionNotice(t('connections.failed')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Chargement initial : conversations, agents, projets, préférences.
  useEffect(() => {
    let cancelled = false

    async function load() {
      setHistoryLoading(true)
      setError('')
      try {
        await migrateLegacyProjects()
        const [history, projectList] = await Promise.all([api.listConversations(), api.listProjects()])
        if (cancelled) return
        const items = history.map(toConversation)

        setConversations(items)
        setProjects(projectList)
        setActiveId((current) =>
          current && items.some((item) => item.id === current) ? current : items[0]?.id ?? null,
        )
      } catch (cause) {
        if (!cancelled) fail(cause, 'error.loadConversations')
      } finally {
        if (!cancelled) setHistoryLoading(false)
      }
    }

    void load()
    api.listAgents().then((items) => !cancelled && setAgents(items)).catch(() => undefined)
    api.listWorkflows().then((items) => !cancelled && setWorkflows(items)).catch(() => undefined)
    api.listPrompts().then((items) => !cancelled && setPrompts(items)).catch(() => undefined)
    api.modelCatalog().then((items) => !cancelled && setCatalog(items)).catch(() => undefined)
    api
      .getPreferences()
      .then((saved) => {
        if (cancelled) return
        setPreferences(saved)
        if (saved.locale) setLocale(saved.locale)
      })
      .catch(() => undefined)

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!activeId) return

    const id = activeId
    if (freshIds.current.delete(id)) return
    let cancelled = false

    async function loadMessages() {
      try {
        const messages = await api.getMessages(id)
        if (cancelled) return
        updateConversation(id, (conversation) => ({ ...conversation, messages }))
        void refreshFiles(id)
        // Réponse encore en cours ou en attente de validation : on la retrouve.
        void run.resume(id)
      } catch (cause) {
        if (!cancelled) fail(cause, 'error.loadMessages')
      } finally {
        if (!cancelled) setLoadedId(id)
      }
    }

    void loadMessages()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId])

  // Bases de connaissances de la conversation affichée (agent et projet).
  const activeAgentId = activeAgent?.id ?? null
  const activeProject = activeConversation?.projectId ?? null
  const currentProject = activeProject ? (projects.find((project) => project.id === activeProject) ?? null) : null
  useEffect(() => {
    let cancelled = false
    const owners: [KnowledgeOwnerKind, string][] = []
    if (activeAgentId) owners.push(['agents', activeAgentId])
    if (activeProject) owners.push(['projects', activeProject])
    for (const [kind, id] of owners) {
      api
        .getAttachedBases(kind, id)
        .then((view) => {
          if (cancelled) return
          setKnowledgeCounts((current) => ({ ...current, [`${kind}:${id}`]: view.readySources }))
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
    // Rechargé aussi à la fermeture du studio et en changeant d'espace (bases modifiées).
  }, [activeAgentId, activeProject, studioAgent, sidebarPanel])

  async function toggleKnowledge(key: 'agent' | 'project') {
    const conversation = activeConversation
    if (!conversation) return
    const next = { ...conversation.knowledge, [key]: !conversation.knowledge[key] }
    updateConversation(conversation.id, (current) => ({ ...current, knowledge: next }))
    try {
      await api.updateConversation(conversation.id, { knowledge: { [key]: next[key] } })
    } catch (cause) {
      updateConversation(conversation.id, (current) => ({ ...current, knowledge: conversation.knowledge }))
      fail(cause, 'error.send')
    }
  }

  // Recherche dans le contenu des messages (côté serveur, chiffré au repos).
  useEffect(() => {
    const query = search.trim()
    if (query.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      api
        .searchConversations(query, controller.signal)
        .then(setSearchResults)
        .catch(() => undefined)
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [search])

  /** Liste relue depuis le serveur (après un import) : les conversations ouvertes gardent leurs messages. */
  async function reloadConversations() {
    try {
      const history = await api.listConversations()
      setConversations((current) => [
        // Les temporaires ne sont jamais dans l'historique : celle qui est ouverte reste.
        ...current.filter((known) => known.temporary),
        ...history.map((item) => current.find((known) => known.id === item.id) ?? toConversation(item)),
      ])
    } catch (cause) {
      fail(cause, 'error.loadConversations')
    }
  }

  function updateConversation(id: string, updater: (conversation: Conversation) => Conversation) {
    setConversations((current) =>
      current.map((conversation) => (conversation.id === id ? updater(conversation) : conversation)),
    )
  }

  function savePreferences(next: Preferences) {
    setPreferences(next)
    api.savePreferences(next).catch((cause) => fail(cause, 'error.send'))
  }

  /** Enregistrement attendu : un refus du serveur (ex. donnée sensible) remonte à l'appelant. */
  async function savePreferencesNow(next: Preferences) {
    await api.savePreferences(next)
    setPreferences(next)
  }

  /** keepInput : création au premier envoi, le message tapé est gardé. */
  async function newChat(agent?: Agent, options: { keepInput?: boolean; temporary?: boolean } = {}): Promise<Conversation | null> {
    const temporary = options.temporary ?? temporaryMode
    if (creating) return null
    // Une nouvelle conversation remplace « Ma consommation ».
    setUsageOpen(false)
    closeWorkflowStudio()
    // Déjà sur une conversation vide, au même endroit : on la reprend au lieu d'en ouvrir une autre.
    const current = conversationsRef.current.conversations.find((item) => item.id === conversationsRef.current.activeId)
    if (!agent && current?.draft && current.messages.length === 0 && Boolean(current.temporary) === temporary && current.projectId === (temporary ? null : activeProjectId)) {
      if (!options.keepInput) setInput('')
      setSidebarOpen(false)
      requestAnimationFrame(() => inputRef.current?.focus())
      return current
    }

    run.detach()
    setError('')
    if (!options.keepInput) setInput('')
    setSidebarOpen(false)
    setCreating(true)

    // Une conversation temporaire n'est rangée dans aucun projet.
    const base = temporary ? { temporary: true } : activeProjectId ? { projectId: activeProjectId } : {}

    try {
      const created = await api.createConversation({ ...base, ...(agent ? { agentId: agent.id } : {}) })
      const conversation = { ...toConversation(created), draft: true }
      // Par défaut, le « ? » : le bon agent ou modèle est choisi à chaque message.
      // Lancée depuis un agent précis, c'est lui qui répond.
      if (!agent) markAuto(conversation.id, true)
      freshIds.current.add(conversation.id)
      setConversations((current) => [conversation, ...current.filter((item) => item.id !== conversation.id)])
      setLoadedId(conversation.id)
      setActiveId(conversation.id)
      requestAnimationFrame(() => inputRef.current?.focus())
      return conversation
    } catch (cause) {
      fail(cause, 'error.createConversation')
      return null
    } finally {
      setCreating(false)
    }
  }

  function markAuto(id: string, on: boolean) {
    if (autoRef.current.has(id) === on) return
    const next = new Set(autoRef.current)
    if (on) next.add(id)
    else next.delete(id)
    autoRef.current = next
    setAutoIds(next)
    saveAutoConversations(next)
  }

  /** Clé du répondeur (même forme que les options du sélecteur). */
  const responderKeyOf = (choice: { agentId: string | null; model: ModelSelection | null }) =>
    choice.agentId ? `agent:${choice.agentId}` : choice.model ? `model:${choice.model.provider}:${choice.model.model}` : ''

  /**
   * Choix automatique : le serveur propose qui répond, les agents et modèles
   * défilent pendant ce temps, se posent sur le choix, puis on l'enregistre
   * (mêmes contrôles qu'un choix manuel). Échec : on garde l'actuel.
   */
  async function autoPick(conversation: Conversation, content: string) {
    let release = () => {}
    const locked = new Promise<void>((resolve) => (release = resolve))
    setSpin({ conversationId: conversation.id, target: null, onLocked: () => release() })
    // Un tirage trop bref ne se voit pas : au moins ce temps de défilement.
    const minimum = new Promise((resolve) => setTimeout(resolve, 900))
    let next: { agentId: string | null; model: ModelSelection | null } | null = null
    try {
      const { choice } = await api.pickResponder(conversation.id, content)
      if (choice) next = choice.kind === 'agent' ? { agentId: choice.agentId, model: null } : { agentId: null, model: choice.selection }
    } catch {
      // Pas de proposition : la réponse viendra du répondeur actuel.
    }
    await minimum
    const previous = { agentId: conversation.agentId, model: conversation.model }
    setSpin((current) => current && { ...current, target: responderKeyOf(next ?? previous) })
    await locked
    if (next && responderKeyOf(next) !== responderKeyOf(previous)) {
      updateConversation(conversation.id, (current) => ({ ...current, ...next }))
      try {
        await api.updateConversation(conversation.id, next)
      } catch {
        updateConversation(conversation.id, (current) => ({ ...current, ...previous }))
      }
    }
    setSpin(null)
  }

  /** Change d'agent ou de modèle, avant comme après le premier message (la réponse suivante l'utilise). */
  async function selectResponder(choice: ResponderChoice) {
    const conversation = activeConversation
    if (!conversation || !canWrite) return
    if (choice.kind === 'auto') {
      markAuto(conversation.id, true)
      requestAnimationFrame(() => inputRef.current?.focus())
      return
    }
    markAuto(conversation.id, false)

    const next =
      choice.kind === 'agent'
        ? { agentId: choice.agentId, model: null }
        : { agentId: null, model: choice.selection }
    const previous = { agentId: conversation.agentId, model: conversation.model }
    updateConversation(conversation.id, (current) => ({ ...current, ...next }))
    requestAnimationFrame(() => inputRef.current?.focus())

    try {
      await api.updateConversation(conversation.id, next)
    } catch (cause) {
      updateConversation(conversation.id, (current) => ({ ...current, ...previous }))
      fail(cause, 'error.send')
    }
  }

  function closePicker() {
    setPickerOpen(false)
    setMention(null)
  }

  function pickResponder(choice: ResponderChoice) {
    // Mention « @… » : le texte tapé pour chercher disparaît du message.
    if (mention) {
      setInput((current) => current.slice(0, mention.start) + current.slice(mention.start + 1 + mention.query.length))
    }
    closePicker()
    void selectResponder(choice)
  }

  function onComposerChange(value: string, caret: number) {
    setInput(value)
    setPromptQuery(canWrite ? slashQuery(value) : null)
    const found = conversationIsEmpty && canWrite ? mentionAt(value, caret) : null
    if (found) {
      setMention(found)
      setPickerOpen(true)
    } else if (mention) {
      closePicker()
    }
  }

  /** Nouveau projet : créé, puis sa photo et ses bases de connaissances. Une erreur reste dans la fenêtre. */
  async function createProject(input: NewProject) {
    let project = await api.createProject(input.name)
    setProjects((current) => [project, ...current])
    setActiveProjectId(project.id)
    // Créé : la suite ne bloque plus la fenêtre (un nouvel essai ferait un doublon).
    try {
      if (input.icon) project = await api.setProjectIcon(project.id, input.icon)
      if (input.baseIds.length) await api.setAttachedBases('projects', project.id, input.baseIds)
    } catch (cause) {
      fail(cause, 'error.send')
    }
    const done = project
    setProjects((current) => current.map((item) => (item.id === done.id ? done : item)))
  }

  async function renameProject(id: string, name: string) {
    try {
      const project = await api.renameProject(id, name)
      setProjects((current) => current.map((item) => (item.id === id ? project : item)))
    } catch (cause) {
      fail(cause, 'error.send')
    }
  }

  async function setProjectIcon(id: string, icon: string | null) {
    try {
      const project = await api.setProjectIcon(id, icon)
      setProjects((current) => current.map((item) => (item.id === id ? project : item)))
    } catch (cause) {
      fail(cause, 'error.send')
    }
  }

  async function deleteProject(id: string) {
    try {
      await api.deleteProject(id)
      setProjects((current) => current.filter((item) => item.id !== id))
      setConversations((current) => current.map((item) => (item.projectId === id ? { ...item, projectId: null } : item)))
      if (activeProjectId === id) setActiveProjectId(null)
    } catch (cause) {
      fail(cause, 'error.send')
    }
  }

  async function renameConversation(id: string, title: string) {
    try {
      const saved = await api.updateConversation(id, { title })
      updateConversation(id, (conversation) => ({ ...conversation, title: saved.title }))
    } catch (cause) {
      fail(cause, 'error.send')
    }
  }

  async function archiveConversation(id: string, archived: boolean) {
    try {
      await api.updateConversation(id, { archived })
      updateConversation(id, (conversation) => ({ ...conversation, archived }))
    } catch (cause) {
      fail(cause, 'error.send')
    }
  }

  async function moveConversation(id: string, projectId: string | null) {
    try {
      await api.updateConversation(id, { projectId })
      updateConversation(id, (conversation) => ({ ...conversation, projectId }))
    } catch (cause) {
      fail(cause, 'error.send')
    }
  }

  /**
   * Copie d'un agent (le mien ou celui d'un collègue) : profil, modèle, outils.
   * La base de connaissances n'est pas copiée : ses documents restent ceux de l'original.
   */
  async function duplicateAgent(agent: Agent) {
    try {
      const copy = await api.saveAgent({
        name: `${agent.name.slice(0, 31)} ${t('agents.copySuffix')}`,
        avatar: agent.avatar,
        instructions: agent.instructions,
        provider: agent.provider,
        model: agent.model,
        tools: agent.tools,
        mcpServers: agent.mcpServers ?? [],
        parameters: agent.parameters ?? {},
        delegates: (agent.delegates ?? []).filter((id) => id !== agent.id),
      })
      setAgents((current) => [...current, copy])
      openAgentEditor(copy)
    } catch (cause) {
      fail(cause, 'studio.saveFailed')
    }
  }

  /** Clés des fournisseurs changées : modèles disponibles relus. */
  const refreshCatalog = useCallback(() => {
    api.modelCatalog().then(setCatalog).catch(() => undefined)
  }, [])

  /** Choix du modèle → panneau Modèles (connecter un fournisseur). */
  function openModelsPanel() {
    setSidebarPanel('models')
    setSidebarCollapsed(false)
    setSidebarOpen(true)
  }

  function openAgentEditor(agent: Agent | null) {
    setSidebarPanel('agents')
    setSidebarCollapsed(false)
    setSidebarOpen(true)
    setStudioNotice(undefined)
    setStudioAgent(agent)
  }

  // Isolées : un projet ouvert montre ses conversations ; « Conversations » seulement celles hors projet.
  const visibleConversations = listedConversations.filter((conversation) => (conversation.projectId ?? null) === activeProjectId)

  // ---- Pièces jointes -----------------------------------------------------

  async function addFiles(files: File[]) {
    const conversation = activeConversation
    if (!conversation || !canWrite) return

    for (const file of files) {
      const localId = crypto.randomUUID()
      const isImage = IMAGE_TYPES.includes(file.type)
      if (!isImage && file.size > DOCUMENT_MAX) {
        setError(t('error.fileTooLarge'))
        continue
      }
      const preview = isImage ? URL.createObjectURL(file) : undefined
      setPendingFiles((current) => [
        ...current,
        { localId, conversationId: conversation.id, name: file.name, size: file.size, kind: isImage ? 'image' : 'document', status: 'uploading', ...(preview ? { preview } : {}) },
      ])

      try {
        // Images réencodées dans le navigateur : EXIF et GPS ne partent jamais.
        const body = isImage ? await toAttachmentImage(file) : file
        const attachment = await api.uploadAttachment(conversation.id, body, file.name)
        setPendingFiles((current) =>
          current.map((item) => (item.localId === localId ? { ...item, status: 'ready', attachment, size: attachment.size } : item)),
        )
      } catch (cause) {
        setPendingFiles((current) => current.map((item) => (item.localId === localId ? { ...item, status: 'error' } : item)))
        setError(
          cause instanceof Error && cause.message === 'IMAGE_TOO_LARGE'
            ? t('error.fileTooLarge')
            : cause instanceof Error
              ? cause.message
              : t('error.send'),
        )
      }
    }
  }

  function removePendingFile(file: PendingFile) {
    setPendingFiles((current) => current.filter((item) => item.localId !== file.localId))
    if (file.preview) URL.revokeObjectURL(file.preview)
    if (file.attachment) void api.deleteAttachment(file.attachment.id).catch(() => undefined)
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length) void addFiles([...event.dataTransfer.files])
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...event.clipboardData.files]
    if (files.length) {
      event.preventDefault()
      void addFiles(files)
    }
  }

  // ---- Génération (envoi, modification, régénération, arrêt) ---------------

  /** Réponse terminée : titres et ordre relus, fichiers produits, artifact unique ouvert. */
  async function finishAnswer(conversationId: string, answerId: string | undefined) {
    void refreshFiles(conversationId)
    const history = await api.listConversations()
    setConversations((current) =>
      current
        .map((item) => {
          const saved = history.find((entry) => entry.id === item.id)
          return saved ? { ...item, title: saved.title, updatedAt: new Date(saved.updatedAt).getTime(), ...(saved.sensitive ? { sensitive: true } : {}) } : item
        })
        .sort((a, b) => b.updatedAt - a.updatedAt),
    )
    // Un seul artifact dans la réponse (et toujours sur cette conversation) : ouvert d'office.
    const answer = answerId ? conversationsRef.current.conversations.find((item) => item.id === conversationId)?.messages.find((item) => item.id === answerId) : undefined
    const found = answer ? artifactsIn(answer.content) : []
    // Modification d'un élément : la maquette complète obtenue s'ouvre, comme une nouvelle.
    const thread = conversationsRef.current.conversations.find((item) => item.id === conversationId)?.messages
    if (answer && thread && answer.content.includes('```' + EDIT_LANG)) {
      const edited = [...resolveEdits(thread, replaceElement)].filter(([block]) => answer.content.includes(block)).at(-1)?.[1]
      if (edited) found.push({ kind: 'prototype', source: edited, title: artifactTitle('prototype', edited) })
    }
    if (found.length === 1 && conversationsRef.current.activeId === conversationId) openArtifact(found[0]!)
  }

  async function sendMessage() {
    const message = input.trim()
    // Élément de maquette ciblé : ajouté à la fin du message (affiché comme une pastille).
    const content = target && message ? `${message}${String.fromCharCode(10).repeat(2)}${target.block}` : message
    const sentTarget = message ? target : null
    const ready = activeFiles.filter((file) => file.status === 'ready' && file.attachment)
    const uploading = activeFiles.some((file) => file.status === 'uploading')

    if ((!message && ready.length === 0) || uploading || sending || spin || messagesLoading || !canWrite) return
    // Aucune conversation ouverte (écran d'accueil) : elle est créée au premier envoi.
    const conversation = activeConversation ?? (await newChat(undefined, { keepInput: true }))
    if (!conversation) return

    const conversationId = conversation.id
    const attachments = ready.map((file) => file.attachment!)
    const optimistic: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content,
      createdAt: new Date().toISOString(),
      attachments,
    }

    setInput('')
    if (sentTarget) setTarget(null)
    setPendingFiles((current) => current.filter((file) => file.conversationId !== conversationId))
    updateConversation(conversationId, (current) => {
      // Premier envoi : elle entre dans l'historique.
      const next = { ...current }
      delete next.draft
      return {
        ...next,
        title: current.messages.length === 0 ? (message || attachments[0]?.name || current.title).slice(0, 80) : current.title,
        messages: [...current.messages, optimistic],
        updatedAt: Date.now(),
      }
    })
    // Choix automatique : tirage AVANT l'envoi (la réponse vient de celui choisi).
    if (autoRef.current.has(conversationId) && content) await autoPick(conversation, content)

    await run.stream(
      conversationId,
      async (signal, onToken) => {
        const result = await api.sendMessage(
          conversationId,
          { content, attachmentIds: attachments.map((file) => file.id) },
          { signal, onToken, ...run.handlers },
        )
        if (isPaused(result)) return 'paused'
        updateConversation(conversationId, (current) => ({
          ...current,
          messages: [...current.messages.filter((item) => item.id !== optimistic.id), result.userMessage, result.assistantMessage],
        }))
        return result.assistantMessage.id
      },
      () => {
        updateConversation(conversationId, (current) => ({
          ...current,
          messages: current.messages.filter((item) => item.id !== optimistic.id),
        }))
        setInput(message)
        if (sentTarget) setTarget(sentTarget)
        setPendingFiles((current) => [...current, ...ready])
      },
    )
  }

  async function submitEdit() {
    const conversation = activeConversation
    if (!editing || !conversation || sending) return
    const text = editing.text.trim()
    const index = conversation.messages.findIndex((item) => item.id === editing.id)
    const original = conversation.messages[index]
    if (!original || (!text && !original.attachments?.length)) return

    const previous = conversation.messages
    const attachmentIds = original.attachments?.map((file) => file.id) ?? []
    const optimistic: Message = { ...original, id: crypto.randomUUID(), content: text }
    setEditing(null)
    updateConversation(conversation.id, (current) => ({ ...current, messages: [...previous.slice(0, index), optimistic] }))

    await run.stream(
      conversation.id,
      async (signal, onToken) => {
        const result = await api.sendMessage(
          conversation.id,
          { content: text, attachmentIds, editMessageId: original.id },
          { signal, onToken, ...run.handlers },
        )
        if (isPaused(result)) return 'paused'
        updateConversation(conversation.id, (current) => ({
          ...current,
          messages: [...previous.slice(0, index), result.userMessage, result.assistantMessage],
        }))
        // L'ancienne version reste consultable : relecture pour afficher ‹ 1/2 ›.
        void run.refreshMessages(conversation.id).catch(() => undefined)
        return result.assistantMessage.id
      },
      () => updateConversation(conversation.id, (current) => ({ ...current, messages: previous })),
    )
  }

  /** Nom affiché de l'auteur d'une réponse (agent ou modèle). */
  function authorLabel(message: Message) {
    const who = authorOf(message.author, agents, catalog.providers) ?? responder
    return who.kind === 'agent' ? who.agent.name : who.kind === 'model' ? who.label : 'Snowfall'
  }

  /** Comparer : la même question à un autre modèle ; les deux réponses côte à côte. */
  async function compareWith(selection: ModelSelection) {
    const conversation = activeConversation
    const last = conversation?.messages.at(-1)
    if (!conversation || sending || last?.role !== 'assistant') return
    setComparison({ conversationId: conversation.id, left: last, leftLabel: authorLabel(last), rightLabel: modelLabel(catalog.providers, selection), rightId: null })
    run.setRegenerating(true)
    let kept = false
    await run.stream(
      conversation.id,
      async (signal, onToken) => {
        const result = await api.regenerate(conversation.id, { signal, onToken, ...run.handlers }, selection)
        if (isPaused(result)) return 'paused'
        kept = true
        updateConversation(conversation.id, (current) => ({ ...current, messages: [...current.messages.slice(0, -1), result.assistantMessage] }))
        setComparison((current) => (current ? { ...current, rightId: result.assistantMessage.id } : current))
        void run.refreshMessages(conversation.id).catch(() => undefined)
        return result.assistantMessage.id
      },
      () => undefined,
    )
    if (!kept) setComparison(null)
  }

  /** Garder la réponse de gauche : sa version redevient celle affichée. */
  async function keepLeft() {
    const kept = comparison
    setComparison(null)
    if (kept) await selectBranch(kept.left.id)
  }

  /** Bifurquer : la copie (jusqu'à ce message) s'ouvre ; l'originale reste intacte. */
  async function forkFrom(messageId: string) {
    const conversation = activeConversation
    if (!conversation || sending) return
    try {
      const copy = await api.forkConversation(conversation.id, messageId)
      setConversations((current) => [toConversation(copy), ...current])
      setActiveId(copy.id)
    } catch (cause) {
      fail(cause, 'error.send')
    }
  }

  /** Continuer : le début reste affiché, la suite s'y ajoute en direct. */
  async function continueAnswer() {
    const conversation = activeConversation
    const last = conversation?.messages.at(-1)
    if (!conversation || sending || last?.role !== 'assistant' || !last.incomplete) return
    setContinuing(last.content)
    run.setRegenerating(true)

    await run.stream(
      conversation.id,
      async (signal, onToken) => {
        const result = await api.continueAnswer(conversation.id, { signal, onToken, ...run.handlers })
        if (isPaused(result)) return 'paused'
        updateConversation(conversation.id, (current) => ({
          ...current,
          messages: [...current.messages.slice(0, -1), result.assistantMessage],
        }))
        return result.assistantMessage.id
      },
      () => undefined,
    )
    setContinuing(null)
  }

  async function regenerate() {
    const conversation = activeConversation
    if (!conversation || sending) return
    run.setRegenerating(true)

    await run.stream(
      conversation.id,
      async (signal, onToken) => {
        const result = await api.regenerate(conversation.id, { signal, onToken, ...run.handlers })
        if (isPaused(result)) return 'paused'
        updateConversation(conversation.id, (current) => ({
          ...current,
          messages: [...current.messages.slice(0, -1), result.assistantMessage],
        }))
        void run.refreshMessages(conversation.id).catch(() => undefined)
        return result.assistantMessage.id
      },
      () => undefined,
    )
  }

  /** Retour sur une réponse : affiché tout de suite, annulé si l'enregistrement échoue. */
  async function rateMessage(messageId: string, feedback: Feedback | null, share = false) {
    const conversation = activeConversation
    if (!conversation) return
    const apply = (value: Feedback | null | undefined) =>
      updateConversation(conversation.id, (current) => ({
        ...current,
        messages: current.messages.map((item) => {
          if (item.id !== messageId) return item
          const next = { ...item }
          if (value) next.feedback = value
          else delete next.feedback
          return next
        }),
      }))
    const previous = conversation.messages.find((item) => item.id === messageId)?.feedback
    apply(feedback)
    try {
      await api.setFeedback(conversation.id, messageId, feedback, share)
    } catch (cause) {
      apply(previous)
      fail(cause, 'error.send')
    }
  }

  /** Citation douteuse signalée : un 👎 sur la réponse, avec la citation et la raison. */
  async function reportCitation(messageId: string, source: MessageSource, issue: CitationIssue) {
    const previous = activeConversation?.messages.find((item) => item.id === messageId)?.feedback
    const note = t('cite.reportComment', { n: source.n, source: sourceLabel(source, 40), issue: t(`cite.issue.${issue}`) })
    const comment = [previous?.rating === 'down' ? previous.comment : undefined, note].filter(Boolean).join(' ').slice(0, 1000)
    await rateMessage(messageId, { rating: 'down', comment })
  }

  /** Autre version d'un message : la conversation affiche sa branche. */
  async function selectBranch(messageId: string) {
    const conversation = activeConversation
    if (!conversation || sending) return
    setEditing(null)
    try {
      const messages = await api.selectBranch(conversation.id, messageId)
      updateConversation(conversation.id, (current) => ({ ...current, messages }))
    } catch (cause) {
      fail(cause, 'error.send')
    }
  }

  async function copyMessage(message: Message) {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopiedId(message.id)
      setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 1500)
    } catch {
      setError(t('error.copy'))
    }
  }

  /**
   * Bascule du mode temporaire. Le caractère temporaire est fixé à la création :
   * une conversation encore vide est remplacée par une nouvelle, dans le bon mode.
   */
  async function toggleTemporary() {
    const next = !temporaryMode
    setTemporaryMode(next)
    const previous = activeConversation
    if (!previous || previous.messages.length > 0) return
    const agent = previous.agentId ? agents.find((item) => item.id === previous.agentId) : undefined
    const created = await newChat(agent, { temporary: next, keepInput: true })
    if (!created) return
    setConversations((current) => current.filter((item) => item.id !== previous.id))
    api.deleteConversation(previous.id).catch(() => undefined)
  }

  async function deleteConversation(id: string) {
    if (sending) return
    setError('')
    try {
      await api.deleteConversation(id)
      const remaining = conversations.filter((item) => item.id !== id)
      setConversations(remaining)
      if (activeId === id) setActiveId(remaining[0]?.id ?? null)
    } catch (cause) {
      fail(cause, 'error.deleteConversation')
    }
  }

  /** Variables automatiques des prompts ({{date}}, {{utilisateur}}…), au moment de l'insertion. */
  const promptAutomatic = () => automaticValues({ now: new Date(), locale: document.documentElement.lang || 'fr', user: username })

  /** Prompt choisi : inséré tel quel, ou après avoir renseigné ses variables. */
  function applyPrompt(prompt: Prompt) {
    setPromptQuery(null)
    setSidebarOpen(false)
    if (askedVariables(prompt.content).length) {
      setPendingPrompt(prompt)
      return
    }
    setInput(fillPrompt(prompt.content, {}, promptAutomatic()))
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (promptQuery !== null && promptPickerRef.current?.handleKey(event)) return
    if (mention && pickerRef.current?.handleKey(event)) return
    if (event.key !== 'Enter' || event.shiftKey) return
    // Préférence : Entrée envoie, sinon Ctrl/Cmd + Entrée.
    if (preferences.sendOnEnter || event.ctrlKey || event.metaKey) {
      event.preventDefault()
      void sendMessage()
    }
  }

  const messages = activeConversation?.messages ?? []
  const assistantName = activeAgent?.name ?? (responder.kind === 'model' ? responder.label : 'Snowfall')
  const lastAssistantId = messages.at(-1)?.role === 'assistant' ? messages.at(-1)?.id : undefined
  const shownMessages = regenerating ? messages.slice(0, -1) : messages
  // Maquettes modifiées élément par élément : la maquette complète de chaque réponse « prototype-edit ».
  const prototypeEdits = useMemo(() => resolveEdits(shownMessages, replaceElement), [shownMessages])
  const uploading = activeFiles.some((file) => file.status === 'uploading')
  const canSend =
    (input.trim().length > 0 || activeFiles.some((file) => file.status === 'ready')) &&
    !uploading &&
    !sending &&
    !creating &&
    !messagesLoading &&
    canWrite

  // Studio des workflows : le formulaire dans la barre latérale, le schéma (ou la carte) en grand.
  const workflowStudio = useWorkflowStudioState({
    agents,
    workflows,
    setWorkflows,
    onAutomate: (workflow) => {
      // Un objet neuf à chaque demande : Tâches s'ouvre, ce workflow choisi.
      setTaskDraftRequest({ workflow })
      setSidebarPanel('tasks')
      setSidebarOpen(true)
    },
    onOpenConversation: (id) => {
      void reloadConversations().then(() => setActiveId(id))
    },
    onError: setError,
    onSidebar: setSidebarOpen,
  })
  useEffect(() => {
    closeStudioRef.current = workflowStudio.close
  })

  return (
    <WorkflowStudioProvider value={workflowStudio}>
    <ArtifactContext.Provider value={openArtifact}>
    <DocumentViewer.Provider value={openDocument}>
    <LinkTrust.Provider value={linkHosts}>
    <main className={`snowfall-app ${artifact || openedDocument || previewedFile ? 'with-artifact' : ''}`}>
      <Snowfall />

      <Sidebar
        conversations={listedConversations}
        visibleConversations={visibleConversations}
        projects={projects}
        activeProjectId={activeProjectId}
        activeId={activeId}
        username={username}
        historyLoading={historyLoading}
        creating={creating}
        sidebarOpen={sidebarOpen}
        sidebarCollapsed={sidebarCollapsed}
        sidebarPanel={sidebarPanel}
        search={search}
        searchResults={shownResults}
        pinnedIds={pinnedIds}
        onNewChat={() => void newChat()}
        onSelectConversation={(id) => {
          setActiveId(id)
          setUsageOpen(false)
          workflowStudio.close()
          setSidebarOpen(false)
          setError('')
        }}
        onDeleteConversation={(id) => void deleteConversation(id)}
        onRenameConversation={(id, title) => void renameConversation(id, title)}
        onMoveConversation={(id, projectId) => void moveConversation(id, projectId)}
        onTogglePinned={togglePinned}
        onArchiveConversation={(id, archived) => void archiveConversation(id, archived)}
        onLogout={() => void endSession()}
        onSearchChange={setSearch}
        onSidebarOpenChange={setSidebarOpen}
        onSidebarCollapsedChange={setSidebarCollapsed}
        onSidebarPanelChange={(panel) => {
          // Changer de panneau ferme la carte des agents et ma consommation (elles remplacent la conversation).
          // L'éditeur de workflow reste ouvert vers Workflows et Tâches (« Automatiser »).
          setGraphOpen(false)
          setUsageOpen(false)
          // Comme le studio d'agent : changer de section ferme le studio du workflow.
          workflowStudio.close()
          // « Conversations » quitte le projet : la liste et « Nouvelle conversation » redeviennent hors projet.
          if (panel === 'chats' || panel === 'pinned') setActiveProjectId(null)
          setSidebarPanel(panel)
        }}
        onModelsChanged={refreshCatalog}
        onProjectSelect={(id) => {
          setActiveProjectId(id)
          setSidebarPanel('projects')
          const first = conversations.find((item) => (id ? item.projectId === id : true))
          setActiveId(first?.id ?? null)
        }}
        onCreateProject={createProject}
        onRenameProject={(id, name) => void renameProject(id, name)}
        onProjectIcon={(id, icon) => void setProjectIcon(id, icon)}
        onDeleteProject={(id) => void deleteProject(id)}
        agents={agents}
        activeAgentId={activeAgent?.id ?? null}
        onCreateAgent={() => openAgentEditor(null)}
        onStartAgent={(agent) => void newChat(agent)}
        onEditAgent={openAgentEditor}
        onDuplicateAgent={(agent) => void duplicateAgent(agent)}
        onOpenGraph={openGraph}
        onOpenUsage={openUsage}
        workflows={workflows}
        providers={catalog.providers}
        onWorkflowsChange={setWorkflows}
        taskDraftRequest={taskDraftRequest}
        onError={setError}
        onOpenSchedule={(id) => {
          workflowStudio.close()
          void reloadConversations().then(() => {
            setActiveId(id)
            setSidebarOpen(false)
          })
        }}
        agentModelLabel={(agent) => modelLabel(catalog.providers, { provider: agent.provider, model: agent.model })}
        currentUserId={session.user.userId}
        agentEditor={studioAgent}
        onAgentEditorClose={() => setStudioAgent(undefined)}
        agentEditorNotice={studioNotice}
        onTemplateInstalled={(id) => {
          // Rechargée : l'agent installé (et son équipe) ; son studio s'ouvre pour y ajouter des documents.
          void api.listAgents().then((items) => {
            setAgents(items)
            const installed = items.find((agent) => agent.id === id)
            if (installed) setStudioAgent(installed)
          })
        }}
        onAgentSaved={(saved, notice, test) => {
          const isNew = !agents.some((agent) => agent.id === saved.id)
          setAgents((current) =>
            isNew ? [...current, saved] : current.map((agent) => (agent.id === saved.id ? saved : agent)),
          )
          // Documents refusés à la création : on reste sur l'agent pour que l'utilisateur voie et corrige.
          setStudioNotice(notice)
          if (notice) {
            setStudioAgent(saved)
            return
          }
          setStudioAgent(undefined)
          if (isNew || test) void newChat(saved)
        }}
        onAgentDeleted={(id) => {
          setAgents((current) => current.filter((agent) => agent.id !== id))
          // Les conversations restent, rattachées au modèle par défaut.
          setConversations((current) => current.map((item) => (item.agentId === id ? { ...item, agentId: null } : item)))
          setStudioAgent(undefined)
        }}
        preferences={preferences}
        onPreferencesChange={savePreferences}
        onPreferencesSave={savePreferencesNow}
        onConversationsImported={() => void reloadConversations()}
        prompts={prompts}
        canWrite={canWrite}
        isAdmin={session.user.role === 'owner' || session.user.role === 'admin'}
        onPromptsChange={setPrompts}
        connectionNotice={connectionNotice}
        returnedServerId={returnedServerId}
        onUsePrompt={applyPrompt}
        conversationPanel={
          activeConversation && !activeConversation.temporary ? (
            // Une autre conversation repart de ses propres réglages (nouvelle instance).
            <ConversationPanel
              key={activeConversation.id}
              conversation={activeConversation}
              canWrite={canWrite}
              onSettingsSaved={(settings) => updateConversation(activeConversation.id, (current) => ({ ...current, settings }))}
              onFilingSaved={({ tags, archived }) => updateConversation(activeConversation.id, (current) => ({ ...current, tags, archived }))}
              onFileAttached={(attachment, sensitive) => {
                setPendingFiles((current) => [
                  ...current,
                  { localId: crypto.randomUUID(), conversationId: activeConversation.id, name: attachment.name, size: attachment.size, kind: attachment.kind, status: 'ready', attachment },
                ])
                // Fichier venu d'une conversation sensible : celle-ci reste sur un modèle local.
                if (sensitive) updateConversation(activeConversation.id, (current) => ({ ...current, sensitive: true }))
              }}
              onClose={() => setSidebarPanel(activeProjectId ? 'projects' : 'chats')}
              onError={setError}
            />
          ) : undefined
        }
      />

      <section className="chat-workspace">
        <header className="chat-topbar">
          <div className="topbar-left">
            <button
              className="icon-button mobile-menu-button"
              aria-label={t('sidebar.menuOpen')}
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={19} />
            </button>
            {/* Où l'on est, rien d'autre : qui répond se change dans la zone de saisie.
                Dans un projet, son icône remplace celle des messages. */}
            {!(currentProject && !sharedToken) && <MessageSquare size={16} className="topbar-icon" aria-hidden="true" />}
            {!sharedToken && currentProject && (
              <>
                <button
                  type="button"
                  className="topbar-project"
                  title={t('chat.openProject')}
                  onClick={() => {
                    setGraphOpen(false)
                    setActiveProjectId(currentProject.id)
                    setSidebarPanel('projects')
                    setSidebarOpen(true)
                  }}
                >
                  <ProjectIcon image={currentProject.icon} size={18} />
                  <span>{currentProject.name}</span>
                </button>
                <span className="topbar-crumb" aria-hidden="true">/</span>
              </>
            )}
            <span className="topbar-current">{sharedToken ? t('share.viewTitle') : (activeConversation?.title ?? t('chat.newConversation'))}</span>
          </div>

          <div className="topbar-right">
            {!sharedToken && canWrite && (!activeConversation || activeConversation.messages.length === 0) ? (
              <button
                type="button"
                className={`icon-button chat-temporary-toggle${temporaryShown ? ' active' : ''}`}
                aria-pressed={temporaryShown}
                aria-label={t('temporary.toggle')}
                title={t('temporary.toggle')}
                onClick={() => void toggleTemporary()}
              >
                <Hourglass size={16} />
              </button>
            ) : (
              activeConversation?.temporary && !sharedToken && (
                <span className="chat-temporary-badge" title={t('temporary.notice')}>
                  <Hourglass size={13} />
                  {t('temporary.badge')}
                </span>
              )
            )}
            {activeConversation && !activeConversation.temporary && !sharedToken && (
              <button
                type="button"
                className={`icon-button${sidebarPanel === 'conversation' ? ' active' : ''}${activeConversation.settings ? ' has-settings' : ''}`}
                aria-label={t('conversationPanel.open')}
                title={t('conversationPanel.open')}
                aria-pressed={sidebarPanel === 'conversation'}
                onClick={() => {
                  setSidebarPanel(sidebarPanel === 'conversation' ? 'chats' : 'conversation')
                  setSidebarOpen(true)
                  setSidebarCollapsed(false)
                }}
              >
                <SlidersHorizontal size={16} />
              </button>
            )}
            {activeConversation && activeConversation.messages.length > 0 && !sharedToken && (
              <ConversationMenu
                conversationId={activeConversation.id}
                title={activeConversation.title}
                messages={activeConversation.messages}
                canShare={canWrite && !activeConversation.temporary}
                onError={setError}
              />
            )}
            <LanguageSwitcher onChange={(locale) => savePreferences({ ...preferences, locale })} />
          </div>
        </header>

        {sharedToken && <SharedView token={sharedToken} onClose={closeShared} />}
        {usageOpen && !graphOpen && !sharedToken && <MyUsage onClose={() => setUsageOpen(false)} onError={setError} />}
        {graphOpen && !sharedToken && (
          <AgentGraph
            agents={agents}
            servers={graphServers}
            activeAgentIds={workingAgentIds}
            reduceMotion={reduceMotion}
            onStart={(agent) => {
              setGraphOpen(false)
              void newChat(agent)
            }}
            onEdit={(agent) => openAgentEditor(agent)}
            onAgentSaved={(saved) => setAgents((current) => current.map((item) => (item.id === saved.id ? saved : item)))}
            onClose={() => setGraphOpen(false)}
            onError={setError}
          />
        )}
        {workflowStudio.view === 'draft' && !graphOpen && !usageOpen && !sharedToken && <WorkflowCanvas canWrite={canWrite} />}
        {workflowStudio.view === 'map' && !graphOpen && !usageOpen && !sharedToken && <WorkflowMap />}
        <div
          hidden={Boolean(sharedToken) || graphOpen || usageOpen || workflowStudio.view !== null}
          className={`chat-content ${conversationIsEmpty ? 'chat-content-empty' : ''} ${dragging ? 'chat-dragging' : ''}`}
          onDragOver={(event) => {
            if (!activeConversation || !canWrite || !event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false)
          }}
          onDrop={onDrop}
        >
          {/* Logo en fond : centré à l'accueil, il « se couche » derrière le
              composer dès que la conversation commence. */}
          <img
            src={brand.logo}
            alt=""
            aria-hidden="true"
            className={`snowfall-sun ${conversationIsEmpty ? '' : 'snowfall-sun-set'}`}
          />
          {dragging && <div className="drop-overlay">{t('chat.dropFiles')}</div>}

          <div className="chat-scroll-area" ref={setScrollArea}>
            {historyLoading || messagesLoading ? (
              <div className="welcome">
                <div className="typing-indicator" aria-label={t('common.loading')}>
                  <span />
                  <span />
                  <span />
                </div>
                <p className="welcome-description">{t('chat.loading')}</p>
              </div>
            ) : conversationIsEmpty ? (
              <section className="welcome">
                <h1>
                  <span className="welcome-brand">Snowfall</span>
                  <br />
                  <span>{t('chat.workspace')}</span>
                </h1>
                <p className="welcome-description">{activeConversation ? t('chat.startHint') : t('chat.createHint')}</p>
              </section>
            ) : (
              <PrototypeEdits.Provider value={prototypeEdits}>
              <section className="messages" aria-live="polite">
                {shownMessages.map((message, messageIndex) => {
                  // Auteur réel de cette réponse (l'agent ou le modèle a pu changer depuis).
                  const who = message.role === 'assistant' ? (authorOf(message.author, agents, catalog.providers) ?? responder) : responder
                  const whoAgent = who.kind === 'agent' ? who.agent : null
                  // Couleur de l'auteur réel de cette réponse (agent : son avatar ; modèle : bleu du logo).
                  const accent = message.role === 'assistant' ? { ['--accent' as string]: accentOf(whoAgent?.avatar) } : undefined
                  return (
                  <Fragment key={message.id}>
                  {/* Un séparateur à chaque nouveau jour (Aujourd'hui, Hier, lundi 24 novembre). */}
                  {startsNewDay(message.createdAt, shownMessages[messageIndex - 1]?.createdAt) && (
                    <div className="message-day" role="separator" aria-label={dayLabel(message.createdAt, locale, { today: t('chat.today'), yesterday: t('chat.yesterday') })}>
                      <span>{dayLabel(message.createdAt, locale, { today: t('chat.today'), yesterday: t('chat.yesterday') })}</span>
                    </div>
                  )}
                  <article className={`message message-${message.role}`} style={accent}>
                    <div
                      className={`message-avatar ${message.role === 'assistant' && whoAgent ? `message-avatar-agent message-avatar-${whoAgent.avatar.kind}` : ''}`}
                    >
                      {message.role === 'user' ? (
                        <img src={brand.logo} alt="" className="message-user-logo" />
                      ) : whoAgent ? (
                        <MessageAgentAvatar avatar={whoAgent.avatar} />
                      ) : who.kind === 'model' ? (
                        <span className="message-model-logo">
                          <ProviderLogo provider={who.provider} size={36} />
                        </span>
                      ) : (
                        <span className="message-badge">✳</span>
                      )}
                    </div>
                    <div className="message-body">
                      <div className="message-author">
                        {message.role === 'user' ? username : whoAgent?.name ?? (who.kind === 'model' ? who.label : 'Snowfall')}
                      </div>

                      {message.attachments?.length ? (
                        <div className="message-attachments">
                          {message.attachments.map((file) => (
                            <AttachmentChip key={file.id} attachment={file} name={file.name} size={file.size} kind={file.kind} />
                          ))}
                        </div>
                      ) : null}

                      {editing?.id === message.id ? (
                        <form
                          className="message-edit"
                          onSubmit={(event) => {
                            event.preventDefault()
                            void submitEdit()
                          }}
                        >
                          <textarea
                            autoFocus
                            aria-label={t('chat.edit')}
                            value={editing.text}
                            maxLength={4000}
                            onChange={(event) => setEditing({ id: message.id, text: event.target.value })}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') setEditing(null)
                              if (event.key === 'Enter' && !event.shiftKey) {
                                event.preventDefault()
                                void submitEdit()
                              }
                            }}
                          />
                          <div className="message-edit-actions">
                            <button type="button" onClick={() => setEditing(null)}>
                              {t('common.cancel')}
                            </button>
                            <button type="submit" className="primary">
                              {t('chat.editSave')}
                            </button>
                          </div>
                        </form>
                      ) : message.role === 'assistant' ? (
                        <>
                          {reasoningByMessage[message.id] && <Reasoning text={reasoningByMessage[message.id]!} />}
                          {message.activity && message.activity.steps.length > 0 && (
                            <Activity
                              steps={message.activity.steps}
                              startedAt={message.activity.startedAt}
                              endedAt={message.activity.endedAt}
                              sources={message.sources}
                              consulted={message.activity.consulted}
                            />
                          )}
                          {comparison?.rightId === message.id && comparison.conversationId === activeConversation?.id ? (
                            <ComparePair
                              left={{ label: comparison.leftLabel, content: comparison.left.content }}
                              right={{ label: comparison.rightLabel, content: message.content }}
                              done
                              onKeepLeft={() => void keepLeft()}
                              onKeepRight={() => setComparison(null)}
                            />
                          ) : (
                            <Citations.Provider value={citationScope(message.sources, message.activity?.steps, message.activity?.consulted, (source, issue) => reportCitation(message.id, source, issue))}>
                              <Markdown source={message.content} showCode={wantsCode(shownMessages[messageIndex - 1]?.content ?? '')} />
                            </Citations.Provider>
                          )}
                          {activeConversation &&
                            (() => {
                              const files = (generatedFiles[activeConversation.id] ?? []).filter((file) => file.messageId === message.id)
                              return files.length ? <MessageFiles conversationId={activeConversation.id} files={files} onPreview={(file) => previewFile(activeConversation.id, file)} /> : null
                            })()}
                          {message.sources?.length ? (
                            <Citations.Provider value={citationScope(message.sources, message.activity?.steps, message.activity?.consulted, (source, issue) => reportCitation(message.id, source, issue))}>
                              <SourcesBar sources={message.sources} consulted={message.activity?.consulted} />
                            </Citations.Provider>
                          ) : null}
                        </>
                      ) : (
                        (() => {
                          // Élément de maquette ciblé : une pastille, pas le HTML joint.
                          const { text, target: aimed } = splitTarget(message.content)
                          return (
                            <>
                              {text && <p>{text}</p>}
                              {aimed && (
                                <span className="message-target">
                                  <SquareDashedMousePointer size={12} aria-hidden="true" />
                                  {t('artifact.target', { label: aimed.html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48) || aimed.path })}
                                </span>
                              )}
                            </>
                          )
                        })()
                      )}

                      {editing?.id !== message.id && (
                        <div className="message-actions">
                          {/* Heure d'envoi ou de réponse ; la date complète au survol. */}
                          {timeLabel(message.createdAt, locale) && (
                            <time className="message-time" dateTime={message.createdAt} title={fullLabel(message.createdAt, locale)}>
                              {timeLabel(message.createdAt, locale)}
                            </time>
                          )}
                          {/* Consommation de la réponse : jetons et coût au tarif du moment. */}
                          {message.role === 'assistant' && message.activity?.usage && (
                            <span
                              className="message-cost"
                              title={[
                                t('cost.detail', {
                                  input: compactTokens(message.activity.usage.inputTokens, locale),
                                  output: compactTokens(message.activity.usage.outputTokens, locale),
                                }),
                                // Outils de la réponse : « Exécutions de code × 2, Images créées × 1 · 0,58 € ».
                                ...(message.activity.usage.tools
                                  ? [
                                      t('cost.tools', {
                                        list: Object.entries(message.activity.usage.tools.calls)
                                          .map(([meter, count]) => `${t(`settings.meter.${meter}` as MessageKey)} × ${count}`)
                                          .join(', '),
                                        euros: smallEuros(message.activity.usage.tools.euros, locale),
                                      }),
                                    ]
                                  : []),
                                ...(message.activity.usage.personal ? [t('cost.personalTokens')] : []),
                              ].join('\n')}
                            >
                              {t('cost.tokens', { count: compactTokens(message.activity.usage.inputTokens + message.activity.usage.outputTokens, locale) })}
                              {' · '}
                              {(() => {
                                const cost = responseCost(message.activity.usage)
                                return cost === 'personal' ? t('cost.personal') : cost === null ? t('cost.unpriced') : smallEuros(cost, locale)
                              })()}
                            </span>
                          )}
                          {message.branch && <BranchSwitcher branch={message.branch} disabled={sending} onSelect={(id) => void selectBranch(id)} />}
                          {message.role === 'assistant' ? (
                            <>
                              <button
                                className="copy-message"
                                aria-label={copiedId === message.id ? t('chat.copied') : t('chat.copyAnswer')}
                                title={copiedId === message.id ? t('chat.copied') : t('chat.copy')}
                                onClick={() => void copyMessage(message)}
                              >
                                {copiedId === message.id ? <Check size={14} /> : <Copy size={14} />}
                              </button>
                              {voice.speech && <ReadAloudButton text={message.content} onError={setError} />}
                              {canWrite && (
                                <MessageFeedback feedback={message.feedback} disabled={sending} canShare={Boolean(activeConversation?.agentId) && !activeConversation?.temporary} onChange={(feedback, options) => rateMessage(message.id, feedback, options?.share)} />
                              )}
                              {canWrite && !activeConversation?.temporary && (
                                <button
                                  className="copy-message"
                                  aria-label={t('chat.fork')}
                                  title={t('chat.fork')}
                                  disabled={sending}
                                  onClick={() => void forkFrom(message.id)}
                                >
                                  <GitFork size={14} />
                                </button>
                              )}
                              {message.id === lastAssistantId && canWrite && message.incomplete && (
                                <button
                                  className="copy-message"
                                  aria-label={t('chat.continue')}
                                  title={t('chat.continue')}
                                  disabled={sending}
                                  onClick={() => void continueAnswer()}
                                >
                                  <StepForward size={14} />
                                </button>
                              )}
                              {message.id === lastAssistantId && canWrite && (
                                <CompareMenu providers={catalog.providers} current={message.author ?? null} disabled={sending} onPick={(selection) => void compareWith(selection)} />
                              )}
                              {message.id === lastAssistantId && canWrite && (
                                <button
                                  className="copy-message"
                                  aria-label={t('chat.regenerate')}
                                  title={t('chat.regenerate')}
                                  disabled={sending}
                                  onClick={() => void regenerate()}
                                >
                                  <RefreshCw size={14} />
                                </button>
                              )}
                            </>
                          ) : (
                            canWrite && (
                              <button
                                className="copy-message"
                                aria-label={t('chat.edit')}
                                title={t('chat.edit')}
                                disabled={sending}
                                onClick={() => setEditing({ id: message.id, text: message.content })}
                              >
                                <Pencil size={14} />
                              </button>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                  </Fragment>
                  )
                })}

                {sending && (
                  <div className="message message-assistant" style={{ ['--accent' as string]: accentOf(activeAgent?.avatar) }}>
                    <div className={`message-avatar ${activeAgent ? `message-avatar-agent message-avatar-${activeAgent.avatar.kind}` : ''}`}>
                      {activeAgent ? (
                        <MessageAgentAvatar avatar={activeAgent.avatar} mood={agentMood} />
                      ) : responder.kind === 'model' ? (
                        <span className="message-model-logo">
                          <ProviderLogo provider={responder.provider} size={36} />
                        </span>
                      ) : (
                        <span className="message-badge">✳</span>
                      )}
                    </div>
                    <div className="message-body">
                      <div className="message-author">{assistantName}</div>
                      {reasoning && <Reasoning text={reasoning} thinking={!streamingText && !paused} />}
                      {agentSteps.length > 0 && <Activity live steps={agentSteps} onDecide={run.decide} />}
                      {comparison && !comparison.rightId && comparison.conversationId === activeConversation?.id ? (
                        <ComparePair
                          left={{ label: comparison.leftLabel, content: comparison.left.content }}
                          right={{ label: comparison.rightLabel, content: streamingText }}
                          done={false}
                          onKeepLeft={() => undefined}
                          onKeepRight={() => undefined}
                        />
                      ) : streamingText || continuing ? (
                        <>
                          <Citations.Provider value={citationScope([], agentSteps)}>
                            <Markdown streaming source={(continuing ?? '') + streamingText} showCode={wantsCode(shownMessages.at(-1)?.role === 'user' ? shownMessages.at(-1)!.content : '')} />
                          </Citations.Provider>
                          {!streamingText && (
                            <div className="typing-indicator" aria-label={t('chat.answering')}>
                              <span />
                              <span />
                              <span />
                            </div>
                          )}
                        </>
                      ) : agentSteps.length > 0 ? null : (
                        // L'agent agit : la ligne d'activité dit déjà ce qu'il fait.
                        <div className="typing-indicator" aria-label={t('chat.answering')}>
                          <span />
                          <span />
                          <span />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </section>
              </PrototypeEdits.Provider>
            )}
          </div>

          <footer className="composer-area" hidden={Boolean(sharedToken)}>
            {error && (
              <div className="error-notice" role="alert">
                <span>{error}</span>
                <button onClick={() => setError('')} aria-label={t('common.close')}>
                  <X size={14} />
                </button>
              </div>
            )}

            <div className={`composer${temporaryShown ? ' composer-temporary' : ''}`}>
              {promptQuery !== null && (
                <PromptPicker prompts={prompts} query={promptQuery} controlRef={promptPickerRef} onPick={applyPrompt} onClose={() => setPromptQuery(null)} />
              )}
              {pendingPrompt && (
                <PromptVariables
                  prompt={pendingPrompt}
                  automatic={promptAutomatic()}
                  onCancel={() => setPendingPrompt(null)}
                  onInsert={(text) => {
                    setPendingPrompt(null)
                    setInput(text)
                    requestAnimationFrame(() => inputRef.current?.focus())
                  }}
                />
              )}
              {/* Le bonhomme (ou le logo du modèle) dépasse de la saisie, avant comme pendant la conversation : un clic change qui répond. */}
              {activeConversation && !historyLoading && !messagesLoading && (
                canWrite ? (
                  <ResponderPicker
                    controlRef={pickerRef}
                    current={responder}
                    agents={agents}
                    providers={catalog.providers}
                    open={pickerOpen}
                    mention={mention?.query ?? null}
                    onOpenChange={(open) => (open ? setPickerOpen(true) : closePicker())}
                    onPick={pickResponder}
                    onConnectProvider={openModelsPanel}
                    auto={autoIds.has(activeConversation.id)}
                    ghost={autoIds.has(activeConversation.id) && !sending && spin?.conversationId !== activeConversation.id}
                    spin={spin?.conversationId === activeConversation.id ? spin : null}
                  />
                ) : (
                  activeAgent && (
                    <div className="composer-peek" aria-hidden="true">
                      <span className="composer-peek-halo" />
                      <div className="composer-peek-window">
                        <AgentAvatar avatar={activeAgent.avatar} size={120} mood="hello" />
                      </div>
                    </div>
                  )
                )
              )}
              {/* Contexte de la conversation : petit cercle au-dessus du bouton d'envoi, hors de la saisie. */}
              {activeConversation && !activeConversation.temporary && !historyLoading && !messagesLoading && shownMessages.length > 0 && (
                <ContextRing key={activeConversation.id} conversationId={activeConversation.id} version={shownMessages.length * 2 + (sending ? 1 : 0)} canWrite={canWrite} onError={setError} />
              )}
              {target && (
                <div className="composer-attachments">
                  <span className="composer-target">
                    <SquareDashedMousePointer size={12} aria-hidden="true" />
                    <span>{t('artifact.target', { label: target.label })}</span>
                    <button type="button" aria-label={t('artifact.targetRemove')} title={t('artifact.targetRemove')} onClick={() => setTarget(null)}>
                      <X size={12} />
                    </button>
                  </span>
                </div>
              )}
              {activeFiles.length > 0 && (
                <div className="composer-attachments">
                  {activeFiles.map((file) => (
                    <AttachmentChip
                      key={file.localId}
                      {...(file.attachment ? { attachment: file.attachment } : {})}
                      name={file.name}
                      size={file.size}
                      kind={file.kind}
                      status={file.status}
                      {...(file.preview ? { preview: file.preview } : {})}
                      onRemove={() => removePendingFile(file)}
                    />
                  ))}
                </div>
              )}
              {(agentKnowledge > 0 || projectKnowledge > 0) && activeConversation && (
                <div className="composer-knowledge">
                  {agentKnowledge > 0 && (
                    <button
                      type="button"
                      className={`knowledge-toggle ${activeConversation.knowledge.agent ? 'on' : ''}`}
                      aria-pressed={activeConversation.knowledge.agent}
                      disabled={!canWrite || sending}
                      onClick={() => void toggleKnowledge('agent')}
                    >
                      <BookOpen size={12} />
                      {t('knowledge.toggleAgent')}
                      <small>{agentKnowledge}</small>
                    </button>
                  )}
                  {projectKnowledge > 0 && (
                    <button
                      type="button"
                      className={`knowledge-toggle ${activeConversation.knowledge.project ? 'on' : ''}`}
                      aria-pressed={activeConversation.knowledge.project}
                      disabled={!canWrite || sending}
                      onClick={() => void toggleKnowledge('project')}
                    >
                      <BookOpen size={12} />
                      {t('knowledge.toggleProject')}
                      <small>{projectKnowledge}</small>
                    </button>
                  )}
                </div>
              )}
              <div className="composer-toolbar">
                <div className="composer-hints">
                  <button
                    className="attachment-button"
                    type="button"
                    aria-label={t('chat.attach')}
                    title={t('chat.attach')}
                    disabled={!activeConversation || !canWrite || messagesLoading}
                    onClick={() => fileRef.current?.click()}
                  >
                    <Paperclip size={16} />
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    hidden
                    multiple
                    accept={ACCEPT}
                    onChange={(event) => {
                      void addFiles([...(event.target.files ?? [])])
                      event.target.value = ''
                    }}
                  />
                </div>
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(event) => onComposerChange(event.target.value, event.target.selectionStart)}
                  onKeyDown={handleComposerKeyDown}
                  onPaste={onPaste}
                  placeholder={conversationIsEmpty && canWrite ? t('chat.placeholderPicker') : t('chat.placeholder')}
                  aria-autocomplete="list"
                  rows={1}
                  aria-label={t('chat.messageLabel')}
                  disabled={messagesLoading || !canWrite}
                />
                <div className="composer-actions">
                  {voice.dictation && (
                    <DictationButton
                      disabled={!canWrite || messagesLoading}
                      language={preferences.locale ?? 'fr'}
                      onError={setError}
                      onText={(text) => {
                        setInput((current) => (current.trim() ? `${current.trimEnd()} ${text}` : text))
                        requestAnimationFrame(() => inputRef.current?.focus())
                      }}
                    />
                  )}
                  {sending ? (
                    <button
                      className="send-button stop-button"
                      onClick={run.stop}
                      aria-label={t('chat.stop')}
                      title={t('chat.stop')}
                    >
                      <Square size={14} fill="currentColor" />
                    </button>
                  ) : (
                    <button
                      className="send-button"
                      onClick={() => void sendMessage()}
                      disabled={!canSend}
                      aria-label={t('chat.sendLabel')}
                      title={t('chat.send')}
                    >
                      <ArrowUp size={18} />
                    </button>
                  )}
                </div>
              </div>
            </div>
            <p className={`composer-disclaimer${activeConversation?.sensitive ? ' sensitive' : ''}`}>
              {activeConversation?.sensitive ? t('sensitive.notice') : temporaryShown ? t('temporary.notice') : t('chat.disclaimer')}
            </p>
          </footer>
        </div>
      </section>
      {artifact && (
        <ArtifactPanel
          key={artifact.opening}
          artifact={artifact}
          onClose={closeArtifact}
          {...(canWrite
            ? {
                onTarget: (next: PrototypeTarget) => {
                  setTarget(next)
                  // Petit écran : le panneau couvre tout ; on revient au champ de saisie.
                  if (window.matchMedia('(max-width: 900px)').matches) closeArtifact()
                  inputRef.current?.focus()
                },
              }
            : {})}
        />
      )}
      {openedDocument && <DocumentPanel key={openedDocument.opening} source={openedDocument.source} onClose={closeDocument} />}
      {previewedFile && <FilePreviewPanel key={previewedFile.file.id} conversationId={previewedFile.conversationId} file={previewedFile.file} onClose={closePreview} />}
    </main>
    </LinkTrust.Provider>
    </DocumentViewer.Provider>
    </ArtifactContext.Provider>
    </WorkflowStudioProvider>
  )
}

export default App
