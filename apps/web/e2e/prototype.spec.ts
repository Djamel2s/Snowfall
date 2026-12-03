import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { mockApi } from './mock-api'

// Maquette (bloc ```prototype) : le HTML du modèle s'affiche avec le kit Snowfall,
// SOUS LA CSP DE PRODUCTION du cadre, et vit (écrans, fenêtre, onglets, interrupteur,
// message) grâce au seul moteur du kit. Le code du modèle, lui, ne s'exécute jamais.

const nginx = readFileSync(fileURLToPath(new URL('../../../infra/nginx/artifact-headers.conf', import.meta.url)), 'utf8')
const csp = /Content-Security-Policy "([^"]+)"/.exec(nginx)![1]!

const prototype = `<div class="app" data-device="mobile" data-accent="#E11D48" data-title="Réservation">
  <section class="screen" data-screen="accueil" data-title="Accueil">
    <header class="topbar"><span class="title">Salles</span><button class="icon-btn" data-open="filtres"><i data-icon="filter"></i></button></header>
    <div class="content stack">
      <div class="hero"><h1>Réservez une salle</h1><p class="muted">3 salles libres maintenant</p></div>
      <div class="tabs"><button data-tab="jour" aria-selected="true">Aujourd'hui</button><button data-tab="semaine">Semaine</button></div>
      <div data-panel="jour" class="list">
        <div class="item" data-go="salle"><span class="avatar">A</span><div class="body"><div>Atlas</div><div class="muted small">8 places</div></div><i data-icon="chevron-right"></i></div>
      </div>
      <div data-panel="semaine" hidden><p>Planning de la semaine</p></div>
      <img src="x" onerror="document.documentElement.dataset.pwned='onerror'">
      <a href="javascript:document.documentElement.dataset.pwned='lien'">Lien piégé</a>
      <svg><a><set attributeName="href" to="javascript:document.documentElement.dataset.pwned='svg'"/><text y="20">svg</text></a></svg>
      <script>document.documentElement.dataset.pwned = 'script'</script>
      <p>fin</script><script>document.documentElement.dataset.pwned = 'json'</script></p>
      <div style="background:url(https://pistage.example/p.png)">Fond</div>
    </div>
    <nav class="tabbar"><button data-go="accueil"><i data-icon="home"></i>Accueil</button><button data-go="salle"><i data-icon="calendar"></i>Salle</button></nav>
  </section>
  <section class="screen" data-screen="salle" data-title="Salle Atlas">
    <header class="topbar"><button class="icon-btn" data-back><i data-icon="arrow-left"></i></button><span class="title">Atlas</span></header>
    <div class="content stack">
      <div class="row between"><span>Écran</span><button class="switch" aria-checked="false" aria-label="Écran"></button></div>
      <button class="btn primary block" data-toast="Salle réservée">Réserver</button>
    </div>
  </section>
  <div class="sheet" id="filtres"><div class="stack"><h2>Filtres</h2><button class="btn block" data-close>Appliquer</button></div></div>
</div>`

const answer = `Voici la maquette :\n\n\`\`\`prototype\n${prototype}\n\`\`\``

