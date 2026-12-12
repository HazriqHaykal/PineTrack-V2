import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Pencil, Trash2, X, Lightbulb, Search, Sprout, Eye, AlertTriangle, MoreVertical } from 'lucide-react'
import AdminLayout from '../../components/layout/AdminLayout'
import HarvestViewSwitch, { LazyHarvestMapView, MapViewFallback, useHarvestView } from '../../components/map/HarvestViewSwitch'
import { useCreateFromQuery } from '../../hooks/useCreateFromQuery'
import { LIFECYCLE_DESCRIPTIONS, LifecycleStage, STAGES, STAGE_OF, stageInfo } from '../../components/batch/LifecycleBadge'
import Menu from '../../components/ui/Menu'
import { GRADES, isMixed, normalizeGrade } from '../../components/batch/GradeBadge'
import GradeSummary from '../../components/batch/GradeSummary'
import QualityFields, { EMPTY_QUALITY, QualityInputs, qualityError, qualityInputsFrom, qualityPayload } from '../../components/batch/QualityFields'
import {
  fmtKg,
} from '../../components/batch/grading'
import StatusGuide from '../../components/batch/StatusGuide'
import { apiClient, apiErrorMessage } from '../../services/api'
import { BatchSummary, Harvest, HarvestStatus, PlotAlerts, QualityTargets } from '../../types'
import { describeAlert } from '../../components/agent/alertText'
import AppSelect from '../../components/ui/AppSelect'

import { tr, trEnum } from '../../i18n'
/** Raw filter values; labels are for display only */
const GRADE_FILTERS: { value: string; label: string }[] = [
  { value: 'all', label: tr("All grades") },
  ...GRADES.map((g) => ({ value: g, label: tr("Contains Grade {0}", g) })),
  { value: 'mixed', label: tr("Mixed grades") },
  { value: 'legacy', label: tr("Legacy (single grade)") },
  { value: 'ungraded', label: tr("Ungraded") },
]

function matchesGrade(h: Harvest, filter: string): boolean {
  if (filter === 'all') return true
  if (filter === 'ungraded') return h.grading_basis === 'ungraded'
  if (filter === 'legacy') return h.grading_basis === 'legacy'
  if (filter === 'mixed') return isMixed(h.quality_grade)
  // A grade: batches holding any kg of it, or legacy batches graded as it
  if (h.grade_quantities) return (h.grade_quantities[filter as keyof typeof h.grade_quantities] ?? 0) > 0
  return normalizeGrade(h.quality_grade) === filter
}

const HARVEST_STATUSES: HarvestStatus[] = ['pending', 'graded', 'processed', 'rejected']

const DEFAULT_TARGETS: QualityTargets = { id: 0, max_spoilage_rate: 5, max_rejection_rate: 5, updated_at: '' }

const EMPTY_FORM = {
  field_name:     '',
  harvest_date:   new Date().toISOString().split('T')[0],
  quantity_kg:    '',
  quality:        { ...EMPTY_QUALITY } as QualityInputs,
  harvest_status: 'pending' as HarvestStatus,
  spoilage_kg:    '0',
  /** Graded batches: rejected after grading. Others: total rejected */
  rejected_kg:    '0',
  notes:          '',
}

function Modal({ open, title, onClose, children, wide }: {
  open: boolean; title: string; onClose: () => void; children: React.ReactNode; wide?: boolean
}) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className={`bg-white rounded-2xl shadow-xl w-full ${wide ? 'max-w-3xl' : 'max-w-xl'} max-h-[92vh] overflow-y-auto`}>
        <div className="sticky top-0 z-10 bg-white flex items-center justify-between px-5 sm:px-6 py-3.5 border-b border-gray-100">
          <h3 className="font-semibold text-gray-900">{title}</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500">
            <X size={18} />
          </button>
        </div>
        <div className="px-5 sm:px-6 pt-5 pb-5 sm:pb-6">{children}</div>
      </div>
    </div>
  )
}

const LABEL_CLS = 'block text-xs font-medium text-gray-700 mb-1'
const INPUT_CLS = 'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent disabled:bg-gray-50 disabled:text-gray-500'

