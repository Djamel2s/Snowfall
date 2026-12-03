import { expect, test } from '@playwright/test'
import { fakeAgent, menuAction, mockApi } from './mock-api'

// Parcours : les agents, présentés comme l'historique des conversations
// (sections, recherche), dupliquer, démarrer une conversation.

const agents = [
  fakeAgent('Juriste', { mine: true, tools: ['search_knowledge', 'web_search'], color: 'lavender' }),
  fakeAgent('Analyste données', { mine: true, tools: ['code_interpreter'], color: 'mint' }),
  { ...fakeAgent('Support RH', { tools: ['search_knowledge'], color: 'coral' }), rating: { up: 23, total: 26 } },
  fakeAgent('Veille concurrentielle et marchés', { tools: ['web_search', 'mcp'], color: 'gold' }),
]

async function openAgents(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (await menu.isVisible().catch(() => false)) await menu.click()
  await page.getByRole('button', { name: 'Agents', exact: true }).first().click()
}

test('agents : les miens, ceux partagés avec moi, une recherche ; taux de 👍 sur la ligne', async ({ page }, info) => {
  const api = await mockApi(page, { agents })
  await openAgents(page)
  const mine = page.getByRole('region', { name: 'Mes agents' })
  const shared = page.getByRole('region', { name: 'Partagés avec moi' })
  // En grille par défaut : une tuile par agent, le modèle dans l'infobulle.
  await expect(mine.locator('.grid-tile')).toHaveCount(2)
  await expect(mine.getByRole('button', { name: 'Juriste', exact: true })).toHaveAttribute('title', /mistral-small/)
  await page.screenshot({ path: info.outputPath('agents-grille.png') })

  // En liste détaillée (choix gardé) : nom, modèle et taux de 👍 sur chaque ligne.
  await mine.getByRole('button', { name: 'Afficher en liste détaillée' }).click()
  await expect(mine.locator('.list-row')).toHaveCount(2)
  await expect(mine.getByRole('listitem')).toHaveCount(2)
  await expect(shared.getByRole('listitem')).toHaveCount(2)
  await expect(mine.getByRole('listitem').first()).toContainText('Juriste')
  await expect(mine.getByRole('listitem').first()).toContainText('mistral-small')
  // Taux de réponses utiles : seulement l'agent noté (5 avis au moins côté serveur).
  await expect(page.locator('.list-row-chip', { hasText: '%' })).toHaveCount(1)
  await expect(shared.getByRole('listitem').filter({ hasText: 'Support RH' })).toContainText('88 %')
  await page.screenshot({ path: info.outputPath('agents.png') })

  await page.getByRole('textbox', { name: 'Rechercher un agent' }).fill('veille')
  await expect(mine).toContainText('Aucun agent trouvé.')
  await expect(shared.getByRole('listitem')).toHaveCount(1)
  await expect(shared).toContainText('Veille concurrentielle')
  // Le catalogue est filtré aussi : aucun modèle ne parle de veille.
  await expect(page.getByRole('region', { name: 'Catalogue' })).toHaveCount(0)
  expect(api.unknown).toEqual([])
})

test('dupliquer l’agent d’un collègue : copie modifiable, ouverte dans le studio', async ({ page }) => {
  await mockApi(page, { agents })
  await openAgents(page)
  const created = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/agents'))
  await menuAction(page, 'Support RH', 'Dupliquer')
  const body = (await created).postDataJSON() as { name: string; instructions: string; tools: string[] }
  expect(body).toMatchObject({ name: 'Support RH (copie)', instructions: 'Tu es Support RH.', tools: ['search_knowledge'] })
  await expect(page.getByLabel(/Nom/).first()).toHaveValue('Support RH (copie)')
})

test('cliquer un agent démarre une conversation avec lui', async ({ page }) => {
  await mockApi(page, { agents })
  await openAgents(page)
  const created = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/conversations'))
  await page.getByRole('region', { name: 'Mes agents' }).getByRole('button', { name: /^Juriste/ }).click()
  expect(((await created).postDataJSON() as { agentId: string }).agentId).toBe('agent-juriste')
})

