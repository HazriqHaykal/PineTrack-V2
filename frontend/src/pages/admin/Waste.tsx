import React, { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, CheckCircle2, ChevronDown, Clock, Eye, Lightbulb, Pencil, Plus, RefreshCw, Recycle, Search, SlidersHorizontal, Trash2, X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import * as Popover from '@radix-ui/react-popover'
import AdminLayout from '../../components/layout/AdminLayout'
import { useCreateFromQuery } from '../../hooks/useCreateFromQuery'
import IconButton from '../../components/ui/IconButton'
import { ConfirmDialog, Dialog, btnPrimary, btnSecondary } from '../../components/ui/Dialog'
import { RecommendationDetails, SafetyNotice, ValuationBreakdown } from '../../components/waste/RecommendationCard'
import HandlingFields from '../../components/waste/HandlingFields'
import {
  CLASSIFICATIONS, HANDLING_METHODS, LOSS_CAUSES, LOSS_STAGES, causeLabel, classLabel, handlingLabel,
  methodLabel, stageLabel, typeLabel, valuationFor, WASTE_TYPES,
} from '../../components/waste/wasteMeta'
import { apiClient, apiErrorMessage } from '../../services/api'
import {
  HandlingMethod, Harvest, LossCause, LossStage, RecoveryRate, Waste, WasteAnalysis, WasteStats,
} from '../../types'
import AppSelect from '../../components/ui/AppSelect'
import SearchableSelect from '../../components/ui/SearchableSelect'

import { tr, locale } from '../../i18n'
const BATCH_SIZE = 25 // backend limit per analysis request

const kgFmt = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })} kg`
const dateFmt = (iso?: string) => {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/** Older free-text disposal methods that name a standard method (same mapping as the backend) */
const LEGACY: Record<string, HandlingMethod> = {
  composting: 'composting', compost: 'composting', 'animal feed': 'animal_feed', feed: 'animal_feed',
  landfill: 'safe_disposal', 'safe disposal': 'safe_disposal', disposal: 'safe_disposal', processing: 'processing',
}
const methodOf = (w: Waste): HandlingMethod | null =>
  w.handling_method ?? LEGACY[(w.disposal_method ?? '').trim().toLowerCase()] ?? null

// ── Form ─────────────────────────────────────────────────────────────────────

const EMPTY_FORM = {
  harvest_id: '', waste_type: 'damaged', loss_cause: '', loss_stage: '', quantity_kg: '',
  classification: 'compostable', handling_method: '', notes: '',
}
type FormState = typeof EMPTY_FORM
type FormErrors = Partial<Record<keyof FormState, string>>

function validate(f: FormState): FormErrors {
  const e: FormErrors = {}
  const q = Number(f.quantity_kg)
  if (!f.quantity_kg.trim()) e.quantity_kg = tr("Enter the weight of the waste.")
  else if (!Number.isFinite(q) || q <= 0) e.quantity_kg = tr("Quantity must be a number greater than 0.")
  if (f.harvest_id && !f.loss_stage) e.loss_stage = tr("Choose when this loss happened.")
  return e
}

const inputCls = (err?: string) =>
  `w-full px-3 py-2 border rounded-lg text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 ${
    err ? 'border-red-300 focus:ring-red-500' : 'border-gray-200 focus:ring-green-600'
  }`
const labelCls = 'block text-sm font-medium text-gray-800 mb-1'

function Field({ id, label, required, hint, error, className, children }: {
  id: string; label: string; required?: boolean; hint?: React.ReactNode; error?: string; className?: string; children: React.ReactNode
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className={labelCls}>
        {label}{required && <span className="text-red-600 ml-0.5" aria-hidden>*</span>}
      </label>
      {children}
      {error ? <p className="mt-1 text-xs text-red-700">{error}</p> : hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  )
}

function FormSection({ step, title, children }: { step: string; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 p-4">
      <h4 className="flex items-center gap-2.5 text-sm font-semibold text-gray-900 mb-4">
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-green-50 text-xs font-semibold text-green-800 ring-1 ring-inset ring-green-200">{step}</span>
        {title}
      </h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{children}</div>
    </section>
  )
}

function Toast({ msg, type }: { msg: string; type: 'success' | 'error' }) {
  return (
    <div role="status" className={`fixed bottom-6 right-6 z-[60] px-4 py-3 rounded-xl shadow-lg text-sm font-medium ${
      type === 'success' ? 'bg-green-700 text-white' : 'bg-red-600 text-white'
    }`}>{msg}</div>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

const PEST: LossCause[] = ['rodent_attack', 'other_pest']

export default function WastePage() {
  const [params] = useSearchParams()
  const [records, setRecords]   = useState<Waste[]>([])
  const [total, setTotal]       = useState(0)
  const [loading, setLoading]   = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [harvests, setHarvests] = useState<Harvest[]>([])
  const [stats, setStats]       = useState<WasteStats | null>(null)

  const [analyses, setAnalyses] = useState<Record<number, WasteAnalysis>>({})
  const [rates, setRates]       = useState<RecoveryRate[]>([])
  const [, setAgentAvailable] = useState<boolean | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [analysing, setAnalysing] = useState<Set<number>>(new Set())
  const [bulk, setBulk]         = useState<{ done: number; total: number } | null>(null)

  // Dashboard alerts link here with ?cause=pest or ?handling=not_recorded
  const [search, setSearch]     = useState('')
  const [typeF, setTypeF]       = useState('all')
  const [causeF, setCauseF]     = useState(() => params.get('cause') ?? 'all')
  const [handlingF, setHandlingF] = useState(() => params.get('handling') ?? 'all')
  const [fromF, setFromF]       = useState('')
  const [toF, setToF]           = useState('')

  const [viewing, setViewing]   = useState<Waste | null>(null)
  const [modalOpen, setModal]   = useState(false)
  const [editing, setEditing]   = useState<Waste | null>(null)
  const [form, setForm]         = useState<FormState>({ ...EMPTY_FORM })
  const [showErrors, setShowErrors] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [deleting, setDeleting] = useState<Waste | null>(null)
  const [busy, setBusy]         = useState(false)
  const [toast, setToast]       = useState<{ msg: string; type: 'success' | 'error' } | null>(null)

  const showToast = (msg: string, type: 'success' | 'error') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 3500)
  }

  const loadAnalyses = useCallback(async () => {
    try {
      const res = await apiClient.getWasteAnalyses()
      setAnalyses(Object.fromEntries(res.items.map((a) => [a.waste_id, a])))
      setRates(res.rates)
      setAgentAvailable(res.agent_available)
      setAnalysisError(null)
    } catch (err) {
      setAnalysisError(apiErrorMessage(err, tr("Could not load PineTrack Agent analyses")))
    }
  }, [])

  const load = useCallback(async () => {
    try {
      const d = await apiClient.listWaste(0, 1000)
      setRecords(d.items || [])
      setTotal(d.total ?? d.items.length)
      setLoadError(null)
      apiClient.getWasteStats().then(setStats).catch(() => setStats(null))
      await loadAnalyses()
    } catch (err) {
      setLoadError(apiErrorMessage(err, tr("Failed to load waste records")))
    } finally {
      setLoading(false)
    }
  }, [loadAnalyses])

  useEffect(() => {
    load()
    apiClient.listHarvests(0, 500).then((d) => setHarvests(d.items)).catch(() => setHarvests([]))
  }, [load])

  /** Ask the agent about these records, BATCH_SIZE per request, merging results as they arrive */
  const analyse = async (ids: number[], quiet = false) => {
    if (!ids.length) return
    setAnalysing((s) => new Set([...s, ...ids]))
    if (ids.length > 1) setBulk({ done: 0, total: ids.length })
    let failed = 0
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const chunk = ids.slice(i, i + BATCH_SIZE)
      try {
        const items = await apiClient.analyseWaste(chunk)
        setAnalyses((prev) => ({ ...prev, ...Object.fromEntries(items.map((a) => [a.waste_id, a])) }))
      } catch (err) {
        failed += chunk.length
        if (!quiet) showToast(apiErrorMessage(err, tr("PineTrack Agent could not analyse the records")), 'error')
      }
      setAnalysing((s) => { const n = new Set(s); chunk.forEach((id) => n.delete(id)); return n })
      if (ids.length > 1) setBulk({ done: Math.min(i + BATCH_SIZE, ids.length), total: ids.length })
    }
    setBulk(null)
    if (!quiet && !failed && ids.length > 1) showToast(tr("{0} records analysed", ids.length), 'success')
  }

  // ── Derived ──

  const current = (w: Waste) => { const a = analyses[w.id]; return a && !a.stale ? a : undefined }
  const pending = records.filter((w) => !current(w)) // never analysed, or outdated

  const q = search.trim().toLowerCase()
  const filtered = records.filter((w) => {
    const date = (w.waste_date || w.created_at).slice(0, 10)
    const method = methodOf(w)
    return (!q || [typeLabel(w.waste_type), w.batch_number, handlingLabel(w), causeLabel(w.loss_cause), w.notes, current(w)?.action]
      .some((v) => (v ?? '').toLowerCase().includes(q)))
      && (typeF === 'all' || w.waste_type === typeF)
      && (causeF === 'all' || (causeF === 'pest' ? PEST.includes(w.loss_cause as LossCause)
        : causeF === 'not_recorded' ? !w.loss_cause : w.loss_cause === causeF))
      && (handlingF === 'all' || (handlingF === 'not_recorded' ? !method && !w.disposal_method
        : handlingF === 'legacy_text' ? !method && !!w.disposal_method : method === handlingF))
      && (!fromF || date >= fromF) && (!toF || date <= toF)
  })
  const causeName = (c: string) => c === 'pest' ? tr("Pests or rodents") : c === 'not_recorded' ? tr("Not recorded") : causeLabel(c)
  const handlingName = (h: string) =>
    h === 'not_recorded' ? tr("Not recorded") : h === 'legacy_text' ? tr("Other (older free-text note)") : methodLabel(h) ?? h
  /** Advanced filters: counted on the Filters button and shown as removable chips */
  const activeChips = [
    typeF !== 'all' && { key: 'type', label: tr("Type"), value: typeLabel(typeF), clear: () => setTypeF('all') },
    causeF !== 'all' && { key: 'cause', label: tr("Cause"), value: causeName(causeF), clear: () => setCauseF('all') },
    handlingF !== 'all' && { key: 'handling', label: tr("Handling"), value: handlingName(handlingF), clear: () => setHandlingF('all') },
    (fromF || toF) && { key: 'date', label: tr("Date"), value: `${fromF ? dateFmt(fromF) : '…'} – ${toF ? dateFmt(toF) : '…'}`, clear: () => { setFromF(''); setToF('') } },
  ].filter((c): c is { key: string; label: string; value: string; clear: () => void } => !!c)
  const filtersActive = !!q || activeChips.length > 0
  const clearAdvanced = () => { setTypeF('all'); setCauseF('all'); setHandlingF('all'); setFromF(''); setToF('') }
  const clearFilters = () => { setSearch(''); clearAdvanced() }

  // ── Form ──

  const openCreate = () => { setEditing(null); setForm({ ...EMPTY_FORM }); setShowErrors(false); setSubmitError(null); setModal(true) }
  useCreateFromQuery(openCreate)

  const openEdit = (w: Waste) => {
    setViewing(null)
    setEditing(w)
    setForm({
      harvest_id: w.harvest_id ? String(w.harvest_id) : '', waste_type: w.waste_type, loss_cause: w.loss_cause ?? '',
      loss_stage: w.loss_stage ?? '', quantity_kg: String(w.quantity_kg), classification: w.classification,
      handling_method: w.handling_method ?? '', notes: w.notes || '',
    })
    setShowErrors(false); setSubmitError(null); setModal(true)
  }

  const errors = validate(form)
  // An older linked record may keep "not specified"; only new links must say when the loss happened
  const stageRequired = !!form.harvest_id && !(editing && !editing.loss_stage && editing.harvest_id === Number(form.harvest_id))
  const err = (k: keyof FormState) => (showErrors || (k === 'quantity_kg' && form.quantity_kg) ? errors[k] : undefined)
  const set = (patch: Partial<FormState>) => { setForm((f) => ({ ...f, ...patch })); setSubmitError(null) }
  // A post-grading loss is tied to its batch; changing that means deleting and logging again
  const lockedStage = editing?.loss_stage === 'post_grading'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setShowErrors(true)
    const problems = { ...errors }
    if (!stageRequired) delete problems.loss_stage
    if (Object.keys(problems).length) return
    setSubmitting(true)
    const payload: Partial<Waste> = {
      waste_type: form.waste_type as Waste['waste_type'],
      loss_cause: (form.loss_cause || null) as LossCause | null,
      quantity_kg: parseFloat(form.quantity_kg),
      classification: form.classification as Waste['classification'],
      handling_method: (form.handling_method || null) as HandlingMethod | null,
      notes: form.notes,
    }
    if (!lockedStage) {
      payload.harvest_id = form.harvest_id ? parseInt(form.harvest_id) : null
      // Unlinked waste cannot be harvested fruit lost from stock
      payload.loss_stage = (form.harvest_id ? form.loss_stage || null : editing?.loss_stage ?? 'operational') as LossStage | null
      if (!form.harvest_id && payload.loss_stage !== 'operational' && payload.loss_stage !== null) payload.loss_stage = 'operational'
    }
    try {
      const saved = editing ? await apiClient.updateWaste(editing.id, payload) : await apiClient.createWaste(payload)
      showToast(editing ? tr("Waste record updated") : tr("Waste logged"), 'success')
      setModal(false)
      await load()
      // New or changed facts: get fresh advice straight away
      analyse([saved.id], true)
    } catch (e2) {
      setSubmitError(apiErrorMessage(e2, tr("Failed to save the waste record")))
    } finally {
      setSubmitting(false)
    }
  }

  /** A person applies the recommendation; the agent never changes the record itself */
  const applyMethod = async (w: Waste, a: WasteAnalysis) => {
    if (!a.method) return
    try {
      await apiClient.updateWaste(w.id, { handling_method: a.method })
      showToast(tr("Handling method recorded"), 'success')
      load()
    } catch (e) {
      showToast(apiErrorMessage(e, tr("Could not record the handling method")), 'error')
    }
  }

  const confirmDelete = async () => {
    if (!deleting) return
    setBusy(true)
    try {
      await apiClient.deleteWaste(deleting.id)
      showToast(tr("Waste record deleted"), 'success')
      setDeleting(null); setViewing(null)
      load()
    } catch (e) {
      showToast(apiErrorMessage(e, tr("Delete failed")), 'error')
    } finally {
      setBusy(false)
    }
  }

  // ── Render helpers ──

  const batchCell = (w: Waste) => w.harvest_id
    ? <Link to={`/harvest/${w.harvest_id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-gray-900 hover:text-green-800 tabular-nums">{w.batch_number ?? `#${w.harvest_id}`}</Link>
    : <span className="inline-flex px-2 py-0.5 rounded-md bg-gray-100 text-xs font-medium text-gray-600">{tr("Unlinked")}</span>

  /** Only the handling actually recorded; a suggestion is flagged, never shown as done */
  const handlingCell = (w: Waste) => {
    const recorded = handlingLabel(w)
    if (recorded) return <span className="text-gray-900">{recorded}</span>
    if (analysing.has(w.id)) return <span className="inline-flex items-center gap-1.5 text-xs text-gray-500"><RefreshCw size={12} className="animate-spin" />{tr("Analysing…")}</span>
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span className="text-gray-400">{tr("Not recorded")}</span>
        {current(w) && (
          <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[11px] font-medium text-orange-800 ring-1 ring-inset ring-orange-200">
            {tr("Suggestion ready")}
          </span>
        )}
      </span>
    )
  }

  /** One short PineTrack Agent suggestion; the reasoning and value live under "More information" */
  const suggestion = (w: Waste) => {
    const a = analyses[w.id]
    const running = analysing.has(w.id)
    const header = (
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <Lightbulb size={15} strokeWidth={1.75} className="text-orange-600" /> {tr("PineTrack Agent")}
        </p>
        <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[11px] font-medium text-orange-800 ring-1 ring-inset ring-orange-200">
          {tr("Suggestion only")}
        </span>
      </div>
    )
    if (!a) {
      return (
        <div className="rounded-xl border border-gray-200 px-4 py-3">
          {header}
          <p className="mt-1.5 text-sm text-gray-600">{tr("No suggestion yet.")}</p>
          <button onClick={() => analyse([w.id])} disabled={running}
            className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-green-800 hover:underline disabled:opacity-60">
            {running && <RefreshCw size={14} className="animate-spin" />}
            {running ? tr("Analysing…") : tr("Get a suggestion")}
          </button>
        </div>
      )
    }
    const canApply = !a.stale && a.method && !a.restricted[a.method] && w.handling_method !== a.method
    const matches = !!a.method && methodOf(w) === a.method
    return (
      <div className="rounded-xl border border-gray-200 px-4 py-3">
        {header}
        {a.stale && (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-900">
            <AlertTriangle size={13} className="shrink-0 mt-px" />
            {tr("This record was edited after the analysis. The advice below may no longer fit.")}
          </p>
        )}
        <p className={`mt-1.5 text-sm text-gray-900 ${a.stale ? 'opacity-60' : ''}`}>
          <span className="font-semibold">{a.method_label ?? a.route_label}</span>
          {a.action && <span className="text-gray-700">: {a.action}</span>}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
          {matches ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-green-800">
              <CheckCircle2 size={14} /> {tr("The recorded handling follows this suggestion.")}
            </span>
          ) : canApply && (
            <button onClick={() => applyMethod(w, a)} title={tr("Once the waste has actually been handled this way, record it:")}
              className="font-medium text-green-800 hover:underline">
              {tr("Record “{0}” as the handling method", a.method_label ?? '')}
            </button>
          )}
          <button onClick={() => analyse([w.id])} disabled={running}
            className={`inline-flex items-center gap-1 text-xs font-medium disabled:opacity-60 ${a.stale ? 'text-amber-900 hover:underline' : 'text-gray-500 hover:text-gray-800'}`}>
            <RefreshCw size={12} className={running ? 'animate-spin' : ''} />
            {running ? tr("Analysing…") : a.stale ? tr("Re-analyse now") : tr("Re-analyse")}
          </button>
        </div>
      </div>
    )
  }

  // Only handling actually recorded on a record counts (older free-text notes included); AI suggestions never do
  const byHandling = stats?.by_handling_method
  const handlingRecordedKg = byHandling
    ? Math.round(Object.entries(byHandling).reduce((sum, [k, kg]) => (k === 'not_recorded' ? sum : sum + kg), 0) * 10) / 10
    : null
  const awaitingKg = byHandling ? Math.round((byHandling.not_recorded ?? 0) * 10) / 10 : null
  const recordedPct = stats && stats.total_waste_kg > 0 && handlingRecordedKg != null
    ? Math.round((handlingRecordedKg / stats.total_waste_kg) * 100) : null
  const kpis: { label: string; value: string; sub: string; icon: LucideIcon; tone: string; onClick?: () => void; active?: boolean; bar?: number }[] = [
    { label: tr("Total waste"), value: stats ? kgFmt(stats.total_waste_kg) : '—', sub: tr("{0} records", stats?.total_records ?? 0),
      icon: Recycle, tone: 'bg-gray-100 text-gray-600' },
    ...(handlingRecordedKg != null ? [{
      label: tr("Handling recorded"), value: kgFmt(handlingRecordedKg),
      sub: recordedPct != null ? tr("{0}% of waste has a recorded handling method", recordedPct) : tr("Suggestions are not counted"),
      icon: CheckCircle2, tone: 'bg-green-50 text-green-700', bar: recordedPct ?? undefined,
    }] : []),
    ...(awaitingKg != null ? [{
      label: tr("Awaiting handling"), value: kgFmt(awaitingKg),
      sub: awaitingKg > 0 ? tr("No handling recorded yet · view") : tr("Every record has a handling method"),
      icon: Clock, tone: awaitingKg > 0 ? 'bg-orange-50 text-orange-600' : 'bg-gray-100 text-gray-500',
      onClick: awaitingKg > 0 ? () => setHandlingF(handlingF === 'not_recorded' ? 'all' : 'not_recorded') : undefined,
      active: handlingF === 'not_recorded',
    }] : []),
    { label: tr("Top cause"), value: stats?.top_cause ? causeLabel(stats.top_cause.cause) : '—',
      sub: stats?.top_cause ? tr("{0} · view records", kgFmt(stats.top_cause.kg)) : tr("No causes recorded yet"),
      icon: AlertTriangle, tone: 'bg-amber-50 text-amber-700',
      onClick: stats?.top_cause ? () => { const c = stats.top_cause!.cause; setCauseF(causeF === c ? 'all' : c) } : undefined,
      active: !!stats?.top_cause && causeF === stats.top_cause.cause },
  ]

  return (
    <AdminLayout>
      <div>
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900">{tr("Waste Management")}</h1>
            <p className="text-sm sm:text-base text-gray-500 mt-1">{tr("Record waste, review the records and decide how to handle it.")}</p>
          </div>
          <button onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 bg-green-800 hover:bg-green-900 text-white px-5 py-2.5 rounded-xl text-sm font-semibold shadow-sm transition-colors self-stretch sm:self-auto">
            <Plus size={18} strokeWidth={2} /> {tr("Log Waste")}
          </button>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
          {kpis.map((c) => {
            const Icon = c.icon
            const body = (
              <>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">{c.label}</p>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${c.tone}`} aria-hidden>
                    <Icon size={15} strokeWidth={1.75} />
                  </span>
                </div>
                <p className="-mt-0.5 text-xl sm:text-2xl font-bold tracking-tight text-gray-900 tabular-nums truncate">{loading ? '—' : c.value}</p>
                {c.bar != null && (
                  <span className="mt-1.5 block h-1 rounded-full bg-gray-100" aria-hidden>
                    <span className="block h-1 rounded-full bg-green-600" style={{ width: `${Math.min(c.bar, 100)}%` }} />
                  </span>
                )}
                <p className="mt-1 text-xs text-gray-500 truncate">{c.sub}</p>
              </>
            )
            const cls = `text-left bg-white rounded-xl border shadow-sm px-4 py-3 min-w-0 ${c.active ? 'border-green-600 ring-1 ring-green-600' : 'border-gray-100'}`
            return c.onClick ? (
              <button key={c.label} type="button" onClick={c.onClick} aria-pressed={c.active}
                title={c.active ? tr("Clear this filter") : tr("Show these records")}
                className={`${cls} hover:border-gray-300 transition-colors`}>{body}</button>
            ) : <div key={c.label} className={cls}>{body}</div>
          })}
        </div>

        {/* Search + Filters */}
        <div className="mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[12rem] sm:max-w-md">
              <Search size={17} strokeWidth={1.75} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input type="text" placeholder={tr("Search type, batch, cause, handling or notes…")} value={search}
                onChange={(e) => setSearch(e.target.value)} aria-label={tr("Search waste records")}
                className="w-full h-10 pl-10 pr-8 text-sm bg-white border border-gray-200 rounded-xl shadow-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-green-600 focus:border-transparent" />
              {search && (
                <button onClick={() => setSearch('')} aria-label={tr("Clear search")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-gray-400 hover:text-gray-700"><X size={14} /></button>
              )}
            </div>

            <Popover.Root>
              <Popover.Trigger asChild>
                <button type="button"
                  className={`group shrink-0 inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border shadow-sm text-sm font-medium whitespace-nowrap transition-colors data-[state=open]:ring-2 data-[state=open]:ring-green-600 data-[state=open]:border-transparent ${
                    activeChips.length ? 'border-green-600 bg-green-50 text-green-800' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                  }`}>
                  <SlidersHorizontal size={15} strokeWidth={1.75} />
                  {tr("Filters")}{activeChips.length > 0 && <span className="tabular-nums">({activeChips.length})</span>}
                  <ChevronDown size={14} strokeWidth={1.75} className="text-gray-500 transition-transform group-data-[state=open]:rotate-180" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content align="start" sideOffset={6} collisionPadding={8}
                  className="z-50 w-[min(20rem,calc(100vw-16px))] rounded-xl border border-gray-200 bg-white p-4 shadow-lg focus:outline-none">
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-sm font-semibold text-gray-900">{tr("Filter records")}</p>
                    <Popover.Close aria-label={tr("Close filters")}
                      className="p-1 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800"><X size={15} strokeWidth={1.75} /></Popover.Close>
                  </div>
                  <div className="space-y-3">
                    <FilterField id="f-type" label={tr("Waste type")} value={typeF} onChange={setTypeF}
                      options={[['all', tr("All types")], ...WASTE_TYPES.map((t) => [t, typeLabel(t)] as [string, string])]} />
                    <FilterField id="f-cause" label={tr("Cause")} value={causeF} onChange={setCauseF}
                      options={[['all', tr("All causes")], ['pest', tr("Pests or rodents")], ...LOSS_CAUSES.map((c) => [c.value, c.label] as [string, string]), ['not_recorded', tr("Not recorded")]]} />
                    <FilterField id="f-handling" label={tr("Handling method")} value={handlingF} onChange={setHandlingF}
                      options={[['all', tr("All methods")], ...HANDLING_METHODS.map((m) => [m.value, m.label] as [string, string]), ['not_recorded', tr("Not recorded")]]} />
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs font-medium text-gray-700">{tr("From")}
                        <input type="date" value={fromF} onChange={(e) => setFromF(e.target.value)} className={`${inputCls()} mt-1 h-9 py-1`} />
                      </label>
                      <label className="text-xs font-medium text-gray-700">{tr("To")}
                        <input type="date" value={toF} onChange={(e) => setToF(e.target.value)} className={`${inputCls()} mt-1 h-9 py-1`} />
                      </label>
                    </div>
                  </div>
                  <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                    <button type="button" onClick={clearAdvanced} disabled={!activeChips.length}
                      className="text-sm font-medium text-gray-600 hover:text-gray-900 disabled:text-gray-300 disabled:cursor-not-allowed">
                      {tr("Clear filters")}
                    </button>
                    <Popover.Close className={btnPrimary}>{tr("Done")}</Popover.Close>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

            {pending.length > 0 && !loading && (
              <button onClick={() => analyse(pending.map((w) => w.id))} disabled={!!bulk}
                title={tr("Ask PineTrack Agent for handling suggestions on records without one")}
                className="sm:ml-auto inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-gray-200 bg-white shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap disabled:opacity-60">
                {bulk ? <RefreshCw size={14} className="animate-spin" /> : <Lightbulb size={15} strokeWidth={1.75} />}
                {bulk ? tr("Analysing {0}/{1}…", bulk.done, bulk.total) : tr("Get suggestions ({0})", pending.length)}
              </button>
            )}
          </div>

          {activeChips.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {activeChips.map((c) => (
                <span key={c.key} className="inline-flex items-center gap-1 rounded-md bg-green-50 pl-2 pr-1 py-0.5 text-xs text-green-900 ring-1 ring-inset ring-green-200">
                  <span className="text-green-800/80">{c.label}:</span> <span className="font-medium">{c.value}</span>
                  <button type="button" onClick={c.clear} aria-label={tr("Remove filter {0}", `${c.label}: ${c.value}`)}
                    className="ml-0.5 p-0.5 rounded text-green-800 hover:bg-green-100"><X size={12} strokeWidth={2} /></button>
                </span>
              ))}
              <button type="button" onClick={clearAdvanced} className="px-1 text-xs font-medium text-gray-600 hover:text-gray-900">{tr("Clear filters")}</button>
            </div>
          )}
        </div>

        {analysisError && (
          <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{analysisError}</p>
        )}
        {total > records.length && (
          <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {tr("Showing the")} {records.length} {tr("most recent of")} {total} {tr("records. Totals cover the records shown.")}
          </p>
        )}

        {/* Records */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-48 text-gray-500 text-sm">
              <div className="w-8 h-8 border-2 border-green-600 border-t-transparent rounded-full animate-spin mb-3" />
              {tr("Loading waste records…")}
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center justify-center h-48 text-center px-4">
              <AlertTriangle size={30} className="text-gray-300 mb-2" />
              <p className="font-medium text-gray-800">{tr("Could not load waste records")}</p>
              <p className="text-sm text-gray-500 mt-1">{loadError}</p>
              <button onClick={() => { setLoading(true); load() }} className={`${btnSecondary} mt-4 inline-flex items-center gap-1.5`}>
                <RefreshCw size={14} strokeWidth={1.75} /> {tr("Try again")}
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-center px-4">
              <p className="font-medium text-gray-800">{records.length === 0 ? tr("No waste logged yet") : tr("No records match these filters")}</p>
              {records.length === 0
                ? <p className="text-sm text-gray-500 mt-1">{tr("Log waste and PineTrack Agent will recommend what to do with it.")}</p>
                : <button onClick={clearFilters} className="mt-2 text-sm font-medium text-green-800 hover:underline">{tr("Clear filters")}</button>}
            </div>
          ) : (
            <>
            {/* Phones: one card per record */}
            <ul className="md:hidden divide-y divide-gray-100">
              {filtered.map((w) => (
                <li key={w.id}>
                  <button type="button" onClick={() => setViewing(w)} className="w-full text-left px-4 py-3 active:bg-gray-50">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="font-medium text-gray-900">{typeLabel(w.waste_type)}</p>
                      <p className="font-semibold text-gray-900 tabular-nums whitespace-nowrap">{kgFmt(w.quantity_kg)}</p>
                    </div>
                    <p className="mt-0.5 text-xs text-gray-500">{w.batch_number ?? tr("Unlinked")} · {dateFmt(w.waste_date || w.created_at)}</p>
                    <div className="mt-1.5 text-xs">{handlingCell(w)}</div>
                  </button>
                </li>
              ))}
            </ul>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-green-100 bg-green-50/60">
                    {[[tr("Waste Type / Batch"), ''], [tr("Quantity"), 'text-right'], [tr("Handling"), ''], [tr("Date"), ''], [tr("Actions"), 'text-right']].map(([h, cls]) => (
                      <th key={h} scope="col" className={`text-left px-5 py-3.5 text-xs text-gray-700 font-semibold uppercase tracking-wide whitespace-nowrap ${cls}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((w) => (
                    <tr key={w.id} onClick={() => setViewing(w)}
                      className="border-b border-gray-100 last:border-0 cursor-pointer transition-colors hover:bg-green-50/30">
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-gray-900">{typeLabel(w.waste_type)}</p>
                        <p className="mt-0.5 text-xs">{batchCell(w)}</p>
                      </td>
                      <td className="px-5 py-3.5 text-right font-semibold text-gray-900 whitespace-nowrap tabular-nums">{kgFmt(w.quantity_kg)}</td>
                      <td className="px-5 py-3.5">{handlingCell(w)}</td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-gray-600 tabular-nums">{dateFmt(w.waste_date || w.created_at)}</td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <IconButton icon={Eye} label={tr("View waste record #{0}", w.id)} onClick={() => setViewing(w)} />
                          <IconButton icon={Pencil} label={tr("Edit waste record #{0}", w.id)} onClick={() => openEdit(w)} />
                          <span className="mx-0.5 h-4 w-px bg-gray-200" aria-hidden />
                          <IconButton icon={Trash2} label={tr("Delete waste record #{0}", w.id)} danger onClick={() => setDeleting(w)} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
        {!loading && !loadError && filtersActive && filtered.length > 0 && (
          <p className="mt-3 text-xs text-gray-500">{tr("Showing")} {filtered.length} {tr("of")} {records.length} {tr("records")}</p>
        )}
      </div>

      {/* Details: essentials, safety, one short suggestion; everything else under "More information" */}
      {viewing && (() => {
        const a = analyses[viewing.id]
        const recordedMethod = methodOf(viewing)
        const recordedLabel = handlingLabel(viewing)
        // One financial estimate: the recorded handling, else the current suggestion
        const valuation = recordedMethod
          ? { v: valuationFor(viewing.quantity_kg, recordedMethod, rates), title: tr("Estimated net benefit of the recorded handling") }
          : a && !a.stale ? { v: a.valuation, title: tr("Estimated net benefit if handled as recommended") } : null
        return (
        <Dialog open size="md" title={tr("Waste record #{0}", viewing.id)} onClose={() => setViewing(null)}
          footer={
            <>
              <button type="button" onClick={() => setDeleting(viewing)}
                className="mr-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium text-red-700 hover:bg-red-50">
                <Trash2 size={15} strokeWidth={1.75} /> {tr("Delete")}
              </button>
              <button type="button" onClick={() => setViewing(null)} className={btnSecondary}>{tr("Close")}</button>
              <button type="button" onClick={() => openEdit(viewing)} className={`${btnPrimary} inline-flex items-center gap-1.5`}>
                <Pencil size={15} strokeWidth={1.75} /> {tr("Edit")}
              </button>
            </>
          }>
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
              {([
                [tr("Waste type"), typeLabel(viewing.waste_type)],
                [tr("Quantity"), kgFmt(viewing.quantity_kg)],
                [tr("Linked batch"), viewing.harvest_id
                  ? <Link to={`/harvest/${viewing.harvest_id}`} className="text-green-800 hover:underline">{viewing.batch_number ?? tr("Batch #{0}", viewing.harvest_id)}</Link>
                  : <span className="text-gray-500">{tr("Unlinked")}</span>],
                [tr("Waste date"), dateFmt(viewing.waste_date)],
                [tr("Cause of loss"), causeLabel(viewing.loss_cause)],
                [tr("Recorded handling"), recordedLabel
                  ? <span className="inline-flex items-center gap-1 text-green-800"><CheckCircle2 size={14} className="shrink-0" />{recordedLabel}</span>
                  : <span className="text-gray-500">{tr("Not recorded yet")}</span>],
              ] as [string, React.ReactNode][]).map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-xs text-gray-500">{k}</dt>
                  <dd className="mt-0.5 text-sm font-medium text-gray-900 break-words">{v}</dd>
                </div>
              ))}
            </dl>

            {a && !a.stale && <SafetyNotice a={a} />}

            {suggestion(viewing)}

            <details className="group rounded-xl border border-gray-200">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm font-medium text-gray-800 hover:bg-gray-50 rounded-xl [&::-webkit-details-marker]:hidden">
                {tr("More information")}
                <ChevronDown size={16} strokeWidth={1.75} className="text-gray-500 transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-4 border-t border-gray-100 px-4 py-3">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                  {([
                    [tr("Classification"), classLabel(viewing.classification)],
                    [tr("When lost"), stageLabel(viewing.loss_stage)],
                  ] as [string, React.ReactNode][]).map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-xs text-gray-500">{k}</dt>
                      <dd className="mt-0.5 text-sm text-gray-900">{v}</dd>
                    </div>
                  ))}
                </dl>
                <div>
                  <p className="text-xs text-gray-500">{tr("Notes")}</p>
                  <p className="mt-0.5 text-sm text-gray-800 whitespace-pre-wrap break-words">{viewing.notes || <span className="text-gray-500">{tr("No notes.")}</span>}</p>
                </div>
                {a && <RecommendationDetails a={a} />}
                {valuation && <ValuationBreakdown v={valuation.v} title={valuation.title} />}
              </div>
            </details>
          </div>
        </Dialog>
        )
      })()}

      {/* Log / edit */}
      <Dialog
        open={modalOpen}
        size="lg"
        title={editing ? tr("Edit Waste Record #{0}", editing.id) : tr("Log Waste")}
        onClose={() => setModal(false)}
        onSubmit={handleSubmit}
        footer={
          <>
            <button type="button" onClick={() => setModal(false)} className={btnSecondary}>{tr("Cancel")}</button>
            <button type="submit" disabled={submitting} className={btnPrimary}>
              {submitting ? tr("Saving…") : editing ? tr("Save Changes") : tr("Log Waste")}
            </button>
          </>
        }
      >
        <div className="space-y-5">
          {submitError && (
            <p role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />{submitError}
            </p>
          )}

          <FormSection step="A" title={tr("Waste Identification")}>
            <Field id="waste_type" label={tr("Waste type")} required>
              <AppSelect id="waste_type" value={form.waste_type} onChange={(v) => set({ waste_type: v })}
                options={WASTE_TYPES.map((t) => ({ value: t, label: typeLabel(t) }))} />
            </Field>
            <Field id="loss_cause" label={tr("Cause of loss")} hint={tr("Optional")}>
              <AppSelect id="loss_cause" value={form.loss_cause} onChange={(v) => set({ loss_cause: v })}
                options={[{ value: '', label: tr("Not recorded") }, ...LOSS_CAUSES.map((c) => ({ value: c.value, label: c.label }))]} />
            </Field>
            <Field id="harvest_id" label={tr("Harvest batch")} className="sm:col-span-2"
              hint={lockedStage ? tr("A loss after grading stays with its batch. Delete it and log it again to move it.") : undefined}>
              <SearchableSelect id="harvest_id" value={form.harvest_id} disabled={lockedStage}
                onChange={(v) => set({ harvest_id: v, loss_stage: v ? form.loss_stage : '' })}
                emptyOptionLabel={tr("No batch linked")} placeholder={tr("No batch linked")}
                searchPlaceholder={tr("Search batch number or field")} noResultsText={tr("No batches match")}
                options={harvests.map((h) => ({
                  value: String(h.id), label: h.batch_number, keywords: h.field_name,
                  description: tr("{0} · {1} kg · {2}", h.field_name, h.quantity_kg.toLocaleString(), h.harvest_date),
                }))} />
            </Field>
            {form.harvest_id && (
              <Field id="loss_stage" label={tr("When was it lost?")} required={stageRequired} error={stageRequired ? err('loss_stage') : undefined}
                className="sm:col-span-2" hint={LOSS_STAGES.find((s) => s.value === form.loss_stage)?.hint}>
                <AppSelect id="loss_stage" value={form.loss_stage} onChange={(v) => set({ loss_stage: v })} disabled={lockedStage}
                  options={[
                    ...(editing && !editing.loss_stage ? [{ value: '', label: tr("Not specified (older record)") }] : [{ value: '', label: tr("Choose…") }]),
                    // A new post-grading loss needs its own record, so its stock effect is recorded
                    ...LOSS_STAGES.filter((s) => s.value !== 'post_grading' || !editing || lockedStage)
                      .map((s) => ({ value: s.value, label: s.label })),
                  ]} />
              </Field>
            )}
          </FormSection>

          <FormSection step="B" title={tr("Quantity")}>
            <Field id="quantity_kg" label={tr("Waste quantity (kg)")} required error={err('quantity_kg')}
              hint={lockedStage ? tr("Changing it adjusts the batch's spoilage to match.") : undefined}>
              <input id="quantity_kg" type="number" inputMode="decimal" min="0.1" step="0.1" value={form.quantity_kg}
                onChange={(e) => set({ quantity_kg: e.target.value })} className={inputCls(err('quantity_kg'))}
                aria-invalid={!!err('quantity_kg')} />
            </Field>
            <Field id="classification" label={tr("Classification")}>
              <AppSelect id="classification" value={form.classification} onChange={(v) => set({ classification: v })}
                options={CLASSIFICATIONS.map((c) => ({ value: c, label: classLabel(c) }))} />
            </Field>
          </FormSection>

          <FormSection step="C" title={tr("Handling")}>
            <div className="sm:col-span-2">
              <HandlingFields wasteType={form.waste_type} lossCause={form.loss_cause} classification={form.classification}
                notes={form.notes} value={form.handling_method} onChange={(v) => set({ handling_method: v })}
                labelCls={labelCls} idPrefix="admin-handling" />
              {editing && !editing.handling_method && editing.disposal_method && (
                <p className="mt-1 text-xs text-gray-500">{tr("Earlier note on disposal: {0}", editing.disposal_method)}</p>
              )}
            </div>
            <Field id="notes" label={tr("Notes")} className="sm:col-span-2" hint={tr("For example: smell, mould, bite marks, how long it has been stored.")}>
              <textarea id="notes" rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })}
                placeholder={tr("Optional notes…")} className={`${inputCls()} resize-none`} />
            </Field>
          </FormSection>
        </div>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        title={tr("Delete this waste record?")}
        body={deleting && (
          <>
            <p className="mb-3 rounded-lg bg-gray-50 border border-gray-200 px-3 py-2 text-gray-800">
              <span className="font-medium">{typeLabel(deleting.waste_type)} · {kgFmt(deleting.quantity_kg)}</span>
              <span className="text-gray-600"> · {deleting.batch_number ?? tr("Unlinked")} · {dateFmt(deleting.waste_date)}</span>
            </p>
            {deleting.loss_stage === 'post_grading'
              ? tr("This loss after grading is also taken off the batch's spoilage, so the batch's available stock goes back up. The change is recorded in the batch history.")
              : tr("The record is removed permanently. If it is linked to a batch, the removal is noted in that batch’s history.")}
          </>
        )}
        confirmLabel={tr("Delete")}
        danger
        busy={busy}
        onConfirm={confirmDelete}
        onClose={() => setDeleting(null)}
      />

      {toast && <Toast msg={toast.msg} type={toast.type} />}
    </AdminLayout>
  )
}

function FilterField({ id, label, value, onChange, options }: {
  id: string; label: string; value: string; onChange: (v: string) => void; options: [string, string][]
}) {
  return (
    <AppSelect id={id} label={label} size="sm" value={value} onChange={onChange} highlighted={value !== 'all'}
      options={options.map(([v, l]) => ({ value: v, label: l }))} />
  )
}
