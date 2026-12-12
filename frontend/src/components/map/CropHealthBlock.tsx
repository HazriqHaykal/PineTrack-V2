import { useState } from 'react'
import { Loader2, Minus, Plus, RefreshCw } from 'lucide-react'

import type { Plot, PlotHealth } from '../../types'
import { tr } from '../../i18n'
import { formatDate } from './geo'
import CropAdvice from './CropAdvice'
import { CropHealthState, ndviText } from './useCropHealth'

/**
 * Experimental crop health for one plot: latest clear greenness value, a small
 * trend line, the last clear image date and, for admins, a refresh button. The
 * button is the only thing that uses the Copernicus allowance.
 */
export default function CropHealthBlock({ plot, crop, isAdmin }: {
  plot: Plot
  crop: CropHealthState
  isAdmin: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [showDetails, setShowDetails] = useState(false)
  const h = crop.health(plot.id)
  const canCheck = isAdmin && !!crop.data?.configured && !!plot.boundary && plot.is_active
  const hasDetails = !!(h?.last_clear || h?.checked_at)

  const refresh = async (force = false) => {
    setBusy(true)
    setNote('')
    setError('')
    try {
      const r = await crop.refreshPlot(plot.id, force)
      if (r.result === 'failed') setError(r.message)
      else setNote(tr(r.message))
    } catch {
      setError(tr("Could not refresh crop health. Saved values are still shown."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 bg-gray-50/60 p-4" aria-label={tr("Crop health")}>
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 className="text-sm font-semibold text-gray-900">{tr("Crop health")}</h3>
          {h?.last_clear && (
            <span className="text-xs text-gray-500 tabular-nums">{tr("Last clear image: {0}", formatDate(h.last_clear.date))}</span>
          )}
        </div>
        <p className="inline-block rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700">
          {tr("Experimental: shows greenness, not ripeness")}
        </p>
      </div>

      {crop.loadError ? (
        <p className="text-sm text-gray-600">{crop.loadError}</p>
      ) : !crop.data ? (
        <div className="flex justify-center py-2"><Loader2 size={16} className="animate-spin text-green-700" /></div>
      ) : !plot.boundary ? (
        <p className="text-sm text-gray-600">{tr("Draw the outline first to get satellite readings.")}</p>
      ) : (
        <Reading h={h} />
      )}

      {crop.data && !crop.data.configured && (
        <p className="text-xs text-gray-500">
          {isAdmin
            ? tr("Not set up yet: add CDSE_CLIENT_ID and CDSE_CLIENT_SECRET to backend/.env.")
            : tr("Crop health is not set up yet.")}
        </p>
      )}

      {h?.result === 'failed' && !error && h.message && <p className="text-xs text-red-700">{h.message}</p>}
      {error && <p className="text-xs text-red-700">{error}</p>}
      {note && <p className="text-xs text-green-900">{note}</p>}

      {(hasDetails || canCheck) && (
        <div className="flex items-center justify-between gap-2">
          {hasDetails ? (
            <button type="button" aria-expanded={showDetails} onClick={() => setShowDetails((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1 text-sm font-medium text-green-800 hover:text-green-900">
              {showDetails ? <Minus size={14} aria-hidden /> : <Plus size={14} aria-hidden />} {tr("Details")}
            </button>
          ) : <span />}
          {canCheck && (
            <button type="button" onClick={() => refresh()} disabled={busy} title={tr("Check satellite for this plot")}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-800 shadow-sm hover:bg-gray-50 disabled:opacity-60">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={14} className="text-green-700" />}
              {tr("Check satellite")}
            </button>
          )}
        </div>
      )}

      {showDetails && hasDetails && (
        <dl className="space-y-1 rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-xs text-gray-600 tabular-nums">
          {h?.last_clear && (
            <div className="flex justify-between gap-2">
              <dt>{tr("Pixels clear")}</dt>
              <dd>{tr("{0} of {1}", h.last_clear.clear_pixels, h.last_clear.total_pixels)}</dd>
            </div>
          )}
          {h?.checked_at && (
            <div className="flex justify-between gap-2">
              <dt>{tr("Last checked")}</dt>
              <dd>{formatDate(h.checked_at)}</dd>
            </div>
          )}
        </dl>
      )}

      {crop.data?.configured !== false && plot.boundary && crop.data && (
        <CropAdvice plot={plot} isAdmin={isAdmin} hasReading={!!h?.last_clear}
          readingKey={`${h?.last_clear?.date ?? ''}:${h?.latest_pass ?? ''}`} />
      )}

      {/* Copernicus credit: always visible on the card */}
      {crop.data && <p className="text-[11px] text-gray-500">{crop.data.attribution}</p>}
    </section>
  )
}

function Reading({ h }: { h: PlotHealth | undefined }) {
  if (!h?.last_clear) {
    return (
      <p className="text-sm text-gray-600">
        {h?.latest_pass ? tr("Only cloudy images so far.") : tr("No satellite reading yet.")}
      </p>
    )
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-4">
        <p className="shrink-0 text-3xl font-bold tracking-tight text-gray-900 tabular-nums">NDVI {ndviText(h.last_clear.ndvi)}</p>
        {h.trend.length >= 2 && <div className="min-w-0 flex-1"><Sparkline points={h.trend} /></div>}
      </div>
      {h.cloudy_since_last_clear && h.latest_pass && (
        <p className="text-xs text-gray-600">{tr("Only cloudy images since then (latest pass {0}).", formatDate(h.latest_pass))}</p>
      )}
    </div>
  )
}

/** A small trend line of the last clear readings (plain SVG, green on white) */
function Sparkline({ points }: { points: { date: string; ndvi: number }[] }) {
  const W = 240
  const H = 44
  const pad = 5
  const values = points.map((p) => p.ndvi)
  const lo = Math.max(-1, Math.min(...values) - 0.05)
  const hi = Math.min(1, Math.max(...values) + 0.05)
  const x = (i: number) => pad + (i * (W - 2 * pad)) / (points.length - 1)
  const y = (v: number) => H - pad - ((v - lo) / (hi - lo || 1)) * (H - 2 * pad)
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.ndvi).toFixed(1)}`).join(' ')
  const first = points[0]
  const last = points[points.length - 1]

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-11 w-full" role="img"
        aria-label={tr("Greenness trend: {0} on {1} to {2} on {3}", ndviText(first.ndvi), formatDate(first.date),
          ndviText(last.ndvi), formatDate(last.date))}>
        <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke="#e5e7eb" />
        <path d={path} fill="none" stroke="#166534" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle key={p.date} cx={x(i)} cy={y(p.ndvi)} r={2.5} fill="#ffffff" stroke="#166534" strokeWidth={1.5}>
            <title>{`${formatDate(p.date)}: NDVI ${ndviText(p.ndvi)}`}</title>
          </circle>
        ))}
      </svg>
      <figcaption className="text-right text-[10.5px] text-gray-500 tabular-nums">
        {tr("{0} clear images", points.length)}
      </figcaption>
    </figure>
  )
}
