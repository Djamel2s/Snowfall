import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { Check, KeyRound, Search } from 'lucide-react'
import type { Agent, ProviderCatalog } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { providerMeta } from '../lib/providers'
import {
  choiceOf,
  isCurrent,
  responderOptions,
  type Responder,
  type ResponderChoice,
  type ResponderOption,
} from '../lib/responder'
import { AgentAvatar, ProviderLogo } from './AgentAvatar'
import { useBranding } from '../lib/branding'
import AutoReel, { AutoGhost } from './AutoReel'

/** Contrôle clavier depuis le champ de message (mention « @ »). */
export type PickerControl = { handleKey: (event: KeyboardEvent) => boolean }

type Props = {
  current: Responder
  agents: Agent[]
  providers: ProviderCatalog[]
  open: boolean
  /** Texte tapé après « @ » dans le message ; null quand la liste est ouverte au clic. */
  mention: string | null
  onOpenChange: (open: boolean) => void
  onPick: (choice: ResponderChoice) => void
  controlRef?: Ref<PickerControl>
  /** Un fournisseur n'est pas encore connecté : lien vers le panneau Modèles. */
  onConnectProvider?: () => void
  /** Choix automatique actif sur cette conversation (« ? » coché dans la liste). */
  auto?: boolean
  /** Montrer le « ? » transparent à la place du répondeur (en attente du prochain message). */
  ghost?: boolean
  /** Tirage en cours : cible inconnue (null) puis connue ; onLocked une fois posé dessus. */
  spin?: { target: string | null; onLocked: () => void } | null
}

const responderKey = (current: Responder) =>
  current.kind === 'agent' ? current.agent.id : current.kind === 'model' ? `${current.provider}:${current.model}` : 'default'

/**
 * Le « bonhomme » (ou le logo du modèle) qui dépasse du composer : un clic
 * ouvre la liste des agents et des modèles, comme une mention « @ ».
 */
