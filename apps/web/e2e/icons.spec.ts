import { expect, test, type Page } from '@playwright/test'
import { menuAction, mockApi } from './mock-api'

// Parcours : une photo comme icône d'une base de connaissances ou d'un
// connecteur. Choisie dans la fiche, recadrée et réencodée par le navigateur,
// visible dans la liste ; retirée d'un clic. Un membre la voit sans pouvoir la changer.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

async function openPanel(page: Page, name: string) {
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (!(await page.locator('.sidebar.sidebar-open').count()) && (await menu.isVisible().catch(() => false))) await menu.click()
  await page.getByRole('button', { name, exact: true }).first().click()
}

test('base de connaissances : photo choisie sur la tuile, découpée dans le livre, visible dans la base, retirée', async ({ page }, info) => {
  const api = await mockApi(page, { knowledgeBases: [{ id: 'kb-rh', name: 'Politiques RH' }] })
  await page.goto('/')
  await openPanel(page, 'Connaissances')
  const tile = page.locator('.grid-tile-wrap', { hasText: 'Politiques RH' })
  // Sans photo : le livre seul.
  await expect(tile.locator('.base-icon')).toBeVisible()
  await expect(tile.locator('.base-icon image')).toHaveCount(0)

  // « ⋯ » de la tuile › Modifier : le formulaire de création, pré-rempli.
  await menuAction(tile, 'Politiques RH', 'Modifier')
  const form = page.getByRole('form', { name: 'Modifier la base' })
  await expect(form.getByRole('textbox', { name: 'Nom de la base' })).toHaveValue('Politiques RH')
  const chooser = page.waitForEvent('filechooser')
  await form.getByRole('button', { name: 'Choisir une photo' }).first().click()
  await (await chooser).setFiles({ name: 'equipe.png', mimeType: 'image/png', buffer: PNG })
  await expect(form.locator('.creation-photo img')).toHaveAttribute('src', /^data:image\/(webp|jpeg);base64,/)
  // Rien n'est envoyé avant « Enregistrer ».
  expect(api.kbCalls.some((call) => call.startsWith('update:'))).toBe(false)
  await form.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(form).toHaveCount(0)
  // Réencodée dans le navigateur : jamais le fichier d'origine ; seulement ce qui a changé.
  await expect(tile.locator('.base-icon image')).toHaveAttribute('href', /^data:image\/(webp|jpeg);base64,/)
  const sent = api.kbCalls.find((call) => call.startsWith('update:') && call.includes('"icon"'))
  expect(sent).not.toContain('"name"')
  expect(sent).toMatch(/data:image\/(webp|jpeg)/)
  expect(sent).not.toContain(PNG.toString('base64').slice(0, 40))
  await page.screenshot({ path: info.outputPath('base-photo.png') })

  await tile.getByRole('button', { name: 'Politiques RH', exact: true }).click()
  await expect(page.locator('.project-view-head .base-icon image')).toHaveCount(1)
  await page.getByRole('button', { name: 'Bases de connaissances' }).click()
  await menuAction(tile, 'Politiques RH', 'Modifier')
  await form.getByRole('button', { name: 'Retirer la photo' }).click()
  await form.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(tile.locator('.base-icon image')).toHaveCount(0)
  expect(api.kbCalls.at(-1)).toBe('update:{"icon":null}')
})

test('base partagée en lecture : son « ⋯ » ouvre, sans photo ni modification', async ({ page }) => {
  await mockApi(page, { knowledgeBases: [{ id: 'kb-lu', name: 'Procédures DSI', access: 'view', mine: false }] })
  await page.goto('/')
  await openPanel(page, 'Connaissances')
  const tile = page.locator('.grid-tile-wrap', { hasText: 'Procédures DSI' })
  await tile.hover()
  await tile.getByRole('button', { name: "Plus d'actions : Procédures DSI" }).click()
  const menu = page.getByRole('menu', { name: "Plus d'actions : Procédures DSI" })
  await expect(menu.getByRole('menuitem')).toHaveText(['Ouvrir'])
  await menu.getByRole('menuitem', { name: 'Ouvrir' }).click()
  await expect(page.getByText('Tu consultes cette base')).toBeVisible()
})

