// Dates des messages d'une conversation : un séparateur par jour (« Aujourd'hui »,
// « Hier », « lundi 24 novembre »), l'heure de chaque message, la date complète
// en infobulle. Le jour suit le fuseau du navigateur (celui de la personne qui lit).

type Locale = 'fr' | 'en'

const tag = (locale: Locale) => (locale === 'fr' ? 'fr-FR' : 'en-US')

function valid(iso: string | undefined | null): Date | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/** Jour local (AAAA-MM-JJ) : deux messages du même jour ont la même clé. */
export function dayKey(iso: string | undefined | null): string | null {
  const date = valid(iso)
  if (!date) return null
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Un séparateur avant ce message : premier message, ou jour différent du précédent. */
export function startsNewDay(current: string | undefined | null, previous: string | undefined | null): boolean {
  const day = dayKey(current)
  return Boolean(day) && day !== dayKey(previous)
}

/** « Aujourd'hui », « Hier », sinon le jour en toutes lettres (l'année seulement si ce n'est pas l'année en cours). */
export function dayLabel(iso: string, locale: Locale, labels: { today: string; yesterday: string }, now = new Date()): string {
  const date = valid(iso)
  if (!date) return ''
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (dayKey(iso) === dayKey(now.toISOString())) return labels.today
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return labels.yesterday
  return new Intl.DateTimeFormat(tag(locale), { weekday: 'long', day: 'numeric', month: 'long', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }).format(date)
}

/** L'heure seule (14:32 ; 2:32 PM). */
export function timeLabel(iso: string, locale: Locale): string {
  const date = valid(iso)
  return date ? new Intl.DateTimeFormat(tag(locale), { hour: '2-digit', minute: '2-digit' }).format(date) : ''
}

/** Date et heure complètes, pour l'infobulle. */
export function fullLabel(iso: string, locale: Locale): string {
  const date = valid(iso)
  return date ? new Intl.DateTimeFormat(tag(locale), { dateStyle: 'full', timeStyle: 'short' }).format(date) : ''
}
