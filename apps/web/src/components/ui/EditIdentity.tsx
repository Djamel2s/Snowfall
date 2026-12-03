import { useState, type ReactNode } from 'react'
import { useI18n } from '../../lib/i18n'
import { CreationStudio, StudioName, StudioPhoto } from './Studio'

/**
 * « ⋯ » → Modifier d'un connecteur ou d'un fournisseur ajouté : le formulaire
 * de création, pré-rempli, pour ce qui se modifie après coup (photo et nom).
 * Rien n'est envoyé si rien n'a changé.
 */
export default function EditIdentity({
  title,
  name,
  image,
  fallback,
  nameLabel,
  onSave,
  onClose,
  children,
}: {
  title: string
  name: string
  image: string | null
  fallback: ReactNode
  nameLabel: string
  onSave: (changes: { name?: string; icon?: string | null }) => Promise<void>
  onClose: () => void
  children?: ReactNode
}) {
  const { t } = useI18n()
  const [value, setValue] = useState(name)
  const [icon, setIcon] = useState<string | null>(image)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await onSave({ ...(value.trim() !== name ? { name: value.trim() } : {}), ...(icon !== image ? { icon } : {}) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  return (
    <CreationStudio title={title} onClose={onClose} onSubmit={submit} submitLabel={t('common.save')} disabled={!value.trim()} busy={busy} error={error}>
      <StudioPhoto image={icon} fallback={fallback} onChange={setIcon} onError={setError} />
      <StudioName value={value} onChange={setValue} label={nameLabel} maxLength={60} />
      {children}
    </CreationStudio>
  )
}
