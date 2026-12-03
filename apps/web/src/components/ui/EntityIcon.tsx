import { useId, type ReactNode } from 'react'
import { Lock } from 'lucide-react'

// Icône d'une ressource (base de connaissances, connecteur) : la photo choisie
// par son auteur, sinon l'icône par défaut. La photo est recadrée et réencodée
// dans le navigateur (EXIF, GPS retirés) avant tout envoi.

/** Photo de la ressource, ou son icône par défaut ; badge : petit signe en coin (cadenas d'une base confidentielle). */
export function EntityIcon({ image, fallback, size = 16, badge }: { image?: string | null; fallback: ReactNode; size?: number; badge?: ReactNode }) {
  if (!image) return <>{fallback}</>
  return (
    <span className="entity-icon" style={{ width: size, height: size }}>
      <img src={image} alt="" width={size} height={size} />
      {badge && <span className="entity-icon-badge">{badge}</span>}
    </span>
  )
}

// Formes (grille 24, contours de lucide « Folder » et « Book ») : la photo choisie s'y découpe,
// la forme dit ce que c'est (un projet, une base de connaissances).
const SHAPES = {
  folder: {
    outline: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
    clip: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
    image: { x: 2, y: 3, width: 20, height: 17 },
  },
  book: {
    outline: 'M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20',
    // La couverture seulement : la tranche des pages reste dessinée dessous.
    clip: 'M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v14H6.5A2.5 2.5 0 0 0 4 19.5Z',
    image: { x: 4, y: 2, width: 16, height: 17.5 },
  },
} as const

/** Icône d'une ressource en forme de dossier ou de livre ; sa photo, s'il y en a une, découpée dans la forme. */
export function ShapeIcon({ shape, image, size = 16, badge }: { shape: keyof typeof SHAPES; image?: string | null; size?: number; badge?: ReactNode }) {
  // Identifiant sûr dans url(#…) : useId produit « :r1: » ou « «r1» ».
  const clip = `shape-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const { outline, clip: clipPath, image: frame } = SHAPES[shape]
  const icon = (
    <svg className={`shape-icon ${shape === 'folder' ? 'project-icon' : 'base-icon'}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {image && (
        <>
          <clipPath id={clip}>
            <path d={clipPath} />
          </clipPath>
          <image href={image} {...frame} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />
        </>
      )}
      {/* Trait de 1,5 px quelle que soit la taille : celui des autres icônes du menu, pas grossi avec l'icône. */}
      <path d={outline} vectorEffect="non-scaling-stroke" />
    </svg>
  )
  if (!badge) return icon
  return (
    <span className="entity-icon" style={{ width: size, height: size }}>
      {icon}
      <span className="entity-icon-badge">{badge}</span>
    </span>
  )
}

/** Icône d'un projet : un dossier. */
export function ProjectIcon({ image, size = 16 }: { image?: string | null; size?: number }) {
  return <ShapeIcon shape="folder" image={image} size={size} />
}

/** Icône d'une base de connaissances : un livre ; cadenas en coin si elle est confidentielle. */
export function BaseIcon({ image, size = 16, confidential }: { image?: string | null; size?: number; confidential?: boolean }) {
  return <ShapeIcon shape="book" image={image} size={size} badge={confidential ? <Lock /> : undefined} />
}
