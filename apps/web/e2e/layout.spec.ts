import { expect, test } from '@playwright/test'
import { fakeAgent, mockApi } from './mock-api'

// Parcours : mise en page d'une conversation. Mes messages à droite (bulle),
// l'agent à gauche ; les bases de connaissances hors de la saisie, posées sur
// son bord à droite du bonhomme, sans cacher la dernière réponse.

test('mes messages à droite, l’agent à gauche ; bases au-dessus de la saisie, à droite du bonhomme', async ({ page }, info) => {
  await mockApi(page, { agents: [fakeAgent('Juriste', { mine: true })], answer: Array.from({ length: 30 }, (_, i) => `Ligne ${i + 1}.`).join('\n\n') })
  await page.route('**/api/agents/*/knowledge-bases', (route) => route.fulfill({ json: { bases: [], canManage: true, readySources: 2 } }))
  await page.goto('/')
  const input = page.getByPlaceholder(/Posez votre question/)
  await input.fill('Bonjour')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(1)
  await page.locator('.composer-peek-button').click()
  await page.getByRole('option', { name: /Juriste/ }).click()
  await input.fill('Quelles sont les règles ?')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(2)
  const answer = page.locator('.message-assistant').last()
  await expect(answer).toContainText('Ligne 30')
  await page.waitForTimeout(400)

  // Moi à droite, l'agent à gauche.
  const mine = (await page.locator('.message-user .message-body > p').first().boundingBox())!
  const theirs = (await answer.locator('.message-body').boundingBox())!
  const column = (await page.locator('.messages').boundingBox())!
  // Bord droit de la colonne, moins la place de mon avatar (à droite).
  expect(mine.x + mine.width).toBeGreaterThan(column.x + column.width - 120)
  expect(mine.x).toBeGreaterThan(theirs.x + 40)
  const myAvatar = (await page.locator('.message-user .message-avatar').first().boundingBox())!
  expect(myAvatar.x).toBeGreaterThan(mine.x)

  // Bases : hors de la saisie (au-dessus de son bord), à droite du bonhomme.
  const toggle = page.getByRole('button', { name: /Base de l’agent/ })
  await expect(toggle).toBeVisible()
  const chips = (await page.locator('.composer-knowledge').boundingBox())!
  const composer = (await page.locator('.composer').boundingBox())!
  const peek = (await page.locator('.composer-peek-window').boundingBox())!
  const alien = (await page.locator('.composer-peek-window .agent-avatar').boundingBox())!
  expect(chips.y + chips.height).toBeLessThanOrEqual(composer.y)
  expect(chips.x).toBeGreaterThanOrEqual(alien.x + alien.width - 1)
  // Toujours utilisables : un clic coupe la base de l'agent.
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')

  // La dernière réponse (ses actions) ne passe pas sous les bases.
  await page.locator('.chat-scroll-area').evaluate((element) => element.scrollTo(0, element.scrollHeight))
  await page.waitForTimeout(200)
  const actions = (await answer.locator('.message-actions').boundingBox())!
  expect(actions.y + actions.height).toBeLessThanOrEqual(chips.y)
  // Ni sous le bonhomme : le texte de la réponse finit au-dessus de sa fenêtre.
  const lastLine = (await answer.locator('.message-body p, .message-body li, .markdown p').last().boundingBox())!
  expect(lastLine.y + lastLine.height).toBeLessThanOrEqual(peek.y + 4)
  await page.screenshot({ path: info.outputPath('mise-en-page.png') })
  await page.locator('.chat-scroll-area').evaluate((element) => element.scrollTo(0, 0))
  await page.screenshot({ path: info.outputPath('haut.png') })
})