test('maquette : écrans, fenêtre, onglets, interrupteur, message ; code du modèle neutralisé ; aucune violation de CSP', async ({ page }, info) => {
  await mockApi(page, { answer })
  await page.route('**/artifact/prototype.html', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } })
  })
  const violations: string[] = []
  const requests: string[] = []
  await page.exposeFunction('__cspViolation', (text: string) => violations.push(text))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) =>
      (window as unknown as { __cspViolation: (text: string) => void }).__cspViolation(`${location.pathname} ${event.violatedDirective} ${event.blockedURI}`),
    )
  })
  page.on('request', (request) => {
    if (request.frame() !== page.mainFrame()) requests.push(request.url())
  })

  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Fais la maquette d’une appli de réservation de salles')
  await page.keyboard.press('Enter')
  // Carte du chat : le nom de l'application (pas celui du premier écran), et l'appareil en miniature.
  const card = page.locator('.md-proto-open')
  await expect(card).toContainText('Maquette Réservation')
  await expect(card).toContainText('2 écrans · Mobile')
  const thumb = page.frameLocator('.md-proto-frame iframe')
  await expect(thumb.locator('html.sf-thumb[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })
  await expect(thumb.locator('.sf-toolbar')).toBeHidden()
  expect(await page.locator('.md-proto-frame iframe').getAttribute('sandbox')).toBe('allow-scripts')
  const frame = page.frameLocator('.artifact-panel iframe')
  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })
  const home = frame.locator('[data-screen="accueil"]')
  await expect(home).toBeVisible()
  await expect(home.locator('svg.sf-icon').first()).toBeVisible()
  await page.screenshot({ path: info.outputPath('accueil.png') })

  // Onglets.
  await frame.getByRole('button', { name: 'Semaine' }).click()
  await expect(frame.getByText('Planning de la semaine')).toBeVisible()
  // Fenêtre.
  await home.locator('[data-open="filtres"]').click()
  await expect(frame.locator('#filtres')).toBeVisible()
  await frame.getByRole('button', { name: 'Appliquer' }).click()
  await expect(frame.locator('#filtres')).toBeHidden()
  // Lien piégé : cliqué, il ne fait rien.
  await frame.getByText('Lien piégé').click()
  // Navigation, interrupteur, message, retour.
  await frame.getByRole('button', { name: 'Salle', exact: true }).click()
  const room = frame.locator('[data-screen="salle"]')
  await expect(room).toBeVisible()
  await expect(home).toBeHidden()
  await room.getByRole('button', { name: 'Écran' }).click()
  await expect(room.getByRole('button', { name: 'Écran' })).toHaveAttribute('aria-checked', 'true')
  await room.getByRole('button', { name: 'Réserver' }).click()
  await expect(frame.getByRole('status')).toHaveText('Salle réservée')
  await page.screenshot({ path: info.outputPath('salle.png') })
  await room.locator('[data-back]').click()
  await expect(home).toBeVisible()
  // Barre de la maquette : écran choisi, appareil.
  await frame.getByRole('combobox', { name: 'Écran' }).selectOption('salle')
  await expect(room).toBeVisible()
  await frame.getByRole('button', { name: 'Ordinateur' }).click()
  await expect(frame.locator('.sf-device')).toHaveAttribute('data-device', 'desktop')

  // Le code du modèle n'a jamais tourné : ni script, ni onerror, ni lien, ni animation SVG.
  expect(await frame.locator('html').getAttribute('data-pwned')).toBeNull()
  expect(await frame.locator('script:not(#sf-source)').count()).toBe(1)
  expect(await frame.locator('[onerror], set').count()).toBe(0)
  expect(violations.filter((violation) => violation.startsWith('/artifact/'))).toEqual([])
  // Le cadre ne charge rien d'autre que sa propre page (l'image « x » piégée n'est jamais demandée).
  expect(requests.filter((url) => !url.endsWith('/artifact/prototype.html'))).toEqual([])
})

