import { useCallback, useEffect, useState } from 'react'
import { api, type Usage } from '../lib/api'
import { usageLevel } from '../lib/usage'

// Ma consommation du mois (barre sous le profil). Relue au chargement, après
// chaque réponse (événement USAGE_EVENT) et chaque minute.

export const USAGE_EVENT = 'snowfall:usage-changed'
const POLL_MS = 60_000

export function useUsage(enabled: boolean) {
  const [data, setData] = useState<Usage | null>(null)

  const refresh = useCallback(() => {
    if (!enabled) return
    api.getUsage().then(setData).catch(() => undefined)
  }, [enabled])

  useEffect(() => {
    refresh()
    const timer = window.setInterval(refresh, POLL_MS)
    window.addEventListener(USAGE_EVENT, refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener(USAGE_EVENT, refresh)
    }
  }, [refresh])

  const spent = data?.usage.mySpend ?? 0
  const budget = data?.limits.memberBudget ?? null
  return { data, spent, budget, level: usageLevel(spent, budget), refresh }
}
