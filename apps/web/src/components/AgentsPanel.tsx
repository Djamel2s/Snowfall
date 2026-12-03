import { useState } from 'react'
import { AlarmClock, Copy, MessageSquarePlus, Pencil, ThumbsUp, Trash2, Waypoints } from 'lucide-react'
import { api, type Agent } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { AgentAvatar } from './AgentAvatar'
import { TemplateDetail } from './AgentTemplates'
import { useAgentTemplates } from '../hooks/useAgentTemplates'
import { GridTile, ListEmpty, ListGrid, ListRow, ListRows, ListSection, PanelNew, PanelSearch, RowMenu, SectionAction, ViewToggle } from './ui/List'
import { useCatalogView } from '../lib/catalog-view'

type Props = {
  agents: Agent[]
  activeAgentId: string | null
  currentUserId: string
  /** Nom court du modèle d'un agent (catalogue des fournisseurs). */
  modelLabel: (agent: Agent) => string
  canWrite: boolean
  onStart: (agent: Agent) => void
  onEdit: (agent: Agent) => void
  onDuplicate: (agent: Agent) => void
  /** Agent supprimé (depuis son menu « ⋯ »). */
  onDeleted: (id: string) => void
  onCreate?: (() => void) | undefined
  /** Planifier une tâche récurrente avec cet agent. */
  onSchedule?: ((agent: Agent) => void) | undefined
  onOpenGraph: () => void
  onTemplateInstalled: (agentId: string) => void
  onError: (message: string) => void
}

/**
 * Agents (barre latérale), comme l'historique des conversations : « Nouvel
 * agent », une recherche, puis les miens, ceux partagés avec moi, et le
 * catalogue d'agents prêts à l'emploi. Cliquer un agent démarre une conversation.
 */
export default function AgentsPanel(props: Props) {
  const { agents, activeAgentId, currentUserId, modelLabel, canWrite } = props
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [catalogView, setCatalogView] = useCatalogView('agents')
  const [agentsView, setAgentsView] = useCatalogView('my-agents')
  const templates = useAgentTemplates(props.onError)
  const template = templates.find((item) => item.id === open)

  if (template) {
    return (
      <div className="list-panel">
        <TemplateDetail
          template={template}
          canInstall={canWrite}
          onBack={() => setOpen(null)}
          onError={props.onError}
          onInstalled={(id) => {
            setOpen(null)
            props.onTemplateInstalled(id)
          }}
        />
      </div>
    )
  }

  const needle = query.trim().toLocaleLowerCase()
  const matches = (text: string) => !needle || text.toLocaleLowerCase().includes(needle)
  const shown = agents.filter((agent) => matches(`${agent.name} ${modelLabel(agent)}`))
  const mine = shown.filter((agent) => agent.createdBy === currentUserId)
  const shared = shown.filter((agent) => agent.createdBy !== currentUserId)
  const catalog = templates.filter((item) => matches(`${item.name} ${item.tagline}`))

  const agentActions = (agent: Agent) => (
    <RowMenu
      label={t('menu.more', { name: agent.name })}
      items={[
        { label: t('menu.newChat'), icon: <MessageSquarePlus size={14} />, onSelect: () => props.onStart(agent) },
        agent.canEdit && { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => props.onEdit(agent) },
        props.onSchedule && { label: t('schedules.schedule'), icon: <AlarmClock size={14} />, onSelect: () => props.onSchedule!(agent) },
        props.onCreate && { label: t('agents.duplicateShort'), icon: <Copy size={14} />, onSelect: () => props.onDuplicate(agent) },
        agent.canShare && {
          label: t('common.delete'),
          icon: <Trash2 size={14} />,
          danger: true,
          onSelect: () =>
            void api
              .deleteAgent(agent.id)
              .then(() => props.onDeleted(agent.id))
              .catch((cause: unknown) => props.onError(cause instanceof Error ? cause.message : String(cause))),
        },
      ]}
    />
  )

  const agentTile = (agent: Agent) => (
    <GridTile
      key={agent.id}
      icon={<AgentAvatar avatar={agent.avatar} size={34} />}
      title={agent.name}
      tooltip={`${agent.name} · ${modelLabel(agent)}`}
      selected={agent.id === activeAgentId}
      onClick={() => props.onStart(agent)}
      actions={agentActions(agent)}
    />
  )

  const agentList = (list: Agent[], label: string) =>
    agentsView === 'grid' ? <ListGrid label={label}>{list.map(agentTile)}</ListGrid> : <ListRows>{list.map(agentRow)}</ListRows>

  const agentRow = (agent: Agent) => (
    <ListRow
      key={agent.id}
      icon={<AgentAvatar avatar={agent.avatar} size={22} />}
      title={agent.name}
      subtitle={modelLabel(agent)}
      tooltip={agent.name}
      selected={agent.id === activeAgentId}
      onClick={() => props.onStart(agent)}
      trailing={
        agent.rating ? (
          <span className="list-row-chip ok" title={t('agents.rating', { count: agent.rating.total })}>
            <ThumbsUp size={9} aria-hidden="true" /> {Math.round((agent.rating.up / agent.rating.total) * 100)} %
          </span>
        ) : undefined
      }
      actions={agentActions(agent)}
    />
  )

  return (
    <div className="list-panel">
      {props.onCreate && <PanelNew label={t('agents.new')} onClick={props.onCreate} />}
      <PanelSearch value={query} onChange={setQuery} placeholder={t('agents.search')} />

      <ListSection
        label={t('agents.mineTitle')}
        actions={
          agents.length > 0 ? (
            <>
              <SectionAction label={t('graph.open')} onClick={props.onOpenGraph}>
                <Waypoints size={14} />
              </SectionAction>
              <ViewToggle view={agentsView} onChange={setAgentsView} />
            </>
          ) : undefined
        }
      >
        {mine.length ? agentList(mine, t('agents.mineTitle')) : <ListEmpty>{needle ? t('agents.noMatch') : t('agents.noneMine')}</ListEmpty>}
      </ListSection>

      {shared.length > 0 && (
        <ListSection label={t('agents.sharedTitle')}>
          {agentList(shared, t('agents.sharedTitle'))}
        </ListSection>
      )}

      {catalog.length > 0 && (
        <ListSection label={t('templates.tabCatalog')} actions={<ViewToggle view={catalogView} onChange={setCatalogView} />}>
          {catalogView === 'grid' ? (
            <ListGrid label={t('templates.tabCatalog')}>
              {catalog.map((item) => (
                <GridTile key={item.id} icon={<AgentAvatar avatar={item.avatar} size={34} />} title={item.name} label={t('templates.open', { name: item.name })} tooltip={item.tagline} onClick={() => setOpen(item.id)} />
              ))}
            </ListGrid>
          ) : (
            <ListRows>
              {catalog.map((item) => (
                <ListRow
                  key={item.id}
                  icon={<AgentAvatar avatar={item.avatar} size={22} />}
                  title={item.name}
                  subtitle={item.tagline}
                  label={t('templates.open', { name: item.name })}
                  tooltip={item.tagline}
                  onClick={() => setOpen(item.id)}
                  trailing={
                    item.evaluation.measured ? (
                      <span className="list-row-chip ok" title={t('templates.measuredShort')}>
                        {item.evaluation.measured.passed}/{item.evaluation.measured.total}
                      </span>
                    ) : undefined
                  }
                />
              ))}
            </ListRows>
          )}
        </ListSection>
      )}
    </div>
  )
}
