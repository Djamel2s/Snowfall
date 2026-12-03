import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  MessageSquare,
  Trash2,
  LogOut,
  Bookmark,
  Folder,
  FolderInput,
  Bot,
  Settings,
  Pin,
  ChevronRight,
  Pencil,
  Check,
  MoreHorizontal,
  TextSearch,
  ScrollText,
  GraduationCap,
  Plug,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArchiveRestore,
  Tag,
  ShieldCheck,
  Library,
  BrainCircuit,
  Brain,
  AlarmClock,
  Workflow as WorkflowIcon,
} from 'lucide-react'
import type { Agent, Preferences, Project, Prompt, ProviderCatalog, SearchHit, Workflow } from '../lib/api'
import { useI18n } from '../lib/i18n'
import AgentStudio from './AgentStudio'
import AdminPanel from './AdminPanel'
import SettingsPanel from './SettingsPanel'
import AgentsPanel from './AgentsPanel'
import { useBranding } from '../lib/branding'
import { GridTile, InlineEdit, ListEmpty, ListGrid, ListRow, ListRows, ListSection, PanelBack, PanelNew, PanelSearch, RowMenu, ViewToggle } from './ui/List'
import { usePinned } from '../hooks/usePinnedConversations'
import { useCatalogView } from '../lib/catalog-view'
import TasksPanel, { type TaskDraft } from './TasksPanel'
import WorkflowsPanel from './WorkflowsPanel'
import WorkflowStudio from './workflows/WorkflowStudio'
import { useWorkflowStudio } from './workflows/studio'
import { useSchedules } from '../hooks/useSchedules'
import PromptLibrary from './PromptLibrary'
import SkillLibrary from './SkillLibrary'
// Logos et catalogue chargés à l'ouverture du panneau seulement.
const ConnectorsPanel = lazy(() => import('./ConnectorsPanel'))
const ModelsPanel = lazy(() => import('./ModelsPanel'))
const MemoryPanel = lazy(() => import('./MemoryPanel'))
import BasePicker from './knowledge/BasePicker'
import NewProjectModal, { type NewProject } from './modals/NewProjectModal'
import { ProjectIcon } from './ui/EntityIcon'
import LibraryPanel from './knowledge/LibraryPanel'
import { UsageGauge } from './UsageGauge'
import { useUsage } from '../hooks/useUsage'

export type SidebarPanel = 'chats' | 'pinned' | 'projects' | 'tasks' | 'agents' | 'workflows' | 'knowledge' | 'prompts' | 'skills' | 'connectors' | 'models' | 'memory' | 'admin' | 'settings' | 'conversation'

export type SidebarConversation = {
  id: string
  title: string
  projectId: string | null
  /** Archivée : hors de l'historique, dans « Archivées ». */
  archived?: boolean
  tags?: string[]
}

