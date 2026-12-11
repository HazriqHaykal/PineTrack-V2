import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, CalendarX2, CheckCircle2, List, PackageOpen } from 'lucide-react'
import WorkerLayout from '../../components/layout/WorkerLayout'
import { ErrorNote, EmptyState, GreenHeader, ICON_STROKE, PillTabs, pillPrimary, pillSecondary, roundCard } from '../../components/worker/ui'
import {
  OverdueBadge, PriorityBadge, TaskStatusBadge, byDateTime, formatDay, formatTime, isOpen, isOverdue, taskLabel, taskTitle,
} from '../../components/schedule/taskMeta'
import MonthCalendar from '../../components/schedule/MonthCalendar'
import TaskDetailsDialog, { TaskLinks } from '../../components/schedule/TaskDetailsDialog'
import CompleteTaskDialog from '../../components/schedule/CompleteTaskDialog'
import { useFarmToday } from '../../hooks/useFarmToday'
import { authService } from '../../services/auth'
import { apiClient, apiErrorMessage } from '../../services/api'
import { Schedule } from '../../types'

import { tr } from '../../i18n'

/**
 * My Tasks: the worker's single task page (My Schedule was merged into it).
 * Tabs Today / Upcoming / Done with counts; overdue work heads the Today tab.
 * A Calendar button switches to the month view on the same page.
 */

/** Page where the work for each task type is recorded */
const TYPE_PATH: Record<string, string> = {
  harvest:               '/harvest-entry',
  sorting_grading:       '/harvest-entry',
  transport:             '/transport-update',
  pickup_preparation:    '/transport-update',
  transport_preparation: '/transport-update',
  waste_handling:        '/waste-submit',
}

const card = roundCard

type Tab = 'today' | 'upcoming' | 'done'

