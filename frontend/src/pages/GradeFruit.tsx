import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, RotateCcw, Undo2 } from 'lucide-react'
import AdminLayout from '../components/layout/AdminLayout'
import WorkerLayout from '../components/layout/WorkerLayout'
import { GreenHeader, onGreenBtn } from '../components/worker/ui'
import { apiClient, apiErrorMessage } from '../services/api'
import { authService } from '../services/auth'
import { FinalGrade, FruitDefect, FruitFailure, FruitGradingRules, FruitGradingState, FruitSuggestion } from '../types'
import { tr } from '../i18n'

/**
 * Semi-automatic grading, one pineapple at a time. Fits one phone or tablet
 * screen: a summary line and Finish at the top, weight and three sliders, a
 * "Badly damaged" tick, and one "Save as <grade>" button kept at the bottom.
 * Green and white, no colour per grade (every grade is marketable). The backend
 * suggests the grade from the admin's rules and recalculates the batch totals
 * on every save and undo.
 */

const FINAL_GRADES: FinalGrade[] = ['AA', 'A', 'B', 'C', 'D', 'rejected']
const LOOK = [tr("Clean"), tr("Minor scratches"), tr("Surface scars")]
const SHAPE = [tr("Even"), tr("Slightly uneven"), tr("Bent or lopsided")]
const DEFECTS: { value: FruitDefect; label: string }[] = [
  { value: 'rot', label: tr("Rot") },
  { value: 'mould', label: tr("Mould") },
  { value: 'insect_bite', label: tr("Insect bite") },
  { value: 'rodent_bite', label: tr("Rodent bite") },
  { value: 'soft_bruise', label: tr("Soft bruise") },
  { value: 'cracks', label: tr("Cracks") },
]
const WEIGHT_MIN = 0.3
const WEIGHT_MAX = 4
const SUNBURN_MAX = 50

const gradeLabel = (g: FinalGrade) => (g === 'rejected' ? tr("Rejected") : g)
const defectLabel = (d: FruitDefect) => DEFECTS.find((x) => x.value === d)?.label.toLowerCase() ?? d

function failureText(f: FruitFailure): string {
  if (f.check === 'weight') return tr("under {0} kg", f.limit)
  if (f.check === 'sunburn') return tr("sunburn over {0}%", f.limit)
  if (f.check === 'look') return tr("look worse than {0}", LOOK[f.limit].toLowerCase())
  return tr("shape worse than {0}", SHAPE[f.limit].toLowerCase())
}

/** The suggestion's reason in the user's language */
function reasonText(s: FruitSuggestion): string {
  const w = s.why
  switch (w.kind) {
    case 'rules_incomplete':
      return tr("The grading rules are not complete in Settings, so no grade is suggested. Choose the grade yourself.")
    case 'no_fit':
      return tr("No grade fits these measurements under the current rules. Choose the grade yourself.")
    case 'defects':
      return tr("Rejected: {0}.", w.defects.map(defectLabel).join(', '))
    case 'sunburn':
      return tr("Rejected: sunburn over {0}%.", w.limit)
    case 'passes':
      return tr("Passes every Grade {0} check.", w.grade)
    case 'lowered':
      return tr("Not {0}: {1}.", w.grade, w.failures.map(failureText).join(', '))
  }
}
const kgText = (n: number) => `${n.toFixed(2)} kg`

interface Inputs { weight: string; sunburn: number; look: number; shape: number; defects: FruitDefect[] }
const EMPTY: Inputs = { weight: '', sunburn: 0, look: 0, shape: 0, defects: [] }

/** A batch not saved yet: it is created with its first fruit (see New Harvest) */
export interface NewFruitBatch {
  field_name: string
  /** Optional farm-map plot */
  plot_id?: number | null
  harvest_date: string
  maturity_index?: string | null
  hormone_application_date?: string | null
  brix?: number | null
  notes?: string
}

/** Screen state before the first fruit of a new batch is saved */
function draftState(d: NewFruitBatch, worker: string | null): FruitGradingState {
  return {
    batch_id: 0, batch_number: tr("New batch"), field_name: d.field_name, harvest_date: d.harvest_date,
    worker_name: worker, status: 'open', start_blocker: null, weight_from_fruit: true,
    harvested_kg: 0, graded_kg: 0, remaining_kg: 0, next_fruit_no: 1,
    totals: FINAL_GRADES.map((grade) => ({ grade, count: 0, kg: 0 })), fruit: [], finished_at: null,
  }
}

const slider = 'w-full h-7 cursor-pointer accent-green-700 disabled:cursor-not-allowed'