type SidebarProps = {
  conversations: SidebarConversation[]
  visibleConversations: SidebarConversation[]
  projects: Project[]
  activeProjectId: string | null
  activeId: string | null
  username: string
  historyLoading: boolean
  creating: boolean
  sidebarOpen: boolean
  sidebarCollapsed: boolean
  sidebarPanel: SidebarPanel
  /** Panneau « Cette conversation » (réglages, préréglages), fourni par l'application. */
  conversationPanel?: ReactNode
  search: string
  searchResults: SearchHit[]
  pinnedIds: string[]
  onNewChat: () => void
  onSelectConversation: (id: string) => void
  /** Conversation d'une tâche planifiée (la liste est relue d'abord). */
  onOpenSchedule: (conversationId: string) => void
  onDeleteConversation: (id: string) => void
  onRenameConversation: (id: string, title: string) => void
  onMoveConversation: (id: string, projectId: string | null) => void
  onTogglePinned: (id: string) => void
  onArchiveConversation: (id: string, archived: boolean) => void
  onLogout: () => void
  onSearchChange: (value: string) => void
  onSidebarOpenChange: (open: boolean) => void
  onSidebarCollapsedChange: (collapsed: boolean) => void
  onSidebarPanelChange: (panel: SidebarPanel) => void
  onProjectSelect: (id: string | null) => void
  onCreateProject: (input: NewProject) => Promise<void>
  onRenameProject: (id: string, name: string) => void
  onProjectIcon: (id: string, icon: string | null) => void
  onDeleteProject: (id: string) => void
  agents: Agent[]
  activeAgentId: string | null
  /** undefined : éditeur fermé ; null : création ; Agent : modification. */
  agentEditor: Agent | null | undefined
  agentEditorNotice?: string
  onAgentEditorClose: () => void
  onAgentSaved: (agent: Agent, notice?: string, test?: boolean) => void
  /** Agent installé depuis le catalogue : liste rechargée, studio ouvert. */
  onTemplateInstalled: (agentId: string) => void
  onAgentDeleted: (id: string) => void
  onCreateAgent?: () => void
  onStartAgent: (agent: Agent) => void
  onEditAgent: (agent: Agent) => void
  onDuplicateAgent: (agent: Agent) => void
  /** Ouvre la carte des agents (graphe) dans la zone principale. */
  onOpenGraph: () => void
  /** Workflows de la personne (liste tenue par l'application : l'éditeur la met à jour). */
  workflows: Workflow[]
  /** Modèles d'IA (catalogue du chat) : une tâche peut en lancer un, sans agent. */
  providers: ProviderCatalog[]
  onWorkflowsChange: (next: Workflow[] | ((current: Workflow[]) => Workflow[])) => void
  /** Nouvelle tâche demandée depuis l'éditeur (« Automatiser ») : ce workflow choisi. */
  taskDraftRequest?: TaskDraft | null
  /** Ma consommation (page) : depuis le graphique de « Consommation ». */
  onOpenUsage: () => void
  onError: (message: string) => void
  /** Nom court du modèle d'un agent, pour le catalogue. */
  agentModelLabel: (agent: Agent) => string
  currentUserId: string
  preferences: Preferences
  onPreferencesChange: (preferences: Preferences) => void
  onPreferencesSave: (preferences: Preferences) => Promise<void>
  onConversationsImported: () => void
  prompts: Prompt[]
  canWrite: boolean
  /** Administrateur de l'organisation (catalogue des connecteurs). */
  isAdmin: boolean
  onPromptsChange: (prompts: Prompt[]) => void
  onUsePrompt: (prompt: Prompt) => void
  /** Retour d'une connexion OAuth à un outil externe. */
  connectionNotice?: string | undefined
  /** Connecteur auquel on vient de se connecter : sa fiche s'ouvre. */
  returnedServerId?: string | undefined
  /** Clés des fournisseurs changées : catalogue des modèles à relire. */
  onModelsChanged?: () => void
}


