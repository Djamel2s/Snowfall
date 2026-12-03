import { memo, useContext, useMemo, useState, type ReactNode } from 'react'
import { Check, Code2, Maximize2, Copy, Eye, FileCode2, LayoutTemplate, Network, Shapes, TriangleAlert } from 'lucide-react'
import { PrototypeEdits, artifactKind, artifactTitle, prototypeDevice, screenCount, useOpenArtifact, type ArtifactKind } from '../lib/artifacts'
import { EDIT_LANG } from '../lib/prototype-edit'
import PrototypeThumb from './PrototypeThumb'
import { parseMarkdown, tokenizeCode, type Block, type Inline } from '../lib/markdown'
import { highlight } from '../lib/highlight'
import MathFormula from './MathFormula'
import { CitationChip } from './Citations'
import { useI18n } from '../lib/i18n'
import { hostOf, isTrustedLink, useLinkTrust } from '../lib/link-trust'
import '../markdown.css'

// Rendu exclusivement en éléments React : le texte est toujours échappé,
// aucun dangerouslySetInnerHTML.

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return node.text
      case 'br':
        return <br key={index} />
      case 'math':
        return <MathFormula key={index} tex={node.tex} display={node.display} />
      case 'code':
        return <code key={index}>{node.text}</code>
      case 'strong':
        return <strong key={index}>{renderInline(node.children)}</strong>
      case 'em':
        return <em key={index}>{renderInline(node.children)}</em>
      case 'del':
        return <del key={index}>{renderInline(node.children)}</del>
      case 'link':
        return (
          <SafeLink key={index} href={node.href}>
            {renderInline(node.children)}
          </SafeLink>
        )
      case 'cite':
        return <CitationChip key={index} numbers={node.numbers} />
    }
  })
}

/**
 * Lien d'une réponse : cliquable si son domaine est déjà apparu dans la
 * conversation ; sinon affiché avec son domaine, ouvert au second clic.
 */
function SafeLink({ href, children }: { href: string; children: ReactNode }) {
  const { t } = useI18n()
  const trusted = useLinkTrust()
  const [armed, setArmed] = useState(false)
  if (isTrustedLink(href, trusted)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
        {children}
      </a>
    )
  }
  const host = hostOf(href) ?? href
  return (
    <span className="md-link-unverified">
      {children}
      <button
        type="button"
        className={armed ? 'armed' : ''}
        title={armed ? href : t('link.unverified', { host })}
        aria-label={armed ? t('link.openConfirm', { host }) : t('link.unverified', { host })}
        onBlur={() => setArmed(false)}
        onClick={() => {
          if (!armed) return setArmed(true)
          setArmed(false)
          window.open(href, '_blank', 'noopener,noreferrer')
        }}
      >
        <TriangleAlert size={11} aria-hidden="true" />
        {armed ? t('link.open') : host}
      </button>
    </span>
  )
}

/**
 * Artifact (page HTML, SVG, diagramme, maquette) : une carte à ouvrir dans le
 * panneau, le code replié (déplié d'office si la question demandait le code).
 * Pendant l'écriture (pending), la carte montre la progression sans s'ouvrir :
 * un aperçu à moitié écrit serait faux, et resterait figé dans le panneau.
 */
