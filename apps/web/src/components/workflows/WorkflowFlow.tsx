import { ArrowLeft, ArrowRight, BookOpen, CalendarClock, Check, Code2, FileText, Globe, Hand, ImagePlus, Loader2, OctagonAlert, Plug, Plus, ShieldQuestion, Trash2, Webhook } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Agent, McpServer, ProviderCatalog, ToolId, WorkflowRun, WorkflowStep } from '../../lib/api'
import { useI18n, type MessageKey } from '../../lib/i18n'
import { MAX_STEPS, stepState } from '../../lib/workflow-edit'
import { layoutFlow } from '../../lib/workflow-layout'
import { stepTitle } from '../../lib/workflow-names'
import { AgentAvatar, ProviderLogo } from '../AgentAvatar'
import { RowMenu } from '../ui/List'
import { TOOL_ICON } from './tool-icons'

// Schéma d'un workflow, comme n8n ou Make : le déclencheur, puis des blocs reliés
// de gauche à droite. Deux dispositions :
//   - « en ligne » : en petit, dans une ligne de liste (résumé d'un workflow, d'une tâche) ;
//   - « ajustée » (fit) : le grand schéma et la carte. Les blocs suivent une légère
//     vague et reviennent à la ligne quand la place manque (un serpentin), reliés par
//     des courbes : tout tient dans la zone, sans défilement horizontal.

export type Trigger = 'time' | 'document' | 'manual' | 'webhook'

const TRIGGER_ICON: Record<Trigger, ReactNode> = {
  time: <CalendarClock size={18} />,
  document: <FileText size={18} />,
  manual: <Hand size={18} />,
  webhook: <Webhook size={18} />,
}
/** Outils d'un agent montrés en satellites sur son bloc. */
const AGENT_TOOL_ICON: Partial<Record<ToolId, ReactNode>> = {
  search_knowledge: <BookOpen size={11} />,
  web_search: <Globe size={11} />,
  code_interpreter: <Code2 size={11} />,
  image_generation: <ImagePlus size={11} />,
  mcp: <Plug size={11} />,
}

/** Disposition ajustée : la taille des blocs (le déclencheur est plus étroit). */
export type FitSize = { node: number; trigger: number; height: number; gapX?: number; gapY?: number }

type Props = {
  steps: WorkflowStep[]
  agents: Agent[]
  servers?: McpServer[]
  /** Modèles d'IA (le nom d'une étape « modèle »). */
  providers?: ProviderCatalog[]
  trigger?: Trigger | null
  /** Exécution suivie : l'état de chaque étape. */
  run?: Pick<WorkflowRun, 'step' | 'status'> | null
  /** Petit format (résumé d'une tâche) : sans consignes ni actions. */
  compact?: boolean
  /** Grand schéma ou carte : disposition qui tient dans la zone. */
  fit?: FitSize
  selected?: number | null
  onSelect?: (index: number) => void
  /** Éditeur : ajouter une étape à cette position (le « + » sur une liaison). */
  onInsert?: (index: number) => void
  onMove?: (index: number, by: -1 | 1) => void
  onRemove?: (index: number) => void
  /** Carte : l'agent survolé, mis en évidence dans chaque workflow où il sert. */
  highlight?: string | null
  onHoverAgent?: (agentId: string | null) => void
}

/** Le corps d'un bloc : un bouton s'il se choisit (éditeur), sinon un simple élément. */
function NodeMain({ selectable, pressed, onClick, children }: { selectable: boolean; pressed: boolean; onClick: () => void; children: ReactNode }) {
  if (!selectable) return <span className="wf-node-main">{children}</span>
  return (
    <button type="button" className="wf-node-main" onClick={onClick} aria-pressed={pressed}>
      {children}
    </button>
  )
}

