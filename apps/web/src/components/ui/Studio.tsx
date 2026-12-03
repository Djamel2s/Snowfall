import { useRef, type FormEvent, type ReactNode } from 'react'
import { Camera, Check, ChevronLeft, Paperclip, Plus, X } from 'lucide-react'
import { useI18n } from '../../lib/i18n'
import { toIconDataUrl } from '../../lib/image'

// Création (« + Nouveau … ») dans la barre latérale, comme le studio d'agent :
// retour en haut, grande photo sur son halo, nom en grand, puis des sections.
// Échap revient à la liste.

type StudioProps = {
  title: string
  onClose: () => void
  onSubmit: () => void | Promise<void>
  submitLabel: string
  /** Bouton principal grisé (champ obligatoire vide…). */
  disabled?: boolean
  busy?: boolean
  error?: string
  children: ReactNode
}

export function CreationStudio({ title, onClose, onSubmit, submitLabel, disabled, busy, error, children }: StudioProps) {
  const { t } = useI18n()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled || busy) return
    void onSubmit()
  }

  return (
    <form
      className="agent-studio creation-studio"
      aria-label={title}
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <header className="studio-header">
        <button type="button" className="studio-icon" aria-label={t('common.back')} title={t('common.back')} onClick={onClose}>
          <ChevronLeft size={17} />
        </button>
        <span className="creation-title">{title}</span>
        <span className="creation-spacer" />
      </header>
      {children}
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
      <div className="studio-actions">
        <button type="submit" className="studio-save" disabled={disabled || busy}>
          <Check size={16} />
          {submitLabel}
        </button>
      </div>
    </form>
  )
}

/**
 * Photo de la ressource, sur son halo (comme l'avatar d'un agent) : l'icône par
 * défaut tant qu'il n'y en a pas. Recadrée et réencodée dans le navigateur
 * (EXIF, GPS retirés) avant tout envoi.
 */
export function StudioPhoto({ image, fallback, onChange, onError }: { image: string | null; fallback: ReactNode; onChange: (icon: string | null) => void; onError: (message: string) => void }) {
  const { t } = useI18n()
  const fileRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <div className="studio-stage">
        <div className="studio-halo" />
        <button type="button" className="creation-photo" aria-label={t('icon.choose')} onClick={() => fileRef.current?.click()}>
          {image ? <img src={image} alt="" /> : fallback}
        </button>
      </div>
      <div className="studio-mode">
        <button type="button" title={t('icon.choose')} aria-label={t('icon.choose')} onClick={() => fileRef.current?.click()}>
          <Camera size={14} />
        </button>
        {image && (
          <button type="button" title={t('icon.remove')} aria-label={t('icon.remove')} onClick={() => onChange(null)}>
            <X size={14} />
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          toIconDataUrl(file)
            .then(onChange)
            .catch((cause: unknown) => onError(cause instanceof Error ? cause.message : t('studio.invalidImage')))
        }}
      />
    </>
  )
}

/** Le nom, en grand (comme celui d'un agent). */
export function StudioName({ value, onChange, label, placeholder, maxLength, required = true }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string; maxLength: number; /** Facultatif : le placeholder sert de nom par défaut. */ required?: boolean }) {
  return <input className="studio-name" aria-label={label} placeholder={placeholder ?? label} value={value} maxLength={maxLength} autoFocus required={required} onChange={(event) => onChange(event.target.value)} />
}

/** Une section : titre court, indice discret, contenu. */
export function Section({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="creation-section">
      <div className="studio-section-head">
        <span>{label}</span>
      </div>
      {children}
      {hint && <p className="settings-hint">{hint}</p>}
    </div>
  )
}

/** Interrupteur sur une ligne, au format des capacités d'un agent. */
export function SwitchRow({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={`studio-capability${checked ? ' on' : ''}`}>
      <span className="studio-capability-text">
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  )
}

/** Fichiers choisis avant la création (envoyés ensuite) : pastilles retirables, bouton d'ajout. */
export function FilesField({ files, onChange, label, accept }: { files: File[]; onChange: (files: File[]) => void; label: string; accept?: string }) {
  const { t } = useI18n()
  const fileRef = useRef<HTMLInputElement>(null)
  return (
    <>
      {files.length > 0 && (
        <div className="creation-files">
          {files.map((file, index) => (
            <span key={`${file.name}-${index}`} className="creation-file">
              <Paperclip size={11} />
              <span>{file.name}</span>
              <button type="button" aria-label={t('modal.removeFile', { name: file.name })} onClick={() => onChange(files.filter((_, at) => at !== index))}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <button type="button" className="creation-add" onClick={() => fileRef.current?.click()}>
        <Plus size={13} />
        {label}
      </button>
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        aria-label={label}
        {...(accept ? { accept } : {})}
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])]
          event.target.value = ''
          if (picked.length) onChange([...files, ...picked])
        }}
      />
    </>
  )
}
