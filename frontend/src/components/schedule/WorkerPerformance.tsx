import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { apiClient, apiErrorMessage } from '../../services/api'
import { AnalyticsOverview } from '../../types'
import { tr } from '../../i18n'

const BAR = '#166534'

/**
 * Tasks per worker over the last 6 months (moved here from the Dashboard).
 * Same data and definition as before: analytics overview, excluding cancelled tasks.
 */
export default function WorkerPerformance() {
  const [data, setData] = useState<AnalyticsOverview | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    apiClient.getAnalyticsOverview(6)
      .then(setData)
      .catch((err) => setError(apiErrorMessage(err, tr("Failed to load worker performance."))))
  }, [])

  const workers = data?.worker_performance ?? []
  // First month of the 6-month window, as the backend counts it
  const since = data?.harvest_trend[0]?.month ?? ''
  const max = Math.max(1, ...workers.map((w) => w.tasks))

  return (
    <section className="mt-6 rounded-2xl border border-gray-100 bg-white p-5 shadow-sm" aria-labelledby="worker-performance">
      <h2 id="worker-performance" className="text-sm font-semibold text-gray-900">{tr("Worker Performance")}</h2>
      <p className="mt-0.5 text-xs text-gray-500">
        {data ? tr("Tasks scheduled since {0}, excluding cancelled · top {1}", since, workers.length || 8) : tr("Last 6 months")}
      </p>
      <div className="mt-4">
        {error ? (
          <p className="flex items-center gap-2 text-sm text-red-700"><AlertTriangle size={15} /> {error}</p>
        ) : !data ? (
          <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-6 animate-pulse rounded bg-gray-100" />)}</div>
        ) : workers.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-500">{tr("No tasks assigned in this period.")}</p>
        ) : (
          <>
            <ul className="grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-2">
              {workers.map((w) => {
                const pct = w.tasks ? Math.round((w.completed / w.tasks) * 100) : 0
                return (
                  <li key={w.worker_id}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="min-w-0 break-words font-medium text-gray-900">{w.name}</span>
                      <span className="whitespace-nowrap text-xs tabular-nums text-gray-600">
                        <span className="font-semibold text-gray-900">{w.completed}</span> {tr("of")} {w.tasks} {tr("done ·")} {pct}%
                      </span>
                    </div>
                    {/* Track length = tasks assigned (relative to the busiest worker); fill = completed */}
                    <div className="mt-1.5 h-2 rounded-full bg-gray-100" title={tr("{0} completed of {1} assigned", w.completed, w.tasks)}>
                      <div className="relative h-full rounded-full bg-gray-300" style={{ width: `${(w.tasks / max) * 100}%` }}>
                        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: BAR }} />
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-gray-300" />{tr("Assigned")}</span>
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BAR }} />{tr("Completed")}</span>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