export default function ResponderPicker({ current, agents, providers, open, mention, onOpenChange, onPick, controlRef, onConnectProvider, auto = false, ghost = false, spin = null }: Props) {
  const { t } = useI18n()
  const brand = useBranding()
  const [query, setQuery] = useState('')
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listId = useId()

  const options = responderOptions(agents, providers, mention ?? query)
  // Élément actif : celui survolé / choisi au clavier, sinon l'actuel, sinon le premier.
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.key === activeKey),
    activeKey ? -1 : options.findIndex((option) => isCurrent(option, current, auto)),
  )
  const active = options[activeIndex]
  // Tout ce qui peut sortir du tirage (stable tant que la liste ne change pas).
  const reelItems = useMemo(
    () => responderOptions(agents, providers, '').filter((option) => option.kind !== 'auto'),
    [agents, providers],
  )
  const asAgent = current.kind === 'agent' || ghost || spin !== null

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onOpenChange(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open, onOpenChange])

  useEffect(() => {
    if (open && mention === null) searchRef.current?.focus()
  }, [open, mention])

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(active?.key ?? '')}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active?.key])

  function toggle() {
    setQuery('')
    setActiveKey(null)
    onOpenChange(!open)
  }

  function pick(option: ResponderOption) {
    setActiveKey(null)
    onOpenChange(false)
    onPick(choiceOf(option))
  }

  function move(step: number) {
    const next = options[Math.min(Math.max(activeIndex + step, 0), options.length - 1)]
    if (next) setActiveKey(next.key)
  }

  function handleKey(event: KeyboardEvent) {
    if (!open) return false
    switch (event.key) {
      case 'ArrowDown':
        move(1)
        break
      case 'ArrowUp':
        move(-1)
        break
      case 'Enter':
      case 'Tab':
        if (!active) return false
        pick(active)
        break
      case 'Escape':
        onOpenChange(false)
        break
      default:
        return false
    }
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  useImperativeHandle(controlRef, () => ({ handleKey }))

  return (
    <div className={`composer-peek ${asAgent ? '' : 'composer-peek-model'} ${spin ? 'composer-peek-spinning' : ''}`} ref={rootRef}>
      <span className="composer-peek-halo" aria-hidden="true" />
      <button
        type="button"
        key={spin ? 'spin' : ghost ? 'auto' : responderKey(current)}
        className="composer-peek-window composer-peek-button"
        aria-label={t('picker.change')}
        title={t('picker.change')}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={toggle}
      >
        {spin ? (
          <AutoReel items={reelItems} target={spin.target} onLocked={spin.onLocked} />
        ) : ghost ? (
          <AutoGhost size={120} />
        ) : current.kind === 'agent' ? (
          <AgentAvatar avatar={current.agent.avatar} size={120} mood="hello" />
        ) : (
          <span className="composer-peek-logo">
            {current.kind === 'model' ? (
              <ProviderLogo provider={current.provider} size={24} />
            ) : (
              <img src={brand.logo} alt="" width={26} height={26} />
            )}
          </span>
        )}
      </button>

      {open && (
        <div className="responder-popover" onKeyDown={(event) => void handleKey(event)}>
          {mention === null && (
            <label className="model-select-search">
              <Search size={13} />
              <input
                ref={searchRef}
                aria-label={t('picker.search')}
                placeholder={t('picker.search')}
                value={query}
                aria-controls={listId}
                aria-activedescendant={active ? `${listId}-${activeIndex}` : undefined}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActiveKey(null)
                }}
              />
            </label>
          )}
          <ul id={listId} ref={listRef} role="listbox" aria-label={t('picker.change')}>
            {options.map((option, index) => {
              const previous = options[index - 1]
              const header =
                option.kind === 'auto'
                  ? null
                  : option.kind === 'agent'
                  ? previous?.kind !== 'agent' && <SectionHeader label={t('picker.agents')} />
                  : (previous?.kind !== 'model' || previous.provider !== option.provider) && (
                      <SectionHeader label={providerMeta[option.provider].label} provider={option.provider} />
                    )
              const selected = isCurrent(option, current, auto)
              return [
                header && <li key={`${option.key}-header`} role="presentation">{header}</li>,
                <li
                  key={option.key}
                  id={`${listId}-${index}`}
                  data-key={option.key}
                  role="option"
                  aria-selected={selected}
                  className={`responder-option ${option.kind === 'auto' ? 'responder-option-auto' : ''} ${index === activeIndex ? 'active' : ''}`}
                  title={option.kind === 'model' ? option.model : undefined}
                  onPointerEnter={() => setActiveKey(option.key)}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => pick(option)}
                >
                  {option.kind === 'auto' ? (
                    <>
                      <AutoGhost size={22} />
                      <span className="responder-option-name">{t('picker.auto')}</span>
                    </>
                  ) : option.kind === 'agent' ? (
                    <>
                      <AgentAvatar avatar={option.agent.avatar} size={22} />
                      <span className="responder-option-name">{option.agent.name}</span>
                      <ProviderLogo provider={option.agent.provider} size={11} />
                    </>
                  ) : (
                    <span className="responder-option-name">{option.label}</span>
                  )}
                  {selected && <Check size={13} />}
                </li>,
              ]
            })}
            {options.length === 0 && <li className="model-select-empty">{t('picker.none')}</li>}
          </ul>
          {onConnectProvider && mention === null && providers.some((provider) => provider.id !== 'local' && !provider.available) && (
            <button
              type="button"
              className="responder-connect"
              onClick={() => {
                onOpenChange(false)
                onConnectProvider()
              }}
            >
              <KeyRound size={13} />
              {t('models.connectProvider')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function SectionHeader({ label, provider }: { label: string; provider?: Agent['provider'] }) {
  return (
    <span className="responder-section">
      {provider && <ProviderLogo provider={provider} size={11} />}
      {label}
    </span>
  )
}
