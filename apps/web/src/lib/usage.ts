// Seuils de la consommation du mois (jauge, alertes) et date de remise à zéro.

export type UsageLevel = 'ok' | 'warn' | 'over'

/** Seuil atteint : 80 % du budget, puis le budget entier (0 € : bloqué d'office). */
export function usageLevel(spent: number, budget: number | null): UsageLevel {
  if (budget === null) return 'ok'
  if (budget === 0 || spent >= budget) return 'over'
  return spent >= budget * 0.8 ? 'warn' : 'ok'
}
