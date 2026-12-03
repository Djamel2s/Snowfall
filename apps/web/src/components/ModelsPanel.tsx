import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, ExternalLink, KeyRound, Pencil, Trash2 } from 'lucide-react'
import { api, type CustomProviderStatus, type KeyProvider, type ModelKeysView, type ModelKeyStatus, type OrganizationSettings } from '../lib/api'
import { useI18n, type MessageKey } from '../lib/i18n'
import { providerMeta } from '../lib/providers'
import { ProviderLogo } from './AgentAvatar'
import { useCatalogView } from '../lib/catalog-view'
import { GridTile, ListEmpty, ListGrid, ListRow, ListRows, ListSection, PanelNew, PanelSearch, RowMenu, ViewToggle } from './ui/List'
import { CreationStudio, Section, StudioName, StudioPhoto } from './ui/Studio'
import EditIdentity from './ui/EditIdentity'
import { EntityIcon } from './ui/EntityIcon'

type Props = {
  isAdmin: boolean
  /** Fournisseur à ouvrir directement (depuis le choix du modèle). */
  openProvider?: KeyProvider | undefined
  /** Clés changées : catalogue des modèles à relire. */
  onChanged?: () => void
  onError: (message: string) => void
}

type Open = { kind: 'provider'; id: KeyProvider } | { kind: 'custom'; id: string } | { kind: 'edit'; id: string } | { kind: 'new' } | null

