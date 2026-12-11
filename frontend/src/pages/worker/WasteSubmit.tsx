import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, ChevronDown, Plus } from 'lucide-react'
import WorkerLayout from '../../components/layout/WorkerLayout'
import { ErrorNote, GreenHeader, ICON_STROKE, chipCls, inputCls, pillPrimary, pillSecondary, roundCard } from '../../components/worker/ui'
import HandlingFields from '../../components/waste/HandlingFields'
import { LOSS_CAUSES, LOSS_STAGES, causeLabel, methodLabel, stageLabel, typeLabel } from '../../components/waste/wasteMeta'
import { apiClient, apiErrorMessage } from '../../services/api'
import { Harvest, HandlingMethod, LossCause, LossStage, Waste } from '../../types'
import AppSelect from '../../components/ui/AppSelect'
import SearchableSelect from '../../components/ui/SearchableSelect'

import { tr } from '../../i18n'
type WasteType = Waste['waste_type']

interface FormState {
  waste_type: WasteType
  loss_cause: '' | LossCause
  harvest_id: string
  loss_stage: '' | LossStage
  quantity_kg: string
  handling_method: '' | HandlingMethod
  description: string
  /** For type Other: what the waste is (saved at the start of the notes) */
  other_what: string
}

const WASTE_TYPES: { value: WasteType; desc: string }[] = [
  { value: 'damaged',      desc: tr("Bruised, bitten or broken") },
  { value: 'rotten',       desc: tr("Decay or infection") },
  { value: 'overripe',     desc: tr("Too ripe for market") },
  { value: 'unused_parts', desc: tr("Crowns, peels, cores") },
  { value: 'other',        desc: tr("Anything else") },
]

const label = 'block text-sm font-semibold text-gray-900 mb-1.5'
const chip = chipCls

const EMPTY: FormState = {
  waste_type: 'damaged', loss_cause: '', harvest_id: '', loss_stage: '', quantity_kg: '', handling_method: '', description: '', other_what: '',
}

/** Fixed (untranslated) prefix, so the notes read the same whatever language the worker uses */
const OTHER_PREFIX = 'Other: '

/** Notes as saved: "Other: <what>" first for type Other, then the worker's own notes */
const notesFor = (f: FormState) => [
  f.waste_type === 'other' && f.other_what.trim() ? OTHER_PREFIX + f.other_what.trim() : '',
  f.description.trim(),
].filter(Boolean).join('\n')

/** What an Other entry was, read back from its notes */
const otherWhat = (notes?: string | null) =>
  notes?.startsWith(OTHER_PREFIX) ? notes.split('\n')[0].slice(OTHER_PREFIX.length) : ''

/** Classification follows from how the waste is handled, so farmers do not have to choose it */
const classificationFor = (m: FormState['handling_method']): Waste['classification'] =>
  m === 'safe_disposal' ? 'non-recyclable' : m === 'animal_feed' || m === 'processing' ? 'recyclable' : 'compostable'

/**
 * Opened from a harvest entry with damaged / rejected fruit:
 * ?batch=<id>&kg=<rejected kg>&type=<reason> selects the batch and fills the form.
 * That fruit was found at grading and is already counted as rejected.
 */
function prefill(params: URLSearchParams): FormState {
  const batch = params.get('batch') ?? ''
  const kg = Number(params.get('kg'))
  const type = params.get('type') as WasteType | null
  const linked = /^\d+$/.test(batch)
  return {
    ...EMPTY,
    harvest_id: linked ? batch : '',
    loss_stage: linked ? 'grading' : '',
    quantity_kg: kg > 0 ? String(kg) : '',
    waste_type: WASTE_TYPES.some((t) => t.value === type) ? (type as WasteType) : EMPTY.waste_type,
  }
}

