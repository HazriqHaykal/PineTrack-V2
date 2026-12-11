import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, Loader2, Truck } from 'lucide-react'
import WorkerLayout from '../../components/layout/WorkerLayout'
import { EmptyState, ErrorNote, GreenHeader, PillTabs, pillPrimary, pillSecondary, roundCard } from '../../components/worker/ui'
import {
  StatusAction, counterparty, isPickup, nextAction, sideActions, statusMeta,
} from '../../components/transport/TransportStatus'
import ConfirmCollectionDialog from '../../components/transport/ConfirmCollectionDialog'
import { addDays, formatDay } from '../../components/schedule/taskMeta'
import { useFarmToday } from '../../hooks/useFarmToday'
import { apiClient, apiErrorMessage } from '../../services/api'
import { Transport } from '../../types'

import { tr } from '../../i18n'

/**
 * Worker collections and deliveries, as in the worker UI mock: two tabs
 * (To do / Completed) and one card per record with its next step as a big
 * button. Full details stay one tap away on the record's own page.
 */

type Status = Transport['status']
type Tab = 'todo' | 'completed'

/** Worker wording for the forward step of each workflow */
const ACTION_LABEL: Partial<Record<Status, string>> = {
  pending: tr("Start delivery"),
  in_transit: tr("Mark delivered"),
}

const kg = (n?: number | null) => (n != null ? `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg` : null)
const isOpen = (t: Transport) => ['pending', 'ready', 'in_transit'].includes(t.status)


export default function TransportUpdate() {
  const { today } = useFarmToday()
  const [transports, setTransports] = useState<Transport[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [updating, setUpdating] = useState<number | null>(null)
  const [tab, setTab] = useState<Tab>('todo')
  const [collecting, setCollecting] = useState<Transport | null>(null)

  const load = async () => {
    try {
      // Only collections and deliveries this worker scheduled or is assigned to
      const data = await apiClient.listTransports()
      setTransports(data.items)
      setError('')
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not load your collections and deliveries.")))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const run = async (t: Transport, action: StatusAction) => {
    if (action.collect) return setCollecting(t)
    setUpdating(t.id)
    try {
      await apiClient.updateTransportStatus(t.id, action.to)
      await load()
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not update the record.")))
    } finally {
      setUpdating(null)
    }
  }

  // Records that need action first, then by date; finished ones newest first
  const order: Record<Status, number> = { in_transit: 0, ready: 1, pending: 2, collected: 3, delivered: 3, cancelled: 4 }
  const todo = transports.filter(isOpen)
    .sort((a, b) => order[a.status] - order[b.status] || a.scheduled_date.localeCompare(b.scheduled_date))
  const completed = transports.filter((t) => !isOpen(t))
    .sort((a, b) => order[a.status] - order[b.status] || b.scheduled_date.localeCompare(a.scheduled_date))
  const listed = tab === 'todo' ? todo : completed

  const dayText = (d: string) =>
    d === today ? tr("Today") : d === addDays(today, 1) ? tr("Tomorrow") : formatDay(d, { weekday: 'short', day: 'numeric', month: 'short' })

  return (
    <WorkerLayout>
      <GreenHeader title={tr("Collections and deliveries")}>{tr("Buyer pickups and farm deliveries")}</GreenHeader>

      <div className="mx-auto w-full max-w-3xl px-4 sm:px-6 py-5 space-y-4">
        <PillTabs<Tab> label={tr("Which records")} value={tab} onChange={setTab} options={[
          { value: 'todo', label: tr("To do"), count: loading ? 0 : todo.length },
          { value: 'completed', label: tr("Completed"), count: loading ? 0 : completed.length },
        ]} />

        {error && <ErrorNote>{error}</ErrorNote>}

        {loading ? (
          <p className="py-8 text-center text-sm text-gray-500">{tr("Loading…")}</p>
        ) : transports.length === 0 ? (
          <EmptyState icon={Truck} title={tr("Nothing assigned to you")}
            body={tr("Buyer pickups and deliveries your supervisor assigns to you will appear here.")} />
        ) : listed.length === 0 ? (
          <EmptyState icon={Truck} title={tab === 'todo' ? tr("Nothing left to do") : tr("Nothing completed yet")} />
        ) : (
          <ul className="space-y-3">
            {listed.map((t) => {
              const pickup = isPickup(t)
              const next = nextAction(t)
              const extra = sideActions(t, false)
              const quantity = kg(t.status === 'collected' ? t.actual_quantity_kg : t.cargo_weight_kg)
              const busy = updating === t.id
              return (
                <li key={t.id} className={`${roundCard} p-4 ${t.status === 'cancelled' ? 'opacity-70' : ''}`}>
                  <Link to={`/transport/${t.id}`} aria-label={tr("{0}: view full details", counterparty(t))}
                    className="group block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 text-base font-bold text-gray-900 line-clamp-2 break-words">{counterparty(t)}</p>
                      <span className="flex shrink-0 items-center gap-0.5 text-xs text-gray-600">
                        {statusMeta(t.status).label}
                        <ChevronRight size={14} className="text-gray-400 group-hover:text-gray-700" />
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-gray-600 tabular-nums">
                      {[
                        pickup ? tr("Buyer pickup") : tr("Farm delivery"),
                        dayText(t.scheduled_date),
                        quantity,
                        t.batch_number,
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </Link>

                  {(next || extra.length > 0) && (
                    <div className="mt-3 space-y-2">
                      {next && (
                        <button onClick={() => run(t, next)} disabled={busy} className={`${pillPrimary} w-full`}>
                          {busy ? <><Loader2 size={16} className="animate-spin" /> {tr("Updating…")}</>
                            : pickup ? tr("Confirm collection") : ACTION_LABEL[t.status] ?? next.label}
                        </button>
                      )}
                      {extra.map((a) => (
                        <button key={a.to} onClick={() => run(t, a)} disabled={busy} className={`${pillSecondary} w-full`}>
                          {a.label}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <ConfirmCollectionDialog transport={collecting} onClose={() => setCollecting(null)}
        onDone={() => { setCollecting(null); load() }} />
    </WorkerLayout>
  )
}
