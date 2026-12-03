import { createContext, useContext } from 'react'
import { parseMarkdown, type Block } from './markdown'

/** Contenus affichables dans le cadre isolé des artifacts. */
export type ArtifactKind = 'html' | 'svg' | 'mermaid' | 'prototype'

export type Artifact = { kind: ArtifactKind; source: string; title: string }

/** Artifact ouvert dans le panneau : numéro unique par ouverture (panneau et cadre recréés). */
export type OpenedArtifact = Artifact & { opening: number }

/** Bloc de code → artifact, selon son langage (```html, ```svg, ```mermaid, ```prototype : maquette du kit). */
export function artifactKind(lang: string, text: string): ArtifactKind | null {
  if (lang === 'prototype') return 'prototype'
  if (lang === 'html' || lang === 'htm') return 'html'
  if (lang === 'svg' || (lang === 'xml' && /^\s*<svg[\s>]/i.test(text))) return 'svg'
  if (lang === 'mermaid' || lang === 'mmd') return 'mermaid'
  return null
}

/**
 * Nom de l'application d'une maquette : data-title de la racine .app, sinon sa marque
 * (.brand, .logo), sinon <title>, sinon le titre de la première barre du haut. Jamais
 * le data-title d'un écran (« Fil d'actualité » n'est pas le nom de l'application).
 */
export function prototypeName(source: string) {
  const root = /<[a-z]+\b[^>]*\bclass="(?:[^"]*\s)?app(?:\s[^"]*)?"[^>]*>/i.exec(source)?.[0]
  const text = (pattern: RegExp) => pattern.exec(source)?.[1]?.replace(/\s+/g, ' ').trim()
  // Marque : le plus long morceau de texte de l'élément (« P » d'un avatar + « Polaris » → Polaris).
  const brand = /\bclass="(?:[^"]*\s)?(?:brand|logo)(?:\s[^"]*)?"[^>]*>([\s\S]{0,300}?)<\/(?:div|a|h1|h2|p|strong|b|header|nav)>/i.exec(source)?.[1]
  const brandName = brand
    ?.split(/<[^>]+>/)
    .map((piece) => piece.replace(/\s+/g, ' ').trim())
    .filter((piece) => piece.length > 0 && piece.length <= 60)
    .reduce((best, piece) => (piece.length > best.length ? piece : best), '')
  return (
    (root && /\bdata-title="([^"]{1,80})"/.exec(root)?.[1]?.trim()) ||
    brandName ||
    text(/<title[^>]*>([^<]{1,80})<\/title>/i) ||
    text(/class="(?:[^"]*\s)?topbar(?:\s[^"]*)?"[^>]*>[\s\S]{0,400}?class="(?:[^"]*\s)?title(?:\s[^"]*)?"[^>]*>\s*([^<]{1,60})</i) ||
    // Barre du haut sans classe « title » : son premier texte (souvent le nom, ex. « Pulse »).
    (/class="(?:[^"]*\s)?topbar(?:\s[^"]*)?"[^>]*>([\s\S]{0,600}?)<\/(?:header|nav|div)>/i
      .exec(source)?.[1]
      ?.split(/<[^>]+>/)
      .map((piece) => piece.replace(/\s+/g, ' ').trim())
      .find((piece) => piece.length >= 2 && piece.length <= 40 && /\p{L}/u.test(piece)) ?? '') ||
    ''
  )
}

/** Titre lisible : <title> d'une page, « Maquette Nom » d'une maquette, sinon le type. */
export function artifactTitle(kind: ArtifactKind, source: string) {
  if (kind === 'prototype') {
    const name = prototypeName(source)
    return name ? `Maquette ${name}` : 'Maquette'
  }
  const title = kind === 'html' ? (/<title[^>]*>([^<]{1,120})<\/title>/i.exec(source)?.[1] ?? /\bdata-title="([^"]{1,120})"/.exec(source)?.[1])?.trim() : undefined
  return title || { html: 'Page HTML', svg: 'Image SVG', mermaid: 'Diagramme' }[kind]
}

/** Appareil d'une maquette : celui demandé, sinon ordinateur s'il y a une barre latérale. */
export const prototypeDevice = (source: string): 'mobile' | 'desktop' =>
  /\bdata-device="desktop"/.test(source) || (!/\bdata-device="mobile"/.test(source) && /class="(?:[^"]*\s)?sidebar[\s"]/.test(source)) ? 'desktop' : 'mobile'

/** Nombre d'écrans d'une maquette (ceux déjà écrits, pendant la génération). */
export const screenCount = (source: string) => (source.match(/\bdata-screen\s*=/g) ?? []).length

/** Artifacts d'une réponse, dans l'ordre (blocs de code affichables, même dans une liste ou une citation). */
export function artifactsIn(markdown: string): Artifact[] {
  const found: Artifact[] = []
  const walk = (blocks: Block[]) => {
    for (const block of blocks) {
      // Réponse terminée : un bloc resté sans fin (oubli du modèle) compte aussi.
      if (block.type === 'code') {
        const kind = artifactKind(block.lang, block.text)
        if (kind) found.push({ kind, source: block.text, title: artifactTitle(kind, block.text) })
      } else if (block.type === 'quote') walk(block.children)
      else if (block.type === 'list') block.items.forEach(walk)
    }
  }
  walk(parseMarkdown(markdown))
  return found
}

/** La question demande-t-elle le code lui-même ? (sinon les artifacts s'affichent repliés) */
export const wantsCode = (question: string) => /\b(code|codes|source|sources|syntaxe)\b/i.test(question)

/** Nom du fichier téléchargé : titre simplifié + extension du type. */
export function artifactFileName(artifact: Pick<Artifact, 'kind' | 'title'>, rendered = false) {
  const base =
    artifact.title
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'artifact'
  const extension = artifact.kind === 'html' || artifact.kind === 'prototype' ? 'html' : artifact.kind === 'svg' || rendered ? 'svg' : 'mmd'
  return `${base}.${extension}`
}

/** Maquettes modifiées de la conversation : texte d'un bloc prototype-edit → maquette complète. */
export const PrototypeEdits = createContext<Map<string, string>>(new Map())

/** Ouverture d'un artifact dans le panneau (fournie par l'application). */
export const ArtifactContext = createContext<((artifact: Artifact) => void) | null>(null)
export const useOpenArtifact = () => useContext(ArtifactContext)
