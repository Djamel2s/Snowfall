import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Code2, Component, Download, Eye, Play, SquareDashedMousePointer, Trash2, X } from 'lucide-react'
import { prototypePage } from '../artifact-kit/page'
import { ApiError } from '../lib/api'
import { artifactFileName, type OpenedArtifact } from '../lib/artifacts'
import { componentShelf, deleteDesignComponent, saveDesignComponent, useDesignComponents, usesComponents } from '../lib/design-components'
import { useI18n } from '../lib/i18n'
import { repairMermaid } from '../lib/mermaid-repair'
import { elementHtml } from '../lib/prototype-dom'
import { fingerprint, PATH, targetBlock } from '../lib/prototype-edit'

/** Élément choisi dans une maquette, prêt à être joint au prochain message. */
export type PrototypeTarget = { label: string; block: string }

type Props = { artifact: OpenedArtifact; onClose: () => void; onTarget?: (target: PrototypeTarget) => void }

/** Nom d'un composant : comme l'API (il entre dans la consigne du modèle et dans un attribut). */
const COMPONENT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u

/**
 * Panneau d'artifact : le contenu produit par le modèle s'affiche dans une
 * iframe sandbox SANS allow-same-origin (origine opaque : ni cookies, ni API,
 * ni accès à cette page), servie avec sa propre CSP (aucun appel réseau).
 * Une page HTML s'ouvre sans scripts ; « Exécuter » les autorise, à ta demande.
 * Maquette : on peut y choisir un élément (le modifier dans le chat, ou l'enregistrer
 * comme composant de l'organisation) et voir la bibliothèque de composants.
 */