function ArtifactCard({ lang, text, kind, showCode, pending }: { lang: string; text: string; kind: ArtifactKind; showCode: boolean; pending: boolean }) {
  const { t } = useI18n()
  const openArtifact = useOpenArtifact()!
  const [expanded, setExpanded] = useState(showCode)
  const title = artifactTitle(kind, text)
  const Icon = kind === 'mermaid' ? Network : kind === 'svg' ? Shapes : kind === 'prototype' ? LayoutTemplate : FileCode2
  const screens = kind === 'prototype' ? screenCount(text) : 0
  const screenLabel = screens ? t(screens === 1 ? 'artifact.screens.one' : 'artifact.screens.many', { count: screens }) : ''
  if (kind === 'prototype') return <PrototypeCard lang={lang} text={text} title={title} screenLabel={screenLabel} showCode={showCode} pending={pending} />
  const icon = (
    <span className="md-artifact-icon" aria-hidden="true">
      <Icon size={16} />
    </span>
  )
  if (pending) {
    return (
      <div className="md-artifact pending" role="status" aria-live="polite">
        <span className="md-artifact-open">
          {icon}
          <span className="md-artifact-text">
            <strong>{title}</strong>
            <small>{[t('artifact.creating'), screenLabel].filter(Boolean).join(' · ')}</small>
          </span>
          <span className="md-artifact-spinner" aria-hidden="true" />
        </span>
      </div>
    )
  }
  return (
    <>
      <div className="md-artifact">
        <button type="button" className="md-artifact-open" title={t('artifact.open')} onClick={() => openArtifact({ kind, source: text, title })}>
          {icon}
          <span className="md-artifact-text">
            <strong>{title}</strong>
            <small>{[t(`artifact.kind.${kind}`), screenLabel].filter(Boolean).join(' · ')}</small>
          </span>
        </button>
        <button
          type="button"
          className="md-artifact-code"
          aria-expanded={expanded}
          aria-label={t('artifact.code')}
          title={t('artifact.code')}
          onClick={() => setExpanded(!expanded)}
        >
          <Code2 size={14} />
        </button>
      </div>
      {expanded && <CodeBlock lang={lang} text={text} plain />}
    </>
  )
}

/**
 * Maquette : une carte qui RESSEMBLE à une maquette, avec l'appareil en miniature
 * (vrai rendu, réduit). Pendant l'écriture : silhouette de l'appareil, progression.
 */
function PrototypeCard({ lang, text, title, screenLabel, showCode, pending }: { lang: string; text: string; title: string; screenLabel: string; showCode: boolean; pending: boolean }) {
  const { t } = useI18n()
  const openArtifact = useOpenArtifact()!
  const [expanded, setExpanded] = useState(showCode)
  const device = prototypeDevice(text)
  const deviceLabel = t(device === 'mobile' ? 'artifact.device.mobile' : 'artifact.device.desktop')
  const thumb = (
    <span className={`md-proto-thumb ${device}`} aria-hidden="true">
      {pending ? <span className="md-proto-ghost" /> : <PrototypeThumb source={text} device={device} scale={device === 'mobile' ? 0.24 : 0.17} />}
    </span>
  )
  // Mise en scène : titre en haut à gauche, appareil au centre (en 3D), action en bas à droite.
  const info = (
    <>
      <span className="md-proto-info">
        <strong>{title}</strong>
        <small>{pending ? [t('artifact.creating'), screenLabel].filter(Boolean).join(' · ') : [screenLabel, deviceLabel].filter(Boolean).join(' · ')}</small>
      </span>
      {pending ? (
        <span className="md-proto-cta waiting">
          <span className="md-artifact-spinner" aria-hidden="true" />
        </span>
      ) : (
        <span className="md-proto-cta">
          <Maximize2 size={13} />
          {t('artifact.openPrototype')}
        </span>
      )}
    </>
  )
  if (pending) {
    return (
      <div className={`md-proto pending ${device}`} role="status" aria-live="polite">
        <span className="md-proto-open">
          {thumb}
          {info}
        </span>
      </div>
    )
  }
  return (
    <>
      <div className={`md-proto ${device}`}>
        <button type="button" className="md-proto-open" title={t('artifact.openPrototype')} onClick={() => openArtifact({ kind: 'prototype', source: text, title })}>
          {thumb}
          {info}
        </button>
        <button
          type="button"
          className="md-artifact-code md-proto-code"
          aria-expanded={expanded}
          aria-label={t('artifact.code')}
          title={t('artifact.code')}
          onClick={() => setExpanded(!expanded)}
        >
          <Code2 size={14} />
        </button>
      </div>
      {expanded && <CodeBlock lang={lang} text={text} plain />}
    </>
  )
}

