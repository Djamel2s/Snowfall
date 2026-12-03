// Montants et jetons affichés à l'utilisateur (jauge du mois, coût d'une réponse).

import type { ResponseUsage } from './api'

type Locale = 'fr' | 'en'
const tag = (locale: Locale) => (locale === 'fr' ? 'fr-FR' : 'en-US')

/** Montant du mois : 6,40 €. */
export function euros(value: number, locale: Locale) {
  return new Intl.NumberFormat(tag(locale), { style: 'currency', currency: 'EUR' }).format(value)
}

/** Coût d'une réponse, souvent minuscule : 0,0031 € ; 0 € si gratuit ; « < 0,0001 € » sinon. */
export function smallEuros(value: number, locale: Locale) {
  if (value === 0) return euros(0, locale)
  if (value < 0.0001) return `< ${new Intl.NumberFormat(tag(locale), { style: 'currency', currency: 'EUR', maximumFractionDigits: 4 }).format(0.0001)}`
  return new Intl.NumberFormat(tag(locale), { style: 'currency', currency: 'EUR', maximumFractionDigits: value < 1 ? 4 : 2, minimumFractionDigits: 2 }).format(value)
}

/** Jetons, lisibles d'un coup d'œil : 840, 1,2 k, 3,4 M. */
export function compactTokens(value: number, locale: Locale) {
  return new Intl.NumberFormat(tag(locale), { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

/**
 * Ce que la réponse a coûté à l'organisation : jetons et outils. « personal » :
 * jetons sur la clé du membre et aucun outil payant ; null : modèle sans tarif
 * (on n'additionne jamais un montant inconnu).
 */
export function responseCost(usage: Pick<ResponseUsage, 'euros' | 'personal' | 'tools'>): number | null | 'personal' {
  const tools = usage.tools?.euros ?? 0
  if (usage.personal) return tools > 0 ? tools : 'personal'
  if (usage.euros === undefined) return null
  return usage.euros + tools
}
