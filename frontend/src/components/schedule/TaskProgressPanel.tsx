import { useEffect, useState } from 'react'
import { ChevronDown, Info } from 'lucide-react'
import { apiClient, apiErrorMessage } from '../../services/api'
import { TaskProgress } from '../../types'
import { formatDay } from './taskMeta'

import { tr } from '../../i18n'
const PERIODS: { value: TaskProgress['period']; label: string }[] = [
  { value: '7d', label: tr("Last 7 days") },
  { value: '30d', label: tr("Last 30 days") },
  { value: 'month', label: tr("This month") },
]

/**
 * Worker progress for a reporting period, from the backend. Workers are listed
 * by name, not ranked: counts show workload and what needs follow-up, not how
 * productive anyone is.
 */
export default function TaskProgressPanel({ refreshKey }: { refreshKey?: unknown }) {
  const [open, setOpen] = useState(true)
  const [period, setPeriod] = useState<TaskProgress['period']>('7d')
  const [data, setData] = useState<TaskProgress | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    apiClient.getTaskProgress(period)
      .then((d) => { if (active) { setData(d); setError(null) } })
      .catch((e) => { if (active) setError(apiErrorMessage(e, tr("Could not load task progress"))) })
    return () => { active = false }
  }, [period, refreshKey])

  const t = data?.totals
  const rate = (r: number | null) => (r == null ? '—' : `${r}%`)

  return (
    <section className="mb-6 bg-white rounded-xl border border-gray-100 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <ChevronDown size={16} className={`text-gray-500 transition-transform ${open ? '' : '-rotate-90'}`} />
          {tr("Worker Progress")}
        </button>
        <div role="group" aria-label={tr("Reporting period")} className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
          {PERIODS.map((p) => (
            <button key={p.value} onClick={() => setPeriod(p.value)} aria-pressed={period === p.value}
              className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors ${
                period === p.value ? 'bg-green-700 text-white' : 'text-gray-700 hover:bg-gray-100'
              }`}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {open && (
        <div className="border-t border-gray-100 px-4 pb-4 pt-3">
          {error ? (
            <p className="text-sm text-gray-600">{error}</p>
          ) : !data || !t ? (
            <p className="text-sm text-gray-500">{tr("Loading…")}</p>
          ) : t.assigned === 0 ? (
            <p className="text-sm text-gray-500">{tr("No tasks were scheduled in this period.")}</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="text-xs text-gray-500">
                      {[tr("Worker"), tr("Assigned"), tr("Completed"), tr("In Progress"), tr("Overdue"), tr("Completion rate")].map((h, i) => (
                        <th key={h} className={`py-1.5 font-medium ${i ? 'text-right' : 'text-left'}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.workers.map((w) => (
                      <tr key={w.worker_id} className="border-t border-gray-100">
                        <td className="py-2 text-gray-900">
                          {w.name}{!w.active && <span className="ml-1.5 text-[11px] text-amber-800">{tr("(deactivated)")}</span>}
                        </td>
                        <td className="py-2 text-right tabular-nums">{w.assigned}</td>
                        <td className="py-2 text-right tabular-nums">{w.completed}</td>
                        <td className="py-2 text-right tabular-nums">{w.in_progress}</td>
                        <td className={`py-2 text-right tabular-nums ${w.overdue ? 'font-semibold text-red-700' : ''}`}>{w.overdue}</td>
                        <td className="py-2 text-right tabular-nums">{rate(w.completion_rate_percent)}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-gray-200 font-semibold text-gray-900">
                      <td className="py-2">{tr("All workers")}</td>
                      <td className="py-2 text-right tabular-nums">{t.assigned}</td>
                      <td className="py-2 text-right tabular-nums">{t.completed}</td>
                      <td className="py-2 text-right tabular-nums">{t.in_progress}</td>
                      <td className={`py-2 text-right tabular-nums ${t.overdue ? 'text-red-700' : ''}`}>{t.overdue}</td>
                      <td className="py-2 text-right tabular-nums">{rate(t.completion_rate_percent)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-3 flex gap-1.5 text-xs text-gray-500">
                <Info size={13} className="shrink-0 mt-px" />
                <span>
                  {tr("Tasks scheduled {0} to {1}, excluding cancelled. Completion rate = completed ÷ assigned. These counts show workload and follow-up needs, not individual productivity.",
                    formatDay(data.start_date, { day: 'numeric', month: 'short' }), formatDay(data.end_date, { day: 'numeric', month: 'short' }))}
                </span>
              </p>
            </>
          )}
        </div>
      )}
    </section>
  )
}
