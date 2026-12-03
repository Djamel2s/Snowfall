import { expect, test, type Page } from '@playwright/test'
import { mockApi } from './mock-api'

// Parcours : suivre sa consommation (une fine barre sous le profil), le coût de
// chaque réponse, la fenêtre de contexte (anneau au-dessus du bouton d'envoi,
// comme dans LibreChat : répartition, dernier tour, total, « Compacter »), le
// budget propre d'un membre (administration) et l'interrupteur « Mode code ».

test.use({ locale: 'fr-FR' })

async function openSidebar(page: Page) {
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (!(await page.locator('.sidebar.sidebar-open').count()) && (await menu.isVisible().catch(() => false))) await menu.click()
}

const nbsp = (text: string | null) => (text ?? '').replace(new RegExp(String.raw`\s+`, 'g'), ' ')

test('consommation : une barre seule sous le profil, montant au survol ; relue après une réponse', async ({ page }, info) => {
  const api = await mockApi(page, { usage: { spent: 6.4, budget: 20 } })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await openSidebar(page)
  const bar = page.getByRole('meter', { name: 'Ma consommation du mois' })
  await expect(bar).toHaveAttribute('aria-valuenow', '32')
  await expect(bar).toHaveAttribute('title', /6,40\s€ sur 20,00\s€/)
  // La barre seule, sous son titre « Consommation » ; ni bouton, ni alerte.
  expect(nbsp(await bar.textContent()).trim()).toBe('')
  await expect(page.getByRole('button', { name: 'Ma consommation du mois' })).toHaveCount(0)
  const caption = page.locator('.usage-caption')
  await expect(caption).toHaveText('Consommation')
  // Au-dessus du profil : titre à gauche (comme « Historique »), barre partant du même bord, trait court, puis le nom.
  const [title, meter, line, account, footer] = await Promise.all([
    caption.boundingBox(),
    bar.boundingBox(),
    page.locator('.usage-separator').boundingBox(),
    page.locator('.account-row').boundingBox(),
    page.locator('.usage-block').boundingBox(),
  ])
  expect(title!.y + title!.height).toBeLessThanOrEqual(meter!.y)
  expect(meter!.y + meter!.height).toBeLessThanOrEqual(line!.y)
  expect(line!.y).toBeLessThanOrEqual(account!.y)
  expect(Math.abs(meter!.x - title!.x)).toBeLessThan(1)
  // Même style que le titre « Historique ».
  const style = (selector: string) => page.locator(selector).first().evaluate((node) => { const css = getComputedStyle(node); return [css.fontSize, css.fontWeight, css.letterSpacing, css.color] })
  expect(await style('.usage-caption')).toEqual(await style('.sidebar-section-label:not(.usage-caption)'))
  const center = (box: { x: number; width: number }) => box.x + box.width / 2
  expect(Math.abs(center(line!) - center(footer!))).toBeLessThan(1.5)
  expect(line!.width).toBeLessThan(footer!.width * 0.9)
  await page.screenshot({ path: info.outputPath('jauge.png') })

  // Une réponse terminée : la barre se relit.
  const before = api.usageReads.count
  // Mobile : le voile à droite du tiroir le referme.
  if (await page.getByRole('button', { name: 'Fermer le menu' }).isVisible().catch(() => false)) {
    const size = page.viewportSize()!
    await page.mouse.click(size.width - 6, size.height / 2)
  }
  await page.getByPlaceholder(/Posez votre question/).fill('Bonjour')
  await page.keyboard.press('Enter')
  await expect(page.locator('.message-assistant').first()).toBeVisible()
  await expect.poll(() => api.usageReads.count).toBeGreaterThan(before)
  expect(api.unknown).toEqual([])
})

