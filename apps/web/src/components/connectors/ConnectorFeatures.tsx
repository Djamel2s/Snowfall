import { useState } from 'react'
import { Eye, PenLine, Search } from 'lucide-react'
import type { McpServer } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { featureName } from '../../lib/workflow-names'

/**
 * Ce que permet un connecteur, une fois prêt : chaque fonctionnalité approuvée par
 * l'administrateur, son nom, sa description, et si elle lit ou écrit (une écriture
 * demande l'accord de la personne, à chaque fois). Une recherche au-delà de 6.
 */
export default function ConnectorFeatures({ tools }: { tools: McpServer['tools'] }) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const shown = tools.filter((tool) => !needle || `${tool.title ?? ''} ${tool.name} ${tool.description ?? ''}`.toLocaleLowerCase().includes(needle))
  const writes = tools.filter((tool) => tool.access === 'write').length
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (name: string) =>
    setOpened((current) => {
      const next = new Set(current)
      if (!next.delete(name)) next.add(name)
      return next
    })

  return (
    <section className="connector-features" aria-label={t('connectors.features', { count: tools.length })}>
      <div className="connector-features-head">
        <strong>{t('connectors.features', { count: tools.length })}</strong>
        <small>{t('connectors.featuresSummary', { read: tools.length - writes, write: writes })}</small>
      </div>
      {tools.length > 6 && (
        <label className="connector-features-search">
          <Search size={13} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('connectors.featureSearch')} aria-label={t('connectors.featureSearch')} />
        </label>
      )}
      {shown.length ? (
        <ul>
          {shown.map((tool) => {
            const write = tool.access === 'write'
            const open = opened.has(tool.name)
            const body = (
              <>
                <span className={`connector-feature-icon ${write ? 'write' : ''}`}>{write ? <PenLine size={13} /> : <Eye size={13} />}</span>
                <span className="connector-feature-text">
                  <strong>{featureName(tool)}</strong>
                  <span className={`list-row-chip ${write ? 'warn' : ''}`} title={write ? t('connectors.featureWriteHint') : undefined}>
                    {write ? t('connectors.featureWrite') : t('connectors.featureRead')}
                  </span>
                  {tool.description && <small className={open ? 'open' : ''}>{tool.description}</small>}
                </span>
              </>
            )
            return (
              <li key={tool.name}>
                {/* Une description longue se déplie d'un clic (3 lignes sinon). */}
                {tool.description && tool.description.length > 90 ? (
                  <button type="button" className="connector-feature-row" aria-expanded={open} onClick={() => toggle(tool.name)}>
                    {body}
                  </button>
                ) : (
                  <div className="connector-feature-row">{body}</div>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="settings-hint">{t('connectors.featureNone')}</p>
      )}
    </section>
  )
}
