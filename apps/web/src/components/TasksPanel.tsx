import { useState, type ReactNode } from 'react'
import { BellRing, CalendarCheck, ClipboardCheck, Copy, Eye, FileText, Newspaper, Pause, Play, Sunrise, Trash2, Workflow as WorkflowIcon } from 'lucide-react'
import { api, type Agent, type AgentSchedule, type ModelSelection, type ProviderCatalog, type Workflow, type WorkflowStep } from '../lib/api'
import { modelLabel, usableProviders } from '../lib/responder'
import { providerLabels } from '../lib/provider-labels'
import { useCatalogView } from '../lib/catalog-view'
import { formatDate, useI18n } from '../lib/i18n'
import { triggerOf } from '../lib/workflow-edit'
import { isUnseen } from '../hooks/useSchedules'
import { AgentAvatar, ProviderLogo } from './AgentAvatar'
import { GridTile, ListEmpty, ListGrid, ListRow, ListRows, ListSection, PanelNew, PanelSearch, RowMenu, SectionAction, ViewToggle } from './ui/List'
import { CreationStudio, Section, StudioName } from './ui/Studio'
import WorkflowFlow from './workflows/WorkflowFlow'
import WorkflowEmblem from './workflows/WorkflowEmblem'
import TaskEmblem from './TaskEmblem'
import { lookOf } from '../lib/workflow-look'

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]
const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris'

/** Quand la tâche part : chaque jour, chaque semaine, document ajouté, à la main, appel d'une application. */
type When = 'daily' | 'weekly' | 'knowledge' | 'manual' | 'webhook'

/** Tâche prête à l'emploi : un nom, une consigne et un rythme ; on choisit l'agent. */
type Template = { id: 'brief' | 'monday' | 'watch' | 'friday' | 'digest'; icon: ReactNode; kind: When; hour: number; weekday: number }

const TEMPLATES: Template[] = [
  { id: 'brief', icon: <Sunrise size={22} />, kind: 'daily', hour: 8, weekday: 1 },
  { id: 'monday', icon: <CalendarCheck size={22} />, kind: 'weekly', hour: 9, weekday: 1 },
  { id: 'watch', icon: <Newspaper size={22} />, kind: 'weekly', hour: 8, weekday: 1 },
  { id: 'friday', icon: <ClipboardCheck size={22} />, kind: 'weekly', hour: 17, weekday: 5 },
  { id: 'digest', icon: <FileText size={22} />, kind: 'knowledge', hour: 9, weekday: 1 },
]

/** Modèle du catalogue : pas encore de cible (cercle en pointillés, son icône), et son déclencheur. */
function templateEmblem(item: Template, size: number) {
  return (
    <TaskEmblem when={item.kind} size={size}>
      <span className="task-ghost" style={{ width: size, height: size }}>
        {item.icon}
      </span>
    </TaskEmblem>
  )
}

/** Ouvert depuis « ⋯ » d'un agent (Planifier) ou d'un workflow (Automatiser) : cette cible choisie. */
export type TaskDraft = { agent?: Agent; workflow?: Workflow; kind?: AgentSchedule['kind'] }

type Props = {
  agents: Agent[]
  workflows: Workflow[]
  /** Modèles d'IA du chat (filtrés ici : configurés et autorisés). */
  providers: ProviderCatalog[]
  schedules: AgentSchedule[]
  onSchedulesChange: (next: AgentSchedule[] | ((current: AgentSchedule[]) => AgentSchedule[])) => void
  seen: Record<string, string>
  onSeen: (schedule: AgentSchedule) => void
  /** undefined : la liste ; null : nouvelle tâche ; sinon nouvelle tâche, cette cible choisie. */
  draft: TaskDraft | null | undefined
  onDraftChange: (draft: TaskDraft | null | undefined) => void
  onRefresh: () => Promise<void>
  onOpen: (conversationId: string) => void
  /** Tâche d'un workflow : ses exécutions se suivent dans l'éditeur. */
  onOpenWorkflow: (workflowId: string) => void
  onError: (message: string) => void
}