/** Small heading that separates the sections of the harvest form */
function SectionHeading({ id, title, optional }: { id: string; title: string; optional?: boolean }) {
  return (
    <h4 id={id} className="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-900">
      {title}
      {optional && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-gray-500">{tr("Optional")}</span>}
    </h4>
  )
}

/**
 * Grade column text: the grade itself ("AA"), or every grade in the batch for
 * mixed batches ("AA, B, C"), in grade order.
 */
function gradeText(h: Harvest): string {
  if (h.grading_basis === 'grade_based' && h.grade_quantities) {
    const present = GRADES.filter((g) => (h.grade_quantities?.[g as keyof typeof h.grade_quantities] ?? 0) > 0)
    if (present.length) return present.join(', ')
  }
  return normalizeGrade(h.quality_grade) ?? tr("Not graded")
}

/** Cells of the summary strip: small label, large value, optional note */
const STAT_CELL  = 'bg-white px-5 py-4 min-w-0'
const STAT_LABEL = 'text-xs font-medium text-gray-500'
const STAT_VALUE = 'mt-1 text-2xl sm:text-[28px] font-bold tracking-tight tabular-nums leading-tight'
const STAT_SUB   = 'mt-0.5 text-xs text-gray-500 truncate'

function Toast({ msg, type }: { msg: string; type: 'success' | 'error' }) {
  return (
    <div className={`fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl shadow-lg text-sm font-medium ${
      type === 'success' ? 'bg-green-600 text-white' : 'bg-red-600 text-white'
    }`}>
      {msg}
    </div>
  )
}

export default function HarvestPage() {
  const navigate = useNavigate()
  const [view, setView] = useHarvestView()
  const [harvests, setHarvests]   = useState<Harvest[]>([])
  const [batchInfo, setBatchInfo] = useState<Record<number, BatchSummary>>({})
  const [loading, setLoading]     = useState(true)
  const [search, setSearch]       = useState('')
  const [gradeFilter, setGrade]   = useState('all')
  const [plotFilter, setPlotFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | LifecycleStage>('all')
  const [modalOpen, setModal]     = useState(false)
  const [delConfirm, setDelConfirm] = useState<number | null>(null)
  const [editing, setEditing]     = useState<Harvest | null>(null)
  const [form, setForm]           = useState({ ...EMPTY_FORM })
  const [submitting, setSubmitting] = useState(false)
  const [aiResult, setAiResult]   = useState<any>(null)
  const [aiModalOpen, setAiModal] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiHarvest, setAiHarvest] = useState<Harvest | null>(null)
  const [aiForm, setAiForm]       = useState({ ripeness_level: 5, days_since_last_harvest: 14, field_condition_score: 7 })
  const [toast, setToast]         = useState<{ msg: string; type: 'success' | 'error' } | null>(null)
  const [targets, setTargets]     = useState<QualityTargets>(DEFAULT_TARGETS)
  const [targetsOpen, setTargetsOpen] = useState(false)
  const [targetForm, setTargetForm] = useState({ max_spoilage_rate: '', max_rejection_rate: '' })
  const [targetsSaving, setTargetsSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [plotAlerts, setPlotAlerts] = useState<PlotAlerts | null>(null)

  const showToast = (msg: string, type: 'success' | 'error') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 3000)
  }

  const load = async () => {
    try {
      const [data, summaries] = await Promise.all([apiClient.listHarvests(), apiClient.getBatchOverview()])
      setHarvests(data.items || [])
      setBatchInfo(Object.fromEntries(summaries.map((s) => [s.harvest_id, s])))
    } catch (err) {
      setHarvests([])
      showToast(apiErrorMessage(err, tr("Failed to load harvests")), 'error')
    } finally {
      setLoading(false)
    }
  }

  const loadTargets = async () => {
    try {
      const data = await apiClient.getQualityTargets()
      setTargets(data)
    } catch {
      setTargets(DEFAULT_TARGETS)
    }
  }

  useEffect(() => { load(); loadTargets() }, [])
  // High-priority alerts, read-only; without them the list simply shows no warning marks
  useEffect(() => { apiClient.getPlotAlerts().then(setPlotAlerts).catch(() => setPlotAlerts(null)) }, [])

  /** Alert titles per batch id, from every alert's batch_ids */
  const batchAlerts = new Map<number, string[]>()
  for (const a of [...(plotAlerts?.plots ?? []).flatMap((p) => p.alerts), ...(plotAlerts?.farm_wide ?? [])]) {
    for (const id of a.batch_ids) batchAlerts.set(id, [...(batchAlerts.get(id) ?? []), describeAlert(a).title])
  }

  const openTargets = () => {
    setTargetForm({
      max_spoilage_rate:  String(targets.max_spoilage_rate),
      max_rejection_rate: String(targets.max_rejection_rate),
    })
    setTargetsOpen(true)
  }

  const saveTargets = async (e: React.FormEvent) => {
    e.preventDefault()
    setTargetsSaving(true)
    try {
      const updated = await apiClient.updateQualityTargets({
        max_spoilage_rate:  parseFloat(targetForm.max_spoilage_rate),
        max_rejection_rate: parseFloat(targetForm.max_rejection_rate),
      })
      setTargets(updated)
      setTargetsOpen(false)
      showToast(tr("Quality targets updated"), 'success')
    } catch (err) {
      showToast(apiErrorMessage(err, tr("Failed to update targets")), 'error')
    } finally {
      setTargetsSaving(false)
    }
  }

  // New batches are graded fruit by fruit: the short New Harvest form, then the grading screen
  const openCreate = () => navigate('/harvest/new')

  useCreateFromQuery(openCreate)

  const openEdit = (h: Harvest) => {
    setEditing(h)
    setForm({
      field_name:     h.field_name,
      harvest_date:   h.harvest_date,
      quantity_kg:    String(h.quantity_kg),
      quality:        qualityInputsFrom(h),
      harvest_status: h.harvest_status,
      spoilage_kg:    String(h.spoilage_kg),
      rejected_kg:    String(h.grading_basis === 'grade_based' ? (h.rejected_after_grading_kg ?? 0) : h.rejected_kg),
      notes:          h.notes || '',
    })
    setFormError('')
    setModal(true)
  }

  /** Edit only: grade quantities are never changed here (they come from grading) */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing) return
    const qualityProblem = qualityError(form.quality, form.harvest_date)
    if (qualityProblem) {
      setFormError(qualityProblem)
      return
    }
    setFormError('')
    setSubmitting(true)
    try {
      const graded = editing.grading_basis === 'grade_based'
      const sortedOut = editing.rejected_at_sorting_kg ?? 0
      const rejectedInput = parseFloat(form.rejected_kg) || 0
      await apiClient.updateHarvest(editing.id, {
        ...qualityPayload(form.quality, 'update'),
        harvest_status: form.harvest_status,
        spoilage_kg:    parseFloat(form.spoilage_kg) || 0,
        // Graded: total rejection = rejected at sorting (from grading) + rejected after grading
        rejected_kg:    graded ? Math.round((sortedOut + rejectedInput) * 100) / 100 : rejectedInput,
        notes:          form.notes,
      })
      showToast(tr("Harvest updated"), 'success')
      setModal(false)
      load()
    } catch (err) {
      setFormError(apiErrorMessage(err, tr("Failed to save harvest")))
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (id: number) => {
    try {
      await apiClient.deleteHarvest(id)
      showToast(tr("Harvest deleted"), 'success')
      setDelConfirm(null)
      load()
    } catch (err) {
      showToast(apiErrorMessage(err, tr("Failed to delete")), 'error')
    }
  }

  const openAI = (h: Harvest) => {
    setAiHarvest(h)
    setAiResult(null)
    setAiModal(true)
  }

  const runAI = async () => {
    if (!aiHarvest) return
    setAiLoading(true)
    try {
      const result = await apiClient.predictHarvestTiming({
        harvest_id: aiHarvest.id,
        ...aiForm,
      })
      setAiResult(result)
    } catch (err) {
      showToast(apiErrorMessage(err, tr("PineTrack Agent could not respond")), 'error')
    } finally {
      setAiLoading(false)
    }
  }

  /** Plot shown for a batch: its farm-map plot, else the field name it was recorded with */
  const plotOf = (h: Harvest) => h.plot_name || h.field_name || ''
  const stageOf = (h: Harvest): LifecycleStage | null => {
    const info = batchInfo[h.id]
    return info ? STAGE_OF[info.lifecycle_status] : null
  }
  const plotOptions = [...new Set(harvests.map(plotOf).filter(Boolean))]
    .sort((x, y) => x.localeCompare(y, undefined, { numeric: true }))

  // Search and plot first; the status pills count within that
  const baseFiltered = harvests.filter((h) => {
    const q = search.trim().toLowerCase()
    const matchSearch = !q
      || plotOf(h).toLowerCase().includes(q)
      || (h.batch_number ?? '').toLowerCase().includes(q)
    return matchSearch && (plotFilter === 'all' || plotOf(h) === plotFilter) && matchesGrade(h, gradeFilter)
  })
  const stageCounts = baseFiltered.reduce<Partial<Record<LifecycleStage, number>>>((acc, h) => {
    const st = stageOf(h)
    if (st) acc[st] = (acc[st] ?? 0) + 1
    return acc
  }, {})
  const filtered = statusFilter === 'all' ? baseFiltered : baseFiltered.filter((h) => stageOf(h) === statusFilter)
  const needsGrading = harvests.filter((h) => stageOf(h) === 'recorded').length

  const totalQty       = filtered.reduce((s, h) => s + h.quantity_kg, 0)
  const totalSpoilage  = filtered.reduce((s, h) => s + h.spoilage_kg, 0)
  const totalRejected  = filtered.reduce((s, h) => s + h.rejected_kg, 0)
  // Farm marketable yield is weighted by quantity and uses grade-based batches only
  const gradeBased     = filtered.filter((h) => h.grading_basis === 'grade_based')
  const gradedQty      = gradeBased.reduce((s, h) => s + h.quantity_kg, 0)
  const gradedYield    = gradeBased.reduce((s, h) => s + h.marketable_yield_kg, 0)
  const yieldPct       = gradedQty ? Math.round((gradedYield / gradedQty) * 1000) / 10 : null
  const excluded       = filtered.length - gradeBased.length
  const spoilageRatePct  = totalQty ? Math.round((totalSpoilage / totalQty) * 1000) / 10 : 0
  const rejectionRatePct = totalQty ? Math.round((totalRejected / totalQty) * 1000) / 10 : 0
  const spoilageOverTarget  = spoilageRatePct  > targets.max_spoilage_rate
  const rejectionOverTarget = rejectionRatePct > targets.max_rejection_rate
  const filtersOn = !!search || plotFilter !== 'all' || gradeFilter !== 'all' || statusFilter !== 'all'

  /** Per-fruit batches go to the fruit grading screen; others grade on the batch page */
  const gradePath = (h: Harvest) => h.per_fruit_grading ? `/harvest/${h.id}/grade-fruit` : `/harvest/${h.id}`

  return (
    <AdminLayout>
      <div>
        {/* Page header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900">{tr("Harvest")}</h1>
            <p className="text-sm sm:text-base text-gray-500 mt-1">{tr("Record each harvest, grade it fruit by fruit, then send it on.")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 self-stretch sm:self-auto">
            <HarvestViewSwitch view={view} onChange={setView} />
            <button
              onClick={openCreate}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 bg-green-800 hover:bg-green-900 text-white px-5 rounded-xl text-sm font-semibold shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-green-700 flex-1 sm:flex-none"
            >
              <Plus size={18} strokeWidth={2.2} /> {tr("New harvest")}
            </button>
          </div>
        </div>

        {view === 'list' ? (<>
        {/* Summary strip: one card, five figures */}
        <div className="mb-6 grid grid-cols-2 md:grid-cols-5 gap-px overflow-hidden rounded-2xl border border-gray-200 bg-gray-100 shadow-sm">
          <div className={STAT_CELL}>
            <p className={STAT_LABEL}>{tr("Batches")}</p>
            <p className={`${STAT_VALUE} text-gray-900`}>{filtered.length}</p>
          </div>
          <div className={STAT_CELL}>
            <p className={STAT_LABEL}>{tr("Total volume")}</p>
            <p className={`${STAT_VALUE} text-gray-900`}>{fmtKg(Math.round(totalQty * 100) / 100)}</p>
          </div>
          <div className={`${STAT_CELL} col-span-2 md:col-span-1`}>
            <p className={STAT_LABEL}>
              <span title={tr("Sum of marketable kg divided by sum of harvested kg, over batches with recorded grade quantities. Legacy and ungraded batches are left out.")}
                className="cursor-help">{tr("Marketable yield")}</span>
            </p>
            <p className={`${STAT_VALUE} text-green-800`}>{yieldPct != null ? `${yieldPct}%` : '—'}</p>
            <p className={STAT_SUB}>
              {gradeBased.length ? tr("{0} marketable", fmtKg(Math.round(gradedYield * 100) / 100)) : tr("No grade-based batches")}
              {excluded > 0 && ` · ${tr("{0} excluded", excluded)}`}
            </p>
          </div>
          {[
            { label: tr("Spoilage"), rate: spoilageRatePct,  target: targets.max_spoilage_rate,  over: spoilageOverTarget },
            { label: tr("Rejected"), rate: rejectionRatePct, target: targets.max_rejection_rate, over: rejectionOverTarget },
          ].map((c) => (
            <div key={c.label} className={`${STAT_CELL} group ${c.over ? '!bg-orange-50' : ''}`}>
              <div className="flex items-start justify-between gap-2">
                <p className={STAT_LABEL}>{c.label}</p>
                <button type="button" onClick={openTargets} title={tr("Edit quality targets")}
                  aria-label={tr("Edit {0} target", c.label.toLowerCase())}
                  className="-mr-2 -mt-1.5 inline-flex h-7 w-7 items-center justify-center rounded-lg text-gray-300 hover:bg-gray-100 hover:text-gray-900 group-hover:text-gray-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600">
                  <Pencil size={13} strokeWidth={1.75} />
                </button>
              </div>
              <p className={`${STAT_VALUE} ${c.over ? 'text-orange-600' : 'text-gray-900'}`}>{c.rate}%</p>
              <p className={`${STAT_SUB} ${c.over ? 'text-orange-700' : ''}`}>
                {c.over && <AlertTriangle size={12} className="mr-1 inline -mt-0.5" aria-hidden />}
                {c.over ? tr("Above target {0}%", c.target) : tr("Target {0}%", c.target)}
              </p>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative sm:w-64">
              <Search size={16} strokeWidth={1.75} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder={tr("Search batch number or plot")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={tr("Search harvests")}
                className="w-full h-10 pl-10 pr-4 text-sm bg-white border border-gray-200 rounded-xl shadow-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent"
              />
            </div>
            <AppSelect size="sm" aria-label={tr("Filter by plot")} value={plotFilter} onChange={setPlotFilter}
              highlighted={plotFilter !== 'all'} triggerClassName="sm:w-36"
              options={[{ value: 'all', label: tr("All plots") }, ...plotOptions.map((p) => ({ value: p, label: p }))]} />
            <AppSelect size="sm" aria-label={tr("Filter by grade")} value={gradeFilter} onChange={setGrade}
              highlighted={gradeFilter !== 'all'} triggerClassName="sm:w-44"
              options={GRADE_FILTERS} />
          </div>
          <div role="group" aria-label={tr("Filter by status")} className="flex flex-wrap items-center gap-1.5">
            {([['all', tr("All"), baseFiltered.length] as const,
              ...STAGES.filter((st) => stageCounts[st.stage]).map((st) =>
                [st.stage, st.stage === 'recorded' ? tr("Needs grading") : st.label, stageCounts[st.stage] ?? 0] as const),
            ]).map(([value, label, count]) => {
              const on = statusFilter === value
              return (
                <button key={value} type="button" aria-pressed={on} onClick={() => setStatusFilter(value)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                    on ? 'bg-green-800 text-white' : 'bg-green-50 text-green-900 hover:bg-green-100'}`}>
                  {label} <span className={`tabular-nums ${on ? 'text-white/80' : 'text-green-900/60'}`}>{count}</span>
                </button>
              )
            })}
          </div>
          <div className="lg:ml-auto"><StatusGuide /></div>
        </div>

        {/* Table */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-48 text-gray-400">
              <div className="w-8 h-8 border-2 border-green-500 border-t-transparent rounded-full animate-spin mb-3" />
              {tr("Loading harvests…")}
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-gray-400">
              <Sprout size={36} className="mb-2 opacity-30" />
              <p className="font-medium">{tr("No harvests found")}</p>
              <p className="text-sm mt-1">{tr("Try adjusting filters or create a new harvest")}</p>
            </div>
          ) : (
            // Visible overflow on wide screens so the row menus are not clipped
            <div className="overflow-x-auto xl:overflow-visible">
              <table className="w-full min-w-[960px] table-fixed text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-green-50/60">
                    {/* Fixed widths so every column gets an even share */}
                    {[
                      [tr("Batch"), 'w-[15%] text-left rounded-tl-2xl'],
                      [tr("Plot"), 'w-[12%] text-left'],
                      [tr("Harvested"), 'w-[13%] text-left'],
                      [tr("Quantity"), 'w-[11%] text-left'],
                      [tr("Grade"), 'w-[12%] text-left'],
                      [tr("Status"), 'w-[16%] text-left'],
                      [tr("Action"), 'w-[21%] text-right rounded-tr-2xl'],
                    ].map(([h, cls]) => (
                      <th key={h} scope="col" className={`px-5 py-3 text-[11px] text-gray-600 font-semibold uppercase tracking-wider whitespace-nowrap ${cls}`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((h) => {
                    const info = batchInfo[h.id]
                    const stage = info ? stageInfo(info.lifecycle_status) : null
                    const toGrade = stage?.stage === 'recorded'
                    return (
                      <tr key={h.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50/70 transition-colors">
                        <td className="px-5 py-3">
                          <button onClick={() => navigate(`/harvest/${h.id}`)}
                            className="font-bold text-gray-900 hover:text-green-700 whitespace-nowrap tabular-nums">
                            {h.batch_number}
                          </button>
                        </td>
                        <td className="px-5 py-3 text-gray-700 max-w-[180px] truncate" title={plotOf(h)}>{plotOf(h) || '—'}</td>
                        <td className="px-5 py-3 text-gray-600 whitespace-nowrap tabular-nums">{h.harvest_date}</td>
                        <td className="px-5 py-3 font-semibold text-gray-900 whitespace-nowrap tabular-nums">
                          {fmtKg(h.quantity_kg)}
                        </td>
                        <td className="px-5 py-3 font-medium text-gray-900 whitespace-nowrap">{gradeText(h)}</td>
                        <td className="px-5 py-3 whitespace-nowrap">
                          {info && stage ? (
                            <span title={`${tr(info.lifecycle_label)}: ${LIFECYCLE_DESCRIPTIONS[info.lifecycle_status] ?? ''}`}
                              className="inline-flex items-center gap-2 text-gray-700">
                              <span className={`h-1.5 w-1.5 rounded-full ${stage.dot}`} aria-hidden />
                              {toGrade ? tr("Needs grading")
                                : info.lifecycle_status === 'partially_delivered' ? tr("Part Fulfilled") : stage.label}
                              {batchAlerts.has(h.id) && (() => {
                                const text = tr("High-priority alert: {0}", batchAlerts.get(h.id)!.join(', '))
                                return (
                                  <AlertTriangle size={14} strokeWidth={2} className="shrink-0 text-red-600"
                                    role="img" aria-label={text}><title>{text}</title></AlertTriangle>
                                )
                              })()}
                            </span>
                          ) : <span className="text-gray-400">—</span>}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center justify-end gap-2">
                            {toGrade ? (
                              <button type="button" onClick={() => navigate(gradePath(h))}
                                className="inline-flex min-h-[36px] min-w-[92px] items-center justify-center rounded-lg bg-green-800 px-3 text-xs font-semibold text-white hover:bg-green-900">
                                {tr("Grade now")}
                              </button>
                            ) : (
                              <button type="button" onClick={() => navigate(`/harvest/${h.id}`)}
                                className="inline-flex min-h-[36px] min-w-[92px] items-center justify-center rounded-lg border border-green-800/70 bg-white px-3 text-xs font-semibold text-green-900 hover:bg-green-50">
                                {tr("View")}
                              </button>
                            )}
                            <Menu label={tr("More actions for {0}", h.batch_number)}
                              buttonClassName="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                              trigger={<MoreVertical size={16} />}
                              items={[
                                ...(toGrade ? [{ label: tr("View"), icon: <Eye size={15} />, onSelect: () => navigate(`/harvest/${h.id}`) }] : []),
                                { label: tr("PineTrack Agent insights"), icon: <Lightbulb size={15} />, onSelect: () => openAI(h) },
                                { label: tr("Edit"), icon: <Pencil size={15} />, onSelect: () => openEdit(h) },
                                { label: tr("Delete"), icon: <Trash2 size={15} />, danger: true, onSelect: () => setDelConfirm(h.id) },
                              ]} />
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {!loading && harvests.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-gray-500">
            <span>{tr("Showing {0} of {1} batches.", filtered.length, harvests.length)}</span>
            {filtersOn && (
              <button type="button" className="font-medium text-green-800 underline underline-offset-2 hover:text-green-900"
                onClick={() => { setSearch(''); setPlotFilter('all'); setGrade('all'); setStatusFilter('all') }}>
                {tr("Clear filters")}
              </button>
            )}
          </div>
        )}
        </>) : (
          <React.Suspense fallback={<MapViewFallback />}>
            <LazyHarvestMapView needsGrading={needsGrading ? {
              count: needsGrading,
              onShow: () => { setSearch(''); setPlotFilter('all'); setGrade('all'); setStatusFilter('recorded'); setView('list') },
            } : undefined} />
          </React.Suspense>
        )}
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen && !!editing}
        title={tr("Edit Harvest")}
        onClose={() => setModal(false)}
        wide
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          <section aria-labelledby="harvest-sec-info">
            <SectionHeading id="harvest-sec-info" title={tr("Harvest Information")} />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="col-span-2">
                <label className={LABEL_CLS}>{tr("Field Name *")}</label>
                <input
                  type="text"
                  value={form.field_name}
                  onChange={(e) => setForm({ ...form, field_name: e.target.value })}
                  disabled={!!editing}
                  className={INPUT_CLS}
                  placeholder={tr("e.g. Field Block A-3")}
                  required
                />
              </div>
              <div>
                <label className={LABEL_CLS}>{tr("Harvest Date *")}</label>
                <input
                  type="date"
                  value={form.harvest_date}
                  onChange={(e) => setForm({ ...form, harvest_date: e.target.value })}
                  disabled={!!editing}
                  className={INPUT_CLS}
                  required
                />
              </div>
              <div>
                <label className={LABEL_CLS}>{tr("Quantity (kg)")}</label>
                <input
                  type="number"
                  value={form.quantity_kg}
                  readOnly
                  disabled
                  className={INPUT_CLS}
                />
                {editing?.per_fruit_grading && (
                  <p className="mt-1 text-xs text-gray-500">{tr("Sum of the graded fruit")}</p>
                )}
              </div>
            </div>
          </section>

          <section aria-labelledby="harvest-sec-grading" className="border-t border-gray-100 pt-4">
            <SectionHeading id="harvest-sec-grading" title={tr("Grading Breakdown")} />
            {editing?.grading_basis === 'grade_based' ? (
              <GradeSummary harvest={editing} />
            ) : (
              <p className="text-sm text-gray-600">
                {editing?.grading_basis === 'legacy'
                  ? tr("Legacy record graded as a single Grade {0}.", editing.quality_grade)
                  : tr("Not graded yet.")}
              </p>
            )}
            <p className="mt-2 text-xs text-gray-500">
              {tr("Grades are recorded fruit by fruit on the batch's grading screen and cannot be edited here.")}
            </p>
          </section>

          <section aria-labelledby="harvest-sec-quality" className="border-t border-gray-100 pt-4">
            <SectionHeading id="harvest-sec-quality" title={tr("Quality Measurements")} optional />
            <QualityFields
              values={form.quality}
              onChange={(quality) => setForm({ ...form, quality })}
              harvestDate={form.harvest_date}
              suggestions={[...new Set(harvests.map((h) => h.maturity_index).filter((v): v is string => !!v))]}
              idPrefix="harvest-quality"
              inputCls={INPUT_CLS}
              labelCls={LABEL_CLS}
            />
          </section>

          <section className="border-t border-gray-100 pt-4">
            <div className="grid grid-cols-2 gap-3">

              {editing && (
                <>
                  <div>
                    <label className={LABEL_CLS}>{tr("Harvest Status")}</label>
                    <AppSelect
                      aria-label={tr("Harvest status")}
                      value={form.harvest_status}
                      onChange={(v) => setForm({ ...form, harvest_status: v as HarvestStatus })}
                      options={HARVEST_STATUSES.map((s) => ({ value: s, label: trEnum(s).replace(/^\w/, (c) => c.toUpperCase()) }))}
                    />
                  </div>
                  {(() => {
                    const graded = editing.grading_basis === 'grade_based'
                    const spoiled = parseFloat(form.spoilage_kg) || 0
                    const rejected = parseFloat(form.rejected_kg) || 0
                    return graded ? (
                      <div className="col-span-2 grid grid-cols-2 gap-3 bg-gray-50 rounded-lg p-3">
                        <div>
                          <label htmlFor="spoilage_kg" className={LABEL_CLS}>{tr("Spoilage (kg)")}</label>
                          <input
                            id="spoilage_kg"
                            type="number"
                            value={form.spoilage_kg}
                            onChange={(e) => setForm({ ...form, spoilage_kg: e.target.value })}
                            min="0" step="0.01"
                            className={INPUT_CLS}
                          />
                        </div>
                        <div>
                          <label htmlFor="rejected_kg" className={LABEL_CLS}>{tr("Rejected after grading (kg)")}</label>
                          <input
                            id="rejected_kg"
                            type="number"
                            value={form.rejected_kg}
                            onChange={(e) => setForm({ ...form, rejected_kg: e.target.value })}
                            min="0" step="0.01"
                            className={INPUT_CLS}
                          />
                        </div>
                        <p className="col-span-2 text-xs text-gray-600">
                          {tr("Fruit spoiled or rejected after grading is deducted from the graded quantities.")}
                          {tr(" Marketable quantity: {0} (calculated on save).", fmtKg(Math.max(Math.round(((editing.graded_marketable_kg ?? 0) - spoiled - rejected) * 100) / 100, 0)))}
                        </p>
                      </div>
                    ) : (
                  <div className="col-span-2 grid grid-cols-2 gap-3 bg-gray-50 rounded-lg p-3">
                    <div>
                      <label className={LABEL_CLS}>{tr("Spoilage (kg)")}</label>
                      <input
                        type="number"
                        value={form.spoilage_kg}
                        onChange={(e) => setForm({ ...form, spoilage_kg: e.target.value })}
                        min="0" step="0.1"
                        className={INPUT_CLS}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLS}>{tr("Rejected (kg)")}</label>
                      <input
                        type="number"
                        value={form.rejected_kg}
                        onChange={(e) => setForm({ ...form, rejected_kg: e.target.value })}
                        min="0" step="0.1"
                        className={INPUT_CLS}
                      />
                    </div>
                    <p className="col-span-2 text-xs text-gray-500">
                      {editing.grading_basis === 'legacy' ? tr("Legacy calculation") : tr("Provisional, until graded")}{tr(": marketable = harvested − spoilage − rejected =")} {Math.max(parseFloat(form.quantity_kg || '0') - (parseFloat(form.spoilage_kg) || 0) - (parseFloat(form.rejected_kg) || 0), 0).toFixed(2)} {tr("kg")}
                    </p>
                  </div>
                    )
                  })()}
                </>
              )}

              <div className="col-span-2">
                <label className={LABEL_CLS}>{tr("Notes")}</label>
                <textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  rows={2}
                  placeholder={tr("Optional notes…")}
                  className={`${INPUT_CLS} resize-none`}
                />
              </div>
            </div>
          </section>
          {formError && (
            <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{formError}</p>
          )}
          {/* Sticky so the actions stay visible while the form scrolls */}
          <div className="sticky bottom-0 z-10 -mx-5 sm:-mx-6 -mb-5 sm:-mb-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 sm:gap-3 border-t border-gray-100 bg-white px-5 sm:px-6 py-3">
            <button type="button" onClick={() => setModal(false)}
              className="px-4 py-2 border border-gray-200 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors sm:min-w-28">
              {tr("Cancel")}
            </button>
            <button type="submit" disabled={submitting}
              className="px-4 py-2 bg-green-700 hover:bg-green-800 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-60 sm:min-w-36">
              {submitting ? tr("Saving…") : tr("Update Harvest")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quality targets */}
      <Modal open={targetsOpen} title={tr("Quality Targets")} onClose={() => setTargetsOpen(false)}>
        <form onSubmit={saveTargets} className="space-y-4">
          <p className="text-sm text-gray-600">
            {tr("Maximum acceptable rates, as a percentage of harvested weight. Rate cards turn red when a target is exceeded.")}
          </p>
          <div className="grid grid-cols-2 gap-4">
            {([
              ['max_spoilage_rate',  tr("Max Spoilage (%)")],
              ['max_rejection_rate', tr("Max Rejection (%)")],
            ] as const).map(([key, lbl]) => (
              <div key={key}>
                <label htmlFor={key} className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">{lbl}</label>
                <input
                  id={key}
                  type="number"
                  value={targetForm[key]}
                  onChange={(e) => setTargetForm({ ...targetForm, [key]: e.target.value })}
                  min="0" max="100" step="0.1"
                  required
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500"
                />
              </div>
            ))}
          </div>
          <p className="text-xs text-gray-500">{tr("These are the same targets as in Settings; a change here applies everywhere.")}</p>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setTargetsOpen(false)}
              className="flex-1 px-4 py-2.5 border border-gray-200 rounded-lg text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors">
              {tr("Cancel")}
            </button>
            <button type="submit" disabled={targetsSaving}
              className="flex-1 px-4 py-2.5 bg-green-700 hover:bg-green-800 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-60">
              {targetsSaving ? tr("Saving…") : tr("Save Targets")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete confirm */}
      <Modal open={delConfirm !== null} title={tr("Confirm Delete")} onClose={() => setDelConfirm(null)}>
        <p className="text-sm text-gray-600 mb-6">
          {tr("Are you sure you want to delete this harvest record? This action cannot be undone.")}
        </p>
        <div className="flex gap-3">
          <button onClick={() => setDelConfirm(null)}
            className="flex-1 px-4 py-2.5 border border-gray-200 rounded-lg text-sm font-medium text-gray-600 hover:bg-gray-50">
            {tr("Cancel")}
          </button>
          <button onClick={() => delConfirm !== null && handleDelete(delConfirm)}
            className="flex-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-medium">
            {tr("Delete")}
          </button>
        </div>
      </Modal>

      {/* AI Modal */}
      <Modal open={aiModalOpen} title={tr("PineTrack Agent: Harvest Timing")} onClose={() => setAiModal(false)}>
        {aiHarvest && (
          <div className="space-y-4">
            <div className="bg-gray-50 rounded-lg px-4 py-3 text-sm">
              <p className="font-medium text-gray-700">{aiHarvest.field_name}</p>
              <p className="text-gray-500">
                {tr("Harvested")} {aiHarvest.harvest_date} · {isMixed(aiHarvest.quality_grade) ? tr("Mixed grades") : normalizeGrade(aiHarvest.quality_grade) ? tr("Grade {0}", normalizeGrade(aiHarvest.quality_grade)) : tr("Ungraded")} · {aiHarvest.quantity_kg} {tr("kg")}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3">
              {[
                { label: tr("Ripeness Level (0–10)"), key: 'ripeness_level', max: 10 },
                { label: tr("Days Since Last Harvest"), key: 'days_since_last_harvest', max: 90 },
                { label: tr("Field Condition (0–10)"), key: 'field_condition_score', max: 10 },
              ].map(({ label, key, max }) => (
                <div key={key}>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{label}</label>
                  <input
                    type="number"
                    value={(aiForm as any)[key]}
                    onChange={(e) => setAiForm({ ...aiForm, [key]: parseFloat(e.target.value) })}
                    min="0" max={max} step="0.1"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>
              ))}
            </div>

            <button
              onClick={runAI}
              disabled={aiLoading}
              className="w-full flex items-center justify-center gap-2 bg-purple-600 hover:bg-purple-700 text-white py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-60"
            >
              <Lightbulb size={16} strokeWidth={1.75} />
              {aiLoading ? tr("Analyzing…") : tr("Ask PineTrack Agent")}
            </button>

            {aiResult && (
              <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-purple-900 text-lg">{aiResult.recommendation}</p>
                  <span className="text-xs bg-purple-200 text-purple-800 px-2 py-0.5 rounded-full font-medium">
                    {Math.round(aiResult.confidence_score * 100)}{tr("% confidence")}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div className="bg-white rounded-lg p-3 border border-purple-100">
                    <p className="text-xs text-gray-400 uppercase">{tr("Quality")}</p>
                    <p className="font-semibold text-gray-800">{aiResult.quality_prediction}</p>
                  </div>
                  <div className="bg-white rounded-lg p-3 border border-purple-100">
                    <p className="text-xs text-gray-400 uppercase">{tr("Transport Priority")}</p>
                    <p className="font-semibold text-gray-800">{aiResult.transport_priority}</p>
                  </div>
                </div>
                {aiResult.explanation && (
                  <p className="text-xs text-gray-700 leading-relaxed">{aiResult.explanation}</p>
                )}
                <p className="text-xs text-purple-700">
                  {tr("Readiness score:")} {aiResult.reasoning?.total_score}/100 · {aiResult.source === 'gemini' ? tr("PineTrack Agent") : tr("Built-in rules")}
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>

      {toast && <Toast msg={toast.msg} type={toast.type} />}
    </AdminLayout>
  )
}

