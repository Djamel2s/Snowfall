import { useId } from 'react'
import { Lock } from 'lucide-react'
import { alienPalette } from '../../lib/alien'
import { emblemColor, emblemInitials, textRows } from '../../lib/emblem'
import { useI18n } from '../../lib/i18n'

// Bulle d'un prompt et écusson d'une compétence : même style que la constellation
// des workflows (ciel de nuit teinté, contour et lettres de la couleur), lisible
// quelle que soit la couleur. Couleur tirée du NOM : l'aperçu du formulaire a
// déjà la couleur finale, avant même l'enregistrement.

/** Police de l'app (les SVG n'en héritent pas partout). */
const FONT = 'Inter, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'

function Sky({ id, color }: { id: string; color: ReturnType<typeof emblemColor> }) {
  const tone = alienPalette[color]
  return (
    <radialGradient id={id} cx="30%" cy="25%" r="90%">
      <stop offset="0" stopColor={tone.base} stopOpacity={0.5} />
      <stop offset=".6" stopColor={tone.shade} stopOpacity={0.3} />
      <stop offset="1" stopColor={tone.shade} stopOpacity={0.12} />
    </radialGradient>
  )
}

/**
 * Un prompt : une bulle où l'on voit ses premières lignes (un trait par mot, les
 * variables en couleur) ; en pastille, le nombre de variables à remplir.
 */
export function PromptBubble({ name, content, variables, size = 36, label }: { name: string; content: string; variables: number; size?: number; label?: string }) {
  const { t } = useI18n()
  const uid = useId()
  const color = emblemColor(name)
  const tone = alienPalette[color]
  // Bulle arrondie, la queue en bas à gauche.
  const shape = 'M14 6h22a10 10 0 0 1 10 10v14a10 10 0 0 1-10 10H21l-9 7v-7.3A10 10 0 0 1 4 30V16A10 10 0 0 1 14 6Z'
  const rows = textRows(content)
  // Texte vide (nouveau prompt) : trois lignes pâles, l'idée d'un texte à venir.
  const lines = rows.length ? rows : [[{ start: 0, length: 16, variable: false }], [{ start: 0, length: 13, variable: false }], [{ start: 0, length: 8, variable: false }]]
  const unit = 28 / 16
  return (
    <span className="emblem" style={{ width: size, height: size }} role={label ? 'img' : undefined} aria-label={label}>
      <svg viewBox="0 0 50 50" width={size} height={size} aria-hidden="true">
        <defs>
          <Sky id={`${uid}-sky`} color={color} />
        </defs>
        <path d={shape} fill="#0c1628" />
        <path d={shape} fill={`url(#${uid}-sky)`} stroke={tone.base} strokeWidth="2.4" strokeLinejoin="round" />
        <g strokeWidth="3" strokeLinecap="round" opacity={rows.length ? 1 : 0.45}>
          {lines.map((line, row) =>
            line.map((word, index) => {
              const y = 16 + row * 7 + (3 - lines.length) * 3.5
              const x1 = 11 + word.start * unit
              const x2 = Math.max(x1 + 0.5, 11 + (word.start + word.length) * unit - 1.6)
              return <line key={`${row}-${index}`} x1={x1} y1={y} x2={x2} y2={y} stroke={word.variable ? tone.base : tone.light} strokeOpacity={word.variable ? 1 : 0.85} />
            }),
          )}
        </g>
      </svg>
      {variables > 0 && (
        <span className="emblem-count" role="img" aria-label={t('prompts.variableCount', { count: variables })} title={t('prompts.variableCount', { count: variables })} style={size > 48 ? { minWidth: 24, height: 24, borderRadius: 12, fontSize: 13 } : undefined}>
          {variables}
        </span>
      )}
    </span>
  )
}

/** Une compétence : un écusson à ses initiales, un ruban de version ; un cadenas si elle est confidentielle. */
export function SkillBadge({ name, version, confidential, size = 36, label }: { name: string; version: number; confidential?: boolean; size?: number; label?: string }) {
  const { t } = useI18n()
  const uid = useId()
  const color = emblemColor(name)
  const tone = alienPalette[color]
  const shield = 'M25 3 44 9v14c0 12-8 20.5-19 25C14 43.5 6 35 6 23V9Z'
  const small = size < 28
  return (
    <span className="emblem" style={{ width: size, height: size }} role={label ? 'img' : undefined} aria-label={label}>
      <svg viewBox="0 0 50 50" width={size} height={size} aria-hidden="true">
        <defs>
          <Sky id={`${uid}-sky`} color={color} />
        </defs>
        <path d={shield} fill="#0c1628" />
        <path d={shield} fill={`url(#${uid}-sky)`} stroke={tone.base} strokeWidth="2.4" strokeLinejoin="round" />
        <text x="25" y={small ? 26 : 22} textAnchor="middle" dominantBaseline="middle" fontSize="13.5" fontWeight="800" fontFamily={FONT} fill={tone.light}>
          {emblemInitials(name)}
        </text>
        {/* Le ruban de version (masqué en petit : illisible). */}
        {!small && (
          <g>
            <path d="M10 32h30l-3 4.5 3 4.5H10l3-4.5Z" fill={tone.base} />
            <text x="25" y="36.8" textAnchor="middle" dominantBaseline="middle" fontSize="8.5" fontWeight="800" fontFamily={FONT} fill="#0b1424">
              v{version}
            </text>
          </g>
        )}
      </svg>
      {confidential && (
        <span className="emblem-lock" role="img" aria-label={t('skills.confidential')} title={t('skills.confidential')} style={size > 48 ? { width: 24, height: 24 } : undefined}>
          <Lock size={small ? 7 : size > 48 ? 13 : 9} strokeWidth={2.6} />
        </span>
      )}
    </span>
  )
}
