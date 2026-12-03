import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EMBLEM_COLORS, emblemColor, emblemInitials } from '../src/lib/emblem'

describe('emblèmes (bulle d’un prompt, écusson d’une compétence)', () => {
  it('initiales : deux premiers mots, ou deux lettres d’un mot seul ; jamais vide', () => {
    assert.equal(emblemInitials('Relance client'), 'RC')
    assert.equal(emblemInitials('Traduction'), 'TR')
    assert.equal(emblemInitials('  éthique — données 2027 '), 'ÉD')
    assert.equal(emblemInitials('Compte-rendu de réunion'), 'CR')
    assert.equal(emblemInitials('***'), '?')
  })

  it('couleur stable pour un même identifiant, et toutes les couleurs servent', () => {
    assert.equal(emblemColor('p1'), emblemColor('p1'))
    const seen = new Set(Array.from({ length: 200 }, (_, index) => emblemColor(`id-${index}`)))
    assert.equal(seen.size, EMBLEM_COLORS.length)
  })
})

describe('lignes d’un prompt, dessinées dans sa bulle', () => {
  it('mot par mot, au plus 3 lignes de 16 caractères ; les variables ressortent', async () => {
    const { textRows } = await import('../src/lib/emblem')
    const rows = textRows('Traduis en {{langue}} : {{texte}}')
    assert.deepEqual(rows, [[{ start: 0, length: 7, variable: false }, { start: 8, length: 2, variable: false }, { start: 11, length: 5, variable: true }], [{ start: 0, length: 1, variable: false }, { start: 2, length: 5, variable: true }]])
    // Un long texte s'arrête à 3 lignes ; aucune ne dépasse la largeur.
    const long = textRows('Rédige un mail de relance courtois pour le client au sujet de la facture échue depuis trente jours au moins.')
    assert.equal(long.length, 3)
    for (const line of long) assert.ok(line.at(-1)!.start + line.at(-1)!.length <= 16)
    // Un mot plus long que la ligne est coupé à sa largeur.
    assert.deepEqual(textRows('anticonstitutionnellement'), [[{ start: 0, length: 16, variable: false }]])
    assert.deepEqual(textRows('   '), [])
  })
})
