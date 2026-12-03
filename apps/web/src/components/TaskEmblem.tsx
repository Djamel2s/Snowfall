import type { ReactNode } from 'react'
import { CalendarDays, Clock, FileText, Hand, Webhook } from 'lucide-react'
import { useI18n, type MessageKey } from '../lib/i18n'

/** Ce qui lance une tâche : chaque jour, chaque semaine, un document ajouté, à la main, une application. */
export type TaskWhen = 'daily' | 'weekly' | 'knowledge' | 'manual' | 'webhook'

const ICON: Record<TaskWhen, typeof Clock> = { daily: Clock, weekly: CalendarDays, knowledge: FileText, manual: Hand, webhook: Webhook }
const LABEL: Record<TaskWhen, MessageKey> = {
  daily: 'schedules.daily',
  weekly: 'schedules.weekly',
  knowledge: 'workflows.trigger.document',
  manual: 'workflows.trigger.manual',
  webhook: 'workflows.trigger.webhook',
}

/**
 * L'emblème d'une tâche : QUI travaille (l'avatar de sa cible : bonhomme,
 * constellation ou logo du modèle) et, en pastille dans le coin, QUAND elle se
 * lance. Un modèle du catalogue n'a pas encore de cible : un cercle en
 * pointillés, avec son icône, garde la même silhouette.
 */
export default function TaskEmblem({ when, size, children }: { when: TaskWhen; size: number; children: ReactNode }) {
  const { t } = useI18n()
  const Icon = ICON[when]
  const badge = Math.max(14, Math.round(size * 0.46))
  return (
    <span className="task-emblem" style={{ width: size, height: size }}>
      {children}
      <span className="task-emblem-badge" role="img" aria-label={t(LABEL[when])} title={t(LABEL[when])} style={{ width: badge, height: badge }}>
        <Icon size={Math.round(badge * 0.62)} strokeWidth={2.2} />
      </span>
    </span>
  )
}
