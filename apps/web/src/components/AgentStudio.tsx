import { useEffect, useRef, useState } from 'react'
import { Camera, Check, ChevronLeft, MessageSquareText, Sparkles, Trash2 } from 'lucide-react'
import {
  api,
  toolIds,
  type ToolId,
  type Agent,
  type AgentAvatarData,
  type AgentParameters,
  type Skill,
  type CatalogConnector,
  type McpServer,
  type AlienAvatar,
  type ProviderCatalog,
  type ProviderId,
} from '../lib/api'
import { defaultAlien } from '../lib/alien'
import { toAvatarDataUrl } from '../lib/image'
import { providerMeta } from '../lib/providers'
import { useI18n } from '../lib/i18n'
import { AgentAvatar, ProviderLogo } from './AgentAvatar'
import AlienEditor from './AlienEditor'
import ModelSelect from './ModelSelect'
import SharePanel from './SharePanel'
import BasePicker from './knowledge/BasePicker'
import AgentQuality from './AgentQuality'
import AgentCapabilities, { AgentConnectors, AgentSkills, AgentTeam } from './agent/AgentCapabilities'
import { RowMenu } from './ui/List'

type Props = {
  agent: Agent | null
  /** Agents de l'organisation : spécialistes que celui-ci pourra consulter. */
  agents?: Agent[]
  /** Message à afficher à l'ouverture (documents refusés juste après la création). */
  notice?: string
  onClose: () => void
  /** notice : l'agent est créé mais des documents ont échoué ; le studio reste ouvert. */
  /** test : ouvrir aussitôt une conversation avec l'agent enregistré. */
  onSaved: (agent: Agent, notice?: string, test?: boolean) => void
  onDeleted: (id: string) => void
  /** Ouvre une base dans la bibliothèque (Connaissances). */
  onOpenBase?: (baseId: string) => void
}

