import { expect, test, type Page } from '@playwright/test'
import { menuAction, mockApi } from './mock-api'

// Parcours : le panneau « Modèles ». Un membre pose SA clé quand l'organisation
// l'autorise (clé vérifiée, jamais réaffichée, retirable) ; sinon il sait pourquoi
// le fournisseur n'est pas disponible. Un administrateur pose la clé de
// l'organisation et autorise les clés personnelles. Le choix du modèle y mène.

const KEY = 'sk-test-secret-abcd1234'
/** Image PNG d'un pixel. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

async function openPanel(page: Page, name: string) {
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (!(await page.locator('.sidebar.sidebar-open').count()) && (await menu.isVisible().catch(() => false))) await menu.click()
  await page.getByRole('button', { name, exact: true }).first().click()
}

/** Conversation vide : le choix du modèle est proposé au-dessus de la saisie. */
async function newConversation(page: Page) {
  await openPanel(page, 'Conversations')
  await page.getByRole('button', { name: 'Nouvelle conversation' }).first().click()
  await page.getByRole('button', { name: 'Changer d’agent ou de modèle' }).first().waitFor()
}

/** Catalogue : tous les fournisseurs intégrés (« Mes fournisseurs » au-dessus : ceux qui servent déjà). */
const catalog = (page: Page) => page.locator('.models-panel').getByRole('region', { name: 'Catalogue' })
const mine = (page: Page) => page.locator('.models-panel').getByRole('region', { name: 'Mes fournisseurs' })
const row = (page: Page, name: string) => catalog(page).locator('.list-row', { hasText: name })
/** Grille par défaut : une tuile par fournisseur (la première : dans « Mes fournisseurs » s'il y est). */
const tile = (page: Page, name: string) => page.locator('.models-panel').getByRole('button', { name: `Ouvrir ${name}`, exact: true }).first()

test('membre : sa clé refusée puis acceptée, jamais réaffichée, le modèle devient disponible, puis retirée', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'member', personalKeys: ['openai'] })
  await page.goto('/')
  await openPanel(page, 'Modèles')
  // Grille par défaut, recherche, puis liste détaillée : une seule info d'état par ligne.
  // Mes fournisseurs : celui qui sert déjà (Mistral, inclus) ; le catalogue : tous.
  await expect(mine(page).locator('.grid-tile')).toHaveCount(1)
  await expect(mine(page).getByRole('button', { name: 'Ouvrir Mistral' })).toBeVisible()
  await expect(catalog(page).locator('.grid-tile')).toHaveCount(4)
  await page.screenshot({ path: info.outputPath('modeles-grille.png') })
  await page.getByRole('textbox', { name: 'Chercher un fournisseur' }).fill('open')
  await expect(catalog(page).locator('.grid-tile')).toHaveCount(1)
  await page.getByRole('textbox', { name: 'Chercher un fournisseur' }).fill('')
  await catalog(page).getByRole('button', { name: 'Afficher en liste détaillée' }).click()
  await expect(row(page, 'Mistral')).toContainText('Inclus')
  await expect(row(page, 'OpenAI')).toHaveText(/OpenAI\s*À connecter/)
  await row(page, 'OpenAI').getByRole('button').first().click()

  const card = page.getByRole('region', { name: 'OpenAI', exact: true })
  const input = card.getByLabel('Ma clé · Clé d’API')
  await input.fill('sk-bad-key-0000')
  await card.getByRole('button', { name: 'Connecter' }).click()
  await expect(page.getByRole('alert')).toContainText('Clé refusée par le fournisseur.')

  await input.fill(KEY)
  await card.getByRole('button', { name: 'Connecter' }).click()
  await expect(card.locator('.connector-ready-line').filter({ hasText: '••••1234' })).toBeVisible()
  await expect(card).toContainText('passent par ta clé')
  // La clé ne reste nulle part dans la page.
  expect(await page.content()).not.toContain(KEY)
  await page.screenshot({ path: info.outputPath('modeles-cle-personnelle.png') })

  await card.getByRole('button', { name: 'Modèles' }).click()
  await expect(row(page, 'OpenAI')).toContainText('Ma clé ••••1234')
  await expect(row(page, 'OpenAI')).toContainText('Prêt')
  // Prêt : il rejoint « Mes fournisseurs ».
  await expect(mine(page).getByRole('button', { name: 'Ouvrir OpenAI' })).toBeVisible()

  // Catalogue relu : le modèle ouvert par la clé est proposé.
  await newConversation(page)
  await page.getByRole('button', { name: 'Changer d’agent ou de modèle' }).first().click()
  await expect(page.getByRole('option', { name: 'openai-m1' })).toBeVisible()
  await page.keyboard.press('Escape')

  // Retirer : deux clics.
  await openPanel(page, 'Modèles')
  await row(page, 'OpenAI').getByRole('button').first().click()
  await card.getByRole('button', { name: 'Retirer' }).click()
  await card.getByRole('button', { name: 'Confirmer' }).click()
  await expect(card.getByLabel('Ma clé · Clé d’API')).toBeVisible()
  expect(api.keyCalls).toEqual(['set:personal:openai', 'set:personal:openai', 'remove:personal:openai'])
})

