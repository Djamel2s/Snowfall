import { memo, useEffect, useMemo, useRef } from 'react'
import { componentShelf, useDesignComponents, usesComponents } from '../lib/design-components'
import { fingerprint } from '../lib/prototype-edit'

/** Taille réelle de l'appareil dessiné par le kit (miniature réduite à l'échelle). */
const DEVICE_SIZE = { mobile: { width: 392, height: 820 }, desktop: { width: 1200, height: 793 } } as const

/**
 * Miniature d'une maquette dans la carte du chat : le même cadre isolé que le panneau
 * (iframe sandbox sans allow-same-origin, CSP du cadre, kit seul exécuté), en mode
 * « thumb » : l'appareil seul, réduit, sans barre d'outils, jamais cliquable.
 */
function PrototypeThumb({ source, device, scale }: { source: string; device: 'mobile' | 'desktop'; scale: number }) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const size = DEVICE_SIZE[device]
  const library = useDesignComponents()
  // Composants réutilisés : le cadre attend la bibliothèque (il n'accepte qu'un seul rendu).
  const waiting = usesComponents(source) && library === null
  const components = useMemo(() => componentShelf(source, library), [source, library])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Seul notre cadre peut nous écrire, et seulement « prêt ».
      if (event.source !== frameRef.current?.contentWindow || event.data?.type !== 'artifact-ready') return
      frameRef.current?.contentWindow?.postMessage({ type: 'render', kind: 'prototype', source, mode: 'thumb', ...(components ? { components } : {}) }, '*')
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [source, components])

  return (
    <span className="md-proto-frame" style={{ width: size.width * scale, height: size.height * scale }}>
      {!waiting && (
        <iframe
          key={components ? fingerprint(JSON.stringify(components)) : ''}
          ref={frameRef}
          src="/artifact/prototype.html"
          title=""
          aria-hidden="true"
          tabIndex={-1}
          loading="lazy"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          allow=""
          style={{ width: size.width, height: size.height, transform: `scale(${scale})` }}
        />
      )}
    </span>
  )
}

export default memo(PrototypeThumb)
