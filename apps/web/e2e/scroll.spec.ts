import { expect, test, type Page } from '@playwright/test'
import { mockApi } from './mock-api'

// Parcours : ouvrir une conversation (historique, rechargement de l'onglet) l'affiche
// tout en bas, sur la dernière réponse, même quand le contenu grandit après coup
// (formules chargées en différé).

const longAnswer = Array.from(
  { length: 40 },
  (_, index) => `Paragraphe ${index + 1} : une réponse assez longue pour dépasser l'écran.\n\n$$\\sum_{k=1}^{${index + 2}} \\frac{k^2}{2^k}$$`,
).join('\n\n')

async function openHistory(page: Page) {
  // Mobile : ouvrir le tiroir s'il est fermé.
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (!(await page.locator('.sidebar.sidebar-open').count()) && (await menu.isVisible().catch(() => false))) await menu.click()
  await page.getByRole('button', { name: 'Conversations', exact: true }).first().click()
}

/**
 * Vrai bas de la zone, marge du bas comprise : la fin de la dernière réponse (ses
 * boutons) passe au-dessus du bonhomme du composer au lieu d'être cachée derrière.
 */
async function expectAtBottom(page: Page) {
  const area = page.locator('.chat-scroll-area')
  const gap = () => area.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)
  await expect.poll(gap).toBeLessThan(4)
  // Stable : on y reste une fois les formules affichées.
  await page.waitForTimeout(800)
  expect(await gap()).toBeLessThan(4)
  // Le contenu dépasse bien l'écran : sinon « en bas » ne prouverait rien.
  expect(await area.evaluate((element) => element.scrollHeight > element.clientHeight * 2)).toBe(true)
}

test('ouvrir une conversation : tout en bas, sur la dernière réponse (historique et rechargement)', async ({ page }) => {
  await mockApi(page, { answer: longAnswer })
  await page.goto('/')
  const input = page.getByPlaceholder(/Posez votre question/)

  await input.fill('Premier sujet')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(1)

  await openHistory(page)
  await page.getByRole('button', { name: 'Nouvelle conversation' }).first().click()
  await input.fill('Second sujet')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(1)

  // Retour sur la première, puis sur la seconde : chaque fois, tout en bas.
  for (const title of ['Premier sujet', 'Second sujet']) {
    await openHistory(page)
    await page.locator('.conversation-item', { hasText: title }).first().click()
    await expect(page.locator('.message-user').last()).toContainText(title)
    await expectAtBottom(page)
  }

  // Onglet rouvert (rechargement) : la conversation revient, tout en bas.
  await page.reload()
  await expect(page.locator('.message-assistant')).toHaveCount(1)
  await expectAtBottom(page)
})
