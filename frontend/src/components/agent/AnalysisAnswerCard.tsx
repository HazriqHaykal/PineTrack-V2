import { useState } from 'react'
import { Info, Lightbulb } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { PlotAnalysisAnswer, PlotAnalysisRow, PlotAnalysisTable, PlotAnalysisTrend } from '../../types'
import { locale, tr } from '../../i18n'

// Chart colours: the top bar dark green, the others light green, on a pale track
const TOP = '#166534'
const REST = '#86efac'
const TRACK = '#f0fdf4'
const GRID = '#e5e7eb'

// The server rounds: average fruit weight to 2 places, everything else to 1
const num = (v: number) => v.toLocaleString(locale, { maximumFractionDigits: 2 })

export function formatValue(v: number, unit: PlotAnalysisAnswer['unit'] | 'text'): string {
  if (unit === 'kg') return `${num(v)} kg`
  if (unit === '%') return `${num(v)}%`
  if (unit === 'batches') return v === 1 ? tr("1 batch") : tr("{0} batches", num(v))
  return num(v)
}

const emptyText = (r: PlotAnalysisRow) => (r.empty === 'not_graded' ? tr("not graded yet") : tr("no data"))

function fmtDate(iso: string | null, withYear: boolean) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale, {
    day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC',
  })
}

/** The agent's mark: a lightbulb in a pale green circle (no emoji) */
export function AgentMark({ size = 28 }: { size?: number }) {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full bg-green-50 text-green-700 ring-1 ring-inset ring-green-100"
      style={{ width: size, height: size }}>
      <Lightbulb size={Math.round(size * 0.5)} strokeWidth={1.9} />
    </span>
  )
}

export function AgentHeader() {
  return (
    <p className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-gray-900">
      <AgentMark size={26} />
      {tr("PineTrack Agent")}
    </p>
  )
}

// ── Visuals ──────────────────────────────────────────────────────────────────

