import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, History, Plus } from 'lucide-react'
import AdminLayout from '../../components/layout/AdminLayout'
import AgentHistory from '../../components/agent/AgentHistory'
import PlotAnalysisChat from '../../components/agent/PlotAnalysisChat'
import { apiClient } from '../../services/api'
import { AgentDataScope, AIMetrics, AIStatus } from '../../types'

import { locale, tr } from '../../i18n'

/** "Using 6 batches, Plots 1 to 4, up to 15 Dec 2026", from the same batches the agent analyses */
function scopeText(s: AgentDataScope): string {
  if (!s.batches || !s.first_plot || !s.last_plot || !s.latest_date) return tr("No batches recorded yet")
  const batches = s.batches === 1 ? tr("1 batch") : tr("{0} batches", s.batches)
  const a = /^Plot (\d+)$/i.exec(s.first_plot)
  const b = /^Plot (\d+)$/i.exec(s.last_plot)
  const plots = s.first_plot === s.last_plot ? s.first_plot
    : a && b ? tr("Plots {0} to {1}", a[1], b[1])
    : tr("{0} to {1}", s.first_plot, s.last_plot)
  const [y, m, d] = s.latest_date.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  })
  return tr("Using {0}, {1}, up to {2}", batches, plots, date)
}

/**
 * PineTrack Agent: a plot analysis assistant (admin only). Alerts live in the
 * dashboard pop-up, so this page only answers questions about the plots.
 */
export default function AIInsights() {
  const [params, setParams] = useSearchParams()
  // Activity History is a secondary view; old ?tab=history links still open it
  const showHistory = params.get('view') === 'history' || params.get('tab') === 'history'
  const [status, setStatus] = useState<AIStatus | null>(null)
  const [metrics, setMetrics] = useState<AIMetrics | null>(null)
  const [scope, setScope] = useState<AgentDataScope | null>(null)
  const [chatKey, setChatKey] = useState(0)

  useEffect(() => {
    if (!showHistory) return
    apiClient.getAIStatus().then(setStatus).catch(() => setStatus(null))
    apiClient.getAIMetrics().then(setMetrics).catch(() => setMetrics(null))
  }, [showHistory])

  // The pill is left out if this fails: no made-up numbers
  useEffect(() => {
    if (showHistory) return
    apiClient.getAnalysisScope().then(setScope).catch(() => setScope(null))
  }, [showHistory, chatKey])

  const setView = (history: boolean) => {
    const next = new URLSearchParams(params)
    next.delete('tab')
    if (history) next.set('view', 'history')
    else next.delete('view')
    setParams(next)
  }

  const secondaryBtn = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 text-sm font-medium text-gray-800 shadow-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700'

  return (
    <AdminLayout>
      {/* One centred column; tall enough that the chat can centre its empty state and pin the composer */}
      <div className="mx-auto flex w-full max-w-[860px] flex-col min-h-[calc(100vh-2rem)] sm:min-h-[calc(100vh-3rem)] lg:min-h-[calc(100vh-4rem)]">
        <header className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">
              {showHistory ? tr("Activity History") : tr("PineTrack Agent")}
            </h1>
            {showHistory ? (
              <p className="mt-1 text-sm text-gray-500">{tr("Past agent answers and how often each tool is used.")}</p>
            ) : scope && (
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2.5 py-1 text-xs font-medium text-green-800 ring-1 ring-inset ring-green-200">
                <span className="h-1.5 w-1.5 rounded-full bg-green-600" aria-hidden />
                {scopeText(scope)}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {showHistory ? (
              <button onClick={() => setView(false)} className={secondaryBtn}>
                <ArrowLeft size={15} strokeWidth={1.75} /> {tr("Back to Agent")}
              </button>
            ) : (
              <>
                <button onClick={() => setView(true)} className={secondaryBtn}>
                  <History size={15} strokeWidth={1.75} /> {tr("Activity History")}
                </button>
                <button onClick={() => setChatKey((k) => k + 1)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-green-800/70 bg-white px-3.5 text-sm font-semibold text-green-900 shadow-sm hover:bg-green-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700">
                  <Plus size={15} strokeWidth={2} /> {tr("New chat")}
                </button>
              </>
            )}
          </div>
        </header>

        {showHistory ? <AgentHistory status={status} metrics={metrics} /> : <PlotAnalysisChat resetKey={chatKey} />}
      </div>
    </AdminLayout>
  )
}