test('studio : réglages des réponses enregistrés avec l’agent', async ({ page }, info) => {
  await mockApi(page, { agents })
  await openAgents(page)
  await menuAction(page, 'Juriste', 'Modifier')
  const answers = page.getByRole('group', { name: 'Réponses' })
  await answers.getByRole('radio', { name: 'Précise' }).click()
  await answers.getByRole('radio', { name: 'Concise' }).click()
  await page.screenshot({ path: info.outputPath('studio.png') })
  const saved = page.waitForRequest((request) => request.method() === 'PUT' && request.url().includes('/api/agents/'))
  await page.getByRole('button', { name: /Enregistrer/ }).first().click()
  expect(((await saved).postDataJSON() as { parameters: unknown }).parameters).toEqual({ creativity: 'precise', length: 'concise' })
})

test('studio : son équipe — « + » ajoute un agent de la liste, l’outil suit', async ({ page }) => {
  await mockApi(page, { agents, orgTools: ['search_knowledge', 'save_to_knowledge', 'delegate'] })
  await openAgents(page)
  await menuAction(page, 'Juriste', 'Modifier')
  const team = page.getByRole('region', { name: 'Son équipe' })
  await team.getByRole('button', { name: "Ajouter un agent à l'équipe" }).click()
  const choose = team.getByRole('combobox', { name: "Ajouter un agent à l'équipe" })
  // Un agent ne se consulte pas lui-même.
  await expect(choose.locator('option', { hasText: 'Juriste' })).toHaveCount(0)
  await choose.selectOption({ label: 'Support RH' })
  await expect(team.getByRole('list').getByText('Support RH')).toBeVisible()
  // Retiré puis remis : « ⋯ » de la ligne.
  await menuAction(team, 'Support RH', "Retirer de l'équipe")
  await expect(team.getByRole('list')).toHaveCount(0)
  await team.getByRole('button', { name: "Ajouter un agent à l'équipe" }).click()
  await team.getByRole('combobox', { name: "Ajouter un agent à l'équipe" }).selectOption({ label: 'Support RH' })
  const saved = page.waitForRequest((request) => request.method() === 'PUT' && request.url().includes('/api/agents/'))
  await page.getByRole('button', { name: /Enregistrer/ }).first().click()
  const body = (await saved).postDataJSON() as { tools: string[]; delegates: string[] }
  expect(body.tools).toContain('delegate')
  expect(body.delegates).toEqual(['agent-supportrh'])
})

test('studio : connecteurs en logos qu’on allume, puis ce que l’agent peut faire ; écritures signalées', async ({ page }, info) => {
  await mockApi(page, { agents, mcpOAuth: true, orgTools: ['search_knowledge', 'save_to_knowledge', 'web_search', 'mcp'], platformTools: ['search_knowledge', 'save_to_knowledge', 'web_search', 'mcp'] })
  await openAgents(page)
  await menuAction(page, 'Juriste', 'Modifier')
  const studio = page.getByRole('form', { name: 'Modifier l’agent' })
  // Ordre des sections : connecteurs, compétences, bases, puis ce qu'il sait faire.
  // Relu jusqu'à ce qu'il soit juste : une lecture unique pouvait tomber avant la réponse du serveur.
  const order = () => studio.locator(':scope > section').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')).slice(0, 4))
  await expect.poll(order).toEqual(['Connecteurs', 'Compétences', 'Bases de connaissances', "Ce que l'agent peut faire"])

  const can = page.getByRole('region', { name: "Ce que l'agent peut faire" })
  const builtIn = can.getByRole('group', { name: 'Capacités' })
  await expect(builtIn.getByRole('switch', { name: 'Chercher dans ses documents' })).toBeChecked()
  await expect(builtIn.getByRole('switch', { name: 'Chercher sur le web' })).toBeChecked()
  // Écrire demande l'accord : c'est dit sur la ligne même.
  await expect(builtIn.locator('label', { hasText: 'Enrichir ses documents' })).toContainText("Vous demande avant d'agir")
  // Connecteur : son logo, un clic l'allume (sans activer d'abord un outil « Connecteurs »).
  const connectors = studio.getByRole('group', { name: 'Connecteurs' })
  const jira = connectors.getByRole('button', { name: 'Jira' })
  await expect(jira).toHaveAttribute('aria-pressed', 'false')
  await jira.click()
  await expect(jira).toHaveAttribute('aria-pressed', 'true')
  await builtIn.getByRole('switch', { name: 'Chercher sur le web' }).uncheck()
  await expect(can.getByText('1 activé(s)')).toBeVisible()
  await connectors.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('capacites.png') })
  const saved = page.waitForRequest((request) => request.method() === 'PUT' && request.url().includes('/api/agents/'))
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  const body = (await saved).postDataJSON() as { tools: string[]; mcpServers: string[] }
  expect(body.tools).toEqual(['search_knowledge', 'mcp'])
  expect(body.mcpServers).toEqual(['mcp-1'])
})

