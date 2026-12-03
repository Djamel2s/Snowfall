import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Ghost, Globe, ImagePlus, MessageCircle, Plug, Sprout, SquareTerminal, X } from 'lucide-react'
import { api, type MyUsage as Usage, type ToolMeter } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { compactTokens, euros, smallEuros } from '../lib/money'
import { providerMeta } from '../lib/providers'
import { AgentAvatar } from './AgentAvatar'

// Ma consommation, en images plutôt qu'en phrases : un anneau pour le budget,
// une courbe pour les 30 jours, deux camemberts (agents, modèles) légendés par
// les visages et les logos, des tuiles d'icônes pour les outils. Le détail
// (nom, jetons, euros) vient au survol ; chaque graphique a sa table pour les
// lecteurs d'écran. Seulement ma consommation.

/** Couleurs des parts (palette catégorielle validée sur le fond sombre, dans cet ordre). */
const SLOTS = ['#3987e5', '#d95926', '#199e70', '#c98500']
const OTHER = '#55657d'
const tokensOf = (row: { inputTokens: number; outputTokens: number }) => row.inputTokens + row.outputTokens

type Slice = { key: string; icon: ReactNode; name: string; tokens: number; euros: number | null }

const INPUT = '#3987e5'
const OUTPUT = '#9085e9'

/**
 * Anneau du mois. Avec un budget : sa part dépensée, le montant au centre. Sans
 * budget : mes jetons, répartis entre entrée (bleu) et sortie (violet), le
 * total au centre (et les euros s'il y a des tarifs).
 */
function MonthRing({ total, budget }: { total: Usage['total']; budget: number | null }) {
  const { t, locale } = useI18n()
  const circumference = 2 * Math.PI * 52
  const ring = (color: string, start: number, share: number, key: string) => (
    <circle
      key={key}
      cx="60"
      cy="60"
      r="52"
      fill="none"
      stroke={color}
      strokeWidth="10"
      strokeLinecap="round"
      strokeDasharray={`${Math.max(0, share * circumference - 4)} ${circumference}`}
      strokeDashoffset={-start * circumference}
      transform="rotate(-90 60 60)"
    />
  )
  if (budget === null) {
    const tokens = total.inputTokens + total.outputTokens
    const share = tokens ? total.inputTokens / tokens : 0
    return (
      <div className="usage-ring" role="img" aria-label={t('myUsage.inOutLabel', { input: compactTokens(total.inputTokens, locale), output: compactTokens(total.outputTokens, locale) })}>
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle className="usage-ring-track" cx="60" cy="60" r="52" />
          {tokens > 0 && [ring(INPUT, 0, share, 'in'), ring(OUTPUT, share, 1 - share, 'out')]}
        </svg>
        <div className="usage-ring-center">
          <strong>{compactTokens(tokens, locale)}</strong>
          <small>{total.euros > 0 ? euros(total.euros, locale) : t('myUsage.tokensShort')}</small>
        </div>
      </div>
    )
  }
  const ratio = budget ? total.euros / budget : 1
  const level = ratio >= 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok'
  return (
    <div className={`usage-ring ${level}`} role="img" aria-label={t('usage.spentOf', { spent: euros(total.euros, locale), budget: euros(budget, locale) })}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className="usage-ring-track" cx="60" cy="60" r="52" />
        <circle
          className="usage-ring-value"
          cx="60"
          cy="60"
          r="52"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - Math.min(1, Math.max(ratio, 0.01)))}
          transform="rotate(-90 60 60)"
        />
      </svg>
      <div className="usage-ring-center">
        <strong>{euros(total.euros, locale)}</strong>
        <small>/ {euros(budget, locale)}</small>
      </div>
    </div>
  )
}

