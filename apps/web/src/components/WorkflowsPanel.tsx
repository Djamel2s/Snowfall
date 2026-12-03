import { useEffect, useState } from 'react'
import { AlarmClock, Pencil, Play, Trash2, Waypoints } from 'lucide-react'
import { api, type Agent, type Workflow, type WorkflowTemplate } from '../lib/api'
import { useCatalogView } from '../lib/catalog-view'
import { useI18n } from '../lib/i18n'
import { GridTile, ListEmpty, ListGrid, ListRow, ListRows, ListSection, PanelNew, PanelSearch, RowMenu, SectionAction, ViewToggle } from './ui/List'
import { useWorkflowStudio } from './workflows/studio'
import WorkflowEmblem from './workflows/WorkflowEmblem'
import { lookOf } from '../lib/workflow-look'
import WorkflowFlow from './workflows/WorkflowFlow'

type Props = {
  workflows: Workflow[]
  agents: Agent[]
  canWrite: boolean
  onChange: (next: Workflow[] | ((current: Workflow[]) => Workflow[])) => void
  /** Automatiser : ouvre Tâches, ce workflow choisi. */
  onAutomate: (workflow: Workflow) => void
  /** Lancé à la main : ouvre la conversation de l'exécution. */
  onStarted: (conversationId: string) => void
  onError: (message: string) => void
}

/**
 * Workflows, au format des agents : « Nouveau workflow », la recherche, la carte
 * des workflows, mes workflows (grille de flocons ou liste avec leur schéma),
 * puis le catalogue. Un workflow s'édite dans la barre latérale, son schéma en grand.
 */
export default function WorkflowsPanel({ workflows, agents, canWrite, onChange, onAutomate, onStarted, onError }: Props) {
  const { t } = useI18n()
  const studio = useWorkflowStudio()
  const [query, setQuery] = useState('')
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([])
  const [installing, setInstalling] = useState<string | null>(null)
  const [mineView, setMineView] = useCatalogView('workflows')
  // Nouveau nom de préférence : un ancien choix « liste » (quand c'était le défaut) est oublié.
  const [catalogView, setCatalogView] = useCatalogView('workflow-catalog')

  useEffect(() => {
    let cancelled = false
    api
      .workflowTemplates()
      .then((items) => !cancelled && setTemplates(items))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  async function run(action: () => Promise<void>) {
    try {
      await action()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const install = (template: WorkflowTemplate) =>
    void run(async () => {
      setInstalling(template.id)
      try {
        const { workflow } = await api.installWorkflowTemplate(template.id)
        onChange((list) => [workflow, ...list])
        studio.open(workflow)
      } finally {
        setInstalling(null)
      }
    })

  const needle = query.trim().toLocaleLowerCase()
  const matches = (text: string) => !needle || text.toLocaleLowerCase().includes(needle)
  const mine = workflows.filter((workflow) => matches(`${workflow.name} ${workflow.definition.steps.map((step) => step.instruction).join(' ')}`))
  const catalog = templates.filter((template) => matches(`${template.name} ${template.description}`))
  const emblem = (workflow: Workflow, size: number) => <WorkflowEmblem look={lookOf(workflow.definition.look, workflow.id)} steps={workflow.definition.steps} size={size} />

  const menu = (workflow: Workflow) => (
    <RowMenu
      label={t('menu.more', { name: workflow.name })}
      items={[
        { label: t('workflows.open'), icon: <Pencil size={14} />, onSelect: () => studio.open(workflow) },
        canWrite && {
          label: t('workflows.run'),
          icon: <Play size={14} />,
          onSelect: () => void run(async () => onStarted((await api.runWorkflow(workflow.id)).conversationId)),
        },
        canWrite && { label: t('workflows.automate'), icon: <AlarmClock size={14} />, onSelect: () => onAutomate(workflow) },
        canWrite && {
          label: t('common.delete'),
          icon: <Trash2 size={14} />,
          danger: true,
          onSelect: () =>
            void run(async () => {
              await api.deleteWorkflow(workflow.id)
              onChange((list) => list.filter((item) => item.id !== workflow.id))
            }),
        },
      ]}
    />
  )

  return (
    <div className="list-panel workflows-panel">
      {canWrite && <PanelNew label={t('workflows.new')} onClick={() => studio.open(null)} />}
      <PanelSearch value={query} onChange={setQuery} placeholder={t('workflows.search')} />

      <ListSection
        label={t('workflows.mine')}
        actions={
          workflows.length > 0 ? (
            <>
              <SectionAction label={t('workflows.mapOpen')} onClick={studio.openMap}>
                <Waypoints size={14} />
              </SectionAction>
              <ViewToggle view={mineView} onChange={setMineView} />
            </>
          ) : undefined
        }
      >
        {mine.length ? (
          mineView === 'grid' ? (
            <ListGrid label={t('workflows.mine')}>
              {mine.map((workflow) => (
                <GridTile
                  key={workflow.id}
                  icon={emblem(workflow, 40)}
                  title={workflow.name}
                  tooltip={`${workflow.name} · ${t('workflows.stepsCount', { count: workflow.definition.steps.length })}`}
                  onClick={() => studio.open(workflow)}
                  selected={studio.draft?.saved?.id === workflow.id}
                  actions={menu(workflow)}
                />
              ))}
            </ListGrid>
          ) : (
            <ListRows label={t('workflows.mine')}>
              {mine.map((workflow) => (
                <ListRow
                  key={workflow.id}
                  icon={emblem(workflow, 26)}
                  title={workflow.name}
                  label={workflow.name}
                  subtitle={<WorkflowFlow steps={workflow.definition.steps} agents={agents} compact />}
                  tooltip={t('workflows.open')}
                  onClick={() => studio.open(workflow)}
                  selected={studio.draft?.saved?.id === workflow.id}
                  actions={menu(workflow)}
                />
              ))}
            </ListRows>
          )
        ) : (
          <ListEmpty>{needle ? t('workflows.noMatch') : t('workflows.empty')}</ListEmpty>
        )}
      </ListSection>

      {/* Catalogue : installer un modèle installe aussi ses agents, puis l'ouvre. */}
      {canWrite && catalog.length > 0 && (
        <ListSection label={t('workflows.catalog')} actions={<ViewToggle view={catalogView} onChange={setCatalogView} />}>
          {catalogView === 'grid' ? (
            <ListGrid label={t('workflows.catalog')}>
              {catalog.map((template) => (
                <GridTile
                  key={template.id}
                  icon={<WorkflowEmblem look={lookOf(template.look, template.id)} steps={template.steps} size={40} />}
                  title={installing === template.id ? t('workflows.installing') : template.name}
                  label={template.name}
                  tooltip={`${template.description} · ${t('workflows.install')}`}
                  onClick={() => installing === null && install(template)}
                />
              ))}
            </ListGrid>
          ) : (
            <ListRows label={t('workflows.catalog')}>
              {catalog.map((template) => (
                <ListRow
                  key={template.id}
                  icon={<WorkflowEmblem look={lookOf(template.look, template.id)} steps={template.steps} size={26} />}
                  title={installing === template.id ? t('workflows.installing') : template.name}
                  label={template.name}
                  subtitle={template.description}
                  tooltip={t('workflows.install')}
                  onClick={() => installing === null && install(template)}
                  trailing={<span className="list-row-chip muted">{t('workflows.stepsCount', { count: template.steps.length })}</span>}
                />
              ))}
            </ListRows>
          )}
        </ListSection>
      )}
    </div>
  )
}