test('studio : avant la réponse du serveur, aucune section que l’organisation interdit (pas même un instant)', async ({ page }) => {
  // L'organisation n'autorise pas la délégation : « Son équipe » ne doit jamais s'afficher.
  await mockApi(page, { agents, orgTools: ['search_knowledge', 'web_search'], platformTools: ['search_knowledge', 'web_search', 'delegate'] })
  let hold = false
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/organization', async (route) => {
    if (hold && route.request().method() === 'GET') await gate
    await route.fallback()
  })
  await openAgents(page)
  hold = true
  await menuAction(page, 'Juriste', 'Modifier')
  const studio = page.getByRole('form', { name: 'Modifier l’agent' })
  await expect(studio).toBeVisible()
  // Réglages de l'organisation en attente : ni équipe, ni capacités supposées.
  await expect(studio.getByRole('region', { name: 'Son équipe' })).toHaveCount(0)
  await expect(studio.getByRole('region', { name: "Ce que l'agent peut faire" })).toHaveCount(0)
  release()
  await expect(studio.getByRole('region', { name: "Ce que l'agent peut faire" })).toBeVisible()
  await expect(studio.getByRole('region', { name: 'Son équipe' })).toHaveCount(0)
})

test('studio : réglages de l’organisation illisibles, les capacités restent proposées (le serveur filtre à l’enregistrement)', async ({ page }) => {
  await mockApi(page, { agents })
  let fail = false
  await page.route('**/api/organization', async (route) => {
    if (fail && route.request().method() === 'GET') return route.fulfill({ status: 500, json: { error: 'unavailable' } })
    await route.fallback()
  })
  await openAgents(page)
  fail = true
  await menuAction(page, 'Juriste', 'Modifier')
  await expect(page.getByRole('region', { name: "Ce que l'agent peut faire" })).toBeVisible()
})

test('studio : supprimer l’agent depuis « ⋯ », en deux clics', async ({ page }) => {
  await mockApi(page, { agents })
  await openAgents(page)
  await menuAction(page, 'Juriste', 'Modifier')
  const studio = page.getByRole('form', { name: 'Modifier l’agent' })
  const removed = page.waitForRequest((request) => request.method() === 'DELETE' && request.url().includes('/api/agents/'))
  await menuAction(studio, 'Juriste', 'Supprimer', { confirm: true })
  await removed
  await expect(studio).toHaveCount(0)
})

test('agents : « ⋯ » complet ; supprimer le mien, pas celui d’un collègue', async ({ page }) => {
  await mockApi(page, { agents })
  await openAgents(page)
  // Celui d'un collègue : discuter, dupliquer… mais pas supprimer.
  await page.getByRole('button', { name: "Plus d'actions : Support RH", exact: true }).click()
  const other = page.getByRole('menu', { name: "Plus d'actions : Support RH" })
  await expect(other.getByRole('menuitem', { name: 'Nouvelle conversation' })).toBeVisible()
  await expect(other.getByRole('menuitem', { name: 'Supprimer' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(other).toHaveCount(0)

  const removed = page.waitForRequest((request) => request.method() === 'DELETE' && request.url().endsWith('/api/agents/agent-juriste'))
  await menuAction(page, 'Juriste', 'Supprimer', { confirm: true })
  await removed
  await expect(page.getByRole('button', { name: 'Juriste', exact: true })).toHaveCount(0)
})

test('studio : « Enregistrer et tester » ouvre une conversation avec l’agent', async ({ page }) => {
  await mockApi(page, { agents })
  await openAgents(page)
  await menuAction(page, 'Juriste', 'Modifier')
  const saved = page.waitForRequest((request) => request.method() === 'PUT' && request.url().includes('/api/agents/'))
  const created = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/conversations'))
  await page.getByRole('button', { name: 'Enregistrer et tester' }).click()
  await saved
  expect(((await created).postDataJSON() as { agentId: string }).agentId).toBe('agent-juriste')
  await expect(page.getByRole('form', { name: 'Modifier l’agent' })).toHaveCount(0)
})
