import { useEffect, useState } from 'react'

/** Éléments épinglés (conversations, projets) : préférence de ce navigateur seulement. */
export function usePinned(key: string) {
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(key)
      const parsed: unknown = saved ? JSON.parse(saved) : []
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(pinnedIds))
    } catch {
      // Épingles non conservées : sans gravité.
    }
  }, [key, pinnedIds])

  const togglePinned = (id: string) =>
    setPinnedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [id, ...current]))

  return { pinnedIds, togglePinned }
}

/** Conversations épinglées. */
export const usePinnedConversations = () => usePinned('snowfall:pinned-conversations')
