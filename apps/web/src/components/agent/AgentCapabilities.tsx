import { useState, type ReactNode } from 'react'
import { Globe, GraduationCap, ImagePlus, Lock, PenLine, Plus, Search, ShieldCheck, SquareTerminal, Workflow, X } from 'lucide-react'
import { toolAccess, type Agent, type CatalogConnector, type McpServer, type Skill, type ToolId } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { AgentAvatar } from '../AgentAvatar'
import ConnectorLogo from '../ConnectorLogo'
import { ListEmpty, ListRow, ListRows, ListSection, RowMenu, SectionAction } from '../ui/List'

// Le studio d'agent, section par section : ses connecteurs (des logos qu'on
// allume), son équipe (des agents qu'on ajoute avec « + »), ses compétences,
// puis ce qu'il sait faire de lui-même (une ligne et un interrupteur par capacité).

/** Capacités intégrées ; connecteurs et équipe se choisissent dans leurs sections. */
const builtIn = ['search_knowledge', 'save_to_knowledge', 'web_search', 'code_interpreter', 'code_mode', 'image_generation'] as const
const icons = { search_knowledge: Search, save_to_knowledge: PenLine, web_search: Globe, code_interpreter: SquareTerminal, code_mode: Workflow, image_generation: ImagePlus }

export const MAX_DELEGATES = 5
export const MAX_SKILLS = 10

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id])

