import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Ban, Bug, Check, CheckCircle2, Clock, Hammer, Scissors } from 'lucide-react'
import WorkerLayout from '../../components/layout/WorkerLayout'
import {
  ErrorNote, ICON_STROKE, Section, WorkerPage, inputCls, labelCls, primaryBtn, secondaryBtn,
} from '../../components/worker/ui'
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
}

const WASTE_TYPES: { value: WasteType; desc: string; icon: React.ElementType }[] = [
  { value: 'damaged',      desc: tr("Bruised, bitten or broken"), icon: Hammer },
  { value: 'rotten',       desc: tr("Decay or infection"),        icon: Bug },
  { value: 'overripe',     desc: tr("Too ripe for market"),       icon: Clock },
  { value: 'unused_parts', desc: tr("Crowns, peels, cores"),      icon: Scissors },
  { value: 'other',        desc: tr("Anything else"),             icon: Ban },
]

const EMPTY: FormState = {
  waste_type: 'damaged', loss_cause: '', harvest_id: '', loss_stage: '', quantity_kg: '', handling_method: '', description: '',
}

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
    if (form.harvest_id && !form.loss_stage) return setError(tr("Choose when this loss happened."))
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
        notes:           form.description.trim() || undefined,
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
    setForm({ ...EMPTY })
  }

  if (saved) {
    const batch = batches.find(b => b.id === saved.harvest_id)
    return (
      <WorkerLayout>
        <WorkerPage title={tr("Waste Logged")} narrow>
          <section className="rounded-xl border border-gray-200 bg-white p-5 text-center shadow-sm">
            <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-green-50 text-green-700">
              <CheckCircle2 size={26} strokeWidth={ICON_STROKE} />
            </span>
            <p className="text-sm text-gray-600">{tr("The waste entry has been recorded.")}</p>
            <dl className="mt-4 space-y-2 rounded-lg bg-gray-50 p-4 text-left text-sm">
              {[
                [tr("Type"), typeLabel(saved.waste_type)],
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
          <div className="grid gap-2 sm:grid-cols-2">
            <button onClick={reset} className={primaryBtn}>{tr("Log Another")}</button>
            <button onClick={() => navigate('/my-records')} className={secondaryBtn}>{tr("View My Records")}</button>
          </div>
        </WorkerPage>
      </WorkerLayout>
    )
  }

  const stageChoice = LOSS_STAGES.find((s) => s.value === form.loss_stage)

  return (
    <WorkerLayout>
      <WorkerPage title={tr("Log Waste")} subtitle={tr("Record produce that cannot be sold or used")} narrow>
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>

          {fromHarvest && (
            <p className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-xs text-gray-600">
              {tr("Filled in from the damaged / rejected fruit of your harvest batch. It classifies that rejection and is not deducted from the batch a second time.")}
            </p>
          )}

          <Section title={tr("A. Waste Identification")}>
            <div role="radiogroup" aria-label={tr("Waste type")} className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {WASTE_TYPES.map(({ value, desc, icon: Icon }) => {
                const active = form.waste_type === value
                return (
                  <button key={value} type="button" role="radio" aria-checked={active}
                    onClick={() => set('waste_type', value)}
                    className={`relative flex min-h-[64px] items-start gap-2.5 rounded-lg border p-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600 ${
                      active ? 'border-green-700 bg-green-50 ring-1 ring-green-700' : 'border-gray-200 bg-white hover:border-gray-300'
                    }`}>
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${active ? 'bg-white text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                      <Icon size={17} strokeWidth={ICON_STROKE} />
                    </span>
                    <span className="min-w-0">
                      <span className={`block text-sm font-semibold ${active ? 'text-green-900' : 'text-gray-900'}`}>{typeLabel(value)}</span>
                      <span className="block text-xs text-gray-500 leading-snug">{desc}</span>
                    </span>
                    {active && <Check size={15} strokeWidth={2.5} className="absolute right-2.5 top-2.5 text-green-700" aria-hidden />}
                  </button>
                )
              })}
            </div>

            <div>
              <label htmlFor="waste_cause" className={labelCls}>{tr("Cause of loss")} <span className="font-normal text-gray-500">{tr("(optional)")}</span></label>
              <AppSelect id="waste_cause" value={form.loss_cause} onChange={(v) => set('loss_cause', v as FormState['loss_cause'])}
                options={[{ value: '', label: tr("Not sure / not recorded") }, ...LOSS_CAUSES.map((c) => ({ value: c.value, label: c.label }))]} />
            </div>

            <div>
              <label htmlFor="waste_batch" className={labelCls}>{tr("Harvest batch")} <span className="font-normal text-gray-500">{tr("(optional)")}</span></label>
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
                <legend className={labelCls}>{tr("When was it lost?")} <span className="text-red-600">*</span></legend>
                <div role="radiogroup" className="grid gap-2 sm:grid-cols-3">
                  {LOSS_STAGES.map((s) => {
                    const active = form.loss_stage === s.value
                    return (
                      <button key={s.value} type="button" role="radio" aria-checked={active} onClick={() => set('loss_stage', s.value)}
                        className={`min-h-[44px] rounded-lg border px-3 py-2 text-left text-sm font-medium transition-colors ${
                          active ? 'border-green-700 bg-green-50 text-green-900 ring-1 ring-green-700' : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                        }`}>
                        {s.label}
                      </button>
                    )
                  })}
                </div>
                {stageChoice && <p className="mt-1.5 text-xs text-gray-500">{stageChoice.hint}</p>}
              </fieldset>
            )}
          </Section>

          <Section title={tr("B. Quantity")}>
            <div>
              <label htmlFor="waste_qty" className={labelCls}>{tr("Waste quantity (kg)")} <span className="text-red-600">*</span></label>
              <input id="waste_qty" type="number" inputMode="decimal" placeholder="0.00" min="0" step="0.01"
                value={form.quantity_kg} onChange={e => set('quantity_kg', e.target.value)}
                className={`${inputCls} tabular-nums`} />
            </div>
          </Section>

          <Section title={tr("C. Handling")}>
            <HandlingFields wasteType={form.waste_type} lossCause={form.loss_cause} classification="compostable"
              notes={form.description} value={form.handling_method}
              onChange={(v) => set('handling_method', v as FormState['handling_method'])}
              labelCls={labelCls} idPrefix="waste-handling" />
            <div>
              <label htmlFor="waste_notes" className={labelCls}>{tr("Notes")} <span className="font-normal text-gray-500">{tr("(optional)")}</span></label>
              <textarea id="waste_notes" placeholder={tr("Condition, smell, mould, where it was found")} rows={2}
                value={form.description} onChange={e => set('description', e.target.value)}
                className={`${inputCls} resize-none`} />
            </div>
          </Section>

          {error && <ErrorNote>{error}</ErrorNote>}

          <button type="submit" disabled={submitting} className={`${primaryBtn} w-full`}>
            {submitting ? tr("Submitting…") : tr("Submit Waste Entry")}
          </button>
        </form>
      </WorkerPage>
    </WorkerLayout>
  )
}
