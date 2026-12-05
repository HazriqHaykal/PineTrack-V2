import { useEffect, useState } from 'react'
import { CheckCircle2, ClipboardList, Recycle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import WorkerLayout from '../../components/layout/WorkerLayout'
import GradingFields from '../../components/batch/GradingFields'
import QualityFields, { EMPTY_QUALITY, QualityInputs, qualityError, qualityPayload } from '../../components/batch/QualityFields'
import { GRADES, GRADE_META, PENDING_DOT, REJECTED_DOT } from '../../components/batch/GradeBadge'
import { EMPTY_GRADE_INPUTS, GradeInputs, fmtKg, gradesPayload, previewGrading } from '../../components/batch/grading'
import {
  ErrorNote, ICON_STROKE, Section, WorkerPage, inputCls, labelCls, primaryBtn, secondaryBtn,
} from '../../components/worker/ui'
import { apiClient, apiErrorMessage } from '../../services/api'
import { Harvest } from '../../types'

import { tr } from '../../i18n'
const today = () => new Date().toISOString().split('T')[0]

interface FormState {
  field_section: string
  harvest_date: string
  quantity_kg: string
  grades: GradeInputs
  rejected: string
  rejected_reason: string
  log_waste: boolean
  quality: QualityInputs
  notes: string
}

const emptyForm = (): FormState => ({
  field_section: '',
  harvest_date: today(),
  quantity_kg: '',
  grades: { ...EMPTY_GRADE_INPUTS },
  rejected: '',
  rejected_reason: 'damaged',
  log_waste: true,
  quality: { ...EMPTY_QUALITY },
  notes: '',
})

/** Section heading with its letter, so the three steps read in order */
const step = (letter: string, title: string) => `${letter}. ${title}`

export default function HarvestEntry() {
  const [form, setForm] = useState<FormState>(emptyForm)
  const [submitting, setSubmitting] = useState(false)
  const [saved, setSaved] = useState<{ harvest: Harvest; loggedWaste: boolean; reason: string } | null>(null)
  const [error, setError] = useState('')
  const [maturityValues, setMaturityValues] = useState<string[]>([])
  const navigate = useNavigate()

  // Maturity-index values already used on earlier batches, offered as suggestions
  useEffect(() => {
    apiClient.listHarvests(0, 100)
      .then((d) => setMaturityValues([...new Set(d.items.map((h) => h.maturity_index).filter((v): v is string => !!v))]))
      .catch(() => setMaturityValues([]))
  }, [])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((p) => ({ ...p, [key]: value }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const quantity = parseFloat(form.quantity_kg)
    if (!form.field_section.trim()) return setError(tr("Enter the field or block."))
    if (!(quantity > 0)) return setError(tr("Total harvested quantity must be greater than 0 kg."))
    const grading = previewGrading(form.quantity_kg, form.grades, [], form.rejected)
    if (grading.error) return setError(tr("Grading breakdown: {0}", grading.error))
    const quality = qualityError(form.quality, form.harvest_date)
    if (quality) return setError(quality)

    const rejected = Number(form.rejected) || 0
    setError('')
    setSubmitting(true)
    try {
      const created = await apiClient.createHarvest({
        field_name:   form.field_section.trim(),
        harvest_date: form.harvest_date,
        quantity_kg:  quantity,
        grades:       gradesPayload(form.grades, form.rejected),
        ...(rejected > 0
          ? { non_marketable_kg: rejected, non_marketable_reason: form.rejected_reason, log_rejected_as_waste: form.log_waste }
          : {}),
        ...qualityPayload(form.quality, 'create'),
        notes:        form.notes.trim() || undefined,
      })
      setSaved({ harvest: created, loggedWaste: rejected > 0 && form.log_waste, reason: form.rejected_reason })
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not save the harvest. Please try again.")))
    } finally {
      setSubmitting(false)
    }
  }

  const resetForm = () => {
    setSaved(null)
    setForm(emptyForm())
  }

  if (saved) {
    // Figures below come from the backend's calculation, not the preview
    const h = saved.harvest
    const q = h.grade_quantities
    const rejected = h.rejected_at_sorting_kg ?? 0
    const pending = h.pending_classification_kg ?? 0
    const wasteLink = `/waste-submit?batch=${h.id}&kg=${rejected}&type=${saved.reason}`
    const row = (dot: string, name: string, value: number) => (
      <div key={name} className="flex justify-between">
        <dt className="flex items-center gap-2 text-gray-600"><span className={`h-2.5 w-2.5 rounded-full ${dot}`} />{name}</dt>
        <dd className="tabular-nums text-gray-900">{fmtKg(value)}</dd>
      </div>
    )
    return (
      <WorkerLayout>
        <WorkerPage title={tr("Harvest Logged")} subtitle={tr("Batch {0} has been recorded.", h.batch_number)} narrow>
          <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-green-50 text-green-700">
                <CheckCircle2 size={22} strokeWidth={ICON_STROKE} />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900 tabular-nums">{h.batch_number}</p>
                <p className="text-xs text-gray-500 truncate">{h.field_name} · {h.harvest_date}</p>
              </div>
            </div>

            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-gray-500">{tr("Total harvested")}</dt>
                <dd className="font-semibold tabular-nums text-gray-900">{fmtKg(h.quantity_kg)}</dd>
              </div>
              {q ? (
                <>
                  {GRADES.filter((g) => q[g] != null).map((g) => row(GRADE_META[g].dot, tr("Grade {0}", g), q[g] ?? 0))}
                  {rejected > 0 && row(REJECTED_DOT, tr("Damaged / Rejected"), rejected)}
                  {pending > 0 && row(PENDING_DOT, tr("Pending classification"), pending)}
                  <div className="flex justify-between border-t border-gray-200 pt-2">
                    <dt className="font-medium text-gray-700">{tr("Marketable")}</dt>
                    <dd className="font-semibold tabular-nums text-green-800">
                      {fmtKg(h.marketable_yield_kg)} ({h.marketable_yield_percent}%)
                    </dd>
                  </div>
                </>
              ) : (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                  {tr("Not graded yet. When sorting is done, open the batch and use Quality & Grading to record the grades.")}
                </p>
              )}
            </dl>
          </section>

          {rejected > 0 && (
            <section className="flex items-start gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
              <Recycle size={18} strokeWidth={ICON_STROKE} className="mt-0.5 shrink-0 text-gray-500" />
              <div className="min-w-0 flex-1 text-sm">
                {saved.loggedWaste ? (
                  <p className="text-gray-700">{tr("The {0} of damaged / rejected fruit was recorded in Waste Management for this batch.", fmtKg(rejected))}</p>
                ) : (
                  <>
                    <p className="text-gray-700">{tr("{0} of damaged / rejected fruit is not in Waste Management yet.", fmtKg(rejected))}</p>
                    <button type="button" onClick={() => navigate(wasteLink)}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50">
                      {tr("Record in Waste Management")}
                    </button>
                  </>
                )}
              </div>
            </section>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <button onClick={resetForm} className={primaryBtn}>{tr("Log Another Harvest")}</button>
            <button onClick={() => navigate(`/harvest/${h.id}?tab=grading`)} className={secondaryBtn}>{tr("View This Batch")}</button>
          </div>
        </WorkerPage>
      </WorkerLayout>
    )
  }

  return (
    <WorkerLayout>
      <WorkerPage title={tr("New Harvest")} subtitle={tr("Record a batch and the weight of each grade")} narrow
        actions={
          <button type="button" onClick={() => navigate('/my-records')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <ClipboardList size={15} strokeWidth={ICON_STROKE} /> {tr("My Records")}
          </button>
        }>
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>

          <Section title={step('A', tr("Harvest Information"))} description={tr("The batch number is assigned automatically when you submit.")}>
            <div>
              <label htmlFor="field_section" className={labelCls}>{tr("Field / Block")} <span className="text-red-600">*</span></label>
              <input id="field_section" type="text" placeholder={tr("e.g. Block A-3, Row 12")} value={form.field_section}
                onChange={(e) => set('field_section', e.target.value)} className={inputCls} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="harvest_date" className={labelCls}>{tr("Harvest date")}</label>
                <input id="harvest_date" type="date" max={today()} value={form.harvest_date}
                  onChange={(e) => set('harvest_date', e.target.value)} className={inputCls} />
              </div>
              <div>
                <label htmlFor="quantity_kg" className={labelCls}>{tr("Total harvested quantity (kg)")} <span className="text-red-600">*</span></label>
                <input id="quantity_kg" type="number" inputMode="decimal" placeholder="0.00" min="0.01" step="0.01"
                  value={form.quantity_kg} onChange={(e) => set('quantity_kg', e.target.value)}
                  className={`${inputCls} tabular-nums`} />
              </div>
            </div>
          </Section>

          <Section title={step('B', tr("Grading Breakdown"))}
            description={tr("Weigh each grade after sorting. Leave a grade blank if there is none. Anything not sorted yet stays pending.")}>
            <GradingFields
              touch
              total={form.quantity_kg}
              values={form.grades}
              onChange={(grades) => set('grades', grades)}
              nonMarketable={form.rejected}
              onNonMarketableChange={(v) => set('rejected', v)}
              reason={form.rejected_reason}
              onReasonChange={(v) => set('rejected_reason', v)}
              logWaste={form.log_waste}
              onLogWasteChange={(v) => set('log_waste', v)}
              emptyHint={tr("No grades entered: the batch is saved as not graded, and you can add the grades later from the batch page.")}
              idPrefix="entry-grade"
            />
          </Section>

          <Section title={step('C', tr("Optional Quality Measurements"))} description={tr("Fill in only what was measured.")}>
            <QualityFields values={form.quality} onChange={(quality) => set('quality', quality)}
              harvestDate={form.harvest_date} suggestions={maturityValues} idPrefix="entry-quality"
              inputCls={inputCls} labelCls={labelCls} />
            <div>
              <label htmlFor="notes" className={labelCls}>{tr("Notes")}</label>
              <textarea id="notes" placeholder={tr("Observations, issues or remarks")} rows={2} value={form.notes}
                onChange={(e) => set('notes', e.target.value)} className={`${inputCls} resize-none`} />
            </div>
          </Section>

          {error && <ErrorNote>{error}</ErrorNote>}

          <button type="submit" disabled={submitting} className={`${primaryBtn} w-full`}>
            {submitting ? tr("Submitting…") : tr("Submit Harvest Entry")}
          </button>
        </form>
      </WorkerPage>
    </WorkerLayout>
  )
}
