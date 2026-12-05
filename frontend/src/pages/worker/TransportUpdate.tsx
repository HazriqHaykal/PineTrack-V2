import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, ChevronDown, ChevronRight, Loader2, MapPin, Package, Phone, Store, Truck, User } from 'lucide-react'
import WorkerLayout from '../../components/layout/WorkerLayout'
import { EmptyState, ErrorNote, ICON_STROKE, StatTile, WorkerPage, cardCls, primaryBtn, secondaryBtn } from '../../components/worker/ui'
import {
  ArrangementBadge, StatusAction, TransportStatusBadge, counterparty, isPickup, nextAction, sideActions,
} from '../../components/transport/TransportStatus'
import ConfirmCollectionDialog from '../../components/transport/ConfirmCollectionDialog'
import { formatDay } from '../../components/schedule/taskMeta'
import { apiClient, apiErrorMessage } from '../../services/api'
import { Transport } from '../../types'

import { tr } from '../../i18n'
type Status = Transport['status']
type Filter = 'all' | 'pickups' | 'deliveries' | 'done'

/** Worker wording for the forward step of each workflow */
const ACTION_LABEL: Partial<Record<Status, string>> = {
  pending: tr("Dispatch Now"),
  in_transit: tr("Mark Delivered"),
}

const kg = (n?: number | null) => (n != null ? `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg` : '—')
const day = (d: string) => formatDay(d, { day: 'numeric', month: 'short', year: 'numeric' })
const isOpen = (t: Transport) => ['pending', 'ready', 'in_transit'].includes(t.status)

