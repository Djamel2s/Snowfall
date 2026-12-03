import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { api, type AgentSchedule } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { triggerOf } from '../../lib/workflow-edit'
import { useWorkflowStudio } from './studio'
import WorkflowEmblem from './WorkflowEmblem'
import { lookOf } from '../../lib/workflow-look'
import WorkflowFlow from './WorkflowFlow'

/**
 * Carte des workflows, comme la carte des agents : tous les workflows d'un coup,
 * un par ligne, avec le déclencheur de leur tâche. Survoler un agent l'allume
 * dans chaque workflow où il sert : on voit d'un coup d'œil qui fait quoi, où.
 */
export default function WorkflowMap() {
  const { t } = useI18n()
  const studio = useWorkflowStudio()
  const [tasks, setTasks] = useState<AgentSchedule[]>([])
  const [hovered, setHovered] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    api
      .listSchedules()
      .then((items) => !cancelled && setTasks(items))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const usage = hovered ? studio.workflows.filter((workflow) => workflow.definition.steps.some((step) => step.kind === 'agent' && step.agentId === hovered)).length : 0
  const hoveredName = hovered ? studio.agents.find((agent) => agent.id === hovered)?.name : undefined

  return (
    <section className="my-usage workflow-map" aria-label={t('workflows.map')}>
      <header className="agent-graph-bar">
        <strong>{t('workflows.map')}</strong>
        <span className="agent-graph-hint" role="status">
          {hoveredName ? t('workflows.mapUsage', { name: hoveredName, count: usage }) : t('workflows.mapHint')}
        </span>
        <button type="button" className="icon-button" aria-label={t('common.close')} title={t('common.close')} onClick={studio.close}>
          <X size={16} />
        </button>
      </header>
      <div className="workflow-map-body">
        {studio.workflows.length === 0 && <p className="settings-hint">{t('workflows.empty')}</p>}
        <ul className="workflow-lanes">
          {studio.workflows.map((workflow) => {
            const own = tasks.filter((task) => task.workflowId === workflow.id)
            return (
              <li key={workflow.id} className="workflow-lane">
                <button type="button" className="workflow-lane-head" onClick={() => {
                  studio.open(workflow)
                  studio.showSidebar()
                }} title={t('workflows.open')}>
                  <WorkflowEmblem look={lookOf(workflow.definition.look, workflow.id)} steps={workflow.definition.steps} size={40} />
                  <span>
                    <strong>{workflow.name}</strong>
                    <small>{own.length ? t('workflows.tasksCount', { count: own.length }) : t('workflows.noTask')}</small>
                  </span>
                </button>
                <WorkflowFlow
                  steps={workflow.definition.steps}
                  agents={studio.agents}
                  servers={studio.servers}
                  providers={studio.providers}
                  trigger={own[0] ? triggerOf(own[0].kind) : 'manual'}
                  highlight={hovered}
                  fit={{ node: 178, trigger: 128, height: 88, gapX: 40, gapY: 52 }}
                  onHoverAgent={setHovered}
                />
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
