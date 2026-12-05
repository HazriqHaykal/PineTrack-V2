import React, { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Dialog, btnPrimary, btnSecondary } from '../ui/Dialog'
import { apiClient, apiErrorMessage } from '../../services/api'
import { Schedule } from '../../types'
import { taskTitle } from './taskMeta'

import { tr } from '../../i18n'
/** Quick notes a worker can tap instead of typing */
const SUGGESTIONS = [tr("Completed as planned"), tr("Completed, see remarks"), tr("Partly done, needs follow-up")]

/**
 * Mark a task completed, straight from Pending or after starting it. Notes are
 * optional; the server records the time and who completed it. Linked batches
 * and transports are not changed.
 */
export default function CompleteTaskDialog({ task, onClose, onDone }: {
  task: Schedule | null
  onClose: () => void
  onDone: (t: Schedule) => void
}) {
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { setNotes(''); setError(null) }, [task])
  if (!task) return null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onDone(await apiClient.completeTask(task.id, notes.trim() || undefined))
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not complete the task.")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open title={tr("Mark as Completed")} subtitle={taskTitle(task)} onClose={onClose} onSubmit={submit}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnSecondary}>{tr("Cancel")}</button>
          <button type="submit" disabled={busy} className={btnPrimary}>{busy ? tr("Saving…") : tr("Mark as Completed")}</button>
        </>
      }>
      <div className="space-y-3">
        {error && (
          <p role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />{error}
          </p>
        )}
        <label htmlFor="completion-notes" className="block text-sm font-medium text-gray-800">
          {tr("Completion notes")} <span className="font-normal text-gray-500">{tr("(optional)")}</span>
        </label>
        <textarea id="completion-notes" rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder={tr("e.g. Sorting completed, 12 crates packed")}
          className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-base sm:text-sm text-gray-900 resize-none focus:outline-none focus:ring-2 focus:ring-green-600" />
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" onClick={() => setNotes(s)}
              className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
              {s}
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500">{tr("The time is recorded automatically. Completed tasks cannot be reopened.")}</p>
      </div>
    </Dialog>
  )
}
