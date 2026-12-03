import { chromium, type FullConfig } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Préchauffage, une fois avant la suite : Vite compile les modules à la première
 * demande. Sans cela, les premiers tests attendaient la compilation et pouvaient
 * dépasser leur délai de 30 s (constaté le 20 novembre), surtout quand Vite découvre
 * une dépendance et recharge la page. On charge l'application, puis chaque composant
 * (y compris ceux chargés à la demande).
 */
export default async function warmup(config: FullConfig) {
  const project = config.projects[0]!
  const baseURL = project.use.baseURL!
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.goto(baseURL, { waitUntil: 'load', timeout: 120_000 })
    const folder = join(dirname(config.configFile ?? join(process.cwd(), 'playwright.config.ts')), 'src', 'components')
    const modules = readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.tsx'))
      .map((name) => `/src/components/${name.split('\\').join('/')}`)
    // Vite peut découvrir des dépendances, les préparer, puis recharger la page : on attend et on recommence.
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await page.evaluate((paths) => Promise.all(paths.map((path) => import(/* @vite-ignore */ path).catch(() => undefined))), modules)
        break
      } catch (error) {
        if (!String(error).includes('Execution context was destroyed')) throw error
        await page.waitForLoadState('load', { timeout: 120_000 })
      }
    }
  } finally {
    await browser.close()
  }
}