function greetingFor(hour: number) {
  return tr(hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening')
}

/** Newest first, for the Done tab */
const newestFirst = (a: Schedule, b: Schedule) => -byDateTime(a, b)

export default function WorkerDashboard() {
  const navigate = useNavigate()
  const { today } = useFarmToday()
  const user = authService.getUser()
  const [tasks, setTasks] = useState<Schedule[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('today')
  const [calendar, setCalendar] = useState(false)
  const [month, setMonth] = useState(() => today.slice(0, 7))
  const [selectedDay, setSelectedDay] = useState(today)
  const [viewing, setViewing] = useState<Schedule | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [completing, setCompleting] = useState<Schedule | null>(null)
  const [doneMsg, setDoneMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      // Only tasks assigned to the signed-in worker are returned
      const data = await apiClient.getMySchedule()
      setTasks(data.schedules.filter((t) => t.status !== 'cancelled'))
      setError('')
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not load your tasks.")))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load, today])

  // Start (when pending), then open the page where the work is recorded. Opening records nothing by itself.
  const startTask = async (task: Schedule) => {
    if (task.status === 'pending') {
      setBusyId(task.id)
      try {
        await apiClient.startTask(task.id)
        setViewing(null)
        await load()
      } catch (err) {
        setError(apiErrorMessage(err, tr("Could not update the task.")))
        return
      } finally {
        setBusyId(null)
      }
    }
    const path = TYPE_PATH[task.task_type]
    if (path) navigate(path)
  }
  const complete = (task: Schedule) => { setViewing(null); setCompleting(task) }
  const completed = (task: Schedule) => {
    setCompleting(null)
    setDoneMsg(tr("{0} marked completed", taskTitle(task)))
    window.setTimeout(() => setDoneMsg(null), 4000)
    load()
  }

  // Overdue first (server rule: Asia/Kuala_Lumpur, honouring complete-by times), then today's open work
  const overdue = tasks.filter((t) => isOverdue(t, today)).sort(byDateTime)
  const todays = tasks.filter((t) => t.assigned_date === today && isOpen(t) && !isOverdue(t, today)).sort(byDateTime)
  const upcoming = tasks.filter((t) => isOpen(t) && t.assigned_date > today && !isOverdue(t, today)).sort(byDateTime)
  const done = tasks.filter((t) => t.status === 'completed').sort(newestFirst)
  const openToday = overdue.length + todays.length
  const dayTasks = tasks.filter((t) => t.assigned_date === selectedDay).sort(byDateTime)
  const name = user?.full_name || user?.username || tr("Worker")

  /** "Today", or the day for other dates */
  const dayText = (d: string) => (d === today ? tr("Today") : formatDay(d, { weekday: 'short', day: 'numeric', month: 'short' }))

  const taskCard = (task: Schedule) => {
    const isDone = task.status === 'completed'
    const late = isOverdue(task, today)
    const path = TYPE_PATH[task.task_type]
    const title = taskTitle(task)
    const type = taskLabel(task.task_type)
    return (
      <li key={task.id} className={`${card} p-4 ${isDone ? 'opacity-70' : ''}`}>
        <button type="button" onClick={() => setViewing(task)}
          className="block w-full text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600">
          <div className="flex items-start justify-between gap-3">
            <p className={`text-base font-bold leading-snug ${isDone ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{title}</p>
            <p className={`shrink-0 text-right text-xs tabular-nums ${late ? 'font-semibold text-red-700' : 'text-gray-500'}`}>
              {dayText(task.assigned_date)}
              {(task.scheduled_time || task.due_time) && (
                <span className="block">
                  {task.scheduled_time && formatTime(task.scheduled_time)}
                  {task.due_time && `${task.scheduled_time ? ' · ' : ''}${tr("by {0}", formatTime(task.due_time))}`}
                </span>
              )}
            </p>
          </div>
          {title !== type && <p className="text-xs text-gray-500">{type}</p>}
          {task.details && <p className="mt-1 text-sm text-gray-700 line-clamp-2 break-words">{task.details}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {late && <OverdueBadge />}
            <PriorityBadge priority={task.priority} />
            {task.status !== 'pending' && <TaskStatusBadge status={task.status} />}
          </div>
        </button>
        <div className="mt-1.5"><TaskLinks task={task} /></div>

        {!isDone && (
          <div className="mt-3 flex gap-2">
            {(task.status === 'pending' || path) && (
              <button onClick={() => startTask(task)} disabled={busyId === task.id} className={pillSecondary}>
                {task.status === 'pending' ? tr("Start") : tr("Open")}
              </button>
            )}
            <button onClick={() => complete(task)} disabled={busyId === task.id} className={`${pillPrimary} flex-1 text-sm`}>
              {busyId === task.id ? tr("Saving…") : tr("Mark as completed")}
            </button>
          </div>
        )}
      </li>
    )
  }

  const listed = tab === 'today' ? [...overdue, ...todays] : tab === 'upcoming' ? upcoming : done

  return (
    <WorkerLayout>
      {/* Greeting: continues the green top bar on phones and tablets */}
      <GreenHeader title={`${greetingFor(new Date().getHours())}, ${name}`}>
            {formatDay(today, { weekday: 'long', day: 'numeric', month: 'long' })}
            {' · '}
            {loading ? tr("Checking your tasks…")
              : openToday === 0 ? tr("Nothing left to do today")
              : openToday === 1 ? tr("1 task to do") : tr("{0} tasks to do", openToday)}
      </GreenHeader>

      <div className="mx-auto w-full max-w-3xl px-4 sm:px-6 py-5 space-y-5">
        {/* Heading and Calendar */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-gray-900">{calendar ? tr("Calendar") : tr("My tasks")}</h2>
            <button type="button" onClick={() => setCalendar((c) => !c)} aria-pressed={calendar}
              className={`${pillSecondary} h-10 min-h-0`}>
              {calendar
                ? <><List size={15} strokeWidth={ICON_STROKE} /> {tr("List")}</>
                : <><CalendarDays size={15} strokeWidth={ICON_STROKE} /> {tr("Calendar")}</>}
            </button>
          </div>

          {!calendar && (
            <PillTabs<Tab> label={tr("Which tasks")} value={tab} onChange={setTab} options={[
              { value: 'today', label: tr("Today"), count: loading ? 0 : openToday },
              { value: 'upcoming', label: tr("Upcoming"), count: loading ? 0 : upcoming.length },
              { value: 'done', label: tr("Done"), count: loading ? 0 : done.length },
            ]} />
          )}
        </div>

        {error && <ErrorNote>{error}</ErrorNote>}

        {loading ? (
          <p className="py-8 text-center text-sm text-gray-500">{tr("Loading tasks…")}</p>
        ) : calendar ? (
          <div className="space-y-4">
            <div className={`${card} p-3`}>
              <MonthCalendar compact tasks={tasks} today={today} month={month} onMonthChange={setMonth}
                selected={selectedDay} onSelect={setSelectedDay} />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-600 mb-2">
                {selectedDay === today ? tr("Today") : formatDay(selectedDay, { weekday: 'long', day: 'numeric', month: 'short' })}
              </p>
              {dayTasks.length === 0
                ? <p className={`${card} p-6 text-center text-sm text-gray-500`}>{tr("No tasks on this day.")}</p>
                : <ul className="space-y-3">{dayTasks.map(taskCard)}</ul>}
            </div>
          </div>
        ) : listed.length === 0 ? (
          <EmptyState icon={tab === 'today' ? PackageOpen : tab === 'done' ? CheckCircle2 : CalendarX2}
            title={tab === 'today' ? tr("No tasks for today") : tab === 'upcoming' ? tr("No upcoming tasks") : tr("No completed tasks yet")}
            body={tr("Tasks your supervisor assigns to you will appear here.")}
            action={tab === 'today' ? (
              <button onClick={() => setTab('upcoming')} className="text-sm font-medium text-green-800 hover:underline">{tr("See upcoming tasks")}</button>
            ) : undefined} />
        ) : (
          <ul className="space-y-3">{listed.map(taskCard)}</ul>
        )}
      </div>

      <TaskDetailsDialog task={viewing} today={today} onClose={() => setViewing(null)}
        worker={{ onStart: startTask, onComplete: complete }} busy={viewing ? busyId === viewing.id : false} />

      <CompleteTaskDialog task={completing} onClose={() => setCompleting(null)} onDone={completed} />

      {/* Above the fixed bottom navigation on phones */}
      {doneMsg && (
        <div role="status" className="fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom))] xl:bottom-6 left-1/2 -translate-x-1/2 z-[60] rounded-xl bg-gray-900 px-4 py-3 text-sm text-white shadow-lg">
          {doneMsg}
        </div>
      )}
    </WorkerLayout>
  )
}
