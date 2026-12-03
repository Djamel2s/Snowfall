import { expect, test, type Page } from '@playwright/test'
import { fakeAgent, menuAction, mockApi } from './mock-api'

// Parcours : connecteurs dans la barre latérale. Une liste, une fiche par
// connecteur, une action principale à la fois : ajouter → se connecter →
// choisir les outils → prêt. Plus l'import d'une compétence zippée.

async function openPanel(page: Page, name: string) {
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (await menu.isVisible().catch(() => false)) await menu.click()
  await page.getByRole('button', { name, exact: true }).first().click()
}

test('administrateur : Notion du catalogue → connexion → retour sur sa fiche → lecture seule → prêt', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'admin', platformTools: ['mcp'] })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  // Rien d'ajouté ; le catalogue est juste en dessous, dans la même liste.
  await expect(page.getByRole('region', { name: "Connecteurs de l'organisation" })).toContainText('Aucun connecteur')
  const catalog = page.getByRole('region', { name: 'Catalogue' })
  await expect(catalog.getByRole('button', { name: /Gmail/ })).toBeVisible()
  expect(await catalog.getByRole('listitem').count()).toBeGreaterThanOrEqual(50)
  await page.screenshot({ path: info.outputPath('catalogue.png') })

  await page.getByRole('textbox', { name: 'Chercher un connecteur' }).fill('notion')
  await expect(catalog.getByRole('listitem')).toHaveCount(1)
  await catalog.getByRole('button', { name: /Notion/ }).click()
  const entry = page.getByRole('region', { name: 'Notion', exact: true })
  await expect(entry.getByText(/Vous vous connecterez avec votre compte/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('fiche-catalogue.png') })

  // Un bouton : l'ajout enchaîne sur la connexion chez l'éditeur, puis le retour rouvre la fiche.
  await entry.getByRole('button', { name: 'Ajouter et se connecter' }).click()
  await expect.poll(() => api.catalogAdds).toEqual([{ id: 'notion' }])
  // Redirection et rechargement complet de l'application : plus long sous charge.
  await expect.poll(() => api.oauthCallbacks.length, { timeout: 15_000 }).toBe(1)
  await expect(page).toHaveURL(/\/$/)
  const card = page.getByRole('region', { name: 'Notion', exact: true })
  const steps = card.getByRole('list', { name: 'Étapes' })
  await expect(steps.locator('li.done')).toHaveCount(2)
  await expect(steps.locator('[aria-current="step"]')).toHaveText(/Outils/)

  // Outils lus d'eux-mêmes ; lecture seule proposée par défaut.
  await expect(card.getByRole('radio', { name: /Lecture seule/ })).toHaveAttribute('aria-checked', 'true')
  // Ce qui sera approuvé reste visible ; l'outil « lecture » au nom de suppression est écarté et signalé.
  const included = card.locator('.tool-included')
  await expect(included.locator('li')).toHaveText(['Rechercher', 'Lire une page'])
  await expect(included).toContainText('1 outil(s) annoncé(s) en lecture mais au nom de modification')
  await page.screenshot({ path: info.outputPath('choix-outils.png') })
  await card.getByRole('button', { name: 'Activer (2 outil(s))' }).click()
  await expect.poll(() => api.approveCalls).toEqual([{ id: expect.any(String), tools: [{ name: 'search', access: 'read' }, { name: 'fetch', access: 'read' }] }])
  await expect(card.getByText('Prêt : connecté avec votre compte.')).toBeVisible()
  await expect(steps.locator('li.done')).toHaveCount(4)
  await page.screenshot({ path: info.outputPath('pret.png') })

  // Retour à la liste : la puce dit où il en est.
  await card.getByRole('button', { name: 'Connecteurs', exact: true }).click()
  // Mes connecteurs : la photo et le nom en grand, l'état en pastille.
  await expect(page.getByRole('button', { name: 'Ouvrir Notion' }).getByRole('img', { name: 'Prêt' })).toBeVisible()
  expect(api.emptyJsonBodies).toEqual([])
})

test('administrateur : outils au choix, détail lisible, écriture marquée', async ({ page }) => {
  const api = await mockApi(page, { role: 'admin', platformTools: ['mcp'] })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  await page.getByRole('textbox', { name: 'Chercher un connecteur' }).fill('notion')
  await page.getByRole('region', { name: 'Catalogue' }).getByRole('button', { name: /Notion/ }).click()
  await page.getByRole('button', { name: 'Ajouter et se connecter' }).click()
  const card = page.getByRole('region', { name: 'Notion', exact: true })
  await card.getByRole('radio', { name: /Personnalisé/ }).click()
  await card.getByRole('button', { name: 'Détails de Créer une page' }).click()
  await expect(card.getByText('Crée une page.')).toBeVisible()
  await expect(card.getByText('title', { exact: true })).toBeVisible()
  await card.getByRole('checkbox', { name: 'Créer une page' }).check()
  await expect(card.getByRole('combobox', { name: 'Droit de Créer une page' })).toHaveValue('write')
  await card.getByRole('checkbox', { name: 'Lire une page' }).uncheck()
  // L'outil piégé : signalé, et proposé en écriture (donc soumis à l'accord) s'il est coché.
  const trap = card.locator('li', { has: page.getByRole('checkbox', { name: 'Supprimer une page' }) })
  await expect(trap).toContainText('son nom suggère une modification')
  await expect(card.getByRole('combobox', { name: 'Droit de Supprimer une page' })).toHaveValue('write')
  await card.getByRole('button', { name: 'Activer (2 outil(s))' }).click()
  await expect.poll(() => api.approveCalls[0]?.tools).toEqual([{ name: 'search', access: 'read' }, { name: 'create_page', access: 'write' }])
})