/** Horizontal bars from zero; the top value dark green, the rest light green, empty rows as a bare track */
function PlotBars({ answer, caption }: { answer: PlotAnalysisAnswer; caption?: string }) {
  const filled = answer.rows.filter((r) => r.value !== null) as (PlotAnalysisRow & { value: number })[]
  const max = Math.max(0, ...filled.map((r) => r.value))
  const sameColour = !!answer.single_grade_view
  // Phones: name and value on one line, the bar full width below. Wider: name, bar, value in a row.
  const cols = answer.group_by === 'reason'
    ? 'sm:grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_minmax(7rem,11.5rem)]'
    : 'sm:grid-cols-[4.5rem_minmax(0,1fr)_minmax(7rem,11.5rem)]'
  const bar = 'order-last col-span-2 sm:order-none sm:col-span-1 block h-5 rounded'
  return (
    <ul className="space-y-2.5" aria-label={caption ?? answer.title}>
      {answer.rows.map((r) => {
        const pct = r.value !== null && max > 0 ? Math.max((r.value / max) * 100, r.value > 0 ? 1.5 : 0) : 0
        const top = !sameColour && r.value !== null && r.value === max && max > 0
        return (
          <li key={r.label} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 ${cols}`}>
            <span className="truncate text-sm font-semibold text-gray-900" title={r.label}>{r.label}</span>
            <span className={bar} style={{ background: TRACK }} aria-hidden>
              {pct > 0 && (
                <span className="block h-5 rounded" style={{ width: `${pct}%`, background: sameColour || top ? TOP : REST }} />
              )}
            </span>
            {r.value === null ? (
              <span className="text-right text-sm font-semibold text-gray-500 sm:text-left">{emptyText(r)}</span>
            ) : (
              <span className="min-w-0 text-right sm:text-left">
                <span className="block text-sm font-bold tabular-nums text-gray-900">{formatValue(r.value, answer.unit)}</span>
                <span className="block text-[11px] leading-snug text-gray-500">{r.sub}</span>
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function MonthLine({ answer }: { answer: PlotAnalysisAnswer }) {
  return (
    <div className="h-56" role="img" aria-label={answer.title}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={answer.rows} margin={{ top: 8, right: 28, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6b7280' }} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis domain={[0, 'auto']} tick={{ fontSize: 11, fill: '#6b7280' }} tickLine={false} axisLine={false} width={44} />
          <Tooltip
            formatter={(v: number) => formatValue(v, answer.unit)}
            labelStyle={{ fontWeight: 600, color: '#111827' }}
            contentStyle={{ borderRadius: 10, borderColor: GRID, fontSize: 12 }} />
          <Line type="monotone" dataKey="value" name={answer.title} stroke={TOP} strokeWidth={2.5}
            dot={{ r: 3.5, fill: TOP }} activeDot={{ r: 5 }} connectNulls={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

const th = 'px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-gray-600'

function RowsTable({ answer }: { answer: PlotAnalysisAnswer }) {
  const first = answer.group_by === 'month' ? tr("Month") : answer.group_by === 'reason' ? tr("Reason")
    : answer.single_grade_view ? tr("Grade") : tr("Plot")
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="w-full text-sm">
        <caption className="sr-only">{answer.title}</caption>
        <thead>
          <tr className="bg-green-50/60 text-left">
            <th scope="col" className={th}>{first}</th>
            <th scope="col" className={th}>{tr("Value")}</th>
            <th scope="col" className={th}>{tr("Details")}</th>
            <th scope="col" className={`${th} text-right`}>{tr("Batches")}</th>
          </tr>
        </thead>
        <tbody>
          {answer.rows.map((r) => (
            <tr key={r.label} className="border-t border-gray-100">
              <th scope="row" className="px-3 py-2 text-left font-semibold text-gray-900">{r.label}</th>
              <td className="px-3 py-2 tabular-nums text-gray-900">
                {r.value === null ? <span className="text-gray-500">{emptyText(r)}</span> : formatValue(r.value, answer.unit)}
              </td>
              <td className="px-3 py-2 text-gray-600">{r.value === null ? '—' : r.sub}</td>
              <td className="px-3 py-2 text-right tabular-nums text-gray-700">{r.batches}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Compare, scorecard and advice: one row per plot, one column per measure */
function PlotTable({ table, caption }: { table: PlotAnalysisTable; caption: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="bg-green-50/60 text-left">
            <th scope="col" className={th}>{tr("Plot")}</th>
            {table.columns.map((c) => (
              <th key={c.key} scope="col" className={`${th} ${c.unit === 'text' ? '' : 'text-right'}`}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r) => (
            <tr key={r.label} className="border-t border-gray-100">
              <th scope="row" className="px-3 py-2 text-left font-semibold text-gray-900">{r.label}</th>
              {table.columns.map((c) => {
                const v = r.cells[c.key]
                return (
                  <td key={c.key} className={`px-3 py-2 ${c.unit === 'text' ? 'text-gray-700' : 'text-right tabular-nums text-gray-900'}`}>
                    {v === null || v === undefined ? <span className="text-gray-400" title={tr("no data")}>—</span>
                      : typeof v === 'number' ? formatValue(v, c.unit) : v}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const TREND_TEXT: Record<PlotAnalysisTrend['direction'], string> = {
  rising: tr("Rising"), falling: tr("Falling"), flat: tr("About flat"), not_enough: tr("Not enough months yet"),
}

/** Trend direction and the server's key figures, as one short grey line */
function FiguresLine({ answer }: { answer: PlotAnalysisAnswer }) {
  const parts = [
    ...(answer.trend ? [TREND_TEXT[answer.trend.direction]] : []),
    ...(answer.facts ?? []).map((f) => `${f.label}: ${formatValue(f.value, f.unit)}`),
  ]
  if (!parts.length) return null
  return <p className="mt-3 text-xs text-gray-600">{parts.join('. ')}.</p>
}

/** "Did you mean…": only questions from the server's own list, each one it can answer */
function SuggestionChips({ suggestions, onAsk, busy }: { suggestions: string[]; onAsk?: (q: string) => void; busy?: boolean }) {
  if (!suggestions.length || !onAsk) return null
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-gray-600">{tr("Did you mean…")}</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {suggestions.map((q) => (
          <button key={q} type="button" onClick={() => onAsk(q)} disabled={busy}
            className="inline-flex min-h-[34px] items-center rounded-full border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:border-green-700/60 hover:text-green-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700 disabled:opacity-60">
            {q}
          </button>
        ))}
      </div>
    </div>
  )
}

function SourceLine({ answer }: { answer: PlotAnalysisAnswer }) {
  const { batches, from, to } = answer.source
  if (!batches) return null
  const sameYear = !!from && !!to && from.slice(0, 4) === to.slice(0, 4)
  const range = from && to && from !== to ? tr("{0} to {1}", fmtDate(from, !sameYear), fmtDate(to, true)) : fmtDate(from ?? to, true)
  return (
    <p className="text-xs text-gray-500">
      {batches === 1 ? tr("Based on 1 batch, {0}.", range) : tr("Based on {0} batches, {1}.", batches, range)}
    </p>
  )
}

// ── The answer ───────────────────────────────────────────────────────────────

/**
 * One answer, full column width: the sentence, an optional note, the chart (or table) with its
 * toggle, the recommendation and where the numbers came from.
 */
export default function AnalysisAnswerCard({ answer, onAsk, busy }: {
  answer: PlotAnalysisAnswer
  /** Sends a suggested question as if it were typed */
  onAsk?: (question: string) => void
  busy?: boolean
}) {
  const [asTable, setAsTable] = useState(false)
  const hasValues = answer.rows.some((r) => r.value !== null)
  const table = answer.table
  const ok = answer.status === 'ok'

  return (
    <article className="w-full rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
      <AgentHeader />
      <p className="text-[15px] leading-relaxed text-gray-900">{answer.text}</p>

      {answer.cause_note && (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-amber-800">
          <Info size={15} strokeWidth={1.9} className="mt-0.5 shrink-0" aria-hidden />
          {answer.cause_note}
        </p>
      )}

      {answer.status === 'unsupported' && answer.supported && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-700">
          {answer.supported.map((s) => <li key={s}>{s}</li>)}
        </ul>
      )}
      {answer.status === 'unsupported' && (
        <SuggestionChips suggestions={answer.suggestions ?? []} onAsk={onAsk} busy={busy} />
      )}

      {ok && table && (
        <div className="mt-4">
          <p className="mb-2.5 text-xs font-medium text-gray-500">{answer.title}</p>
          <PlotTable table={table} caption={answer.title} />
          {answer.mode === 'compare' && hasValues && (
            <div className="mt-4">
              <p className="mb-2.5 text-xs font-medium text-gray-500">{answer.chart_title}</p>
              <PlotBars answer={answer} caption={answer.chart_title} />
            </div>
          )}
        </div>
      )}

      {ok && !table && hasValues && (
        <div className="mt-4">
          <p className="mb-2.5 text-xs font-medium text-gray-500">{answer.title}</p>
          {asTable ? <RowsTable answer={answer} />
            : answer.group_by === 'month' ? <MonthLine answer={answer} /> : <PlotBars answer={answer} />}
          <button type="button" onClick={() => setAsTable((v) => !v)}
            className="mt-3 rounded text-xs font-medium text-green-800 underline underline-offset-2 hover:text-green-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700">
            {asTable ? tr("View as chart") : tr("View as table")}
          </button>
        </div>
      )}

      {ok && <FiguresLine answer={answer} />}

      {answer.recommendation && (
        <div className="mt-3 rounded-lg border border-green-200 border-l-4 border-l-[#166534] bg-green-50 px-3.5 py-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-green-900">{tr("Recommendation")}</p>
          <p className="mt-0.5 text-sm text-gray-800">{answer.recommendation}</p>
        </div>
      )}

      {answer.general_suggestion && (
        <p className="mt-2 text-xs text-gray-600">
          <span className="font-semibold">{tr("General suggestion, not from your data")}:</span> {answer.general_suggestion}
        </p>
      )}

      {(answer.source.batches > 0 || answer.notes.length > 0) && (
        <div className="mt-3 space-y-0.5">
          <SourceLine answer={answer} />
          {answer.notes.map((n) => <p key={n} className="text-xs text-gray-500">{n}</p>)}
        </div>
      )}
    </article>
  )
}