export default function ArtifactPanel({ artifact, onClose, onTarget }: Props) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'preview' | 'run' | 'code' | 'components'>('preview')
  const frameRef = useRef<HTMLIFrameElement>(null)
  const prototype = artifact.kind === 'prototype'
  const library = useDesignComponents()
  const components = useMemo(() => (prototype ? componentShelf(artifact.source, library) : undefined), [prototype, artifact.source, library])
  // Le cadre n'accepte qu'un rendu : une maquette qui réutilise des composants attend la bibliothèque.
  const waiting = prototype && usesComponents(artifact.source) && library === null
  // Nouveau cadre à chaque contenu ou mode : rien ne persiste d'un rendu à l'autre.
  // Panneau recréé à chaque ouverture (clé dans App) ; cadre neuf à chaque changement de mode.
  const frameKey = `${artifact.opening}:${mode}:${components ? fingerprint(JSON.stringify(components)) : ''}`
  // Diagramme : image SVG rendue par le cadre (téléchargée telle quelle, jamais affichée ici).
  const [rendered, setRendered] = useState<{ source: string; svg: string } | null>(null)
  const svg = rendered?.source === artifact.source ? rendered.svg : null
  // Choix d'un élément : mode actif, élément choisi, nom du composant à enregistrer.
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<{ path: string; label: string; html: string } | null>(null)
  const [name, setName] = useState('')
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)

  function download() {
    const [content, type] =
      artifact.kind === 'mermaid' && svg
        ? [svg, 'image/svg+xml']
        : artifact.kind === 'html'
          ? [artifact.source, 'text/html']
          : artifact.kind === 'prototype'
            ? [prototypePage(artifact.source, artifact.title, components), 'text/html']
          : artifact.kind === 'svg'
            ? [artifact.source, 'image/svg+xml']
            : [artifact.source, 'text/plain']
    const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }))
    const link = document.createElement('a')
    link.href = url
    link.download = artifactFileName(artifact, Boolean(svg))
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  useEffect(() => {
    if (mode === 'code' || mode === 'components') return
    const onMessage = (event: MessageEvent) => {
      // Seul notre cadre peut nous écrire : « prêt », l'image d'un diagramme, l'élément choisi.
      if (event.source !== frameRef.current?.contentWindow) return
      if (event.data?.type === 'artifact-svg') {
        const image: unknown = event.data.svg
        if (artifact.kind === 'mermaid' && typeof image === 'string' && image.length < 5_000_000 && image.startsWith('<svg')) {
          setRendered({ source: artifact.source, svg: image })
        }
        return
      }
      if (event.data?.type === 'sf-picked') {
        // Le cadre n'envoie qu'une adresse : le HTML est relu dans le texte de la maquette.
        const path: unknown = event.data.path
        const label: unknown = event.data.label
        if (!prototype || typeof path !== 'string' || !PATH.test(path)) return
        const html = elementHtml(artifact.source, path)
        if (!html) return
        setPicked({ path, html, label: typeof label === 'string' ? label.slice(0, 80) : path })
        setNotice(null)
        return
      }
      if (event.data?.type !== 'artifact-ready') return
      // Origine opaque : « * » est la seule cible possible ; le contenu n'a rien de secret pour ce cadre.
      frameRef.current?.contentWindow?.postMessage(
        {
          type: 'render',
          kind: artifact.kind,
          source: artifact.source,
          mode: mode === 'run' ? 'run' : 'preview',
          ...(components ? { components } : {}),
          // Secours si le modèle a écrit un libellé invalide (parenthèses sans guillemets…).
          ...(artifact.kind === 'mermaid' ? { fallback: repairMermaid(artifact.source) } : {}),
        },
        '*',
      )
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [artifact, mode, frameKey, components, prototype])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function changeMode(next: typeof mode) {
    setMode(next)
    setPicking(false)
    setPicked(null)
  }

  function togglePicking() {
    const next = !picking
    setPicking(next)
    if (!next) setPicked(null)
    frameRef.current?.contentWindow?.postMessage({ type: 'sf-pick', on: next }, '*')
    if (!next) frameRef.current?.contentWindow?.postMessage({ type: 'sf-unpick' }, '*')
  }

  function clearPicked() {
    setPicked(null)
    setNotice(null)
    frameRef.current?.contentWindow?.postMessage({ type: 'sf-unpick' }, '*')
  }

  function editInChat() {
    if (!picked || !onTarget) return
    const block = targetBlock({ path: picked.path, base: fingerprint(artifact.source), html: picked.html })
    if (!block) return setNotice({ text: t('artifact.pickTooBig'), error: true })
    onTarget({ label: picked.label, block })
    setNotice({ text: t('artifact.pickSent') })
  }

  async function saveComponent(event: FormEvent) {
    event.preventDefault()
    if (!picked) return
    const clean = name.trim()
    if (!COMPONENT_NAME.test(clean)) return setNotice({ text: t('artifact.componentName'), error: true })
    if (picked.html.length > 20_000) return setNotice({ text: t('artifact.pickTooBig'), error: true })
    try {
      await saveDesignComponent(clean, picked.html)
      setName('')
      setNotice({ text: t('artifact.componentSaved', { name: clean }) })
    } catch (error) {
      setNotice({ text: error instanceof ApiError && error.status === 409 ? t('artifact.componentConflict') : t('artifact.componentFailed'), error: true })
    }
  }

  return (
    <aside className="artifact-panel" aria-label={artifact.title}>
      <header className="artifact-header">
        <strong title={artifact.title}>{artifact.title}</strong>
        <div className="artifact-modes" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'preview'} title={t('artifact.previewHint')} onClick={() => changeMode('preview')}>
            <Eye size={13} />
            {t('artifact.preview')}
          </button>
          {artifact.kind === 'html' && (
            <button type="button" role="tab" aria-selected={mode === 'run'} title={t('artifact.runHint')} onClick={() => changeMode('run')}>
              <Play size={13} />
              {t('artifact.run')}
            </button>
          )}
          <button type="button" role="tab" aria-selected={mode === 'code'} onClick={() => changeMode('code')}>
            <Code2 size={13} />
            {t('artifact.code')}
          </button>
          {prototype && (
            <button type="button" role="tab" aria-selected={mode === 'components'} onClick={() => changeMode('components')}>
              <Component size={13} />
              {t('artifact.components')}
            </button>
          )}
        </div>
        {prototype && mode === 'preview' && (
          <button
            type="button"
            className="artifact-close artifact-pick-toggle"
            aria-pressed={picking}
            aria-label={t('artifact.pick')}
            title={t('artifact.pick')}
            onClick={togglePicking}
          >
            <SquareDashedMousePointer size={14} />
          </button>
        )}
        <button
          type="button"
          className="artifact-close"
          aria-label={t('artifact.download')}
          title={t('artifact.download')}
          onClick={download}
        >
          <Download size={14} />
        </button>
        <button type="button" className="artifact-close" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
          <X size={15} />
        </button>
      </header>
      {mode === 'code' ? (
        <pre className="artifact-code">{artifact.source}</pre>
      ) : mode === 'components' ? (
        <div className="artifact-library">
          {library === null ? (
            <span className="md-artifact-spinner" aria-hidden="true" />
          ) : library.length === 0 ? (
            <p className="artifact-empty">{t('artifact.componentsEmpty')}</p>
          ) : (
            <ul>
              {library.map((item) => (
                <li key={item.id}>
                  <Component size={14} aria-hidden="true" />
                  <span>{item.name}</span>
                  {item.canDelete && (
                    <button
                      type="button"
                      className="artifact-close"
                      aria-label={t('artifact.componentDelete', { name: item.name })}
                      title={t('artifact.componentDelete', { name: item.name })}
                      onClick={() => void deleteDesignComponent(item.id).catch(() => setNotice({ text: t('artifact.componentFailed'), error: true }))}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : waiting ? (
        <div className="artifact-frame" />
      ) : (
        <iframe
          key={frameKey}
          ref={frameRef}
          className="artifact-frame"
          title={artifact.title}
          src={artifact.kind === 'mermaid' ? '/artifact/mermaid.html' : artifact.kind === 'prototype' ? '/artifact/prototype.html' : '/artifact/frame.html'}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          allow=""
        />
      )}
      {mode === 'run' && <p className="artifact-note">{t('artifact.runNote')}</p>}
      {picking && !picked && <p className="artifact-note artifact-pick-hint">{t('artifact.pickHint')}</p>}
      {picked && (
        <div className="artifact-pick">
          <div className="artifact-pick-head">
            <span title={picked.label}>{picked.label}</span>
            <button type="button" className="artifact-close" aria-label={t('common.close')} onClick={clearPicked}>
              <X size={13} />
            </button>
          </div>
          <div className="artifact-pick-actions">
            {onTarget && (
              <button type="button" className="artifact-pick-edit" onClick={editInChat}>
                {t('artifact.pickEdit')}
              </button>
            )}
            <form onSubmit={(event) => void saveComponent(event)}>
              <input value={name} maxLength={40} placeholder={t('artifact.pickName')} aria-label={t('artifact.pickName')} onChange={(event) => setName(event.target.value)} />
              <button type="submit" disabled={!name.trim()}>
                {t('artifact.pickSave')}
              </button>
            </form>
          </div>
        </div>
      )}
      {notice && (
        <p className={`artifact-note ${notice.error ? '' : 'artifact-note-ok'}`} role="status">
          {notice.text}
        </p>
      )}
    </aside>
  )
}
