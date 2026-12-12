import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, ArrowRight, ChevronRight, Lightbulb, Loader2, Maximize, Plus, Sparkles } from 'lucide-react'

import { apiClient } from '../../services/api'
import { authService } from '../../services/auth'
import type { PlacedAlert, PlotAlerts, PlotSummary } from '../../types'
import { alertAction, describeAlert } from '../agent/alertText'
import { locale, tr } from '../../i18n'
import MapFrame from './MapFrame'
import PlotSummaryBlock, { batchLabel, kg } from './PlotSummaryBlock'
import { fitTo } from './PlotMap'
import { formatDate } from './geo'
import { usePlotMap } from './usePlotMap'

/**
 * Harvest "Map" view, for admins (Harvest Management) and workers (My Records).
 * Read-only: the plot outlines with each plot's batches and harvested kg, a chip
 * for every plot, and the selected plot's figures with a shortcut to record a
 * harvest there. Plots are set up only on the admin Farm Map page.
 *
 * Admins also see the high-priority alerts (read-only, from /ai/alerts/by-plot):
 * plots with an alert are drawn red, and the panels list them. Workers make no
 * alert request and see the map unchanged.
 */
export default function HarvestMapView({ stacked = false, needsGrading }: {
  /** Panel under the map instead of beside it (narrow worker pages) */
  stacked?: boolean
  /** Admin: batches waiting for grading, with a shortcut to the filtered list */
  needsGrading?: { count: number; onShow: () => void }
}) {
  const isAdmin = authService.isAdmin()
  const [params, setParams] = useSearchParams()
  const selectedId = Number(params.get('plot')) || null
  const { plots, loadError, map, setMap, focus, centre, zoom, ready } = usePlotMap({ focusId: selectedId })
  const [summary, setSummary] = useState<PlotSummary | null>(null)
  const [alerts, setAlerts] = useState<PlotAlerts | null>(null)

  // Admin only; without them (or if loading fails) the map simply shows no alerts
  useEffect(() => {
    if (!isAdmin) return
    let live = true
    apiClient.getPlotAlerts().then((a) => live && setAlerts(a)).catch(() => live && setAlerts(null))
    return () => { live = false }
  }, [isAdmin])
  const alertsByPlot = useMemo(
    () => new Map((alerts?.plots ?? []).map((p) => [p.plot_id, p.alerts] as const)), [alerts])
  // A stable set, so the map redraws only when the alerts change
  const alertPlotIds = useMemo(
    () => (alertsByPlot.size ? new Set(alertsByPlot.keys()) : undefined), [alertsByPlot])

  const selected = plots?.find((p) => p.id === selectedId) ?? null

  useEffect(() => {
    setSummary(null)
    if (selectedId == null) return
    let live = true
    apiClient.getPlotSummary(selectedId).then((s) => live && setSummary(s)).catch(() => live && setSummary(null))
    return () => { live = false }
  }, [selectedId])

  /** The selected plot is kept in the address, so Back and shared links work */
  const select = (id: number | null, zoomTo = false) => {
    const next = new URLSearchParams(params)
    if (id == null) next.delete('plot')
    else next.set('plot', String(id))
    setParams(next, { replace: true })
    if (zoomTo) focus(plots?.find((p) => p.id === id))
  }

  const newHarvestPath = (plotId: number) => `${isAdmin ? '/harvest/new' : '/harvest-entry'}?plot=${plotId}`

  const withHarvest = (plots ?? []).filter((p) => p.batch_count > 0)
    .sort((x, y) => y.harvested_kg - x.harvested_kg)
  const totalBatches = withHarvest.reduce((n, p) => n + p.batch_count, 0)
  const totalKg = withHarvest.reduce((n, p) => n + p.harvested_kg, 0)
  const drawn = (plots ?? []).flatMap((p) => (p.boundary ? [p.boundary] : []))

  return (
    <div className={`grid gap-5 ${stacked ? '' : 'lg:grid-cols-[minmax(0,1fr)_340px]'}`}>
      <section aria-label={tr("Farm map")} className="min-w-0 space-y-3">
        {ready ? (
          <div className="relative">
            <MapFrame className="h-[60vh] min-h-[380px]" center={centre} zoom={zoom} onReady={setMap}
              plots={plots!} selectedId={selectedId} onSelect={(id) => select(id)}
              labelSub={batchLabel} alertPlotIds={alertPlotIds} />
            {map && drawn.length > 0 && (
              <button type="button" onClick={() => fitTo(map, drawn)}
                className="absolute bottom-8 right-3 z-[1000] inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-white/95 px-3 text-xs font-semibold text-gray-800 shadow-sm hover:bg-white">
                <Maximize size={13} aria-hidden /> {tr("Fit to plots")}
              </button>
            )}
          </div>
        ) : (
          <div className="flex h-[60vh] min-h-[380px] items-center justify-center rounded-2xl border border-gray-200 bg-white text-sm text-gray-500">
            {loadError || <Loader2 size={20} className="animate-spin text-green-700" />}
          </div>
        )}

        {plots && plots.length > 0 && (
          <div role="group" aria-label={tr("All plots")} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1.5">
            {plots.map((p) => {
              const on = p.id === selectedId
              return (
                <button key={p.id} type="button" aria-pressed={on} onClick={() => select(on ? null : p.id, !on)}
                  title={p.boundary ? undefined : tr("Outline not drawn yet")}
                  className={`shrink-0 min-h-[38px] rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${
                    p.boundary ? 'border-solid' : 'border-dashed'} ${
                    on ? 'border-green-900 bg-green-900 text-white' : 'border-gray-300 bg-white text-gray-800 hover:bg-green-50'}`}>
                  {alertsByPlot.has(p.id) && (
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-red-600 align-middle"
                      role="img" aria-label={tr("High-priority alert")} />
                  )}
                  {p.name}
                  {p.batch_count > 0 && <span className={`ml-1 tabular-nums ${on ? 'text-white/80' : 'text-gray-500'}`}>· {p.batch_count}</span>}
                </button>
              )
            })}
          </div>
        )}
        <p className="text-xs text-gray-500">
          {plots && plots.length === 0
            ? (isAdmin ? tr("No plots yet. Add them in Farm Map.") : tr("No plots have been added yet."))
            : isAdmin
              ? tr("Dashed plots are not drawn yet. Plots are set up in Farm Map. Workers see this map but cannot change it.")
              : tr("Dashed plots are not drawn yet.")}
        </p>
      </section>

      <aside aria-label={selected ? tr("Plot details") : tr("Farm summary")}
        className={`flex flex-col gap-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm ${stacked ? '' : 'lg:min-h-[60vh]'}`}>
        {selected ? (
          <>
            <button type="button" onClick={() => select(null)}
              className="-ml-1 inline-flex items-center gap-1.5 self-start rounded-md px-1 text-sm font-medium text-green-800 hover:text-green-900 min-h-[36px]">
              <ArrowLeft size={15} /> {tr("Farm summary")}
            </button>
            {alertsByPlot.has(selected.id) && <PlotAlertCard alerts={alertsByPlot.get(selected.id)!} />}
            <PlotSummaryBlock plot={selected} summary={summary} isAdmin={isAdmin} />
            <div className="mt-auto space-y-2 pt-2">
              <Link to={newHarvestPath(selected.id)}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-green-800 px-4 text-sm font-bold text-white hover:bg-green-900">
                <Plus size={17} strokeWidth={2.2} /> {tr("New harvest in {0}", selected.name)}
              </Link>
              {isAdmin && (
                <Link to={`/farm-map?plot=${selected.id}`}
                  className="block py-1.5 text-center text-sm font-medium text-green-800 underline underline-offset-2 hover:text-green-900">
                  {tr("Edit plots in Farm Map")}
                </Link>
              )}
            </div>
          </>
        ) : (
          <>
            {alerts && <AlertSummary alerts={alerts} onReview={(id) => select(id, true)} />}

            <div>
              <h2 className="text-lg font-bold text-gray-900">{tr("Farm summary")}</h2>
              <p className="mt-0.5 text-sm text-gray-500">{tr("Tap a plot on the map to see its harvest.")}</p>
            </div>

            {plots ? (
              <dl className="grid grid-cols-2 gap-2">
                {([[tr("Batches"), totalBatches.toLocaleString(locale)], [tr("Harvested"), kg(totalKg)]] as const).map(([label, value]) => (
                  <div key={label} className="rounded-xl border border-gray-200 px-3.5 py-3">
                    <dt className="text-xs font-medium text-gray-500">{label}</dt>
                    <dd className="mt-0.5 text-2xl font-semibold tracking-tight text-gray-900 tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <div className="flex justify-center py-4"><Loader2 size={18} className="animate-spin text-green-700" /></div>
            )}

            {needsGrading && needsGrading.count > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-green-200 bg-green-50 px-3.5 py-2.5">
                <p className="text-sm text-green-950">{tr("{0} batch(es) need grading", needsGrading.count)}</p>
                <button type="button" onClick={needsGrading.onShow}
                  className="min-h-[34px] rounded-lg bg-green-800 px-3 text-xs font-semibold text-white hover:bg-green-900">
                  {tr("Show")}
                </button>
              </div>
            )}

            {plots && (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">{tr("Plots with harvest")}</h3>
                {withHarvest.length === 0 ? (
                  <p className="mt-1.5 text-sm italic text-gray-500">{tr("No batches are linked to a plot yet.")}</p>
                ) : (
                  <ul className="mt-1.5">
                    {withHarvest.map((p) => (
                      <li key={p.id} className="border-t border-gray-100 first:border-0">
                        <button type="button" onClick={() => select(p.id, true)}
                          className="flex min-h-[42px] w-full items-center justify-between gap-3 text-left text-sm hover:text-green-800">
                          <span className="font-medium text-gray-900">{p.name}</span>
                          <span className="text-gray-600 tabular-nums">{batchLabel(p)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {isAdmin && (
              <Link to="/farm-map" className="mt-auto pt-2 text-center text-sm font-medium text-green-800 underline underline-offset-2 hover:text-green-900">
                {tr("Edit plots in Farm Map")}
              </Link>
            )}
          </>
        )}
      </aside>
    </div>
  )
}

// ── High-priority alerts (admin) ─────────────────────────────────────────────

/** "PT-2026-003, PT-2026-005": the batches behind a transport alert, or '' */
const batchNumbers = (a: PlacedAlert) =>
  [...new Set(a.transports.map((t) => t.batch_number).filter(Boolean))].join(', ')

/** Farm summary: every alert-and-plot pair plus every farm-wide alert. Red is for alerts only. */
function AlertSummary({ alerts, onReview }: { alerts: PlotAlerts; onReview: (plotId: number) => void }) {
  const placed = alerts.plots.flatMap((p) => p.alerts.map((a) => ({ plot: p, alert: a })))
  const total = placed.length + alerts.farm_wide.length
  if (total === 0) return null
  return (
    <section aria-label={tr("High-priority alerts")} className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-red-800">
        <AlertTriangle size={15} strokeWidth={2} aria-hidden />
        {total === 1 ? tr("1 high-priority alert") : tr("{0} high-priority alerts", total)}
      </p>
      <ul className="mt-1.5 divide-y divide-red-100">
        {placed.map(({ plot, alert }) => (
          <li key={`${plot.plot_id}-${alert.key}`} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0 text-sm text-gray-900">
              <span className="font-semibold">{plot.plot_name}</span>: {describeAlert(alert).title}
              {batchNumbers(alert) && <span className="block text-xs text-gray-600 tabular-nums">{batchNumbers(alert)}</span>}
            </span>
            <button type="button" onClick={() => onReview(plot.plot_id)}
              className="min-h-[36px] shrink-0 rounded-lg border border-red-300 bg-white px-3 text-xs font-semibold text-red-800 hover:bg-red-100">
              {tr("Review")}
            </button>
          </li>
        ))}
        {alerts.farm_wide.map((alert, i) => (
          <li key={`farm-${alert.key}-${i}`} className="py-1.5 text-sm text-gray-800">
            {describeAlert(alert).title}
            <span className="ml-1 text-xs text-gray-500">({tr("whole farm")})</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * Selected plot: its first alert in full, and a count of the rest. No Dismiss here.
 * Red marks the alert itself; the advice and its action use the app's green.
 */
function PlotAlertCard({ alerts }: { alerts: PlacedAlert[] }) {
  const navigate = useNavigate()
  const first = alerts[0]
  const { title, reason, path } = describeAlert(first)
  const transport = path === '/transport'
  const more = alerts.length - 1
  return (
    <section aria-label={tr("High-priority alert")}
      className="overflow-hidden rounded-xl border border-red-200 bg-white shadow-sm">
      {/* Header: what is wrong */}
      <div className="flex items-start gap-3 border-b border-red-100 bg-red-50 px-4 py-3">
        <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-600 text-white" aria-hidden>
          <AlertTriangle size={16} strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">{tr("High priority")}</p>
          <p className="text-[15px] font-semibold leading-snug text-gray-900">{title}</p>
        </div>
      </div>

      <div className="space-y-3 px-4 py-3.5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">{tr("Problem")}</p>
          <p className="mt-0.5 text-sm leading-relaxed text-gray-700">{reason}</p>
        </div>

        {/* Which batch: one line per overdue transport, linked to its batch */}
        {first.transports.length > 0 && (
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
              {first.batch_ids.length > 1 ? tr("Affected batches") : tr("Affected batch")}
            </p>
            <ul className="mt-1 divide-y divide-gray-100 rounded-lg border border-gray-200">
              {first.transports.map((t) => {
                const what = t.arrangement_type === 'buyer_pickup'
                  ? tr("Pickup by {0}", t.party || tr("buyer"))
                  : tr("Delivery to {0}", t.party || '—')
                const due = t.scheduled_date ? tr("due {0}", formatDate(t.scheduled_date)) : ''
                const body = (
                  <>
                    <span className="font-semibold text-gray-900 tabular-nums">{t.batch_number ?? tr("No batch linked")}</span>
                    <span className="block text-xs text-gray-600">{what}{due && ` · ${due}`}</span>
                  </>
                )
                return (
                  <li key={t.id}>
                    {t.batch_id != null ? (
                      <Link to={`/harvest/${t.batch_id}`}
                        className="flex min-h-[48px] items-center justify-between gap-2 px-3 py-2 text-sm hover:bg-gray-50">
                        <span className="min-w-0">{body}</span>
                        <ChevronRight size={16} className="shrink-0 text-gray-400" aria-hidden />
                      </Link>
                    ) : (
                      <div className="px-3 py-2 text-sm">{body}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {/* The advice: green, like the rest of the PineTrack Agent */}
        <div className="rounded-lg border border-green-100 bg-green-50/70 px-3 py-2.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-green-800">
            <Lightbulb size={13} strokeWidth={2} aria-hidden /> {tr("What to do")}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-gray-800">{alertAction(first.key)}</p>
        </div>

        <button type="button" onClick={() => navigate(path)}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-green-800 px-4 text-sm font-semibold text-white hover:bg-green-900">
          {transport ? tr("View transport") : tr("View")} <ArrowRight size={16} aria-hidden />
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-gray-100 bg-gray-50/70 px-4 py-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
          <Sparkles size={12} aria-hidden /> {tr("AI recommendation")}
        </span>
        {more > 0 && (
          <span className="text-[11px] font-semibold text-red-700">{tr("+{0} more", more)}</span>
        )}
      </div>
    </section>
  )
}