test('« ⋯ » d’une tuile : au premier plan, à droite du bouton ; ouvrir et supprimer un connecteur', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'admin', platformTools: ['mcp'] })
  api.mcpServers.push({ id: 'mcp-intra', name: 'Intranet', status: 'approved', auth: 'token', kind: 'mcp', url: 'https://intranet.example/mcp', tools: [{ name: 'search', title: null, access: 'read' }] })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  const added = page.getByRole('region', { name: "Connecteurs de l'organisation" })
  const button = added.getByRole('button', { name: "Plus d'actions : Intranet" })
  await added.locator('.grid-tile-wrap', { hasText: 'Intranet' }).hover()
  await button.click()
  const menu = page.getByRole('menu', { name: "Plus d'actions : Intranet" })
  await expect(menu.getByRole('menuitem')).toHaveText(['Ouvrir', 'Modifier', 'Supprimer'])
  // Rendu au niveau de la page : jamais coupé par le panneau qui défile.
  expect(await menu.evaluate((node) => node.parentElement === document.body)).toBe(true)
  const from = (await button.boundingBox())!
  const box = (await menu.boundingBox())!
  const viewport = page.viewportSize()!
  // À droite du bouton (à gauche seulement s'il n'y a pas la place), toujours dans l'écran.
  if (from.x + from.width + box.width + 14 <= viewport.width) expect(box.x).toBeGreaterThanOrEqual(from.x + from.width)
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
  await page.screenshot({ path: info.outputPath('menu-tuile.png') })

  await menu.getByRole('menuitem', { name: 'Ouvrir' }).click()
  await expect(page.getByRole('region', { name: 'Intranet', exact: true })).toBeVisible()
  await page.getByRole('region', { name: 'Intranet', exact: true }).getByRole('button', { name: 'Connecteurs', exact: true }).click()
  await menuAction(added, 'Intranet', 'Supprimer', { confirm: true })
  await expect(added.getByRole('button', { name: /Intranet/ })).toHaveCount(0)
  expect(api.mcpServers).toHaveLength(0)
})

test('connecteur : un administrateur choisit sa photo, visible dans la liste', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'admin', platformTools: ['mcp'] })
  api.mcpServers.push({ id: 'mcp-intra', name: 'Intranet', status: 'approved', auth: 'token', kind: 'mcp', url: 'https://intranet.example/mcp', tools: [{ name: 'search', title: null, access: 'read' }] })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  const added = page.getByRole('region', { name: "Connecteurs de l'organisation" })
  // Sans photo : l'initiale.
  await expect(added.locator('.connector-logo svg').first()).toBeVisible()
  await added.getByRole('button', { name: /Intranet/ }).first().click()

  const card = page.getByRole('region', { name: 'Intranet', exact: true })
  // « ⋯ » de la fiche, en haut à droite › Modifier : photo et nom, pré-remplis.
  await menuAction(card, 'Intranet', 'Modifier')
  const form = page.getByRole('form', { name: 'Modifier le connecteur' })
  await expect(form.getByRole('textbox', { name: 'Nom' })).toHaveValue('Intranet')
  const chooser = page.waitForEvent('filechooser')
  await form.getByRole('button', { name: 'Choisir une photo' }).first().click()
  await (await chooser).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG })
  await form.getByRole('textbox', { name: 'Nom' }).fill('Intranet RH')
  await form.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  const renamed = page.getByRole('region', { name: 'Intranet RH', exact: true })
  await expect(renamed.locator('.connector-detail-head .connector-logo img')).toHaveAttribute('src', /^data:image\/(webp|jpeg);base64,/)
  expect(api.mcpServers[0]?.icon).toMatch(/^data:image\/(webp|jpeg);base64,/)
  expect(api.mcpServers[0]?.name).toBe('Intranet RH')
  await page.screenshot({ path: info.outputPath('connecteur-photo.png') })

  await renamed.getByRole('button', { name: 'Connecteurs' }).click()
  await expect(added.locator('.connector-logo img')).toBeVisible()
})

test('connecteur vu par un membre : la photo, sans bouton pour la changer', async ({ page }) => {
  const api = await mockApi(page, { role: 'member', platformTools: ['mcp'] })
  const icon = `data:image/png;base64,${PNG.toString('base64')}`
  api.mcpServers.push({ id: 'mcp-intra', name: 'Intranet', status: 'approved', auth: 'token', kind: 'mcp', url: 'https://intranet.example/mcp', tools: [{ name: 'search', title: null, access: 'read' }], icon })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  const added = page.getByRole('region', { name: "Connecteurs de l'organisation" })
  await expect(added.locator('.connector-logo img')).toHaveAttribute('src', icon)
  await added.getByRole('button', { name: /Intranet/ }).first().click()
  const card = page.getByRole('region', { name: 'Intranet', exact: true })
  await expect(card.locator('.connector-logo img')).toBeVisible()
  await expect(card.getByRole('button', { name: "Plus d'actions : Intranet" })).toHaveCount(0)
})