/** Où obtenir une clé, chez chaque fournisseur. */
const keyPages: Record<KeyProvider, string> = {
  mistral: 'https://console.mistral.ai/api-keys',
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
  google: 'https://aistudio.google.com/apikey',
  groq: 'https://console.groq.com/keys',
  deepseek: 'https://platform.deepseek.com/api_keys',
  xai: 'https://console.x.ai',
  openrouter: 'https://openrouter.ai/settings/keys',
  together: 'https://api.together.ai/settings/api-keys',
  fireworks: 'https://fireworks.ai/account/api-keys',
  cerebras: 'https://cloud.cerebras.ai',
  deepinfra: 'https://deepinfra.com/dash/api_keys',
  huggingface: 'https://huggingface.co/settings/tokens',
  sambanova: 'https://cloud.sambanova.ai/apis',
  moonshot: 'https://platform.moonshot.ai/console/api-keys',
  scaleway: 'https://console.scaleway.com/iam/api-keys',
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

/** Ce qui sert mes réponses, en quelques mots. */
function sourceLabel(item: ModelKeyStatus, t: Translate) {
  if (item.active === 'personal' && item.personal) return t('models.source.personal', { hint: item.personal.hint })
  if (item.active === 'organization') return t('models.source.organization')
  if (item.active === 'platform') return t('models.source.platform')
  return t('models.source.none')
}

/** Une entrée de la liste : fournisseur intégré ou personnalisé, même présentation. */
type Entry = { key: string; name: string; logo: 'custom' | 'local' | KeyProvider; image?: string | null | undefined; ready: boolean; chip: { label: string; tone: string }; subtitle?: string | undefined; open: Open }

function entries(view: ModelKeysView, t: Translate, isAdmin: boolean): Entry[] {
  // Un membre ne voit que ce que l'organisation autorise (sinon une longue liste
  // « Désactivé » qu'il ne peut pas changer) ; un administrateur voit tout, pour ouvrir.
  const builtIn = view.providers.filter((item) => isAdmin || item.allowed).map((item): Entry => ({
    key: item.id,
    name: providerMeta[item.id].label,
    logo: item.id,
    ready: Boolean(item.allowed && item.active),
    chip: !item.allowed ? { label: t('models.chip.off'), tone: 'muted' } : item.active ? { label: t('models.chip.ready'), tone: 'ok' } : { label: t('models.chip.connect'), tone: 'warn' },
    // La source seulement quand une clé sert : l'état est déjà dans la pastille.
    subtitle: item.active ? sourceLabel(item, t) : undefined,
    open: { kind: 'provider', id: item.id },
  }))
  const custom = view.custom.map((item): Entry => ({
    key: item.id,
    name: item.name,
    logo: item.kind === 'local' ? 'local' : 'custom',
    image: item.icon,
    ready: item.allowed && item.models > 0,
    chip: !item.allowed ? { label: t('models.chip.off'), tone: 'muted' } : item.models > 0 ? { label: t('models.chip.ready'), tone: 'ok' } : { label: t('models.chip.down'), tone: 'warn' },
    subtitle: item.allowed && item.models > 0 ? t('models.custom.count', { count: item.models }) : undefined,
    open: { kind: 'custom', id: item.id },
  }))
  return [...builtIn, ...custom]
}

/** Logo d'une entrée : la photo choisie pour un fournisseur ajouté, sinon le logo du fournisseur. */
function EntryLogo({ item, size }: { item: Entry; size: number }) {
  return <EntityIcon image={item.image} size={size} fallback={<ProviderLogo provider={item.logo} size={size} />} />
}

/**
 * Modèles (barre latérale) : les fournisseurs, et pour chacun la clé qui sert mes
 * réponses. Un membre pose SA clé si l'organisation l'autorise ; un administrateur
 * pose celle de l'organisation, décide des clés personnelles et ajoute des
 * fournisseurs personnalisés (serveurs compatibles OpenAI). Même format que les connecteurs.
 */
export default function ModelsPanel({ isAdmin, openProvider, onChanged, onError }: Props) {
  const { t } = useI18n()
  const [data, setData] = useState<ModelKeysView | null>(null)
  const [open, setOpen] = useState<Open>(openProvider ? { kind: 'provider', id: openProvider } : null)
  const [query, setQuery] = useState('')
  const [view, setView] = useCatalogView('models')
  const [mineView, setMineView] = useCatalogView('my-models')

  useEffect(() => {
    let cancelled = false
    api
      .listModelKeys()
      .then((value) => !cancelled && setData(value))
      .catch((cause: unknown) => !cancelled && onError(cause instanceof Error ? cause.message : String(cause)))
    return () => {
      cancelled = true
    }
  }, [onError])

  const update = (next: ModelKeysView) => {
    setData(next)
    onChanged?.()
  }

  const provider = open?.kind === 'provider' ? data?.providers.find((item) => item.id === open.id) : undefined
  if (provider) {
    return (
      <div className="settings-panel connectors-panel models-panel">
        <ProviderDetail key={provider.id} item={provider} isAdmin={isAdmin} onBack={() => setOpen(null)} onChanged={update} onError={onError} />
      </div>
    )
  }

  // « ⋯ » → Modifier (administrateur) : photo et nom, dans le formulaire de création.
  const edited = open?.kind === 'edit' ? data?.custom.find((item) => item.id === open.id) : undefined
  if (edited) {
    return (
      <EditIdentity
        key={edited.id}
        title={t('models.edit')}
        name={edited.name}
        image={edited.icon ?? null}
        fallback={<ProviderLogo provider={edited.kind === 'local' ? 'local' : 'custom'} size={64} />}
        nameLabel={t('models.custom.name')}
        onClose={() => setOpen(null)}
        onSave={async (changes) => {
          let next: ModelKeysView | null = null
          if (changes.name !== undefined) next = await api.renameModelProvider(edited.id, changes.name)
          if (changes.icon !== undefined) next = await api.setModelProviderIcon(edited.id, changes.icon)
          if (next) update(next)
          setOpen(null)
        }}
      />
    )
  }

  const custom = open?.kind === 'custom' ? data?.custom.find((item) => item.id === open.id) : undefined
  if (custom) {
    return (
      <div className="settings-panel connectors-panel models-panel">
        <CustomDetail
          key={custom.id}
          item={custom}
          isAdmin={isAdmin}
          onBack={() => setOpen(null)}
          onError={onError}
          onChanged={update}
          onEdit={() => setOpen({ kind: 'edit', id: custom.id })}
          onRemoved={(next) => {
            update(next)
            setOpen(null)
          }}
        />
      </div>
    )
  }

  if (open?.kind === 'new' && isAdmin) {
    return (
      <NewProvider
        onClose={() => setOpen(null)}
        onAdded={async (next, icon) => {
          // Le fournisseur ajouté : celui qui n'existait pas encore.
          const added = next.custom.find((item) => !data?.custom.some((known) => known.id === item.id))
          // Ajouté : une photo refusée ne l'annule pas (un nouvel essai ferait un doublon).
          if (added && icon) {
            try {
              next = await api.setModelProviderIcon(added.id, icon)
            } catch (cause) {
              onError(cause instanceof Error ? cause.message : String(cause))
            }
          }
          update(next)
          setOpen(added ? { kind: 'custom', id: added.id } : null)
        }}
      />
    )
  }

  const needle = query.trim().toLocaleLowerCase()
  const shown = data ? entries(data, t, isAdmin).filter((item) => !needle || item.name.toLocaleLowerCase().includes(needle)) : []
  // Mes fournisseurs : ceux qui servent déjà (clé posée) et ceux ajoutés par l'organisation.
  const mine = shown.filter((item) => item.open?.kind === 'custom' || item.ready)
  // Catalogue : tous les fournisseurs intégrés ; une pastille marque ceux déjà prêts.
  const catalog = shown.filter((item) => item.open?.kind === 'provider')

  const fail = (cause: unknown) => onError(cause instanceof Error ? cause.message : String(cause))
  // « ⋯ » d'un fournisseur : ouvrir ; un fournisseur ajouté (administrateur) : modifier (photo, nom) et retirer.
  const entryMenu = (item: Entry) => {
    const custom = item.open?.kind === 'custom' && isAdmin ? item.open.id : null
    return (
      <RowMenu
        label={t('menu.more', { name: item.name })}
        items={[
          { label: t('menu.open'), icon: <ArrowRight size={14} />, onSelect: () => setOpen(item.open) },
          custom !== null && { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => setOpen({ kind: 'edit', id: custom }) },
          custom !== null && { label: t('models.remove'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void api.removeModelProvider(custom).then(update).catch(fail) },
        ]}
      />
    )
  }

  const grid = (items: Entry[], label: string, size: number) => (
    <ListGrid label={label}>
      {items.map((item) => (
        <GridTile
          key={item.key}
          icon={<EntryLogo item={item} size={size} />}
          title={item.name}
          label={t('models.open', { name: item.name })}
          tooltip={item.chip.label}
          onClick={() => setOpen(item.open)}
          badge={
            item.ready ? (
              <span className="grid-tile-added" aria-label={t('models.chip.ready')} title={t('models.chip.ready')} />
            ) : item.open?.kind === 'custom' ? (
              <span className={`grid-tile-added ${item.chip.tone}`} role="img" aria-label={item.chip.label} title={item.chip.label} />
            ) : undefined
          }
          actions={entryMenu(item)}
        />
      ))}
    </ListGrid>
  )
  const rows = (items: Entry[]) => (
    <ListRows>
      {items.map((item) => (
        <ListRow
          key={item.key}
          icon={<EntryLogo item={item} size={20} />}
          title={item.name}
          subtitle={item.subtitle}
          label={t('models.open', { name: item.name })}
          onClick={() => setOpen(item.open)}
          trailing={<span className={`list-row-chip ${item.chip.tone}`}>{item.chip.label}</span>}
          actions={entryMenu(item)}
        />
      ))}
    </ListRows>
  )

  return (
    <div className="list-panel connectors-panel models-panel">
      {isAdmin && <PanelNew label={t('models.new')} onClick={() => setOpen({ kind: 'new' })} />}
      <PanelSearch value={query} onChange={setQuery} placeholder={t('models.search')} />
      {data === null ? (
        <ListEmpty>{t('common.loading')}</ListEmpty>
      ) : (
        <>
          {/* Comme les agents et les connecteurs : la photo et le nom en grand. */}
          <ListSection label={t('models.myProviders')} actions={mine.length > 0 && <ViewToggle view={mineView} onChange={setMineView} />}>
            {mine.length ? (mineView === 'grid' ? grid(mine, t('models.myProviders'), 34) : rows(mine)) : <ListEmpty>{needle ? t('models.noMatch') : t('models.mineEmpty')}</ListEmpty>}
          </ListSection>
          <ListSection label={t('models.catalog')} actions={<ViewToggle view={view} onChange={setView} />}>
            {catalog.length ? (view === 'grid' ? grid(catalog, t('models.catalog'), 28) : rows(catalog)) : <ListEmpty>{t('models.noMatch')}</ListEmpty>}
          </ListSection>
        </>
      )}
      <p className="settings-hint">{t('models.hint')}</p>
    </div>
  )
}

/** Nouveau fournisseur : un serveur compatible OpenAI, vérifié avant d'être ajouté. */
/** Serveurs locaux courants : adresse par défaut de chacun (compatible OpenAI). */
const localPresets = [
  { name: 'Ollama', baseUrl: 'http://localhost:11434/v1' },
  { name: 'LM Studio', baseUrl: 'http://localhost:1234/v1' },
  { name: 'vLLM', baseUrl: 'http://localhost:8000/v1' },
  { name: 'llama.cpp', baseUrl: 'http://localhost:8080/v1' },
  { name: 'LocalAI', baseUrl: 'http://localhost:8080/v1' },
  { name: 'Jan', baseUrl: 'http://localhost:1337/v1' },
]

function NewProvider({ onClose, onAdded }: { onClose: () => void; onAdded: (next: ModelKeysView, icon: string | null) => Promise<void> }) {
  const { t } = useI18n()
  const [form, setForm] = useState({ name: '', baseUrl: '', apiKey: '' })
  const [kind, setKind] = useState<'custom' | 'local'>('custom')
  const [icon, setIcon] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const apiKey = form.apiKey.trim()
      await onAdded(await api.addModelProvider({ name: form.name.trim(), kind, baseUrl: form.baseUrl.trim(), ...(apiKey ? { apiKey } : {}) }), icon)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  const preset = localPresets.find((item) => item.name === form.name && item.baseUrl === form.baseUrl)?.name ?? ''
  return (
    <CreationStudio title={t('models.new')} onClose={onClose} onSubmit={submit} submitLabel={t('models.custom.add')} disabled={!form.name.trim() || !form.baseUrl.trim()} busy={busy} error={error}>
      <StudioPhoto image={icon} fallback={<ProviderLogo provider={kind} size={52} />} onChange={setIcon} onError={setError} />
      <StudioName value={form.name} onChange={(name) => setForm({ ...form, name })} label={t('models.custom.name')} maxLength={60} />
      <Section label={t('models.custom.kind')} hint={t(kind === 'local' ? 'models.local.how' : 'models.custom.how')}>
        <div className="settings-segmented" role="radiogroup" aria-label={t('models.custom.kind')}>
          {(['custom', 'local'] as const).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setKind(value)}>
              {t(value === 'local' ? 'models.custom.local' : 'models.custom.online')}
            </button>
          ))}
        </div>
      </Section>
      {kind === 'local' && (
        <Section label={t('models.local.preset')}>
          <select
            className="creation-input"
            aria-label={t('models.local.preset')}
            value={preset}
            onChange={(event) => {
              const found = localPresets.find((item) => item.name === event.target.value)
              if (found) setForm({ ...form, name: found.name, baseUrl: found.baseUrl })
            }}
          >
            <option value="" disabled>
              {t('modal.choosePreset')}
            </option>
            {localPresets.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
        </Section>
      )}
      <Section label={t('models.custom.address')}>
        <input className="creation-input" required type="url" aria-label={t('models.custom.address')} value={form.baseUrl} maxLength={500} placeholder={t(kind === 'local' ? 'models.local.url' : 'models.custom.url')} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} />
      </Section>
      <Section label={t('models.custom.key')}>
        <input className="creation-input" type="password" autoComplete="off" spellCheck={false} aria-label={t('models.custom.key')} value={form.apiKey} maxLength={512} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} />
      </Section>
    </CreationStudio>
  )
}

