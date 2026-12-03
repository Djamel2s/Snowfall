import { useEffect, useRef, useState } from 'react'
import type { ResponderOption } from '../lib/responder'
import { ghostTone } from '../lib/alien'
import { AgentAvatar, ProviderLogo } from './AgentAvatar'
import Alien from './Alien'

type Item = Exclude<ResponderOption, { kind: 'auto' }>

/** Défilement rapide, puis ralenti (pas multiplié à chaque cran) jusqu'à la cible. */
const FAST_MS = 70
const SLOWDOWN = 1.22
const LANDING_STEPS = 9
const LOCK_MS = 520

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduce-motion'))

/**
 * Tirage du choix automatique : les agents et modèles défilent comme une boîte
 * à objets, ralentissent, puis se verrouillent sur celui choisi par le serveur.
 * Tant que la cible est inconnue (target null), ça tourne à pleine vitesse.
 */
export default function AutoReel({ items, target, onLocked }: { items: Item[]; target: string | null; onLocked: () => void }) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * Math.max(items.length, 1)))
  const [locked, setLocked] = useState(false)
  const lockedRef = useRef(onLocked)
  useEffect(() => {
    lockedRef.current = onLocked
  }, [onLocked])

  useEffect(() => {
    if (items.length === 0) {
      if (target !== null) lockedRef.current()
      return
    }
    const goal = target === null ? -1 : items.findIndex((item) => item.key === target)
    // Cible absente de la liste (ou mouvement réduit) : on se pose directement.
    if (target !== null && (goal === -1 || prefersReducedMotion())) {
      const land = window.setTimeout(() => {
        if (goal !== -1) setIndex(goal)
        setLocked(true)
      }, 0)
      const timer = window.setTimeout(() => lockedRef.current(), goal === -1 ? 0 : 200)
      return () => {
        window.clearTimeout(land)
        window.clearTimeout(timer)
      }
    }

    let timer = 0
    let current = index
    if (target === null) {
      timer = window.setInterval(() => {
        current = (current + 1) % items.length
        setIndex(current)
      }, FAST_MS)
      return () => window.clearInterval(timer)
    }

    // Atterrissage : au moins LANDING_STEPS crans, en finissant pile sur la cible.
    const distance = (goal - current + items.length) % items.length
    let remaining = distance + items.length * Math.ceil(Math.max(0, LANDING_STEPS - distance) / items.length)
    let delay = FAST_MS
    const step = () => {
      current = (current + 1) % items.length
      setIndex(current)
      remaining--
      if (remaining <= 0) {
        setLocked(true)
        timer = window.setTimeout(() => lockedRef.current(), LOCK_MS)
        return
      }
      delay *= SLOWDOWN
      timer = window.setTimeout(step, delay)
    }
    timer = window.setTimeout(step, delay)
    return () => window.clearTimeout(timer)
    // index : point de départ lu une fois par phase (vitesse folle → atterrissage).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, items])

  const item = items[index]
  return (
    <span className={`auto-reel ${locked ? 'auto-reel-locked' : ''}`} data-testid="auto-reel" data-key={item?.key}>
      {item && (
        <span key={`${item.key}-${index}`} className="auto-reel-item">
          {item.kind === 'agent' ? (
            <AgentAvatar avatar={item.agent.avatar} size={120} mood={locked ? 'hello' : 'idle'} />
          ) : (
            <span className="auto-reel-model">
              <ProviderLogo provider={item.provider} size={52} />
            </span>
          )}
        </span>
      )}
    </span>
  )
}

/** Le « ? » : un bonhomme transparent, en attente du tirage. */
export function AutoGhost({ size }: { size: number }) {
  return (
    <span className={`auto-ghost ${size < 40 ? 'auto-ghost-small' : ''}`} style={{ width: size, height: size }}>
      <span className="agent-avatar" style={{ width: size, height: size }}>
        <Alien
          avatar={{ kind: 'alien', color: 'snow', eyes: 'classic', accessory: 'none' }}
          size={size}
          tone={ghostTone}
          // Dans la tête : il bouge avec elle. Le point tombe sur la bouche (y 53,5).
          mark={
            <text className="auto-ghost-mark" x="50" y="38" textAnchor="middle" fontSize="40" fontWeight="800">
              ?
            </text>
          }
        />
      </span>
    </span>
  )
}
