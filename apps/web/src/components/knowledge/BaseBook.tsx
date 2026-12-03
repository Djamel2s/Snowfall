import type { ReactNode } from 'react'
import { BaseIcon } from '../ui/EntityIcon'

/**
 * Une base de connaissances : son icône de livre (ou sa photo), et au pied les
 * visages des agents qui s'en servent (grille seulement).
 */
export default function BaseBook({ image, confidential, size = 36, faces }: { image?: string | null; confidential?: boolean; size?: number; faces?: ReactNode }) {
  return (
    <span className="base-book">
      <BaseIcon image={image} size={size} confidential={confidential} />
      {faces && <span className="base-book-faces">{faces}</span>}
    </span>
  )
}
