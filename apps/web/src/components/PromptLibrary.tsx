import { useState } from 'react'
import { Pencil, SendHorizontal, Trash2 } from 'lucide-react'
import { api, type Prompt } from '../lib/api'
import { useI18n } from '../lib/i18n'
import PromptModal from './modals/PromptModal'
import { GridTile, ListEmpty, ListGrid, ListRow, ListRows, ListSection, PanelNew, PanelSearch, RowMenu, ViewToggle } from './ui/List'
import { PromptBubble } from './ui/Emblems'
import { askedVariables } from '../lib/prompts'
import { useCatalogView } from '../lib/catalog-view'


/** Le début du texte, les variables écrites entre guillemets (« client ») : lisible d'un coup d'œil. */
function preview(content: string) {
  return content.replace(/\{\{\s*([^}]+?)\s*\}\}/g, '« $1 »').replace(/\s+/g, ' ').trim().slice(0, 160)
}

type Props = {
  prompts: Prompt[]
  canWrite: boolean
  onChange: (prompts: Prompt[]) => void
  onUse: (prompt: Prompt) => void
}

/**
 * Bibliothèque de prompts (barre latérale) : les miens et ceux partagés par
 * l'organisation. Créer, modifier, partager ; cliquer remplit la zone de
 * saisie. Dans la conversation, « / » les propose aussi.
 */
export default function PromptLibrary({ prompts, canWrite, onChange, onUse }: Props) {
  const { t } = useI18n()
  // Fenêtre ouverte : un nouveau prompt, ou celui qu'on modifie.
  const [draft, setDraft] = useState<Prompt | 'new' | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [view, setView] = useCatalogView('prompts', 'list')
  // Partage ouvert sous ce prompt (un seul à la fois).

  const needle = query.trim().toLocaleLowerCase()
  const shown = needle ? prompts.filter((prompt) => `${prompt.name} ${prompt.content}`.toLocaleLowerCase().includes(needle)) : prompts

  async function remove(prompt: Prompt) {
    try {
      await api.deletePrompt(prompt.id)
      onChange(prompts.filter((item) => item.id !== prompt.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  if (draft) {
    return (
      <PromptModal
        prompt={draft === 'new' ? undefined : draft}
        onClose={() => setDraft(null)}
        onSaved={(saved) => {
          onChange(draft === 'new' ? [saved, ...prompts] : prompts.map((item) => (item.id === saved.id ? saved : item)))
          setDraft(null)
        }}
      />
    )
  }

  return (
    <div className="list-panel prompt-library">
      {canWrite && <PanelNew label={t('prompts.new')} disabled={Boolean(draft)} onClick={() => setDraft('new')} />}
      <PanelSearch value={query} onChange={setQuery} placeholder={t('prompts.search')} />
      {error && <p className="settings-error" role="alert">{error}</p>}


      <ListSection label={t('prompts.title')} actions={prompts.length > 0 && <ViewToggle view={view} onChange={setView} />}>
        {prompts.length === 0 ? (
          <ListEmpty>{t('prompts.empty')}</ListEmpty>
        ) : shown.length === 0 ? (
          <ListEmpty>{t('prompts.noMatch')}</ListEmpty>
        ) : (
          (() => {
            const menu = (prompt: Prompt) => (
              <RowMenu
                label={t('menu.more', { name: prompt.name })}
                items={[
                  { label: t('prompts.use'), icon: <SendHorizontal size={14} />, onSelect: () => onUse(prompt) },
                  prompt.canEdit && canWrite && { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => setDraft(prompt) },
                  prompt.canEdit && canWrite && prompt.mine && { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void remove(prompt) },
                ]}
              />
            )
            // Bulle : ses premières lignes dessinées ; en pastille, les variables à remplir. Le début du texte au survol.
            const bubble = (prompt: Prompt, size: number) => <PromptBubble name={prompt.name} content={prompt.content} variables={askedVariables(prompt.content).length} size={size} />
            return view === 'grid' ? (
              <ListGrid label={t('prompts.title')}>
                {shown.map((prompt) => (
                  <GridTile
                    key={prompt.id}
                    icon={bubble(prompt, 36)}
                    title={prompt.name}
                    tooltip={`${prompt.name}${prompt.shared ? ` · ${t('prompts.shared')}` : ''}\n${preview(prompt.content)}`}
                    onClick={() => onUse(prompt)}
                    actions={menu(prompt)}
                  />
                ))}
              </ListGrid>
            ) : (
              <ListRows label={t('prompts.title')}>
                {shown.map((prompt) => (
                  <ListRow
                    key={prompt.id}
                    icon={bubble(prompt, 22)}
                    title={prompt.name}
                    subtitle={preview(prompt.content)}
                    tooltip={t('prompts.use')}
                    onClick={() => onUse(prompt)}
                    trailing={prompt.shared ? <span className="list-row-chip muted">{t('prompts.shared')}</span> : undefined}
                    actions={menu(prompt)}
                  />
                ))}
              </ListRows>
            )
          })()
        )}
      </ListSection>
      <p className="settings-hint prompt-library-hint">{t('prompts.slashHint')}</p>
    </div>
  )
}
