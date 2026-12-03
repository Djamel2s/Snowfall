import { AlarmClock, ArrowDown, ArrowUp, Bot, Check, ChevronLeft, Eye, Play, Plus, Square, Trash2, Wrench } from 'lucide-react'
import { alienColors, workflowShapes, type McpServer, type WorkflowStep, type WorkflowTool } from '../../lib/api'
import { alienPalette } from '../../lib/alien'
import { formatDate, useI18n, type MessageKey } from '../../lib/i18n'
import { blankStep, insertStep, withFeature, MAX_INSTRUCTION, MAX_STEPS, moveStep, removeStep, replaceStep } from '../../lib/workflow-edit'
import { AgentAvatar, ProviderLogo } from '../AgentAvatar'
import { featureName, responderValue, stepFromResponder, stepTitle } from '../../lib/workflow-names'
import { providerLabels } from '../../lib/provider-labels'
import { RowMenu } from '../ui/List'
import { Section } from '../ui/Studio'
import { useWorkflowStudio } from './studio'
import WorkflowEmblem from './WorkflowEmblem'
import { TOOL_ICON } from './tool-icons'

/**
 * Studio d'un workflow, dans la barre latérale comme « Nouvel agent » : son
 * flocon et son nom, son apparence, ses étapes (celle choisie dépliée), ses
 * exécutions. Le schéma, lui, occupe toute la zone principale.
 */
