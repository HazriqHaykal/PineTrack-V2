import { useEffect, useState } from 'react'
import { CheckCircle2, Scale } from 'lucide-react'
import { apiClient, apiErrorMessage } from '../../services/api'
import { FruitGradeRule, FruitGradingRules, GradeLetter } from '../../types'
import { GRADES } from './GradeBadge'
import { tr } from '../../i18n'

type Draft = Record<GradeLetter, Record<keyof FruitGradeRule, string>>

const LOOK = [tr("Clean"), tr("Minor scratches"), tr("Surface scars")]
const SHAPE = [tr("Even"), tr("Slightly uneven"), tr("Bent or lopsided")]
const cell = 'w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-green-600'

const toDraft = (r: FruitGradingRules): Draft => Object.fromEntries(GRADES.map((g) => {
  const v = r.grades[g]
  const s = (n: number | null) => (n == null ? '' : String(n))
  return [g, { min_weight_kg: s(v.min_weight_kg), max_sunburn_percent: s(v.max_sunburn_percent), max_look: s(v.max_look), max_shape: s(v.max_shape) }]
})) as Draft

/**
 * Per-fruit grading rules (admin only; the backend refuses anyone else).
 * A fruit gets the highest grade whose checks it all passes. A blank value means
 * the rules are incomplete, and then no grade is suggested on the grading screen.
 */
export default function FruitGradingRulesCard() {
  const [rules, setRules] = useState<FruitGradingRules | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    apiClient.getFruitGradingRules()
      .then((r) => { setRules(r); setDraft(toDraft(r)); setConfirmed(r.confirmed) })
      .catch((err) => setError(apiErrorMessage(err, tr("Could not load the grading rules."))))
  }, [])

  const set = (g: GradeLetter, f: keyof FruitGradeRule, v: string) =>
    setDraft((d) => d && { ...d, [g]: { ...d[g], [f]: v } })

  const save = async () => {
    if (!draft) return
    const num = (s: string) => (s.trim() === '' ? null : Number(s))
    const grades = Object.fromEntries(GRADES.map((g) => [g, {
      min_weight_kg: num(draft[g].min_weight_kg), max_sunburn_percent: num(draft[g].max_sunburn_percent),
      max_look: num(draft[g].max_look), max_shape: num(draft[g].max_shape),
    }])) as Record<GradeLetter, FruitGradeRule>
    if (Object.values(grades).some((r) => Object.values(r).some((v) => v != null && (!Number.isFinite(v) || v < 0)))) {
      setError(tr("Values must be numbers of 0 or more."))
      return
    }
    setSaving(true)
    setError('')
    try {
      const r = await apiClient.updateFruitGradingRules({ grades, confirmed })
      setRules(r)
      setDraft(toDraft(r))
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not save the grading rules")))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div id="fruit-grading-rules" className="bg-white rounded-2xl border border-gray-100 shadow-sm scroll-mt-6">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-100">
        <Scale size={15} className="text-slate-600" />
        <h3 className="text-sm font-bold text-gray-900">{tr("Fruit Grading Rules")}</h3>
      </div>
      <div className="p-5 space-y-4">
        {rules && !rules.confirmed && (
          <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-800">
            {tr("Proposed values - not yet confirmed by the farm")}
          </p>
        )}
        <p className="text-xs text-gray-500 -mt-1">
          {tr("Each fruit gets the highest grade whose checks it passes. A weight of 0 means any weight. Leave a value blank and no grade is suggested until it is set.")}
        </p>

        {draft && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1.5 pr-2 font-medium">{tr("Grade")}</th>
                  <th className="py-1.5 px-1 font-medium">{tr("Min weight (kg)")}</th>
                  <th className="py-1.5 px-1 font-medium">{tr("Max sunburn (%)")}</th>
                  <th className="py-1.5 px-1 font-medium">{tr("Look at worst")}</th>
                  <th className="py-1.5 pl-1 font-medium">{tr("Shape at worst")}</th>
                </tr>
              </thead>
              <tbody>
                {GRADES.map((g) => (
                  <tr key={g} className="border-t border-gray-100">
                    <td className="py-2 pr-2 font-semibold text-gray-900">{g}</td>
                    <td className="py-2 px-1 w-20">
                      <input aria-label={tr("Grade {0} minimum weight", g)} type="number" min="0" step="0.05" className={cell}
                        value={draft[g].min_weight_kg} onChange={(e) => set(g, 'min_weight_kg', e.target.value)} />
                    </td>
                    <td className="py-2 px-1 w-20">
                      <input aria-label={tr("Grade {0} maximum sunburn", g)} type="number" min="0" max="100" step="1" className={cell}
                        value={draft[g].max_sunburn_percent} onChange={(e) => set(g, 'max_sunburn_percent', e.target.value)} />
                    </td>
                    <td className="py-2 px-1">
                      <select aria-label={tr("Grade {0} look limit", g)} className={cell}
                        value={draft[g].max_look} onChange={(e) => set(g, 'max_look', e.target.value)}>
                        <option value="">{tr("Not set")}</option>
                        {LOOK.map((l, i) => <option key={l} value={i}>{l}</option>)}
                      </select>
                    </td>
                    <td className="py-2 pl-1">
                      <select aria-label={tr("Grade {0} shape limit", g)} className={cell}
                        value={draft[g].max_shape} onChange={(e) => set(g, 'max_shape', e.target.value)}>
                        <option value="">{tr("Not set")}</option>
                        {SHAPE.map((l, i) => <option key={l} value={i}>{l}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-gray-100">
                  <td className="py-2 pr-2 font-semibold text-gray-900">{tr("Rejected")}</td>
                  <td colSpan={4} className="py-2 text-xs text-gray-600">
                    {tr("More sunburn than Grade D allows, or any of: rot, mould, insect bite, rodent bite, soft bruise, cracks.")}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {rules && !rules.complete && (
          <p className="text-xs text-gray-700">{tr("Some values are blank, so the grading screen suggests no grade until they are set.")}</p>
        )}

        <label className="flex items-center gap-2 text-sm text-gray-800">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="h-4 w-4 accent-green-700" />
          {tr("These values are confirmed by the farm")}
        </label>

        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-gray-500">
            {rules?.updated_by ? tr("Last saved by {0}", rules.updated_by) : tr("Not saved yet")}
          </p>
          <button type="button" onClick={save} disabled={saving || !draft}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-60">
            {saved ? <><CheckCircle2 size={15} /> {tr("Saved")}</> : saving ? tr("Saving…") : tr("Save rules")}
          </button>
        </div>
      </div>
    </div>
  )
}