test('membre sans clé personnelle autorisée : il sait pourquoi, aucun champ à remplir', async ({ page }) => {
  await mockApi(page, { role: 'member' })
  await page.goto('/')
  await openPanel(page, 'Modèles')
  await tile(page, 'Anthropic').click()
  const card = page.getByRole('region', { name: 'Anthropic', exact: true })
  await expect(card).toContainText('Pas encore disponible')
  await expect(card.locator('input')).toHaveCount(0)
})

test('administrateur : clé de l’organisation, puis clés personnelles autorisées pour ce fournisseur', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'admin' })
  await page.goto('/')
  await openPanel(page, 'Modèles')
  await tile(page, 'Google').click()
  const card = page.getByRole('region', { name: 'Google', exact: true })

  await card.getByLabel('Clé de l’organisation · Clé d’API').fill('AIza-organisation-9876')
  await card.getByRole('button', { name: 'Connecter' }).click()
  await expect(card.locator('.connector-admin .connector-ready-line')).toContainText('••••9876')
  await expect(card).toContainText('passent par la clé de l’organisation')

  await card.getByRole('switch', { name: 'Clés personnelles · Google' }).check()
  await expect(card.getByRole('switch', { name: 'Clés personnelles · Google' })).toBeChecked()
  await expect.poll(() => api.savedSettings.at(-1)?.personalKeyProviders).toEqual(['google'])
  // Autorisées : le champ « Ma clé » apparaît.
  await expect(card.getByLabel('Ma clé · Clé d’API')).toBeVisible()
  await page.screenshot({ path: info.outputPath('modeles-administrateur.png') })
})

test('choix du modèle : « Connecter un fournisseur » ouvre le panneau Modèles', async ({ page }) => {
  await mockApi(page, { role: 'member' })
  await page.goto('/')
  await newConversation(page)
  await page.getByRole('button', { name: 'Changer d’agent ou de modèle' }).first().click()
  await page.getByRole('button', { name: 'Connecter un fournisseur' }).click()
  await expect(tile(page, 'OpenAI')).toBeVisible()
})

