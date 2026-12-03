import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { constellation, stepsSeed } from '../src/lib/constellation'

describe('constellation d’un workflow', () => {
  const agent = (agentId: string, instruction = 'Fais-le.') => ({ kind: 'agent', agentId, instruction })

  it('une étoile par étape (8 au plus), de gauche à droite, dans la pastille', () => {
    assert.deepEqual(constellation(1, 'x').stars, [[50, 50]])
    for (const count of [2, 3, 5, 8]) {
      const { stars } = constellation(count, `seed-${count}`)
      assert.equal(stars.length, count)
      // De gauche à droite, sans sortir de la zone utile (la pastille s'arrête à 4 du bord).
      for (let index = 1; index < stars.length; index++) assert.ok(stars[index]![0] > stars[index - 1]![0])
      for (const [x, y] of stars) assert.ok(x >= 24 && x <= 76 && y >= 25 && y <= 75, `${x},${y}`)
      // En zigzag : jamais une ligne droite.
      assert.ok(new Set(stars.map(([, y]) => Math.round(y))).size > 1)
    }
    assert.equal(constellation(12, 's').stars.length, 8)
    assert.equal(constellation(0, 's').stars.length, 1)
  })

  it('même tracé pour les mêmes étapes ; la consigne n’y change rien ; d’autres étapes, un autre tracé', () => {
    const steps = [agent('a'), { kind: 'tool', tool: 'mcp', serverId: 's1', mcpTool: 'search', instruction: 'Cherche.' }]
    const same = [agent('a', 'Une autre consigne, tapée à l’instant.'), { ...steps[1]!, instruction: '' }]
    assert.equal(stepsSeed(steps), stepsSeed(same))
    assert.deepEqual(constellation(2, stepsSeed(steps)), constellation(2, stepsSeed(same)))
    assert.notDeepEqual(constellation(3, stepsSeed([agent('a'), agent('b'), agent('c')])), constellation(3, stepsSeed([agent('x'), agent('y'), agent('z')])))
    // Modèle du catalogue : il nomme un modèle d'agent, pas un agent.
    assert.equal(stepsSeed([{ kind: 'agent', template: 'veille', instruction: '' }]), 'a:veille')
    assert.equal(stepsSeed([{ kind: 'model', provider: 'mistral', model: 'm', instruction: '' }]), 'm:mistral:m')
  })

})
