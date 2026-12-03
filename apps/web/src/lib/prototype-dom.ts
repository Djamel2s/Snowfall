import { PATH } from './prototype-edit'

/**
 * Lecture et remplacement d'un élément d'une maquette par son adresse (rangs depuis <body>),
 * avec la MÊME analyse que le kit (DOMParser) : la même adresse désigne le même élément.
 * Rien ne s'exécute : un document analysé par DOMParser n'a pas de fenêtre.
 */
const parse = (source: string) => new DOMParser().parseFromString(source, 'text/html')

function find(doc: Document, path: string) {
  if (!PATH.test(path)) return null
  let node: Element | null = doc.body
  for (const step of path.split('.')) {
    node = node?.children[Number(step)] ?? null
    if (!node) return null
  }
  return node
}

/** HTML de l'élément désigné, tel que le modèle l'a écrit. */
export function elementHtml(source: string, path: string) {
  return find(parse(source), path)?.outerHTML ?? null
}

/** Maquette où l'élément désigné est remplacé ; null si l'adresse ou le remplacement ne vaut rien. */
export function replaceElement(source: string, path: string, replacement: string) {
  const doc = parse(source)
  const target = find(doc, path)
  if (!target) return null
  // <template> : un remplacement « ligne de tableau » ou « élément de liste » garde sa forme.
  const holder = doc.createElement('template')
  holder.innerHTML = replacement.trim()
  if (!holder.content.firstElementChild) return null
  target.replaceWith(holder.content)
  return doc.head.innerHTML + doc.body.innerHTML
}
