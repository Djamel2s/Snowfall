import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { fingerprint, resolveEdits, splitTarget, targetBlock, TARGET_MAX, type Patch } from '../src/lib/prototype-edit'

const NL = String.fromCharCode(10)
const FENCE = '```'
const prototype = (html: string) => [FENCE + 'prototype', html, FENCE].join(NL)
const edit = (html: string) => [FENCE + 'prototype-edit', html, FENCE].join(NL)
// Remplacement factice : « base » + « @chemin=nouveau » (le vrai, DOMParser, est vérifié dans le navigateur).
const patch: Patch = (base, path, replacement) => `${base}|${path}=${replacement}`

describe('modifier un élément de maquette', () => {
  it('le bloc ciblé fait l’aller-retour ; un élément trop grand, une adresse invalide ou des ``` sont refusés', () => {
    const block = targetBlock({ path: '0.2.1', base: fingerprint('A'), html: '<div class="card">Quiz</div>' })!
    const { text, target } = splitTarget(`Rends-la plus grande${NL}${NL}${block}`)
    assert.equal(text, 'Rends-la plus grande')
    assert.deepEqual(target, { path: '0.2.1', base: fingerprint('A'), html: '<div class="card">Quiz</div>' })
    assert.equal(targetBlock({ path: '0.1', base: '00000000', html: 'x'.repeat(TARGET_MAX + 1) }), null)
    assert.equal(targetBlock({ path: '0.1); alert(1', base: '00000000', html: '<p>x</p>' }), null)
    assert.equal(targetBlock({ path: '0.1', base: '00000000', html: `<p>${FENCE}</p>` }), null)
    assert.deepEqual(splitTarget('Bonjour'), { text: 'Bonjour', target: null })
    // En-tête falsifié : pas de cible.
    assert.equal(splitTarget(`a${NL}${FENCE}prototype-target${NL}<!-- sf-path=../x sf-base=zz -->${NL}<p>x</p>${NL}${FENCE}`).target, null)
  })

  it('la réponse s’applique à la maquette d’où vient l’élément (empreinte), puis devient la base suivante', () => {
    const first = prototype('<div class="app">A</div>')
    const second = prototype('<div class="app">B</div>')
    const aim = (base: string, path: string) => targetBlock({ path, base: fingerprint(base), html: '<p>x</p>' })!
    const messages = [
      { role: 'user', content: 'Maquette A' },
      { role: 'assistant', content: first },
      { role: 'user', content: 'Maquette B' },
      { role: 'assistant', content: second },
      // Cible la PREMIÈRE maquette, pas la plus récente.
      { role: 'user', content: `Change ça${NL}${aim('<div class="app">A</div>', '0.0')}` },
      { role: 'assistant', content: `Voilà :${NL}${NL}${edit('<p>nouveau</p>')}` },
      // Cible la maquette modifiée : elle sert de base à son tour.
      { role: 'user', content: `Encore${NL}${aim('<div class="app">A</div>|0.0=<p>nouveau</p>', '0.1')}` },
      { role: 'assistant', content: edit('<p>encore</p>') },
    ]
    const edits = resolveEdits(messages, patch)
    assert.equal(edits.get('<p>nouveau</p>'), '<div class="app">A</div>|0.0=<p>nouveau</p>')
    assert.equal(edits.get('<p>encore</p>'), '<div class="app">A</div>|0.0=<p>nouveau</p>|0.1=<p>encore</p>')
  })

  it('sans élément ciblé, ou bloc inachevé : rien n’est appliqué', () => {
    const messages = [
      { role: 'assistant', content: prototype('<div class="app">A</div>') },
      { role: 'user', content: 'Change le bouton' },
      { role: 'assistant', content: edit('<p>x</p>') },
      { role: 'user', content: `Et ça${NL}${targetBlock({ path: '0', base: '00000000', html: '<p>y</p>' })}` },
      { role: 'assistant', content: `${FENCE}prototype-edit${NL}<p>inachevé` },
    ]
    assert.equal(resolveEdits(messages, patch).size, 0)
  })

  it('la consigne et le kit parlent des mêmes systèmes de design et du même bloc de modification', () => {
    const prompt = readFileSync(new URL('../../api/src/llm/system-prompt.ts', import.meta.url), 'utf8')
    const kit = readFileSync(new URL('../src/artifact-kit/kit.js', import.meta.url), 'utf8')
    const css = readFileSync(new URL('../src/artifact-kit/kit.css', import.meta.url), 'utf8')
    for (const system of ['material', 'ios', 'fluent', 'dsfr']) {
      assert.match(prompt, new RegExp(`${system} \\(`), system)
      assert.ok(kit.includes(`["${system}",`), system)
      assert.ok(css.includes(`[data-system="${system}"]`), system)
    }
    assert.ok(prompt.includes('prototype-edit') && prompt.includes('prototype-target') && prompt.includes('data-component'))
  })
})
