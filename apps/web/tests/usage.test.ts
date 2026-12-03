import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { usageLevel } from '../src/lib/usage.ts'
import { compactTokens, euros, responseCost, smallEuros } from '../src/lib/money.ts'

// Espaces insécables d'Intl (avant « € », séparateur de milliers) : ramenés à un espace simple.
const nbsp = (text: string) => text.replace(new RegExp(String.raw`\s`, 'g'), ' ')

describe('coût d’une réponse', () => {
  it('jetons plus outils ; clé personnelle : seulement les outils payants ; sans tarif : inconnu, jamais additionné', () => {
    const tools = { calls: { code: 2 }, euros: 0.5 }
    assert.equal(responseCost({ euros: 2, tools }), 2.5)
    assert.equal(responseCost({ euros: 2 }), 2)
    assert.equal(responseCost({ personal: true, tools }), 0.5)
    assert.equal(responseCost({ personal: true }), 'personal')
    assert.equal(responseCost({ personal: true, tools: { calls: { code: 1 }, euros: 0 } }), 'personal')
    assert.equal(responseCost({ tools }), null)
  })
})

describe('consommation du mois', () => {
  it('couleur de la barre : normale sous 80 %, orange à 80 %, rouge au budget (0 € : d’office)', () => {
    assert.equal(usageLevel(15.99, 20), 'ok')
    assert.equal(usageLevel(16, 20), 'warn')
    assert.equal(usageLevel(20, 20), 'over')
    assert.equal(usageLevel(500, null), 'ok')
    assert.equal(usageLevel(0, 0), 'over')
  })

  it('montants : euros du mois, coût minuscule d’une réponse, jetons compacts', () => {
    assert.equal(nbsp(euros(6.4, 'fr')), '6,40 €')
    assert.equal(nbsp(smallEuros(0.00312, 'fr')), '0,0031 €')
    assert.equal(nbsp(smallEuros(0, 'fr')), '0,00 €')
    assert.equal(nbsp(smallEuros(0.00001, 'fr')), '< 0,0001 €')
    assert.equal(nbsp(compactTokens(1240, 'fr')), '1,2 k')
    assert.equal(compactTokens(840, 'en'), '840')
  })
})
