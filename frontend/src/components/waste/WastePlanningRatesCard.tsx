import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Coins } from 'lucide-react'
import { HANDLING_METHODS } from './wasteMeta'
import { apiClient, apiErrorMessage } from '../../services/api'
import { HandlingMethod, WasteRate } from '../../types'

import { tr } from '../../i18n'

type Draft = Record<string, Record<keyof WasteRate, string>>
const FIELDS: [keyof WasteRate, string][] = [
  ['revenue_per_kg', tr("Sales revenue")],
  ['saving_per_kg', tr("Cost savings")],
  ['cost_per_kg', tr("Handling cost")],
]

/**
 * Waste planning rates (RM per kg) used only to estimate the value of each
 * handling method. Lives in Settings; the Waste page just reads the result.
 */
export default function WastePlanningRatesCard() {
  const [draft, setDraft] = useState<Draft>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  // Links from Waste Management and Analytics jump straight to this card
  useEffect(() => {
    if (!loading && window.location.hash === '#waste-planning-rates') ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [loading])

  useEffect(() => {
    apiClient.getWasteRates()
      .then(({ rates }) => {
        const s = (n: number | null | undefined) => (n == null ? '' : String(n))
        setDraft(Object.fromEntries(HANDLING_METHODS.map((m) => {
          const r = rates[m.value]
          return [m.value, { revenue_per_kg: s(r?.revenue_per_kg), saving_per_kg: s(r?.saving_per_kg), cost_per_kg: s(r?.cost_per_kg) }]
        })))
      })
      .catch((err) => setError(apiErrorMessage(err, tr("Could not load the planning rates."))))
      .finally(() => setLoading(false))
  }, [])

  const save = async () => {
    const parsed: Partial<Record<HandlingMethod, WasteRate>> = {}
    for (const m of HANDLING_METHODS) {
      const d = draft[m.value] ?? { revenue_per_kg: '', saving_per_kg: '', cost_per_kg: '' }
      const n = (s: string) => (s.trim() === '' ? null : Number(s))
      const r = { revenue_per_kg: n(d.revenue_per_kg), saving_per_kg: n(d.saving_per_kg), cost_per_kg: n(d.cost_per_kg) }
      if (Object.values(r).some((v) => v != null && (!Number.isFinite(v) || v < 0))) {
        setError(tr("Rates must be numbers of 0 or more."))
        return
      }
      parsed[m.value] = r
    }
    setSaving(true)
    setError('')
    try {
      await apiClient.updateWasteRates(parsed)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not save the rates")))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div ref={ref} id="waste-planning-rates" className="bg-white rounded-2xl border border-gray-100 shadow-sm scroll-mt-6">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-100">
        <Coins size={15} className="text-slate-600" />
        <h3 className="text-sm font-bold text-gray-900">{tr("Waste Planning Rates")}</h3>
      </div>
      <div className="p-5 space-y-4">
        <p className="text-xs text-gray-500 -mt-1">
          {tr("RM per kg, used only to estimate value. Leave blank where the farm has no reliable figure.")}
        </p>
        {loading ? (
          <div className="h-40 animate-pulse rounded-xl bg-gray-50" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="text-xs text-gray-500">
                  <th className="text-left font-medium py-1.5">{tr("Handling method")}</th>
                  {FIELDS.map(([f, label]) => <th key={f} className="text-left font-medium py-1.5">{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {HANDLING_METHODS.map((m) => (
                  <tr key={m.value} className="border-t border-gray-100">
                    <td className="py-2 pr-2 font-medium text-gray-900">{m.label}</td>
                    {FIELDS.map(([f, label]) => (
                      <td key={f} className="py-2 pr-2">
                        <input type="number" inputMode="decimal" min="0" step="0.01" aria-label={`${m.label} ${label}`}
                          value={draft[m.value]?.[f] ?? ''} placeholder="—"
                          onChange={(e) => setDraft((d) => ({ ...d, [m.value]: { ...d[m.value], [f]: e.target.value } }))}
                          className="w-full h-9 px-3 border border-gray-200 rounded-lg text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-green-500" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-gray-500">
          {tr("Estimated Net Benefit = sales revenue + cost savings − handling cost, each = kg × rate. These are planning assumptions, not market prices, and never count as earned income or in the Profit Planner.")}
        </p>
        {error && <p className="text-xs text-red-600">{error}</p>}
        <div className="flex items-center gap-3">
          <button onClick={save} disabled={saving || loading}
            className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-semibold hover:bg-slate-800 transition-colors disabled:opacity-60">
            {saving ? tr("Saving…") : tr("Save rates")}
          </button>
          {saved && (
            <div className="flex items-center gap-1.5 text-green-600 text-xs font-semibold">
              <CheckCircle2 size={14} /> {tr("Saved")}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
