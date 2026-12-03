import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { layoutFlow } from '../src/lib/workflow-layout'

// Déclencheur (150) puis jusqu'à 8 étapes (220) et « Ajouter une étape ».
const widths = (steps: number) => [150, ...Array.from({ length: steps + 1 }, () => 220)]

describe('Workflows : disposition qui tient dans la zone', () => {
  it('jamais plus large que la zone, quel que soit le nombre d’étapes ou la largeur', () => {
    for (const available of [320, 480, 760, 1100, 1600]) {
      for (const steps of [1, 3, 5, 8]) {
        const layout = layoutFlow({ widths: widths(steps), height: 108, available })
        for (const box of layout.boxes) assert.ok(box.x >= 0 && box.x + box.width <= Math.max(available, 220 + 32), `${available}px, ${steps} étapes`)
        assert.ok(layout.width <= Math.max(available, 220 + 32))
      }
    }
  })

  it('de gauche à droite, puis retour à la ligne (serpentin) ; liaisons dans l’ordre, retours marqués', () => {
    const layout = layoutFlow({ widths: widths(8), height: 108, available: 1100, gapX: 56 })
    // 1100 px : 4 blocs par ligne → 10 éléments sur 3 lignes.
    assert.equal(layout.perRow, 4)
    const rows = layout.boxes.map((_, index) => Math.floor(index / layout.perRow))
    for (let index = 1; index < layout.boxes.length; index++) {
      const [a, b] = [layout.boxes[index - 1]!, layout.boxes[index]!]
      if (rows[index] === rows[index - 1]) assert.ok(b.x > a.x, 'vers la droite dans une ligne')
      else assert.ok(b.y > a.y && b.x < a.x, 'ligne suivante, repartie à gauche')
    }
    assert.deepEqual(layout.links.map((link) => [link.from, link.to]), Array.from({ length: 9 }, (_, index) => [index, index + 1]))
    assert.deepEqual(layout.links.filter((link) => link.wraps).map((link) => link.to), [4, 8])
    assert.ok(layout.links.every((link) => link.path.startsWith('M ') && link.path.includes(' C ')))
  })

  it('pas forcément droit : une vague douce, bornée ; bien droit si on le demande', () => {
    const wavy = layoutFlow({ widths: widths(3), height: 100, available: 2000, wave: 16 })
    const tops = wavy.boxes.map((box) => box.y)
    assert.ok(new Set(tops).size > 1, 'des hauteurs différentes')
    assert.ok(Math.max(...tops) - Math.min(...tops) <= 32, 'au plus deux fois l’amplitude')
    const straight = layoutFlow({ widths: widths(3), height: 100, available: 2000, wave: 0 })
    assert.equal(new Set(straight.boxes.map((box) => box.y)).size, 1)
    assert.deepEqual(layoutFlow({ widths: [], height: 100, available: 500 }), { boxes: [], links: [], width: 0, height: 0, perRow: 0 })
  })
})
