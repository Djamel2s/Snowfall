import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { McpServer, ProviderCatalog, WorkflowStep } from '../src/lib/api'
import { blankStep, blocker, insertStep, MAX_STEPS, moveStep, removeStep, stepState, triggerOf, withFeature } from '../src/lib/workflow-edit'
import { featureName, responderValue, stepFromResponder, stepTitle } from '../src/lib/workflow-names'

const agent = (id: string, instruction = 'Analyse.'): WorkflowStep => ({ kind: 'agent', agentId: id, instruction })
const known = { agents: new Set(['a', 'b']), servers: new Set(['s1']), features: new Map([['s1', new Set(['search_tickets'])]]), models: new Set(['mistral:mistral-small-latest']) }

describe('Workflows : édition', () => {
  it('insérer, déplacer, retirer : positions bornées, plafond respecté, rien hors liste', () => {
    let steps = insertStep([], 0, agent('a'))
    steps = insertStep(steps, 99, agent('b'))
    steps = insertStep(steps, -5, { kind: 'tool', tool: 'web_search', instruction: 'Cherche.' })
    assert.deepEqual(steps.map((step) => (step.kind === 'agent' ? step.agentId : step.kind === 'tool' ? step.tool : step.model)), ['web_search', 'a', 'b'])
    assert.deepEqual(moveStep(steps, 0, -1), steps)
    assert.deepEqual(moveStep(steps, 2, 1), steps)
    assert.deepEqual(moveStep(steps, 0, 1).map((step) => step.kind), ['agent', 'tool', 'agent'])
    assert.equal(removeStep(steps, 1).length, 2)
    const full = Array.from({ length: MAX_STEPS }, () => agent('a'))
    assert.equal(insertStep(full, 0, agent('b')).length, MAX_STEPS)
    assert.equal(blankStep('agent', {}), null)
    // Sans agent : le premier modèle d'IA proposé.
    assert.deepEqual(blankStep('agent', { model: { provider: 'mistral', model: 'mistral-small-latest' } }), { kind: 'model', provider: 'mistral', model: 'mistral-small-latest', instruction: '' })
    assert.deepEqual(blankStep('agent', { agentId: 'a', model: { provider: 'mistral', model: 'm' } }), { kind: 'agent', agentId: 'a', instruction: '' })
    assert.deepEqual(blankStep('tool', { tool: 'code_interpreter' }), { kind: 'tool', tool: 'code_interpreter', instruction: '' })
  })

  it('enregistrable seulement si tout est prêt, dans l’ordre où l’on corrige', () => {
    assert.equal(blocker(' ', [agent('a')], known), 'name')
    assert.equal(blocker('W', [], known), 'empty')
    assert.equal(blocker('W', [agent('a', 'ok')], known), 'instruction')
    assert.equal(blocker('W', [agent('supprimé')], known), 'agent')
    assert.equal(blocker('W', [{ kind: 'tool', tool: 'mcp', instruction: 'Crée le ticket.' }], known), 'connector')
    assert.equal(blocker('W', [{ kind: 'tool', tool: 'mcp', serverId: 'inconnu', instruction: 'Crée le ticket.' }], known), 'connector')
    // Un connecteur : UNE de ses fonctionnalités approuvées.
    const ticket: WorkflowStep = { kind: 'tool', tool: 'mcp', serverId: 's1', instruction: 'Cherche le ticket.' }
    assert.equal(blocker('W', [agent('a'), ticket], known), 'feature')
    assert.equal(blocker('W', [{ ...ticket, mcpTool: 'delete_ticket' }], known), 'feature')
    assert.equal(blocker('W', [agent('a'), { ...ticket, mcpTool: 'search_tickets' }], known), null)
    // Un modèle : seulement s'il est proposé ; catalogue pas encore lu, le serveur tranche.
    const model: WorkflowStep = { kind: 'model', provider: 'mistral', model: 'mistral-small-latest', instruction: 'Résume.' }
    assert.equal(blocker('W', [model], known), null)
    assert.equal(blocker('W', [{ ...model, model: 'retiré' }], known), 'model')
    assert.equal(blocker('W', [{ ...model, model: 'retiré' }], { agents: known.agents, servers: known.servers }), null)
  })

  it('agent ou modèle dans une même liste ; fonctionnalité nommée ; nom affiché d’une étape', () => {
    const model: WorkflowStep = { kind: 'model', provider: 'mistral', model: 'mistral-small-latest', instruction: 'Résume.' }
    assert.equal(responderValue(agent('a')), 'agent:a')
    assert.equal(responderValue(model), 'model:mistral:mistral-small-latest')
    assert.deepEqual(stepFromResponder('agent:a', 'X'), { kind: 'agent', agentId: 'a', instruction: 'X' })
    // Un identifiant de modèle peut contenir « : » (modèles locaux).
    assert.deepEqual(stepFromResponder('model:local:llama3:8b', 'X'), { kind: 'model', provider: 'local', model: 'llama3:8b', instruction: 'X' })
    assert.equal(stepFromResponder('agent:', 'X'), null)
    assert.equal(stepFromResponder('model:mistral:', 'X'), null)
    assert.equal(stepFromResponder('autre', 'X'), null)

    assert.equal(featureName({ name: 'create_issue', title: null }), 'Create issue')
    assert.equal(featureName({ name: 'searchPages', title: null }), 'Search Pages')
    assert.equal(featureName({ name: 'x', title: 'Chercher' }), 'Chercher')

    const t = (key: string) => key
    const providers: ProviderCatalog[] = [{ id: 'mistral', available: true, models: [{ id: 'mistral-small-latest', label: 'Mistral Small' }] }]
    const servers = [{ id: 's1', name: 'Jira', tools: [{ name: 'search_tickets', title: 'Chercher des tickets', access: 'read' }] }] as unknown as McpServer[]
    const ticket: WorkflowStep = { kind: 'tool', tool: 'mcp', serverId: 's1', mcpTool: 'search_tickets', instruction: 'Cherche.' }
    assert.equal(stepTitle(model, { agents: [], providers, t }), 'Mistral Small')
    assert.equal(stepTitle(ticket, { agents: [], servers, t }), 'Jira · Chercher des tickets')
    assert.equal(stepTitle({ ...ticket, mcpTool: 'close_ticket' }, { agents: [], servers, t }), 'Jira · Close ticket')
    assert.equal(stepTitle({ ...ticket, serverId: 'autre' }, { agents: [], servers, t }), 'workflows.tool.mcp')

    // Changer de fonctionnalité, ou l'effacer (à choisir de nouveau).
    const tool = { kind: 'tool', tool: 'mcp', serverId: 's1', mcpTool: 'search_tickets', instruction: 'Cherche.' } as const
    assert.equal(withFeature(tool, 'create_ticket').mcpTool, 'create_ticket')
    assert.equal('mcpTool' in withFeature(tool, undefined), false)
  })

  it('état des étapes d’une exécution : faites, en cours, en attente, en échec, à venir', () => {
    assert.equal(stepState(null, 0), 'idle')
    const waiting = { step: 1, status: 'waiting' as const }
    assert.deepEqual([0, 1, 2].map((index) => stepState(waiting, index)), ['done', 'waiting', 'idle'])
    assert.equal(stepState({ step: 0, status: 'running' }, 0), 'current')
    assert.equal(stepState({ step: 1, status: 'error' }, 1), 'error')
    assert.deepEqual([0, 1].map((index) => stepState({ step: 2, status: 'done' }, index)), ['done', 'done'])
    assert.equal(stepState({ step: 1, status: 'stopped' }, 1), 'idle')
    assert.deepEqual((['schedule', 'knowledge', 'manual', 'webhook'] as const).map(triggerOf), ['time', 'document', 'manual', 'webhook'])
  })
})
