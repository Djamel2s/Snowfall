import { useState } from 'react'
import { api, type Prompt } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { askedVariables, promptVariables } from '../../lib/prompts'
import { PromptBubble } from '../ui/Emblems'
import SharePanel from '../SharePanel'
import { CreationStudio, StudioName } from '../ui/Studio'

/** Nouveau prompt, ou modification : un nom et le texte ; les {{variables}} détectées s'affichent. */
export default function PromptModal({ prompt, onSaved, onClose }: { prompt?: Prompt | undefined; onSaved: (saved: Prompt) => void; onClose: () => void }) {
  const { t } = useI18n()
  const [name, setName] = useState(prompt?.name ?? '')
  const [content, setContent] = useState(prompt?.content ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const variables = promptVariables(content)

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const input = { name: name.trim(), content: content.trim() }
      onSaved(prompt ? await api.updatePrompt(prompt.id, input) : await api.createPrompt(input))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  return (
    <CreationStudio
      title={prompt ? t('prompts.edit') : t('prompts.new')}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={prompt ? t('common.save') : t('common.create')}
      disabled={!name.trim() || !content.trim()}
      busy={busy}
      error={error}
    >
      {/* Sa bulle, en grand, comme le bonhomme d'un agent : elle suit la saisie. */}
      <div className="studio-stage">
        <div className="studio-halo" />
        <PromptBubble name={name || '?'} content={content} variables={askedVariables(content).length} size={84} label={t('prompts.emblem')} />
      </div>
      <StudioName value={name} onChange={setName} label={t('prompts.name')} placeholder={t('modal.promptNameExample')} maxLength={60} />
      <textarea className="studio-instructions" aria-label={t('prompts.content')} rows={9} value={content} maxLength={8000} placeholder={t('modal.promptContentExample')} onChange={(event) => setContent(event.target.value)} />
      <p className="settings-hint">{variables.length ? t('prompts.variables', { list: variables.join(', ') }) : t('modal.variablesHint')}</p>
      {/* Comme le studio d'agent : le partage, dans la modification. */}
      {prompt?.mine && <SharePanel resource={{ type: 'prompt', id: prompt.id, name: prompt.name }} onError={setError} />}
    </CreationStudio>
  )
}