test('maquette téléchargée : page autonome (kit inclus), le HTML du modèle y est une donnée', async ({ page }) => {
  await mockApi(page, { answer })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Maquette')
  await page.keyboard.press('Enter')
  await expect(page.locator('.artifact-panel')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.locator('.artifact-panel').getByRole('button', { name: 'Télécharger' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('maquette-reservation.html')
  const html = readFileSync(await file.path(), 'utf8')
  expect(html).toContain('.sf-device')
  expect(html).toContain('id="sf-source"')
  // Aucune balise du modèle n'apparaît telle quelle : « < » est échappé dans le bloc JSON.
  expect(html).not.toContain("<script>document.documentElement.dataset.pwned")
  expect(html).not.toContain('<img src="x" onerror')
})

const dashboard = `<div class="app" data-device="desktop" data-accent="#0EA5E9" data-title="Pilotage des ventes">
  <div class="layout">
    <nav class="sidebar"><div class="brand"><span class="avatar">P</span>Polaris</div>
      <a data-go="tableau"><i data-icon="chart"></i>Tableau</a><a data-go="clients"><i data-icon="users"></i>Clients</a></nav>
    <section class="screen main" data-screen="tableau" data-title="Tableau de bord">
      <div class="stack">
        <div class="row between"><h1>Ventes</h1><button class="btn primary" data-open="nouveau"><i data-icon="plus"></i>Nouvelle vente</button></div>
        <div class="grid three">
          <div class="card stat"><span class="label">Chiffre d'affaires</span><span class="value">4,2 M€</span><span class="trend up">+18 %</span></div>
          <div class="card stat"><span class="label">Marge</span><span class="value">22 %</span><span class="trend up">+2 pts</span></div>
          <div class="card stat"><span class="label">Clients</span><span class="value">128</span><span class="trend down">-3</span></div>
        </div>
        <table class="table"><tr><th>Client</th><th>Montant</th><th>Statut</th></tr><tr><td>Atlas</td><td>12 000 €</td><td><span class="badge success">Payé</span></td></tr></table>
      </div>
    </section>
    <section class="screen main" data-screen="clients" data-title="Clients"><h1>Clients</h1><div class="empty"><i data-icon="users"></i>Aucun client filtré</div></section>
  </div>
  <div class="modal" id="nouveau"><div class="stack"><h2>Nouvelle vente</h2><label class="field">Client<input placeholder="Nom"></label><button class="btn primary block" data-close>Enregistrer</button></div></div>
</div>`

test('maquette « ordinateur » : barre latérale, indicateurs ; en mobile, une colonne (selon la largeur de l’appareil)', async ({ page }, info) => {
  await mockApi(page, { answer: `Maquette :\n\n\`\`\`prototype\n${dashboard}\n\`\`\`` })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Tableau de bord des ventes')
  await page.keyboard.press('Enter')
  const frame = page.frameLocator('.artifact-panel iframe')
  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })
  await expect(frame.locator('.sf-device')).toHaveAttribute('data-device', 'desktop')
  await expect(frame.locator('.sidebar [data-go="tableau"]')).toHaveAttribute('aria-current', 'page')
  await page.screenshot({ path: info.outputPath('ordinateur.png') })
  await frame.locator('.sidebar [data-go="clients"]').click()
  await expect(frame.getByText('Aucun client filtré')).toBeVisible()
  await frame.locator('.sidebar [data-go="tableau"]').click()

  await frame.getByRole('button', { name: 'Mobile' }).click()
  const columns = await frame.locator('.grid.three').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length)
  expect(columns).toBe(1)
  await page.screenshot({ path: info.outputPath('mobile.png') })
})

test('maquette en cours d’écriture : carte « Création en cours » non cliquable, puis aperçu complet ouvert d’office', async ({ page }) => {
  await mockApi(page, { answer })
  // La réponse s'arrête au milieu de la maquette, jusqu'à ce que le test la libère.
  await page.addInitScript(() => {
    const original = window.fetch.bind(window)
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    ;(window as unknown as { __release: () => void }).__release = () => release()
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (init?.method !== 'POST' || !/\/conversations\/[^/]+\/messages$/.test(new URL(url, location.href).pathname)) return original(input, init)
      const response = await original(input, init)
      const events = (await response.text()).split('\n\n').filter(Boolean).map((event) => `${event}\n\n`)
      const half = Math.floor(events.length / 2)
      const encoder = new TextEncoder()
      const body = new ReadableStream({
        async start(controller) {
          for (const event of events.slice(0, half)) controller.enqueue(encoder.encode(event))
          await gate
          for (const event of events.slice(half)) controller.enqueue(encoder.encode(event))
          controller.close()
        },
      })
      return new Response(body, { status: 200, headers: response.headers })
    }
  })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Fais la maquette d’une appli de réservation de salles')
  await page.keyboard.press('Enter')

  const pending = page.locator('.md-proto.pending')
  await expect(pending).toContainText('Création en cours')
  await expect(pending).toContainText('Maquette Réservation')
  // Rien à ouvrir tant que la maquette s'écrit : un aperçu à moitié fait serait faux et resterait figé.
  await expect(page.locator('button.md-proto-open')).toHaveCount(0)
  await expect(page.locator('.md-proto-frame')).toHaveCount(0)
  await expect(page.locator('.artifact-panel')).toHaveCount(0)

  await page.evaluate(() => (window as unknown as { __release: () => void }).__release())
  await expect(pending).toHaveCount(0)
  await expect(page.locator('button.md-proto-open')).toContainText('2 écrans · Mobile')
  const frame = page.frameLocator('.artifact-panel iframe')
  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })
  await expect(frame.locator('[data-screen="salle"]')).toHaveCount(1)
})

