// Disposition d'un schéma de workflow qui tient dans sa zone : les blocs vont de
// gauche à droite sur une légère vague ; quand la ligne est pleine, le chemin
// revient à la ligne (un serpentin qui repart à gauche). Jamais de défilement
// horizontal, quel que soit le nombre d'étapes. Fonction pure, testée à part.

export type LayoutBox = { x: number; y: number; width: number; height: number }
export type LayoutLink = { from: number; to: number; path: string; mid: { x: number; y: number }; wraps: boolean }
export type Layout = { boxes: LayoutBox[]; links: LayoutLink[]; width: number; height: number; perRow: number }

export type LayoutOptions = {
  /** Largeur de chaque élément (le déclencheur est plus étroit). */
  widths: number[]
  height: number
  /** Largeur disponible. */
  available: number
  gapX?: number
  gapY?: number
  padding?: number
  /** Amplitude de la vague (0 : bien droit). */
  wave?: number
}

const round = (value: number) => Math.round(value * 10) / 10

export function layoutFlow({ widths, height, available, gapX = 56, gapY = 70, padding = 16, wave = 16 }: LayoutOptions): Layout {
  const count = widths.length
  if (!count) return { boxes: [], links: [], width: 0, height: 0, perRow: 0 }
  // Des colonnes régulières, de la largeur du plus grand élément : autant qu'il en tient.
  const slot = Math.max(...widths)
  const perRow = Math.max(1, Math.min(count, Math.floor((available - padding * 2 + gapX) / (slot + gapX))))
  const boxes: LayoutBox[] = widths.map((width, index) => {
    const row = Math.floor(index / perRow)
    const column = index % perRow
    // Un élément plus étroit (le déclencheur) se place au bout de sa colonne, près du suivant.
    const x = padding + column * (slot + gapX) + (slot - width)
    // La vague : un décalage vertical doux, qui varie d'un bloc à l'autre.
    const y = padding + wave + row * (height + gapY) + Math.round(Math.sin(column * 1.3 + row) * wave)
    return { x, y, width, height }
  })
  const links: LayoutLink[] = []
  for (let index = 0; index + 1 < count; index++) {
    const a = boxes[index]!
    const b = boxes[index + 1]!
    const wraps = Math.floor(index / perRow) !== Math.floor((index + 1) / perRow)
    if (!wraps) {
      // Même ligne : une courbe du bord droit de A au bord gauche de B.
      const [x1, y1, x2, y2] = [a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2]
      const bend = (x2 - x1) / 2
      links.push({
        from: index,
        to: index + 1,
        wraps,
        path: `M ${round(x1)} ${round(y1)} C ${round(x1 + bend)} ${round(y1)} ${round(x2 - bend)} ${round(y2)} ${round(x2)} ${round(y2)}`,
        mid: { x: round((x1 + x2) / 2), y: round((y1 + y2) / 2) },
      })
    } else {
      // Retour à la ligne : du bas de A, une grande courbe jusqu'au haut de B (revenu à gauche).
      const [x1, y1, x2, y2] = [a.x + a.width / 2, a.y + a.height, b.x + b.width / 2, b.y]
      const middle = (y1 + y2) / 2
      links.push({
        from: index,
        to: index + 1,
        wraps,
        path: `M ${round(x1)} ${round(y1)} C ${round(x1)} ${round(middle + 24)} ${round(x2)} ${round(middle - 24)} ${round(x2)} ${round(y2)}`,
        mid: { x: round((x1 + x2) / 2), y: round(middle) },
      })
    }
  }
  const width = Math.max(...boxes.map((box) => box.x + box.width)) + padding
  const totalHeight = Math.max(...boxes.map((box) => box.y + box.height)) + padding + wave
  return { boxes, links, width, height: totalHeight, perRow }
}
