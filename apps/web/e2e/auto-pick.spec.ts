import { expect, test } from '@playwright/test'
import { fakeAgent, mockApi } from './mock-api'

// Parcours : choix automatique (« ? »), actif par défaut dans une nouvelle
// conversation. Il est en tête de la liste ; à l'envoi,
// les agents et modèles défilent, se posent sur celui proposé par le serveur,
// et c'est lui qui répond. Entre deux messages, le « ? » transparent revient.

const rh = fakeAgent('RH', { mine: true })
const juriste = fakeAgent('Juriste', { mine: true, color: 'gold' })
const pick = (content: string) =>
  /contrat/i.test(content) ? { kind: 'agent' as const, agentId: (juriste as { id: string }).id } : { kind: 'agent' as const, agentId: (rh as { id: string }).id }

/** Premier message d'une nouvelle conversation : déjà en choix automatique, sans rien régler. */
async function start(page: import('@playwright/test').Page) {
  const input = page.getByPlaceholder(/Posez votre question/)
  await input.fill('Bonjour')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(1)
  // En tête de liste, avant les agents, et déjà sélectionné.
  await page.locator('.composer-peek-button').click()
  await expect(page.getByRole('option').first()).toHaveText(/Choix automatique/)
  await expect(page.getByRole('option', { name: /Choix automatique/ })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  return input
}

test('« ? » : le serveur propose, l’animation se pose dessus, et c’est lui qui répond', async ({ page }) => {
  const mock = await mockApi(page, { agents: [rh, juriste], pick, answer: 'Réponse.' })
  await page.goto('/')
  const input = await start(page)
  // Le premier message est déjà passé par le tirage.
  expect(mock.pickCalls).toEqual(['Bonjour'])
  await expect(page.locator('.message-assistant').first()).toContainText('RH')

  // En attente : le bonhomme transparent au point d'interrogation.
  await expect(page.locator('.composer-peek .auto-ghost')).toBeVisible()

  await input.fill('Ce contrat est-il valable ?')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(2)
  await expect(page.locator('.message-assistant').last()).toContainText('Juriste')
  expect(mock.pickCalls).toEqual(['Bonjour', 'Ce contrat est-il valable ?'])
  // Le choix est enregistré sur la conversation (mêmes contrôles qu'un choix manuel).
  expect(mock.conversationPatches.at(-1)).toEqual({ agentId: (juriste as { id: string }).id, model: null })
  // Réponse finie : le « ? » revient pour le message suivant.
  await expect(page.locator('.composer-peek .auto-ghost')).toBeVisible()

  // Message suivant, autre sujet : autre agent.
  await input.fill('Combien de jours de congés ?')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(3)
  await expect(page.locator('.message-assistant').last()).toContainText('RH')
  // Les réponses précédentes gardent leur auteur.
  await expect(page.locator('.message-assistant').nth(1)).toContainText('Juriste')

  // Choisir un agent à la main coupe le choix automatique.
  await page.locator('.composer-peek-button').click()
  await page.getByRole('option', { name: /Juriste/ }).click()
  await expect(page.locator('.composer-peek .auto-ghost')).toHaveCount(0)
  await input.fill('Encore une question')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(4)
  expect(mock.pickCalls).toHaveLength(3)

  // Nouvelle conversation : de nouveau le « ? » par défaut, malgré le choix manuel d'avant.
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (await menu.isVisible().catch(() => false)) await menu.click()
  await page.getByRole('button', { name: 'Conversations', exact: true }).first().click()
  await page.getByRole('button', { name: 'Nouvelle conversation' }).first().click()
  await input.fill('Un contrat à relire')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant')).toHaveCount(1)
  await expect(page.locator('.message-assistant').last()).toContainText('Juriste')
  expect(mock.pickCalls).toHaveLength(4)
  await expect(page.locator('.composer-peek .auto-ghost')).toBeVisible()
})

test('« ? » : les bonshommes défilent puis se verrouillent sur le choix', async ({ page }, info) => {
  await mockApi(page, { agents: [rh, juriste], pick, answer: 'Réponse.' })
  // Animations actives (le faux serveur les coupe par défaut) ; serveur un peu lent à choisir.
  await page.route('**/api/me/preferences', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { preferences: { locale: 'fr', sendOnEnter: true, reduceMotion: 'off', memory: false, theme: 'dark', instructions: '' } } })
      : route.fallback(),
  )
  await page.route('**/api/conversations/*/pick', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    await route.fallback()
  })
  // Enregistrement du choix un peu lent : l'état verrouillé reste visible le temps de le vérifier.
  await page.route('**/api/conversations/*', async (route) => {
    if (route.request().method() === 'PATCH') await new Promise((resolve) => setTimeout(resolve, 1_500))
    await route.fallback()
  })
  await page.goto('/')
  const input = page.getByPlaceholder(/Posez votre question/)
  await input.waitFor()
  // Journal tenu DANS la page : chaque cran du rouleau, et celui sur lequel il se verrouille.
  await page.evaluate(() => {
    const log: { key: string | null; locked: boolean }[] = []
    ;(window as unknown as { reelLog: typeof log }).reelLog = log
    new MutationObserver(() => {
      const reel = document.querySelector('[data-testid="auto-reel"]')
      if (!reel) return
      const entry = { key: reel.getAttribute('data-key'), locked: reel.classList.contains('auto-reel-locked') }
      const last = log.at(-1)
      if (!last || last.key !== entry.key || last.locked !== entry.locked) log.push(entry)
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-key', 'class'] })
  })
  await input.fill('Ce contrat est-il valable ?')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('auto-reel')).toBeVisible()
  await page.screenshot({ path: info.outputPath('tirage.png') })
  // Tirage lent exprès (serveur simulé à 1,2 s, enregistrement à 1,5 s) : attente plus longue.
  await expect(page.locator('.message-assistant')).toHaveCount(1, { timeout: 15_000 })
  await expect(page.locator('.message-assistant').last()).toContainText('Juriste')

  const log = await page.evaluate(() => (window as unknown as { reelLog: { key: string | null; locked: boolean }[] }).reelLog)
  // Ça a tourné : plusieurs bonshommes différents sont passés…
  expect(new Set(log.map((entry) => entry.key)).size).toBeGreaterThan(1)
  expect(log.length).toBeGreaterThan(8)
  // …puis verrouillé sur le juriste, et sur lui seul.
  const locked = log.filter((entry) => entry.locked)
  expect(locked.length).toBeGreaterThan(0)
  expect(new Set(locked.map((entry) => entry.key))).toEqual(new Set([`agent:${(juriste as { id: string }).id}`]))
  await expect(page.locator('.composer-peek .auto-ghost')).toBeVisible()
  await page.screenshot({ path: info.outputPath('fantome.png') })
})
