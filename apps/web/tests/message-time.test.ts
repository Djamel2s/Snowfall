import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dayKey, dayLabel, fullLabel, startsNewDay, timeLabel } from '../src/lib/message-time.ts'

const labels = { today: "Aujourd'hui", yesterday: 'Hier' }
// Dates construites dans le fuseau local : le test ne dépend pas de la machine.
const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString()

describe('dates des messages', () => {
  it('séparateur : premier message, puis seulement quand le jour change', () => {
    assert.equal(startsNewDay(local(2026, 11, 26, 9), undefined), true)
    assert.equal(startsNewDay(local(2026, 11, 26, 23, 59), local(2026, 11, 26, 0, 1)), false)
    assert.equal(startsNewDay(local(2026, 11, 27, 0, 1), local(2026, 11, 26, 23, 59)), true)
  })

  it('aujourd’hui, hier, sinon le jour en toutes lettres (année si autre année)', () => {
    const now = new Date(2026, 10, 26, 15, 0)
    assert.equal(dayLabel(local(2026, 11, 26, 8), 'fr', labels, now), "Aujourd'hui")
    assert.equal(dayLabel(local(2026, 11, 25, 22), 'fr', labels, now), 'Hier')
    assert.equal(dayLabel(local(2026, 11, 24), 'fr', labels, now), 'mardi 24 novembre')
    assert.equal(dayLabel(local(2025, 12, 31), 'fr', labels, now), 'mercredi 31 décembre 2025')
    // Le 1er du mois : « hier » est le dernier jour du mois précédent.
    assert.equal(dayLabel(local(2026, 11, 30), 'fr', labels, new Date(2026, 11, 1, 9)), 'Hier')
  })

  it('heure, date complète ; une date absente ou invalide ne casse rien', () => {
    assert.equal(timeLabel(local(2026, 11, 26, 14, 5), 'fr'), '14:05')
    assert.match(fullLabel(local(2026, 11, 26, 14, 5), 'fr'), /jeudi 26 novembre 2026.*14:05/)
    assert.equal(timeLabel('pas une date', 'fr'), '')
    assert.equal(dayKey(undefined), null)
    assert.equal(startsNewDay('pas une date', undefined), false)
  })
})