test('projets en grille : dossier par défaut, photo choisie sur la tuile, visible dans le projet', async ({ page }, info) => {
  await mockApi(page)
  const project = { id: 'p1', name: 'Appel d’offres 2027', icon: null as string | null, createdAt: '2026-10-01', updatedAt: '2026-10-01', conversationCount: 0 }
  const sent: unknown[] = []
  await page.route('**/api/projects', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { projects: [project] } }) : route.fallback()))
  await page.route('**/api/projects/p1/icon', async (route) => {
    const body = route.request().postDataJSON() as { icon: string | null }
    sent.push(body)
    project.icon = body.icon
    await route.fulfill({ json: { project } })
  })
  await page.goto('/')
  await openPanel(page, 'Projets')

  const tile = page.locator('.grid-tile-wrap', { hasText: 'Appel d’offres 2027' })
  // Sans photo : le dossier, sans fond ; pas de compteur, juste le nom.
  await expect(tile.locator('.project-icon')).toBeVisible()
  await expect(tile.locator('.project-icon image')).toHaveCount(0)
  await expect(tile).not.toContainText('conversation')
  // « ⋯ » de la tuile › Modifier : le formulaire de création, pré-rempli.
  await menuAction(tile, 'Appel d’offres 2027', 'Modifier')
  const form = page.getByRole('form', { name: 'Modifier le projet' })
  await expect(form.getByRole('textbox', { name: 'Nom du projet' })).toHaveValue('Appel d’offres 2027')
  const chooser = page.waitForEvent('filechooser')
  await form.getByRole('button', { name: 'Choisir une photo' }).first().click()
  await (await chooser).setFiles({ name: 'chantier.png', mimeType: 'image/png', buffer: PNG })
  await form.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  // Réencodée dans le navigateur : jamais le fichier d'origine.
  await expect(tile.locator('.project-icon image')).toHaveAttribute('href', /^data:image\/(webp|jpeg);base64,/)
  expect(JSON.stringify(sent[0])).not.toContain(PNG.toString('base64').slice(0, 40))
  await page.screenshot({ path: info.outputPath('projets-grille.png') })

  // La tuile ouvre le projet ; la photo y figure aussi.
  await tile.getByRole('button', { name: 'Appel d’offres 2027', exact: true }).click()
  await expect(page.locator('.project-view-head .project-icon image')).toHaveCount(1)
  // Retirer la photo : retour au dossier.
  await page.getByRole('button', { name: 'Projets', exact: true }).last().click()
  await menuAction(tile, 'Appel d’offres 2027', 'Modifier')
  await form.getByRole('button', { name: 'Retirer la photo' }).click()
  await form.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(tile.locator('.project-icon image')).toHaveCount(0)
  expect(sent.at(-1)).toEqual({ icon: null })
})

test('projets et bases : bascule grille / liste détaillée, comme les agents, retenue', async ({ page }) => {
  await mockApi(page, { knowledgeBases: [{ id: 'kb-rh', name: 'Politiques RH' }] })
  await page.route('**/api/projects', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { projects: [{ id: 'p1', name: 'Chantier', icon: null, createdAt: '2026-10-01', updatedAt: '2026-10-01', conversationCount: 0 }] } })
      : route.fallback(),
  )
  await page.goto('/')
  await openPanel(page, 'Projets')
  // Grille par défaut : le nom seul.
  await expect(page.locator('.grid-tile-wrap', { hasText: 'Chantier' })).toBeVisible()
  await page.getByRole('button', { name: 'Afficher en liste détaillée' }).click()
  // Liste détaillée : le nombre de conversations sous le nom.
  await expect(page.locator('.list-row-wrap', { hasText: 'Chantier' })).toContainText('0 conversations')
  await expect(page.locator('.list-row-wrap', { hasText: 'Chantier' }).locator('.project-icon')).toBeVisible()

  await openPanel(page, 'Connaissances')
  await expect(page.locator('.grid-tile-wrap', { hasText: 'Politiques RH' })).toBeVisible()
  await page.getByRole('button', { name: 'Afficher en liste détaillée' }).click()
  await expect(page.locator('.list-row-wrap', { hasText: 'Politiques RH' })).toContainText('document')

  // Le choix est retenu au rechargement.
  await page.reload()
  await openPanel(page, 'Projets')
  await expect(page.locator('.list-row-wrap', { hasText: 'Chantier' })).toBeVisible()
})