const social = `<div class="app" data-device="mobile" data-accent="#6366F1" data-title="Pulse">
  <section class="screen" data-screen="fil" data-title="Fil">
    <header class="topbar"><span class="title">Pulse</span><button class="icon-btn"><i data-icon="bell"></i></button></header>
    <div class="content stack">
      <div class="stories"><div><span class="avatar ring" data-name="Julie Durand"></span>Julie</div><div><span class="avatar ring"></span><span>Thomas</span></div></div>
      <article class="card">
        <div class="row"><span class="avatar" data-name="Alexandre Martin"></span><div class="body"><b>Alexandre Martin</b></div><button class="icon-btn"><i data-icon="more"></i></button></div>
        <div class="img wide" data-label="Randonnée"></div>
        <div class="actions"><button data-toggle><i data-icon="heart"></i>142</button><button><i data-icon="comment"></i>24</button><button class="end"><i data-icon="share"></i></button></div>
      </article>
    </div>
    <nav class="tabbar"><button data-go="fil"><i data-icon="home"></i>Accueil</button><button class="fab" data-open="publier"><i data-icon="plus"></i></button><button><i data-icon="user"></i>Profil</button></nav>
  </section>
  <div class="sheet" id="publier"><div class="stack"><h2>Nouvelle publication</h2><button class="btn block" data-close>Fermer</button></div></div>
</div>`

test('kit : initiales et couleur des avatars, icônes voisines, images, bouton flottant, j’aime', async ({ page }, info) => {
  await mockApi(page, { answer: `\`\`\`prototype\n${social}\n\`\`\`` })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Maquette réseau social')
  await page.keyboard.press('Enter')
  const frame = page.frameLocator('.artifact-panel iframe')
  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })

  // Un vrai téléphone : heure, indicateurs, îlot, barre d'accueil.
  await expect(frame.locator('.sf-status')).toContainText('9:41')
  // Sur un vrai petit écran, la maquette prend tout l'écran : pas de cadre dessiné autour.
  if (info.project.name === 'bureau') {
    await expect(frame.locator('.sf-island')).toBeVisible()
    await expect(frame.locator('.sf-home')).toBeVisible()
  }

  // Initiales : data-name, sinon le nom écrit à côté.
  const avatars = frame.locator('.avatar')
  await expect(avatars.nth(0)).toHaveText('JD')
  await expect(avatars.nth(1)).toHaveText('T')
  await expect(avatars.nth(2)).toHaveText('AM')
  const colors = await avatars.evaluateAll((items) => items.map((item) => getComputedStyle(item).backgroundColor))
  expect(new Set(colors).size).toBeGreaterThan(1)

  // « more » est trois points, « comment » la bulle : jamais l'icône de secours (info).
  const pathOf = (selector: string) => frame.locator(selector).evaluate((element) => element.querySelector('path')!.getAttribute('d'))
  const more = await pathOf('.card .row .icon-btn')
  const comment = await pathOf('.actions button:nth-child(2)')
  expect(more).toContain('M5 12h.01')
  expect(comment).toBe('M4 5h16v11H9l-5 4z')

  // Image d'exemple : dégradé et icône.
  const image = frame.locator('.img')
  await expect(image.locator('svg.sf-icon')).toHaveCount(1)
  expect(await image.evaluate((element) => element.style.getPropertyValue('--img-a'))).toMatch(/^hsl\(/)

  // Bouton flottant : dans la barre du bas, plus haut qu'elle, et il ouvre la fenêtre.
  const fab = frame.locator('.tabbar > .fab')
  const [fabBox, barBox] = [await fab.boundingBox(), await frame.locator('.tabbar').boundingBox()]
  expect(fabBox!.y).toBeLessThan(barBox!.y)
  await fab.click()
  await expect(frame.locator('#publier')).toBeVisible()
  await frame.getByRole('button', { name: 'Fermer' }).click()

  // J'aime : bascule.
  const like = frame.locator('.actions button').first()
  await like.click()
  await expect(like).toHaveAttribute('aria-pressed', 'true')
  await page.screenshot({ path: info.outputPath('social.png') })
})

