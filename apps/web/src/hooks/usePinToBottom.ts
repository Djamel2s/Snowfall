import { useLayoutEffect } from 'react'

/** Temps pendant lequel on suit la croissance du contenu après l'ouverture. */
const FOLLOW_MS = 2500

/** Gestes de l'utilisateur : molette, doigt, barre de défilement, clavier. */
const USER_SCROLL = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/**
 * À l'ouverture d'une conversation (ou au retour sur la vue de discussion) :
 * saut immédiat tout en bas (marge du bas comprise), sans animation, puis on y reste pendant
 * que le contenu finit de s'afficher (formules, images, aperçus qui grandissent
 * après coup). Dès que l'utilisateur fait défiler lui-même, on le laisse faire.
 *
 * `key` change à chaque ouverture ; null = rien à afficher (chargement, accueil).
 */
export function usePinToBottom(area: HTMLElement | null, key: string | null) {
  useLayoutEffect(() => {
    if (!area || key === null) return
    const toBottom = () => area.scrollTo({ top: area.scrollHeight, behavior: 'instant' })
    toBottom()

    const observer = new ResizeObserver(toBottom)
    for (const child of Array.from(area.children)) observer.observe(child)
    const release = () => {
      observer.disconnect()
      window.clearTimeout(timer)
      for (const event of USER_SCROLL) area.removeEventListener(event, release)
    }
    const timer = window.setTimeout(release, FOLLOW_MS)
    for (const event of USER_SCROLL) area.addEventListener(event, release, { passive: true })
    return release
  }, [area, key])
}
