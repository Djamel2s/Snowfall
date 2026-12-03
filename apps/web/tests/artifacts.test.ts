import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { artifactFileName, artifactKind, artifactsIn, artifactTitle, wantsCode } from '../src/lib/artifacts.ts'
import { repairMermaid } from '../src/lib/mermaid-repair.ts'

describe('Artifacts : détection', () => {
  it('reconnaît les blocs affichables, et seulement eux', () => {
    assert.equal(artifactKind('html', '<p>x</p>'), 'html')
    assert.equal(artifactKind('svg', '<svg></svg>'), 'svg')
    assert.equal(artifactKind('xml', '  <svg viewBox="0 0 1 1"></svg>'), 'svg')
    assert.equal(artifactKind('xml', '<note/>'), null)
    assert.equal(artifactKind('mermaid', 'flowchart LR; A-->B'), 'mermaid')
    assert.equal(artifactKind('js', 'alert(1)'), null)
    assert.equal(artifactKind('', '<html></html>'), null)
  })

  it('titre : celui de la page, sinon le type', () => {
    assert.equal(artifactTitle('html', '<html><head><title> Budget 2026 </title></head></html>'), 'Budget 2026')
    assert.equal(artifactTitle('html', '<p>sans titre</p>'), 'Page HTML')
    assert.equal(artifactTitle('mermaid', 'flowchart LR; A-->B'), 'Diagramme')
  })
})

describe('Artifacts : réponse', () => {
  it('liste les artifacts de la réponse (y compris dans une liste), pas le code ordinaire', () => {
    const answer = 'Voici :\n\n```mermaid\nflowchart LR; A-->B\n```\n\n- détail :\n\n  ```svg\n  <svg></svg>\n  ```\n\n```python\nprint(1)\n```'
    assert.deepEqual(artifactsIn(answer).map((item) => item.kind), ['mermaid', 'svg'])
    assert.deepEqual(artifactsIn('Pas de bloc.'), [])
  })

  it('code déplié seulement si la question le demande', () => {
    assert.equal(wantsCode('Montre-moi le code du diagramme'), true)
    assert.equal(wantsCode('Donne la source HTML'), true)
    assert.equal(wantsCode('Fais un diagramme mermaid de mes notes'), false)
  })

  it('nom de fichier : titre simplifié et extension selon le contenu', () => {
    assert.equal(artifactFileName({ kind: 'html', title: 'Budget 2026 — Été' }), 'budget-2026-ete.html')
    assert.equal(artifactFileName({ kind: 'mermaid', title: 'Diagramme' }, true), 'diagramme.svg')
    assert.equal(artifactFileName({ kind: 'mermaid', title: 'Diagramme' }), 'diagramme.mmd')
    assert.equal(artifactFileName({ kind: 'svg', title: '…' }), 'artifact.svg')
  })
})

// Résultats vérifiés avec le vrai Mermaid (12.1) : l'original est refusé, la réparation acceptée.
describe('Artifacts : réparation Mermaid', () => {
  it('met entre guillemets les libellés des nœuds, liens et sous-graphes', () => {
    assert.equal(
      repairMermaid('graph TD\n  C[Studette G (Loyer / Charges)<br>316,00 €]:::debit --> F(( ))\n  B -->|Total dû : 462 €| F'),
      'graph TD\n  C["Studette G (Loyer / Charges)<br>316,00 €"]:::debit --> F(( ))\n  B -->|"Total dû : 462 €"| F',
    )
    assert.equal(repairMermaid('flowchart LR; A[Loyer (charges)] --> B{Payé ?}'), 'flowchart LR; A["Loyer (charges)"] --> B{"Payé ?"}')
    assert.equal(
      repairMermaid('flowchart TB\n  subgraph Période : août\n  a --> b\n  end\n  subgraph one [Titre]\n  end'),
      'flowchart TB\n  subgraph sg1["Période : août"]\n  a --> b\n  end\n  subgraph one["Titre"]\n  end',
    )
  })

  it('garde les formes, les guillemets existants et les lignes de style', () => {
    assert.equal(
      repairMermaid('flowchart LR\n  A["déjà (cité)"] --> B[/trapèze/]\n  C[[sous (x)]] --> D[(Base)] --> E{{h}} --> F>asym]'),
      'flowchart LR\n  A["déjà (cité)"] --> B[/trapèze/]\n  C[["sous (x)"]] --> D[("Base")] --> E{{"h"}} --> F>"asym"]',
    )
    assert.equal(repairMermaid('flowchart LR\n  classDef c fill:#f9f\n  B[c "d"]'), 'flowchart LR\n  classDef c fill:#f9f\n  B["c #quot;d#quot;"]')
  })

  it('ne touche pas aux autres types de diagrammes', () => {
    const sequence = 'sequenceDiagram\n  Alice->>Bob: Bonjour (test)'
    assert.equal(repairMermaid(sequence), sequence)
  })
})

