import { expect, test, type Page } from '@playwright/test'
import { fakeAgent, menuAction, mockApi } from './mock-api'

// Parcours : une conversation n'entre dans l'historique qu'au premier message ;
// tous les panneaux suivent le même format (Nouveau…, recherche, sections) ;
// naviguer referme le studio d'agent.

async function open(page: Page, name: string) {
  // Mobile : ouvrir le tiroir s'il est fermé (déjà ouvert, le bouton est sous le voile).
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (!(await page.locator('.sidebar.sidebar-open').count()) && (await menu.isVisible().catch(() => false))) await menu.click()
  await page.getByRole('button', { name, exact: true }).first().click()
}

test('nouvelle conversation : absente de l’historique tant que rien n’est écrit ; pas de doublon vide', async ({ page }) => {
  const api = await mockApi(page)
  await page.goto('/')
  const input = page.getByPlaceholder(/Posez votre question/)
  await input.waitFor()
  await open(page, 'Conversations')
  await page.getByRole('button', { name: 'Nouvelle conversation' }).first().click()
  await open(page, 'Conversations')
  await page.getByRole('button', { name: 'Nouvelle conversation' }).first().click()
  // Deux clics, une seule conversation ouverte (la vide est reprise), et rien dans l'historique.
  expect(api.conversationCreates()).toBe(1)
  await open(page, 'Conversations')
  await expect(page.getByText('Aucune conversation pour le moment.')).toBeVisible()

  await input.fill('Bonjour')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant').first()).toBeVisible()
  await open(page, 'Conversations')
  await expect(page.locator('.conversation-item')).toHaveCount(1)
  expect(api.unknown).toEqual([])
})

test('panneaux au même format : « Nouveau … », recherche, sections', async ({ page }, info) => {
  await mockApi(page, { role: 'admin', agents: [fakeAgent('Support RH', { mine: true })], platformTools: ['mcp'] })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  for (const [panel, action, search] of [
    ['Projets', 'Nouveau projet', 'Rechercher un projet'],
    ['Agents', 'Nouvel agent', 'Rechercher un agent'],
    ['Prompts', 'Nouveau prompt', 'Rechercher un prompt'],
    ['Compétences', 'Nouvelle compétence', 'Rechercher une compétence'],
    ['Connecteurs', 'Nouveau connecteur', 'Chercher un connecteur'],
  ] as const) {
    await open(page, panel)
    await expect(page.getByRole('button', { name: action })).toBeVisible()
    await expect(page.getByRole('textbox', { name: search })).toBeVisible()
    await page.screenshot({ path: info.outputPath(`${panel}.png`) })
  }
  // Recherche dans les prompts : filtre immédiat.
  await open(page, 'Prompts')
  await page.getByRole('textbox', { name: 'Rechercher un prompt' }).fill('zzz')
  await expect(page.getByText('Aucun prompt trouvé.')).toBeVisible()
})

test('projet : liste, page du projet (conversations, bases de connaissances), retour', async ({ page }) => {
  await mockApi(page, { knowledgeBases: [{ id: 'kb-ao', name: 'Appels d’offres' }] })
  await page.route('**/api/projects', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { projects: [{ id: 'p1', name: 'Appel d’offres 2027', createdAt: '2026-10-01', updatedAt: '2026-10-01', conversationCount: 0 }] } })
      : route.fallback(),
  )
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await open(page, 'Projets')
  await page.getByRole('textbox', { name: 'Rechercher un projet' }).fill('offres')
  await page.getByRole('button', { name: 'Appel d’offres 2027', exact: true }).click()
  // Les documents vivent dans la bibliothèque : le projet y rattache des bases.
  const bases = page.getByRole('region', { name: 'Bases de connaissances' })
  await expect(bases).toContainText('Aucune base')
  await bases.getByRole('button', { name: 'Rattacher une base' }).click()
  await bases.getByRole('combobox', { name: 'Rattacher une base' }).selectOption({ label: 'Appels d’offres' })
  await expect(bases.locator('.list-row-wrap', { hasText: 'Appels d’offres' })).toBeVisible()
  await page.getByRole('button', { name: 'Projets', exact: true }).last().click()
  await expect(page.getByRole('button', { name: 'Nouveau projet' })).toBeVisible()
})

