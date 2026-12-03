import { expect, test } from '@playwright/test'
import { mockApi } from './mock-api'

// Parcours : dans une conversation de projet, la barre du haut dit où l'on est
// (projet / titre) ; le nom du projet ramène au projet.

test('conversation de projet : projet et titre en haut, le projet se rouvre d’un clic', async ({ page }, info) => {
  await mockApi(page)
  const project = { id: 'p1', name: 'Appel d’offres 2027', icon: null, createdAt: '2026-10-01', updatedAt: '2026-10-01', conversationCount: 1 }
  const conversation = { id: 'c-proj', title: 'Chiffrage du lot 2', agentId: null, model: null, projectId: 'p1', knowledge: { agent: true, project: true }, createdAt: '2026-11-20', updatedAt: '2026-11-20' }
  await page.route('**/api/projects', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { projects: [project] } }) : route.fallback()))
  await page.route('**/api/conversations', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { conversations: [conversation] } }) : route.fallback()))
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()

  // La conversation récente (du projet) s'ouvre au chargement.
  const crumb = page.locator('.chat-topbar .topbar-project')
  await expect(crumb).toContainText('Appel d’offres 2027')
  await expect(crumb.locator('.project-icon')).toBeVisible()
  // Dans un projet, son icône remplace celle des messages.
  await expect(page.locator('.chat-topbar .topbar-icon')).toHaveCount(0)
  await expect(page.locator('.chat-topbar .topbar-current')).toHaveText('Chiffrage du lot 2')
  await page.screenshot({ path: info.outputPath('fil-ariane.png') })

  // Le nom du projet rouvre le projet dans la barre latérale.
  await crumb.click()
  await expect(page.locator('.project-view-head')).toContainText('Appel d’offres 2027')
})

test('« Conversations » depuis un chat de projet : seulement les conversations hors projet, nouvelle conversation hors projet', async ({ page }) => {
  await mockApi(page)
  const project = { id: 'p1', name: 'Appel d’offres 2027', icon: null, createdAt: '2026-10-01', updatedAt: '2026-10-01', conversationCount: 1 }
  const base = { agentId: null, model: null, knowledge: { agent: true, project: true }, createdAt: '2026-11-20' }
  const list = [
    { ...base, id: 'c-proj', title: 'Chiffrage du lot 2', projectId: 'p1', updatedAt: '2026-11-21' },
    { ...base, id: 'c-libre', title: 'Recette de crêpes', projectId: null, updatedAt: '2026-11-20' },
  ]
  const created: unknown[] = []
  await page.route('**/api/projects', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { projects: [project] } }) : route.fallback()))
  await page.route('**/api/conversations', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { conversations: list } })
    created.push(route.request().postDataJSON())
    return route.fallback()
  })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()

  // Dans le chat du projet, on ouvre le projet (fil d'Ariane) : sa conversation seule.
  await page.locator('.chat-topbar .topbar-project').click()
  const sidebar = page.locator('.sidebar')
  await expect(sidebar.locator('.conversation-select', { hasText: 'Chiffrage du lot 2' })).toBeVisible()
  await expect(sidebar.locator('.conversation-select', { hasText: 'Recette de crêpes' })).toHaveCount(0)

  // « Conversations » : hors projet seulement, même si le chat ouvert est celui du projet.
  await sidebar.getByRole('button', { name: 'Conversations', exact: true }).first().click()
  await expect(sidebar.locator('.conversation-select', { hasText: 'Recette de crêpes' })).toBeVisible()
  await expect(sidebar.locator('.conversation-select', { hasText: 'Chiffrage du lot 2' })).toHaveCount(0)

  // Et une nouvelle conversation créée d'ici n'est pas rangée dans le projet.
  await sidebar.getByRole('button', { name: 'Nouvelle conversation' }).first().click()
  await page.getByPlaceholder(/Posez votre question/).fill('Bonjour')
  await page.getByPlaceholder(/Posez votre question/).press('Enter')
  await expect.poll(() => created.length).toBeGreaterThan(0)
  expect(JSON.stringify(created)).not.toContain('p1')
})
