import { expect, test, type Page } from '@playwright/test'
import { mockApi } from './mock-api'

// Parcours : « + Nouveau … » ouvre, à la place de la liste, un studio comme celui
// des agents, avec tout ce qu'il faut dès la création : photo, nom, ressources
// liées. Échap ou Retour revient à la liste sans rien créer.

const PHOTO = {
  name: 'photo.png',
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAMElEQVR4nGNgiDoBR/9hAJ8gaarhGohVDdFAvGoQlyTVCA0keJ001cihNBqsQypYAWF86nQX0wxzAAAAAElFTkSuQmCC', 'base64'),
}

async function openPanel(page: Page, name: string) {
  await page.getByPlaceholder(/Posez votre question/).waitFor()
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' })
  if (!(await page.locator('.sidebar.sidebar-open').count()) && (await menu.isVisible().catch(() => false))) await menu.click()
  await page.getByRole('button', { name, exact: true }).first().click()
}

test('projet : photo, nom et bases de connaissances dès la création ; Échap ne crée rien', async ({ page }, info) => {
  const api = await mockApi(page, { knowledgeBases: [{ id: 'kb-contrats', name: 'Contrats' }, { id: 'kb-rh', name: 'RH' }] })
  await page.goto('/')
  await openPanel(page, 'Projets')

  // Échap : fermée, rien de créé.
  await page.getByRole('button', { name: 'Nouveau projet' }).click()
  await expect(page.getByRole('form', { name: 'Nouveau projet' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('form', { name: 'Nouveau projet' })).toHaveCount(0)
  expect(api.projectCalls).toEqual([])

  await page.getByRole('button', { name: 'Nouveau projet' }).click()
  const dialog = page.getByRole('form', { name: 'Nouveau projet' })
  // Rien sans nom.
  await expect(dialog.getByRole('button', { name: 'Créer' })).toBeDisabled()
  await dialog.locator('input[type=file][accept^=image]').setInputFiles(PHOTO)
  await expect(dialog.locator('.creation-photo img')).toBeVisible()
  await dialog.getByLabel('Nom du projet').fill('Dossier Orion')
  // Comme dans le studio d'agent : « Rattacher une base ».
  await dialog.getByRole('button', { name: 'Rattacher une base' }).click()
  await dialog.getByRole('combobox', { name: 'Rattacher une base' }).selectOption({ label: 'Contrats' })
  await expect(dialog.getByText('Contrats')).toBeVisible()
  await page.screenshot({ path: info.outputPath('nouveau-projet.png') })
  await dialog.getByRole('button', { name: 'Créer' }).click()

  await expect(dialog).toHaveCount(0)
  await expect.poll(() => api.projectCalls).toEqual(['create:Dossier Orion', 'icon:Dossier Orion:photo'])
  await expect.poll(() => api.kbCalls.filter((call) => call.startsWith('link:projects:'))).toHaveLength(1)
  expect(api.kbCalls.find((call) => call.startsWith('link:projects:'))).toMatch(/:1$/)
})

test('base de connaissances : photo, nom, fichiers et confidentialité dès la création, puis elle s’ouvre', async ({ page }, info) => {
  const api = await mockApi(page)
  await page.goto('/')
  await openPanel(page, 'Connaissances')
  await page.getByRole('button', { name: 'Nouvelle base' }).click()
  const dialog = page.getByRole('form', { name: 'Nouvelle base' })
  await dialog.getByLabel('Nom de la base').fill('Contrats clients')
  await dialog.getByLabel('Ajouter des fichiers').setInputFiles([
    { name: 'cgv.txt', mimeType: 'text/plain', buffer: Buffer.from('Conditions générales') },
    { name: 'devis.txt', mimeType: 'text/plain', buffer: Buffer.from('Devis') },
  ])
  // Un fichier retiré avant l'envoi n'est pas envoyé.
  await dialog.getByRole('button', { name: 'Retirer devis.txt' }).click()
  await dialog.getByRole('switch', { name: /Confidentiel/ }).check()
  await page.screenshot({ path: info.outputPath('nouvelle-base.png') })
  await dialog.getByRole('button', { name: 'Créer' }).click()

  await expect(dialog).toHaveCount(0)
  await expect.poll(() => api.kbCalls).toEqual(['create:Contrats clients', 'update:{"confidential":true}', 'file:cgv.txt:root'])
  // La base s'ouvre : on y range ensuite ses documents.
  await expect(page.getByText('cgv.txt')).toBeVisible()
})