export default function Sidebar(props: SidebarProps) {
  const {
    conversations,
    visibleConversations,
    projects,
    activeProjectId,
    activeId,
    username,
    historyLoading,
    creating,
    sidebarOpen,
    sidebarCollapsed,
    sidebarPanel,
    search,
    searchResults,
    pinnedIds,
    agents,
    activeAgentId,
    agentEditor,
  } = props
  const { t } = useI18n()
  const brand = useBranding()
  const [projectDraft, setProjectDraft] = useState(false)
  const { pinnedIds: pinnedProjects, togglePinned: togglePinnedProject } = usePinned('snowfall:pinned-projects')
  // Bibliothèque : base ouverte (depuis la liste, un agent ou un projet).
  const [libraryBaseId, setLibraryBaseId] = useState<string | null>(null)
  const openLibraryBase = (baseId: string) => {
    if (agentEditor !== undefined) props.onAgentEditorClose()
    setLibraryBaseId(baseId)
    props.onSidebarPanelChange('knowledge')
  }
  // Agent choisi pour planifier une tâche (formulaire ouvert dans la barre).
  const [projectQuery, setProjectQuery] = useState('')
  const [projectsView, setProjectsView] = useCatalogView('projects')
  // Tâches planifiées : leur espace, suivi même fermé (pastille des nouveaux résultats).
  // undefined : la liste ; null : nouvelle tâche ; un agent : nouvelle tâche pour lui.
  const [taskDraft, setTaskDraft] = useState<TaskDraft | null | undefined>(undefined)
  const workflowStudio = useWorkflowStudio()
  // « Automatiser » depuis l'éditeur (zone principale) : l'application ouvre Tâches, et le
  // formulaire prend ce workflow (ajusté pendant le rendu, une fois par demande).
  const [handledDraft, setHandledDraft] = useState<TaskDraft | null | undefined>(undefined)
  if (props.taskDraftRequest && props.taskDraftRequest !== handledDraft) {
    setHandledDraft(props.taskDraftRequest)
    setTaskDraft(props.taskDraftRequest)
  }
  // Ma consommation du mois : jauge sous le profil, toujours visible.
  const usage = useUsage(true)
  const tasks = useSchedules({
    enabled: true,
    notify: (schedule) => {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
      // Le nom de la tâche et son état seulement, jamais le résultat.
      new Notification(t('tasks.notifyTitle', { name: schedule.name }), { body: schedule.lastStatus ? t(`schedules.status.${schedule.lastStatus}`) : '', tag: `task-${schedule.id}` })
    },
  })
  const [renaming, setRenaming] = useState<string | null>(null)
  const [editingProject, setEditingProject] = useState<string | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [movingFor, setMovingFor] = useState<string | null>(null)
  const [armed, setArmed] = useState<string | null>(null)
  // Rangement : vue des archivées, filtre par étiquette.
  const [showArchived, setShowArchived] = useState(false)
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuFor) return
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuFor(null)
        setMovingFor(null)
        setArmed(null)
      }
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuFor])

  // Recherche : partout (archivées comprises) ; sinon, l'étagère choisie.
  const archivedCount = visibleConversations.filter((conversation) => conversation.archived).length
  const archivedView = showArchived && archivedCount > 0
  const tags = [...new Set(visibleConversations.filter((conversation) => !conversation.archived).flatMap((conversation) => conversation.tags ?? []))].sort((a, b) => a.localeCompare(b))
  const activeTag = tagFilter && tags.includes(tagFilter) ? tagFilter : null
  const shelf = search
    ? visibleConversations
    : visibleConversations.filter(
        (conversation) => Boolean(conversation.archived) === archivedView && (!activeTag || conversation.tags?.includes(activeTag)),
      )
  const filteredConversations = shelf.filter((conversation) =>
    conversation.title.toLowerCase().includes(search.toLowerCase()),
  )
  const pinnedConversations = filteredConversations.filter((conversation) => pinnedIds.includes(conversation.id))
  const historyConversations = sidebarPanel === 'pinned' ? pinnedConversations : filteredConversations
  // Résultats serveur trouvés dans les messages, absents des titres affichés.
  const contentHits = searchResults.filter(
    (hit) => hit.snippet && !filteredConversations.some((conversation) => conversation.id === hit.id),
  )

  function closeMenu() {
    setMenuFor(null)
    setMovingFor(null)
    setArmed(null)
  }

  /** Projets : la liste (comme l'historique), puis la page d'un projet (ses conversations, ses documents). */
  function projectsPanel() {
    // « ⋯ » → Modifier : le formulaire de création, pré-rempli.
    const editing = projects.find((item) => item.id === editingProject)
    if (editing) {
      return (
        <NewProjectModal
          key={editing.id}
          project={editing}
          agents={props.agents}
          projects={projects}
          onClose={() => setEditingProject(null)}
          onCreate={async (input) => {
            if (input.name !== editing.name) props.onRenameProject(editing.id, input.name)
            if (input.icon !== (editing.icon ?? null)) props.onProjectIcon(editing.id, input.icon)
            setEditingProject(null)
          }}
        />
      )
    }

    const project = projects.find((item) => item.id === activeProjectId)
    if (project) {
      return (
        <div className="list-panel project-view">
          {/* Même haut que les autres panneaux (« Nouveau », recherche), puis le projet. */}
          <PanelNew label={creating ? t('sidebar.creating') : t('sidebar.newChat')} onClick={props.onNewChat} disabled={creating} />
          <PanelSearch value={search} onChange={props.onSearchChange} placeholder={t('sidebar.search')} label={t('sidebar.searchLabel')} />
          <PanelBack label={t('sidebar.projectsBack')} onClick={() => props.onProjectSelect(null)} />
          <div className="project-view-head">
            <ProjectIcon image={project.icon} size={22} />
            <strong title={project.name} onDoubleClick={() => setEditingProject(project.id)}>
              {project.name}
            </strong>
            {projectMenu(project, 'head-menu')}
          </div>
          <ListSection label={t('sidebar.projectConversations')}>
            <div className="conversation-list">
              {filteredConversations.map((conversation) => conversationRow(conversation))}
            </div>
            {!historyLoading && filteredConversations.length === 0 && <ListEmpty>{search ? t('sidebar.noResult') : t('sidebar.emptyProject')}</ListEmpty>}
          </ListSection>
          <BasePicker kind="projects" ownerId={project.id} agents={agents} projects={projects} onOpenBase={openLibraryBase} />
        </div>
      )
    }

    if (projectDraft) {
      return (
        <NewProjectModal
          agents={props.agents}
          projects={projects}
          onClose={() => setProjectDraft(false)}
          onCreate={async (input) => {
            await props.onCreateProject(input)
            setProjectDraft(false)
          }}
        />
      )
    }

    const needle = projectQuery.trim().toLocaleLowerCase()
    const shownProjects = needle ? projects.filter((item) => item.name.toLocaleLowerCase().includes(needle)) : projects
    // Comme les conversations : les épinglés en tête, puis les autres.
    const pinned = shownProjects.filter((item) => pinnedProjects.includes(item.id))
    const others = shownProjects.filter((item) => !pinnedProjects.includes(item.id))
    const list = (items: Project[], label: string) =>
      // Comme les agents : grille (photo ou dossier, nom) ou liste détaillée ; « ⋯ » pour le reste.
      projectsView === 'grid' ? (
        <ListGrid label={label}>
          {items.map((item) => (
            <GridTile key={item.id} icon={<ProjectIcon image={item.icon} size={36} />} title={item.name} onClick={() => props.onProjectSelect(item.id)} actions={projectMenu(item)} />
          ))}
        </ListGrid>
      ) : (
        <ListRows label={label}>
          {items.map((item) => {
            const count = conversations.filter((conversation) => conversation.projectId === item.id).length
            return (
              <ListRow
                key={item.id}
                icon={<ProjectIcon image={item.icon} size={22} />}
                title={item.name}
                subtitle={t(count === 1 ? 'sidebar.projectConversations.one' : 'sidebar.projectConversations.many', { count })}
                tooltip={item.name}
                onClick={() => props.onProjectSelect(item.id)}
                actions={projectMenu(item)}
              />
            )
          })}
        </ListRows>
      )
    return (
      <div className="list-panel">
        <PanelNew label={t('sidebar.newProject')} onClick={() => setProjectDraft(true)} />
        <PanelSearch value={projectQuery} onChange={setProjectQuery} placeholder={t('sidebar.searchProjects')} />
        {!needle && (
          <ListSection label={t('sidebar.pinnedProjects')}>
            {pinned.length ? list(pinned, t('sidebar.pinnedProjects')) : <ListEmpty>{t('sidebar.noPinnedProjects')}</ListEmpty>}
          </ListSection>
        )}
        <ListSection label={t('sidebar.projectsTitle')} actions={<ViewToggle view={projectsView} onChange={setProjectsView} />}>
          {(needle ? shownProjects : others).length ? (
            list(needle ? shownProjects : others, t('sidebar.projectsTitle'))
          ) : (
            <ListEmpty>{needle ? t('sidebar.noResult') : projects.length ? t('sidebar.allProjectsPinned') : t('sidebar.firstProject')}</ListEmpty>
          )}
        </ListSection>
      </div>
    )
  }

  /** « ⋯ » d'un projet : ouvrir, modifier (photo, nom, bases), épingler, supprimer. */
  function projectMenu(item: Project, className?: string) {
    const isPinned = pinnedProjects.includes(item.id)
    return (
      <RowMenu
        className={className}
        label={t('menu.more', { name: item.name })}
        items={[
          className !== 'head-menu' && { label: t('menu.open'), icon: <ArrowRight size={14} />, onSelect: () => props.onProjectSelect(item.id) },
          { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => setEditingProject(item.id) },
          { label: isPinned ? t('sidebar.unpin') : t('sidebar.pin'), icon: isPinned ? <Bookmark size={14} fill="currentColor" /> : <Pin size={14} />, onSelect: () => togglePinnedProject(item.id) },
          { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => props.onDeleteProject(item.id) },
        ]}
      />
    )
  }

  function conversationRow(conversation: SidebarConversation, icon?: ReactNode, child = false) {
    const isPinned = pinnedIds.includes(conversation.id)

    if (renaming === conversation.id) {
      return (
        <InlineEdit
          key={conversation.id}
          initial={conversation.title}
          label={t('common.rename')}
          icon={<Pencil size={14} />}
          onSubmit={(title) => {
            props.onRenameConversation(conversation.id, title)
            setRenaming(null)
          }}
          onCancel={() => setRenaming(null)}
        />
      )
    }

    return (
      <div
        className={`${child ? 'conversation-project-item child' : 'conversation-item'} ${
          conversation.id === activeId ? 'selected' : ''
        } ${menuFor === conversation.id ? 'menu-open' : ''}`}
        key={conversation.id}
      >
        <button
          className="conversation-select"
          title={conversation.title}
          type="button"
          onClick={() => props.onSelectConversation(conversation.id)}
          onDoubleClick={() => setRenaming(conversation.id)}
        >
          {icon}
          <span className="conversation-title">{conversation.title}</span>
        </button>

        <button
          className="conversation-delete"
          type="button"
          aria-label={conversation.title}
          aria-haspopup="menu"
          aria-expanded={menuFor === conversation.id}
          onClick={() => (menuFor === conversation.id ? closeMenu() : setMenuFor(conversation.id))}
        >
          <MoreHorizontal size={15} />
        </button>

        {menuFor === conversation.id && (
          <div className="conversation-menu" role="menu" ref={menuRef}>
            {movingFor === conversation.id ? (
              <>
                {[{ id: null, name: t('sidebar.noProject') }, ...projects].map((project) => (
                  <button
                    key={project.id ?? 'none'}
                    type="button"
                    role="menuitemradio"
                    aria-checked={conversation.projectId === project.id}
                    onClick={() => {
                      props.onMoveConversation(conversation.id, project.id)
                      closeMenu()
                    }}
                  >
                    <Folder size={14} />
                    <span>{project.name}</span>
                    {conversation.projectId === project.id && <Check size={13} />}
                  </button>
                ))}
              </>
            ) : (
              <>
                <button type="button" role="menuitem" onClick={() => { setRenaming(conversation.id); closeMenu() }}>
                  <Pencil size={14} />
                  <span>{t('common.rename')}</span>
                </button>
                <button type="button" role="menuitem" onClick={() => setMovingFor(conversation.id)}>
                  <FolderInput size={14} />
                  <span>{t('sidebar.moveToProject')}</span>
                  <ChevronRight size={13} />
                </button>
                <button type="button" role="menuitem" onClick={() => { props.onArchiveConversation(conversation.id, !conversation.archived); closeMenu() }}>
                  {conversation.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                  <span>{conversation.archived ? t('archive.restore') : t('archive.archive')}</span>
                </button>
                <button type="button" role="menuitem" onClick={() => { props.onTogglePinned(conversation.id); closeMenu() }}>
                  {isPinned ? <Bookmark size={14} fill="currentColor" /> : <Pin size={14} />}
                  <span>{isPinned ? t('sidebar.unpin') : t('sidebar.pin')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={`danger ${armed === conversation.id ? 'armed' : ''}`}
                  onClick={() => {
                    if (armed !== conversation.id) {
                      setArmed(conversation.id)
                      return
                    }
                    props.onDeleteConversation(conversation.id)
                    closeMenu()
                  }}
                >
                  <Trash2 size={14} />
                  <span>{armed === conversation.id ? t('common.confirm') : t('common.delete')}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      {/* Toujours présent : il apparaît et disparaît en fondu (inerte une fois fermé). */}
      <button
        type="button"
        className={`mobile-scrim${sidebarOpen ? ' open' : ''}`}
        aria-label={t('sidebar.menuClose')}
        aria-hidden={!sidebarOpen}
        tabIndex={sidebarOpen ? 0 : -1}
        onClick={() => props.onSidebarOpenChange(false)}
      />

      <aside
        className={['sidebar', sidebarOpen ? 'sidebar-open' : '', sidebarCollapsed ? 'sidebar-collapsed' : '']
          .filter(Boolean)
          .join(' ')}
      >
        <nav className="sidebar-rail" aria-label={t('sidebar.navigation')}>
          <button
            className="rail-brand"
            title="Snowfall"
            aria-label="Snowfall"
            onClick={() => {
              // Téléphone : le logo referme le menu ; ordinateur : il replie la barre.
              if (sidebarOpen && window.matchMedia('(max-width: 620px)').matches) props.onSidebarOpenChange(false)
              else props.onSidebarCollapsedChange(!sidebarCollapsed)
            }}
          >
            <span className="brand-icon">
              <img src={brand.logo} alt="Snowfall" className="snowfall-logo" />
            </span>
          </button>

          {/* Trois groupes : utiliser (conversations, projets), les agents, puis ce
              qui les équipe (modèles, connecteurs, prompts, compétences,
              connaissances, mémoire). */}
          {(
            [
              [
                { id: 'chats', label: t('sidebar.chats'), icon: MessageSquare },
                { id: 'projects', label: t('sidebar.projects'), icon: Folder },
                { id: 'tasks', label: t('tasks.title'), icon: AlarmClock },
              ],
              [
                { id: 'agents', label: t('sidebar.agents'), icon: Bot },
                // Sous les agents : leurs enchaînements.
                { id: 'workflows', label: t('workflows.title'), icon: WorkflowIcon },
              ],
              [
                { id: 'models', label: t('models.title'), icon: BrainCircuit },
                { id: 'connectors', label: t('connectors.title'), icon: Plug },
                { id: 'prompts', label: t('prompts.title'), icon: ScrollText },
                { id: 'skills', label: t('skills.title'), icon: GraduationCap },
                { id: 'knowledge', label: t('library.title'), icon: Library },
                { id: 'memory', label: t('memory.title'), icon: Brain },
              ],
            ] as const
          ).flatMap((group, index) => [
            <div key={`divider-${index}`} className="rail-divider" />,
            ...group.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={`rail-action ${sidebarPanel === id ? 'rail-action-active' : ''}`}
              title={label}
              aria-label={label}
              aria-current={sidebarPanel === id ? 'page' : undefined}
              onClick={() => {
                // Naviguer ferme le studio d'agent resté ouvert, même vers la section d'où il s'est ouvert.
                if (agentEditor !== undefined) props.onAgentEditorClose()
                // Le tiroir reste ouvert (mobile) : on veut voir la section choisie.
                props.onSidebarPanelChange(id)
              }}
            >
              <Icon size={19} strokeWidth={1.8} />
              {/* Nouveaux résultats de tâches, pas encore vus. */}
              {id === 'tasks' && tasks.unseen > 0 && (
                <span className="rail-badge" role="status" aria-label={t(tasks.unseen === 1 ? 'tasks.badge.one' : 'tasks.badge.many', { count: tasks.unseen })}>
                  {tasks.unseen}
                </span>
              )}
              <span className="rail-tooltip">{label}</span>
            </button>
            )),
          ])}

          <div className="rail-spacer" />

          {/* Administration de l'organisation : administrateurs seulement (l'API refuse aussi). */}
          {props.isAdmin && (
            <button
              className={`rail-action ${sidebarPanel === 'admin' ? 'rail-action-active' : ''}`}
              title={t('sidebar.admin')}
              aria-label={t('sidebar.admin')}
              aria-current={sidebarPanel === 'admin' ? 'page' : undefined}
              onClick={() => {
                if (agentEditor !== undefined) props.onAgentEditorClose()
                props.onSidebarPanelChange('admin')
                props.onSidebarCollapsedChange(false)
              }}
            >
              <ShieldCheck size={19} strokeWidth={1.8} />
              <span className="rail-tooltip">{t('sidebar.admin')}</span>
            </button>
          )}

          <button
            className={`rail-action ${sidebarPanel === 'settings' ? 'rail-action-active' : ''}`}
            title={t('sidebar.settings')}
            aria-label={t('sidebar.settings')}
            aria-current={sidebarPanel === 'settings' ? 'page' : undefined}
            onClick={() => {
              if (agentEditor !== undefined) props.onAgentEditorClose()
              props.onSidebarPanelChange('settings')
              props.onSidebarCollapsedChange(false)
            }}
          >
            <Settings size={19} strokeWidth={1.8} />
            <span className="rail-tooltip">{t('sidebar.settings')}</span>
          </button>
        </nav>

        <div className="sidebar-panel">
          <header className="sidebar-panel-header">
            <a className="brand" href="#" onClick={(event) => event.preventDefault()}>
              <span className="brand-word">Snowfall</span>
              {/* Organisation : discrète, à côté du produit. */}
              {brand.name && (
                <span className="brand-org" title={brand.name}>
                  {brand.name}
                </span>
              )}
            </a>
          </header>

          {agentEditor !== undefined ? (
            <AgentStudio
              key={agentEditor?.id ?? 'new'}
              agent={agentEditor}
              agents={props.agents}
              onOpenBase={openLibraryBase}
              notice={props.agentEditorNotice}
              onClose={props.onAgentEditorClose}
              onSaved={props.onAgentSaved}
              onDeleted={props.onAgentDeleted}
            />
          ) : workflowStudio.draft !== undefined ? (
            // Un workflow s'édite ici, comme un agent ; son schéma occupe la zone principale.
            <WorkflowStudio key={workflowStudio.draft.saved?.id ?? 'new'} canWrite={props.canWrite} />
          ) : sidebarPanel === 'conversation' && props.conversationPanel ? (
            props.conversationPanel
          ) : sidebarPanel === 'connectors' ? (
            <Suspense fallback={null}>
              <ConnectorsPanel key={props.returnedServerId ?? 'list'} isAdmin={props.isAdmin} notice={props.connectionNotice} returnedServerId={props.returnedServerId} onError={props.onError} />
            </Suspense>
          ) : sidebarPanel === 'models' ? (
            <Suspense fallback={null}>
              <ModelsPanel isAdmin={props.isAdmin} onChanged={props.onModelsChanged} onError={props.onError} />
            </Suspense>
          ) : sidebarPanel === 'memory' ? (
            <Suspense fallback={null}>
              <MemoryPanel enabled={props.preferences.memory} onToggle={(memory) => props.onPreferencesChange({ ...props.preferences, memory })} onError={props.onError} />
            </Suspense>
          ) : sidebarPanel === 'knowledge' ? (
            <LibraryPanel agents={agents} projects={projects} canWrite={props.canWrite} openBaseId={libraryBaseId} onOpenBase={setLibraryBaseId} />
          ) : sidebarPanel === 'skills' ? (
            <SkillLibrary canWrite={props.canWrite} />
          ) : sidebarPanel === 'prompts' ? (
            <PromptLibrary prompts={props.prompts} canWrite={props.canWrite} onChange={props.onPromptsChange} onUse={props.onUsePrompt} />
          ) : sidebarPanel === 'admin' && props.isAdmin ? (
            <AdminPanel />
          ) : sidebarPanel === 'settings' ? (
            <SettingsPanel preferences={props.preferences} onPreferencesChange={props.onPreferencesChange} onPreferencesSave={props.onPreferencesSave} onConversationsImported={props.onConversationsImported} />
          ) : sidebarPanel === 'agents' ? (
            <AgentsPanel
              agents={agents}
              activeAgentId={activeAgentId}
              currentUserId={props.currentUserId}
              modelLabel={props.agentModelLabel}
              canWrite={props.canWrite}
              onStart={props.onStartAgent}
              onEdit={props.onEditAgent}
              onDuplicate={props.onDuplicateAgent}
              onDeleted={props.onAgentDeleted}
              onCreate={props.onCreateAgent}
              onSchedule={
                props.canWrite
                  ? (agent) => {
                      setTaskDraft({ agent })
                      props.onSidebarPanelChange('tasks')
                    }
                  : undefined
              }
              onOpenGraph={props.onOpenGraph}
              onTemplateInstalled={props.onTemplateInstalled}
              onError={props.onError}
            />
          ) : sidebarPanel === 'workflows' ? (
            <WorkflowsPanel
              workflows={props.workflows}
              agents={agents}
              canWrite={props.canWrite}
              onChange={props.onWorkflowsChange}
              onAutomate={(workflow) => {
                setTaskDraft({ workflow })
                props.onSidebarPanelChange('tasks')
              }}
              onStarted={props.onOpenSchedule}
              onError={props.onError}
            />
          ) : sidebarPanel === 'tasks' ? (
            <TasksPanel
              agents={agents}
              schedules={tasks.schedules}
              onSchedulesChange={tasks.setSchedules}
              seen={tasks.seen}
              onSeen={tasks.markSeen}
              workflows={props.workflows}
              providers={props.providers}
              draft={taskDraft}
              onDraftChange={setTaskDraft}
              onOpenWorkflow={(id) => {
                const workflow = props.workflows.find((item) => item.id === id)
                if (workflow) workflowStudio.open(workflow)
              }}
              onRefresh={tasks.refresh}
              onOpen={props.onOpenSchedule}
              onError={props.onError}
            />
          ) : sidebarPanel === 'projects' ? (
            projectsPanel()
          ) : (
            <>
              <PanelNew label={creating ? t('sidebar.creating') : t('sidebar.newChat')} onClick={props.onNewChat} disabled={creating} />
              <PanelSearch value={search} onChange={props.onSearchChange} placeholder={t('sidebar.search')} label={t('sidebar.searchLabel')} />

                <>
                  {sidebarPanel === 'chats' && !search && tags.length > 0 && !archivedView && (
                    <div className="sidebar-tags" role="group" aria-label={t('tags.filter')}>
                      {tags.map((tag) => (
                        <button key={tag} type="button" className="sidebar-tag" aria-pressed={activeTag === tag} onClick={() => setTagFilter(activeTag === tag ? null : tag)}>
                          <Tag size={11} />
                          {tag}
                        </button>
                      ))}
                    </div>
                  )}

                  {sidebarPanel === 'chats' && !search && !archivedView && !activeTag && (
                    <section className="sidebar-group">
                      <div className="sidebar-section-label">{t('sidebar.pinned')}</div>
                      {pinnedConversations.map((conversation) =>
                        conversationRow(conversation, <Pin size={15} className="conversation-symbol" />),
                      )}
                      {!historyLoading && pinnedConversations.length === 0 && (
                        <p className="empty-search">{t('sidebar.noPinned')}</p>
                      )}
                    </section>
                  )}

                  <div className="sidebar-section-label">
                    {sidebarPanel === 'pinned' ? t('sidebar.allPinned') : archivedView ? t('archive.title') : activeTag ?? t('sidebar.history')}
                  </div>

                  <div className="conversation-list">
                    {historyLoading && <p className="empty-search">{t('sidebar.loadingHistory')}</p>}

                    {!historyLoading &&
                      historyConversations.map((conversation) =>
                        conversationRow(conversation),
                      )}

                    {!historyLoading && historyConversations.length === 0 && contentHits.length === 0 && (
                      <p className="empty-search">
                        {sidebarPanel === 'pinned'
                          ? t('sidebar.noPinned')
                          : search
                            ? t('sidebar.noResult')
                            : t('sidebar.noConversation')}
                      </p>
                    )}

                    {sidebarPanel === 'chats' && !search && archivedCount > 0 && (
                      <button type="button" className="sidebar-archived-toggle" aria-pressed={archivedView} onClick={() => setShowArchived(!archivedView)}>
                        {archivedView ? <ArrowLeft size={14} /> : <Archive size={14} />}
                        <span>{archivedView ? t('archive.back') : t('archive.show', { count: archivedCount })}</span>
                      </button>
                    )}

                    {contentHits.length > 0 && (
                      <>
                        <div className="sidebar-section-label">{t('sidebar.inMessages')}</div>
                        {contentHits.map((hit) => (
                          <button
                            key={hit.id}
                            type="button"
                            className={`search-hit ${hit.id === activeId ? 'selected' : ''}`}
                            onClick={() => props.onSelectConversation(hit.id)}
                          >
                            <TextSearch size={14} className="conversation-symbol" />
                            <span>
                              <strong>{hit.title}</strong>
                              <small>{hit.snippet}</small>
                            </span>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </>
            </>
          )}

          <footer className="sidebar-bottom">
            <UsageGauge usage={usage} onOpen={props.onOpenUsage} />
            <div className="account-row">
              <div className="user-avatar">
                <img src={brand.logo} alt="" className="user-avatar-logo" />
              </div>

              <div className="account-info">
                <strong>{username}</strong>
                <span>{t('sidebar.session')}</span>
              </div>

              <button
                className="account-menu"
                onClick={props.onLogout}
                aria-label={t('sidebar.logout')}
                title={t('sidebar.logout')}
              >
                <LogOut size={17} />
              </button>
            </div>
          </footer>
        </div>
      </aside>
    </>
  )
}
