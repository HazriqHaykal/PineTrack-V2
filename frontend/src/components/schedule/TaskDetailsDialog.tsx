import React from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Package, Pencil, PlayCircle, Trash2, Truck, UserRound } from 'lucide-react'
import { Dialog, btnPrimary, btnSecondary } from '../ui/Dialog'
import { Schedule } from '../../types'
import {
  OverdueBadge, PriorityBadge, TaskStatusBadge, formatDay, formatTime, isOverdue, taskLabel, taskTitle,
} from './taskMeta'

import { tr, locale } from '../../i18n'
const fmtStamp = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' }) : null

/**
 * Linked batch and transport. Admins get links; workers see the label only,
 * since they may not have access to records created by others.
 */
export function TaskLinks({ task, linked }: { task: Schedule; linked?: boolean }) {
  if (!task.harvest_id && !task.transport_id) return null
  const item = (icon: React.ElementType, label: string, to: string) => {
    const Icon = icon
    const body = <><Icon size={13} strokeWidth={1.75} className="shrink-0" /><span className="truncate">{label}</span></>
    return linked
      ? <Link to={to} className="inline-flex max-w-full items-center gap-1 text-green-800 hover:underline">{body}</Link>
      : <span className="inline-flex max-w-full items-center gap-1 text-gray-700">{body}</span>
  }
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {task.harvest_id != null && item(Package, task.batch_number ?? tr("Batch #{0}", task.harvest_id), `/harvest/${task.harvest_id}`)}
      {task.transport_id != null && item(Truck, task.transport_label ?? tr("Transport #{0}", task.transport_id), `/transport/${task.transport_id}`)}
    </span>
  )
}

/**
 * One task, with only the actions the current user can take.
 * Admins: edit, reassign, delete (the worker reports progress, so no Start here).
 * The assigned worker: start (optional) and complete.
 */
export default function TaskDetailsDialog({ task, today, onClose, admin, worker, busy }: {
  task: Schedule | null
  today: string
  onClose: () => void
  admin?: { onEdit: (t: Schedule) => void; onReassign: (t: Schedule) => void; onDelete: (t: Schedule) => void }
  worker?: { onStart: (t: Schedule) => void; onComplete: (t: Schedule) => void }
  busy?: boolean
}) {
  if (!task) return null
  const overdue = isOverdue(task, today)
  const open = task.status === 'pending' || task.status === 'in_progress'
  const muted = (s: string) => <span className="font-normal text-gray-500">{s}</span>

  const facts: [string, React.ReactNode][] = [
    [tr("Category"), taskLabel(task.task_type)],
    [tr("Assigned worker"), <>{task.worker_name || tr("Worker #{0}", task.worker_id)}
      {task.worker_active === false && <span className="block text-xs font-normal text-amber-800">{tr("Account deactivated; reassign this task")}</span>}</>],
    [tr("Scheduled"), <>{formatDay(task.assigned_date)}{task.scheduled_time && <span className="tabular-nums"> · {formatTime(task.scheduled_time)}</span>}</>],
    [tr("Complete by"), task.due_time ? <span className="tabular-nums">{formatTime(task.due_time)}</span> : muted(tr("End of the scheduled day"))],
    [tr("Priority"), <PriorityBadge priority={task.priority} />],
    [tr("Status"), <span className="inline-flex flex-wrap items-center gap-1.5"><TaskStatusBadge status={task.status} />{overdue && <OverdueBadge />}</span>],
  ]
  if (task.harvest_id || task.transport_id) facts.push([tr("Linked records"), <TaskLinks task={task} linked={!!admin} />])

  // Only times the server actually recorded; older tasks show none rather than a guess
  const timeline: [string, string | null, string?][] = [
    [tr("Created"), fmtStamp(task.created_at), task.created_by_name ? tr("by {0}", task.created_by_name) : undefined],
    [tr("Started"), fmtStamp(task.started_at)],
    [tr("Completed"), fmtStamp(task.completed_at), task.completed_by_name ? tr("by {0}", task.completed_by_name) : undefined],
  ]

  let footer: React.ReactNode = <button type="button" onClick={onClose} className={btnSecondary}>{tr("Close")}</button>
  if (admin) {
    footer = (
      <>
        <button type="button" onClick={() => admin.onDelete(task)}
          className="mr-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium text-red-700 hover:bg-red-50">
          <Trash2 size={15} strokeWidth={1.75} /> {tr("Delete")}
        </button>
        {open && (
          <button type="button" onClick={() => admin.onReassign(task)} className={`${btnSecondary} inline-flex items-center gap-1.5`}>
            <UserRound size={15} strokeWidth={1.75} /> {tr("Reassign")}
          </button>
        )}
        <button type="button" onClick={() => admin.onEdit(task)} className={`${btnPrimary} inline-flex items-center gap-1.5`}>
          <Pencil size={15} strokeWidth={1.75} /> {tr("Edit Task")}
        </button>
      </>
    )
  } else if (worker && open) {
    footer = (
      <>
        {task.status === 'pending' && (
          <button type="button" disabled={busy} onClick={() => worker.onStart(task)} className={`${btnSecondary} inline-flex items-center gap-1.5`}>
            <PlayCircle size={15} strokeWidth={1.75} /> {tr("Start Task")}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => worker.onComplete(task)} className={`${btnPrimary} inline-flex items-center gap-1.5`}>
          <CheckCircle2 size={15} strokeWidth={1.75} /> {tr("Mark as Completed")}
        </button>
      </>
    )
  }

  return (
    <Dialog open title={taskTitle(task)} subtitle={tr("Task #{0}", task.id)} onClose={onClose} footer={footer}>
      <div className="space-y-5">
        <div>
          <p className="text-xs text-gray-500">{tr("Instructions")}</p>
          {task.details
            ? <p className="mt-1 text-sm text-gray-900 whitespace-pre-wrap break-words">{task.details}</p>
            : <p className="mt-1 text-sm text-gray-500">{tr("No instructions.")}</p>}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {facts.map(([name, value]) => (
            <div key={name} className="min-w-0">
              <dt className="text-xs text-gray-500">{name}</dt>
              <dd className="mt-0.5 text-sm font-medium text-gray-900">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="rounded-lg border border-gray-200 px-3 py-2.5">
          <p className="text-xs font-semibold text-gray-700 mb-1.5">{tr("Progress")}</p>
          <ol className="space-y-1 text-sm">
            {timeline.map(([name, when, who]) => (
              <li key={name} className="flex flex-wrap gap-x-2">
                <span className="w-24 shrink-0 text-gray-500">{name}</span>
                {when ? <span className="text-gray-900 tabular-nums">{when}{who && <span className="text-gray-500"> {who}</span>}</span>
                  : <span className="text-gray-400">—</span>}
              </li>
            ))}
          </ol>
          {task.status === 'completed' && !task.completed_at && (
            <p className="mt-1.5 text-xs text-gray-500">{tr("Completed before completion times were recorded.")}</p>
          )}
          {task.completion_notes && (
            <p className="mt-2 rounded-md bg-gray-50 px-2.5 py-2 text-sm text-gray-800 whitespace-pre-wrap break-words">{task.completion_notes}</p>
          )}
        </div>
        {(task.harvest_id || task.transport_id) && (
          <p className="text-xs text-gray-500">{tr("Completing this task does not change the linked batch or transport.")}</p>
        )}
      </div>
    </Dialog>
  )
}
