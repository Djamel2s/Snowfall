import { useState } from 'react'
import type { Agent, Project } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import BasePicker from '../knowledge/BasePicker'
import { ProjectIcon } from '../ui/EntityIcon'
import { CreationStudio, StudioName, StudioPhoto } from '../ui/Studio'

export type NewProject = { name: string; icon: string | null; baseIds: string[] }

/**
 * Projet, comme un agent : photo, nom, et les bases de connaissances que ses
 * conversations consultent. Le même formulaire crée (« + Nouveau projet ») et
 * modifie (« ⋯ » → Modifier, pré-rempli ; les bases s'y rattachent aussitôt).
 */
export default function NewProjectModal({
  project,
  agents,
  projects,
  onCreate,
  onClose,
}: {
  /** Présent : modification de ce projet. */
  project?: Project | undefined
  agents: Pick<Agent, 'id' | 'name'>[]
  projects: Pick<Project, 'id' | 'name'>[]
  onCreate: (input: NewProject) => Promise<void>
  onClose: () => void
}) {
  const { t } = useI18n()
  const [name, setName] = useState(project?.name ?? '')
  const [icon, setIcon] = useState<string | null>(project?.icon ?? null)
  const [baseIds, setBaseIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await onCreate({ name: name.trim(), icon, baseIds })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  return (
    <CreationStudio
      title={project ? t('sidebar.editProject') : t('sidebar.newProject')}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={project ? t('common.save') : t('common.create')}
      disabled={!name.trim()}
      busy={busy}
      error={error}
    >
      <StudioPhoto image={icon} fallback={<ProjectIcon size={64} />} onChange={setIcon} onError={setError} />
      <StudioName value={name} onChange={setName} label={t('sidebar.projectName')} maxLength={80} />
      {project ? (
        <BasePicker kind="projects" ownerId={project.id} agents={agents} projects={projects} />
      ) : (
        <BasePicker kind="projects" draft={baseIds} onDraftChange={setBaseIds} agents={agents} projects={projects} />
      )}
    </CreationStudio>
  )
}