const dating = `<div class="app" data-device="desktop" data-accent="#FD297B" data-title="Flamme">
  <div class="layout">
    <aside class="sidebar" style="width: 900px; display: none; color: rgb(220, 38, 38)">
      <span class="logo"><i data-icon="zap"></i>Flamme</span>
      <div class="list"><div class="item"><span class="avatar" data-name="Julie Bernard"></span><div class="body"><div>Julie</div></div></div></div>
    </aside>
    <main class="main center">
      <div class="img tall" data-label="Chloé"><div class="overlay"><h2>Chloé, 26</h2><p class="muted">À 3 km</p></div></div>
      <div class="row"><button class="btn round lg danger" data-toast="Passer"><i data-icon="x"></i></button><button class="btn round lg success" data-open="match" style="position: fixed; top: 0"><i data-icon="heart"></i></button></div>
    </main>
  </div>
  <div class="modal" id="match" style="display: none;"><div class="stack"><h2>C’est un match !</h2><button class="btn block" data-close>Continuer</button></div></div>
</div>`

test('kit : la mise en page reste au kit (style du modèle filtré), photo avec texte, boutons ronds', async ({ page }) => {
  await mockApi(page, { answer: `\`\`\`prototype\n${dating}\n\`\`\`` })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Maquette appli de rencontre')
  await page.keyboard.press('Enter')
  const frame = page.frameLocator('.artifact-panel iframe')
  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })

  // Style du modèle : la couleur reste, la taille et « display:none » disparaissent.
  const sidebar = frame.locator('.sidebar')
  await expect(sidebar).toBeVisible()
  const style = (await sidebar.getAttribute('style')) ?? ''
  expect(style).toContain('color')
  expect(style).not.toMatch(/width|display/)
  // Photo : le texte est par-dessus, sans l'icône ni la légende d'exemple.
  await expect(frame.locator('.img.tall .overlay')).toContainText('Chloé, 26')
  expect(await frame.locator('.img.tall > svg.sf-icon').evaluate((icon) => getComputedStyle(icon).display)).toBe('none')
  // Bouton rond : rond, et sa position « fixed » écrite à la main est ignorée.
  const like = frame.locator('.btn.round.success')
  const box = await like.boundingBox()
  expect(Math.round(box!.width)).toBe(Math.round(box!.height))
  expect(await like.evaluate((button) => getComputedStyle(button).position)).not.toBe('fixed')
  // Fenêtre marquée « display:none » par le modèle : elle s'ouvre quand même.
  await like.click()
  await expect(frame.locator('#match')).toBeVisible()
})

// Structure réelle (Gemini, 22 novembre) : barre latérale sans .layout, balises inventées.
const freeform = `<div class="app" data-title="Strivia" data-device="desktop">
  <div class="sidebar">
    <div class="logo">Strivia</div>
    <list>
      <item data-go="accueil" class="active"><i data-icon="home"></i> Accueil</item>
      <item data-go="stats"><i data-icon="chart"></i> Statistiques</item>
    </list>
  </div>
  <main class="main">
    <section class="screen" data-screen="accueil" data-title="Accueil"><h1>Bonjour Alex</h1></section>
    <section class="screen" data-screen="stats" data-title="Statistiques"><card><stat><div class="value">142</div><div class="label">Quiz joués</div></stat></card></section>
  </main>
</div>`

test('kit : barre latérale sans .layout et balises inventées (<list>, <item>) gardent une vraie mise en page ordinateur', async ({ page }) => {
  await mockApi(page, { answer: `\`\`\`prototype\n${freeform}\n\`\`\`` })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Maquette Strivia sur ordinateur')
  await page.keyboard.press('Enter')
  const frame = page.frameLocator('.artifact-panel iframe')
  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })

  // Ordinateur : barre latérale À CÔTÉ du contenu, pas au-dessus.
  const side = await frame.locator('.sidebar').boundingBox()
  const main = await frame.locator('main.main').boundingBox()
  expect(main!.x).toBeGreaterThanOrEqual(side!.x + side!.width - 1)
  expect(Math.abs(main!.y - side!.y)).toBeLessThan(2)
  // <item> devient une brique du kit, et le lien courant suit l'écran (plus de double « active »).
  await expect(frame.locator('div.list > div.item')).toHaveCount(2)
  await frame.locator('.item[data-go="stats"]').click()
  await expect(frame.locator('.card .stat .value')).toHaveText('142')
  await expect(frame.locator('.item[data-go="accueil"]')).not.toHaveClass(/active/)
  await expect(frame.locator('.item[data-go="stats"]')).toHaveAttribute('aria-current', 'page')

  // Mobile : la navigation devient une rangée en haut, le contenu dessous.
  await frame.getByRole('button', { name: 'Mobile' }).click()
  const top = await frame.locator('.sidebar').boundingBox()
  const below = await frame.locator('main.main').boundingBox()
  expect(below!.y).toBeGreaterThanOrEqual(top!.y + top!.height - 1)
  expect(top!.height).toBeLessThan(90)
})

