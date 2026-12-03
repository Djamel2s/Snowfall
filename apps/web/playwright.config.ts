import { defineConfig, devices } from '@playwright/test'

// Tests d'écran : l'interface réelle (Vite) dans un vrai navigateur, l'API
// remplacée par des réponses fictives (e2e/mock-api.ts). Ils vérifient ce que
// voit l'utilisateur, sur bureau et sur mobile ; la sécurité de l'API est
// testée côté API.
//
// Navigateur : le Chromium de Playwright, en local comme en CI (même version,
// fixée par @playwright/test) : npx playwright install chromium.
const PORT = 5179

export default defineConfig({
  testDir: './e2e',
  // Vite compile tout avant le premier test (sinon : délais dépassés au démarrage).
  globalSetup: './e2e/warmup.ts',
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // Un second essai, en local aussi. Le 27 novembre, plusieurs tests sont tombés
  // au même instant : toutes leurs requêtes ont échoué en net::ERR_NETWORK_CHANGED.
  // Quand Windows signale un changement de réseau (cartes virtuelles Hyper-V, WSL,
  // VMware…), le navigateur annule tout ce qui est en cours, même vers 127.0.0.1 ;
  // la page ne démarre jamais. Rien à voir avec l'application. Un test qui ne passe
  // qu'au second essai reste signalé « flaky » dans le résumé : rien n'est caché.
  retries: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'bureau', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
})