test('projets épinglés : comme les conversations, en tête ; gardés au rechargement ; « ⋯ » renomme et supprime', async ({ page }) => {
  await mockApi(page)
  const projects = [
    { id: 'p1', name: 'Appel d’offres 2027', createdAt: '2026-10-01', updatedAt: '2026-10-01', conversationCount: 0 },
    { id: 'p2', name: 'Chantier', createdAt: '2026-10-02', updatedAt: '2026-10-02', conversationCount: 0 },
  ]
  const calls: string[] = []
  await page.route('**/api/projects', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { projects } }) : route.fallback()))
  await page.route('**/api/projects/*', async (route) => {
    const request = route.request()
    const id = request.url().split('/').at(-1)!
    calls.push(`${request.method()}:${id}`)
    if (request.method() === 'DELETE') return route.fulfill({ status: 204 })
    const project = projects.find((item) => item.id === id)!
    Object.assign(project, request.postDataJSON() as object)
    return route.fulfill({ json: { project } })
  })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await open(page, 'Projets')
  const pinned = page.getByRole('region', { name: 'Épinglés' })
  const others = page.getByRole('region', { name: 'PROJETS', exact: true })
  await expect(pinned).toContainText('Aucun projet épinglé.')

  await menuAction(others, 'Chantier', 'Épingler')
  await expect(pinned.getByRole('button', { name: 'Chantier', exact: true })).toBeVisible()
  await expect(others.getByRole('button', { name: 'Chantier', exact: true })).toHaveCount(0)
  // Préférence de ce navigateur : gardée au rechargement.
  await page.reload()
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await open(page, 'Projets')
  await expect(pinned.getByRole('button', { name: 'Chantier', exact: true })).toBeVisible()
  await menuAction(pinned, 'Chantier', 'Désépingler')
  await expect(others.getByRole('button', { name: 'Chantier', exact: true })).toBeVisible()

  // Modifier, puis supprimer (deux clics).
  // Modifier : le formulaire de création, pré-rempli ; enregistré d'un clic.
  await menuAction(others, 'Chantier', 'Modifier')
  const form = page.getByRole('form', { name: 'Modifier le projet' })
  await form.getByRole('textbox', { name: 'Nom du projet' }).fill('Chantier Nord')
  await form.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect.poll(() => calls).toContain('PATCH:p2')
  await menuAction(others, 'Appel d’offres 2027', 'Supprimer', { confirm: true })
  await expect.poll(() => calls).toContain('DELETE:p1')
})

test('studio d’agent ouvert : aller dans Conversations le referme', async ({ page }) => {
  await mockApi(page, { agents: [fakeAgent('Juriste', { mine: true })] })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await open(page, 'Agents')
  await menuAction(page, 'Juriste', 'Modifier')
  await expect(page.getByRole('form', { name: 'Modifier l’agent' })).toBeVisible()
  await open(page, 'Agents')
  await expect(page.getByRole('form', { name: 'Modifier l’agent' })).toHaveCount(0)
  await menuAction(page, 'Juriste', 'Modifier')
  await open(page, 'Conversations')
  await expect(page.getByRole('form', { name: 'Modifier l’agent' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Nouvelle conversation' }).first()).toBeVisible()
})

test('même gabarit partout : le bouton « Nouveau » et la recherche à la même hauteur dans chaque panneau', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Mesure sur bureau')
  await mockApi(page, {})
  await page.goto('/')
  const positions: Record<string, number | undefined> = {}
  for (const name of ['Conversations', 'Projets', 'Agents', 'Connaissances', 'Prompts', 'Compétences', 'Connecteurs']) {
    await page.getByRole('button', { name, exact: true }).first().click()
    await expect(page.locator('.sidebar .search-box').first()).toBeVisible()
    positions[name] = (await page.locator('.sidebar .search-box').first().boundingBox())?.y
  }
  expect(new Set(Object.values(positions)).size, JSON.stringify(positions)).toBe(1)
})