test('ma consommation juste après la migration : ni tarifs ni budget, pas encore de détail ; rien de vide ni de faux', async ({ page }, info) => {
  await mockApi(page, { usage: { spent: 0, budget: null }, usageFresh: true })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await openSidebar(page)
  await page.getByRole('button', { name: 'Voir ma consommation' }).click()
  const view = page.getByRole('region', { name: 'Ma consommation' })
  // Sans budget : l'anneau répartit les jetons (entrée / sortie), le total au centre, pas « 0,00 € ».
  const ring = view.getByRole('img', { name: /328,2\sk jetons en entrée, 52,2\sk en sortie/ })
  await expect(ring).toContainText('380,4 k')
  await expect(view).not.toContainText('0,00 €')
  // Pas de courbe plate ni de « Rien ce mois-ci » : on dit que le détail démarre.
  await expect(view.getByRole('img', { name: '30 derniers jours' })).toHaveCount(0)
  await expect(view.getByRole('region', { name: '30 derniers jours' })).toContainText('démarre avec ta prochaine question')
  await expect(view.getByRole('region', { name: 'Par agent' })).toContainText('démarre avec ta prochaine question')
  // Par modèle : le mois, déjà connu (logos).
  await expect(view.getByRole('region', { name: 'Par modèle' }).locator('.usage-legend img')).toHaveCount(2)
  // La page défile en entier : pas de colonne à barre de défilement au milieu.
  const body = await view.locator('.my-usage-body').evaluate((node) => node.scrollHeight > node.clientHeight + 1)
  expect(body).toBe(false)
  await page.screenshot({ path: info.outputPath('ma-consommation-vide.png') })
})

test('ma consommation : le graphique à droite de « Consommation » ouvre la page (jours, agents, modèles, outils)', async ({ page }, info) => {
  const api = await mockApi(page, { usage: { spent: 6.4, budget: 20 } })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await openSidebar(page)
  const open = page.getByRole('button', { name: 'Voir ma consommation' })
  // À droite du titre, sur la même ligne.
  const [caption, button] = await Promise.all([page.locator('.usage-caption').boundingBox(), open.boundingBox()])
  expect(button!.x).toBeGreaterThan(caption!.x + caption!.width)
  expect(Math.abs(button!.y + button!.height / 2 - (caption!.y + caption!.height / 2))).toBeLessThan(4)
  await open.click()

  const view = page.getByRole('region', { name: 'Ma consommation' })
  await expect(view).toBeVisible()
  // Le budget en anneau ; les jours en courbe (sa table pour les lecteurs d'écran).
  await expect(view.getByRole('img', { name: /6,40\s€ sur 20,00\s€/ })).toBeVisible()
  await expect(view.getByRole('img', { name: '30 derniers jours' })).toBeVisible()
  await expect(view.getByRole('table', { name: '30 derniers jours' }).getByRole('row')).toHaveCount(30)
  // Agents : un camembert légendé par les visages et des pourcentages, les noms au survol et pour les lecteurs d'écran.
  const agents = view.getByRole('region', { name: 'Par agent' })
  await expect(agents.locator('.usage-legend li')).toHaveCount(3)
  await expect(agents.locator('.usage-legend img, .usage-legend svg').first()).toBeVisible()
  await expect(agents.locator('.usage-legend li').first()).toHaveAttribute('title', /^Assistant RH · /)
  await expect(agents.getByRole('table')).toContainText('Sans agent (modèle directement)')
  await expect(agents.getByRole('table')).toContainText('Agent supprimé ou plus partagé')
  // Survol d'une part : son visage, sa part et son coût au centre.
  await agents.locator('.usage-legend li').first().hover()
  await expect(agents.locator('.usage-donut-center')).toContainText('66 %')
  // Modèles : logos ; sans tarif, un tiret plutôt qu'un faux 0 €.
  const models = view.getByRole('region', { name: 'Par modèle' })
  await expect(models.locator('.usage-legend img')).toHaveCount(2)
  await expect(models.getByRole('table')).toContainText('mistral-small-latest')
  await expect(models.getByRole('row', { name: /gpt-x/ })).toContainText('—')
  // Outils : une icône et un nombre.
  await expect(view.locator('.usage-tool')).toHaveText(['4Recherches et pages web'])
  // Courbe : bulle au survol.
  const curve = view.locator('.usage-curve svg')
  const box = (await curve.boundingBox())!
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2)
  await expect(view.locator('.usage-tip')).toBeVisible()
  await page.screenshot({ path: info.outputPath('ma-consommation.png') })
  await view.getByRole('button', { name: 'Fermer' }).click()
  await expect(view).toHaveCount(0)
  await expect(page.getByPlaceholder(/Posez votre question/)).toBeVisible()
  expect(api.unknown).toEqual([])
})

