import { useEffect, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'

import { apiClient, apiErrorMessage } from '../../services/api'
import type { CropAdvice as Advice, Plot } from '../../types'
import { tr } from '../../i18n'
import { formatDate } from './geo'

const PRIORITY_LABEL = { high: () => tr("High"), medium: () => tr("Medium"), low: () => tr("Low") }

/**
 * AI advice from the plot's stored greenness readings. Generated only when an
 * admin presses the button; the same readings reuse the last advice. Workers
 * see the last saved advice.
 */
export default function CropAdvice({ plot, isAdmin, hasReading, readingKey }: {
  plot: Plot
  isAdmin: boolean
  /** The plot has a clear reading to advise on */
  hasReading: boolean
  /** Changes when new readings arrive, so the saved advice is looked up again */
  readingKey: string
}) {
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    apiClient.getCropAdvice(plot.id)
      .then((a) => live && setAdvice(a))
      .catch(() => live && setAdvice(null))
      .finally(() => live && setLoading(false))
    return () => { live = false }
  }, [plot.id, readingKey])

  const generate = async () => {
    setBusy(true)
    setError('')
    try {
      setAdvice(await apiClient.generateCropAdvice(plot.id, !!advice && !advice.outdated))
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not get AI advice.")))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return null
  if (!advice && !isAdmin) return null

  return (
    <div className="space-y-2 border-t border-green-100 pt-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <Sparkles size={14} className="text-green-700" /> {tr("AI advice")}
        </h4>
        {advice && (
          <span className="text-[11px] text-gray-500">
            {advice.source === 'gemini' ? tr("Gemini") : tr("Built-in rules")} · {formatDate(advice.generated_at)}
          </span>
        )}
      </div>

      {advice ? (
        <>
          {advice.based_on && (
            <p className="text-[11px] text-gray-500">
              {tr("Based on {0} clear image(s), latest {1}.", advice.based_on.clear_readings,
                formatDate(advice.based_on.latest_clear.date))}
            </p>
          )}
          {advice.outdated && (
            <p className="text-xs text-gray-700">{tr("New readings since this advice was made.")}</p>
          )}
          <ul className="space-y-2">
            {advice.items.map((item) => (
              <li key={item.id} className="rounded-lg border border-gray-200 p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-gray-900">{item.title}</p>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                    item.priority === 'high' ? 'bg-green-900 text-white' : 'border border-green-800/40 text-green-900'}`}>
                    {PRIORITY_LABEL[item.priority]?.() ?? item.priority}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-gray-700">{item.description}</p>
                <p className="mt-1.5 text-[11px] text-gray-500">
                  <span className="font-semibold text-green-900">{item.action}</span>
                  {item.impact && ` · ${item.impact}`} · {tr("Confidence {0}%", item.confidence)}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-xs text-gray-600">
          {hasReading ? tr("Ask for advice based on this plot's greenness readings.") : tr("Advice needs a clear satellite reading first.")}
        </p>
      )}

      {error && <p className="text-xs text-red-700">{error}</p>}

      {isAdmin && hasReading && (
        <button type="button" onClick={generate} disabled={busy}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-green-800 px-3 py-2 text-sm font-semibold text-white hover:bg-green-900 min-h-[44px] disabled:opacity-60">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {advice && !advice.outdated ? tr("Ask the AI again") : tr("Get AI advice")}
        </button>
      )}
      <p className="text-[11px] text-gray-500">{tr("Suggestions only. Check the plot on foot before acting.")}</p>
    </div>
  )
}
