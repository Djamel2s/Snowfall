import { useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { api, type Skill } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import SharePanel from '../SharePanel'
import { SkillBadge } from '../ui/Emblems'
import { CreationStudio, FilesField, Section, StudioName, SwitchRow } from '../ui/Studio'

const SKILL_FILES = '.pdf,.docx,.xlsx,.png,.jpg,.jpeg,.txt,.md,.csv,.json,.py'

/**
 * Nouvelle compétence (écrite ici, ou importée d'un .zip au format Anthropic),
 * ou modification. Les fichiers choisis sont envoyés après la création.
 * notes : ce qui n'a pas suivi (fichier refusé, éléments de l'archive ignorés).
 */
export default function SkillModal({ skill, onSaved, onClose }: { skill?: Skill | undefined; onSaved: (saved: Skill, notes: string[]) => void; onClose: () => void }) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'write' | 'import'>('write')
  const [form, setForm] = useState({ name: skill?.name ?? '', description: skill?.description ?? '', instructions: skill?.instructions ?? '' })
  const [confidential, setConfidential] = useState(skill?.confidential ?? false)
  const [files, setFiles] = useState<File[]>([])
  const [zip, setZip] = useState<File | null>(null)
  const zipRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch })

  async function submit() {
    setBusy(true)
    setError('')
    try {
      if (mode === 'import' && zip) {
        const { skill: imported, skipped } = await api.importSkill(zip, confidential)
        return onSaved(imported, skipped.map((item) => `${item.name} (${t(`skills.skip.${item.reason}`)})`))
      }
      const input = { name: form.name.trim(), description: form.description.trim(), instructions: form.instructions.trim(), confidential }
      let saved = skill ? await api.updateSkill(skill.id, input) : await api.createSkill(input)
      // Enregistrée : un fichier refusé n'empêche pas les autres, ni le retour à la liste.
      const notes: string[] = []
      for (const file of files) {
        try {
          saved = { ...saved, files: [...saved.files, await api.uploadSkillFile(saved.id, file, file.name)] }
        } catch (cause) {
          notes.push(`${file.name} (${cause instanceof Error ? cause.message : String(cause)})`)
        }
      }
      onSaved(saved, notes)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  const ready = mode === 'import' ? Boolean(zip) : Boolean(form.name.trim() && form.description.trim() && form.instructions.trim())
  return (
    <CreationStudio
      title={skill ? t('skills.edit') : t('skills.new')}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={skill ? t('common.save') : mode === 'import' ? t('modal.import') : t('common.create')}
      disabled={!ready}
      busy={busy}
      error={error}
    >
      {!skill && (
        <div className="settings-segmented creation-tabs" role="radiogroup" aria-label={t('modal.skillMode')}>
          {(['write', 'import'] as const).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)}>
              {t(value === 'write' ? 'modal.write' : 'modal.importZip')}
            </button>
          ))}
        </div>
      )}
      {mode === 'import' ? (
        <Section label={t('modal.archive')} hint={t('modal.archiveHint')}>
          <button type="button" className="creation-add" onClick={() => zipRef.current?.click()}>
            <FileUp size={13} />
            {zip ? zip.name : t('skills.importFile')}
          </button>
          <input ref={zipRef} type="file" hidden accept=".zip,application/zip" aria-label={t('skills.importFile')} onChange={(event) => setZip(event.target.files?.[0] ?? null)} />
        </Section>
      ) : (
        <>
          {/* Son écusson, en grand, comme le bonhomme d'un agent : il suit la saisie. */}
          <div className="studio-stage">
            <div className="studio-halo" />
            <SkillBadge name={form.name || '?'} version={skill?.version ?? 1} confidential={confidential} size={84} label={t('skills.emblem')} />
          </div>
          <StudioName value={form.name} onChange={(name) => set({ name })} label={t('skills.name')} placeholder={t('modal.skillNameExample')} maxLength={60} />
          <Section label={t('modal.whenToUse')} hint={t('skills.descriptionHint')}>
            <textarea className="studio-instructions creation-short" aria-label={t('modal.whenToUse')} rows={2} value={form.description} maxLength={300} onChange={(event) => set({ description: event.target.value })} />
          </Section>
          <Section label={t('modal.instructions')}>
            <textarea className="studio-instructions" aria-label={t('modal.instructions')} rows={7} value={form.instructions} maxLength={20000} placeholder={t('modal.instructionsExample')} onChange={(event) => set({ instructions: event.target.value })} />
          </Section>
          {!skill && (
            <Section label={t('modal.files')} hint={t('skills.noFiles')}>
              <FilesField files={files} onChange={setFiles} label={t('skills.addFile')} accept={SKILL_FILES} />
            </Section>
          )}
        </>
      )}
      <SwitchRow label={t('skills.confidential')} hint={t('skills.confidentialHint')} checked={confidential} onChange={setConfidential} />
      {/* Comme le studio d'agent : le partage, dans la modification. */}
      {skill?.mine && <SharePanel resource={{ type: 'skill', id: skill.id, name: skill.name }} onError={setError} />}
    </CreationStudio>
  )
}
