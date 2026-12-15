import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CalendarDays, List, MoreVertical, Pencil, Plus, RefreshCw, Search, Trash2, UserRound } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import AdminLayout from '../../components/layout/AdminLayout'
import { useCreateFromQuery } from '../../hooks/useCreateFromQuery'
import { useFarmToday } from '../../hooks/useFarmToday'
import Menu from '../../components/ui/Menu'
import DateRangeFilter from '../../components/ui/DateRangeFilter'
import FilterPills from '../../components/ui/FilterPills'
import { ConfirmDialog, Dialog, btnPrimary, btnSecondary } from '../../components/ui/Dialog'
import MonthCalendar from '../../components/schedule/MonthCalendar'
import TaskDetailsDialog, { TaskLinks } from '../../components/schedule/TaskDetailsDialog'
import TaskProgressPanel from '../../components/schedule/TaskProgressPanel'
import WorkerPerformance from '../../components/schedule/WorkerPerformance'
import { statusMeta as transportStatusMeta } from '../../components/transport/TransportStatus'
import {
  LEGACY_CATEGORIES, OverdueBadge, POST_HARVEST_CATEGORIES, PRIORITIES, PriorityBadge,
  TASK_STATUSES, TASK_STATUS_META, TaskStatus, TaskStatusBadge, addDays, byDateTime, formatDay, formatTime,
  isOpen, isOverdue, matchesFilters, taskLabel, taskTitle,
} from '../../components/schedule/taskMeta'
import { apiClient, apiErrorMessage } from '../../services/api'
import { Harvest, Schedule, SystemUser, Transport } from '../../types'
import AppSelect from '../../components/ui/AppSelect'
import SearchableSelect from '../../components/ui/SearchableSelect'

import { tr, trEnum } from '../../i18n'
// ── Form ─────────────────────────────────────────────────────────────────────

const EMPTY_FORM = {
  title:          '',
  task_type:      'sorting_grading' as string,
  details:        '',
  worker_id:      '',
  assigned_date:  '',
  scheduled_time: '',
  due_time:       '',
  priority:       'medium',
  status:         'pending' as TaskStatus,
  harvest_id:     '',
  transport_id:   '',
}
type FormState = typeof EMPTY_FORM
type FormErrors = Partial<Record<keyof FormState, string>>

