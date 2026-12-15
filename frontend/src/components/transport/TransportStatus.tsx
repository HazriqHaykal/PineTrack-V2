import { Ban, CheckCircle2, LucideIcon, Navigation, PackageCheck, RotateCcw, Store, Truck } from 'lucide-react'
import GuidePopover from '../ui/GuidePopover'
import { ArrangementType, Transport } from '../../types'

import { tr } from '../../i18n'
export type TransportStatus = Transport['status']

/** Backend enum values, in workflow order; labels are display-only */
export const TRANSPORT_STATUSES: TransportStatus[] = ['pending', 'ready', 'in_transit', 'collected', 'delivered', 'cancelled']

export const PICKUP_STATUSES: TransportStatus[] = ['pending', 'ready', 'collected', 'cancelled']
export const DELIVERY_STATUSES: TransportStatus[] = ['pending', 'in_transit', 'delivered', 'cancelled']

export const TRANSPORT_STATUS_META: Record<TransportStatus, { label: string; badge: string; dot: string; meaning: string }> = {
  pending:    { label: tr("Scheduled"),  badge: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-500', meaning: tr("Planned and holding batch stock.") },
  ready:      { label: tr("Ready"),      badge: 'bg-teal-50 text-teal-800 ring-teal-200',    dot: 'bg-teal-500',  meaning: tr("Packed and waiting at the farm for the buyer. Optional step.") },
  in_transit: { label: tr("In Transit"), badge: 'bg-blue-50 text-blue-800 ring-blue-200',    dot: 'bg-blue-500',  meaning: tr("A farm delivery on the way to its destination.") },
  collected:  { label: tr("Collected"),  badge: 'bg-green-50 text-green-800 ring-green-200', dot: 'bg-green-700', meaning: tr("The buyer collected at the farm; the actual quantity is recorded.") },
  delivered:  { label: tr("Delivered"),  badge: 'bg-green-50 text-green-800 ring-green-200', dot: 'bg-green-600', meaning: tr("A farm delivery arrived at its destination.") },
  cancelled:  { label: tr("Cancelled"),  badge: 'bg-gray-100 text-gray-700 ring-gray-300',   dot: 'bg-red-500',   meaning: tr("Called off before completion. Its quantity no longer counts against the batch.") },
}

export const statusMeta = (s: string) => TRANSPORT_STATUS_META[s as TransportStatus] ?? TRANSPORT_STATUS_META.pending

/** Pickup is the farm's usual arrangement, so it is listed (and defaulted) first */
export const ARRANGEMENTS: ArrangementType[] = ['buyer_pickup', 'farm_delivery']

export const ARRANGEMENT_META: Record<ArrangementType, { label: string; long: string; icon: LucideIcon; badge: string; meaning: string }> = {
  buyer_pickup:  { label: tr("Pickup"),   long: tr("Buyer Pickup"),  icon: Store, badge: 'bg-green-50 text-green-800 ring-green-200', meaning: tr("The buyer collects at the farm.") },
  farm_delivery: { label: tr("Delivery"), long: tr("Farm Delivery"), icon: Truck, badge: 'bg-slate-50 text-slate-700 ring-slate-200', meaning: tr("The farm delivers to a destination.") },
}

export const isPickup = (t: Pick<Transport, 'arrangement_type'>) => t.arrangement_type === 'buyer_pickup'

/** Buyer for a pickup, destination for a delivery */
export const counterparty = (t: Transport) => (isPickup(t) ? t.buyer_name || tr("Buyer") : t.destination)

export function ArrangementBadge({ type }: { type?: ArrangementType | null }) {
  if (!type) {
    return (
      <span title={tr("Recorded before arrangement types; treated as a delivery record.")}
        className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-md text-xs font-medium ring-1 ring-inset bg-gray-50 text-gray-600 ring-gray-200">
        {tr("Unspecified")}
      </span>
    )
  }
  const m = ARRANGEMENT_META[type]
  const Icon = m.icon
  return (
    <span title={m.meaning}
      className={`inline-flex items-center gap-1 whitespace-nowrap px-2 py-0.5 rounded-md text-xs font-medium ring-1 ring-inset ${m.badge}`}>
      <Icon size={12} strokeWidth={1.75} aria-hidden /> {m.label}
    </span>
  )
}

/** Mirrors the backend: a completed, batch-linked arrangement keeps its batch, quantity and record */
export const isLockedDelivery = (t: Pick<Transport, 'status' | 'harvest_id'>) =>
  (t.status === 'delivered' || t.status === 'collected') && t.harvest_id != null

/** plain: dot and text only, the same style as the Harvest list's status column */
export function TransportStatusBadge({ status, plain }: { status: string; plain?: boolean }) {
  const m = statusMeta(status)
  if (plain) {
    return (
      <span title={m.meaning} className="inline-flex items-center gap-2 whitespace-nowrap text-gray-700">
        <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} aria-hidden />
        {m.label}
      </span>
    )
  }
  return (
    <span
      title={m.meaning}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap px-2 py-0.5 rounded-md text-xs font-medium ring-1 ring-inset ${m.badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} aria-hidden />
      {m.label}
    </span>
  )
}

