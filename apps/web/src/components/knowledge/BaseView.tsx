import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { ArrowRight, ChevronRight, FileText, Folder, FolderInput, FolderPlus, Link2, LoaderCircle, Lock, Pencil, RefreshCw, Search, Sparkles, Trash2, TriangleAlert, Upload } from 'lucide-react'
import { api, type KnowledgeFolder, type KnowledgeSource, type LibraryBase, type LibraryBaseDetail } from '../../lib/api'
import { useDocumentViewer } from '../../lib/document-view'
import { formatNumber, useI18n } from '../../lib/i18n'
import { failureKey } from '../../lib/knowledge-status'
import { safeHref } from '../../lib/markdown'
import { BaseIcon } from '../ui/EntityIcon'
import { InlineEdit, ListEmpty, ListRow, ListRows, ListSection, PanelBack, PanelNew, PanelSearch, RowMenu, SectionAction } from '../ui/List'

const MAX_FILE_BYTES = 25 * 1024 * 1024
const POLL_MS = 1_500

/** Chemin lisible d'un dossier (« Contrats › 2026 »). */
function folderPath(folders: KnowledgeFolder[], id: string | null): KnowledgeFolder[] {
  const path: KnowledgeFolder[] = []
  let cursor = id ? folders.find((folder) => folder.id === id) : undefined
  while (cursor && path.length < 10) {
    path.unshift(cursor)
    cursor = cursor.parentId ? folders.find((folder) => folder.id === cursor!.parentId) : undefined
  }
  return path
}

type Props = {
  baseId: string
  /** Nom affiché quand la base n'en a pas (reprise d'un agent ou d'un projet). */
  fallbackName: string
  canWrite: boolean
  onBack: () => void
  onDeleted: () => void
  onChanged: () => void
  /** « ⋯ » → Modifier : photo, nom, confidentialité, partage. */
  onEdit: (base: LibraryBase) => void
}

/**
 * Une base de la bibliothèque, comme un explorateur : un fil d'Ariane, les
 * dossiers puis les documents du dossier ouvert. Ajouter (fichiers, liens),
 * ranger, renommer, partager, rendre confidentielle ; ouvrir un document le
 * montre tel que les agents le lisent.
 */