export default function AgentStudio({ agent, agents = [], notice, onClose, onSaved, onDeleted, onOpenBase }: Props) {
  const { t } = useI18n()
  const [catalog, setCatalog] = useState<ProviderCatalog[] | null>(null)
  const [name, setName] = useState(agent?.name ?? '')
  const [instructions, setInstructions] = useState(agent?.instructions ?? '')
  // Instructions enregistrées côté serveur (une amélioration appliquée les change).
  const [savedInstructions, setSavedInstructions] = useState(agent?.instructions ?? '')
  const [avatar, setAvatar] = useState<AgentAvatarData>(agent?.avatar ?? defaultAlien)
  // Dernier alien composé, conservé si on passe par une photo puis revient.
  const [alien, setAlien] = useState<AlienAvatar>(
    agent?.avatar.kind === 'alien' ? agent.avatar : defaultAlien,
  )
  const [provider, setProvider] = useState<ProviderId | null>(agent?.provider ?? null)
  const [model, setModel] = useState(agent?.model ?? '')
  const [tools, setTools] = useState<ToolId[]>(agent?.tools ?? ['search_knowledge'])
  // Outils activés par l'organisation : l'auteur choisit parmi eux. Inconnus
  // (null) tant que le serveur n'a pas répondu : on n'affiche pas une section
  // que l'organisation interdit, même un instant.
  const [organizationTools, setOrganizationTools] = useState<readonly ToolId[] | null>(null)
  const allowedTools = organizationTools ?? toolIds
  // Connecteurs prêts (approuvés par l'admin), leurs logos, et ceux confiés à l'agent.
  const [mcpServers, setMcpServers] = useState<McpServer[]>([])
  const [connectorCatalog, setConnectorCatalog] = useState<CatalogConnector[]>([])
  const [agentMcp, setAgentMcp] = useState<string[]>(agent?.mcpServers ?? [])
  const [agentDelegates, setAgentDelegates] = useState<string[]>(agent?.delegates ?? [])
  // Compétences : celles que je vois (bibliothèque), et celles déjà confiées.
  const [agentSkills, setAgentSkills] = useState<string[]>(agent?.skills ?? [])
  const [skillLibrary, setSkillLibrary] = useState<Skill[]>([])
  const specialists = agents.filter((item) => item.id !== agent?.id)
  // Réglages des réponses (créativité, longueur) ; non réglés : ceux du fournisseur.
  const [parameters, setParameters] = useState<AgentParameters>(agent?.parameters ?? {})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(notice ?? '')
  // Nouvel agent : bases choisies, rattachées juste après la création.
  const [draftBases, setDraftBases] = useState<string[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    api
      .listSkills()
      .then((items) => !cancelled && setSkillLibrary(items))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    api
      .listModels()
      .then((providers) => {
        if (cancelled) return
        setCatalog(providers)
        // Nouvel agent : premier fournisseur disponible présélectionné.
        if (!agent) {
          const first = providers.find((item) => item.available && item.allowed !== false)
          if (first) {
            setProvider(first.id)
            setModel(first.models[0]?.id ?? '')
          }
        }
      })
      .catch(() => !cancelled && setError(t('studio.modelsUnavailable')))
    return () => {
      cancelled = true
    }
  }, [agent, t])

  useEffect(() => {
    let cancelled = false
    api
      .getOrganization()
      // Outils activés par l'organisation ET fournis par la plateforme.
      .then((organization) => {
        if (cancelled) return
        const available = organization.settings.tools.filter((id) => (organization.platformTools ?? toolIds).includes(id))
        setOrganizationTools(available)
        if (available.includes('mcp')) {
          api
            .listMcpServers()
            .then((servers) => !cancelled && setMcpServers(servers.filter((server) => server.status === 'approved')))
            .catch(() => undefined)
          api
            .mcpCatalog()
            .then((items) => !cancelled && setConnectorCatalog(items))
            .catch(() => undefined)
        }
      })
      // Réglages illisibles : on montre tout, le serveur filtre à l'enregistrement.
      .catch(() => !cancelled && setOrganizationTools(toolIds))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const providerModels = catalog?.find((item) => item.id === provider)?.models ?? []

  function updateAlien(patch: Partial<AlienAvatar>) {
    const next = { ...alien, ...patch }
    setAlien(next)
    setAvatar(next)
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return
    try {
      setAvatar({ kind: 'image', data: await toAvatarDataUrl(file) })
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('studio.invalidImage'))
    }
  }

  async function save(test = false) {
    if (!provider || !model || !name.trim()) return
    setSaving(true)
    setError('')
    // Connecteurs et équipe : l'outil suit les choix (au moins un connecteur, au moins un spécialiste).
    const delegates = allowedTools.includes('delegate') && specialists.length > 0 ? agentDelegates : []
    const chosen = [
      ...tools.filter((id) => id !== 'mcp' && id !== 'delegate'),
      ...(agentMcp.length ? (['mcp'] as const) : []),
      ...(delegates.length ? (['delegate'] as const) : []),
    ].filter((id) => allowedTools.includes(id))
    try {
      const saved = await api.saveAgent(
        { name: name.trim(), avatar, instructions: instructions.trim(), provider, model, tools: chosen, mcpServers: chosen.includes('mcp') ? agentMcp : [], delegates: chosen.includes('delegate') ? delegates : [], parameters, skills: agentSkills },
        agent?.id,
      )
      setSavedInstructions(saved.instructions)
      if (agent || draftBases.length === 0) {
        onSaved(saved, undefined, test)
        return
      }
      // L'agent est créé même si un rattachement est refusé (base confidentielle, droit manquant).
      const failure = await api.setAttachedBases('agents', saved.id, draftBases).then(
        () => undefined,
        (cause: unknown) => (cause instanceof Error ? cause.message : t('knowledge.failed.generic')),
      )
      onSaved(saved, failure ? `${t('knowledge.draftFailed')} ${failure}` : undefined, test)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('studio.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!agent) return
    try {
      await api.deleteAgent(agent.id)
      onDeleted(agent.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('studio.deleteFailed'))
    }
  }

  const isAlien = avatar.kind === 'alien'
  const providers =
    catalog ??
    (['mistral', 'openai', 'anthropic', 'google', 'local'] as const).map((id) => ({
      id,
      available: false,
      models: [],
    }))

  return (
    <form
      className="agent-studio"
      aria-label={agent ? t('studio.edit') : t('studio.create')}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <header className="studio-header">
        <button type="button" className="studio-icon" aria-label={t('common.back')} title={t('common.back')} onClick={onClose}>
          <ChevronLeft size={17} />
        </button>
        {/* Actions de l'agent dans « ⋯ », en haut à droite (comme une conversation). */}
        {agent?.canShare && <RowMenu className="head-menu" label={t('menu.more', { name: agent.name })} items={[{ label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void remove() }]} />}
      </header>

      <div className="studio-stage">
        <div className="studio-halo" />
        <AgentAvatar avatar={avatar} size={92} />
      </div>

      <div className="studio-mode" role="tablist">
        <button type="button" role="tab" aria-selected={isAlien} title="Alien" onClick={() => setAvatar(alien)}>
          <Sparkles size={14} />
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={avatar.kind === 'image'}
          title={t('studio.photo')}
          onClick={() => fileRef.current?.click()}
        >
          <Camera size={14} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(event) => {
            void onPhoto(event.target.files?.[0])
            event.target.value = ''
          }}
        />
      </div>

      {isAlien && <AlienEditor value={alien} onChange={updateAlien} />}

      <input
        className="studio-name"
        aria-label={t('studio.name')}
        placeholder={t('studio.name')}
        value={name}
        maxLength={40}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />

      <div className="provider-grid" role="radiogroup" aria-label={t('studio.provider')}>
        {providers.map((item) => (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={provider === item.id}
            aria-label={providerMeta[item.id].label}
            disabled={!item.available || item.allowed === false}
            className="provider-tile"
            title={
              !item.available
                ? t('studio.notConfigured', { provider: providerMeta[item.id].label })
                : item.allowed === false
                  ? t('studio.notAllowed', { provider: providerMeta[item.id].label })
                  : providerMeta[item.id].label
            }
            onClick={() => {
              setProvider(item.id)
              setModel(item.models[0]?.id ?? '')
            }}
          >
            <ProviderLogo provider={item.id} size={20} />
          </button>
        ))}
      </div>

      {provider && providerModels.length > 0 && (
        <ModelSelect provider={provider} models={providerModels} value={model} onChange={setModel} />
      )}

      <textarea
        className="studio-instructions"
        aria-label={t('studio.instructionsLabel')}
        placeholder={t('studio.instructions')}
        value={instructions}
        maxLength={4000}
        rows={5}
        onChange={(event) => setInstructions(event.target.value)}
      />

      {/* Dans l'ordre : ses connecteurs, son équipe, ses compétences, ses
          connaissances, puis ce qu'il sait faire de lui-même. */}
      {organizationTools?.includes('mcp') && <AgentConnectors servers={mcpServers} catalog={connectorCatalog} value={agentMcp} onChange={setAgentMcp} />}

      {organizationTools?.includes('delegate') && specialists.length > 0 && <AgentTeam specialists={specialists} value={agentDelegates} onChange={setAgentDelegates} />}

      <AgentSkills skills={skillLibrary} value={agentSkills} onChange={setAgentSkills} canRunCode={allowedTools.includes('code_interpreter') && tools.includes('code_interpreter')} />

      <BasePicker kind="agents" ownerId={agent?.id} draft={draftBases} onDraftChange={setDraftBases} agents={agents} projects={[]} onOpenBase={onOpenBase} />

      {organizationTools && <AgentCapabilities organizationTools={organizationTools} tools={tools} onToolsChange={setTools} />}

      <div className="studio-parameters" role="group" aria-label={t('studio.answers')}>
        <div className="studio-section-head">
          <span>{t('studio.answers')}</span>
        </div>
        <span className="studio-parameters-label">{t('studio.creativity')}</span>
        <div className="settings-segmented" role="radiogroup" aria-label={t('studio.creativity')}>
          {([undefined, 'precise', 'balanced', 'creative'] as const).map((value) => (
            <button
              key={value ?? 'auto'}
              type="button"
              role="radio"
              aria-checked={parameters.creativity === value}
              onClick={() =>
                setParameters((current) => {
                  const next = { ...current }
                  if (value) next.creativity = value
                  else delete next.creativity
                  return next
                })
              }
            >
              {t(`studio.creativity.${value ?? 'auto'}`)}
            </button>
          ))}
        </div>
        <span className="studio-parameters-label">{t('studio.length')}</span>
        <div className="settings-segmented" role="radiogroup" aria-label={t('studio.length')}>
          {(['complete', 'concise'] as const).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={(parameters.length ?? 'complete') === value} onClick={() => setParameters({ ...parameters, length: value })}>
              {t(`studio.length.${value}`)}
            </button>
          ))}
        </div>
      </div>


      {/* Qualité : auteur ou administrateur d'un agent déjà créé. */}
      {agent?.canEdit && (
        <AgentQuality
          agentId={agent.id}
          instructions={savedInstructions}
          dirty={instructions.trim() !== savedInstructions.trim()}
          onApplied={(next) => {
            setSavedInstructions(next)
            setInstructions(next)
          }}
        />
      )}

      {error && <p className="studio-error" role="alert">{error}</p>}

      <div className="studio-actions">
        <button type="submit" className="studio-save" disabled={saving || !name.trim() || !provider || !model}>
          <Check size={16} />
          {agent ? t('common.save') : t('common.create')}
        </button>
        {/* Essayer tout de suite : enregistre, puis ouvre une conversation avec l'agent. */}
        <button type="button" className="studio-test" disabled={saving || !name.trim() || !provider || !model} onClick={() => void save(true)}>
          <MessageSquareText size={15} />
          {t('studio.test')}
        </button>
      </div>

      {/* Partage : avec qui, pour lire ou modifier (auteur ou administrateur). Enregistré à part. */}
      {agent?.canShare && <SharePanel resource={{ type: 'agent', id: agent.id, name: agent.name }} onError={setError} />}
    </form>
  )
}