/** Largeur de la zone, suivie (redimensionnement, barre latérale qui s'ouvre). */
function useWidth(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!enabled || !element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => setWidth(Math.floor(entries[0]!.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [enabled])
  return [ref, width] as const
}

export default function WorkflowFlow({ steps, agents, servers = [], providers = [], trigger, run, compact, fit, selected, onSelect, onInsert, onMove, onRemove, highlight, onHoverAgent }: Props) {
  const { t } = useI18n()
  const arrow = useId()
  const [ref, measured] = useWidth(Boolean(fit))
  const editable = Boolean(onInsert)
  const full = steps.length >= MAX_STEPS

  const title = (step: WorkflowStep) => stepTitle(step, { agents, servers, providers, t })

  const state = (index: number) => stepState(run ?? null, index)
  const stateBadge = (index: number) => {
    const value = state(index)
    if (value === 'done') return <Check size={12} aria-label={t('workflows.state.done')} />
    if (value === 'current') return <Loader2 size={12} className="spin" aria-label={t('workflows.state.current')} />
    if (value === 'waiting') return <ShieldQuestion size={12} aria-label={t('workflows.state.waiting')} />
    if (value === 'error') return <OctagonAlert size={12} aria-label={t('workflows.state.error')} />
    return null
  }

  const triggerNode = trigger ? (
    <div role="listitem" className="wf-node wf-trigger" aria-label={t(`workflows.trigger.${trigger}` as MessageKey)}>
      <span className="wf-node-icon">{TRIGGER_ICON[trigger]}</span>
      {!compact && <span className="wf-node-title">{t(`workflows.trigger.${trigger}` as MessageKey)}</span>}
    </div>
  ) : null

  const stepNode = (step: WorkflowStep, index: number) => {
    const agent = step.kind === 'agent' ? agents.find((item) => item.id === step.agentId) : undefined
    const satellites = agent ? agent.tools.filter((tool) => AGENT_TOOL_ICON[tool]).slice(0, 4) : []
    const name = title(step)
    return (
      <div
        role="listitem"
        aria-label={`${t('workflows.stepN', { n: index + 1 })} : ${name}`}
        className={`wf-node wf-node-${step.kind} wf-state-${state(index)} ${selected === index ? 'selected' : ''} ${step.kind === 'agent' && !agent ? 'missing' : ''} ${highlight && step.kind === 'agent' && step.agentId === highlight ? 'highlight' : ''}`}
        onMouseEnter={onHoverAgent && step.kind === 'agent' ? () => onHoverAgent(step.agentId) : undefined}
        onMouseLeave={onHoverAgent ? () => onHoverAgent(null) : undefined}
      >
        {/* Sans choix possible (résumé dans une ligne de liste) : pas de bouton. Un bouton
            dans le bouton de la ligne avalerait le clic qui doit ouvrir la ligne. */}
        <NodeMain selectable={Boolean(onSelect)} pressed={selected === index} onClick={() => onSelect?.(index)}>
          <span className="wf-node-icon">
            {agent ? <AgentAvatar avatar={agent.avatar} size={compact ? 18 : 26} /> : step.kind === 'model' ? <ProviderLogo provider={step.provider} size={compact ? 16 : 22} /> : step.kind === 'tool' ? TOOL_ICON[step.tool] : <Plug size={18} />}
          </span>
          <span className="wf-node-text">
            <span className="wf-node-title">{name}</span>
            {!compact && <span className="wf-node-kind">{t(`workflows.kind.${step.kind === 'agent' ? 'agentOnly' : step.kind}` as MessageKey)}</span>}
            {!compact && step.instruction.trim() && <span className="wf-node-instruction">{step.instruction}</span>}
            {!compact && !step.instruction.trim() && <span className="wf-node-instruction empty">{t('workflows.instructionMissing')}</span>}
          </span>
          {stateBadge(index) && <span className={`wf-node-state ${state(index)}`}>{stateBadge(index)}</span>}
        </NodeMain>
        {!compact && satellites.length > 0 && (
          <span className="wf-satellites" aria-label={t('workflows.agentTools')}>
            {satellites.map((tool) => (
              <span key={tool} className="wf-satellite" title={t(`tool.${tool}` as MessageKey)}>
                {AGENT_TOOL_ICON[tool]}
              </span>
            ))}
          </span>
        )}
        {editable && (
          <RowMenu
            className="wf-node-menu"
            label={t('menu.more', { name })}
            items={[
              index > 0 && onMove && { label: t('workflows.moveLeft'), icon: <ArrowLeft size={14} />, onSelect: () => onMove(index, -1) },
              index < steps.length - 1 && onMove && { label: t('workflows.moveRight'), icon: <ArrowRight size={14} />, onSelect: () => onMove(index, 1) },
              onRemove && { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => onRemove(index) },
            ]}
          />
        )}
      </div>
    )
  }

  const addNode =
    editable && !full ? (
      <button type="button" className="wf-node wf-add" onClick={() => onInsert!(steps.length)}>
        <Plus size={18} />
        <span>{t('workflows.addStep')}</span>
      </button>
    ) : null

  const insertButton = (position: number) => (
    <button type="button" className="wf-link-add" aria-label={t('workflows.insertAt', { position: position + 1 })} title={t('workflows.insert')} onClick={() => onInsert!(position)}>
      <Plus size={12} />
    </button>
  )

  // ---- Disposition ajustée (grand schéma, carte) ----------------------------------
  if (fit) {
    const offset = triggerNode ? 1 : 0
    const items = [...(triggerNode ? [{ key: 'trigger', node: triggerNode, width: fit.trigger, kind: 'trigger' }] : []), ...steps.map((step, index) => ({ key: `step-${index}`, node: stepNode(step, index), width: fit.node, kind: 'step' })), ...(addNode ? [{ key: 'add', node: addNode, width: fit.node, kind: 'add' }] : [])]
    const available = measured || 960
    const layout = layoutFlow({ widths: items.map((item) => item.width), height: fit.height, available, gapX: fit.gapX, gapY: fit.gapY })
    // Centré dans la zone quand il reste de la place.
    const shift = Math.max(0, Math.floor((available - layout.width) / 2))
    return (
      <div ref={ref} className="wf-flow fit" role="list" aria-label={t('workflows.diagram')} style={{ height: layout.height }}>
        <div className="wf-fit-inner" style={{ transform: `translateX(${shift}px)` }}>
          <svg className="wf-links" width={layout.width} height={layout.height} aria-hidden>
            <defs>
              <marker id={arrow} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" />
              </marker>
            </defs>
            {layout.links.map((link) => (
              <path key={`${link.from}-${link.to}`} className={`wf-link-path ${link.wraps ? 'wraps' : ''}`} d={link.path} markerEnd={`url(#${arrow})`} />
            ))}
          </svg>
          {items.map((item, index) => {
            const box = layout.boxes[index]!
            return (
              <div key={item.key} className={`wf-place ${item.kind}`} style={{ left: box.x, top: box.y, width: box.width, height: box.height }}>
                {item.node}
              </div>
            )
          })}
          {/* « + » au milieu de chaque liaison vers une étape : insérer avant elle. */}
          {editable &&
            !full &&
            layout.links
              .filter((link) => items[link.to]?.kind === 'step')
              .map((link) => (
                <span key={`add-${link.to}`} className="wf-link-slot" style={{ left: link.mid.x, top: link.mid.y }}>
                  {insertButton(link.to - offset)}
                </span>
              ))}
        </div>
      </div>
    )
  }

  // ---- En ligne (petit format) --------------------------------------------------------
  const link = (index: number) => (
    <span className="wf-link" aria-hidden={!editable || full}>
      <span className="wf-link-line" />
      {editable && !full && insertButton(index)}
    </span>
  )
  return (
    <div className={`wf-flow ${compact ? 'compact' : ''}`} role="list" aria-label={t('workflows.diagram')}>
      {triggerNode && (
        <>
          {triggerNode}
          {steps.length > 0 && link(0)}
        </>
      )}
      {steps.map((step, index) => (
        <div key={index} className="wf-step">
          {index > 0 && link(index)}
          {stepNode(step, index)}
        </div>
      ))}
      {addNode && (
        <div className="wf-step">
          {steps.length > 0 && (
            <span className="wf-link" aria-hidden>
              <span className="wf-link-line" />
            </span>
          )}
          {addNode}
        </div>
      )}
    </div>
  )
}
