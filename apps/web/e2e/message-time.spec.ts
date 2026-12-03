import { expect, test } from '@playwright/test'
import { mockApi } from './mock-api'

// Parcours : relire une conversation étalée sur plusieurs jours. Un séparateur
// par jour (« vendredi 20 novembre », « Hier », « Aujourd'hui ») ; l'heure de
// chaque message dans sa barre d'actions, la date complète au survol.

test.use({ timezoneId: 'Europe/Paris', locale: 'fr-FR' })

const messages = [
  { id: 'm1', role: 'user', content: 'Prépare le planning.', createdAt: '2026-11-20T13:30:00.000Z' },
  { id: 'm2', role: 'assistant', content: 'Voici le planning.', createdAt: '2026-11-20T13:31:00.000Z' },
  { id: 'm3', role: 'user', content: 'Ajoute la réunion de mardi.', createdAt: '2026-11-25T09:00:00.000Z' },
  { id: 'm4', role: 'assistant', content: 'Réunion ajoutée.', createdAt: '2026-11-25T09:01:00.000Z' },
  { id: 'm5', role: 'user', content: 'Et aujourd’hui ?', createdAt: '2026-11-26T08:15:00.000Z' },
  { id: 'm6', role: 'assistant', content: 'Rien de prévu.', createdAt: '2026-11-26T08:16:00.000Z' },
]

test('conversation sur plusieurs jours : séparateurs de jour, heure de chaque message', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-11-26T15:00:00+01:00'))
  await mockApi(page, { branches: { title: 'Planning', shown: messages, other: messages } })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('button', { name: 'Planning' }).first().click()
  await expect(page.getByText('Rien de prévu.')).toBeVisible()

  // Un séparateur par jour, dans l'ordre ; pas un de plus.
  await expect(page.getByRole('separator')).toHaveText(['vendredi 20 novembre', 'Hier', 'Aujourd’hui'])

  // L'heure locale du lecteur (Paris : UTC+1), la date complète en infobulle.
  const answer = page.locator('article.message', { hasText: 'Rien de prévu.' })
  await answer.hover()
  const time = answer.locator('time')
  await expect(time).toHaveText('09:16')
  await expect(time).toHaveAttribute('datetime', '2026-11-26T08:16:00.000Z')
  await expect(time).toHaveAttribute('title', /jeudi 26 novembre 2026.*09:16/)
  await expect(page.locator('article.message', { hasText: 'Prépare le planning.' }).locator('time')).toHaveText('14:30')
  await page.screenshot({ path: info.outputPath('dates-messages.png') })
})