export interface StatusAction {
  to: TransportStatus
  label: string
  icon: LucideIcon
  /** Classes for the compact pill used in tables and headers */
  pill: string
  confirmTitle: string
  confirmBody: string
  confirmLabel: string
  danger?: boolean
  /** Opens the collection confirmation (actual quantity) instead of a plain status change */
  collect?: boolean
}

const DISPATCH: StatusAction = {
  to: 'in_transit', label: tr("Dispatch"), icon: Navigation,
  pill: 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100',
  confirmTitle: tr("Dispatch this delivery?"),
  confirmBody: tr("The status changes to In Transit. Its cargo stays reserved on the linked batch until delivery."),
  confirmLabel: tr("Dispatch"),
}
const DELIVER: StatusAction = {
  to: 'delivered', label: tr("Deliver"), icon: PackageCheck,
  pill: 'border-green-200 bg-green-50 text-green-800 hover:bg-green-100',
  confirmTitle: tr("Mark as delivered?"),
  confirmBody: tr("Today's date is recorded as the delivery date. If the delivery is linked to a harvest batch, it becomes part of that batch's history: its batch and cargo weight are locked, and it can no longer be cancelled or deleted."),
  confirmLabel: tr("Mark Delivered"),
}
const COLLECT: StatusAction = {
  to: 'collected', label: tr("Collected"), icon: CheckCircle2, collect: true,
  pill: 'border-green-200 bg-green-50 text-green-800 hover:bg-green-100',
  confirmTitle: tr("Confirm collection"),
  confirmBody: '',
  confirmLabel: tr("Confirm Collection"),
}
const MARK_READY: StatusAction = {
  to: 'ready', label: tr("Mark ready"), icon: PackageCheck,
  pill: 'border-teal-200 bg-white text-teal-800 hover:bg-teal-50',
  confirmTitle: tr("Mark ready for collection?"),
  confirmBody: tr("The fruit is packed and waiting at the farm. This step is optional; you can confirm the collection directly."),
  confirmLabel: tr("Mark Ready"),
}
const CANCEL: StatusAction = {
  to: 'cancelled', label: tr("Cancel"), icon: Ban,
  pill: 'border-gray-200 bg-white text-gray-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200',
  confirmTitle: tr("Cancel this arrangement?"),
  confirmBody: tr("It is kept on record as Cancelled and its quantity is released back to the linked batch."),
  confirmLabel: tr("Cancel Arrangement"),
  danger: true,
}
const REOPEN: StatusAction = {
  to: 'pending', label: tr("Reopen"), icon: RotateCcw,
  pill: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50',
  confirmTitle: tr("Reopen this arrangement?"),
  confirmBody: tr("It goes back to Scheduled. If it is linked to a batch, its quantity must fit within the stock still available, or the change is refused."),
  confirmLabel: tr("Reopen"),
}

/**
 * The single forward step. Pickup: confirm the collection straight from
 * Scheduled or Ready (no artificial start step). Delivery: Dispatch, then Deliver.
 */
export function nextAction(t: Pick<Transport, 'status' | 'arrangement_type'>): StatusAction | null {
  if (isPickup(t)) return t.status === 'pending' || t.status === 'ready' ? COLLECT : null
  if (t.status === 'pending') return DISPATCH
  if (t.status === 'in_transit') return DELIVER
  return null
}

/** Secondary transitions: the optional Ready step, cancelling an open arrangement, reopening a cancelled one */
export function sideActions(t: Pick<Transport, 'status' | 'arrangement_type'>, isAdmin: boolean): StatusAction[] {
  const actions: StatusAction[] = []
  if (isPickup(t) && t.status === 'pending') actions.push(MARK_READY)
  if (!isAdmin) return actions
  if (['pending', 'ready', 'in_transit'].includes(t.status)) actions.push(CANCEL)
  if (t.status === 'cancelled') actions.push(REOPEN)
  return actions
}

export function TransportStatusGuide() {
  return (
    <GuidePopover
      sections={[{
        heading: tr("Status"),
        items: TRANSPORT_STATUSES.map((s) => ({
          key: s, dot: TRANSPORT_STATUS_META[s].dot, label: TRANSPORT_STATUS_META[s].label, meaning: TRANSPORT_STATUS_META[s].meaning,
        })),
      }, {
        heading: tr("Workflow"),
        items: [
          { key: 'pickup', dot: 'bg-green-700', label: tr("Pickup"), meaning: tr("Scheduled → Ready (optional) → Collected. A farm user confirms the quantity collected.") },
          { key: 'delivery', dot: 'bg-slate-500', label: tr("Delivery"), meaning: tr("Scheduled → In Transit → Delivered.") },
        ],
      }]}
    />
  )
}
