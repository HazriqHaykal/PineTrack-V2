import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Loader2 } from 'lucide-react'

import type { Plot, PlotSummary } from '../../types'
import { locale, tr, trEnum } from '../../i18n'
import { formatArea, formatDate } from './geo'

export const kg = (v: number) => `${v.toLocaleString(locale, { maximumFractionDigits: 1 })} kg`

/** "2 batches · 129.1 kg" under a plot's name on the map; nothing when it has no batches */
export const batchLabel = (p: Plot) =>
  p.batch_count ? `${tr("{0} batch(es)", p.batch_count)} · ${kg(p.harvested_kg)}` : undefined

/**
 * A plot's heading, area and post-harvest figures, shared by the Farm Map and
 * the Harvest map view. Totals cover every batch on the plot; for a worker the
 * recent list shows only their own batches.
 */
export default function PlotSummaryBlock({ plot, summary, isAdmin, showLosses = false, children }: {
  plot: Plot
  summary: PlotSummary | null
  isAdmin: boolean
  /** Also show spoilage and rejected kg (Farm Map) */
  showLosses?: boolean
  /** Shown between the figures and the recent batches (crop health) */
  children?: ReactNode
}) {
  const tiles: [string, string][] = summary ? [
    [tr("Batches"), summary.batch_count.toLocaleString(locale)],
    [tr("Harvested"), kg(summary.harvested_kg)],
    ...(showLosses ? [[tr("Spoilage"), kg(summary.spoilage_kg)], [tr("Rejected"), kg(summary.rejected_kg)]] as [string, string][] : []),
  ] : []

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-gray-900">
          {plot.name}{!plot.is_active && <span className="ml-2 align-middle rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{tr("Deactivated")}</span>}
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          {plot.area_m2 != null ? tr("Area {0}", formatArea(plot.area_m2)) : tr("Outline not drawn yet")}
          {plot.boundary_updated_at && <>, {tr("outline edited {0}", formatDate(plot.boundary_updated_at))}</>}
        </p>
        {plot.note && <p className="text-sm text-gray-700 mt-2 whitespace-pre-line">{plot.note}</p>}
      </div>

      {summary ? (
        <dl className="grid grid-cols-2 gap-2">
          {tiles.map(([label, value]) => (
            <div key={label} className="rounded-xl border border-gray-200 bg-white px-3.5 py-3">
              <dt className="text-xs font-medium text-gray-500">{label}</dt>
              <dd className="mt-0.5 text-2xl font-semibold tracking-tight text-gray-900 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="flex justify-center py-4"><Loader2 size={18} className="animate-spin text-green-700" /></div>
      )}

      {children}

      {summary && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">{tr("Recent batches")}</h3>
          {summary.recent_batches.length === 0 ? (
            <p className="text-sm italic text-gray-500 mt-1.5">
              {isAdmin ? tr("No harvest from this plot yet.") : tr("You have no batches from this plot.")}
            </p>
          ) : (
            <ul className="mt-1.5">
              {summary.recent_batches.map((b) => (
                <li key={b.id} className="border-t border-gray-100">
                  <Link to={`/harvest/${b.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:text-green-800 min-h-[44px]">
                    <span>
                      <span className="font-semibold text-gray-900 tabular-nums">{b.batch_number}</span>
                      <span className="block text-xs text-gray-500">{formatDate(b.harvest_date)}</span>
                    </span>
                    <span className="text-gray-700 tabular-nums">{kg(b.quantity_kg)} · {trEnum(b.harvest_status)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {!isAdmin && <p className="text-xs text-gray-500 mt-1">{tr("Totals cover every batch; the list shows only yours.")}</p>}
        </div>
      )}
    </div>
  )
}