/** Ce que la tâche lance, en schéma : son déclencheur, puis l'agent, le modèle ou les étapes du workflow. */
function stepsOf(schedule: Pick<AgentSchedule, 'agentId' | 'workflowId' | 'prompt' | 'model'>, workflows: Workflow[]): WorkflowStep[] {
  if (schedule.agentId) return [{ kind: 'agent', agentId: schedule.agentId, instruction: schedule.prompt }]
  if (schedule.model) return [{ kind: 'model', ...schedule.model, instruction: schedule.prompt }]
  return workflows.find((workflow) => workflow.id === schedule.workflowId)?.definition.steps ?? []
}

/**
 * Tâches, au format des autres panneaux : « Nouvelle tâche », la recherche, mes
 * tâches (chacune avec son schéma : déclencheur → ce qu'elle lance), puis un
 * catalogue de tâches prêtes à l'emploi. Une tâche lance un agent ou un workflow,
 * chaque jour, chaque semaine, quand un document arrive dans une base, à la main,
 * ou quand une application appelle son adresse secrète.
 */
export default function TasksPanel({ agents, workflows, providers: allProviders, schedules, onSchedulesChange, seen, onSeen, draft, onDraftChange, onRefresh, onOpen, onOpenWorkflow, onError }: Props) {
  const { t, locale } = useI18n()
  const providers = usableProviders(allProviders)
  const [permission, setPermission] = useState(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission))
  const [query, setQuery] = useState('')
  const [template, setTemplate] = useState<Template | null>(null)
  // En liste par défaut : le schéma de chaque tâche (déclencheur → ce qu'elle lance) s'y lit.
  const [mineView, setMineView] = useCatalogView('tasks', 'list')
  const [catalogView, setCatalogView] = useCatalogView('task-templates')

  async function run(action: () => Promise<void>) {
    try {
      await action()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  if (draft !== undefined) {
    const close = () => {
      setTemplate(null)
      onDraftChange(undefined)
    }
    return (
      <TaskForm
        key={template?.id ?? draft?.workflow?.id ?? draft?.agent?.id ?? 'blank'}
        agents={agents}
        workflows={workflows}
        providers={providers}
        draft={draft}
        template={template}
        onClose={close}
        onCreated={(created) => onSchedulesChange((list) => [...list, created])}
      />
    )
  }

  const replace = (next: AgentSchedule) => onSchedulesChange((list) => list.map((item) => (item.id === next.id ? next : item)))
  const when = (schedule: AgentSchedule) =>
    schedule.kind === 'knowledge'
      ? t('schedules.onDocument')
      : schedule.kind === 'manual'
        ? t('schedules.manual')
        : schedule.kind === 'webhook'
          ? t('schedules.webhook')
          : schedule.enabled && schedule.nextRunAt
            ? t('schedules.next', { date: formatDate(schedule.nextRunAt, locale) })
            : t('schedules.disabled')
  const status = (schedule: AgentSchedule) => `${when(schedule)}${schedule.lastStatus ? ` · ${t(`schedules.status.${schedule.lastStatus}`)}` : ''}`
  const open = (schedule: AgentSchedule) => {
    onSeen(schedule)
    if (schedule.conversationId) onOpen(schedule.conversationId)
    else if (schedule.workflowId) onOpenWorkflow(schedule.workflowId)
  }
  const pickTemplate = (item: Template) => {
    setTemplate(item)
    onDraftChange(null)
  }

  const needle = query.trim().toLocaleLowerCase()
  const matches = (text: string) => !needle || text.toLocaleLowerCase().includes(needle)
  const targetName = (schedule: AgentSchedule) =>
    (schedule.agentId
      ? agents.find((item) => item.id === schedule.agentId)?.name
      : schedule.model
        ? modelLabel(providers, schedule.model)
        : workflows.find((item) => item.id === schedule.workflowId)?.name) ?? ''
  const mine = schedules.filter((schedule) => matches(`${schedule.name} ${schedule.prompt} ${targetName(schedule)}`))
  const catalog = TEMPLATES.filter((item) => matches(`${t(`tasks.template.${item.id}.name`)} ${t(`tasks.template.${item.id}.prompt`)}`))

  const menu = (schedule: AgentSchedule) => (
    <RowMenu
      label={t('menu.more', { name: schedule.name })}
      items={[
        { label: schedule.workflowId ? t('tasks.runs') : t('tasks.result'), icon: <Eye size={14} />, onSelect: () => open(schedule) },
        schedule.enabled && {
          label: schedule.kind === 'webhook' ? t('schedules.tryNow') : t('schedules.runNow'),
          icon: <Play size={14} />,
          // Le résultat arrive en quelques secondes : on regarde à nouveau peu après.
          onSelect: () =>
            void run(async () => {
              await api.runSchedule(schedule.id)
              for (const delay of [3000, 10000, 30000]) setTimeout(() => void onRefresh().catch(() => undefined), delay)
            }),
        },
        {
          label: schedule.enabled ? t('tasks.pause') : t('tasks.resume'),
          icon: schedule.enabled ? <Pause size={14} /> : <Play size={14} />,
          onSelect: () => void run(async () => replace(await api.setScheduleEnabled(schedule.id, !schedule.enabled))),
        },
        {
          label: t('common.delete'),
          icon: <Trash2 size={14} />,
          danger: true,
          onSelect: () =>
            void run(async () => {
              await api.deleteSchedule(schedule.id)
              onSchedulesChange((list) => list.filter((item) => item.id !== schedule.id))
            }),
        },
      ]}
    />
  )
  // Qui travaille (sa cible), et quand (pastille du déclencheur).
  const avatar = (schedule: AgentSchedule, size: number) => (
    <TaskEmblem when={schedule.kind === 'schedule' ? (schedule.rule?.cadence ?? 'daily') : schedule.kind} size={size}>
      {target(schedule, size)}
    </TaskEmblem>
  )
  const target = (schedule: AgentSchedule, size: number) => {
    if (schedule.workflowId) {
      const workflow = workflows.find((item) => item.id === schedule.workflowId)
      return <WorkflowEmblem look={lookOf(workflow?.definition.look, schedule.workflowId)} steps={workflow?.definition.steps ?? []} size={size} />
    }
    if (schedule.model) return <ProviderLogo provider={schedule.model.provider} size={size} />
    const agent = agents.find((item) => item.id === schedule.agentId)
    return agent ? <AgentAvatar avatar={agent.avatar} size={size} /> : <span className="task-ghost" style={{ width: size, height: size }} />
  }

  return (
    <div className="list-panel tasks-panel">
      <PanelNew label={t('tasks.new')} onClick={() => onDraftChange(null)} disabled={agents.length === 0 && workflows.length === 0 && providers.length === 0} />
      <PanelSearch value={query} onChange={setQuery} placeholder={t('tasks.search')} />

      <ListSection
        label={t('schedules.title')}
        actions={
          <>
            {/* Notifications du navigateur : demandées d'un geste, jamais d'office. */}
            {permission === 'default' && schedules.length > 0 && (
              <SectionAction label={t('tasks.notify')} onClick={() => void Notification.requestPermission().then(setPermission)}>
                <BellRing size={14} />
              </SectionAction>
            )}
            {mine.length > 0 && <ViewToggle view={mineView} onChange={setMineView} />}
          </>
        }
      >
        {mine.length ? (
          mineView === 'grid' ? (
            <ListGrid label={t('schedules.title')}>
              {mine.map((schedule) => (
                <GridTile
                  key={schedule.id}
                  icon={avatar(schedule, 34)}
                  title={schedule.name}
                  tooltip={`${schedule.name} · ${status(schedule)}`}
                  onClick={() => open(schedule)}
                  badge={
                    isUnseen(schedule, seen) ? (
                      <span className="grid-tile-added" role="img" aria-label={t('tasks.unseen')} title={t('tasks.unseen')} />
                    ) : !schedule.enabled ? (
                      <span className="grid-tile-added muted" role="img" aria-label={t('schedules.disabled')} title={t('schedules.disabled')} />
                    ) : undefined
                  }
                  actions={menu(schedule)}
                />
              ))}
            </ListGrid>
          ) : (
            <ListRows label={t('schedules.title')}>
              {mine.map((schedule) => (
                <ListRow
                  key={schedule.id}
                  icon={avatar(schedule, 22)}
                  title={schedule.name}
                  label={schedule.name}
                  subtitle={
                    <span className="task-subtitle">
                      <WorkflowFlow steps={stepsOf(schedule, workflows)} agents={agents} providers={providers} trigger={triggerOf(schedule.kind)} compact />
                      <span>{status(schedule)}</span>
                    </span>
                  }
                  tooltip={schedule.workflowId ? t('tasks.runs') : t('tasks.result')}
                  onClick={() => open(schedule)}
                  trailing={isUnseen(schedule, seen) ? <span className="list-row-chip ok">{t('tasks.unseen')}</span> : !schedule.enabled ? <span className="list-row-chip muted">{t('schedules.disabled')}</span> : undefined}
                  actions={menu(schedule)}
                />
              ))}
            </ListRows>
          )
        ) : (
          <ListEmpty>{needle ? t('tasks.noMatch') : agents.length || providers.length ? t('tasks.empty') : t('tasks.noAgent')}</ListEmpty>
        )}
      </ListSection>

      {/* Catalogue : une tâche prête à l'emploi ouvre le formulaire pré-rempli ; on choisit l'agent. */}
      {catalog.length > 0 && (agents.length > 0 || providers.length > 0) && (
        <ListSection label={t('tasks.catalog')} actions={<ViewToggle view={catalogView} onChange={setCatalogView} />}>
          {catalogView === 'grid' ? (
            <ListGrid label={t('tasks.catalog')}>
              {catalog.map((item) => (
                <GridTile
                  key={item.id}
                  icon={templateEmblem(item, 34)}
                  title={t(`tasks.template.${item.id}.name`)}
                  tooltip={t(`tasks.template.${item.id}.prompt`)}
                  onClick={() => pickTemplate(item)}
                />
              ))}
            </ListGrid>
          ) : (
            <ListRows label={t('tasks.catalog')}>
              {catalog.map((item) => (
                <ListRow
                  key={item.id}
                  icon={templateEmblem(item, 22)}
                  title={t(`tasks.template.${item.id}.name`)}
                  subtitle={t(`tasks.template.${item.id}.prompt`)}
                  tooltip={t(`tasks.template.${item.id}.prompt`)}
                  onClick={() => pickTemplate(item)}
                />
              ))}
            </ListRows>
          )}
        </ListSection>
      )}
    </div>
  )
}

/** Option « model:fournisseur:modèle » : ce modèle, s'il est proposé. */
function modelOf(value: string, providers: ProviderCatalog[]): ModelSelection | null {
  const [kind, provider, ...rest] = value.split(':')
  const id = rest.join(':')
  const found = kind === 'model' ? providers.find((item) => item.id === provider) : undefined
  return found && found.models.some((item) => item.id === id) ? { provider: found.id, model: id } : null
}

const KIND: Record<When, AgentSchedule['kind']> = { daily: 'schedule', weekly: 'schedule', knowledge: 'knowledge', manual: 'manual', webhook: 'webhook' }
const WHEN_OF: Partial<Record<AgentSchedule['kind'], When>> = { knowledge: 'knowledge', manual: 'manual', webhook: 'webhook' }

/**
 * Nouvelle tâche, au format des autres créations : ce qu'elle lance (un agent ou
 * un workflow), son nom, sa consigne, quand, et en tête son schéma. Une tâche
 * « appel d'une application » montre ensuite son adresse secrète, une seule fois.
 */
function TaskForm({
  agents,
  workflows,
  providers,
  draft,
  template,
  onClose,
  onCreated,
}: {
  agents: Agent[]
  workflows: Workflow[]
  providers: ProviderCatalog[]
  draft: TaskDraft | null
  template: Template | null
  onClose: () => void
  onCreated: (created: AgentSchedule) => void
}) {
  const { t, locale } = useI18n()
  // « Agent » : un agent OU un modèle d'IA (comme le sélecteur du chat).
  const [target, setTarget] = useState<'agent' | 'workflow'>(draft?.workflow ? 'workflow' : agents.length || providers.length ? 'agent' : 'workflow')
  // Modèle « document ajouté » : de préférence un agent qui lit une base.
  const preferred = draft?.agent ?? (template?.kind === 'knowledge' ? agents.find((item) => item.tools.includes('search_knowledge')) : undefined) ?? agents[0]
  const firstModel = providers[0]?.models[0] ? `model:${providers[0].id}:${providers[0].models[0].id}` : ''
  const [responder, setResponder] = useState(preferred ? `agent:${preferred.id}` : firstModel)
  const [workflowId, setWorkflowId] = useState(draft?.workflow?.id ?? workflows[0]?.id ?? '')
  const [name, setName] = useState(template ? t(`tasks.template.${template.id}.name`) : (draft?.workflow?.name ?? ''))
  const [prompt, setPrompt] = useState(template ? t(`tasks.template.${template.id}.prompt`) : '')
  const [kind, setKind] = useState<When>(template?.kind ?? (draft?.kind ? (WHEN_OF[draft.kind] ?? 'weekly') : 'weekly'))
  const [hour, setHour] = useState(template?.hour ?? 9)
  const [weekday, setWeekday] = useState(template?.weekday ?? 1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hookUrl, setHookUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const agent = target === 'agent' && responder.startsWith('agent:') ? agents.find((item) => `agent:${item.id}` === responder) : undefined
  const model = target === 'agent' ? modelOf(responder, providers) : null
  const workflow = target === 'workflow' ? workflows.find((item) => item.id === workflowId) : undefined
  // Déclencheur « document ajouté » : un agent qui lit une base (pour un workflow, son premier agent).
  const watched = agent ?? agents.find((item) => item.id === workflow?.definition.steps.find((step) => step.kind === 'agent')?.agentId)
  const canTrigger = Boolean(watched?.tools.includes('search_knowledge'))
  const effective = kind === 'knowledge' && !canTrigger ? 'weekly' : kind
  const day = (value: number) => new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(Date.UTC(2026, 9, 18 + value)))
  const ready = target === 'agent' ? Boolean(agent || model) : Boolean(workflow)
  const targetLabel = agent?.name ?? (model ? modelLabel(providers, model) : workflow?.name)

  async function submit() {
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      const created = await api.createSchedule({
        ...(agent ? { agentId: agent.id } : model ? { model } : { workflowId: workflow!.id }),
        name: name.trim() || targetLabel || '',
        prompt: prompt.trim(),
        timezone: timezone(),
        kind: KIND[effective],
        ...(effective === 'daily' || effective === 'weekly' ? { cadence: effective, hour, ...(effective === 'weekly' ? { weekday } : {}) } : {}),
      })
      const { hookUrl: url, ...schedule } = created
      onCreated(schedule)
      // Adresse secrète : montrée maintenant, plus jamais ensuite.
      if (url) {
        setHookUrl(url)
        setBusy(false)
      } else onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  if (hookUrl) {
    return (
      <CreationStudio title={t('tasks.hookTitle')} onClose={onClose} onSubmit={onClose} submitLabel={t('tasks.hookDone')}>
        <Section label={t('tasks.hookUrl')} hint={t('tasks.hookOnce')}>
          <div className="task-hook">
            <code aria-label={t('tasks.hookUrl')}>{hookUrl}</code>
            <button
              type="button"
              className="icon-button"
              aria-label={t('tasks.hookCopy')}
              title={t('tasks.hookCopy')}
              onClick={() => void navigator.clipboard?.writeText(hookUrl).then(() => setCopied(true)).catch(() => undefined)}
            >
              <Copy size={14} />
            </button>
          </div>
          {copied && <p className="settings-hint" role="status">{t('tasks.hookCopied')}</p>}
        </Section>
        <Section label={t('tasks.hookHow')}>
          <pre className="task-hook-example">{`curl -X POST ${hookUrl} \\\n  -H "Content-Type: application/json" \\\n  -d '{"text": "…"}'`}</pre>
          <p className="settings-hint">{t('tasks.hookSafety')}</p>
        </Section>
      </CreationStudio>
    )
  }

  const whenOptions: When[] = ['daily', 'weekly', ...(canTrigger ? ['knowledge' as const] : []), 'manual', 'webhook']
  return (
    <CreationStudio title={t('tasks.new')} onClose={onClose} onSubmit={submit} submitLabel={t('schedules.create')} disabled={!ready || prompt.trim().length < 3} busy={busy} error={error}>
      {/* Ce qui se passera, en schéma : le déclencheur, puis ce que la tâche lance. */}
      {ready && (
        <div className="task-preview">
          <WorkflowFlow steps={stepsOf({ agentId: agent?.id ?? null, workflowId: workflow?.id ?? null, model, prompt }, workflows)} agents={agents} providers={providers} trigger={triggerOf(KIND[effective])} compact />
        </div>
      )}
      <Section label={t('tasks.target')} hint={kind === 'knowledge' && !canTrigger ? t('tasks.needsBase') : undefined}>
        <div className="settings-segmented" role="radiogroup" aria-label={t('tasks.target')}>
          {(['agent', 'workflow'] as const).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={target === value} disabled={value === 'agent' ? !agents.length && !providers.length : !workflows.length} onClick={() => setTarget(value)}>
              {t(`tasks.target.${value}`)}
            </button>
          ))}
        </div>
        {target === 'agent' ? (
          <div className="task-agent">
            {agent ? <AgentAvatar avatar={agent.avatar} size={28} /> : model ? <ProviderLogo provider={model.provider} size={24} /> : null}
            <select value={responder} aria-label={t('tasks.agent')} onChange={(event) => setResponder(event.target.value)}>
              {agents.length > 0 && (
                <optgroup label={t('workflows.groupAgents')}>
                  {agents.map((item) => (
                    <option key={item.id} value={`agent:${item.id}`}>
                      {item.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {providers.map((provider) => (
                <optgroup key={provider.id} label={t('workflows.groupModels', { provider: providerLabels[provider.id] })}>
                  {provider.models.map((item) => (
                    <option key={item.id} value={`model:${provider.id}:${item.id}`}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        ) : (
          <div className="task-agent">
            {workflow ? <WorkflowEmblem look={lookOf(workflow.definition.look, workflow.id)} steps={workflow.definition.steps} size={28} /> : <WorkflowIcon size={20} />}
            <select value={workflowId} aria-label={t('tasks.workflow')} onChange={(event) => setWorkflowId(event.target.value)}>
              {workflows.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </Section>
      <StudioName value={name} onChange={setName} label={t('schedules.name')} placeholder={targetLabel ?? t('schedules.name')} maxLength={60} required={false} />
      <Section label={t('schedules.prompt')} hint={target === 'workflow' ? t('tasks.workflowPrompt') : undefined}>
        <textarea className="studio-instructions creation-short" aria-label={t('schedules.prompt')} rows={4} maxLength={4000} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
      </Section>
      <Section label={t('schedules.when')} hint={effective === 'webhook' ? t('tasks.webhookHint') : effective === 'manual' ? t('tasks.manualHint') : t('schedules.hint')}>
        <div className="settings-segmented wrap" role="radiogroup" aria-label={t('schedules.when')}>
          {whenOptions.map((value) => (
            <button key={value} type="button" role="radio" aria-checked={effective === value} onClick={() => setKind(value)}>
              {t(`schedules.${value}`)}
            </button>
          ))}
        </div>
        {(effective === 'daily' || effective === 'weekly') && (
          <div className="agent-schedule-row">
            {effective === 'weekly' && (
              <select value={weekday} aria-label={t('schedules.weekday')} onChange={(event) => setWeekday(Number(event.target.value))}>
                {WEEKDAYS.map((value) => (
                  <option key={value} value={value}>
                    {day(value)}
                  </option>
                ))}
              </select>
            )}
            <select value={hour} aria-label={t('schedules.hour')} onChange={(event) => setHour(Number(event.target.value))}>
              {Array.from({ length: 24 }, (_, value) => (
                <option key={value} value={value}>
                  {`${String(value).padStart(2, '0')}:00`}
                </option>
              ))}
            </select>
          </div>
        )}
      </Section>
    </CreationStudio>
  )
}