export default function BaseView({ baseId, fallbackName, canWrite, onBack, onDeleted, onChanged, onEdit }: Props) {
  const { t } = useI18n()
  const viewer = useDocumentViewer()
  const [detail, setDetail] = useState<LibraryBaseDetail | null>(null)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const [renaming, setRenaming] = useState<'base' | string | null>(null)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [linking, setLinking] = useState(false)
  const [link, setLink] = useState('')
  const [moving, setMoving] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [query, setQuery] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const refresh = useCallback(() => setVersion((current) => current + 1), [])

  useEffect(() => {
    let cancelled = false
    api
      .getLibraryBase(baseId)
      .then((next) => !cancelled && setDetail(next))
      .catch((cause: unknown) => !cancelled && setError(cause instanceof Error ? cause.message : t('knowledge.failed.generic')))
    return () => {
      cancelled = true
    }
  }, [baseId, version, t])

  const working = detail?.sources.some((source) => source.status === 'pending' || source.status === 'processing') ?? false
  useEffect(() => {
    if (!working) return
    const timer = setInterval(refresh, POLL_MS)
    return () => clearInterval(timer)
  }, [working, refresh])

  async function run(action: () => Promise<unknown>) {
    setError('')
    setBusy(true)
    try {
      await action()
      onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('knowledge.failed.generic'))
    } finally {
      setBusy(false)
      refresh()
    }
  }

  const folders = useMemo(() => detail?.folders ?? [], [detail])
  // Dossier ouvert supprimé entre-temps : retour à la racine.
  const openFolder = folderId && folders.some((folder) => folder.id === folderId) ? folderId : null
  const path = folderPath(folders, openFolder)
  // Recherche : dans toute la base, pas seulement le dossier ouvert.
  const needle = query.trim().toLocaleLowerCase()
  const found = (name: string) => name.toLocaleLowerCase().includes(needle)
  const childFolders = folders.filter((folder) => (needle ? found(folder.name) : folder.parentId === openFolder)).sort((a, b) => a.name.localeCompare(b.name))
  const sources = (detail?.sources ?? []).filter((source) => (needle ? found(source.name) : (source.folderId ?? null) === openFolder))
  const base = detail?.base
  const canEdit = canWrite && Boolean(base && base.access !== 'view')
  const isOwner = base?.access === 'owner'
  const title = base?.name ?? fallbackName

  function addFiles(files: File[]) {
    if (!files.length) return
    if (files.some((file) => file.size > MAX_FILE_BYTES)) return setError(t('error.fileTooLarge'))
    void run(async () => {
      for (const file of files) await api.addLibraryFile(baseId, file, file.name, openFolder)
    })
  }

  function addLink() {
    const url = link.trim()
    if (!url) return
    void run(async () => {
      await api.addLibraryLink(baseId, url, openFolder)
      setLink('')
      setLinking(false)
    })
  }

  const statusOf = (source: KnowledgeSource) =>
    source.status === 'pending'
      ? t('knowledge.pending')
      : source.status === 'processing'
        ? t('knowledge.processing')
        : source.status === 'error'
          ? t(failureKey(source.errorCode))
          : t('knowledge.chunks', { count: formatNumber(source.chunkCount) })

  function open(source: KnowledgeSource) {
    const href = source.kind === 'link' && source.url ? safeHref(source.url) : null
    if (source.status === 'ready' && viewer) return viewer({ n: 0, sourceId: source.id, name: source.name, url: null, base: 'agent', excerpt: null })
    if (href) window.open(href, '_blank', 'noopener,noreferrer')
  }

  return (
    <div
      className={`list-panel library-base${dragging ? ' dragging' : ''}`}
      onDragOver={(event) => {
        if (!canEdit || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event: DragEvent) => {
        event.preventDefault()
        setDragging(false)
        if (canEdit) addFiles([...event.dataTransfer.files])
      }}
    >
      {/* Même haut que les autres panneaux (« Nouveau », recherche), puis la base. */}
      {canEdit && <PanelNew label={t('knowledge.addFile')} icon={<Upload size={17} />} onClick={() => fileRef.current?.click()} disabled={busy} />}
      <PanelSearch value={query} onChange={setQuery} placeholder={t('library.searchDocuments')} />
      <PanelBack label={t('library.back')} onClick={onBack} />
      <div className="project-view-head">
        <BaseIcon image={base?.icon} size={22} confidential={base?.confidential} />
        <strong title={title}>{title}</strong>
        {base && (
          <RowMenu
            className="head-menu"
            label={t('menu.more', { name: title })}
            items={[
              canEdit && { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => onEdit(base) },
              isOwner && {
                label: t('library.delete'),
                icon: <Trash2 size={14} />,
                danger: true,
                onSelect: () =>
                  void api
                    .deleteLibraryBase(baseId)
                    .then(onDeleted)
                    .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t('knowledge.failed.generic'))),
              },
            ]}
          />
        )}
      </div>
      {base && !canEdit && <p className="settings-hint library-readonly">{t('library.readOnly')}</p>}
      {base?.confidential && (
        <p className="knowledge-note">
          <Lock size={11} /> {t('knowledge.confidentialHint')}
        </p>
      )}

      {/* À la racine, le titre suffit ; dans un dossier, le chemin pour remonter. */}
      {path.length > 0 && (
        <nav className="library-path" aria-label={t('library.path')}>
          <button type="button" aria-current={openFolder === null ? 'page' : undefined} onClick={() => setFolderId(null)}>
            {title}
          </button>
          {path.map((folder) => (
            <span key={folder.id} className="library-path-step">
              <ChevronRight size={11} aria-hidden="true" />
              <button type="button" aria-current={folder.id === openFolder ? 'page' : undefined} onClick={() => setFolderId(folder.id)}>
                {folder.name}
              </button>
            </span>
          ))}
        </nav>
      )}

      <ListSection
        label={path.at(-1)?.name ?? t('knowledge.documents')}
        ariaLabel={t('library.content')}
        actions={
          canEdit && (
            <>
              <SectionAction label={t('library.newFolder')} pressed={creatingFolder} onClick={() => setCreatingFolder(!creatingFolder)}>
                <FolderPlus size={13} />
              </SectionAction>
              {base?.linksEnabled && (
                <SectionAction label={t('knowledge.addLinkShort')} pressed={linking} onClick={() => setLinking(!linking)}>
                  <Link2 size={13} />
                </SectionAction>
              )}
              <SectionAction label={t('knowledge.addFile')} disabled={busy} onClick={() => fileRef.current?.click()}>
                <Upload size={13} />
              </SectionAction>
            </>
          )
        }
      >
        <input
          ref={fileRef}
          type="file"
          hidden
          multiple
          aria-label={t('knowledge.addFile')}
          onChange={(event) => {
            addFiles([...(event.target.files ?? [])])
            event.target.value = ''
          }}
        />
        {creatingFolder && (
          <InlineEdit
            initial=""
            label={t('library.folderName')}
            icon={<Folder size={14} />}
            onSubmit={(name) => {
              setCreatingFolder(false)
              void run(() => api.createKnowledgeFolder(baseId, name, openFolder))
            }}
            onCancel={() => setCreatingFolder(false)}
          />
        )}
        {linking && (
          <div className="knowledge-link">
            <Link2 size={13} />
            <input
              autoFocus
              type="url"
              inputMode="url"
              placeholder={t('knowledge.linkPlaceholder')}
              aria-label={t('knowledge.linkPlaceholder')}
              value={link}
              maxLength={2000}
              onChange={(event) => setLink(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                addLink()
              }}
            />
            <button type="button" aria-label={t('knowledge.addLink')} title={t('knowledge.addLink')} disabled={busy || !link.trim()} onClick={addLink}>
              <ArrowRight size={13} />
            </button>
          </div>
        )}
        {error && (
          <p className="knowledge-error" role="alert">
            {error}
          </p>
        )}

        {childFolders.length + sources.length > 0 ? (
          <ListRows label={t('library.content')}>
            {childFolders.map((folder) => {
              const inside = (detail?.sources ?? []).filter((source) => source.folderId === folder.id).length
              return renaming === folder.id ? (
                <li key={folder.id} className="list-row-wrap">
                  <InlineEdit
                    initial={folder.name}
                    label={t('common.rename')}
                    icon={<Folder size={14} />}
                    onSubmit={(name) => {
                      setRenaming(null)
                      void run(() => api.updateKnowledgeFolder(folder.id, { name }))
                    }}
                    onCancel={() => setRenaming(null)}
                  />
                </li>
              ) : (
                <ListRow
                  key={folder.id}
                  icon={<Folder size={15} />}
                  title={folder.name}
                  label={t('library.openFolder', { name: folder.name })}
                  onClick={() => setFolderId(folder.id)}
                  trailing={<span className="list-row-chip muted">{inside}</span>}
                  actions={
                    canEdit ? (
                      <RowMenu
                        label={t('menu.more', { name: folder.name })}
                        items={[
                          { label: t('common.rename'), icon: <Pencil size={14} />, onSelect: () => setRenaming(folder.id) },
                          { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void run(() => api.deleteKnowledgeFolder(folder.id)) },
                        ]}
                      />
                    ) : undefined
                  }
                />
              )
            })}
            {sources.map((source) => {
              const loading = source.status === 'pending' || source.status === 'processing'
              const Icon = source.status === 'error' ? TriangleAlert : source.kind === 'link' ? Link2 : FileText
              return (
                <ListRow
                  key={source.id}
                  icon={loading ? <LoaderCircle size={14} className="spin" /> : <Icon size={14} className={source.status === 'error' ? 'knowledge-error-icon' : ''} />}
                  title={source.name}
                  tooltip={source.kind === 'link' ? (source.url ?? source.name) : source.name}
                  subtitle={statusOf(source)}
                  label={t('library.openDocument', { name: source.name })}
                  onClick={source.status === 'ready' || source.kind === 'link' ? () => open(source) : undefined}
                  actions={
                    canEdit ? (
                      <RowMenu
                        label={t('menu.more', { name: source.name })}
                        items={[
                          { label: t('library.moveShort'), icon: <FolderInput size={14} />, checked: moving === source.id, onSelect: () => setMoving(moving === source.id ? null : source.id) },
                          source.status === 'error' && failureKey(source.errorCode) !== 'knowledge.failed.format' && { label: t('knowledge.reindex'), icon: <RefreshCw size={14} />, onSelect: () => void run(() => api.reindexKnowledgeSource(source.id)) },
                          { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void run(() => api.deleteKnowledgeSource(source.id)) },
                        ]}
                      />
                    ) : undefined
                  }
                >
                  {moving === source.id && (
                    <label className="library-move">
                      <FolderInput size={12} />
                      <select
                        autoFocus
                        aria-label={t('library.moveTo')}
                        value={source.folderId ?? ''}
                        onChange={(event) => {
                          setMoving(null)
                          void run(() => api.moveKnowledgeSource(source.id, event.target.value || null))
                        }}
                      >
                        <option value="">{t('library.root', { name: title })}</option>
                        {folders.map((folder) => (
                          <option key={folder.id} value={folder.id}>
                            {folderPath(folders, folder.id)
                              .map((step) => step.name)
                              .join(' › ')}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </ListRow>
              )
            })}
          </ListRows>
        ) : (
          detail && <ListEmpty>{canEdit ? t('library.emptyFolder') : t('knowledge.none')}</ListEmpty>
        )}

        {detail && detail.sources.length > 0 && (
          <p className="knowledge-mode">
            {detail.base.embeddingModel ? <Sparkles size={11} /> : <Search size={11} />}
            {detail.base.embeddingModel ? t('knowledge.semantic', { model: detail.base.embeddingModel.split(':').slice(1).join(':') }) : t('knowledge.keywords')}
          </p>
        )}
      </ListSection>
    </div>
  )
}