/** Connecteurs : comme le choix du fournisseur, on voit les logos et un clic allume ou éteint. */
export function AgentConnectors({ servers, catalog, value, onChange }: { servers: McpServer[]; catalog: CatalogConnector[]; value: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useI18n()
  const logos = new Map(catalog.map((entry) => [entry.id, entry]))
  const chosen = servers.filter((server) => value.includes(server.id))
  const writes = chosen.some((server) => server.tools.some((tool) => tool.access === 'write'))
  return (
    <section className="studio-capabilities" aria-label={t('studio.group.connectors')}>
      <div className="studio-section-head">
        <span>{t('studio.group.connectors')}</span>
        {servers.length > 0 && <small>{t('studio.canCount', { count: chosen.length })}</small>}
      </div>
      {servers.length === 0 ? (
        <p className="settings-hint">{t('studio.noConnectors')}</p>
      ) : (
        <div className="provider-grid connector-picks" role="group" aria-label={t('studio.group.connectors')}>
          {servers.map((server) => {
            const entry = server.catalogId ? logos.get(server.catalogId) : undefined
            const on = value.includes(server.id)
            const write = server.tools.some((tool) => tool.access === 'write')
            const hint = write ? t('studio.connectorToolsWrite', { count: server.tools.length }) : t('studio.connectorTools', { count: server.tools.length })
            return (
              <button key={server.id} type="button" className="provider-tile connector-pick" aria-pressed={on} aria-label={server.name} title={`${server.name} · ${hint}`} onClick={() => onChange(toggle(value, server.id))}>
                <ConnectorLogo icon={entry?.icon ?? null} color={entry?.color ?? '#475569'} name={server.name} size={22} image={server.icon} />
              </button>
            )
          })}
        </div>
      )}
      {/* Un connecteur choisi peut écrire : l'agent demande avant (dit une fois, sous la grille). */}
      {writes && (
        <small className="studio-capability-guard">
          <ShieldCheck size={11} />
          {t('studio.askFirst')}
        </small>
      )}
    </section>
  )
}

/** Son équipe : comme les bases de connaissances, « + » ajoute un agent de la liste. */
export function AgentTeam({ specialists, value, onChange }: { specialists: Agent[]; value: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useI18n()
  const [adding, setAdding] = useState(false)
  const members = value.map((id) => specialists.find((agent) => agent.id === id)).filter((agent): agent is Agent => Boolean(agent))
  const choices = specialists.filter((agent) => !value.includes(agent.id))
  const full = value.length >= MAX_DELEGATES
  return (
    <ListSection
      label={t('studio.group.team')}
      actions={
        choices.length > 0 &&
        !full && (
          <SectionAction label={t('studio.teamAdd')} pressed={adding} onClick={() => setAdding(!adding)}>
            <Plus size={13} />
          </SectionAction>
        )
      }
    >
      {adding && (
        <div className="library-attach">
          <select
            autoFocus
            aria-label={t('studio.teamAdd')}
            value=""
            onChange={(event) => {
              setAdding(false)
              if (event.target.value) onChange([...value, event.target.value])
            }}
          >
            <option value="">{t('studio.teamChoose')}</option>
            {choices.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {members.length ? (
        <ListRows label={t('studio.group.team')}>
          {members.map((agent) => (
            <ListRow
              key={agent.id}
              icon={<AgentAvatar avatar={agent.avatar} size={22} />}
              title={agent.name}
              actions={<RowMenu label={t('menu.more', { name: agent.name })} items={[{ label: t('studio.teamRemove'), icon: <X size={14} />, onSelect: () => onChange(value.filter((id) => id !== agent.id)) }]} />}
            />
          ))}
        </ListRows>
      ) : (
        <ListEmpty>{t('studio.teamHint', { max: MAX_DELEGATES })}</ListEmpty>
      )}
    </ListSection>
  )
}

/** Compétences : une ligne et un interrupteur par compétence de ma bibliothèque. */
export function AgentSkills({ skills, value, onChange, canRunCode }: { skills: Skill[]; value: string[]; onChange: (ids: string[]) => void; canRunCode: boolean }) {
  const { t } = useI18n()
  const hidden = value.filter((id) => !skills.some((skill) => skill.id === id))
  // Scripts d'une compétence : ils ne tournent que si l'agent peut exécuter du code.
  const hasScripts = (skill: Skill) => skill.files.some((file) => file.mediaType === 'text/x-python')
  return (
    <section className="studio-capabilities" aria-label={t('studio.group.skills')}>
      <div className="studio-section-head">
        <span>{t('studio.group.skills')}</span>
        {skills.length > 0 && <small>{t('studio.canCount', { count: value.length })}</small>}
      </div>
      <div className="studio-capability-list" role="group" aria-label={t('studio.group.skills')}>
        {skills.length === 0 && hidden.length === 0 ? <p className="settings-hint">{t('studio.noSkills')}</p> : <p className="settings-hint">{t('studio.skillsHint')}</p>}
        {skills.map((skill) => (
          <Capability
            key={skill.id}
            icon={skill.confidential ? <Lock size={15} /> : <GraduationCap size={15} />}
            title={skill.name}
            hint={skill.description}
            note={hasScripts(skill) && !canRunCode && value.includes(skill.id) ? t('studio.skillScriptsOff') : undefined}
            checked={value.includes(skill.id)}
            disabled={!value.includes(skill.id) && value.length >= MAX_SKILLS}
            onChange={() => onChange(toggle(value, skill.id))}
          />
        ))}
        {/* Confiée par quelqu'un d'autre et non partagée avec moi : je peux seulement la retirer. */}
        {hidden.map((id) => (
          <Capability key={id} icon={<GraduationCap size={15} />} title={t('studio.skillHidden')} checked onChange={() => onChange(value.filter((item) => item !== id))} />
        ))}
      </div>
    </section>
  )
}

/**
 * « Ce que l'agent peut faire » : une ligne par capacité intégrée, ce qu'elle fait
 * en une phrase, un interrupteur. Les écritures sont signalées (l'agent demande avant).
 */
export default function AgentCapabilities({ organizationTools, tools, onToolsChange }: { organizationTools: readonly ToolId[]; tools: ToolId[]; onToolsChange: (tools: ToolId[]) => void }) {
  const { t } = useI18n()
  const available = builtIn.filter((id) => organizationTools.includes(id))
  if (available.length === 0) return null
  return (
    <section className="studio-capabilities" aria-label={t('studio.can')}>
      <div className="studio-section-head">
        <span>{t('studio.can')}</span>
        <small>{t('studio.canCount', { count: available.filter((id) => tools.includes(id)).length })}</small>
      </div>
      <div className="studio-capability-list" role="group" aria-label={t('studio.group.builtIn')}>
        {available.map((id) => {
          const Icon = icons[id]
          // Mode code : passe par l'interpréteur de code ; sans lui, grisé (et retiré avec lui).
          const needsCode = id === 'code_mode' && !tools.includes('code_interpreter')
          return (
            <Capability
              key={id}
              icon={<Icon size={15} />}
              title={t(`studio.cap.${id}`)}
              hint={t(`studio.cap.${id}Hint`)}
              note={needsCode ? t('studio.cap.code_modeNeedsCode') : undefined}
              write={toolAccess[id] === 'write'}
              checked={tools.includes(id) && !needsCode}
              disabled={needsCode}
              onChange={() => {
                if (needsCode) return
                const next = tools.includes(id) ? tools.filter((tool) => tool !== id) : [...tools, id]
                onToolsChange(id === 'code_interpreter' && !next.includes('code_interpreter') ? next.filter((tool) => tool !== 'code_mode') : next)
              }}
            />
          )
        })}
      </div>
    </section>
  )
}

function Capability({ icon, title, hint, note, write, checked, disabled, onChange }: { icon: ReactNode; title: string; hint?: string; note?: string | undefined; write?: boolean; checked: boolean; disabled?: boolean; onChange: () => void }) {
  const { t } = useI18n()
  return (
    <label className={`studio-capability${checked ? ' on' : ''}${disabled ? ' disabled' : ''}`}>
      <span className="studio-capability-icon">{icon}</span>
      <span className="studio-capability-text">
        <strong>{title}</strong>
        {hint && <small>{hint}</small>}
        {note && <small className="studio-capability-guard">{note}</small>}
        {write && (
          <small className="studio-capability-guard">
            <ShieldCheck size={11} />
            {t('studio.askFirst')}
          </small>
        )}
      </span>
      <input type="checkbox" role="switch" aria-label={title} checked={checked} disabled={disabled} onChange={onChange} />
    </label>
  )
}
