import { useState } from 'react'
import { api, type LibraryBase } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import SharePanel from '../SharePanel'
import { BaseIcon } from '../ui/EntityIcon'
import { CreationStudio, FilesField, Section, StudioName, StudioPhoto, SwitchRow } from '../ui/Studio'

/**
 * Base de connaissances : le même formulaire pour la créer (« + Nouvelle base »)
 * et la modifier (« ⋯ » → Modifier, pré-rempli) : photo, nom, fichiers à
 * ajouter, confidentialité ; et, pour sa propriétaire, le partage.
 */
export default function NewBaseModal({
  base,
  displayName,
  onCreated,
  onClose,
}: {
  /** Présente : modification de cette base. */
  base?: LibraryBase | undefined
  /** Nom affiché d'une base sans nom (« Documents du projet … »). */
  displayName?: string | undefined
  /** problems : ce qui n'a pas pu suivre (fichier refusé…). */
  onCreated: (baseId: string, problems: string[]) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const initialName = base ? (base.name ?? displayName ?? '') : ''
  const [name, setName] = useState(initialName)
  const [icon, setIcon] = useState<string | null>(base?.icon ?? null)
  const [confidential, setConfidential] = useState(base?.confidential ?? false)
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      // Modification : seulement ce qui a changé. Création : la base d'abord.
      const id = base ? base.id : (await api.createLibraryBase(name.trim())).id
      const problems: string[] = []
      const note = (label: string) => (cause: unknown) => void problems.push(`${label} (${cause instanceof Error ? cause.message : String(cause)})`)
      const patch = {
        ...(base && name.trim() !== initialName.trim() ? { name: name.trim() } : {}),
        ...(icon !== (base?.icon ?? null) ? { icon } : {}),
        ...(confidential !== (base?.confidential ?? false) ? { confidential } : {}),
      }
      if (Object.keys(patch).length) {
        // Modification : une erreur arrête (rien d'enregistré à moitié) ; création : signalée ensuite.
        if (base) await api.updateLibraryBase(id, patch)
        else await api.updateLibraryBase(id, patch).catch(note(t('modal.settings')))
      }
      // Fichiers un par un : une erreur (format, antivirus) n'empêche pas les autres.
      for (const file of files) await api.addLibraryFile(id, file, file.name, null).catch(note(file.name))
      onCreated(id, problems)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  return (
    <CreationStudio
      title={base ? t('library.edit') : t('library.new')}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={base ? t('common.save') : t('common.create')}
      disabled={!name.trim()}
      busy={busy}
      error={error}
    >
      <StudioPhoto image={icon} fallback={<BaseIcon size={64} />} onChange={setIcon} onError={setError} />
      <StudioName value={name} onChange={setName} label={t('library.name')} maxLength={80} />
      <Section label={base ? t('modal.addFiles') : t('modal.files')} hint={t('modal.filesHint')}>
        <FilesField files={files} onChange={setFiles} label={t('knowledge.addFile')} />
      </Section>
      <SwitchRow label={t('knowledge.confidential')} hint={t('knowledge.confidentialHint')} checked={confidential} onChange={setConfidential} />
      {base?.access === 'owner' && <SharePanel resource={{ type: 'knowledge_base', id: base.id, name: initialName }} onError={setError} />}
    </CreationStudio>
  )
}
