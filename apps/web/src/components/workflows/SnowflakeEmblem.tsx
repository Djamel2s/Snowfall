import { useId } from 'react'
import type { WorkflowLook } from '../../lib/api'
import { alienPalette } from '../../lib/alien'
import { GLYPHS } from '../../lib/workflow-look'

// Flocon (ancien emblème des workflows, gardé pour une autre entité) : un flocon. Toujours 6 branches au moins (8 au plus),
// pour rester un flocon ; chaque étape ALLUME une branche (longue, colorée,
// ramifiée), les autres restent courtes et pâles : chaque workflow a sa
// silhouette. On choisit la couleur (celles des bonshommes), le style des
// branches et le symbole au centre.

const polar = (radius: number, angle: number) => [50 + radius * Math.cos(angle), 50 + radius * Math.sin(angle)] as const

export default function SnowflakeEmblem({ look, branches, size = 32, label }: { look: WorkflowLook; branches: number; size?: number; label?: string }) {
  const id = useId()
  const tone = alienPalette[look.color]
  const count = Math.max(6, Math.min(8, branches))
  const lit = Math.max(0, Math.min(count, branches))
  const Glyph = GLYPHS[look.glyph]
  // Branches allumées réparties régulièrement (2 : haut et bas ; 3 : en triangle) : un flocon équilibré.
  const litIndexes = new Set(Array.from({ length: lit }, (_, step) => Math.round((step * count) / lit) % count))
  const arms = Array.from({ length: count }, (_, index) => ({ angle: -Math.PI / 2 + (index * 2 * Math.PI) / count, on: litIndexes.has(index) }))
  const side = (radius: number, angle: number, length: number, spread: number) =>
    [-1, 1].map((sign) => {
      const [x1, y1] = polar(radius, angle)
      const [x2, y2] = [x1 + length * Math.cos(angle + sign * spread), y1 + length * Math.sin(angle + sign * spread)]
      return <line key={`${radius}-${sign}`} x1={x1} y1={y1} x2={x2} y2={y2} />
    })
  return (
    <svg className="snowflake-emblem" width={size} height={size} viewBox="0 0 100 100" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <radialGradient id={`${id}-core`} cx="38%" cy="32%" r="75%">
          <stop offset="0" stopColor={tone.light} />
          <stop offset=".5" stopColor={tone.base} />
          <stop offset="1" stopColor={tone.shade} />
        </radialGradient>
      </defs>
      <g stroke={tone.base} strokeWidth={look.style === 'fine' ? 4 : 5.5} strokeLinecap="round" fill="none">
        {arms.map(({ angle, on }) => {
          const [x1, y1] = polar(20, angle)
          const [x2, y2] = polar(on ? 45 : 36, angle)
          // Branche éteinte (pas d'étape) : courte, pâle, sans ramification.
          if (!on) return <line key={angle} x1={x1} y1={y1} x2={x2} y2={y2} opacity={0.55} />
          return (
            <g key={angle}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} />
              {look.style === 'fine' && side(36, angle, 7, Math.PI / 4)}
              {look.style === 'cristal' && [...side(28, angle, 10, Math.PI / 3.2), ...side(37, angle, 6.5, Math.PI / 3.2)]}
            </g>
          )
        })}
      </g>
      {look.style === 'rond' &&
        arms.filter((arm) => arm.on).map(({ angle }) => {
          const [x, y] = polar(45, angle)
          const [mx, my] = polar(32, angle)
          return (
            <g key={angle} fill={tone.light}>
              <circle cx={x} cy={y} r={5.5} />
              <circle cx={mx} cy={my} r={3} />
            </g>
          )
        })}
      <circle cx="50" cy="50" r="21" fill={`url(#${id}-core)`} stroke={tone.shade} strokeWidth="2" />
      <Glyph x={38} y={38} width={24} height={24} color="#0b1424" strokeWidth={2.4} />
    </svg>
  )
}
