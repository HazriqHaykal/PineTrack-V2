import { useEffect, useState } from 'react'
import { AlertTriangle, Lightbulb } from 'lucide-react'
import AppSelect from '../ui/AppSelect'
import RouteIllustration from './RouteIllustration'
import { HANDLING_METHODS } from './wasteMeta'
import { apiClient } from '../../services/api'
import { HandlingMethod, HandlingSuggestion } from '../../types'

import { tr } from '../../i18n'
/**
 * Suggested handling (instant, rule-based, no AI) and the actual handling
 * method. Methods the safety rules forbid for this waste are disabled with the
 * reason; the backend refuses them too. The suggestion is never applied by
 * itself: the user chooses.
 */
export default function HandlingFields({
  wasteType, lossCause, classification, notes, value, onChange, labelCls, idPrefix = 'handling', compact = false,
}: {
  wasteType: string
  lossCause: string
  classification: string
  notes: string
  value: string
  onChange: (method: string) => void
  labelCls: string
  idPrefix?: string
  /** Worker form: the select labelled "Handling" and a one-line suggestion under it */
  compact?: boolean
}) {
  const [s, setS] = useState<HandlingSuggestion | null>(null)

  // Debounced so typing notes does not send a request per key
  useEffect(() => {
    let active = true
    const id = window.setTimeout(() => {
      apiClient.getHandlingSuggestion({
        waste_type: wasteType, classification, loss_cause: lossCause || undefined, notes: notes.trim() || undefined,
      }).then((r) => { if (active) setS(r) }).catch(() => { if (active) setS(null) })
    }, 350)
    return () => { active = false; window.clearTimeout(id) }
  }, [wasteType, lossCause, classification, notes])

  const restricted = s?.restricted ?? {}
  const chosenBlocked = value && restricted[value as HandlingMethod]
  // A suggested reuse route is illustrated only when it is allowed for this waste
  const showArt = s && !(s.method && restricted[s.method])

  const select = (label: string) => (
    <div>
      <label htmlFor={`${idPrefix}-method`} className={labelCls}>{label}</label>
      <AppSelect id={`${idPrefix}-method`} value={value} onChange={onChange} error={!!chosenBlocked}
        options={[
          { value: '', label: tr("Not decided yet") },
          ...HANDLING_METHODS.map((m) => ({
            value: m.value, label: m.label,
            disabled: !!restricted[m.value],
            description: restricted[m.value] ? tr("Not allowed for this waste") : undefined,
          })),
        ]} />
      {chosenBlocked && <p className="mt-1 text-xs text-red-700">{chosenBlocked}</p>}
    </div>
  )

  if (compact) {
    const canUse = s?.method && s.method !== value && !restricted[s.method]
    return (
      <div className="space-y-1.5">
        {select(tr("Handling"))}
        {s && (
          <div className="flex items-start justify-between gap-3 px-1 text-sm">
            <p className="min-w-0 text-gray-700" title={s.explanation}>
              {tr("Suggested: {0}", s.method_label ?? s.action)}
            </p>
            {canUse && (
              <button type="button" onClick={() => onChange(s.method!)}
                className="shrink-0 rounded-full px-2 py-0.5 text-sm font-semibold text-green-800 hover:bg-green-50">
                {tr("Use")}
              </button>
            )}
          </div>
        )}
        {s?.warning && (
          <p className="flex gap-1.5 px-1 text-xs text-amber-900">
            <AlertTriangle size={13} className="shrink-0 mt-px" />{s.warning}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-gray-700">
          <Lightbulb size={13} strokeWidth={1.75} className="text-green-700" /> {tr("Suggested handling")}
        </p>
        {s ? (
          <div className="mt-1.5 flex items-start gap-3">
            {showArt && <RouteIllustration route={s.route} size="sm" />}
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900">{s.method_label ?? s.action}</p>
              <p className="text-xs text-gray-600">{s.explanation}</p>
              {s.method && s.method !== value && !restricted[s.method] && (
                <button type="button" onClick={() => onChange(s.method!)}
                  className="mt-1 text-xs font-medium text-green-800 hover:underline">
                  {tr("Use {0}", s.method_label ?? '')}
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-1 text-xs text-gray-500">{tr("Choose the waste type to see a suggestion.")}</p>
        )}
        {s?.warning && (
          <p className="mt-2 flex gap-1.5 text-xs text-amber-900">
            <AlertTriangle size={13} className="shrink-0 mt-px" />{s.warning}
          </p>
        )}
      </div>

      {select(tr("Actual handling method"))}
    </div>
  )
}