function CodeBlock({ lang, text, plain = false, showCode = false, pending = false }: { lang: string; text: string; plain?: boolean; showCode?: boolean; pending?: boolean }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  // Grammaire Prism si le langage est connu, sinon coloration générique.
  const highlighted = useMemo(() => highlight(text, lang === 'prototype' ? 'html' : lang), [text, lang])
  const tokens = useMemo(() => (highlighted ? null : tokenizeCode(text, lang)), [highlighted, text, lang])
  // Page HTML, SVG ou diagramme : affichable dans le cadre isolé des artifacts.
  const openArtifact = useOpenArtifact()
  const edits = useContext(PrototypeEdits)
  const kind = artifactKind(lang, text)
  if (kind && openArtifact && !plain) return <ArtifactCard lang={lang} text={text} kind={kind} showCode={showCode} pending={pending} />
  // Élément de maquette réécrit : la carte montre la maquette complète obtenue (sinon le code).
  if (lang === EDIT_LANG && openArtifact && !plain) {
    const edited = edits.get(text)
    if (pending) return <ArtifactCard lang="prototype" text={text} kind="prototype" showCode={false} pending />
    if (edited) return <ArtifactCard lang="prototype" text={edited} kind="prototype" showCode={showCode} pending={false} />
  }

  return (
    <div className="md-code">
      <div className="md-code-header">
        <span>{lang || 'code'}</span>
        {kind && openArtifact && !plain && (
          <button
            type="button"
            className="md-code-preview"
            aria-label={t('artifact.open')}
            title={t('artifact.open')}
            onClick={() => openArtifact({ kind, source: text, title: artifactTitle(kind, text) })}
          >
            <Eye size={13} />
            {t('artifact.preview')}
          </button>
        )}
        <button
          type="button"
          aria-label={t('markdown.copyCode')}
          title={t('chat.copy')}
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1400)
            })
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>
      <pre>
        <code>
          {highlighted
            ? highlighted.map((token, index) =>
                token.types.length ? <span key={index} className={token.types.map((type) => `pt-${type}`).join(' ')}>{token.text}</span> : token.text,
              )
            : tokens!.map((token, index) =>
                token.kind === 'plain' ? token.text : <span key={index} className={`tok-${token.kind}`}>{token.text}</span>,
              )}
        </code>
      </pre>
    </div>
  )
}

/** streaming : réponse en cours ; un bloc sans fin est alors en train de s'écrire. */
function renderBlocks(blocks: Block[], showCode = false, streaming = false): ReactNode[] {
  return blocks.map((block, index) => {
    switch (block.type) {
      case 'heading': {
        const Tag = `h${Math.min(block.level + 2, 6)}` as 'h3' | 'h4' | 'h5' | 'h6'
        return <Tag key={index}>{renderInline(block.children)}</Tag>
      }
      case 'paragraph':
        return <p key={index}>{renderInline(block.children)}</p>
      case 'code':
        return <CodeBlock key={index} lang={block.lang} text={block.text} showCode={showCode} pending={streaming && Boolean(block.open)} />
      case 'hr':
        return <hr key={index} />
      case 'math':
        return (
          <div key={index} className="md-math-block">
            <MathFormula tex={block.tex} display />
          </div>
        )
      case 'quote':
        return <blockquote key={index}>{renderBlocks(block.children, showCode, streaming)}</blockquote>
      case 'list': {
        const items = block.items.map((item, itemIndex) => <li key={itemIndex}>{renderBlocks(item, showCode, streaming)}</li>)
        return block.ordered ? (
          <ol key={index} start={block.start}>{items}</ol>
        ) : (
          <ul key={index}>{items}</ul>
        )
      }
      case 'table':
        return (
          <div key={index} className="md-table">
            <table>
              <thead>
                <tr>
                  {block.head.map((cell, column) => (
                    <th key={column} style={{ textAlign: block.align[column] ?? undefined }}>{renderInline(cell)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, column) => (
                      <td key={column} style={{ textAlign: block.align[column] ?? undefined }}>{renderInline(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
    }
  })
}

/**
 * showCode : la question demandait le code, les artifacts s'affichent dépliés.
 * streaming : la réponse s'écrit encore (un artifact inachevé ne s'ouvre pas).
 */
function Markdown({ source, showCode = false, streaming = false }: { source: string; showCode?: boolean; streaming?: boolean }) {
  const blocks = useMemo(() => parseMarkdown(source), [source])
  return <div className="markdown">{renderBlocks(blocks, showCode, streaming)}</div>
}

export default memo(Markdown)