export default function WorkflowStudio({ canWrite }: { canWrite: boolean }) {
  const { t, locale } = useI18n()
  const studio = useWorkflowStudio()
  const { draft, agents, tools, servers, providers, runs, busy, problem, dirty } = studio
  if (!draft) return null
  const steps = draft.steps
  const selected = draft.selected

  const set = (patch: Partial<typeof draft>) => studio.update((current) => ({ ...current, ...patch }))
  // Premier modèle proposé (sans agent, une étape « agent ou modèle » part de lui).
  const firstModel = providers[0]?.models[0] ? { provider: providers[0].id, model: providers[0].models[0].id } : undefined
  const responders = agents.length > 0 || firstModel !== undefined
  const add = (kind: 'agent' | 'tool') => {
    const step = blankStep(kind, { agentId: agents[0]?.id, model: firstModel, tool: tools[0] })
    if (!step) return
    studio.update((current) => ({ ...current, steps: insertStep(current.steps, current.steps.length, step), selected: current.steps.length }))
  }
  const change = (index: number, step: WorkflowStep) => studio.update((current) => ({ ...current, steps: replaceStep(current.steps, index, step) }))
  const title = (step: WorkflowStep) => stepTitle(step, { agents, servers, providers, t })

  return (
    <form
      className="agent-studio creation-studio workflow-studio"
      aria-label={draft.saved ? draft.saved.name : t('workflows.new')}
      onSubmit={(event) => {
        event.preventDefault()
        if (canWrite && !problem && dirty && !busy) void studio.save()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') studio.close()
      }}
    >
      <header className="studio-header">
        <button type="button" className="studio-icon" aria-label={t('common.back')} title={t('common.back')} onClick={studio.close}>
          <ChevronLeft size={17} />
        </button>
        <span className="creation-title">{draft.saved ? t('workflows.edit') : t('workflows.new')}</span>
        <span className="creation-spacer" />
        {draft.saved && canWrite && (
          <RowMenu
            label={t('menu.more', { name: draft.saved.name })}
            items={[
              { label: t('workflows.automate'), icon: <AlarmClock size={14} />, onSelect: studio.automate },
              { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void studio.remove() },
            ]}
          />
        )}
      </header>

      {/* La constellation, sur son halo, comme le bonhomme d'un agent. */}
      <div className="studio-stage">
        <div className="studio-halo" />
        <WorkflowEmblem look={draft.look} steps={steps} size={92} label={t('workflows.emblem')} />
      </div>
      <input className="studio-name" aria-label={t('workflows.name')} placeholder={t('workflows.namePlaceholder')} value={draft.name} maxLength={60} autoFocus={!draft.saved} disabled={!canWrite} onChange={(event) => set({ name: event.target.value })} />

      {canWrite && (
        <Section label={t('workflows.look')} hint={t('workflows.lookHint')}>
          <div className="studio-options">
            <div className="studio-row" role="radiogroup" aria-label={t('workflows.lookColor')}>
              {alienColors.map((color) => {
                const tone = alienPalette[color]
                return (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={draft.look.color === color}
                    aria-label={color}
                    className="swatch"
                    style={{ background: `radial-gradient(circle at 35% 30%, ${tone.light} 0, ${tone.base} 45%, ${tone.shade} 100%)` }}
                    onClick={() => set({ look: { ...draft.look, color } })}
                  />
                )
              })}
            </div>
            <div className="studio-grid wf-shapes" role="radiogroup" aria-label={t('workflows.lookShape')}>
              {workflowShapes.map((shape) => (
                <button key={shape} type="button" role="radio" aria-checked={(draft.look.shape ?? 'rond') === shape} aria-label={t(`workflows.shape.${shape}` as MessageKey)} title={t(`workflows.shape.${shape}` as MessageKey)} className="variant" onClick={() => set({ look: { ...draft.look, shape } })}>
                  <WorkflowEmblem look={{ ...draft.look, shape }} steps={steps} size={34} />
                </button>
              ))}
            </div>
          </div>
        </Section>
      )}

      <Section label={t('workflows.steps')} hint={steps.length ? undefined : t('workflows.stepsEmpty')}>
        <ol className="wf-step-list">
          {steps.map((step, index) => {
            const agent = step.kind === 'agent' ? agents.find((item) => item.id === step.agentId) : undefined
            const open = selected === index
            return (
              <li key={index} className={`wf-step-item ${open ? 'open' : ''}`}>
                <div className="wf-step-head">
                  <button type="button" className="wf-step-toggle" aria-expanded={open} onClick={() => set({ selected: open ? null : index })}>
                    <span className="wf-step-number">{index + 1}</span>
                    <span className="wf-step-icon">
                      {agent ? <AgentAvatar avatar={agent.avatar} size={22} /> : step.kind === 'model' ? <ProviderLogo provider={step.provider} size={18} /> : step.kind === 'tool' ? TOOL_ICON[step.tool] : <Bot size={16} />}
                    </span>
                    <span className="wf-step-label">
                      <strong>{title(step)}</strong>
                      <small>{step.instruction.trim() || t('workflows.instructionMissing')}</small>
                    </span>
                  </button>
                  {canWrite && (
                    <RowMenu
                      label={t('menu.more', { name: title(step) })}
                      items={[
                        index > 0 && { label: t('workflows.moveUp'), icon: <ArrowUp size={14} />, onSelect: () => studio.update((current) => ({ ...current, steps: moveStep(current.steps, index, -1), selected: index - 1 })) },
                        index < steps.length - 1 && { label: t('workflows.moveDown'), icon: <ArrowDown size={14} />, onSelect: () => studio.update((current) => ({ ...current, steps: moveStep(current.steps, index, 1), selected: index + 1 })) },
                        { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => studio.update((current) => ({ ...current, steps: removeStep(current.steps, index), selected: null })) },
                      ]}
                    />
                  )}
                </div>
                {open && canWrite && (
                  <div className="wf-step-body" role="group" aria-label={t('workflows.stepN', { n: index + 1 })}>
                    <div className="settings-segmented" role="radiogroup" aria-label={t('workflows.kind')}>
                      {(['agent', 'tool'] as const).map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          role="radio"
                          aria-checked={kind === 'tool' ? step.kind === 'tool' : step.kind !== 'tool'}
                          disabled={kind === 'agent' ? !responders : !tools.length}
                          onClick={() => {
                            if ((kind === 'tool') === (step.kind === 'tool')) return
                            const next = blankStep(kind, { agentId: agents[0]?.id, model: firstModel, tool: tools[0] })
                            if (next) change(index, { ...next, instruction: step.instruction })
                          }}
                        >
                          {t(`workflows.kind.${kind}`)}
                        </button>
                      ))}
                    </div>
                    {step.kind !== 'tool' ? (
                      // Agents puis modèles d'IA, comme le sélecteur du chat.
                      <label className="workflow-field">
                        <span>{t('workflows.kind.agent')}</span>
                        <select
                          value={responderValue(step)}
                          onChange={(event) => {
                            const next = stepFromResponder(event.target.value, step.instruction)
                            if (next) change(index, next)
                          }}
                        >
                          {step.kind === 'agent' && !agents.some((item) => item.id === step.agentId) && <option value={responderValue(step)}>{t('workflows.agentMissing')}</option>}
                          {step.kind === 'model' && !providers.some((provider) => provider.id === step.provider && provider.models.some((model) => model.id === step.model)) && (
                            <option value={responderValue(step)}>{t('workflows.modelMissing')}</option>
                          )}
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
                              {provider.models.map((model) => (
                                <option key={model.id} value={`model:${provider.id}:${model.id}`}>
                                  {model.label}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <>
                        <label className="workflow-field">
                          <span>{t('workflows.kind.tool')}</span>
                          <select
                            value={step.tool}
                            onChange={(event) => {
                              const tool = event.target.value as WorkflowTool
                              change(index, tool === 'mcp' ? { kind: 'tool', tool, instruction: step.instruction, ...(servers[0] ? { serverId: servers[0].id } : {}) } : { kind: 'tool', tool, instruction: step.instruction })
                            }}
                          >
                            {tools.map((tool) => (
                              <option key={tool} value={tool}>
                                {t(`workflows.tool.${tool}` as MessageKey)}
                              </option>
                            ))}
                          </select>
                        </label>
                        {step.tool === 'mcp' && (
                          <label className="workflow-field">
                            <span>{t('workflows.connector')}</span>
                            <select
                              value={step.serverId ?? ''}
                              onChange={(event) => {
                                // Autre connecteur : sa fonctionnalité est à choisir de nouveau.
                                change(index, { ...withFeature(step, undefined), serverId: event.target.value })
                              }}
                            >
                              <option value="">{t('workflows.connectorChoose')}</option>
                              {servers.map((server) => (
                                <option key={server.id} value={server.id}>
                                  {server.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {step.tool === 'mcp' && step.serverId && <FeatureField step={step} servers={servers} onChange={(next) => change(index, next)} />}
                      </>
                    )}
                    <label className="workflow-field">
                      <span>{t('workflows.instruction')}</span>
                      <textarea
                        className="studio-instructions creation-short"
                        rows={3}
                        maxLength={MAX_INSTRUCTION}
                        value={step.instruction}
                        placeholder={index === 0 ? t('workflows.instructionFirst') : t('workflows.instructionNext')}
                        onChange={(event) => change(index, { ...step, instruction: event.target.value })}
                      />
                    </label>
                    <p className="settings-hint">{step.kind === 'tool' ? t('workflows.toolHint') : step.kind === 'model' ? t('workflows.modelHint') : t('workflows.agentHint')}</p>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
        {canWrite && steps.length < MAX_STEPS && (
          <div className="wf-step-add">
            <button type="button" onClick={() => add('agent')} disabled={!responders}>
              <Plus size={14} />
              <Bot size={14} />
              {t('workflows.addAgent')}
            </button>
            <button type="button" onClick={() => add('tool')} disabled={!tools.length}>
              <Plus size={14} />
              <Wrench size={14} />
              {t('workflows.addTool')}
            </button>
          </div>
        )}
      </Section>

      {draft.saved && (
        <Section label={t('workflows.runs')}>
          {runs.length ? (
            <ul className="workflow-run-list">
              {runs.slice(0, 8).map((run) => {
                const shown = (draft.shownRun ?? runs[0]?.id) === run.id
                return (
                  <li key={run.id} className={shown ? 'selected' : ''}>
                    <button type="button" className="workflow-run" aria-pressed={shown} onClick={() => set({ shownRun: run.id })}>
                      <span className={`list-row-chip ${run.status === 'done' ? 'ok' : run.status === 'error' ? 'danger' : 'muted'}`}>{t(`workflows.status.${run.status}` as MessageKey)}</span>
                      <span>{formatDate(run.createdAt, locale)}</span>
                      <span className="workflow-run-steps">{t('workflows.progress', { done: Math.min(run.step, run.steps), total: run.steps })}</span>
                    </button>
                    <button type="button" className="studio-icon" aria-label={t('workflows.openRun')} title={t('workflows.openRun')} onClick={() => studio.openConversation(run.conversationId)}>
                      <Eye size={14} />
                    </button>
                    {(run.status === 'running' || run.status === 'waiting') && canWrite && (
                      <button type="button" className="studio-icon" aria-label={t('workflows.stop')} title={t('workflows.stop')} onClick={() => void studio.stopRun(run.id)}>
                        <Square size={13} />
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="settings-hint">{t('workflows.noRun')}</p>
          )}
        </Section>
      )}

      {canWrite && (
        <div className="studio-actions">
          {problem ? <p className="settings-hint wf-blocker">{t(`workflows.blocker.${problem}` as MessageKey)}</p> : dirty ? null : <p className="settings-hint wf-blocker">{t('workflows.saved')}</p>}
          <div className="wf-studio-buttons">
            <button type="button" className="workflow-action" onClick={() => void studio.launch()} disabled={busy || !draft.saved || dirty} title={dirty ? t('workflows.saveFirst') : undefined}>
              <Play size={14} />
              {t('workflows.run')}
            </button>
            <button type="submit" className="studio-save" disabled={busy || !dirty || problem !== null}>
              <Check size={16} />
              {t('common.save')}
            </button>
          </div>
        </div>
      )}
    </form>
  )
}

/** UNE fonctionnalité du connecteur : l'étape n'aura qu'elle (le serveur s'en assure). */
function FeatureField({ step, servers, onChange }: { step: Extract<WorkflowStep, { kind: 'tool' }>; servers: McpServer[]; onChange: (step: WorkflowStep) => void }) {
  const { t } = useI18n()
  const server = servers.find((item) => item.id === step.serverId)
  const feature = server?.tools.find((tool) => tool.name === step.mcpTool)
  return (
    <>
      <label className="workflow-field">
        <span>{t('workflows.feature')}</span>
        <select
          value={step.mcpTool ?? ''}
          onChange={(event) => {
            onChange(withFeature(step, event.target.value || undefined))
          }}
        >
          <option value="">{t('workflows.featureChoose')}</option>
          {step.mcpTool && !feature && <option value={step.mcpTool}>{t('workflows.featureMissing')}</option>}
          {server?.tools.map((tool) => (
            <option key={tool.name} value={tool.name}>
              {featureName(tool)}
              {tool.access === 'write' ? ` · ${t('connectors.featureWrite')}` : ''}
            </option>
          ))}
        </select>
      </label>
      {feature?.description && <p className="settings-hint wf-feature-hint">{feature.description}</p>}
    </>
  )
}
