import { expect, test, type Page } from '@playwright/test'
import { fakeAgent, mockApi } from './mock-api'

// Parcours : Workflows (sous les agents). Un workflow s'édite dans la barre
// latérale comme un agent (son flocon, ses étapes), son schéma occupe la zone
// principale comme n8n ; lancé, l'état des étapes se lit sur le schéma. Le
// panneau a sa grille et sa liste, sa carte des workflows, son catalogue ; et
// « Automatiser » en fait une tâche déclenchée par une application.

const juriste = fakeAgent('Juriste', { mine: true, tools: ['search_knowledge', 'web_search'], color: 'lavender' })
const redacteur = fakeAgent('Rédacteur', { mine: true, tools: ['search_knowledge'], color: 'mint' })

async function openSidebar(page: Page) {
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (!(await page.locator('.sidebar.sidebar-open').count()) && (await menu.isVisible().catch(() => false))) await menu.click()
}

/** Mobile : le voile à droite du tiroir le referme (comme dans usage.spec.ts). */
async function closeSidebar(page: Page) {
  if (await page.getByRole('button', { name: 'Fermer le menu' }).isVisible().catch(() => false)) {
    const size = page.viewportSize()!
    await page.mouse.click(size.width - 6, size.height / 2)
  }
}

async function openWorkflows(page: Page) {
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await openSidebar(page)
  await page.getByRole('button', { name: 'Workflows', exact: true }).click()
}