// Atelier : trois écrans reliés, un style imposé (material), un composant de l'organisation
// (piégé : script, onerror) et un composant supprimé de la bibliothèque.
const NL = String.fromCharCode(10)
const FENCE = '```'
const studio = `<div class="app" data-title="Atelier" data-device="mobile" data-system="material" data-accent="#7C3AED">
  <section class="screen" data-screen="liste" data-title="Liste"><header class="topbar"><span class="title">Projets</span></header><div class="content stack"><div class="card" data-go="detail"><h3>Refonte</h3></div><button class="btn primary" data-go="nouveau">Nouveau</button></div><nav class="tabbar"><button data-go="liste"><i data-icon="home"></i>Accueil</button><button data-go="detail"><i data-icon="file"></i>Détail</button></nav></section>
  <section class="screen" data-screen="detail" data-title="Détail"><div class="content"><button class="btn" data-back>Retour</button><button class="btn" data-go="nouveau">Dupliquer</button></div></section>
  <section class="screen" data-screen="nouveau" data-title="Nouveau"><div class="content stack"><div class="card" id="carte-a">Carte A</div><div data-component="Carte quiz"></div><div data-component="Inconnu"></div></div></section>
</div>`
const studioAnswer = [FENCE + 'prototype', studio, FENCE].join(NL)
const quiz = {
  id: 'c1',
  name: 'Carte quiz',
  html: '<div class="card"><h3>Quiz du jour</h3><script>document.documentElement.dataset.pwned = "composant"</script><img src="x" onerror="document.documentElement.dataset.pwned = 1"></div>',
  mine: false,
  canDelete: false,
  createdAt: '2026-11-22T08:00:00.000Z',
}

test('kit : systèmes de design (choisi par le modèle, changeable), plan des écrans, composants de l’organisation nettoyés', async ({ page }) => {
  await mockApi(page, { answer: studioAnswer, designComponents: [quiz] })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Maquette atelier')
  await page.keyboard.press('Enter')
  const frame = page.frameLocator('.artifact-panel iframe')
  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })

  // Style choisi par le modèle, puis changé dans la barre : le bleu France s'impose au DSFR.
  await expect(frame.locator('html')).toHaveAttribute('data-system', 'material')
  const primary = frame.locator('[data-screen="liste"] .btn.primary')
  expect(await primary.evaluate((button) => getComputedStyle(button).borderRadius)).toBe('20px')
  await frame.locator('select.sf-system').selectOption('dsfr')
  expect(await primary.evaluate((button) => getComputedStyle(button).backgroundColor)).toBe('rgb(0, 0, 145)')
  expect(await primary.evaluate((button) => getComputedStyle(button).borderRadius)).toBe('0px')

  // Plan : trois écrans, trois liens (la barre du bas, commune, n'en compte aucun).
  await frame.getByRole('button', { name: 'Plan' }).click()
  await expect(frame.locator('.sf-map-tile')).toHaveCount(3)
  await expect(frame.locator('.sf-map')).toHaveAttribute('data-links', '3')
  await frame.locator('.sf-map-tile[data-target="nouveau"]').click()
  await expect(frame.locator('.sf-map')).toHaveCount(0)
  await expect(frame.locator('[data-screen="nouveau"]')).toHaveClass(/sf-active/)

  // Composant de l'organisation : inséré et nettoyé ; composant disparu : un emplacement visible.
  await expect(frame.locator('.sf-instance').first()).toContainText('Quiz du jour')
  await expect(frame.locator('.sf-missing')).toHaveText('Inconnu')
  await expect(frame.locator('.sf-instance script, .sf-instance img[onerror]')).toHaveCount(0)
  await expect(frame.locator('html[data-pwned]')).toHaveCount(0)
})

