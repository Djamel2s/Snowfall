// Constellation : une étoile par étape, tracé tiré des étapes (stable).

/** Au-delà, les étoiles se serrent trop pour rester lisibles en petit. */
const MAX_STARS = 8

/** Une étape, d'un workflow ou d'un modèle du catalogue (qui nomme un modèle d'agent). */
export type SeedStep = { kind: string; agentId?: string; template?: string; tool?: string; serverId?: string; mcpTool?: string; provider?: string; model?: string }

/** Ce qui identifie une étape (la consigne change à chaque frappe : exclue). */
export function stepsSeed(steps: readonly SeedStep[]) {
  return steps
    .map((step) => (step.kind === 'agent' ? `a:${step.agentId ?? step.template ?? ''}` : step.kind === 'model' ? `m:${step.provider}:${step.model}` : `t:${step.tool ?? ''}:${step.serverId ?? ''}:${step.mcpTool ?? ''}`))
    .join('|')
}

/** Générateur pseudo-aléatoire déterministe (mulberry32), amorcé par l'identifiant. */
function random(seed: string) {
  let state = 0
  for (const char of seed) state = (Math.imul(state, 31) + char.charCodeAt(0)) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Les étoiles, de gauche à droite, en zigzag : une ligne qui avance sans être droite. */
export function constellation(steps: number, seed: string) {
  const count = Math.max(1, Math.min(MAX_STARS, steps))
  const next = random(seed)
  if (count === 1) return { stars: [[50, 50]] as [number, number][], specks: specks(next) }
  const flip = next() < 0.5 ? 1 : -1
  const stars = Array.from({ length: count }, (_, index): [number, number] => {
    const x = 24 + (index * 52) / (count - 1)
    const lift = (index % 2 ? -1 : 1) * flip * (6 + next() * 15)
    return [x, 50 + lift]
  })
  return { stars, specks: specks(next) }
}

/** Petites étoiles de fond : décor, toujours les mêmes pour un workflow. */
function specks(next: () => number) {
  return Array.from({ length: 6 }, () => [16 + next() * 68, 16 + next() * 68] as [number, number])
}
