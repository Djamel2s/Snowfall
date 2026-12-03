// Emblèmes dessinés (bulle d'un prompt, écusson d'une compétence) : une couleur
// stable tirée de l'identifiant (jamais au hasard à chaque affichage) et des
// initiales tirées du nom.

/** Couleurs des bonshommes (même ordre que alienColors). */
export const EMBLEM_COLORS = ['pink', 'coral', 'mint', 'lavender', 'sky', 'lime', 'snow', 'gold'] as const
export type EmblemColor = (typeof EMBLEM_COLORS)[number]

export function emblemColor(id: string): EmblemColor {
  let hash = 0
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
  return EMBLEM_COLORS[hash % EMBLEM_COLORS.length]!
}

/** Deux lettres : l'initiale des deux premiers mots, ou les deux premières lettres d'un mot seul. */
export function emblemInitials(name: string) {
  const words = name.normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? []
  if (!words.length) return '?'
  const letters = words.length === 1 ? [...words[0]!].slice(0, 2) : [[...words[0]!][0]!, [...words[1]!][0]!]
  return letters.join('').toLocaleUpperCase()
}

/** Un mot dessiné : sa position et sa longueur en caractères ; une variable ({{client}}) ressort. */
export type TextWord = { start: number; length: number; variable: boolean }

/**
 * Les premières lignes d'un texte, mot par mot, pour les dessiner en traits
 * (la bulle d'un prompt) : au plus `rows` lignes de `width` caractères.
 */
export function textRows(content: string, width = 16, rows = 3): TextWord[][] {
  const tokens = content.match(/\{\{\s*[^}]+?\s*\}\}|\S+/g) ?? []
  const lines: TextWord[][] = [[]]
  let column = 0
  for (const token of tokens) {
    const variable = token.startsWith('{{')
    // Une variable compte comme un mot court ; un mot trop long est coupé à la largeur.
    const length = Math.min(width, variable ? 5 : [...token].length)
    if (column > 0 && column + length > width) {
      if (lines.length === rows) break
      lines.push([])
      column = 0
    }
    lines.at(-1)!.push({ start: column, length, variable })
    column += length + 1
  }
  return lines.filter((line) => line.length)
}