test('choisir un élément : l’enregistrer comme composant, ou le modifier dans le chat (seul l’élément est réécrit)', async ({ page }) => {
  const sent: string[] = []
  await mockApi(page, {
    answer: (content) => {
      sent.push(content)
      return content.includes(FENCE + 'prototype-target')
        ? ['Voici la carte :', '', FENCE + 'prototype-edit', '<div class="card" id="carte-a">Carte B agrandie</div>', FENCE].join(NL)
        : studioAnswer
    },
    designComponents: [quiz],
  })
  const saved: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/design-components')) saved.push(request.postData() ?? '')
  })
  await page.goto('/')
  await page.getByPlaceholder(/Posez votre question/).fill('Maquette atelier')
  await page.keyboard.press('Enter')
  const panel = page.locator('.artifact-panel')
  const frame = page.frameLocator('.artifact-panel iframe')
  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })
  await frame.locator('select[aria-label="Écran"]').selectOption('nouveau')

  // Mode choix : un clic désigne l'élément au lieu d'agir.
  await panel.getByRole('button', { name: 'Choisir un élément' }).click()
  await frame.locator('#carte-a').click()
  await expect(panel.locator('.artifact-pick')).toContainText('Carte A')
  await panel.getByPlaceholder('Nom du composant').fill('Carte A')
  await panel.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(panel.getByRole('status')).toContainText('Composant « Carte A » enregistré')
  // Enregistré tel que le modèle l'a écrit (pas le rendu du kit, ni ses adresses).
  expect(JSON.parse(saved[0]!)).toEqual({ name: 'Carte A', html: '<div class="card" id="carte-a">Carte A</div>' })
  await panel.getByRole('tab', { name: 'Composants' }).click()
  await expect(panel.locator('.artifact-library li')).toHaveText(['Carte A', 'Carte quiz'])
  await panel.getByRole('tab', { name: 'Aperçu' }).click()

  await expect(frame.locator('html[data-sf-ready="true"]')).toHaveCount(1, { timeout: 15_000 })
  await frame.locator('select[aria-label="Écran"]').selectOption('nouveau')
  await panel.getByRole('button', { name: 'Choisir un élément' }).click()
  await frame.locator('#carte-a').click()
  await panel.getByRole('button', { name: 'Modifier dans le chat' }).click()
  await expect(page.locator('.composer-target')).toContainText('Carte A')
  await page.locator('textarea[aria-label]').last().fill('Agrandis-la')
  await page.keyboard.press('Enter')

  // Message envoyé : le texte, puis l'élément ciblé (adresse, empreinte, HTML d'origine).
  await expect.poll(() => sent.length).toBe(2)
  const [text, block] = sent[1]!.split(NL + NL)
  expect(text).toBe('Agrandis-la')
  const lines = block!.split(NL)
  expect(lines[0]).toBe(FENCE + 'prototype-target')
  expect(lines[1]).toMatch(/^<!-- sf-path=[0-9.]+ sf-base=[0-9a-f]{8} -->$/)
  expect(lines.slice(2)).toEqual(['<div class="card" id="carte-a">Carte A</div>', FENCE])
  const mine = page.locator('.message-user').last()
  await expect(mine).toContainText('Agrandis-la')
  await expect(mine.locator('.message-target')).toContainText('Carte A')
  await expect(mine).not.toContainText('sf-path')
  // Réponse : la maquette complète, l'élément remplacé, le reste intact ; ouverte d'office.
  await expect(page.locator('.md-proto')).toHaveCount(2)
  await expect(frame.locator('[data-screen="nouveau"]')).toContainText('Carte B agrandie', { timeout: 15_000 })
  await expect(frame.locator('[data-screen="nouveau"]')).not.toContainText('Carte A')
  await expect(frame.locator('[data-screen]')).toHaveCount(3)
  await expect(frame.locator('[data-screen="liste"]')).toContainText('Refonte')
})
