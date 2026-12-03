import { expect, test } from '@playwright/test'
import { fakeAgent, mockApi } from './mock-api'

// Parcours : changer d'agent ou de modèle en cours de conversation, depuis
// le bonhomme qui dépasse de la saisie, comme à l'accueil (la barre du haut ne dit que où l'on est) ; chaque réponse garde le nom de qui l'a écrite.

test('changer d’agent après le premier message ; les réponses gardent leur auteur', async ({ page }, info) => {
  await mockApi(page, { agents: [fakeAgent('Juriste', { mine: true })], answer: 'Réponse.' })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Première question')
  await page.keyboard.press('Enter')
  const authors = page.locator('.message-assistant .message-author')
  await expect(authors).toHaveCount(1)
  const first = await authors.nth(0).innerText()

  // Le bonhomme reste au-dessus de la saisie pendant la conversation ; la barre du haut n'en parle pas.
  const chip = page.locator('.composer-peek-button')
  await expect(page.locator('.chat-topbar .responder-chip-button')).toHaveCount(0)
  // Hors projet : l'icône des messages, puis le titre.
  await expect(page.locator('.chat-topbar .topbar-icon')).toBeVisible()
  await chip.click()
  // La liste s'ouvre vers le haut, entière dans la fenêtre.
  const list = page.locator('.composer-peek .responder-popover')
  await expect(list).toBeVisible()
  const box = (await list.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  await page.screenshot({ path: info.outputPath('liste.png') })
  await page.getByRole('option', { name: /Juriste/ }).click()
  await expect(chip.locator('.agent-avatar')).toBeVisible()
  await page.getByPlaceholder(/Posez votre question/).fill('Deuxième question')
  await page.keyboard.press('Enter')
  await expect(authors).toHaveCount(2)
  await expect(authors.nth(0)).toHaveText(first)
  await expect(authors.nth(1)).toHaveText('Juriste')
  await page.screenshot({ path: info.outputPath('changement.png') })
})