describe('Maquettes : génération en cours et kit', () => {
  it('un bloc sans fin est marqué « en cours » ; refermé, il ne l’est plus', async () => {
    const { parseMarkdown } = await import('../src/lib/markdown.ts')
    const writing = parseMarkdown('Voici :\n\n```prototype\n<div class="app">\n<section data-screen="a">')
    assert.equal(writing.at(-1)?.type === 'code' && writing.at(-1)?.open, true)
    const done = parseMarkdown('```prototype\n<div class="app"></div>\n```')
    assert.equal(done[0]?.type === 'code' && done[0]?.open, undefined)
  })

  it('réponse terminée : un bloc resté sans fin (oubli du modèle) reste un artifact', () => {
    assert.equal(artifactsIn('```prototype\n<div class="app"><section data-screen="a"></section></div>').length, 1)
  })

  it('compte les écrans déjà écrits', async () => {
    const { screenCount } = await import('../src/lib/artifacts.ts')
    assert.equal(screenCount('<section class="screen" data-screen="a"></section><section data-screen = "b">'), 2)
    assert.equal(screenCount('<div class="app">'), 0)
  })

  it('chaque icône promise au modèle existe dans le kit (sinon elle devient un « i »)', async () => {
    const { readFileSync } = await import('node:fs')
    const prompt = readFileSync(new URL('../../api/src/llm/system-prompt.ts', import.meta.url), 'utf8')
    const kit = readFileSync(new URL('../src/artifact-kit/kit.js', import.meta.url), 'utf8')
    const list = /Icônes <i data-icon=\\"…\\"> :([\s\S]*?)\.",/.exec(prompt)?.[1]
    assert.ok(list, 'liste des icônes introuvable dans la consigne')
    const promised = list.replace(/"\s*,\s*"/g, ' ').match(/[a-z][a-z0-9-]*/g) ?? []
    const drawn = new Set([...kit.matchAll(/^\s+"?([a-z0-9-]+)"?: "M/gm)].map((match) => match[1]))
    assert.ok(promised.length >= 60, `seulement ${promised.length} icônes lues`)
    assert.deepEqual(promised.filter((name) => !drawn.has(name)), [])
  })
})

describe('Maquettes : nom et appareil', () => {
  it('le nom vient de l’application, jamais du premier écran', async () => {
    const { artifactTitle, prototypeDevice } = await import('../src/lib/artifacts.ts')
    assert.equal(artifactTitle('prototype', '<div class="app" data-title="Pulse"><section data-screen="fil" data-title="Fil d’actualité">'), 'Maquette Pulse')
    assert.equal(artifactTitle('prototype', '<div class="app"><section data-screen="fil" data-title="Fil d’actualité"><header class="topbar"><span class="title">Pulse</span>'), 'Maquette Pulse')
    assert.equal(artifactTitle('prototype', '<div class="app"><nav class="sidebar"><div class="brand"><span class="avatar">P</span>Polaris</div>'), 'Maquette Polaris')
    assert.equal(artifactTitle('prototype', '<div class="app"><section data-screen="a" data-title="Accueil">'), 'Maquette')
    assert.equal(prototypeDevice('<div class="app" data-device="desktop">'), 'desktop')
    assert.equal(prototypeDevice('<div class="app"><nav class="sidebar">'), 'desktop')
    assert.equal(prototypeDevice('<div class="app" data-device="mobile"><nav class="sidebar">'), 'mobile')
    assert.equal(prototypeDevice('<div class="app">'), 'mobile')
  })
})

describe('Maquettes : nom depuis la barre du haut', () => {
  it('premier texte de la barre du haut, même sans classe « title »', async () => {
    const { artifactTitle } = await import('../src/lib/artifacts.ts')
    const source = '<div class="app"><section data-screen="fil" data-title="Fil d’actualité"><header class="topbar"><h1 style="color:#6366f1">Pulse</h1><button class="icon-btn"><i data-icon="search"></i></button></header>'
    assert.equal(artifactTitle('prototype', source), 'Maquette Pulse')
  })
})
