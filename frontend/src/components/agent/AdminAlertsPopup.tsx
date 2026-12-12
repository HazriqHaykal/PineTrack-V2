import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, ChevronRight } from 'lucide-react'
import { Dialog, btnSecondary } from '../ui/Dialog'
import { apiClient, apiErrorMessage } from '../../services/api'
import { authService } from '../../services/auth'
import { AdminAlertKey, AdminAlerts } from '../../types'
import { describeAlert } from './alertText'
import { tr } from '../../i18n'

/**
 * High-priority post-harvest alerts, shown when the admin lands on the Dashboard
 * (login goes there too). Built from the agent's rule-based checks on the server,
 * so it is fast and needs no Gemini key. Never shown to workers.
 *
 * - View opens the related page and does not dismiss the alert.
 * - Dismiss hides it for this admin until its figures get worse or a new problem appears.
 * - Esc or the close button only closes the pop-up for this visit.
 */

const MAX_SHOWN = 3

export default function AdminAlertsPopup() {
  const navigate = useNavigate()
  const [data, setData] = useState<AdminAlerts | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<AdminAlertKey | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    // Workers never ask (the server refuses them too)
    if (!authService.isAdmin()) return
    let active = true
    apiClient.getAdminAlerts()
      .then((d) => { if (active) { setData(d); setOpen(d.total > 0) } })
      .catch(() => { /* No pop-up when the alerts cannot be loaded; the Dashboard still works */ })
    return () => { active = false }
  }, [])

  if (!data || !open || data.total === 0) return null

  const close = () => setOpen(false)
  const dismiss = async (key: AdminAlertKey) => {
    setBusy(key)
    setError('')
    try {
      const next = await apiClient.dismissAdminAlert(key)
      setData(next)
      if (next.total === 0) setOpen(false)
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not dismiss the alert. Please try again.")))
    } finally {
      setBusy(null)
    }
  }
  const view = (path: string) => { setOpen(false); navigate(path) }

  return (
    <Dialog open onClose={close} size="sm" title={tr("Needs attention")}
      subtitle={tr("High-priority post-harvest alerts")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {data.total > MAX_SHOWN ? (
            <Link to="/admin/ai-insights" onClick={close}
              className="inline-flex items-center gap-0.5 text-sm font-medium text-green-800 hover:underline">
              {tr("See all {0} in PineTrack Agent", data.total)} <ChevronRight size={15} />
            </Link>
          ) : <span />}
          <button type="button" onClick={close} className={`${btnSecondary} min-h-[44px]`}>{tr("Close")}</button>
        </div>
      }>
      <ul className="space-y-3">
        {data.alerts.slice(0, MAX_SHOWN).map((a) => {
          const { title, reason, path } = describeAlert(a)
          return (
            <li key={a.key} className="rounded-xl border border-gray-200 bg-white p-3.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle size={17} strokeWidth={1.75} className="mt-0.5 shrink-0 text-red-600" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-gray-900">{title}</p>
                  <p className="mt-0.5 text-sm text-gray-600">{reason}</p>
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => view(path)}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg bg-green-700 px-3 text-sm font-semibold text-white hover:bg-green-800">
                  {tr("View")}
                </button>
                <button type="button" onClick={() => dismiss(a.key)} disabled={busy !== null}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
                  {busy === a.key ? tr("Dismissing…") : tr("Dismiss")}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </Dialog>
  )
}