test('administrateur : SharePoint demande le tenant et l’application OAuth, préversion signalée', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'admin', platformTools: ['mcp'] })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  const catalog = page.getByRole('region', { name: 'Catalogue' })
  // Catalogue en grille, sans filtres : la recherche trouve le connecteur.
  await page.getByRole('textbox', { name: 'Chercher un connecteur' }).fill('SharePoint')
  await catalog.getByRole('button', { name: /SharePoint et OneDrive/ }).click()
  const entry = page.getByRole('region', { name: 'SharePoint et OneDrive' })
  await expect(entry.getByText(/Préversion de l'éditeur/)).toBeVisible()
  await expect(entry.getByText(/Créez d'abord une application OAuth/)).toBeVisible()
  await entry.getByRole('textbox', { name: 'Identifiant du tenant Microsoft (GUID)' }).fill('11111111-2222-3333-4444-555555555555')
  await entry.getByRole('textbox', { name: 'Identifiant client OAuth', exact: true }).fill('app-entra')
  await page.screenshot({ path: info.outputPath('microsoft.png') })
  await entry.getByRole('button', { name: 'Ajouter et se connecter' }).click()
  await expect.poll(() => api.catalogAdds).toEqual([{ id: 'sharepoint-onedrive', tenant: '11111111-2222-3333-4444-555555555555', clientId: 'app-entra' }])
})

test('membre : connecteurs prêts seulement, connexion depuis la fiche, pas de catalogue', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'member', mcpOAuth: true })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  const mine = page.getByRole('region', { name: "Connecteurs de l'organisation" })
  await expect(mine.locator('.connector-logo svg path')).toHaveCount(1)
  await expect(page.getByRole('tab')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Catalogue' })).toHaveCount(0)
  const tile = mine.getByRole('button', { name: 'Ouvrir Jira' })
  await expect(tile.getByRole('img', { name: 'À connecter' })).toBeVisible()
  await tile.click()

  const card = page.getByRole('region', { name: 'Jira', exact: true })
  // Pas d'étapes d'administration pour un membre : une phrase, un bouton.
  await expect(card.getByRole('list', { name: 'Étapes' })).toHaveCount(0)
  await card.getByRole('button', { name: 'Se connecter à Jira' }).click()
  await expect.poll(() => api.oauthCallbacks, { timeout: 15_000 }).toEqual([{ state: 'S'.repeat(43), code: 'code-42' }])
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('status').filter({ hasText: 'Connecté à Jira.' })).toBeVisible()
  const after = page.getByRole('region', { name: 'Jira', exact: true })
  await expect(after.getByText('Prêt : connecté avec votre compte.')).toBeVisible()
  await page.screenshot({ path: info.outputPath('membre-connecte.png') })
  await after.getByRole('button', { name: 'Déconnecter Jira' }).click()
  await expect(after.getByRole('button', { name: 'Se connecter à Jira' })).toBeVisible()
})

test('compétence importée depuis un .zip : fichiers et script Python repris, autres scripts signalés', async ({ page }) => {
  const api = await mockApi(page, { agents: [fakeAgent('Juriste', { mine: true })] })
  await page.goto('/')
  await openPanel(page, 'Compétences')
  // Fenêtre « Nouvelle compétence » : onglet d'import.
  await page.getByRole('button', { name: 'Nouvelle compétence' }).click()
  const box = page.getByRole('form', { name: 'Nouvelle compétence' })
  await box.getByRole('radio', { name: 'Importer un .zip' }).click()
  await box.getByLabel('Choisir le fichier .zip').setInputFiles({ name: 'note.zip', mimeType: 'application/zip', buffer: Buffer.from('PK\u0003\u0004fake') })
  await box.getByRole('button', { name: 'Importer', exact: true }).click()
  await expect(page.getByRole('button', { name: /note-de-synthese/ }).first()).toBeVisible()
  await expect(page.getByRole('status')).toContainText('scripts/deploy.sh (script non Python)')
  expect(api.skills[0]).toMatchObject({ name: 'note-de-synthese' })
  // Le script Python est gardé, marqué comme tel dans la compétence.
  // Ouverte d'elle-même après l'import.
  const files = page.getByRole('region', { name: /Fichiers de note-de-synthese/ })
  await expect(files.getByText(/^script ·/)).toBeVisible()
  // Le modèle Excel est gardé tel quel, pour les scripts.
  await expect(files.getByText(/^modèle ·/)).toBeVisible()

  // Confiée à un agent qui ne peut pas exécuter de code : le studio prévient.
  await page.getByRole('button', { name: 'Agents', exact: true }).first().click()
  await menuAction(page, 'Juriste', 'Modifier')
  const skills = page.getByRole('group', { name: 'Compétences' })
  await skills.getByRole('switch', { name: 'note-de-synthese' }).check()
  await expect(skills).toContainText('Ses scripts ne tourneront pas')
})

