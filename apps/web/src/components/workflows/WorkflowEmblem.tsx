import { useId, type SVGProps } from 'react'
import type { WorkflowLook } from '../../lib/api'
import { alienPalette } from '../../lib/alien'
import { constellation, stepsSeed, type SeedStep } from '../../lib/constellation'

// L'emblème d'un workflow : une constellation. Chaque étape est une étoile,
// reliée à la suivante, sur une pastille de la couleur choisie (celles des
// bonshommes) et de la forme choisie (rond, carré, hexagone). Le tracé est tiré
// de ce que fait chaque étape (agent, outil, modèle ; pas de la consigne) :
// stable d'un affichage à l'autre, et inchangé à l'enregistrement. (Le flocon
// est gardé dans SnowflakeEmblem.)

const HEXAGON = Array.from({ length: 6 }, (_, index) => {
  const angle = -Math.PI / 2 + (index * Math.PI) / 3
  return `${50 + 46 * Math.cos(angle)},${50 + 46 * Math.sin(angle)}`
}).join(' ')

function Badge({ shape, ...props }: { shape: WorkflowLook['shape'] } & SVGProps<SVGElement>) {
  if (shape === 'carre') return <rect x="5" y="5" width="90" height="90" rx="22" {...(props as SVGProps<SVGRectElement>)} />
  if (shape === 'hexagone') return <polygon points={HEXAGON} strokeLinejoin="round" {...(props as SVGProps<SVGPolygonElement>)} />
  return <circle cx="50" cy="50" r="46" {...(props as SVGProps<SVGCircleElement>)} />
}

export default function WorkflowEmblem({ look, steps, size = 32, label }: { look: WorkflowLook; steps: readonly SeedStep[]; size?: number; label?: string }) {
  const id = useId()
  const tone = alienPalette[look.color]
  const shape = look.shape ?? 'rond'
  const { stars, specks: dots } = constellation(steps.length, stepsSeed(steps))
  const last = stars.length - 1
  return (
    <svg className="wf-emblem" width={size} height={size} viewBox="0 0 100 100" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} data-shape={shape} data-stars={stars.length}>
      <defs>
        {/* Ciel de nuit teinté de la couleur : les étoiles restent lisibles, même pour une couleur claire. */}
        <radialGradient id={`${id}-sky`} cx="30%" cy="25%" r="90%">
          <stop offset="0" stopColor={tone.base} stopOpacity={0.55} />
          <stop offset=".6" stopColor={tone.shade} stopOpacity={0.35} />
          <stop offset="1" stopColor={tone.shade} stopOpacity={0.15} />
        </radialGradient>
        <clipPath id={`${id}-clip`}>
          <Badge shape={shape} />
        </clipPath>
      </defs>
      <Badge shape={shape} fill="#0c1628" />
      <Badge shape={shape} fill={`url(#${id}-sky)`} stroke={tone.base} strokeWidth={4} />
      <g clipPath={`url(#${id}-clip)`}>
        {dots.map(([x, y], index) => (
          <circle key={index} cx={x} cy={y} r={1.6} fill={tone.light} opacity={0.5} />
        ))}
        <polyline points={stars.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={tone.light} strokeOpacity={0.85} strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" />
        {stars.map(([x, y], index) => (
          <g key={index}>
            <circle cx={x} cy={y} r={index === last ? 13 : 10.5} fill={tone.light} opacity={0.28} />
            <circle cx={x} cy={y} r={index === last ? 7.5 : 6} fill={tone.light} />
            <circle cx={x} cy={y} r={index === last ? 3.2 : 2.5} fill="#fff" />
          </g>
        ))}
      </g>
    </svg>
  )
}
