import { ChartColumn } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { euros } from '../lib/money'
import type { useUsage } from '../hooks/useUsage'
import { SectionAction } from './ui/List'

// Ma consommation du mois, au-dessus de mon nom : « Consommation » à gauche (au
// style de « Historique »), le graphique à droite (ma page de consommation), la
// barre qui part du même bord, puis un trait court avant le profil. Couleur à
// 80 % puis au budget ; le montant se lit au survol (et par un lecteur d'écran).

type Props = { usage: ReturnType<typeof useUsage>; onOpen: () => void }

export function UsageGauge({ usage, onOpen }: Props) {
  const { t, locale } = useI18n()
  if (!usage.data) return null
  const { spent, budget, level } = usage
  const percent = budget ? Math.min(100, Math.round((spent / budget) * 100)) : budget === 0 ? 100 : 0
  const label = budget === null ? t('usage.spentOnly', { spent: euros(spent, locale) }) : t('usage.spentOf', { spent: euros(spent, locale), budget: euros(budget, locale) })
  return (
    <div className="usage-block">
      <div className="usage-head">
        <span className="sidebar-section-label usage-caption" aria-hidden="true">{t('usage.caption')}</span>
        <SectionAction label={t('myUsage.open')} onClick={onOpen}>
          <ChartColumn size={14} />
        </SectionAction>
      </div>
      <div
        className={`usage-bar ${level}`}
        role="meter"
        aria-label={t('usage.title')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={label}
        title={label}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <hr className="usage-separator" aria-hidden="true" />
    </div>
  )
}
