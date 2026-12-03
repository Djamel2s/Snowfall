import { Play, X } from 'lucide-react'
import { useI18n } from '../../lib/i18n'
import { blankStep, insertStep, moveStep, removeStep } from '../../lib/workflow-edit'
import { useWorkflowStudio } from './studio'
import WorkflowEmblem from './WorkflowEmblem'
import WorkflowFlow from './WorkflowFlow'

/**
 * Zone principale d'un workflow ouvert : son schéma seul, en grand, comme n8n.
 * Tout se règle dans le studio, à gauche ; cliquer un bloc y ouvre son étape, et
 * le « + » d'une liaison y ajoute une étape à cet endroit.
 */
export default function WorkflowCanvas({ canWrite }: { canWrite: boolean }) {
  const { t } = useI18n()
  const studio = useWorkflowStudio()
  const { draft, agents, tools, servers, providers, runs } = studio
  if (!draft) return null
  const run = studio.dirty ? null : (runs.find((item) => item.id === draft.shownRun) ?? runs[0] ?? null)

  return (
    <section className="my-usage workflow-editor" aria-label={t('workflows.editor')}>
      <header className="agent-graph-bar">
        <WorkflowEmblem look={draft.look} steps={draft.steps} size={26} />
        <strong>{draft.name.trim() || t('workflows.new')}</strong>
        <span className="agent-graph-hint">{t('workflows.canvasHint')}</span>
        {canWrite && draft.saved && (
          <button type="button" className="workflow-action" onClick={() => void studio.launch()} disabled={studio.busy || studio.dirty} title={studio.dirty ? t('workflows.saveFirst') : undefined}>
            <Play size={14} />
            {t('workflows.run')}
          </button>
        )}
        <button type="button" className="icon-button" aria-label={t('common.close')} title={t('common.close')} onClick={studio.close}>
          <X size={16} />
        </button>
      </header>
      <div className="workflow-stage">
        <WorkflowFlow
          steps={draft.steps}
          agents={agents}
          servers={servers}
          providers={providers}
          trigger="manual"
          run={run}
          fit={{ node: 220, trigger: 150, height: 108 }}
          selected={draft.selected}
          onSelect={(index) => {
            studio.update((current) => ({ ...current, selected: index }))
            studio.showSidebar()
          }}
          {...(canWrite
            ? {
                onInsert: (index: number) => {
                  const firstModel = providers[0]?.models[0] ? { provider: providers[0].id, model: providers[0].models[0].id } : undefined
                  const step = blankStep(agents.length || firstModel ? 'agent' : 'tool', { agentId: agents[0]?.id, model: firstModel, tool: tools[0] })
                  if (step) studio.update((current) => ({ ...current, steps: insertStep(current.steps, index, step), selected: index }))
                },
                onMove: (index: number, by: -1 | 1) => studio.update((current) => ({ ...current, steps: moveStep(current.steps, index, by), selected: index + by })),
                onRemove: (index: number) => studio.update((current) => ({ ...current, steps: removeStep(current.steps, index), selected: null })),
              }
            : {})}
        />
      </div>
    </section>
  )
}
