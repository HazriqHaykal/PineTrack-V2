import { AlertTriangle, RefreshCw, ShieldAlert } from 'lucide-react'
import RouteIllustration from './RouteIllustration'
import { formatValuation, money } from './wasteMeta'
import { WasteAnalysis, WasteValuation } from '../../types'

import { tr, locale } from '../../i18n'
const stamp = (iso: string) =>
  new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Revenue + savings − handling cost, each from the farm's own rates; parts without a rate are omitted */
export function ValuationBreakdown({ v, title }: { v: WasteValuation; title: string }) {
  const parts: [string, number | null, string][] = [
    [tr("Potential sales revenue"), v.revenue, '+'],
    [tr("Potential cost savings"), v.savings, '+'],
    [tr("Handling or processing cost"), v.handling_cost, '−'],
  ]
  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-gray-600">{title}</p>
        <p className="text-sm font-semibold text-gray-900 tabular-nums">{formatValuation(v)}</p>
      </div>
      {v.estimated ? (
        <dl className="mt-1.5 space-y-0.5 text-[11px] text-gray-600">
          {parts.filter(([, n]) => n != null).map(([name, n, sign]) => (
            <div key={name} className="flex justify-between gap-2">
              <dt>{name}</dt><dd className="tabular-nums">{sign} {money(n as number)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="mt-1 text-[11px] leading-snug text-gray-500">
        {v.estimated
          ? tr("Calculated by PineTrack from the farm's configured planning rates, not by the AI. An estimate, not income.")
          : tr("No planning rate is configured for this handling method, so no value is shown.")}
      </p>
    </div>
  )
}

/** One PineTrack Agent analysis: action, reasoning, alternatives, warnings and the calculated value */
export default function RecommendationCard({ a, onReanalyse, busy }: {
  a: WasteAnalysis
  onReanalyse?: () => void
  busy?: boolean
}) {
  const agent = a.source === 'gemini'
  // Never illustrate a reuse route the safety rules forbid for this record
  const showArt = !(a.method && a.restricted[a.method])
  const restricted = Object.entries(a.restricted)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
          agent ? 'bg-green-50 text-green-800 ring-green-200' : 'bg-gray-100 text-gray-700 ring-gray-200'
        }`}>
          {agent ? tr("Source: Gemini · {0}% confidence", Math.round(a.confidence * 100)) : tr("Source: Rules")}
        </span>
        <span className="text-[11px] text-gray-500">{tr("Analysed")} {stamp(a.analysed_at)}</span>
      </div>

      {a.stale && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle size={14} className="shrink-0 mt-px" />
          <span className="flex-1">{tr("This record was edited after the analysis. The advice below may no longer fit.")}</span>
        </div>
      )}

      <div className={`flex items-start gap-3 ${a.stale ? 'opacity-60' : ''}`}>
        {showArt && <RouteIllustration route={a.route} size="sm" />}
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{a.route_label}</p>
          <p className="text-base font-semibold text-gray-900 leading-snug">{a.action}</p>
          <p className="mt-0.5 text-sm text-gray-700">{a.explanation}</p>
        </div>
      </div>

      {a.alternatives.length > 0 && (
        <div>
          <p className="text-xs font-medium text-gray-600 mb-1">{tr("Alternative methods")}</p>
          <ul className="flex flex-wrap gap-1.5">
            {a.alternatives.map((alt) => (
              <li key={alt} className="rounded-md border border-gray-200 bg-white px-2 py-0.5 text-xs text-gray-700">{alt}</li>
            ))}
          </ul>
        </div>
      )}

      {(a.warning || !a.suitable_for_reuse) && (
        <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle size={14} className="shrink-0 mt-px" />
          {a.warning || tr("Not suitable for reuse.")}
        </p>
      )}

      {restricted.length > 0 && (
        <div className="rounded-lg border border-gray-200 px-3 py-2 text-xs text-gray-700">
          <p className="flex items-center gap-1.5 font-medium text-gray-900"><ShieldAlert size={14} className="text-red-700" />{tr("Not allowed for this waste")}</p>
          <p className="mt-0.5">{[...new Set(restricted.map(([, reason]) => reason))].join(' ')}</p>
        </div>
      )}

      {!a.stale && <ValuationBreakdown v={a.valuation} title={tr("Estimated net benefit if handled as recommended")} />}

      {onReanalyse && (
        <button type="button" onClick={onReanalyse} disabled={busy}
          className={`inline-flex items-center gap-1.5 text-sm font-medium disabled:opacity-60 ${a.stale ? 'text-amber-900 hover:underline' : 'text-gray-600 hover:text-gray-900'}`}>
          <RefreshCw size={14} strokeWidth={1.75} className={busy ? 'animate-spin' : ''} />
          {busy ? tr("Analysing…") : a.stale ? tr("Re-analyse now") : tr("Re-analyse")}
        </button>
      )}
    </div>
  )
}

/** Safety notes that must always be visible: an unsafe-for-reuse warning and methods the rules forbid */
export function SafetyNotice({ a }: { a: WasteAnalysis }) {
  const restricted = Object.entries(a.restricted)
  if (!a.warning && a.suitable_for_reuse && restricted.length === 0) return null
  return (
    <div role="note" className="space-y-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-900">
      <p className="flex items-center gap-1.5 font-semibold"><ShieldAlert size={15} className="shrink-0" />{tr("Safety warning")}</p>
      {(a.warning || !a.suitable_for_reuse) && <p>{a.warning || tr("Not suitable for reuse.")}</p>}
      {restricted.length > 0 && (
        <p><span className="font-medium">{tr("Not allowed for this waste")}:</span> {[...new Set(restricted.map(([, reason]) => reason))].join(' ')}</p>
      )}
    </div>
  )
}

/** The agent's reasoning, alternatives and source, for the expandable "More information" area */
export function RecommendationDetails({ a }: { a: WasteAnalysis }) {
  const agent = a.source === 'gemini'
  return (
    <div className="space-y-3">
      {a.explanation && (
        <div>
          <p className="text-xs text-gray-500">{tr("Why this suggestion")}</p>
          <p className="mt-0.5 text-sm text-gray-800">{a.explanation}</p>
        </div>
      )}
      {a.alternatives.length > 0 && (
        <div>
          <p className="text-xs text-gray-500 mb-1">{tr("Alternative methods")}</p>
          <ul className="flex flex-wrap gap-1.5">
            {a.alternatives.map((alt) => (
              <li key={alt} className="rounded-md border border-gray-200 bg-white px-2 py-0.5 text-xs text-gray-700">{alt}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-gray-500">
        {agent ? tr("Source: Gemini · {0}% confidence", Math.round(a.confidence * 100)) : tr("Source: Rules")} · {tr("Analysed")} {stamp(a.analysed_at)}
      </p>
    </div>
  )
}
