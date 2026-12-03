import { useEffect, useSyncExternalStore } from 'react'
import { api, type DesignComponent } from './api'

/**
 * Bibliothèque de composants de maquette, partagée par toute la page (miniatures, panneau) :
 * chargée une fois, rechargée après un ajout ou une suppression. null : pas encore chargée.
 */
let items: DesignComponent[] | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())

function load(force = false) {
  if (loading && !force) return loading
  loading = api
    .listDesignComponents()
    .then((list) => void (items = list))
    // Sans bibliothèque (hors ligne, droits) : les maquettes s'affichent quand même.
    .catch(() => void (items = items ?? []))
    .finally(notify)
  return loading
}

export function useDesignComponents() {
  const list = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => items,
  )
  useEffect(() => {
    if (items === null) void load()
  }, [])
  return list
}

/** La maquette réutilise-t-elle des composants ? (sinon rien à attendre ni à transmettre) */
export const usesComponents = (source: string) => /data-component\s*=/.test(source)

/** Nom → HTML des seuls composants que la maquette réutilise, tel que le kit le reçoit. */
export function componentShelf(source: string, list: DesignComponent[] | null) {
  if (!list || !usesComponents(source)) return undefined
  const used = list.filter((item) => source.includes(`data-component="${item.name}"`))
  return used.length ? Object.fromEntries(used.map((item) => [item.name, item.html])) : undefined
}

export async function saveDesignComponent(name: string, html: string) {
  const created = await api.createDesignComponent({ name, html })
  await load(true)
  return created
}

export async function deleteDesignComponent(id: string) {
  await api.deleteDesignComponent(id)
  await load(true)
}