/** Rien encore à dessiner : le suivi au jour près commence (dit simplement, sans graphique vide). */
function NotYet({ since }: { since: string | null }) {
  const { t, locale } = useI18n()
  const date = since ? new Date(`${since}T00:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }) : null
  return (
    <div className="usage-empty">
      <Sprout size={22} aria-hidden="true" />
      <span>{date ? t('myUsage.trackedSince', { date }) : t('myUsage.notYet')}</span>
    </div>
  )
}

/** Courbe des 30 jours : aire en dégradé, curseur et bulle au survol. */
function DaysCurve({ days }: { days: Usage['days'] }) {
  const { t, locale } = useI18n()
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<SVGSVGElement>(null)
  const width = 600
  const height = 150
  const values = days.map(tokensOf)
  const max = Math.max(1, ...values)
  const point = (value: number, index: number) => [(index / Math.max(1, days.length - 1)) * width, height - 6 - (value / max) * (height - 22)] as const
  const points = values.map(point)
  // Courbe lissée : segments de Bézier passant par chaque jour.
  const line = points.reduce((path, [x, y], index) => {
    if (index === 0) return `M${x},${y}`
    const [px, py] = points[index - 1]!
    const mid = (px + x) / 2
    return `${path} C${mid},${py} ${mid},${y} ${x},${y}`
  }, '')
  const day = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const active = hover === null ? null : days[hover]!
  return (
    <div className="usage-curve">
      <svg
        ref={box}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={t('myUsage.days')}
        onPointerMove={(event) => {
          const rect = box.current!.getBoundingClientRect()
          setHover(Math.round(((event.clientX - rect.left) / rect.width) * (days.length - 1)))
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="usage-curve-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3987e5" stopOpacity=".45" />
            <stop offset="1" stopColor="#3987e5" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line} L${width},${height} L0,${height} Z`} fill="url(#usage-curve-fill)" />
        <path d={line} className="usage-curve-line" vectorEffect="non-scaling-stroke" />
        {hover !== null && <line x1={points[hover]![0]} x2={points[hover]![0]} y1="0" y2={height} className="usage-curve-cursor" vectorEffect="non-scaling-stroke" />}
      </svg>
      {active && hover !== null && (
        <>
          <span className="usage-curve-dot" style={{ left: `${(points[hover]![0] / width) * 100}%`, top: `${(points[hover]![1] / height) * 100}%` }} />
          <div className="usage-tip" style={{ left: `${Math.min(82, Math.max(18, (points[hover]![0] / width) * 100))}%` }}>
            <strong>{day(active.day)}</strong>
            <span>{compactTokens(tokensOf(active), locale)}</span>
            <span>{smallEuros(active.euros, locale)}</span>
          </div>
        </>
      )}
      <div className="usage-curve-axis" aria-hidden="true">
        <span>{day(days[0]!.day)}</span>
        <span>{day(days.at(-1)!.day)}</span>
      </div>
      <table className="usage-sr">
        <caption>{t('myUsage.days')}</caption>
        <tbody>
          {days.map((row) => (
            <tr key={row.day}>
              <th scope="row">{day(row.day)}</th>
              <td>{compactTokens(tokensOf(row), locale)}</td>
              <td>{smallEuros(row.euros, locale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Camembert (anneau) : parts colorées, légende en visages ou logos et pourcentages ; détail au centre au survol. */
function Donut({ label, slices }: { label: string; slices: Slice[] }) {
  const { t, locale } = useI18n()
  const [hover, setHover] = useState<number | null>(null)
  const total = Math.max(1, slices.reduce((sum, slice) => sum + slice.tokens, 0))
  const radius = 46
  const circumference = 2 * Math.PI * radius
  const gap = slices.length > 1 ? 2 : 0
  const lengths = slices.map((slice) => (slice.tokens / total) * circumference)
  const arcs = slices.map((slice, index) => ({
    slice,
    index,
    start: lengths.slice(0, index).reduce((sum, value) => sum + value, 0),
    length: Math.max(0, lengths[index]! - gap),
  }))
  const shown = hover === null ? null : slices[hover]!
  const color = (index: number) => (slices[index]!.key === 'other' ? OTHER : SLOTS[index] ?? OTHER)
  return (
    <div className="usage-donut">
      <div className="usage-donut-chart">
        <svg viewBox="0 0 120 120" role="img" aria-label={label} onPointerLeave={() => setHover(null)}>
          {arcs.map((arc) => (
            <circle
              key={arc.slice.key}
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              stroke={color(arc.index)}
              strokeWidth={hover === arc.index ? 18 : 14}
              strokeDasharray={`${arc.length} ${circumference - arc.length}`}
              strokeDashoffset={-arc.start}
              transform="rotate(-90 60 60)"
              onPointerEnter={() => setHover(arc.index)}
            />
          ))}
        </svg>
        <div className="usage-donut-center" aria-hidden="true">
          {shown ? (
            <>
              <span className="usage-donut-icon">{shown.icon}</span>
              <strong>{Math.round((shown.tokens / total) * 100)} %</strong>
              <small>{shown.euros === null ? '—' : smallEuros(shown.euros, locale)}</small>
            </>
          ) : (
            <>
              <strong>{compactTokens(total, locale)}</strong>
              <small>{t('myUsage.tokensShort')}</small>
            </>
          )}
        </div>
      </div>
      <ul className="usage-legend">
        {slices.map((slice, index) => (
          <li key={slice.key} title={`${slice.name} · ${compactTokens(slice.tokens, locale)} · ${slice.euros === null ? '—' : smallEuros(slice.euros, locale)}`} onPointerEnter={() => setHover(index)} onPointerLeave={() => setHover(null)} className={hover === index ? 'on' : ''}>
            <span className="usage-legend-swatch" style={{ background: color(index) }} />
            <span className="usage-legend-icon">{slice.icon}</span>
            <span className="usage-legend-value">{Math.round((slice.tokens / total) * 100)} %</span>
          </li>
        ))}
      </ul>
      <table className="usage-sr">
        <caption>{label}</caption>
        <tbody>
          {slices.map((slice) => (
            <tr key={slice.key}>
              <th scope="row">{slice.name}</th>
              <td>{compactTokens(slice.tokens, locale)}</td>
              <td>{slice.euros === null ? '—' : smallEuros(slice.euros, locale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Quatre parts au plus, puis « Autres » (une couleur de plus ne se distinguerait plus). */
function top(slices: Slice[], other: string): Slice[] {
  if (slices.length <= 4) return slices
  const rest = slices.slice(3)
  const priced = rest.every((slice) => slice.euros !== null)
  return [
    ...slices.slice(0, 3),
    { key: 'other', icon: <span className="usage-other">+{rest.length}</span>, name: other, tokens: rest.reduce((sum, slice) => sum + slice.tokens, 0), euros: priced ? rest.reduce((sum, slice) => sum + (slice.euros ?? 0), 0) : null },
  ]
}

const TOOL_ICONS: Record<ToolMeter, typeof Globe> = { web: Globe, code: SquareTerminal, mcp: Plug, image: ImagePlus }

export default function MyUsage({ onClose, onError }: { onClose: () => void; onError: (message: string) => void }) {
  const { t, locale } = useI18n()
  const [data, setData] = useState<Usage | null>(null)

  useEffect(() => {
    let cancelled = false
    api
      .getMyUsage()
      .then((value) => !cancelled && setData(value))
      .catch((cause: unknown) => !cancelled && onError(cause instanceof Error ? cause.message : String(cause)))
    return () => {
      cancelled = true
    }
  }, [onError])

  const agents: Slice[] = (data?.agents ?? []).map((agent) => ({
    key: agent.id ?? 'model',
    icon: agent.avatar ? <AgentAvatar avatar={agent.avatar} size={22} /> : agent.id ? <Ghost size={16} /> : <MessageCircle size={16} />,
    name: agent.id ? (agent.name ?? t('myUsage.agentHidden')) : t('myUsage.noAgent'),
    tokens: tokensOf(agent),
    euros: agent.euros,
  }))
  const models: Slice[] = (data?.models ?? []).map((row) => {
    const meta = providerMeta[row.provider as keyof typeof providerMeta]
    return {
      key: `${row.provider}:${row.model}`,
      icon: meta?.logo ? <img src={meta.logo} alt="" /> : <MessageCircle size={16} />,
      name: row.model || meta?.label || row.provider,
      tokens: tokensOf(row),
      euros: row.euros,
    }
  })

  return (
    <section className="my-usage" aria-label={t('myUsage.title')}>
      <header className="agent-graph-bar">
        <strong>{t('myUsage.title')}</strong>
        <span className="agent-graph-hint" />
        <button type="button" className="icon-button" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      <div className="my-usage-body">
        {!data ? (
          <p className="settings-hint">{t('common.loading')}</p>
        ) : (
          <>
            <div className="usage-hero">
              <section className="usage-card usage-card-budget" aria-label={t('myUsage.month')}>
                <MonthRing total={data.total} budget={data.budget} />
              </section>
              <section className="usage-card usage-card-tokens" aria-label={t('myUsage.tokens')}>
                <div className="usage-stat" title={t('myUsage.input')}>
                  <ArrowDownToLine size={18} aria-hidden="true" />
                  <strong>{compactTokens(data.total.inputTokens, locale)}</strong>
                  <span className="usage-sr">{t('myUsage.input')}</span>
                </div>
                <div className="usage-stat" title={t('myUsage.output')}>
                  <ArrowUpFromLine size={18} aria-hidden="true" />
                  <strong>{compactTokens(data.total.outputTokens, locale)}</strong>
                  <span className="usage-sr">{t('myUsage.output')}</span>
                </div>
                {data.tools.length > 0 && (
                  <div className="usage-tools" aria-label={t('myUsage.byTool')}>
                    {data.tools.map((tool) => {
                      const Icon = TOOL_ICONS[tool.meter]
                      return (
                        <span key={tool.meter} className="usage-tool" title={`${t(`settings.meter.${tool.meter}`)} · ${smallEuros(tool.euros, locale)}`}>
                          <Icon size={15} aria-hidden="true" />
                          <strong>{tool.calls}</strong>
                          <span className="usage-sr">{t(`settings.meter.${tool.meter}`)}</span>
                        </span>
                      )
                    })}
                  </div>
                )}
              </section>
            </div>

            <section className="usage-card" aria-label={t('myUsage.days')}>
              {data.days.some((day) => tokensOf(day) > 0) ? <DaysCurve days={data.days} /> : <NotYet since={data.trackedSince} />}
            </section>

            <div className="usage-pair">
              <section className="usage-card" aria-label={t('myUsage.byAgent')}>
                {agents.length ? <Donut label={t('myUsage.byAgent')} slices={top(agents, t('myUsage.others'))} /> : <NotYet since={data.trackedSince} />}
              </section>
              <section className="usage-card" aria-label={t('myUsage.byModel')}>
                {models.length ? <Donut label={t('myUsage.byModel')} slices={top(models, t('myUsage.others'))} /> : <p className="settings-hint">{t('myUsage.empty')}</p>}
              </section>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