/** One compact slider row: label and current level on one line, the slider under it */
function SliderRow({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-gray-900">{label}</p>
        <p className="text-sm text-gray-700 tabular-nums">{value}</p>
      </div>
      {children}
    </div>
  )
}

export default function GradeFruit() {
  const param = useParams().batchId
  const batchId = Number(param ?? 0)
  const isNew = !param // /grade-fruit/new: the batch is created with its first fruit
  const draft = useLocation().state as NewFruitBatch | null
  const navigate = useNavigate()
  const isAdmin = authService.isAdmin()
  const entryPage = isAdmin ? '/harvest' : '/harvest-entry'
  const Layout = isAdmin ? AdminLayout : WorkerLayout

  const [state, setState] = useState<FruitGradingState | null>(null)
  const [rules, setRules] = useState<FruitGradingRules | null>(null)
  const [loadError, setLoadError] = useState('')
  const [inputs, setInputs] = useState<Inputs>(EMPTY)
  const [suggestion, setSuggestion] = useState<FruitSuggestion | null>(null)
  const [finalGrade, setFinalGrade] = useState<FinalGrade | null>(null)
  const [touched, setTouched] = useState(false) // the worker chose a grade themselves
  const [showGrades, setShowGrades] = useState(false) // "Change grade" opened
  const [damaged, setDamaged] = useState(false) // "Badly damaged" ticked
  const [showSummary, setShowSummary] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const weightRef = useRef<HTMLInputElement>(null)
  const request = useRef(0)

  useEffect(() => {
    if (isNew) {
      if (!draft) return
      const user = authService.getUser()
      setState(draftState(draft, user ? (user.full_name || user.username) : null))
      apiClient.getFruitGradingRules().then(setRules)
        .catch((err) => setLoadError(apiErrorMessage(err, tr("Could not load the grading rules."))))
      return
    }
    Promise.all([apiClient.getFruitGrading(batchId), apiClient.getFruitGradingRules()])
      .then(([s, r]) => { setState(s); setRules(r) })
      .catch((err) => setLoadError(apiErrorMessage(err, tr("Could not load this batch."))))
  }, [batchId, isNew, draft])

  const weight = parseFloat(inputs.weight)
  const weightOk = Number.isFinite(weight) && weight > 0

  // Ask the backend for the suggestion whenever a measurement changes (one source of the rules)
  useEffect(() => {
    if (!weightOk) { setSuggestion(null); return }
    const id = ++request.current
    const t = setTimeout(() => {
      apiClient.suggestFruitGrade({
        weight_kg: weight, sunburn_percent: inputs.sunburn, look_level: inputs.look,
        shape_level: inputs.shape, defects: inputs.defects,
      })
        .then((s) => { if (id === request.current) setSuggestion(s) })
        .catch(() => { if (id === request.current) setSuggestion(null) })
    }, 150)
    return () => clearTimeout(t)
  }, [weight, weightOk, inputs.sunburn, inputs.look, inputs.shape, inputs.defects])

  // The final grade follows the suggestion until the worker taps a grade
  useEffect(() => {
    if (!touched) setFinalGrade(suggestion?.grade ?? null)
  }, [suggestion, touched])

  const set = <K extends keyof Inputs>(key: K, value: Inputs[K]) => setInputs((p) => ({ ...p, [key]: value }))
  const toggleDefect = (d: FruitDefect) =>
    set('defects', inputs.defects.includes(d) ? inputs.defects.filter((x) => x !== d) : [...inputs.defects, d])

  const resetForNext = useCallback(() => {
    setInputs(EMPTY)
    setSuggestion(null)
    setFinalGrade(null)
    setTouched(false)
    setShowGrades(false)
    setDamaged(false)
    request.current++
    setTimeout(() => weightRef.current?.focus(), 0)
  }, [])

  const run = async (action: () => Promise<FruitGradingState | { status: 'deleted' }>, done?: string) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await action()
      if (next.status === 'deleted') {
        // Undoing the only fruit of a new batch removes the batch
        navigate(entryPage, { replace: true })
        return true
      }
      setState(next)
      if (done) setNotice(done)
      return true
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not save. Please try again.")))
      return false
    } finally {
      setBusy(false)
    }
  }

  const saveAndNext = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!weightOk) return setError(tr("Enter the fruit's weight."))
    if (damaged && inputs.defects.length === 0) return setError(tr("Tick the type of damage, or untick Badly damaged."))
    if (!finalGrade) return setError(tr("Choose the final grade."))
    if (state && !state.weight_from_fruit && weight > state.remaining_kg + 1e-9) {
      return setError(tr(
        "This fruit ({0}) is more than the {1} left to grade in this batch. Check the weight. If the batch's harvested weight was recorded wrongly, correct it first.",
        kgText(weight), kgText(state.remaining_kg),
      ))
    }
    const fruit = {
      weight_kg: weight, sunburn_percent: inputs.sunburn, look_level: inputs.look,
      shape_level: inputs.shape, defects: inputs.defects, final_grade: finalGrade,
    }
    if (isNew && draft) {
      // First fruit: the batch is created now; carry on grading it at its own address
      setBusy(true)
      setError('')
      try {
        const created = await apiClient.createFruitBatch({ ...draft, first_fruit: fruit })
        navigate(`/harvest/${created.batch_id}/grade-fruit`, { replace: true })
      } catch (err) {
        setError(apiErrorMessage(err, tr("Could not save. Please try again.")))
      } finally {
        setBusy(false)
      }
      return
    }
    const ok = await run(() => apiClient.addFruit(batchId, fruit))
    if (ok) resetForNext()
  }

  const undo = (fruitId: number, no: number) =>
    run(() => apiClient.undoFruit(batchId, fruitId), tr("Fruit no. {0} undone.", no))
  const finish = () => {
    if (window.confirm(tr("Finish grading this batch? Rejected fruit will be recorded in Waste Management."))) {
      run(() => apiClient.finishFruitGrading(batchId))
    }
  }
  const reopen = () => {
    if (window.confirm(tr("Reopen grading? The waste records created when grading was finished will be removed and recreated when it is finished again."))) {
      run(() => apiClient.reopenFruitGrading(batchId))
    }
  }

  const backLink = (onGreen: boolean) => (
    <Link to={isNew ? entryPage : `/harvest/${batchId}`}
      className={`inline-flex items-center gap-1.5 text-sm ${onGreen ? 'text-green-100 hover:text-white' : 'text-gray-600 hover:text-gray-900'}`}>
      <ArrowLeft size={15} /> {isNew ? tr("Back") : tr("Back to batch")}
    </Link>
  )
  const back = backLink(false)

  if (isNew && !draft) return <Navigate to={entryPage} replace />

  if (loadError || !state || !rules) {
    return (
      <Layout>
        <div className="p-4 sm:p-6 space-y-4">
          {back}
          {loadError
            ? <p className="flex gap-2 text-sm text-red-700"><AlertTriangle size={16} className="shrink-0" />{loadError}</p>
            : <p className="text-sm text-gray-500">{tr("Loading…")}</p>}
        </div>
      </Layout>
    )
  }

  const finished = state.status === 'finished'
  const blocked = !!state.start_blocker
  const locked = finished || blocked || busy
  const latest = state.fruit[0]
  const noSuggestion = weightOk && suggestion !== null && !suggestion.grade
  const gradesOpen = showGrades || noSuggestion
  const needDamageType = damaged && inputs.defects.length === 0
  const canSave = !locked && weightOk && !!finalGrade && !needDamageType
  const saveLabel = busy ? tr("Saving…")
    : !weightOk ? tr("Enter the weight")
    : needDamageType ? tr("Tick the type of damage")
    : finalGrade ? tr("Save as {0}", gradeLabel(finalGrade))
    : tr("Choose a grade")

  const setDamagedTick = (on: boolean) => {
    setDamaged(on)
    if (!on) set('defects', [])
  }

  const batchLine = `${state.batch_number} · ${state.field_name}${state.worker_name ? ` · ${tr("Worker: {0}", state.worker_name)}` : ''}`
  const finishBtn = (onGreen: boolean) => !finished && !blocked && (
    <button type="button" onClick={finish} disabled={busy || isNew || state.fruit.length === 0}
      className={onGreen ? onGreenBtn
        : 'shrink-0 inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold disabled:opacity-40 rounded-lg border border-green-700 bg-white text-green-800 hover:bg-green-50'}>
      <CheckCircle2 size={16} /> {tr("Finish")}
    </button>
  )

  return (
    <Layout>
      {/* Workers: the title sits in the green band, as on the other worker pages */}
      {!isAdmin && (
        <GreenHeader title={tr("Grade pineapples")} above={backLink(true)} actions={finishBtn(true)}>
          <span className="block truncate">{batchLine}</span>
        </GreenHeader>
      )}
      <form onSubmit={saveAndNext}
        className={`mx-auto flex w-full max-w-xl flex-col px-3 sm:px-4 pt-3 ${isAdmin ? 'min-h-[calc(100vh-4rem)]' : 'min-h-[calc(100dvh-15rem)] xl:min-h-0'}`}>
        {/* Top: batch, Finish, one-line summary */}
        <header className="space-y-2">
          {isAdmin && (
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">{back}</div>
                <h1 className="text-lg font-bold text-gray-900 leading-tight">{tr("Grade pineapples")}</h1>
                <p className="text-xs text-gray-600 truncate">{batchLine}</p>
              </div>
              {finishBtn(false)}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
            <button type="button" onClick={() => setShowSummary((v) => !v)} aria-expanded={showSummary}
              className="flex min-w-0 items-center gap-1.5 text-sm text-gray-800">
              <span className="tabular-nums truncate">
                {tr("{0} fruit", state.fruit.length)} · {kgText(state.graded_kg)}
                {!state.weight_from_fruit && <span className="text-gray-500"> · {tr("{0} left", kgText(state.remaining_kg))}</span>}
              </span>
              <ChevronDown size={15} className={`shrink-0 text-gray-500 transition-transform ${showSummary ? 'rotate-180' : ''}`} />
            </button>
            {!finished && (
              <button type="button" disabled={!latest || locked} onClick={() => latest && undo(latest.id, latest.fruit_no)}
                className="shrink-0 inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm text-gray-800 hover:bg-gray-100 disabled:opacity-40">
                <Undo2 size={15} /> {tr("Undo")}
              </button>
            )}
          </div>

          {showSummary && (
            <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm">
              <table className="w-full">
                <tbody>
                  {state.totals.map((t) => (
                    <tr key={t.grade}>
                      <td className="py-0.5 text-gray-800">{gradeLabel(t.grade)}</td>
                      <td className="py-0.5 text-center tabular-nums text-gray-600">{tr("{0} fruit", t.count)}</td>
                      <td className="py-0.5 text-right tabular-nums text-gray-900">{kgText(t.kg)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {state.fruit.length > 0 && (
                <ul className="mt-2 max-h-48 overflow-y-auto divide-y divide-gray-100 border-t border-gray-100">
                  {state.fruit.map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="tabular-nums text-gray-800">
                        {tr("Fruit no. {0}", f.fruit_no)} · {kgText(f.weight_kg)} · <span className="font-semibold">{gradeLabel(f.final_grade)}</span>
                        {f.changed && f.suggested_grade && (
                          <span className="text-gray-500"> ({tr("suggested {0}", gradeLabel(f.suggested_grade))})</span>
                        )}
                      </span>
                      {!finished && (
                        <button type="button" onClick={() => undo(f.id, f.fruit_no)} disabled={busy}
                          className="shrink-0 rounded-md px-2 py-1 text-gray-700 hover:bg-gray-100">{tr("Undo")}</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </header>

        {blocked && (
          <p className="mt-3 flex gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-800">
            <AlertTriangle size={16} className="shrink-0 mt-0.5 text-gray-500" />{state.start_blocker}
          </p>
        )}
        {finished && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-green-700 bg-green-50 px-3 py-2.5">
            <p className="flex items-center gap-2 text-sm text-green-900">
              <CheckCircle2 size={16} />{tr("Grading finished. Rejected fruit has been recorded in Waste Management.")}
            </p>
            <div className="flex gap-2">
              {isAdmin && (
                <button type="button" onClick={reopen} disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-green-700 bg-white px-3 py-2 text-sm font-medium text-green-800 hover:bg-green-50">
                  <RotateCcw size={15} /> {tr("Reopen grading")}
                </button>
              )}
              <Link to={isAdmin ? '/harvest' : '/my-records'}
                className="inline-flex items-center rounded-lg bg-green-700 px-3 py-2 text-sm font-medium text-white hover:bg-green-800">
                {isAdmin ? tr("Harvest Management") : tr("My Records")}
              </Link>
            </div>
          </div>
        )}

        {/* Measurements */}
        <fieldset disabled={locked} className="mt-3 space-y-3 rounded-xl border border-gray-200 bg-white p-4 min-w-0">
          <div>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="fruit-weight" className="text-sm font-semibold text-gray-900">
                {tr("Weight")} <span className="font-normal text-gray-500">· {tr("Fruit no. {0}", state.next_fruit_no)}</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="fruit-weight" ref={weightRef} autoFocus type="number" inputMode="decimal" step="0.01" min="0.01" max="20"
                  value={inputs.weight} onChange={(e) => set('weight', e.target.value)}
                  className="h-11 w-24 rounded-lg border border-gray-300 px-3 text-right text-lg tabular-nums text-gray-900 focus:outline-none focus:ring-2 focus:ring-green-600"
                />
                <span className="text-sm text-gray-700">kg</span>
              </div>
            </div>
            <input type="range" aria-label={tr("Weight")} min={WEIGHT_MIN} max={WEIGHT_MAX} step={0.05}
              value={weightOk ? Math.min(Math.max(weight, WEIGHT_MIN), WEIGHT_MAX) : WEIGHT_MIN}
              onChange={(e) => set('weight', e.target.value)} className={`${slider} mt-1`} />
          </div>

          <SliderRow label={tr("Sunburn")} value={tr("{0}% of skin", inputs.sunburn)}>
            <input type="range" aria-label={tr("Sunburn")} min={0} max={SUNBURN_MAX} step={1} value={inputs.sunburn}
              onChange={(e) => set('sunburn', Number(e.target.value))} className={slider} />
          </SliderRow>
          <SliderRow label={tr("Look")} value={LOOK[inputs.look]}>
            <input type="range" aria-label={tr("Look")} aria-valuetext={LOOK[inputs.look]} min={0} max={2} step={1}
              value={inputs.look} onChange={(e) => set('look', Number(e.target.value))} className={slider} />
          </SliderRow>
          <SliderRow label={tr("Shape")} value={SHAPE[inputs.shape]}>
            <input type="range" aria-label={tr("Shape")} aria-valuetext={SHAPE[inputs.shape]} min={0} max={2} step={1}
              value={inputs.shape} onChange={(e) => set('shape', Number(e.target.value))} className={slider} />
          </SliderRow>

          <div className="border-t border-gray-100 pt-3">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm font-semibold text-gray-900">
              <input type="checkbox" checked={damaged} onChange={(e) => setDamagedTick(e.target.checked)}
                className="h-5 w-5 accent-green-700" />
              {tr("Badly damaged")}
            </label>
            {damaged && (
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2">
                {DEFECTS.map((d) => {
                  const on = inputs.defects.includes(d.value)
                  return (
                    <button key={d.value} type="button" onClick={() => toggleDefect(d.value)} aria-pressed={on}
                      className={`min-h-[44px] rounded-lg border px-3 text-sm font-medium transition-colors ${
                        on ? 'border-green-800 bg-green-800 text-white' : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50'
                      }`}>
                      {d.label}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </fieldset>

        {rules.note && <p className="mt-2 text-xs text-gray-500">{tr(rules.note)}.</p>}

        {/* Bottom bar: always visible */}
        <div className={`sticky ${isAdmin ? 'bottom-0' : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] xl:bottom-0 rounded-xl border'} z-10 -mx-3 sm:-mx-4 mt-auto border-t border-gray-200 bg-white px-3 sm:px-4 pt-2 pb-3 space-y-2`}>
          <p className="text-xs text-gray-700 min-h-[1rem]" aria-live="polite">
            {!rules.complete
              ? tr("The grading rules are not complete in Settings, so no grade is suggested. Choose the grade yourself.")
              : suggestion
              ? <><span className="font-semibold">{tr("Suggested {0}", suggestion.grade ? gradeLabel(suggestion.grade) : '—')}</span> · {reasonText(suggestion)}</>
              : tr("Enter the weight to see a suggestion.")}
          </p>

          {gradesOpen && (
            <fieldset disabled={locked} className="grid grid-cols-6 gap-1.5">
              <legend className="sr-only">{tr("Final grade")}</legend>
              {FINAL_GRADES.map((g) => {
                const on = finalGrade === g
                return (
                  <button key={g} type="button" aria-pressed={on} onClick={() => { setFinalGrade(g); setTouched(true) }}
                    className={`h-11 rounded-lg border text-sm font-semibold transition-colors ${
                      on ? 'border-green-800 bg-green-800 text-white' : 'border-green-700 bg-white text-green-900 hover:bg-green-50'
                    }`}>
                    {g === 'rejected' ? tr("Reject") : g}
                  </button>
                )
              })}
            </fieldset>
          )}

          {error && <p role="alert" className="flex gap-2 text-sm text-red-700"><AlertTriangle size={16} className="shrink-0 mt-0.5" />{error}</p>}
          {notice && <p className="text-sm text-green-800">{notice}</p>}

          <div className="flex items-center gap-3">
            <button type="submit" disabled={!canSave}
              className="h-14 flex-1 rounded-xl bg-green-800 text-base font-bold text-white hover:bg-green-900 disabled:opacity-50">
              {saveLabel}
            </button>
            {!gradesOpen && (
              <button type="button" onClick={() => setShowGrades(true)} disabled={locked}
                className="shrink-0 text-sm font-medium text-green-800 underline underline-offset-2 disabled:opacity-40">
                {tr("Change grade")}
              </button>
            )}
          </div>
        </div>
      </form>
    </Layout>
  )
}
