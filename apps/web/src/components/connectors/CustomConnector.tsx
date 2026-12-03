import { useState } from 'react'
import { FileJson, Plug } from 'lucide-react'
import { api, type McpServer } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { CreationStudio, Section, StudioName, StudioPhoto } from '../ui/Studio'

type Kind = 'oauth' | 'token' | 'openapi'

/**
 * Nouveau connecteur (absent du catalogue) : un serveur MCP, ou une API décrite
 * par sa spécification OpenAPI. Photo, nom, adresse, puis la façon de s'y
 * connecter. Il suit ensuite le parcours d'un connecteur du catalogue
 * (connexion, choix des outils), dans la barre latérale.
 */
export default function CustomConnector({ onClose, onCreated }: { onClose: () => void; onCreated: (server: McpServer, problem?: string) => void }) {
  const { t } = useI18n()
  const [kind, setKind] = useState<Kind>('oauth')
  const [form, setForm] = useState({ name: '', url: '', token: '', clientId: '', clientSecret: '', scope: '' })
  const [icon, setIcon] = useState<string | null>(null)
  const [spec, setSpec] = useState<{ name: string; value: Record<string, unknown> } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch })

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const server = await api.createMcpServer({
        name: form.name.trim(),
        url: form.url.trim(),
        ...(kind === 'oauth'
          ? {
              // Vide : Snowfall s'enregistre chez l'éditeur s'il le permet (sinon l'API le dit).
              oauth: {
                ...(form.clientId.trim() ? { clientId: form.clientId.trim() } : {}),
                ...(form.clientSecret.trim() ? { clientSecret: form.clientSecret.trim() } : {}),
                ...(form.scope.trim() ? { scope: form.scope.trim() } : {}),
              },
            }
          : form.token.trim()
            ? { token: form.token.trim() }
            : {}),
        ...(kind === 'openapi' && spec ? { openapi: { spec: spec.value } } : {}),
      })
      // Créé : une photo refusée ne bloque plus la fenêtre (un nouvel essai ferait un doublon).
      if (!icon) return onCreated(server)
      try {
        onCreated(await api.setMcpServerIcon(server.id, icon))
      } catch (cause) {
        onCreated(server, cause instanceof Error ? cause.message : String(cause))
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  return (
    <CreationStudio
      title={t('connectors.new')}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={t('common.create')}
      disabled={!form.name.trim() || !form.url.trim() || (kind === 'openapi' && !spec)}
      busy={busy}
      error={error}
    >
      <StudioPhoto image={icon} fallback={<Plug size={46} strokeWidth={1.4} />} onChange={setIcon} onError={setError} />
      <StudioName value={form.name} onChange={(name) => set({ name })} label={t('mcp.name')} placeholder={t('modal.connectorNameExample')} maxLength={60} />
      <Section label={t('modal.connectorKind')} hint={t(`connectors.kind.${kind}Hint`)}>
        <div className="settings-segmented" role="radiogroup" aria-label={t('modal.connectorKind')}>
          {(['oauth', 'token', 'openapi'] as const).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setKind(value)}>
              {t(`modal.kind.${value}`)}
            </button>
          ))}
        </div>
      </Section>
      <Section label={kind === 'openapi' ? t('modal.apiUrl') : t('modal.connectorUrl')}>
        <input className="creation-input" required type="url" aria-label={kind === 'openapi' ? t('modal.apiUrl') : t('modal.connectorUrl')} value={form.url} maxLength={2000} placeholder="https://…" onChange={(event) => set({ url: event.target.value })} />
      </Section>
      {kind === 'openapi' && (
        <Section label={t('mcp.spec')}>
          <label className="creation-add">
            <FileJson size={13} />
            {spec ? spec.name : t('modal.chooseSpec')}
            <input
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                if (file.size > 1024 * 1024) return setError(t('mcp.specTooLarge'))
                void file
                  .text()
                  .then((text) => setSpec({ name: file.name, value: JSON.parse(text) as Record<string, unknown> }))
                  .catch(() => setError(t('mcp.specInvalid')))
              }}
            />
          </label>
        </Section>
      )}
      {kind === 'oauth' ? (
        <details className="connector-advanced">
          <summary>{t('connectors.oauthAdvanced')}</summary>
          <input aria-label={t('mcp.clientId')} placeholder={t('connectors.clientIdOptional')} value={form.clientId} maxLength={500} onChange={(event) => set({ clientId: event.target.value })} />
          <input type="password" autoComplete="off" aria-label={t('mcp.clientSecret')} placeholder={t('mcp.clientSecret')} value={form.clientSecret} maxLength={4000} onChange={(event) => set({ clientSecret: event.target.value })} />
          <input aria-label={t('mcp.scope')} placeholder={t('mcp.scope')} value={form.scope} maxLength={500} onChange={(event) => set({ scope: event.target.value })} />
        </details>
      ) : (
        <Section label={t('mcp.token')}>
          <input className="creation-input" type="password" autoComplete="off" aria-label={t('mcp.token')} value={form.token} maxLength={4000} onChange={(event) => set({ token: event.target.value })} />
        </Section>
      )}
    </CreationStudio>
  )
}