/** Status changes an admin may make from the edit form (same rules as the backend) */
const ADMIN_NEXT: Record<TaskStatus, TaskStatus[]> = {
  pending: ['in_progress', 'completed', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  cancelled: ['pending'],
  completed: [],
}

/** Quick views opened from dashboard alerts (?show=…) */
type Quick = 'none' | 'overdue' | 'high' | 'reassign'

function validate(f: FormState): FormErrors {
  const e: FormErrors = {}
  if (!f.title.trim()) e.title = tr("Give the task a short title.")
  if (!f.task_type) e.task_type = tr("Choose a task category.")
  if (!f.worker_id) e.worker_id = tr("Choose who will do this task.")
  if (!f.assigned_date) e.assigned_date = tr("Choose the date the task is scheduled for.")
  if (f.due_time && f.scheduled_time && f.due_time < f.scheduled_time) e.due_time = tr("The complete-by time is before the start time.")
  return e
}

const inputCls = (err?: string) =>
  `w-full px-3 py-2 border rounded-lg text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 ${
    err ? 'border-red-300 focus:ring-red-500' : 'border-gray-200 focus:ring-green-600'
  }`

function Field({ id, label, required, hint, error, className, children }: {
  id: string; label: string; required?: boolean; hint?: React.ReactNode; error?: string; className?: string; children: React.ReactNode
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-gray-800 mb-1">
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

type View = 'calendar' | 'list'
const ALL_CATEGORIES = [...POST_HARVEST_CATEGORIES, ...LEGACY_CATEGORIES]

export default function SchedulePage() {
  const { today, timeZone } = useFarmToday()
  const [params, setParams] = useSearchParams()
  const [quick, setQuick] = useState<Quick>(() => {
    const s = params.get('show')
    return s === 'overdue' || s === 'high' || s === 'reassign' ? s : 'none'
  })
  const [harvests, setHarvests] = useState<Harvest[]>([])
  const [transports, setTransports] = useState<Transport[]>([])
  const [reassigning, setReassigning] = useState<Schedule | null>(null)
  const [reassignTo, setReassignTo] = useState('')
  const [priorityF, setPriorityF] = useState('all')
  const [tasks, setTasks]       = useState<Schedule[]>([])
  const [total, setTotal]       = useState(0)
  const [loading, setLoading]   = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [workers, setWorkers]   = useState<SystemUser[]>([])

  const [view, setView]         = useState<View>(() => (params.get('show') ? 'list' : 'calendar'))
  const [month, setMonth]       = useState(() => today.slice(0, 7))
  const [selectedDay, setSelectedDay] = useState(today)

  const [search, setSearch]     = useState('')
  const [statusF, setStatusF]   = useState<'all' | TaskStatus>('all')
  const [categoryF, setCategoryF] = useState('all')
  const [workerF, setWorkerF]   = useState('all')
  const [fromF, setFromF]       = useState('')
  const [toF, setToF]           = useState('')

  const [viewing, setViewing]   = useState<Schedule | null>(null)
  const [modalOpen, setModal]   = useState(false)
  const [editing, setEditing]   = useState<Schedule | null>(null)
  const [form, setForm]         = useState<FormState>({ ...EMPTY_FORM })
  const [showErrors, setShowErrors] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [deleting, setDeleting] = useState<Schedule | null>(null)
  const [busy, setBusy]         = useState(false)
  const [toast, setToast]       = useState<{ msg: string; type: 'success' | 'error' } | null>(null)

  // When the farm timezone loads and shifts "today", follow it if the user hasn't navigated yet
  useEffect(() => { setMonth(today.slice(0, 7)); setSelectedDay(today) }, [today])

  const showToast = (msg: string, type: 'success' | 'error') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 3000)
  }

  const load = useCallback(async () => {
    try {
      // The API has no date-range filter, so the calendar works from one bounded fetch
      const d = await apiClient.listSchedules(0, 1000)
      setTasks(d.items || [])
      setTotal(d.total ?? d.items.length)
      setLoadError(null)
    } catch (err) {
      setLoadError(apiErrorMessage(err, tr("Failed to load tasks")))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    apiClient.listUsers().then((d) => setWorkers(d.items.filter((u) => u.is_active))).catch(() => setWorkers([]))
    // Optional related records; the form still works if these fail to load
    apiClient.listHarvests(0, 500).then((d) => setHarvests(d.items)).catch(() => setHarvests([]))
    apiClient.listTransports(0, 500).then((d) => setTransports(d.items)).catch(() => setTransports([]))
  }, [load])

  // ── Form ──

  const openCreate = (date?: string) => {
    setEditing(null)
    const firstWorker = workers.find((w) => w.role === 'worker')
    setForm({ ...EMPTY_FORM, assigned_date: date ?? today, worker_id: firstWorker ? String(firstWorker.id) : '' })
    setShowErrors(false)
    setSubmitError(null)
    setModal(true)
  }
  useCreateFromQuery(() => openCreate())

  const openEdit = (s: Schedule) => {
    setViewing(null)
    setEditing(s)
    setForm({
      // Older tasks have no title; start from the category so saving gives them one
      title:          s.title || taskLabel(s.task_type),
      task_type:      s.task_type,
      details:        s.details || '',
      worker_id:      String(s.worker_id),
      assigned_date:  s.assigned_date,
      scheduled_time: formatTime(s.scheduled_time),
      due_time:       formatTime(s.due_time),
      priority:       s.priority || 'medium',
      status:         s.status,
      harvest_id:     s.harvest_id ? String(s.harvest_id) : '',
      transport_id:   s.transport_id ? String(s.transport_id) : '',
    })
    setShowErrors(false)
    setSubmitError(null)
    setModal(true)
  }

  const errors = validate(form)
  const err = (k: keyof FormState) => (showErrors ? errors[k] : undefined)
  const set = (patch: Partial<FormState>) => { setForm((f) => ({ ...f, ...patch })); setSubmitError(null) }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setShowErrors(true)
    if (Object.keys(errors).length) return
    setSubmitting(true)
    const payload: Partial<Schedule> = {
      title:          form.title.trim(),
      task_type:      form.task_type as Schedule['task_type'],
      details:        form.details.trim() || null,
      worker_id:      parseInt(form.worker_id),
      assigned_date:  form.assigned_date,
      scheduled_time: form.scheduled_time || null,
      due_time:       form.due_time || null,
      priority:       form.priority as Schedule['priority'],
      harvest_id:     form.harvest_id ? parseInt(form.harvest_id) : null,
      transport_id:   form.transport_id ? parseInt(form.transport_id) : null,
    }
    try {
      if (editing) {
        // A completed task keeps its worker; only send the worker when it changed
        if (payload.worker_id === editing.worker_id) delete payload.worker_id
        await apiClient.updateSchedule(editing.id, form.status === editing.status ? payload : { ...payload, status: form.status })
        showToast(tr("Task updated"), 'success')
      } else {
        await apiClient.createSchedule({ ...payload, status: 'pending' })
        showToast(tr("Task scheduled"), 'success')
      }
      setModal(false)
      load()
    } catch (e2) {
      setSubmitError(apiErrorMessage(e2, tr("Failed to save the task")))
    } finally {
      setSubmitting(false)
    }
  }

  const openReassign = (t: Schedule) => {
    setViewing(null)
    setReassigning(t)
    setReassignTo('')
  }

  const confirmReassign = async () => {
    if (!reassigning || !reassignTo) return
    setBusy(true)
    try {
      const t = await apiClient.reassignTask(reassigning.id, parseInt(reassignTo))
      showToast(tr("Reassigned to {0}", t.worker_name ?? ''), 'success')
      setReassigning(null)
      load()
    } catch (e) {
      showToast(apiErrorMessage(e, tr("Could not reassign the task")), 'error')
    } finally {
      setBusy(false)
    }
  }

  const chooseQuick = (q: Quick) => {
    setQuick(q)
    const next = new URLSearchParams(params)
    if (q === 'none') next.delete('show'); else next.set('show', q)
    setParams(next, { replace: true })
    if (q !== 'none') setView('list')
  }

  const confirmDelete = async () => {
    if (!deleting) return
    setBusy(true)
    try {
      await apiClient.deleteSchedule(deleting.id)
      showToast(tr("Task deleted"), 'success')
      setDeleting(null)
      setViewing(null)
      load()
    } catch (e) {
      showToast(apiErrorMessage(e, tr("Delete failed")), 'error')
    } finally {
      setBusy(false)
    }
  }

  // ── Derived data ──

  const workerOptions = useMemo(() => {
    const map = new Map<number, string>()
    workers.forEach((w) => map.set(w.id, w.full_name || w.username))
    // Keep tasks of deactivated accounts filterable
    tasks.forEach((t) => { if (!map.has(t.worker_id)) map.set(t.worker_id, t.worker_name || tr("Worker #{0}", t.worker_id)) })
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [workers, tasks])

  const filters = { status: statusF, category: categoryF, priority: priorityF, worker: workerF, from: fromF, to: toF }
  const matchesQuick = (t: Schedule) =>
    quick === 'none' ? true
    : quick === 'overdue' ? isOverdue(t, today)
    : quick === 'high' ? t.priority === 'high' && t.status === 'pending' && t.assigned_date <= today
    : isOpen(t) && t.worker_active === false

  const q = search.trim().toLowerCase()
  const matchesSearch = (t: Schedule) => !q
    || [taskTitle(t), taskLabel(t.task_type), t.worker_name].some((v) => (v ?? '').toLowerCase().includes(q))
  const calendarTasks = tasks.filter((t) => matchesFilters(t, filters, false) && matchesSearch(t))
  const listTasks = tasks.filter((t) => matchesFilters(t, filters) && matchesQuick(t) && matchesSearch(t)).sort((a, b) => byDateTime(b, a))
  // Status pill counts: every other filter applied, status left open
  const statusBase = tasks.filter((t) => matchesFilters(t, { ...filters, status: 'all' }, view === 'list')
    && (view === 'calendar' || matchesQuick(t)) && matchesSearch(t))
  const statusCount = (s: TaskStatus) => statusBase.filter((t) => t.status === s).length
  const dayTasks = calendarTasks.filter((t) => t.assigned_date === selectedDay).sort(byDateTime)

  const filtersActive = !!q || statusF !== 'all' || categoryF !== 'all' || priorityF !== 'all' || workerF !== 'all'
    || quick !== 'none' || (view === 'list' && (!!fromF || !!toF))
  const clearFilters = () => {
    setSearch(''); setStatusF('all'); setCategoryF('all'); setPriorityF('all'); setWorkerF('all'); setFromF(''); setToF('')
    chooseQuick('none')
  }

  const weekEnd = addDays(today, 6)
  const monthAgo = addDays(today, -29)
  const cards: { label: string; value: number; period: string; tone: string; onClick?: () => void }[] = [
    { label: tr("Upcoming"), value: tasks.filter((t) => t.status === 'pending' && !isOverdue(t, today) && t.assigned_date >= today && t.assigned_date <= weekEnd).length,
      period: tr("Not started, next 7 days"), tone: 'text-gray-900' },
    { label: tr("In Progress"), value: tasks.filter((t) => t.status === 'in_progress').length,
      period: tr("Started by the worker"), tone: 'text-blue-700',
      onClick: () => { setView('list'); setStatusF('in_progress') } },
    { label: tr("Completed"), value: tasks.filter((t) => t.status === 'completed' && t.assigned_date >= monthAgo && t.assigned_date <= today).length,
      period: tr("Scheduled in the last 30 days"), tone: 'text-gray-900' },
    { label: tr("Overdue"), value: tasks.filter((t) => isOverdue(t, today)).length,
      period: tr("Open and past the deadline"), tone: 'text-red-700', onClick: () => chooseQuick('overdue') },
  ]

  // Transports offered for linking: those of the chosen batch, or all when no batch is chosen
  const transportChoices = transports.filter((t) => !form.harvest_id || t.harvest_id === Number(form.harvest_id))
  const allowedStatuses: TaskStatus[] = editing ? [editing.status, ...ADMIN_NEXT[editing.status]] : []

  const categoriesForForm = editing && LEGACY_CATEGORIES.some((c) => c.value === form.task_type)
    ? LEGACY_CATEGORIES.filter((c) => c.value === form.task_type) : []
  const categoryHint = ALL_CATEGORIES.find((c) => c.value === form.task_type)?.hint

  // ── Render helpers ──

  const dayTaskRow = (t: Schedule) => (
    <li key={t.id}>
      <button onClick={() => setViewing(t)}
        className="w-full text-left rounded-lg border border-gray-200 px-3 py-2.5 hover:border-gray-300 hover:bg-gray-50 transition-colors">
        <div className="flex items-start justify-between gap-2">
          <p className={`text-sm font-semibold ${t.status === 'cancelled' ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{taskTitle(t)}</p>
          <TaskStatusBadge status={t.status} plain />
        </div>
        <p className="mt-0.5 text-xs text-gray-600">
          {t.scheduled_time ? <span className="tabular-nums">{formatTime(t.scheduled_time)} · </span> : tr("Any time · ")}
          {t.worker_name || tr("Worker #{0}", t.worker_id)}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <PriorityBadge priority={t.priority} />
          {isOverdue(t, today) && <OverdueBadge />}
        </div>
      </button>
    </li>
  )

  return (
    <AdminLayout>
      <div>
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900">{tr("Scheduling")}</h1>
            <p className="text-sm sm:text-base text-gray-500 mt-1">{tr("Plan post-harvest activities and monitor assigned workers.")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 self-stretch sm:self-auto">
            <div role="group" aria-label={tr("View")} className="inline-flex rounded-xl bg-green-50 p-1">
              {([['calendar', tr("Calendar"), CalendarDays], ['list', tr("List"), List]] as const).map(([v, label, Icon]) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-4 text-sm font-semibold transition-colors ${
                    view === v ? 'bg-green-900 text-white' : 'text-green-900 hover:bg-green-100'}`}>
                  <Icon size={15} /> {label}
                </button>
              ))}
            </div>
            <button onClick={() => openCreate(view === 'calendar' ? selectedDay : undefined)}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 bg-green-800 hover:bg-green-900 text-white px-5 rounded-xl text-sm font-semibold shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-green-700 flex-1 sm:flex-none">
              <Plus size={18} strokeWidth={2.2} /> {tr("New Task")}
            </button>
          </div>
        </div>

        {/* Summary */}
        {/* Summary strip: one card, four figures */}
        <div className="mb-2 grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden rounded-2xl border border-gray-200 bg-gray-100 shadow-sm">
          {cards.map((c) => {
            const body = (
              <>
                <p className="text-xs font-medium text-gray-500">{c.label}</p>
                <p className={`mt-1 text-2xl sm:text-[28px] font-bold tracking-tight tabular-nums leading-tight ${c.value ? c.tone : 'text-gray-900'}`}>{loading ? '—' : c.value}</p>
                <p className="mt-0.5 text-xs text-gray-500 truncate">{c.period}</p>
              </>
            )
            return c.onClick && c.value ? (
              <button key={c.label} onClick={c.onClick}
                className="text-left bg-white px-5 py-4 min-w-0 hover:bg-gray-50 transition-colors">{body}</button>
            ) : (
              <div key={c.label} className="bg-white px-5 py-4 min-w-0">{body}</div>
            )
          })}
        </div>
        <p className="text-xs text-gray-500 mb-5">
          {tr("Today is")} {formatDay(today)}{timeZone ? tr(" ({0}, farm timezone)", timeZone) : tr(" (this device’s timezone; farm settings unavailable)")}.
          {' '}{tr("Overdue is decided in Malaysia time: after the complete-by time if set, otherwise after the scheduled day.")}
        </p>

        <TaskProgressPanel refreshKey={tasks} />

        {/* Filters: search and selects, then status pills (Harvest layout) */}
        <div className="mb-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3">
            <div className="relative sm:w-64">
              <Search size={16} strokeWidth={1.75} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input type="text" placeholder={tr("Search task or worker")} value={search}
                onChange={(e) => setSearch(e.target.value)} aria-label={tr("Search tasks")}
                className="w-full h-10 pl-10 pr-4 text-sm bg-white border border-gray-200 rounded-xl shadow-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent" />
            </div>
            <FilterSelect label={tr("Worker")} value={workerF} onChange={setWorkerF} width="sm:w-44"
              options={[['all', tr("All workers")], ...workerOptions.map(([id, name]) => [String(id), name] as [string, string])]} />
            <FilterSelect label={tr("Category")} value={categoryF} onChange={setCategoryF} width="sm:w-48"
              options={[['all', tr("All categories")], ...ALL_CATEGORIES.map((c) => [c.value, c.label] as [string, string])]} />
            <FilterSelect label={tr("Priority")} value={priorityF} onChange={setPriorityF} width="sm:w-40"
              options={[['all', tr("All priorities")], ...PRIORITIES.map((p) => [p, trEnum(p).replace(/^\w/, (c) => c.toUpperCase())] as [string, string])]} />
            {view === 'list' && (
              <DateRangeFilter from={fromF} to={toF} onChange={(f, t) => { setFromF(f); setToF(t) }} className="sm:w-52" />
            )}
          </div>
          <FilterPills value={statusF} onChange={setStatusF} loading={loading}
            pills={[
              { value: 'all' as const, label: tr("All"), count: statusBase.length },
              ...TASK_STATUSES.map((st) => ({ value: st, label: TASK_STATUS_META[st].label, count: statusCount(st), dot: TASK_STATUS_META[st].dot })),
            ]} />
        </div>
        {quick !== 'none' && (
          <p className="-mt-2 mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {quick === 'overdue' ? tr("Showing overdue tasks only.")
              : quick === 'high' ? tr("Showing high-priority tasks due by today that have not been started.")
              : tr("Showing open tasks assigned to deactivated accounts. Reassign them to an active worker.")}
            <button onClick={() => chooseQuick('none')} className="font-medium underline">{tr("Show all")}</button>
          </p>
        )}
        {total > tasks.length && (
          <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {tr("Showing the")} {tasks.length} {tr("most recent of")} {total} {tr("tasks. Older tasks are not loaded.")}
          </p>
        )}

        {/* Body */}
        {loading ? (
          <div className="flex flex-col items-center justify-center h-64 bg-white rounded-2xl border border-gray-200 shadow-sm text-gray-400">
            <div className="w-8 h-8 border-2 border-green-500 border-t-transparent rounded-full animate-spin mb-3" />
            {tr("Loading tasks…")}
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center justify-center h-64 bg-white rounded-2xl border border-gray-200 shadow-sm text-center px-4">
            <AlertTriangle size={30} className="text-gray-300 mb-2" />
            <p className="font-medium text-gray-800">{tr("Could not load tasks")}</p>
            <p className="text-sm text-gray-500 mt-1">{loadError}</p>
            <button onClick={() => { setLoading(true); load() }} className={`${btnSecondary} mt-4 inline-flex items-center gap-1.5`}>
              <RefreshCw size={14} strokeWidth={1.75} /> {tr("Try again")}
            </button>
          </div>
        ) : view === 'calendar' ? (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-5">
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4">
              <MonthCalendar tasks={calendarTasks} today={today} month={month} onMonthChange={setMonth}
                selected={selectedDay} onSelect={setSelectedDay} onOpenTask={setViewing} />
            </div>
            <aside className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 self-start" aria-live="polite">
              <div className="flex items-start justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">{selectedDay === today ? tr("Today") : formatDay(selectedDay, { weekday: 'long' })}</h3>
                  <p className="text-xs text-gray-500">{formatDay(selectedDay, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
                </div>
                <button onClick={() => openCreate(selectedDay)}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50">
                  <Plus size={14} /> {tr("Add")}
                </button>
              </div>
              {dayTasks.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-500">
                  {tasks.length === 0 ? tr("No tasks have been scheduled yet.") : filtersActive ? tr("No tasks on this day match the filters.") : tr("Nothing scheduled on this day.")}
                </p>
              ) : (
                <ul className="space-y-2">{dayTasks.map(dayTaskRow)}</ul>
              )}
            </aside>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm">
            {listTasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-center px-4">
                <p className="font-medium text-gray-800">{tasks.length === 0 ? tr("No tasks yet") : tr("No tasks match these filters")}</p>
                {tasks.length === 0
                  ? <p className="text-sm text-gray-500 mt-1">{tr("Create a task to start planning post-harvest work.")}</p>
                  : <button onClick={clearFilters} className="mt-2 text-sm font-medium text-green-800 hover:underline">{tr("Clear filters")}</button>}
              </div>
            ) : (
              // Visible overflow on wide screens so the row menus are not clipped
              <div className="overflow-x-auto xl:overflow-visible">
                <table className="w-full min-w-[960px] table-fixed text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-green-50/60">
                      {[
                        [tr("Task"), 'w-[28%] text-left rounded-tl-2xl'], [tr("Scheduled"), 'w-[17%] text-left'], [tr("Worker"), 'w-[13%] text-left'],
                        [tr("Priority"), 'w-[10%] text-left'], [tr("Status"), 'w-[13%] text-left'], [tr("Action"), 'w-[19%] text-right rounded-tr-2xl'],
                      ].map(([h, cls]) => (
                        <th key={h} scope="col" className={`px-5 py-3 text-[11px] text-gray-600 font-semibold uppercase tracking-wider whitespace-nowrap ${cls}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {listTasks.map((t) => (
                      <tr key={t.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50/70 transition-colors">
                        <td className="px-5 py-3">
                          <button onClick={() => setViewing(t)} className="block max-w-full text-left">
                            <span className={`block truncate font-bold hover:text-green-700 ${t.status === 'cancelled' ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{taskTitle(t)}</span>
                            <span className="block truncate text-xs text-gray-500 mt-0.5">{taskLabel(t.task_type)}</span>
                          </button>
                          <div className="mt-1"><TaskLinks task={t} linked /></div>
                        </td>
                        <td className="px-5 py-3 whitespace-nowrap text-gray-600">
                          <span className="tabular-nums">{formatDay(t.assigned_date, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                          {t.scheduled_time && <span className="tabular-nums text-gray-500"> · {formatTime(t.scheduled_time)}</span>}
                          {isOverdue(t, today) && <span className="ml-2"><OverdueBadge /></span>}
                        </td>
                        <td className="px-5 py-3 truncate text-gray-700">
                          {t.worker_name || tr("Worker #{0}", t.worker_id)}
                          {t.worker_active === false && isOpen(t) && <span className="block text-[11px] text-amber-800">{tr("Deactivated")}</span>}
                        </td>
                        <td className="px-5 py-3"><PriorityBadge priority={t.priority} /></td>
                        <td className="px-5 py-3"><TaskStatusBadge status={t.status} plain /></td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center justify-end gap-2">
                            <button type="button" onClick={() => setViewing(t)}
                              className="inline-flex min-h-[36px] min-w-[92px] items-center justify-center rounded-lg border border-green-800/70 bg-white px-3 text-xs font-semibold text-green-900 hover:bg-green-50">
                              {tr("View")}
                            </button>
                            <Menu label={tr("More actions for task #{0}", t.id)}
                              buttonClassName="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                              trigger={<MoreVertical size={16} />}
                              items={[
                                { label: tr("Edit"), icon: <Pencil size={15} />, onSelect: () => openEdit(t) },
                                { label: tr("Reassign"), icon: <UserRound size={15} />, onSelect: () => openReassign(t),
                                  disabled: !isOpen(t), hint: isOpen(t) ? undefined : tr("Only open tasks can be reassigned") },
                                { label: tr("Delete"), icon: <Trash2 size={15} />, danger: true, onSelect: () => setDeleting(t) },
                              ]} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {!loading && !loadError && tasks.length > 0 && (view === 'list' || filtersActive) && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-gray-500">
            {view === 'list' && <span>{tr("Showing {0} of {1} tasks.", listTasks.length, tasks.length)}</span>}
            {filtersActive && (
              <button type="button" className="font-medium text-green-800 underline underline-offset-2 hover:text-green-900" onClick={clearFilters}>
                {tr("Clear filters")}
              </button>
            )}
          </div>
        )}

        {/* Tasks per worker, last 6 months (moved from the Dashboard) */}
        <WorkerPerformance />
      </div>

      <TaskDetailsDialog task={viewing} today={today} onClose={() => setViewing(null)}
        admin={{ onEdit: openEdit, onReassign: openReassign, onDelete: (t) => setDeleting(t) }} />

      {/* Create / edit */}
      <Dialog
        open={modalOpen}
        size="lg"
        title={editing ? tr("Edit Task #{0}", editing.id) : tr("New Task")}
        subtitle={editing ? tr("Assigned to {0}", editing.worker_name || `worker #${editing.worker_id}`) : tr("New tasks start as Pending; the worker updates progress.")}
        onClose={() => setModal(false)}
        onSubmit={handleSubmit}
        footer={
          <>
            <button type="button" onClick={() => setModal(false)} className={btnSecondary}>{tr("Cancel")}</button>
            <button type="submit" disabled={submitting} className={btnPrimary}>
              {submitting ? tr("Saving…") : editing ? tr("Save Changes") : tr("Create Task")}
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

          <FormSection step="A" title={tr("Task Information")}>
            <Field id="title" label={tr("Task title")} required error={err('title')} className="sm:col-span-2">
              <input id="title" type="text" maxLength={150} value={form.title} onChange={(e) => set({ title: e.target.value })}
                placeholder={tr("e.g. Sort Block A-3 fruit")} className={inputCls(err('title'))} />
            </Field>
            <Field id="task_type" label={tr("Task category")} required error={err('task_type')} hint={categoryHint} className="sm:col-span-2">
              <AppSelect id="task_type" value={form.task_type} onChange={(v) => set({ task_type: v })} error={!!err('task_type')}
                aria-describedby={`task_type-${err('task_type') ? 'error' : 'hint'}`}
                groups={[
                  { label: tr("Post-harvest"), options: POST_HARVEST_CATEGORIES.map((c) => ({ value: c.value, label: c.label })) },
                  ...(categoriesForForm.length > 0
                    ? [{ label: tr("Legacy"), options: categoriesForForm.map((c) => ({ value: c.value, label: c.label })) }]
                    : []),
                ]} />
            </Field>
            <Field id="details" label={tr("Instructions")} className="sm:col-span-2" hint={tr("Optional. Keep it short; workers read this on a phone.")}>
              <textarea id="details" rows={2} value={form.details} onChange={(e) => set({ details: e.target.value })}
                placeholder={tr("What should the worker do?")} className={`${inputCls()} resize-none`} />
            </Field>
          </FormSection>

          <FormSection step="B" title={tr("Assignment")}>
            <Field id="worker_id" label={tr("Assigned worker")} required error={err('worker_id')} className="sm:col-span-2">
              <SearchableSelect id="worker_id" value={form.worker_id} onChange={(v) => set({ worker_id: v })} error={!!err('worker_id')}
                placeholder={tr("Select a worker…")} searchPlaceholder={tr("Search workers")} noResultsText={tr("No workers match")}
                options={[
                  ...workers.map((w) => ({
                    value: String(w.id), label: `${w.full_name || w.username}${w.role === 'admin' ? ' (admin)' : ''}`, keywords: w.username,
                  })),
                  ...(editing && !workers.some((w) => String(w.id) === form.worker_id)
                    ? [{ value: String(editing.worker_id), label: tr("{0} (inactive)", editing.worker_name || `Worker #${editing.worker_id}`) }]
                    : []),
                ]} />
            </Field>
            <Field id="assigned_date" label={tr("Scheduled date")} required error={err('assigned_date')}
              hint={!editing && form.assigned_date && form.assigned_date < today ? tr("This date is in the past; the task will show as overdue.") : undefined}>
              <input id="assigned_date" type="date" value={form.assigned_date} onChange={(e) => set({ assigned_date: e.target.value })}
                className={inputCls(err('assigned_date'))} />
            </Field>
            <Field id="priority" label={tr("Priority")}>
              <AppSelect id="priority" value={form.priority} onChange={(v) => set({ priority: v })}
                options={PRIORITIES.map((p) => ({ value: p, label: trEnum(p).replace(/^\w/, (c) => c.toUpperCase()) }))} />
            </Field>
            <Field id="scheduled_time" label={tr("Start time")} hint={tr("Optional")}>
              <input id="scheduled_time" type="time" value={form.scheduled_time} onChange={(e) => set({ scheduled_time: e.target.value })}
                className={inputCls()} />
            </Field>
            <Field id="due_time" label={tr("Complete by")} error={err('due_time')}
              hint={tr("Optional. Without it, the task is due by the end of the day.")}>
              <input id="due_time" type="time" value={form.due_time} onChange={(e) => set({ due_time: e.target.value })}
                className={inputCls(err('due_time'))} />
            </Field>
            {editing && allowedStatuses.length > 1 && (
              <Field id="status" label={tr("Status")} hint={tr("Normally reported by the worker. Completed tasks cannot be reopened.")}>
                <AppSelect id="status" value={form.status} onChange={(v) => set({ status: v as TaskStatus })}
                  options={allowedStatuses.map((s) => ({ value: s, label: TASK_STATUS_META[s].label }))} />
              </Field>
            )}
          </FormSection>

          <FormSection step="C" title={tr("Related Records (optional)")}>
            <Field id="harvest_id" label={tr("Harvest batch")}>
              <SearchableSelect id="harvest_id" value={form.harvest_id}
                onChange={(v) => {
                  // Keep a linked transport only if it belongs to the newly chosen batch
                  const keep = transports.find((t) => String(t.id) === form.transport_id)
                  set({ harvest_id: v, transport_id: keep && (!v || keep.harvest_id === Number(v)) ? form.transport_id : '' })
                }}
                emptyOptionLabel={tr("No batch")} placeholder={tr("No batch")}
                searchPlaceholder={tr("Search batch number or field")} noResultsText={tr("No batches match")}
                options={harvests.map((h) => ({ value: String(h.id), label: h.batch_number, keywords: h.field_name, description: h.field_name }))} />
            </Field>
            <Field id="transport_id" label={tr("Pickup or delivery")}>
              <SearchableSelect id="transport_id" value={form.transport_id} onChange={(v) => set({ transport_id: v })}
                emptyOptionLabel={tr("None")} placeholder={tr("None")}
                searchPlaceholder={tr("Search buyer, destination or batch")} noResultsText={tr("No arrangements match")}
                options={transportChoices.map((t) => ({
                  value: String(t.id),
                  label: t.arrangement_type === 'buyer_pickup' ? tr("Pickup: {0}", t.buyer_name || tr("Buyer")) : tr("Delivery: {0}", t.destination),
                  keywords: `${t.batch_number ?? ''} ${t.buyer_name ?? ''} ${t.destination}`,
                  description: `${t.batch_number ?? tr("No batch")} · ${formatDay(t.scheduled_date, { day: 'numeric', month: 'short' })} · ${transportStatusMeta(t.status).label}`,
                }))} />
            </Field>
            <p className="sm:col-span-2 -mt-2 text-xs text-gray-500">
              {tr("For reference only. Completing the task does not change the batch's grading or the pickup or delivery status.")}
            </p>
          </FormSection>
        </div>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        title={tr("Delete this task?")}
        body={deleting && (
          <>
            <p className="mb-3 rounded-lg bg-gray-50 border border-gray-200 px-3 py-2 text-gray-800">
              <span className="font-medium">{taskTitle(deleting)}</span>
              <span className="text-gray-600"> · {formatDay(deleting.assigned_date)} · {deleting.worker_name || tr("Worker #{0}", deleting.worker_id)}</span>
            </p>
            {tr("The task is removed permanently and disappears from the worker’s schedule. To keep a record, set its status to Cancelled instead.")}
          </>
        )}
        confirmLabel={tr("Delete")}
        danger
        busy={busy}
        onConfirm={confirmDelete}
        onClose={() => setDeleting(null)}
      />

      <Dialog
        open={reassigning !== null}
        title={tr("Reassign Task")}
        subtitle={reassigning ? `${taskTitle(reassigning)} · ${tr("now with {0}", reassigning.worker_name ?? '')}` : undefined}
        onClose={() => setReassigning(null)}
        footer={
          <>
            <button type="button" onClick={() => setReassigning(null)} className={btnSecondary}>{tr("Cancel")}</button>
            <button type="button" onClick={confirmReassign} disabled={busy || !reassignTo} className={btnPrimary}>
              {busy ? tr("Saving…") : tr("Reassign")}
            </button>
          </>
        }
      >
        <Field id="reassign_to" label={tr("New worker")} hint={tr("The task keeps its status and history; only the assignee changes.")}>
          <SearchableSelect id="reassign_to" value={reassignTo} onChange={setReassignTo}
            placeholder={tr("Select a worker…")} searchPlaceholder={tr("Search workers")} noResultsText={tr("No workers match")}
            options={workers.filter((w) => w.id !== reassigning?.worker_id).map((w) => ({
              value: String(w.id), label: `${w.full_name || w.username}${w.role === 'admin' ? ' (admin)' : ''}`, keywords: w.username,
            }))} />
        </Field>
      </Dialog>

      {toast && <Toast msg={toast.msg} type={toast.type} />}
    </AdminLayout>
  )
}

function FilterSelect({ label, value, onChange, options, width }: {
  label: string; value: string; onChange: (v: string) => void; options: [string, string][]; width: string
}) {
  return (
    <AppSelect size="sm" aria-label={label} value={value} onChange={onChange} highlighted={value !== 'all'}
      triggerClassName={width} options={options.map(([v, l]) => ({ value: v, label: l }))} />
  )
}