test('nouveau workflow : réglé dans la barre latérale (flocon, étapes), schéma en grand à droite ; enregistré ; lancé', async ({ page }, info) => {
  const api = await mockApi(page, { agents: [juriste], orgTools: ['search_knowledge', 'web_search'], platformTools: ['search_knowledge', 'web_search'] })
  await openWorkflows(page)
  await page.getByRole('button', { name: 'Nouveau workflow' }).click()

  // Le studio : « Nouveau workflow », puis à son nom une fois enregistré.
  await expect(page.getByRole('form', { name: 'Nouveau workflow' })).toBeVisible()
  const form = page.locator('form.workflow-studio')
  const canvas = page.getByRole('region', { name: 'Éditeur de workflow' })
  await form.getByRole('textbox', { name: 'Nom du workflow' }).fill('Contrat reçu')
  await expect(form.getByText('Ajoute une étape')).toBeVisible()
  await expect(form.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()

  // Sa constellation : couleur et forme de la pastille choisies (une étoile par étape, d'office).
  await form.getByRole('radio', { name: 'coral' }).click()
  await expect(form.getByRole('radio', { name: 'Rond' })).toHaveAttribute('aria-checked', 'true')
  await form.getByRole('radio', { name: 'Hexagone' }).click()
  // Plus de symbole au centre (il servait au flocon).
  await expect(form.getByRole('radio', { name: 'Courriel' })).toHaveCount(0)

  const add = form.locator('.wf-step-add')
  await add.getByRole('button', { name: 'Agent' }).click()
  await form.getByRole('group', { name: 'Étape 1' }).getByRole('textbox', { name: 'Consigne' }).fill('Analyse le contrat : clauses à risque.')
  await add.getByRole('button', { name: 'Outil seul' }).click()
  const second = form.getByRole('group', { name: 'Étape 2' })
  await expect(second.getByRole('combobox', { name: 'Outil seul' })).toHaveValue('web_search')
  await second.getByRole('textbox', { name: 'Consigne' }).fill('Cherche la jurisprudence récente.')
  // Deux étapes : deux étoiles, sur un hexagone.
  const emblem = form.getByRole('img', { name: 'Emblème du workflow' })
  await expect(emblem).toHaveAttribute('data-shape', 'hexagone')
  await expect(emblem).toHaveAttribute('data-stars', '2')

  // À droite : le schéma seul (déclencheur, puis les deux étapes).
  await closeSidebar(page)
  const diagram = canvas.getByRole('list', { name: 'Schéma du workflow' })
  await expect(diagram.getByRole('listitem')).toHaveText([/À la main/, /Juriste/, /Recherche web/])
  // Cliquer un bloc ouvre son étape dans la barre latérale.
  await diagram.getByRole('listitem', { name: 'Étape 1 : Juriste' }).locator('.wf-node-main').click()
  await openSidebar(page)
  await expect(form.getByRole('group', { name: 'Étape 1' })).toBeVisible()

  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(form.getByText('Enregistré', { exact: true })).toBeVisible()
  expect(api.workflowSaves[0]!.body).toEqual({
    name: 'Contrat reçu',
    definition: {
      steps: [
        { kind: 'agent', agentId: juriste.id, instruction: 'Analyse le contrat : clauses à risque.' },
        { kind: 'tool', tool: 'web_search', instruction: 'Cherche la jurisprudence récente.' },
      ],
      look: { color: 'coral', style: 'cristal', glyph: 'star', shape: 'hexagone' },
    },
  })

  // Lancé : la première étape attend un accord ; c'est dit à gauche, dessiné à droite.
  await form.getByRole('button', { name: 'Lancer' }).click()
  await expect(form.getByText('En attente')).toBeVisible()
  await closeSidebar(page)
  await expect(diagram.getByRole('listitem', { name: 'Étape 1 : Juriste' }).getByLabel('En attente')).toBeVisible()
  await page.screenshot({ path: info.outputPath('workflow-schema.png') })
  expect(api.unknown).toEqual([])
})

test('panneau : grille de flocons ou liste avec schéma ; carte des workflows, l’agent survolé s’allume partout où il sert', async ({ page, isMobile }, info) => {
  const steps = (first: string, second: string) => ({ steps: [{ kind: 'agent', agentId: first, instruction: 'Analyse.' }, { kind: 'agent', agentId: second, instruction: 'Rédige.' }] })
  const workflows = [
    { id: '00000000-0000-4000-8000-0000000000a1', name: 'Contrat reçu', definition: { ...steps(juriste.id, redacteur.id), look: { color: 'lavender', style: 'fine', glyph: 'file', shape: 'carre' } } },
    { id: '00000000-0000-4000-8000-0000000000a2', name: 'Litige client', definition: steps(juriste.id, juriste.id) },
    { id: '00000000-0000-4000-8000-0000000000a3', name: 'Newsletter', definition: steps(redacteur.id, redacteur.id) },
  ]
  const api = await mockApi(page, { agents: [juriste, redacteur], workflows })
  await openWorkflows(page)
  const mine = page.getByRole('region', { name: 'Mes workflows' })
  // Grille (par défaut) : un flocon par workflow.
  await expect(mine.locator('.grid-tile-wrap')).toHaveCount(3)
  await expect(mine.locator('.wf-emblem')).toHaveCount(3)
  // Le catalogue aussi, en grille par défaut.
  await expect(page.getByRole('region', { name: 'Catalogue' }).locator('.grid-tile-wrap').first()).toBeVisible()
  await page.screenshot({ path: info.outputPath('workflows-grille.png') })
  await mine.getByRole('button', { name: 'Afficher en liste détaillée' }).click()
  await expect(mine.getByRole('list', { name: 'Schéma du workflow' })).toHaveCount(3)

  await mine.getByRole('button', { name: 'Carte des workflows' }).click()
  const map = page.getByRole('region', { name: 'Carte des workflows' })
  await expect(map.locator('.workflow-lane')).toHaveCount(3)
  if (!isMobile) {
    await map.locator('.workflow-lane').first().getByRole('listitem', { name: 'Étape 1 : Juriste' }).hover()
    await expect(map.getByRole('status')).toHaveText('Juriste sert dans 2 workflow(s)')
    // Allumé dans chaque workflow où il sert (trois blocs : un, puis deux).
    await expect(map.locator('.wf-node.highlight')).toHaveCount(3)
  }
  await page.screenshot({ path: info.outputPath('workflows-carte.png') })
  // Un nom ouvre le workflow dans le studio.
  await map.getByRole('button', { name: /Newsletter/ }).click()
  await openSidebar(page)
  await expect(page.getByRole('form', { name: 'Newsletter' })).toBeVisible()
  expect(api.unknown).toEqual([])
})

test('catalogue : installer un modèle installe ses agents, puis l’ouvre dans le studio', async ({ page }) => {
  const api = await mockApi(page, { agents: [juriste] })
  await openWorkflows(page)
  await page.getByRole('list', { name: 'Catalogue' }).getByRole('button', { name: /Contrat reçu/ }).click()
  await openSidebar(page)
  await expect(page.getByRole('form', { name: 'Contrat reçu' }).getByRole('textbox', { name: 'Nom du workflow' })).toHaveValue('Contrat reçu')
  expect(api.templateInstalls).toContain('workflow:contrat-recu')
  expect(api.unknown).toEqual([])
})

test('automatiser : une tâche déclenchée par une application ; adresse montrée une fois ; schéma de la tâche dans Tâches', async ({ page }, info) => {
  const workflow = { id: '00000000-0000-4000-8000-00000000aaaa', name: 'Demande client', definition: { steps: [{ kind: 'agent', agentId: juriste.id, instruction: 'Qualifie la demande.' }] } }
  const api = await mockApi(page, { agents: [juriste], workflows: [workflow] })
  await openWorkflows(page)
  await page.getByRole('region', { name: 'Mes workflows' }).getByRole('button', { name: 'Demande client', exact: true }).click()
  await openSidebar(page)
  const form = page.getByRole('form', { name: 'Demande client' })
  await form.getByRole('button', { name: 'Plus d\'actions : Demande client' }).click()
  await page.getByRole('menuitem', { name: 'Automatiser' }).click()

  // Le formulaire de Tâches prend la place du studio : ce workflow choisi, son schéma en tête.
  await openSidebar(page)
  const task = page.getByRole('form', { name: 'Nouvelle tâche' })
  await expect(task.getByRole('radio', { name: 'Un workflow' })).toHaveAttribute('aria-checked', 'true')
  await task.getByRole('radio', { name: 'Appel d’une application' }).click()
  await expect(task.locator('.task-preview').getByRole('listitem', { name: 'Application' })).toBeVisible()
  await task.getByRole('textbox', { name: 'Consigne' }).fill('Traite la demande reçue.')
  await task.getByRole('button', { name: 'Créer la tâche' }).click()
  expect(api.schedules[0]).toMatchObject({ workflowId: workflow.id, kind: 'webhook', name: 'Demande client' })

  await expect(page.getByLabel('Adresse secrète', { exact: true })).toHaveText(/\/api\/hooks\/h{43}$/)
  await expect(page.getByText('Montrée cette fois seulement')).toBeVisible()
  await page.screenshot({ path: info.outputPath('tache-application.png') })
  await page.getByRole('button', { name: 'Terminé' }).click()

  const row = page.getByRole('list', { name: 'Mes tâches' }).getByRole('listitem').first()
  await expect(row).toContainText('Demande client')
  await expect(row.getByRole('listitem', { name: 'Application' })).toBeVisible()
  await expect(row.getByRole('listitem', { name: 'Étape 1 : Juriste' })).toBeVisible()
  expect(api.unknown).toEqual([])
})

test('long workflow (8 étapes) : tout tient, sans défilement horizontal ; les blocs reviennent à la ligne en vague', async ({ page }, info) => {
  const long = {
    id: '00000000-0000-4000-8000-0000000000b8',
    name: 'Grand dossier',
    definition: { steps: Array.from({ length: 8 }, (_, index) => ({ kind: 'agent', agentId: index % 2 ? redacteur.id : juriste.id, instruction: `Étape numéro ${index + 1}.` })) },
  }
  const api = await mockApi(page, { agents: [juriste, redacteur], workflows: [long] })
  await openWorkflows(page)
  await page.getByRole('region', { name: 'Mes workflows' }).getByRole('button', { name: 'Grand dossier', exact: true }).click()
  await closeSidebar(page)

  const stage = page.locator('.workflow-stage')
  const diagram = page.getByRole('region', { name: 'Éditeur de workflow' }).getByRole('list', { name: 'Schéma du workflow' })
  await expect(diagram.getByRole('listitem')).toHaveCount(9)
  // Rien ne dépasse : ni barre de défilement horizontale, ni bloc hors de la zone.
  const overflow = await stage.evaluate((element) => element.scrollWidth - element.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  const zone = (await stage.boundingBox())!
  for (const box of await diagram.getByRole('listitem').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON() as DOMRect))) {
    expect(box.x).toBeGreaterThanOrEqual(zone.x - 1)
    expect(box.x + box.width).toBeLessThanOrEqual(zone.x + zone.width + 1)
  }
  // Plusieurs lignes : la dernière étape est plus bas que la première.
  const first = (await diagram.getByRole('listitem', { name: /Étape 1 :/ }).boundingBox())!
  const last = (await diagram.getByRole('listitem', { name: /Étape 8 :/ }).boundingBox())!
  expect(last.y).toBeGreaterThan(first.y + first.height)
  await page.screenshot({ path: info.outputPath('long-schema.png') })

  // La carte aussi.
  await page.getByRole('region', { name: 'Éditeur de workflow' }).getByRole('button', { name: 'Fermer' }).click()
  await openSidebar(page)
  await page.getByRole('region', { name: 'Mes workflows' }).getByRole('button', { name: 'Carte des workflows' }).click()
  const map = page.getByRole('region', { name: 'Carte des workflows' })
  await expect(map.locator('.workflow-lane')).toHaveCount(1)
  const lane = map.locator('.workflow-lane .wf-flow')
  expect(await lane.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
  expect(await map.locator('.my-usage, .workflow-map-body').first().evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: info.outputPath('long-carte.png') })
  expect(api.unknown).toEqual([])
})