test('consommation : la barre passe à l’orange à 80 %, au rouge au budget, sans message', async ({ page }) => {
  await mockApi(page, { usage: { spent: 17, budget: 20 } })
  await page.goto('/')
  await openSidebar(page)
  const bar = page.getByRole('meter', { name: 'Ma consommation du mois' })
  await expect(bar).toHaveClass(/warn/)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('consommation : budget atteint, barre pleine et rouge', async ({ page }) => {
  await mockApi(page, { usage: { spent: 20, budget: 20 } })
  await page.goto('/')
  await openSidebar(page)
  const bar = page.getByRole('meter', { name: 'Ma consommation du mois' })
  await expect(bar).toHaveAttribute('aria-valuenow', '100')
  await expect(bar).toHaveClass(/over/)
})

test('coût de chaque réponse, à côté de l’heure : jetons et euros, détail au survol', async ({ page }) => {
  await mockApi(page, { answer: 'Voici la réponse.' })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Combien ça coûte ?')
  await page.keyboard.press('Enter')
  const answer = page.locator('article.message-assistant', { hasText: 'Voici la réponse.' })
  await answer.hover()
  const cost = answer.locator('.message-cost')
  await expect(cost).toBeVisible()
  expect(nbsp(await cost.textContent())).toBe('1,2 k jetons · 0,0031 €')
  await expect(cost).toHaveAttribute('title', /^1,2\sk jetons en entrée · 60 en sortie$/)
  // Une réponse sans étape d'agent n'affiche pas de bloc « activité » vide.
  await expect(answer.locator('.activity-head')).toHaveCount(0)
})

test('coût de chaque réponse, outils compris : montant total, détail des outils au survol', async ({ page }) => {
  await mockApi(page, { answer: 'Graphique prêt.', answerTools: { calls: { code: 2, image: 1 }, euros: 0.54 } })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Fais un graphique')
  await page.keyboard.press('Enter')
  const answer = page.locator('article.message-assistant', { hasText: 'Graphique prêt.' })
  await answer.hover()
  const cost = answer.locator('.message-cost')
  // 0,00312 € de jetons + 0,54 € d'outils.
  expect(nbsp(await cost.textContent())).toBe('1,2 k jetons · 0,5431 €')
  await expect(cost).toHaveAttribute('title', /Outils : Exécutions de code × 2, Images créées × 1 · 0,54\s€/)
})

const thread = Array.from({ length: 6 }, (_, index) => ({
  id: `m${index + 1}`,
  role: index % 2 ? 'assistant' : 'user',
  content: index % 2 ? `Réponse ${index}` : `Question ${index}`,
  createdAt: `2026-11-26T08:0${index}:00.000Z`,
}))

test('fenêtre de contexte (comme LibreChat) : anneau au-dessus du bouton d’envoi, répartition, tours, « Compacter »', async ({ page }, info) => {
  const api = await mockApi(page, { branches: { title: 'Long fil', shown: thread, other: thread }, context: { tokens: 120_000, forgotten: 2 } })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await openSidebar(page)
  await page.getByRole('button', { name: 'Long fil' }).first().click()
  await expect(page.getByText('Réponse 5')).toBeVisible()

  // (1 500 consignes + 3 200 outils + 120 000 messages) / 128 000 : 97 %, en rouge.
  const ring = page.getByRole('button', { name: 'Fenêtre de contexte : 97 %' })
  await expect(ring).toBeVisible()
  await expect(ring).toHaveClass(/full/)
  await expect(ring).toHaveAttribute('title', /124,7\sk \/ 128\sk jetons · 0,0164\s€/)
  // Hors de la saisie, au-dessus du bouton d'envoi, à droite.
  const [ringBox, composer, send] = await Promise.all([ring.boundingBox(), page.locator('.composer').boundingBox(), page.locator('.send-button').first().boundingBox()])
  expect(ringBox!.y + ringBox!.height).toBeLessThanOrEqual(composer!.y)
  // Centré sur le bouton d'envoi.
  expect(Math.abs(ringBox!.x + ringBox!.width / 2 - (send!.x + send!.width / 2))).toBeLessThan(1.5)

  await ring.click()
  const detail = page.getByRole('dialog', { name: 'Fenêtre de contexte' })
  await expect(detail).toContainText('mistral-small-latest')
  const parts = detail.locator('.context-ring-parts li')
  expect((await parts.allTextContents()).map(nbsp)).toEqual(['Consignes1,5 k', 'Outils3,2 k', 'Résumé0', 'Messages120 k', 'Libre3,3 k'])
  expect(nbsp(await detail.locator('.context-ring-usage').textContent())).toBe(
    'Dernier tour1,2 k en entrée · 60 en sortie · 0,0031 €Conversation6,4 k en entrée · 420 en sortie · 0,0164 €',
  )
  await expect(detail).toContainText('2 anciens messages ne sont plus vus')
  await page.screenshot({ path: info.outputPath('contexte.png') })

  await detail.getByRole('button', { name: 'Compacter maintenant' }).click()
  await expect(page.getByRole('button', { name: 'Fenêtre de contexte : 5 %' })).toBeVisible()
  await expect(detail).toContainText('4 messages sur 6 résumés')
  await expect(detail).not.toContainText('ne sont plus vus')
  await expect(detail.getByRole('button', { name: 'Compacter maintenant' })).toBeDisabled()
  expect(api.compactCalls.length).toBe(1)
  expect(api.unknown).toEqual([])
})

test('administration : budget propre d’un membre (montant, illimité, retour au défaut)', async ({ page }) => {
  const api = await mockApi(page, { role: 'admin' })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await openSidebar(page)
  await page.getByRole('button', { name: 'Administration' }).first().click()
  await page.getByRole('tab', { name: 'Membres et accès' }).click()

  // Dépense du mois de chacun face à son budget : 17 € sur 20 € (défaut), orange dès 80 %.
  const spend = page.getByRole('meter', { name: /sacha@polaris\.example : 17,00\s€ sur 20,00\s€ ce mois-ci/ })
  await expect(spend).toHaveAttribute('aria-valuenow', '85')
  await expect(spend).toHaveClass(/warn/)
  await expect(page.getByText(/^17,00\s€ \*$/)).toHaveAttribute('title', /4\s?k jetons · 17,00\s€[\s\S]*pas de tarif/)
  const budget = page.getByRole('combobox', { name: 'Budget mensuel de sacha@polaris.example' })
  await expect(budget.locator('option:checked')).toHaveText(/Défaut \(20,00\s€\)/)
  await budget.selectOption('amount')
  const amount = page.getByRole('spinbutton', { name: 'Montant du budget de sacha@polaris.example (€)' })
  await amount.fill('50')
  await amount.press('Enter')
  await expect.poll(() => api.budgetCalls).toEqual([{ userId: 'u-2', budget: 50 }])
  await expect(budget.locator('option:checked')).toHaveText(/50,00\s€/)
  await budget.selectOption('unlimited')
  await budget.selectOption('default')
  await expect.poll(() => api.budgetCalls.map((call) => call.budget)).toEqual([50, null, 'default'])
  expect(api.unknown).toEqual([])
})

test('studio : « Mode code » demande d’abord « Exécuter du code », et part avec lui', async ({ page }) => {
  await mockApi(page, { role: 'admin', orgTools: ['search_knowledge', 'web_search', 'code_interpreter', 'code_mode'], platformTools: ['search_knowledge', 'web_search', 'code_interpreter', 'code_mode'] })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  await openSidebar(page)
  await page.getByRole('button', { name: 'Agents', exact: true }).first().click()
  await page.getByRole('button', { name: 'Nouvel agent' }).first().click()

  const codeMode = page.getByRole('switch', { name: 'Mode code' })
  const code = page.getByRole('switch', { name: 'Exécuter du code' })
  await expect(codeMode).toBeDisabled()
  await expect(page.getByText('Active d’abord « Exécuter du code ».')).toBeVisible()
  await code.check()
  await expect(codeMode).toBeEnabled()
  await codeMode.check()
  await expect(codeMode).toBeChecked()
  // Sans l'interpréteur, le Mode code s'éteint aussi.
  await code.uncheck()
  await expect(codeMode).not.toBeChecked()
  await expect(codeMode).toBeDisabled()
})
