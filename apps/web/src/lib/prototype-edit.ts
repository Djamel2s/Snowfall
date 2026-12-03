import { parseMarkdown, type Block } from './markdown'

/**
 * Modifier un élément d'une maquette, sans la réécrire :
 * 1. la personne choisit un élément dans l'aperçu ; la page ajoute à son message un bloc
 *    ```prototype-target (adresse de l'élément, empreinte de la maquette, HTML de l'élément) ;
 * 2. le modèle répond par un bloc ```prototype-edit : le nouvel élément, seul ;
 * 3. la page remplace l'élément dans la maquette d'origine et affiche la maquette complète.
 */
export const TARGET_LANG = 'prototype-target'
export const EDIT_LANG = 'prototype-edit'
const NL = String.fromCharCode(10)
const FENCE = '```'
/** Adresse d'un élément : rangs parmi ses frères depuis <body> (« 0.2.1 »). */
export const PATH = /^[0-9]{1,4}([.][0-9]{1,4}){0,40}$/
/** HTML de l'élément ciblé, au plus (même limite que l'API). */
export const TARGET_MAX = 20_000

export type Target = { path: string; base: string; html: string }

/** Empreinte courte d'une maquette (FNV-1a) : retrouve celle d'où vient l'élément. */
export function fingerprint(source: string) {
  let hash = 0x811c9dc5
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** Bloc ajouté au message ; null si l'élément est trop grand ou casserait le bloc. */
export function targetBlock(target: Target) {
  if (!PATH.test(target.path) || target.html.length > TARGET_MAX || target.html.includes(FENCE)) return null
  return [FENCE + TARGET_LANG, `<!-- sf-path=${target.path} sf-base=${target.base} -->`, target.html, FENCE].join(NL)
}

/** Message d'une personne : son texte, et l'élément ciblé s'il y en a un (en fin de message). */
export function splitTarget(content: string): { text: string; target: Target | null } {
  const start = content.indexOf(FENCE + TARGET_LANG)
  if (start === -1) return { text: content, target: null }
  const body = content.slice(start + FENCE.length + TARGET_LANG.length).replace(/```\s*$/, '')
  const header = /<!-- sf-path=([0-9.]+) sf-base=([0-9a-f]{8}) -->/.exec(body)
  const text = content.slice(0, start).trimEnd()
  if (!header || !PATH.test(header[1]!)) return { text, target: null }
  return { text, target: { path: header[1]!, base: header[2]!, html: body.slice(header.index + header[0].length).trim() } }
}

/** Blocs de code d'une réponse, dans l'ordre (aussi dans les listes et citations). */
function codeBlocks(markdown: string) {
  const found: Extract<Block, { type: 'code' }>[] = []
  const walk = (blocks: Block[]) => {
    for (const block of blocks) {
      if (block.type === 'code') found.push(block)
      else if (block.type === 'quote') walk(block.children)
      else if (block.type === 'list') block.items.forEach(walk)
    }
  }
  walk(parseMarkdown(markdown))
  return found
}

export type Patch = (base: string, path: string, replacement: string) => string | null

/**
 * Maquettes modifiées d'une conversation : pour chaque bloc prototype-edit d'une réponse,
 * la maquette complète obtenue (clé : le texte du bloc). La maquette de départ est celle dont
 * l'empreinte figure dans la demande (sinon la plus récente) ; une modification en devient
 * une à son tour, que la suivante peut cibler.
 */
export function resolveEdits(messages: { role: string; content: string }[], patch: Patch) {
  const edits = new Map<string, string>()
  const known = new Map<string, string>()
  let latest: string | null = null
  let target: Target | null = null
  const remember = (source: string) => {
    known.set(fingerprint(source), source)
    latest = source
  }
  for (const message of messages) {
    if (message.role === 'user') {
      target = splitTarget(message.content).target
      continue
    }
    for (const block of codeBlocks(message.content)) {
      if (block.lang === 'prototype' && !block.open) remember(block.text)
      else if (block.lang === EDIT_LANG && !block.open && target) {
        const base = known.get(target.base) ?? latest
        const next = base ? patch(base, target.path, block.text) : null
        if (next) {
          edits.set(block.text, next)
          remember(next)
        }
      }
    }
  }
  return edits
}
