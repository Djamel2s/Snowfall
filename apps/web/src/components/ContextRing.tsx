import { useEffect, useRef, useState } from 'react'
import { Shrink } from 'lucide-react'
import { api, type ConversationContext } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { compactTokens, smallEuros } from '../lib/money'

// Fenêtre de contexte, comme dans LibreChat : un anneau au-dessus du bouton
// d'envoi montre la part de la fenêtre du modèle qu'occupe ce qu'il reçoit
// (consignes, outils, résumé, messages). Survol : jetons et coût. Clic : la
// répartition, le dernier tour, le total de la conversation, et « Compacter ».

type Props = {
  conversationId: string
  /** Change après chaque réponse : l'anneau se relit. */
  version: number
  canWrite: boolean
  onError: (message: string) => void
}

const SIZE = 30
const RADIUS = 12
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const PARTS = ['system', 'tools', 'summary', 'messages'] as const

export function ContextRing({ conversationId, version, canWrite, onError }: Props) {
  const { t, locale } = useI18n()
  const [context, setContext] = useState<ConversationContext | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    api
      .getContext(conversationId)
      .then((value) => !cancelled && setContext(value))
      .catch(() => !cancelled && setContext(null))
    return () => {
      cancelled = true
    }
  }, [conversationId, version])

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  if (!context || context.messages === 0) return null
  const k = (value: number) => compactTokens(value, locale)
  const ratio = context.used / context.window
  const percent = Math.min(100, Math.round(ratio * 100))
  const level = ratio >= 0.85 ? 'full' : ratio >= 0.6 ? 'warn' : 'ok'
  const free = Math.max(0, context.window - context.used)
  const cost = (euros: number | undefined) => (euros === undefined ? t('cost.unpriced') : smallEuros(euros, locale))
  const summary = t('context.summary', { used: k(context.used), window: k(context.window), cost: cost(context.total.unpriced ? undefined : context.total.euros) })

  const compact = async () => {
    setBusy(true)
    try {
      setContext((await api.compactConversation(conversationId)).context)
    } catch (error) {
      onError(error instanceof Error ? error.message : t('context.compactFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="context-ring" ref={root}>
      <button type="button" className={`context-ring-button ${level}`} aria-label={t('context.label', { percent })} aria-expanded={open} title={summary} onClick={() => setOpen((value) => !value)}>
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <circle className="context-ring-track" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} />
          <circle
            className="context-ring-value"
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - Math.max(percent, 2) / 100)}
            transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          />
        </svg>
      </button>
      {open && (
        <div className="context-ring-detail" role="dialog" aria-label={t('context.title')}>
          <div className="context-ring-head">
            <strong>{t('context.title')}</strong>
            {context.model && <small>{context.model}</small>}
          </div>
          <p className="context-ring-figure">{t('context.window', { used: k(context.used), window: k(context.window), percent })}</p>
          {/* Répartition : une couleur par catégorie, le reste est libre. */}
          <div className="context-ring-meter" aria-hidden="true">
            {PARTS.map((part) => (
              <span key={part} className={`context-part-${part}`} style={{ width: `${(context.composition[part] / context.window) * 100}%` }} />
            ))}
          </div>
          <ul className="context-ring-parts">
            {PARTS.map((part) => (
              <li key={part}>
                <span className={`context-dot context-part-${part}`} />
                <span>{t(`context.part.${part}`)}</span>
                <span>{k(context.composition[part])}</span>
              </li>
            ))}
            <li>
              <span className="context-dot context-part-free" />
              <span>{t('context.part.free')}</span>
              <span>{k(free)}</span>
            </li>
          </ul>
          <dl className="context-ring-usage">
            {context.lastTurn && (
              <>
                <dt>{t('context.lastTurn')}</dt>
                <dd>{t('context.turn', { input: k(context.lastTurn.inputTokens), output: k(context.lastTurn.outputTokens), cost: cost(context.lastTurn.euros) })}</dd>
              </>
            )}
            <dt>{t('context.conversation')}</dt>
            <dd>{t('context.turn', { input: k(context.total.inputTokens), output: k(context.total.outputTokens), cost: cost(context.total.unpriced ? undefined : context.total.euros) })}</dd>
          </dl>
          {context.forgotten > 0 && <p className="context-ring-warning">{t('context.forgotten', { count: context.forgotten })}</p>}
          {context.summarized > 0 && <p className="context-ring-hint">{t('context.summarized', { count: context.summarized, total: context.messages })}</p>}
          {canWrite && (
            <button type="button" className="context-ring-compact" disabled={busy || !context.compactable} onClick={() => void compact()}>
              <Shrink size={14} aria-hidden="true" />
              {busy ? t('context.compacting') : t('context.compact')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