export default function WasteSubmit() {
  const [params] = useSearchParams()
  const [form, setForm] = useState<FormState>(() => prefill(params))
  const fromHarvest = !!params.get('batch')
  // Batch, loss stage and notes are tucked away; opened when a batch came with the link
  const [more, setMore] = useState(fromHarvest)
  const [submitting, setSubmitting] = useState(false)
  const [saved, setSaved] = useState<Waste | null>(null)
  const [error, setError] = useState('')
  const [batches, setBatches] = useState<Harvest[]>([])
  const [batchesLoading, setBatchesLoading] = useState(true)
  const navigate = useNavigate()

  // A worker's own harvest batches, newest first
  useEffect(() => {
    apiClient.listHarvests(0, 100).then(d => setBatches(d.items)).catch(() => setBatches([]))
      .finally(() => setBatchesLoading(false))
  }, [])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((p) => ({ ...p, [key]: value }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.quantity_kg || !(parseFloat(form.quantity_kg) > 0)) return setError(tr("Enter the waste quantity in kg."))
    if (form.waste_type === 'other' && !form.other_what.trim()) return setError(tr("Say what the other waste is."))
    if (form.harvest_id && !form.loss_stage) { setMore(true); return setError(tr("Choose when this loss happened.")) }
    setError('')
    setSubmitting(true)
    try {
      const created = await apiClient.createWaste({
        waste_type:      form.waste_type,
        loss_cause:      form.loss_cause || null,
        harvest_id:      form.harvest_id ? parseInt(form.harvest_id) : null,
        // Without a batch it cannot be harvested fruit lost from stock
        loss_stage:      form.harvest_id ? (form.loss_stage as LossStage) : 'operational',
        quantity_kg:     parseFloat(form.quantity_kg),
        handling_method: form.handling_method || null,
        classification:  classificationFor(form.handling_method),
        notes:           notesFor(form) || undefined,
      })
      setSaved(created)
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not save the waste entry. Please try again.")))
    } finally {
      setSubmitting(false)
    }
  }

  const reset = () => {
    setSaved(null)
    setMore(false)
    setForm({ ...EMPTY })
  }

  if (saved) {
    const batch = batches.find(b => b.id === saved.harvest_id)
    return (
      <WorkerLayout>
        <GreenHeader title={tr("Waste logged")}>{tr("Saved to your records")}</GreenHeader>
        <div className="mx-auto w-full max-w-xl px-4 sm:px-6 py-5 space-y-4">
          <section className={`${roundCard} p-5 text-center`}>
            <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-green-50 text-green-700">
              <CheckCircle2 size={26} strokeWidth={ICON_STROKE} />
            </span>
            <p className="text-sm text-gray-600">{tr("The waste entry has been recorded.")}</p>
            <dl className="mt-4 space-y-2 rounded-xl bg-gray-50 p-4 text-left text-sm">
              {[
                [tr("Type"), saved.waste_type === 'other' && otherWhat(saved.notes)
                  ? `${typeLabel(saved.waste_type)} (${otherWhat(saved.notes)})` : typeLabel(saved.waste_type)],
                [tr("Cause"), causeLabel(saved.loss_cause)],
                [tr("Quantity"), tr("{0} kg", saved.quantity_kg)],
                [tr("Batch"), batch ? batch.batch_number : tr("Not linked")],
                [tr("When"), stageLabel(saved.loss_stage)],
                [tr("Handling"), methodLabel(saved.handling_method) ?? tr("Not decided yet")],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-gray-500">{k}</dt><dd className="font-medium text-gray-900 text-right">{v}</dd></div>
              ))}
            </dl>
            {saved.loss_stage === 'post_grading' && (
              <p className="mt-3 text-xs text-gray-500">{tr("Taken off the batch's available stock once. It is not deducted again.")}</p>
            )}
          </section>
          <div className="grid gap-2.5">
            <button onClick={reset} className={`${pillPrimary} w-full`}>{tr("Log another")}</button>
            <button onClick={() => navigate('/my-records')} className={`${pillSecondary} w-full`}>{tr("View My Records")}</button>
          </div>
        </div>
      </WorkerLayout>
    )
  }

  const stageChoice = LOSS_STAGES.find((s) => s.value === form.loss_stage)
  const typeChoice = WASTE_TYPES.find((t) => t.value === form.waste_type)

  return (
    <WorkerLayout>
      <GreenHeader title={tr("Log waste")}>{tr("Fruit that cannot be sold or used")}</GreenHeader>
      <form onSubmit={handleSubmit} noValidate
        className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 sm:px-6 pt-5 min-h-[calc(100dvh-13rem)] xl:min-h-0">

        {fromHarvest && (
          <p className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-xs text-gray-600">
            {tr("Filled in from the damaged / rejected fruit of your harvest batch. It classifies that rejection and is not deducted from the batch a second time.")}
          </p>
        )}

        {/* Type */}
        <div>
          <p id="waste-type-label" className={label}>{tr("What type?")}</p>
          <div role="radiogroup" aria-labelledby="waste-type-label" className="flex flex-wrap gap-2">
            {WASTE_TYPES.map(({ value }) => {
              const on = form.waste_type === value
              return (
                <button key={value} type="button" role="radio" aria-checked={on}
                  onClick={() => set('waste_type', value)} className={chip(on)}>
                  {typeLabel(value)}
                </button>
              )
            })}
          </div>
          {form.waste_type === 'other' ? (
            <div className="mt-3">
              <label htmlFor="waste_other" className={label}>{tr("What is it?")} <span className="text-red-600">*</span></label>
              <input id="waste_other" type="text" autoFocus maxLength={80} value={form.other_what}
                onChange={(e) => set('other_what', e.target.value)} placeholder={tr("e.g. leaves, sacks, packaging")}
                className={`${inputCls} rounded-xl`} />
            </div>
          ) : typeChoice && <p className="mt-1.5 text-xs text-gray-500">{typeChoice.desc}</p>}
        </div>

        {/* Quantity */}
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="waste_qty" className="text-sm font-semibold text-gray-900">{tr("How much?")}</label>
          <div className="flex items-center gap-2">
            <input id="waste_qty" type="number" inputMode="decimal" placeholder="0.0" min="0" step="0.01"
              value={form.quantity_kg} onChange={e => set('quantity_kg', e.target.value)}
              className="h-12 w-32 rounded-xl border border-gray-300 bg-white px-3 text-right text-xl tabular-nums text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-green-600" />
            <span className="text-sm font-medium text-gray-700">kg</span>
          </div>
        </div>

        {/* Cause */}
        <div>
          <label htmlFor="waste_cause" className={label}>{tr("Cause")} <span className="font-normal text-gray-500">{tr("(optional)")}</span></label>
          <AppSelect id="waste_cause" value={form.loss_cause} onChange={(v) => set('loss_cause', v as FormState['loss_cause'])}
            options={[{ value: '', label: tr("Not sure") }, ...LOSS_CAUSES.map((c) => ({ value: c.value, label: c.label }))]} />
        </div>

        {/* Handling, with the rule-based suggestion and its safety limits */}
        <HandlingFields compact wasteType={form.waste_type} lossCause={form.loss_cause} classification="compostable"
          notes={notesFor(form)} value={form.handling_method}
          onChange={(v) => set('handling_method', v as FormState['handling_method'])}
          labelCls={label} idPrefix="waste-handling" />

        {/* Batch, when it was lost, notes */}
        <div>
          <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more}
            className="inline-flex items-center gap-1.5 rounded-full py-1 text-sm font-medium text-gray-800 hover:text-green-900">
            {more ? <ChevronDown size={16} /> : <Plus size={16} />} {tr("Add batch or notes")}
          </button>
          {more && (
            <div className="mt-3 space-y-4">
              <div>
                <label htmlFor="waste_batch" className={label}>{tr("Harvest batch")} <span className="font-normal text-gray-500">{tr("(optional)")}</span></label>
                <SearchableSelect id="waste_batch" value={form.harvest_id}
                  onChange={v => setForm(p => ({ ...p, harvest_id: v, loss_stage: v ? p.loss_stage : '' }))}
                  emptyOptionLabel={tr("Not from a specific batch")} placeholder={tr("Not from a specific batch")}
                  searchPlaceholder={tr("Search batch number or field")} loading={batchesLoading}
                  noResultsText={tr("No batches match")}
                  options={batches.map(h => ({
                    value: String(h.id), label: h.batch_number, keywords: h.field_name,
                    description: tr("{0} · {1} kg · {2}", h.field_name, h.quantity_kg.toLocaleString(), h.harvest_date),
                  }))} />
              </div>

              {form.harvest_id && (
                <fieldset>
                  <legend className={label}>{tr("When was it lost?")} <span className="text-red-600">*</span></legend>
                  <div role="radiogroup" className="flex flex-wrap gap-2">
                    {LOSS_STAGES.map((st) => (
                      <button key={st.value} type="button" role="radio" aria-checked={form.loss_stage === st.value}
                        onClick={() => set('loss_stage', st.value)} className={chip(form.loss_stage === st.value)}>
                        {st.label}
                      </button>
                    ))}
                  </div>
                  {stageChoice && <p className="mt-1.5 text-xs text-gray-500">{stageChoice.hint}</p>}
                </fieldset>
              )}

              <div>
                <label htmlFor="waste_notes" className={label}>{tr("Notes")} <span className="font-normal text-gray-500">{tr("(optional)")}</span></label>
                <textarea id="waste_notes" placeholder={tr("Condition, smell, mould, where it was found")} rows={2}
                  value={form.description} onChange={e => set('description', e.target.value)}
                  className={`${inputCls} rounded-xl resize-none`} />
              </div>
            </div>
          )}
        </div>

        {/* Save: at the bottom of the screen, above the tab bar */}
        <div className="sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] xl:bottom-4 mt-auto space-y-2 bg-gray-50 pt-2 pb-1">
          {error && <ErrorNote>{error}</ErrorNote>}
          <button type="submit" disabled={submitting} className={`${pillPrimary} w-full`}>
            {submitting ? tr("Saving…") : tr("Save waste record")}
          </button>
        </div>
      </form>
    </WorkerLayout>
  )
}
