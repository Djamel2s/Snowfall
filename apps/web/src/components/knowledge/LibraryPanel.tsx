import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Pencil, Trash2 } from 'lucide-react'
import { api, type Agent, type LibraryBase, type LibraryBaseSummary, type Project } from '../../lib/api'
import { libraryLabel } from '../../lib/library'
import { useI18n } from '../../lib/i18n'
import { AgentAvatar } from '../AgentAvatar'
import BaseBook from './BaseBook'
import { GridTile, ListEmpty, ListGrid, ListRow, ListRows, ListSection, PanelNew, PanelSearch, RowMenu, ViewToggle } from '../ui/List'
import { useCatalogView } from '../../lib/catalog-view'
import BaseView from './BaseView'
import NewBaseModal from '../modals/NewBaseModal'

type Props = {
  agents: Agent[]
  projects: Project[]
  canWrite: boolean
  /** Base à ouvrir (depuis un agent ou un projet). */
  openBaseId: string | null
  onOpenBase: (baseId: string | null) => void
}

/**
 * Bibliothèque de connaissances : les bases de l'utilisateur et celles
 * partagées avec lui. Une base se rattache ensuite à des agents et des projets.
 */
export default function LibraryPanel({ agents, projects, canWrite, openBaseId, onOpenBase }: Props) {
  const { t } = useI18n()
  const [bases, setBases] = useState<LibraryBaseSummary[] | null>(null)
  const [query, setQuery] = useState('')
  const [view, setView] = useCatalogView('knowledge-bases')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  // « ⋯ » → Modifier : le formulaire de création, pré-rempli.
  const [editing, setEditing] = useState<LibraryBase | null>(null)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((current) => current + 1), [])

  useEffect(() => {
    let cancelled = false
    api
      .listLibrary()
      .then((next) => !cancelled && setBases(next))
      .catch((cause: unknown) => !cancelled && setError(cause instanceof Error ? cause.message : String(cause)))
    return () => {
      cancelled = true
    }
  }, [version])

  const label = (base: LibraryBaseSummary) => libraryLabel(base, agents, projects, t)

  if (editing) {
    const known = bases?.find((base) => base.id === editing.id)
    return (
      <NewBaseModal
        key={editing.id}
        base={editing}
        displayName={known ? label(known) : undefined}
        onClose={() => setEditing(null)}
        onCreated={(_id, problems) => {
          setEditing(null)
          setError(problems.length ? t('modal.notAll', { list: problems.join(', ') }) : '')
          reload()
        }}
      />
    )
  }

  if (openBaseId) {
    const known = bases?.find((base) => base.id === openBaseId)
    return (
      <>
        {error && (
          <p className="knowledge-error" role="alert">
            {error}
          </p>
        )}
        <BaseView
        key={openBaseId}
        baseId={openBaseId}
        fallbackName={known ? label(known) : t('library.untitled')}
        canWrite={canWrite}
        onBack={() => {
          onOpenBase(null)
          reload()
        }}
        onDeleted={() => {
          onOpenBase(null)
          reload()
        }}
        onChanged={reload}
        onEdit={setEditing}
      />
      </>
    )
  }

  const needle = query.trim().toLocaleLowerCase()
  const shown = (bases ?? []).filter((base) => !needle || label(base).toLocaleLowerCase().includes(needle))
  const mine = shown.filter((base) => base.mine)
  const shared = shown.filter((base) => !base.mine)

  // Comme les agents et les projets : grille (photo ou livre, nom ; le détail au survol) ou liste détaillée.
  const details = (base: LibraryBaseSummary) => {
    const users = base.usedBy.map((item) => (item.kind === 'agent' ? agents.find((agent) => agent.id === item.id)?.name : projects.find((project) => project.id === item.id)?.name)).filter(Boolean)
    const count = t(base.sourceCount === 1 ? 'library.documents.one' : 'library.documents.many', { count: base.sourceCount })
    return users.length ? `${count} · ${t('library.usedBy', { names: users.join(', ') })}` : count
  }
  const fail = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))
  // « ⋯ » d'une base : ouvrir, modifier (photo, nom, fichiers, confidentialité, partage), supprimer — selon les droits.
  const photo = (base: LibraryBaseSummary) => (
    <RowMenu
      label={t('menu.more', { name: label(base) })}
      items={[
        { label: t('menu.open'), icon: <ArrowRight size={14} />, onSelect: () => onOpenBase(base.id) },
        canWrite && base.access !== 'view' && { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => setEditing(base) },
        base.access === 'owner' && { label: t('library.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void api.deleteLibraryBase(base.id).then(reload).catch(fail) },
      ]}
    />
  )

  // Les agents qui s'en servent : leurs visages au pied du livre (deux au plus, puis « +N »).
  const faces = (base: LibraryBaseSummary) => {
    const users = base.usedBy.flatMap((item) => (item.kind === 'agent' ? agents.filter((agent) => agent.id === item.id) : []))
    if (!users.length) return undefined
    return (
      <>
        {users.slice(0, 2).map((agent) => (
          <AgentAvatar key={agent.id} avatar={agent.avatar} size={15} />
        ))}
        {users.length > 2 && <span className="base-book-more">+{users.length - 2}</span>}
      </>
    )
  }

  const tile = (base: LibraryBaseSummary) => (
    <GridTile
      key={base.id}
      icon={<BaseBook image={base.icon} confidential={base.confidential} faces={faces(base)} />}
      title={label(base)}
      tooltip={[label(base), details(base), base.access === 'view' ? t('library.readOnlyChip') : ''].filter(Boolean).join(' · ')}
      onClick={() => onOpenBase(base.id)}
      actions={photo(base)}
    />
  )

  const row = (base: LibraryBaseSummary) => (
    <ListRow
      key={base.id}
      icon={<BaseBook image={base.icon} confidential={base.confidential} size={22} />}
      title={label(base)}
      subtitle={details(base)}
      tooltip={label(base)}
      onClick={() => onOpenBase(base.id)}
      trailing={base.shared ? <span className="list-row-chip muted">{t('library.shared')}</span> : base.access === 'view' ? <span className="list-row-chip muted">{t('library.readOnlyChip')}</span> : undefined}
      actions={photo(base)}
    />
  )

  const list = (items: LibraryBaseSummary[], name: string) =>
    view === 'grid' ? <ListGrid label={name}>{items.map(tile)}</ListGrid> : <ListRows label={name}>{items.map(row)}</ListRows>

  if (creating) {
    return (
      <NewBaseModal
        onClose={() => setCreating(false)}
        onCreated={(baseId, problems) => {
          setCreating(false)
          setError(problems.length ? t('modal.notAll', { list: problems.join(', ') }) : '')
          reload()
          onOpenBase(baseId)
        }}
      />
    )
  }

  return (
    <div className="list-panel">
      {canWrite && <PanelNew label={t('library.new')} onClick={() => setCreating(true)} disabled={creating} />}
      <PanelSearch value={query} onChange={setQuery} placeholder={t('library.search')} />
      {error && (
        <p className="knowledge-error" role="alert">
          {error}
        </p>
      )}
      <ListSection label={t('library.mine')} actions={<ViewToggle view={view} onChange={setView} />}>{mine.length ? list(mine, t('library.mine')) : bases && <ListEmpty>{needle ? t('library.noMatch') : t('library.firstBase')}</ListEmpty>}</ListSection>
      {shared.length > 0 && (
        <ListSection label={t('library.sharedWithMe')}>
          {list(shared, t('library.sharedWithMe'))}
        </ListSection>
      )}
      <p className="settings-hint">{t('library.hint')}</p>
    </div>
  )
}