test('administrateur : nouveau fournisseur (adresse refusée puis acceptée), modèle proposé, puis retiré', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'admin' })
  await page.goto('/')
  await openPanel(page, 'Modèles')
  await page.getByRole('button', { name: 'Nouveau fournisseur' }).click()

  const form = page.getByRole('form', { name: 'Nouveau fournisseur' })
  // Une photo, comme pour un connecteur.
  await form.locator('input[type=file][accept^=image]').setInputFiles({ name: 'routeur.png', mimeType: 'image/png', buffer: PNG })
  await expect(form.locator('.creation-photo img')).toHaveAttribute('src', /^data:image\/(webp|jpeg);base64,/)
  await form.getByLabel('Nom').fill('Routeur')
  await form.getByLabel('Adresse', { exact: true }).fill('https://localhost/v1')
  await form.getByLabel('Clé d’API (facultative)').fill('sk-routeur-secret-4321')
  await form.getByRole('button', { name: 'Ajouter' }).click()
  await expect(form.getByRole('alert')).toContainText('Adresse refusée')

  await form.getByLabel('Adresse', { exact: true }).fill('https://openrouter.ai/api/v1')
  await form.getByRole('button', { name: 'Ajouter' }).click()
  // Sa fiche s'ouvre : prêt, adresse et indice de la clé (administrateur).
  const card = page.getByRole('region', { name: 'Routeur', exact: true })
  await expect(card.locator('.connector-ready-line').first()).toContainText('2 modèles')
  await expect(card).toContainText('https://openrouter.ai/api/v1')
  await expect(card).toContainText('••••4321')
  expect(await page.content()).not.toContain('sk-routeur-secret-4321')
  await page.screenshot({ path: info.outputPath('modeles-personnalise.png') })

  // Dans la liste, puis dans le choix du modèle.
  await card.getByRole('button', { name: 'Modèles' }).click()
  await expect(tile(page, 'Routeur')).toBeVisible()
  await expect(mine(page).getByRole('button', { name: 'Ouvrir Routeur' }).locator('img')).toHaveAttribute('src', /^data:image\/(webp|png|jpeg)/)
  await page.screenshot({ path: info.outputPath('modeles-grille-personnalise.png') })
  await newConversation(page)
  await page.getByRole('button', { name: 'Changer d’agent ou de modèle' }).first().click()
  await expect(page.getByRole('option', { name: /Routeur · llama-70b/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // « ⋯ » de la tuile › Modifier : photo et nom pré-remplis ; seul le nom changé est envoyé.
  await openPanel(page, 'Modèles')
  await menuAction(mine(page), 'Routeur', 'Modifier')
  const edit = page.getByRole('form', { name: 'Modifier le fournisseur' })
  await expect(edit.getByRole('textbox', { name: 'Nom' })).toHaveValue('Routeur')
  await expect(edit.locator('.creation-photo img')).toHaveAttribute('src', /^data:image\//)
  await edit.getByRole('textbox', { name: 'Nom' }).fill('Routeur interne')
  await edit.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(tile(page, 'Routeur interne')).toBeVisible()

  // Retirer : deux clics.
  await tile(page, 'Routeur interne').click()
  await menuAction(page.getByRole('region', { name: 'Routeur interne', exact: true }), 'Routeur interne', 'Retirer', { confirm: true })
  await expect(tile(page, 'Routeur interne')).toHaveCount(0)
  expect(api.providerCalls).toEqual(['add:custom:Routeur', 'add:custom:Routeur', 'icon:cp-1:set', 'name:cp-1:Routeur interne', 'remove:cp-1'])
})

test('membre : voit les fournisseurs personnalisés, sans adresse, sans « Nouveau fournisseur » ni retrait', async ({ page }) => {
  await mockApi(page, { role: 'member', customProviders: [{ id: 'cp-1', name: 'Routeur', baseUrl: 'https://openrouter.ai/api/v1', hint: '4321' }] })
  await page.goto('/')
  await openPanel(page, 'Modèles')
  await expect(page.getByRole('button', { name: 'Nouveau fournisseur' })).toHaveCount(0)
  await tile(page, 'Routeur').click()
  const card = page.getByRole('region', { name: 'Routeur', exact: true })
  await expect(card).toContainText('2 modèles')
  await expect(card).not.toContainText('openrouter.ai')
  await expect(card).not.toContainText('4321')
  await expect(card.getByRole('button', { name: "Plus d'actions : Routeur" })).toHaveCount(0)
})

test('fournisseurs préréglés : listés, fermés d’office ; un administrateur connecte Groq avec la clé de l’organisation', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'admin', allowedPresets: ['groq'] })
  await page.goto('/')
  await openPanel(page, 'Modèles')
  // Les nouveaux fournisseurs sont là, y compris les hébergeurs français.
  for (const name of ['Groq', 'DeepSeek', 'OpenRouter', 'Hugging Face', 'Scaleway']) await expect(tile(page, name)).toBeVisible()
  await page.screenshot({ path: info.outputPath('fournisseurs.png') })

  await tile(page, 'Groq').click()
  const card = page.getByRole('region', { name: 'Groq', exact: true })
  await card.getByLabel('Clé de l’organisation · Clé d’API').fill('gsk_organisation_4321')
  await card.getByRole('button', { name: 'Connecter' }).click()
  await expect(card.locator('.connector-admin .connector-ready-line')).toContainText('••••4321')
  expect(api.keyCalls).toEqual(['set:organization:groq'])
})

test('serveur local : préréglage Ollama, adresse hors liste blanche refusée, puis ajouté', async ({ page }, info) => {
  const api = await mockApi(page, { role: 'admin' })
  await page.goto('/')
  await openPanel(page, 'Modèles')
  await page.getByRole('button', { name: 'Nouveau fournisseur' }).click()
  const card = page.getByRole('form', { name: 'Nouveau fournisseur' })
  await card.getByRole('radio', { name: 'Serveur local' }).click()
  await expect(card).toContainText('Seules les adresses autorisées par la plateforme')

  // Adresse interne hors liste : refusée, avec la raison.
  await card.getByLabel('Préréglage').selectOption('Ollama')
  await expect(card.getByLabel('Adresse', { exact: true })).toHaveValue('http://localhost:11434/v1')
  await card.getByLabel('Adresse', { exact: true }).fill('http://169.254.169.254/latest')
  await card.getByRole('button', { name: 'Ajouter' }).click()
  await expect(card.getByRole('alert')).toContainText('Adresse hors de la liste autorisée par la plateforme')

  // Préréglage : ajouté, présenté comme serveur local.
  await card.getByLabel('Préréglage').selectOption('LM Studio')
  await card.getByRole('button', { name: 'Ajouter' }).click()
  await expect(page.getByRole('region', { name: 'LM Studio', exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('serveur-local.png') })
  expect(api.providerCalls).toEqual(['add:local:Ollama', 'add:local:LM Studio'])
})
