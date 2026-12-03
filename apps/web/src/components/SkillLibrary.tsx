import { useEffect, useRef, useState } from 'react'
import { FileCode, FileText, Paperclip, Pencil, Trash2, Users, X } from 'lucide-react'
import { api, type Skill } from '../lib/api'
import { formatSize } from '../lib/format'
import { useI18n } from '../lib/i18n'
import SkillModal from './modals/SkillModal'
import { GridTile, ListEmpty, ListGrid, ListRow, ListRows, ListSection, PanelNew, PanelSearch, RowMenu, ViewToggle } from './ui/List'
import { SkillBadge } from './ui/Emblems'
import { useCatalogView } from '../lib/catalog-view'

/**
 * Compétences (barre latérale) : savoir-faire que les agents chargent à la
 * demande. Le modèle lit d'abord la description (quand s'en servir), puis les
 * instructions et les fichiers seulement s'il en a besoin.
 */
export default function SkillLibrary({ canWrite }: { canWrite: boolean }) {
  const { t } = useI18n()
  const [skills, setSkills] = useState<Skill[]>([])
  // Fenêtre ouverte : une nouvelle compétence, ou celle qu'on modifie.
  const [draft, setDraft] = useState<Skill | 'new' | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  // Ce qui n'a pas suivi la dernière création (fichier refusé, élément d'archive ignoré).
  const [importNote, setImportNote] = useState('')
  const [query, setQuery] = useState('')
  const [view, setView] = useCatalogView('skills', 'list')

  useEffect(() => {
    let cancelled = false
    api
      .listSkills()
      .then((items) => !cancelled && setSkills(items))
      .catch((cause: unknown) => !cancelled && setError(cause instanceof Error ? cause.message : String(cause)))
    return () => {
      cancelled = true
    }
  }, [])

  const fail = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))
  const needle = query.trim().toLocaleLowerCase()
  const shown = needle ? skills.filter((skill) => `${skill.name} ${skill.description}`.toLocaleLowerCase().includes(needle)) : skills
  const replace = (skill: Skill) => setSkills((current) => current.map((item) => (item.id === skill.id ? skill : item)))

  async function remove(skill: Skill) {
    try {
      await api.deleteSkill(skill.id)
      setSkills((current) => current.filter((item) => item.id !== skill.id))
    } catch (cause) {
      fail(cause)
    }
  }

  async function upload(skill: Skill, files: FileList | null) {
    setError('')
    for (const file of [...(files ?? [])]) {
      try {
        const saved = await api.uploadSkillFile(skill.id, file, file.name)
        setSkills((current) => current.map((item) => (item.id === skill.id ? { ...item, files: [...item.files, saved] } : item)))
      } catch (cause) {
        fail(cause)
      }
    }
    if (fileInput.current) fileInput.current.value = ''
  }

  async function removeFile(skill: Skill, fileId: string) {
    try {
      await api.deleteSkillFile(skill.id, fileId)
      replace({ ...skill, files: skill.files.filter((file) => file.id !== fileId) })
    } catch (cause) {
      fail(cause)
    }
  }

  if (draft) {
    return (
      <SkillModal
        skill={draft === 'new' ? undefined : draft}
        onClose={() => setDraft(null)}
        onSaved={(saved, notes) => {
          setSkills((current) => (current.some((item) => item.id === saved.id) ? current.map((item) => (item.id === saved.id ? saved : item)) : [saved, ...current]))
          setImportNote(notes.length ? t('skills.importSkipped', { list: notes.join(', ') }) : '')
          setDraft(null)
          setOpen(saved.id)
        }}
      />
    )
  }

  const selected = shown.find((skill) => skill.id === open)
  const menu = (skill: Skill) =>
    skill.canEdit && canWrite ? (
      <RowMenu
        label={t('menu.more', { name: skill.name })}
        items={[
          { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => setDraft(skill) },
          skill.mine && { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void remove(skill) },
        ]}
      />
    ) : undefined
  // Ses fichiers (scripts, modèles) : ouverts sous la ligne, ou sous la grille.
  const detail = (skill: Skill) => (
              <section className="skill-detail list-row-expanded" aria-label={t('skills.files', { name: skill.name })}>
                <ul className="file-list">
                  {skill.files.map((file) => (
                    <li key={file.id}>
                      {file.mediaType === 'text/x-python' ? <FileCode size={13} /> : <FileText size={13} />}
                      <span className="file-name" title={file.name}>
                        {file.name}
                        {/* Script : exécuté dans le bac à sable, si l'agent peut exécuter du code. */}
                        <small>
                          {file.mediaType === 'text/x-python' ? `${t('skills.script')} · ` : file.hasOriginal ? `${t('skills.template')} · ` : ''}
                          {formatSize(file.size)}
                        </small>
                      </span>
                      {skill.canEdit && canWrite && (
                        <button type="button" className="icon-button" aria-label={t('skills.removeFile', { name: file.name })} title={t('common.delete')} onClick={() => void removeFile(skill, file.id)}>
                          <X size={12} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {skill.files.length === 0 && <p className="settings-hint">{t('skills.noFiles')}</p>}
                {skill.canEdit && canWrite && skill.files.length < 10 && (
                  <>
                    <input ref={fileInput} type="file" hidden accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg,.txt,.md,.csv,.json,.py" aria-label={t('skills.addFile')} onChange={(event) => void upload(skill, event.target.files)} />
                    <button type="button" className="settings-secondary" onClick={() => fileInput.current?.click()}>
                      <Paperclip size={13} />
                      {t('skills.addFile')}
                    </button>
                  </>
                )}
              </section>
  )

  return (
    <div className="list-panel prompt-library skill-library">
      {canWrite && <PanelNew label={t('skills.new')} disabled={Boolean(draft)} onClick={() => setDraft('new')} />}
      <PanelSearch value={query} onChange={setQuery} placeholder={t('skills.search')} />
      {error && <p className="settings-error" role="alert">{error}</p>}
      {importNote && <p className="settings-hint" role="status">{importNote}</p>}

      <ListSection label={t('skills.title')} actions={skills.length > 0 && <ViewToggle view={view} onChange={setView} />}>
        {skills.length === 0 ? (
          <ListEmpty>{t('skills.empty')}</ListEmpty>
        ) : shown.length === 0 ? (
          <ListEmpty>{t('skills.noMatch')}</ListEmpty>
        ) : (
view === 'grid' ? (
            <>
              <ListGrid label={t('skills.title')}>
                {shown.map((skill) => (
                  <GridTile
                    key={skill.id}
                    icon={<SkillBadge name={skill.name} version={skill.version} confidential={skill.confidential} />}
                    title={skill.name}
                    tooltip={[skill.name, `v${skill.version}`, skill.shared ? t('prompts.shared') : '', skill.description].filter(Boolean).join(' · ')}
                    selected={open === skill.id}
                    onClick={() => setOpen(open === skill.id ? null : skill.id)}
                    actions={menu(skill)}
                  />
                ))}
              </ListGrid>
              {/* La compétence choisie : sa description et ses fichiers, sous la grille. */}
              {selected && (
                <div className="skill-open">
                  <strong>{selected.name}</strong>
                  <p className="settings-hint">{selected.description}</p>
                  {detail(selected)}
                </div>
              )}
            </>
          ) : (
          <ListRows label={t('skills.title')}>
            {shown.map((skill) => (
              <ListRow
                key={skill.id}
                icon={<SkillBadge name={skill.name} version={skill.version} confidential={skill.confidential} size={22} />}
                title={
                  <>
                    {skill.name}
                    {skill.shared && <Users size={11} aria-label={t('prompts.shared')} />}
                    <small className="skill-version">v{skill.version}</small>
                  </>
                }
                subtitle={skill.description}
                tooltip={skill.description}
                expanded={open === skill.id}
                selected={open === skill.id}
                onClick={() => setOpen(open === skill.id ? null : skill.id)}
                actions={menu(skill)}
              >
                {open === skill.id && detail(skill)}
              </ListRow>
            ))}
          </ListRows>
          )
        )}
      </ListSection>
      <p className="settings-hint prompt-library-hint">{t('skills.hint')}</p>
    </div>
  )
}
