import { expect, test, type Page } from '@playwright/test'
import { fakeAgent, menuAction, mockApi } from './mock-api'

// Parcours : les tâches planifiées ont leur espace (« Tâches », sous Projets).
// Planifier un agent depuis son « ⋯ », retrouver la tâche, la lancer, voir le
// nouveau résultat (pastille, notification), la mettre en pause.

const agents = [fakeAgent('Veille', { mine: true, tools: ['search_knowledge', 'web_search'], color: 'gold' })]

async function openSpace(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (!(await page.locator('.sidebar.sidebar-open').count()) && (await menu.isVisible().catch(() => false))) await menu.click()
  await page.getByRole('button', { name, exact: true }).first().click()
}

async function start(page: Page) {
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
}

test('planifier depuis l’agent : l’espace Tâches s’ouvre ; lancer, nouveau résultat, voir, mettre en pause', async ({ page }, info) => {
  // Notifications du navigateur acceptées : on garde ce qui serait affiché.
  await page.addInitScript(() => {
    const shown: { title: string; body: string }[] = []
    ;(window as unknown as { __notes: typeof shown }).__notes = shown
    class FakeNotification {
      static permission = 'granted'
      static requestPermission = async () => 'granted'
      constructor(title: string, options?: { body?: string }) {
        shown.push({ title, body: options?.body ?? '' })
      }
    }
    ;(window as unknown as { Notification: unknown }).Notification = FakeNotification
  })
  const api = await mockApi(page, { agents })
  await start(page)
  await openSpace(page, 'Agents')
  // Plus de tâches dans le panneau des agents.
  await expect(page.getByRole('region', { name: 'Mes tâches' })).toHaveCount(0)
  await menuAction(page, 'Veille', 'Planifier')

  const form = page.getByRole('form', { name: 'Nouvelle tâche' })
  await expect(form.getByRole('combobox', { name: 'Agent ou modèle' })).toHaveValue('agent:agent-veille')
  await form.getByRole('textbox', { name: 'Nom' }).fill('Veille du lundi')
  await form.getByRole('textbox', { name: 'Consigne' }).fill('Fais le point des nouveautés de la semaine.')
  await form.getByRole('radio', { name: 'Chaque semaine' }).click()
  await form.getByRole('combobox', { name: 'Jour' }).selectOption({ label: 'lundi' })
  await form.getByRole('combobox', { name: 'Heure' }).selectOption('8')
  await page.screenshot({ path: info.outputPath('planifier.png'), fullPage: true })
  await form.getByRole('button', { name: 'Créer la tâche' }).click()

  const tasks = page.getByRole('region', { name: 'Mes tâches' })
  await expect(tasks.getByRole('button', { name: 'Veille du lundi', exact: true })).toBeVisible()
  await expect(form).toHaveCount(0)
  // Tâches s'affiche en liste par défaut (le schéma de chaque tâche) ; ce parcours éprouve la grille.
  await tasks.getByRole('button', { name: 'Afficher en grille' }).click()
  // Emblème : l'avatar de l'agent, et en pastille QUAND elle part (chaque semaine).
  await expect(tasks.getByRole('img', { name: 'Chaque semaine' })).toBeVisible()
  // Le catalogue a la même silhouette : pas encore de cible, son déclencheur en pastille.
  const catalog = page.getByRole('region', { name: 'Catalogue' })
  await expect(catalog.locator('.task-ghost').first()).toBeVisible()
  await expect(catalog.getByRole('img', { name: 'Chaque jour' }).first()).toBeVisible()
  await expect(catalog.getByRole('img', { name: 'Document ajouté' })).toHaveCount(1)
  const created = api.schedules[0] as Record<string, unknown>
  expect([created.kind, created.cadence, created.weekday, created.hour, typeof created.timezone]).toEqual(['schedule', 'weekly', 1, 8, 'string'])

  // Lancer : le résultat arrive, marqué « Nouveau », pastille sur l'icône, notification.
  await menuAction(tasks, 'Veille du lundi', 'Lancer maintenant')
  await expect.poll(() => api.scheduleRuns.length).toBe(1)
  // En grille : « Nouveau » en pastille sur la tuile.
  await expect(tasks.getByRole('img', { name: 'Nouveau' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('status', { name: '1 nouveau résultat' })).toBeVisible()
  const notes = await page.evaluate(() => (window as unknown as { __notes: { title: string; body: string }[] }).__notes)
  expect(notes).toEqual([{ title: 'Tâche terminée : Veille du lundi', body: 'Faite' }])
  // Jamais la consigne ni le résultat dans la notification.
  expect(JSON.stringify(notes)).not.toContain('nouveautés')
  await page.screenshot({ path: info.outputPath('taches.png'), fullPage: true })

  // Voir le résultat : sa conversation s'ouvre ; ce n'est plus « Nouveau ».
  await menuAction(tasks, 'Veille du lundi', 'Voir le résultat')
  await expect(page.getByRole('status', { name: /nouveau résultat/ })).toHaveCount(0)
  await openSpace(page, 'Tâches')
  await expect(tasks.getByRole('img', { name: 'Nouveau' })).toHaveCount(0)
  // Vu : gardé au rechargement (préférence de ce navigateur).
  await page.reload()
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await openSpace(page, 'Tâches')
  await expect(tasks.getByRole('button', { name: 'Veille du lundi', exact: true })).toBeVisible()
  await expect(tasks.getByRole('img', { name: 'Nouveau' })).toHaveCount(0)

  await menuAction(tasks, 'Veille du lundi', 'Mettre en pause')
  await expect(tasks.getByRole('img', { name: 'En pause' })).toBeVisible()
  // En liste : le détail (prochaine exécution, état) sous le nom.
  await tasks.getByRole('button', { name: 'Afficher en liste' }).click()
  await expect(tasks.getByText('En pause', { exact: true }).first()).toBeVisible()
  expect(api.unknown).toEqual([])
})

test('nouvelle tâche depuis l’espace Tâches : « Document ajouté » seulement pour un agent qui a une base', async ({ page }) => {
  const api = await mockApi(page, { agents: [...agents, fakeAgent('Rédacteur', { mine: true, tools: ['web_search'] })] })
  await start(page)
  await openSpace(page, 'Tâches')
  await page.getByRole('button', { name: 'Nouvelle tâche' }).click()
  const form = page.getByRole('form', { name: 'Nouvelle tâche' })
  await form.getByRole('combobox', { name: 'Agent ou modèle' }).selectOption({ label: 'Rédacteur' })
  await expect(form.getByRole('radio', { name: 'Document ajouté' })).toHaveCount(0)
  await form.getByRole('combobox', { name: 'Agent ou modèle' }).selectOption({ label: 'Veille' })
  await form.getByRole('radio', { name: 'Document ajouté' }).click()
  await expect(form.getByRole('combobox', { name: 'Heure' })).toHaveCount(0)
  await form.getByRole('textbox', { name: 'Consigne' }).fill('Résume le nouveau document.')
  await form.getByRole('button', { name: 'Créer la tâche' }).click()
  await expect(page.getByRole('button', { name: 'Veille', exact: true })).toBeVisible()
  expect(api.schedules[0]).toMatchObject({ kind: 'knowledge', agentId: 'agent-veille', name: 'Veille' })
})

test('comme les autres panneaux : recherche, catalogue de tâches prêtes à l’emploi qui pré-remplit le formulaire', async ({ page }, info) => {
  const api = await mockApi(page, { agents: [fakeAgent('Rédacteur', { mine: true, tools: ['web_search'] }), ...agents] })
  await start(page)
  await openSpace(page, 'Tâches')
  // Même haut que les autres : « Nouvelle tâche », puis la recherche.
  await expect(page.getByRole('button', { name: 'Nouvelle tâche' })).toBeVisible()
  const catalog = page.getByRole('region', { name: 'Catalogue' })
  await expect(catalog.getByRole('button', { name: 'Brief du matin' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('taches-catalogue.png'), fullPage: true })
  await page.getByPlaceholder('Chercher une tâche').fill('document')
  await expect(catalog.getByRole('button')).toHaveCount(2) // la tuile et la bascule grille / liste
  await catalog.getByRole('button', { name: 'Résumé des nouveaux documents' }).click()

  // Pré-rempli ; « document ajouté » : l'agent qui lit une base est choisi.
  const form = page.getByRole('form', { name: 'Nouvelle tâche' })
  await expect(form.getByRole('textbox', { name: 'Nom' })).toHaveValue('Résumé des nouveaux documents')
  await expect(form.getByRole('textbox', { name: 'Consigne' })).toHaveValue(/Résume le nouveau document/)
  await expect(form.getByRole('combobox', { name: 'Agent ou modèle' })).toHaveValue('agent:agent-veille')
  await expect(form.getByRole('radio', { name: 'Document ajouté' })).toHaveAttribute('aria-checked', 'true')
  await form.getByRole('button', { name: 'Créer la tâche' }).click()
  await page.getByPlaceholder('Chercher une tâche').fill('')
  await expect(page.getByRole('region', { name: 'Mes tâches' }).getByRole('button', { name: 'Résumé des nouveaux documents', exact: true })).toBeVisible()
  expect(api.schedules[0]).toMatchObject({ kind: 'knowledge', agentId: 'agent-veille', name: 'Résumé des nouveaux documents' })
  // Recherche sans résultat : une phrase, pas un encart.
  await page.getByPlaceholder('Chercher une tâche').fill('zzz')
  await expect(page.getByText('Aucune tâche ne correspond.')).toBeVisible()
})

test('grille : pas de défilement horizontal, le « ⋯ » d’une tuile reste dans la tuile', async ({ page }) => {
  await mockApi(page, { agents: [fakeAgent('Test JML', { mine: true }), fakeAgent('Juriste', { mine: true }), fakeAgent('Analyste', { mine: true })] })
  await page.route('**/api/projects', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { projects: ['bbb', 'ddd', 'ccc', 'cc'].map((name, index) => ({ id: `p${index}`, name, icon: null, createdAt: '2026-10-01', updatedAt: '2026-10-01', conversationCount: 0 })) } })
      : route.fallback(),
  )
  await start(page)
  for (const space of ['Projets', 'Agents']) {
    await openSpace(page, space)
    const panel = page.locator('.list-panel').first()
    await expect(panel.locator('.grid-tile-wrap').first()).toBeVisible()
    // Aucun débordement : le panneau ne défile pas de côté.
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0)
    // Chaque « ⋯ » (bouton et icône) tient dans sa tuile.
    const outside = await panel.evaluate((node) =>
      [...node.querySelectorAll('.grid-tile-wrap')].filter((wrap) => {
        const tile = wrap.getBoundingClientRect()
        return [...wrap.querySelectorAll('.grid-tile-actions button, .grid-tile-actions svg')].some((part) => {
          const box = part.getBoundingClientRect()
          return box.left < tile.left || box.right > tile.right || box.top < tile.top || box.bottom > tile.bottom
        })
      }).length,
    )
    expect(outside, space).toBe(0)
  }
})

test('nouvelle tâche : un modèle d’IA, choisi dans la liste des agents, sans agent', async ({ page }) => {
  const api = await mockApi(page, { agents })
  await start(page)
  await openSpace(page, 'Tâches')
  await page.getByRole('button', { name: 'Nouvelle tâche' }).click()
  const form = page.getByRole('form', { name: 'Nouvelle tâche' })
  const responder = form.getByRole('combobox', { name: 'Agent ou modèle' })
  await responder.selectOption({ label: 'mistral-large' })
  // Un modèle seul n'a pas de base : pas de déclencheur « document ».
  await expect(form.getByRole('radio', { name: 'Document ajouté' })).toHaveCount(0)
  await form.getByRole('textbox', { name: 'Consigne' }).fill('Donne-moi trois idées de sujets.')
  await form.getByRole('button', { name: 'Créer la tâche' }).click()
  await expect(page.getByRole('button', { name: 'mistral-large', exact: true })).toBeVisible()
  expect(api.schedules[0]).toMatchObject({ model: { provider: 'mistral', model: 'mistral-large-latest' }, name: 'mistral-large' })
  expect(api.schedules[0]).not.toHaveProperty('agentId', 'agent-veille')
  expect(api.unknown).toEqual([])
})