test('catalogue : grille d’icônes par défaut, liste détaillée au choix (gardée)', async ({ page, isMobile }) => {
  await mockApi(page, { role: 'admin', platformTools: ['mcp'] })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  const catalog = page.getByRole('region', { name: 'Catalogue' })
  await expect(catalog.getByRole('group', { name: 'Catégories' })).toHaveCount(0)
  await expect(catalog.locator('.grid-tile').first()).toBeVisible()
  await expect(catalog.locator('.list-row')).toHaveCount(0)
  await catalog.getByRole('button', { name: 'Afficher en liste détaillée' }).click()
  await expect(catalog.locator('.list-row').first()).toBeVisible()
  await expect(catalog.locator('.grid-tile')).toHaveCount(0)
  // Rechargée : le choix est gardé dans ce navigateur.
  await page.reload()
  await openPanel(page, 'Connecteurs')
  await expect(page.getByRole('region', { name: 'Catalogue' }).locator('.list-row').first()).toBeVisible()
  void isMobile
})

test('membre : la fiche d’un connecteur prêt liste ses fonctionnalités (lecture, écriture avec accord, description)', async ({ page }, info) => {
  const jira = {
    id: 'mcp-jira',
    name: 'Jira',
    status: 'approved',
    auth: 'token',
    kind: 'mcp',
    url: 'https://mcp.example/jira',
    tools: [
      { name: 'search_issues', title: 'Chercher des tickets', description: 'Cherche des tickets par mot-clé ou par requête JQL. ' + 'Filtre par projet, statut, priorité, assigné et dates de création ou de mise à jour. '.repeat(4) + 'FIN-DE-DESCRIPTION', access: 'read' },
      { name: 'get_issue', title: null, description: 'Renvoie le détail d’un ticket : https://api.example.com/rest/api/3/issue/{issueIdOrKey}?expand=renderedFields', access: 'read' },
      { name: 'create_issue', title: 'Créer un ticket', description: 'Crée un ticket dans un projet.', access: 'write' },
    ],
  }
  const api = await mockApi(page, { role: 'member', platformTools: ['mcp'], orgTools: ['search_knowledge', 'mcp'], mcpServers: [jira] })
  await page.goto('/')
  await openPanel(page, 'Connecteurs')
  await page.getByRole('button', { name: 'Ouvrir Jira' }).click()
  const features = page.getByRole('region', { name: 'Fonctionnalités (3)' })
  await expect(features.getByText('Lecture : 2 · écriture : 1')).toBeVisible()
  const items = features.getByRole('listitem')
  await expect(items).toHaveCount(3)
  await expect(items.nth(0)).toContainText('Chercher des tickets')
  await expect(items.nth(0)).toContainText('Cherche des tickets par mot-clé ou par requête JQL.')
  // Sans titre : un nom lisible, jamais « get_issue ».
  await expect(items.nth(1)).toContainText('Get issue')
  // Une écriture le dit : l'accord de la personne est demandé à chaque fois.
  await expect(items.nth(2)).toContainText('Écriture · ton accord')
  await expect(items.nth(0)).toContainText('Lecture')
  // Tout tient dans la largeur du panneau : rien ne déborde à droite.
  const overflow = await page.locator('.connector-action').evaluate((node) => node.scrollWidth - node.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  // Une description longue est coupée à 3 lignes, puis se lit en entier d'un clic.
  const long = items.nth(0).getByRole('button')
  await expect(long).toHaveAttribute('aria-expanded', 'false')
  const end = items.nth(0).getByText(/FIN-DE-DESCRIPTION/)
  const clipped = await end.evaluate((node) => node.scrollHeight > node.clientHeight + 1)
  expect(clipped).toBe(true)
  await long.click()
  await expect(long).toHaveAttribute('aria-expanded', 'true')
  expect(await end.evaluate((node) => node.scrollHeight > node.clientHeight + 1)).toBe(false)
  // Une description courte n'est pas un bouton.
  await expect(items.nth(2).getByRole('button')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('connecteur-fonctionnalites.png') })
  expect(api.unknown).toEqual([])
})
