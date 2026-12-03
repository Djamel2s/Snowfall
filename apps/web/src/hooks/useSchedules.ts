import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type AgentSchedule } from '../lib/api'

// Tâches planifiées de l'utilisateur, suivies même panneau fermé : un nouveau
// résultat (une exécution pas encore regardée) allume une pastille sur l'icône
// « Tâches » et, si l'utilisateur l'a accepté, une notification du navigateur.
//
// « Vu » est une préférence de ce navigateur (comme les épingles) : la date de la
// dernière exécution regardée, par tâche. Rien de sensible n'y est gardé.

const SEEN_KEY = 'snowfall:tasks-seen'
const POLL_MS = 60_000

function readSeen(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function writeSeen(seen: Record<string, string>) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen))
  } catch {
    // Navigation privée, stockage plein : la pastille reviendra, sans gravité.
  }
}

/** Résultat pas encore regardé : la tâche a tourné depuis la dernière visite. */
export const isUnseen = (schedule: AgentSchedule, seen: Record<string, string>) => Boolean(schedule.lastRunAt && seen[schedule.id] !== schedule.lastRunAt)

export function useSchedules(options: { enabled: boolean; notify: (schedule: AgentSchedule) => void }) {
  const [schedules, setSchedules] = useState<AgentSchedule[]>([])
  const [seen, setSeen] = useState<Record<string, string>>(readSeen)
  // Dernière exécution connue de chaque tâche : une nouvelle déclenche la notification.
  const known = useRef<Map<string, string | null> | null>(null)
  const notify = useRef(options.notify)
  useEffect(() => {
    notify.current = options.notify
  }, [options.notify])

  const refresh = useCallback(async () => {
    const list = await api.listSchedules()
    const previous = known.current
    // Après le premier chargement seulement (pas de rafale à l'ouverture) ; une tâche
    // créée depuis compte aussi : sa première exécution est une nouveauté.
    if (previous) for (const item of list) if (item.lastRunAt && previous.get(item.id) !== item.lastRunAt) notify.current(item)
    known.current = new Map(list.map((item) => [item.id, item.lastRunAt]))
    setSchedules(list)
  }, [])

  useEffect(() => {
    if (!options.enabled) return
    const tick = () => void refresh().catch(() => undefined)
    tick()
    const timer = setInterval(tick, POLL_MS)
    return () => clearInterval(timer)
  }, [options.enabled, refresh])

  const markSeen = useCallback((schedule: AgentSchedule) => {
    if (!schedule.lastRunAt) return
    setSeen((current) => {
      const next = { ...current, [schedule.id]: schedule.lastRunAt! }
      writeSeen(next)
      return next
    })
  }, [])

  const unseen = schedules.filter((item) => isUnseen(item, seen)).length
  return { schedules, setSchedules, seen, markSeen, unseen, refresh }
}