export default function TransportUpdate() {
  const [transports, setTransports] = useState<Transport[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [updating, setUpdating] = useState<number | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [collecting, setCollecting] = useState<Transport | null>(null)

  const load = async () => {
    try {
      // Only collections and deliveries this worker scheduled or is assigned to
      const data = await apiClient.listTransports()
      setTransports(data.items)
      setError('')
      return data.items
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not load your collections and deliveries.")))
      return []
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    // Open the first record that still needs action
    load().then(items => {
      const next = items.find(t => nextAction(t))
      if (next) setExpandedId(next.id)
    })
  }, [])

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

  const pickups = transports.filter(isPickup)
  const deliveries = transports.filter(t => !isPickup(t))
  const tiles: { key: Filter; label: string; dot: string; value: number }[] = [
    { key: 'pickups', label: tr("Pickups to collect"), dot: 'bg-amber-500', value: pickups.filter(isOpen).length },
    { key: 'deliveries', label: tr("Deliveries open"), dot: 'bg-blue-500', value: deliveries.filter(isOpen).length },
    { key: 'done', label: tr("Completed"), dot: 'bg-green-600', value: transports.filter(t => t.status === 'collected' || t.status === 'delivered').length },
  ]
  const matches = (t: Transport) =>
    filter === 'all' ? true
    : filter === 'pickups' ? isPickup(t) && isOpen(t)
    : filter === 'deliveries' ? !isPickup(t) && isOpen(t)
    : t.status === 'collected' || t.status === 'delivered'
  // Records that need action first, then by date
  const order: Record<Status, number> = { in_transit: 0, ready: 1, pending: 2, collected: 3, delivered: 3, cancelled: 4 }
  const listed = transports
    .filter(matches)
    .sort((a, b) => order[a.status] - order[b.status] || a.scheduled_date.localeCompare(b.scheduled_date))

  const toggleFilter = (f: Filter) => setFilter(cur => (cur === f ? 'all' : f))

  return (
    <WorkerLayout>
      <WorkerPage title={tr("Collections & Deliveries")} subtitle={tr("Buyer pickups and deliveries assigned to you")}>

        <div className="grid grid-cols-3 gap-3">
          {tiles.map(s => (
            <StatTile key={s.key} label={s.label} dot={s.dot}
              value={loading ? '—' : s.value} active={filter === s.key} onClick={() => toggleFilter(s.key)} />
          ))}
        </div>
        {filter !== 'all' && (
          <p className="-mt-2 text-sm text-gray-600">
            {tr("Filtered ·")}{' '}
            <button onClick={() => setFilter('all')} className="font-medium text-green-800 hover:underline">{tr("Show all")}</button>
          </p>
        )}

        {error && <ErrorNote>{error}</ErrorNote>}

        {loading ? (
          <p className="py-8 text-center text-sm text-gray-500">{tr("Loading…")}</p>
        ) : transports.length === 0 ? (
          <EmptyState icon={Truck} title={tr("Nothing assigned to you")}
            body={tr("Buyer pickups and deliveries your supervisor assigns to you will appear here.")} />
        ) : listed.length === 0 ? (
          <EmptyState icon={Truck} title={tr("Nothing matches this filter")}
            action={<button onClick={() => setFilter('all')} className="text-sm font-medium text-green-800 hover:underline">{tr("Show all")}</button>} />
        ) : (
          <ul className="space-y-3">
            {listed.map(t => {
              const isExpanded = expandedId === t.id
              const pickup = isPickup(t)
              const next = nextAction(t)
              const extra = sideActions(t, false)
              const NextIcon = next?.icon
              const HeadIcon = pickup ? Store : MapPin
              const quantity = t.status === 'collected' ? t.actual_quantity_kg : t.cargo_weight_kg
              return (
                <li key={t.id} className={`${cardCls} overflow-hidden ${t.status === 'cancelled' ? 'opacity-70' : ''}`}>
                  <button
                    className="flex w-full items-start gap-3 p-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-green-600"
                    onClick={() => setExpandedId(isExpanded ? null : t.id)}
                    aria-expanded={isExpanded}
                  >
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600">
                      <HeadIcon size={18} strokeWidth={ICON_STROKE} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-gray-900 line-clamp-2 break-words">{counterparty(t)}</p>
                        <TransportStatusBadge status={t.status} />
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-500">
                        <ArrangementBadge type={t.arrangement_type} />
                        <span className="font-medium text-gray-700 tabular-nums">{t.batch_number || `#${t.id}`}</span>
                        <span aria-hidden>·</span>
                        <span className="tabular-nums">{formatDay(t.scheduled_date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                        {quantity != null && <><span aria-hidden>·</span><span className="tabular-nums">{kg(quantity)}</span></>}
                      </p>
                    </div>
                    <ChevronDown size={18} className={`mt-1 shrink-0 text-gray-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                  </button>

                  {isExpanded && (
                    <div className="space-y-3 border-t border-gray-100 px-4 pb-4 pt-3">
                      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
                        {(pickup ? [
                          [tr("Planned"), kg(t.cargo_weight_kg), Package],
                          [tr("Collected"), t.actual_quantity_kg != null ? kg(t.actual_quantity_kg) : '—', Package],
                          [tr("Collection date"), day(t.scheduled_date), CalendarDays],
                          t.buyer_contact ? [tr("Buyer contact"), t.buyer_contact, Phone] : [tr("Buyer's vehicle"), t.vehicle_number || '—', Truck],
                        ] : [
                          [tr("Vehicle"), t.vehicle_number || '—', Truck],
                          [tr("Cargo"), kg(t.cargo_weight_kg), Package],
                          [tr("Scheduled"), day(t.scheduled_date), CalendarDays],
                          t.actual_delivery
                            ? [tr("Delivered"), day(t.actual_delivery), CalendarDays]
                            : [tr("Driver"), t.driver_name || '—', Truck],
                        ]).map(([name, value, Icon]) => {
                          const I = Icon as typeof Truck
                          return (
                            <div key={name as string} className="min-w-0">
                              <dt className="flex items-center gap-1 text-xs text-gray-500"><I size={12} strokeWidth={ICON_STROKE} />{name as string}</dt>
                              <dd className="mt-0.5 truncate text-sm font-medium text-gray-900">{value as string}</dd>
                            </div>
                          )
                        })}
                      </dl>

                      {t.status === 'collected' && t.confirmed_by_name && (
                        <p className="flex items-center gap-1.5 text-xs text-gray-500">
                          <User size={12} strokeWidth={ICON_STROKE} /> {tr("Confirmed by {0}", t.confirmed_by_name)}
                        </p>
                      )}
                      {t.notes && <p className="rounded-lg bg-gray-50 px-3 py-2.5 text-sm text-gray-600">{t.notes}</p>}

                      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
                        <Link to={`/transport/${t.id}`}
                          className="inline-flex items-center justify-center gap-0.5 py-2 text-sm font-medium text-green-800 hover:underline sm:mr-auto">
                          {tr("View full details")} <ChevronRight size={15} />
                        </Link>
                        {extra.map(a => (
                          <button key={a.to} onClick={() => run(t, a)} disabled={updating === t.id} className={secondaryBtn}>
                            <a.icon size={16} strokeWidth={ICON_STROKE} /> {a.label}
                          </button>
                        ))}
                        {next && NextIcon && (
                          <button onClick={() => run(t, next)} disabled={updating === t.id} className={`${primaryBtn} sm:min-w-[12rem]`}>
                            {updating === t.id
                              ? <><Loader2 size={16} className="animate-spin" /> {tr("Updating…")}</>
                              : <><NextIcon size={16} strokeWidth={2} /> {pickup ? tr("Confirm Collection") : ACTION_LABEL[t.status]}</>}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </WorkerPage>

      <ConfirmCollectionDialog transport={collecting} onClose={() => setCollecting(null)}
        onDone={() => { setCollecting(null); load() }} />
    </WorkerLayout>
  )
}
