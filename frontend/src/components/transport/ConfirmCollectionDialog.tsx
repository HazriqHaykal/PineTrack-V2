import React, { useEffect, useState } from 'react'
import { AlertTriangle, Info } from 'lucide-react'
import { Dialog, btnPrimary, btnSecondary } from '../ui/Dialog'
import { apiClient, apiErrorMessage } from '../../services/api'
import { Transport } from '../../types'

import { tr } from '../../i18n'
const fmtKg = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg`

/** Local date-time for <input type="datetime-local">, to the minute */
const localNow = () => {
  const d = new Date()
  d.setSeconds(0, 0)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

/**
 * Record a buyer collection. The farm user who saw the buyer collect enters the
 * actual quantity; buyers need no account. Planned and actual are both kept.
 * Rule (enforced by the backend): any shortfall is released back to the batch's
 * available stock; collecting more than planned needs the extra to be available.
 */
export default function ConfirmCollectionDialog({ transport, onClose, onDone }: {
  transport: Transport | null
  onClose: () => void
  onDone: (t: Transport) => void
}) {
  const [qty, setQty] = useState('')
  const [when, setWhen] = useState(localNow())
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!transport) return
    setQty(transport.cargo_weight_kg != null ? String(transport.cargo_weight_kg) : '')
    setWhen(localNow())
    setNotes('')
    setError(null)
  }, [transport])

  if (!transport) return null
  const planned = transport.cargo_weight_kg ?? null
  const actual = qty.trim() === '' ? NaN : Number(qty)
  const diff = planned != null && Number.isFinite(actual) ? Math.round((planned - actual) * 100) / 100 : 0

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!Number.isFinite(actual) || actual <= 0) return setError(tr("Enter the quantity the buyer collected, more than 0 kg."))
    const at = new Date(when)
    if (Number.isNaN(at.getTime())) return setError(tr("Choose when the buyer collected."))
    if (at.getTime() > Date.now() + 60000) return setError(tr("The collection time cannot be in the future."))
    setBusy(true)
    setError(null)
    try {
      const done = await apiClient.confirmCollection(transport.id, {
        actual_quantity_kg: actual, collected_at: at.toISOString(), notes: notes.trim() || undefined,
      })
      onDone(done)
    } catch (err) {
      setError(apiErrorMessage(err, tr("Could not confirm the collection")))
    } finally {
      setBusy(false)
    }
  }

  const inputCls = 'w-full px-3 py-2.5 border border-gray-200 rounded-lg text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-green-600'

  return (
    <Dialog open title={tr("Confirm collection")} onClose={onClose} onSubmit={submit}
      subtitle={<>{transport.buyer_name || tr("Buyer")}{transport.batch_number ? ` · ${transport.batch_number}` : ''}</>}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnSecondary}>{tr("Cancel")}</button>
          <button type="submit" disabled={busy} className={btnPrimary}>{busy ? tr("Saving…") : tr("Confirm Collection")}</button>
        </>
      }>
      <div className="space-y-4">
        {error && (
          <p role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />{error}
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="collect-qty" className="block text-sm font-medium text-gray-800 mb-1">
              {tr("Quantity collected (kg)")}<span className="text-red-600 ml-0.5" aria-hidden>*</span>
            </label>
            <input id="collect-qty" type="number" inputMode="decimal" min="0.01" step="0.01" value={qty}
              onChange={(e) => setQty(e.target.value)} className={`${inputCls} tabular-nums`} autoFocus />
            {planned != null && <p className="mt-1 text-xs text-gray-500">{tr("Planned: {0}", fmtKg(planned))}</p>}
          </div>
          <div>
            <label htmlFor="collect-when" className="block text-sm font-medium text-gray-800 mb-1">{tr("Collected on")}</label>
            <input id="collect-when" type="datetime-local" value={when} max={localNow()}
              onChange={(e) => setWhen(e.target.value)} className={inputCls} />
          </div>
        </div>

        {planned != null && Number.isFinite(actual) && diff !== 0 && (
          <p className="flex gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs text-gray-700">
            <Info size={14} className="shrink-0 mt-px text-gray-500" />
            {diff > 0
              ? tr("{0} less than planned. The {1} not collected is released back to the batch's available stock.", fmtKg(diff), fmtKg(diff))
              : tr("{0} more than planned. The extra must still be available on the batch.", fmtKg(-diff))}
          </p>
        )}

        <div>
          <label htmlFor="collect-notes" className="block text-sm font-medium text-gray-800 mb-1">{tr("Notes")}</label>
          <textarea id="collect-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)}
            placeholder={tr("Optional, e.g. lorry plate or remarks")} className={`${inputCls} resize-none`} />
        </div>
        <p className="text-xs text-gray-500">
          {tr("Recorded under your name. Once confirmed, the collection is final and stays in the batch's history.")}
        </p>
      </div>
    </Dialog>
  )
}