test('étapes : un modèle d’IA dans la liste des agents ; un connecteur se règle sur UNE de ses fonctionnalités', async ({ page }, info) => {
  const jira = {
    id: 'mcp-jira',
    name: 'Jira',
    status: 'approved',
    auth: 'token',
    kind: 'mcp',
    url: 'https://mcp.example/jira',
    tools: [
      { name: 'search_tickets', title: 'Chercher des tickets', description: 'Cherche des tickets par mot-clé.', access: 'read' },
      { name: 'create_ticket', title: null, description: 'Crée un ticket.', access: 'write' },
    ],
  }
  const tools = ['search_knowledge', 'mcp']
  const api = await mockApi(page, { agents: [juriste], orgTools: tools, platformTools: tools, mcpServers: [jira] })
  await openWorkflows(page)
  await page.getByRole('button', { name: 'Nouveau workflow' }).click()
  const form = page.locator('form.workflow-studio')
  await form.getByRole('textbox', { name: 'Nom du workflow' }).fill('Tickets du jour')
  const add = form.locator('.wf-step-add')

  // Étape 1 : la même liste que le chat, agents puis modèles.
  await add.getByRole('button', { name: 'Agent ou modèle' }).click()
  const first = form.getByRole('group', { name: 'Étape 1' })
  const responder = first.getByRole('combobox', { name: 'Agent ou modèle' })
  await expect(responder.locator('optgroup')).toHaveCount(2)
  await responder.selectOption({ label: 'mistral-large' })
  await expect(first.getByText(/Le modèle répond directement/)).toBeVisible()
  await first.getByRole('textbox', { name: 'Consigne' }).fill('Fais la liste des sujets à traiter.')

  // Étape 2 : le connecteur, puis SA fonctionnalité (enregistrer attend ce choix).
  await add.getByRole('button', { name: 'Outil seul' }).click()
  const second = form.getByRole('group', { name: 'Étape 2' })
  await second.getByRole('combobox', { name: 'Outil seul' }).selectOption({ label: 'Connecteur' })
  await second.getByRole('combobox', { name: 'Connecteur' }).selectOption({ label: 'Jira' })
  await second.getByRole('textbox', { name: 'Consigne' }).fill('Cherche les tickets de ces sujets.')
  await expect(form.getByText('Choisis la fonctionnalité du connecteur')).toBeVisible()
  await expect(form.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  const feature = second.getByRole('combobox', { name: 'Fonctionnalité' })
  // Une écriture le dit dès la liste (et un nom sans titre est rendu lisible).
  await expect(feature.locator('option')).toHaveText(['Choisir une fonctionnalité…', 'Chercher des tickets', 'Create ticket · Écriture · ton accord'])
  await feature.selectOption({ label: 'Chercher des tickets' })
  await expect(second.getByText('Cherche des tickets par mot-clé.')).toBeVisible()

  // Le schéma nomme le modèle et la fonctionnalité.
  await closeSidebar(page)
  const diagram = page.getByRole('region', { name: 'Éditeur de workflow' }).getByRole('list', { name: 'Schéma du workflow' })
  await expect(diagram.getByRole('listitem')).toHaveText([/À la main/, /mistral-large/, /Jira · Chercher des tickets/])
  await page.screenshot({ path: info.outputPath('workflow-modele-fonctionnalite.png') })
  await openSidebar(page)

  await form.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(form.getByText('Enregistré', { exact: true })).toBeVisible()
  expect((api.workflowSaves[0]!.body.definition as { steps: unknown[] }).steps).toEqual([
    { kind: 'model', provider: 'mistral', model: 'mistral-large-latest', instruction: 'Fais la liste des sujets à traiter.' },
    { kind: 'tool', tool: 'mcp', serverId: 'mcp-jira', mcpTool: 'search_tickets', instruction: 'Cherche les tickets de ces sujets.' },
  ])
  expect(api.unknown).toEqual([])
})