/** Fiche d'un fournisseur personnalisé : l'état ; pour un administrateur, l'adresse et le retrait. */
function CustomDetail({ item, isAdmin, onBack, onRemoved, onEdit, onError }: { item: CustomProviderStatus; isAdmin: boolean; onBack: () => void; onRemoved: (next: ModelKeysView) => void; onChanged: (next: ModelKeysView) => void; onEdit: () => void; onError: (message: string) => void }) {
  const { t } = useI18n()

  async function act(action: () => Promise<void>) {
    onError('')
    try {
      await action()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return (
    <section className="connector-detail" aria-label={item.name}>
      <button type="button" className="connector-back" onClick={onBack}>
        <ArrowLeft size={14} />
        {t('models.back')}
      </button>

      <header className="connector-detail-head">
        <EntityIcon image={item.icon} size={44} fallback={<ProviderLogo provider={item.kind === 'local' ? 'local' : 'custom'} size={44} />} />
        <div>
          <h3>{item.name}</h3>
        </div>
        {isAdmin && (
          <RowMenu
            className="head-menu"
            label={t('menu.more', { name: item.name })}
            items={[{ label: t('common.edit'), icon: <Pencil size={14} />, onSelect: onEdit }, { label: t('models.remove'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void act(async () => onRemoved(await api.removeModelProvider(item.id))) }]}
          />
        )}
      </header>

      {!item.allowed ? (
        <p className="connector-state">{t('models.state.off')}</p>
      ) : item.models > 0 ? (
        <p className="connector-state connector-ready-line">
          <Check size={14} />
          {t('models.custom.ready', { count: item.models })}
        </p>
      ) : (
        <p className="connector-state">{t('models.custom.down')}</p>
      )}

      {isAdmin && (
        <div className="connector-admin" aria-label={t('models.admin.title')}>
          <div className="connector-action">
            <p>{t('models.custom.address')}</p>
            <p className="connector-ready-line">{item.baseUrl}</p>
            {item.hint && (
              <p className="connector-ready-line">
                <KeyRound size={14} />
                ••••{item.hint}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

/** Fiche d'un fournisseur : l'état, UNE action principale (ma clé), puis le bloc administrateur. */
function ProviderDetail({ item, isAdmin, onBack, onChanged, onError }: { item: ModelKeyStatus; isAdmin: boolean; onBack: () => void; onChanged: (next: ModelKeysView) => void; onError: (message: string) => void }) {
  const { t } = useI18n()
  const name = providerMeta[item.id].label
  const [busy, setBusy] = useState(false)
  const [settings, setSettings] = useState<OrganizationSettings | null>(null)

  // Réglages de l'organisation (politique des clés personnelles) : administrateur seulement.
  useEffect(() => {
    if (!isAdmin) return
    let cancelled = false
    api
      .getOrganization()
      .then((value) => !cancelled && setSettings(value.settings))
      .catch((cause: unknown) => !cancelled && onError(cause instanceof Error ? cause.message : String(cause)))
    return () => {
      cancelled = true
    }
  }, [isAdmin, onError])

  async function act(action: () => Promise<void>) {
    setBusy(true)
    onError('')
    try {
      await action()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const reload = async () => onChanged(await api.listModelKeys())
  const personalOn = settings?.personalKeyProviders?.includes(item.id) ?? item.personalAllowed

  return (
    <section className="connector-detail" aria-label={name}>
      <button type="button" className="connector-back" onClick={onBack}>
        <ArrowLeft size={14} />
        {t('models.back')}
      </button>

      <header className="connector-detail-head">
        <ProviderLogo provider={item.id} size={44} />
        <div>
          <h3>{name}</h3>
        </div>
      </header>

      {!item.allowed ? (
        <p className="connector-state">{t('models.state.off')}</p>
      ) : item.active ? (
        <p className="connector-state connector-ready-line">
          <Check size={14} />
          {t('models.state.ready', { name, source: t(`models.via.${item.active}`) })}
        </p>
      ) : !item.personalAllowed && !isAdmin ? (
        <p className="connector-state">{t('models.state.unavailable')}</p>
      ) : null}

      {/* Ma clé : à poser si l'organisation l'autorise ; toujours retirable. */}
      {((item.allowed && item.personalAllowed) || item.personal) && (
        <KeyBlock
          canSet={item.allowed && item.personalAllowed}
          title={t('models.mine')}
          hint={t('models.personalHint', { name })}
          provider={item.id}
          current={item.personal?.hint}
          busy={busy}
          onSave={(apiKey) => act(async () => onChanged(await api.setModelKey('personal', item.id, apiKey)))}
          onRemove={() => act(async () => onChanged(await api.removeModelKey('personal', item.id)))}
        />
      )}

      {isAdmin && item.allowed && (
        <div className="connector-admin" aria-label={t('models.admin.title')}>
          <KeyBlock
            canSet
            title={t('models.admin.key')}
            hint={t('models.admin.keyHint')}
            provider={item.id}
            current={item.organization ? (item.organization.hint ?? '') : undefined}
            busy={busy}
            onSave={(apiKey) => act(async () => onChanged(await api.setModelKey('organization', item.id, apiKey)))}
            onRemove={() => act(async () => onChanged(await api.removeModelKey('organization', item.id)))}
          />
          {settings && (
            <label className="settings-row settings-switch">
              <span>
                {t('models.admin.personal')}
                <small>{t('models.admin.personalHint')}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-label={`${t('models.admin.personal')} · ${name}`}
                checked={personalOn}
                disabled={busy}
                onChange={(event) => {
                  // Bascule aussitôt ; revient en arrière si l'enregistrement échoue.
                  const previous = settings
                  const others = (settings.personalKeyProviders ?? []).filter((id) => id !== item.id)
                  const next = { ...settings, personalKeyProviders: event.target.checked ? [...others, item.id] : others }
                  setSettings(next)
                  void act(async () => {
                    try {
                      setSettings(await api.saveOrganizationSettings(next))
                      await reload()
                    } catch (cause) {
                      setSettings(previous)
                      throw cause
                    }
                  })
                }}
              />
            </label>
          )}
        </div>
      )}
    </section>
  )
}

/** Une clé : posée (••••abcd, remplacer, retirer en deux clics) ou à saisir. */
function KeyBlock({ canSet, title, hint, provider, current, busy, onSave, onRemove }: { canSet: boolean; title: string; hint: string; provider: KeyProvider; current: string | undefined; busy: boolean; onSave: (apiKey: string) => Promise<void>; onRemove: () => Promise<void> }) {
  const { t } = useI18n()
  const [value, setValue] = useState('')
  const [editing, setEditing] = useState(false)
  const [armed, setArmed] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const apiKey = value.trim()
    if (!apiKey) return
    await onSave(apiKey)
    // La clé ne reste jamais dans la page.
    setValue('')
    setEditing(false)
  }

  return (
    <div className="connector-action">
      <p>{title}</p>
      {current !== undefined && !editing ? (
        <>
          <p className="connector-ready-line">
            <KeyRound size={14} />
            {current ? `••••${current}` : t('models.source.organization')}
          </p>
          <div className="connector-actions">
            {canSet && (
              <button type="button" className="settings-secondary" disabled={busy} onClick={() => setEditing(true)}>
                {t('models.replace')}
              </button>
            )}
            <button
              type="button"
              className={`settings-secondary connector-delete${armed ? ' armed' : ''}`}
              disabled={busy}
              onBlur={() => setArmed(false)}
              onClick={() => {
                if (!armed) return setArmed(true)
                setArmed(false)
                void onRemove()
              }}
            >
              <Trash2 size={13} />
              {armed ? t('models.confirmRemove') : t('models.remove')}
            </button>
          </div>
        </>
      ) : (
        <form className="connector-form" aria-label={title} onSubmit={(event) => void submit(event)}>
          <input
            required
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={`${title} · ${t('models.key')}`}
            placeholder={t('models.key')}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <div className="connector-actions">
            <button type="submit" className="settings-save connector-primary" disabled={busy || !value.trim()}>
              <KeyRound size={14} />
              {t('models.connect')}
            </button>
            {editing ? (
              <button type="button" className="settings-secondary" onClick={() => setEditing(false)}>
                {t('common.cancel')}
              </button>
            ) : (
              <a className="settings-secondary" href={keyPages[provider]} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={13} />
                {t('models.getKey')}
              </a>
            )}
          </div>
        </form>
      )}
      <p className="settings-hint">{hint}</p>
    </div>
  )
}
