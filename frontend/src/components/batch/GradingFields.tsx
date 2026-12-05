import type { ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import { GradeLetter } from '../../types'
import { GRADES, GRADE_META, PENDING_DOT, REJECTED_DOT } from './GradeBadge'
import { GradeInputs, NON_MARKETABLE_REASONS, fmtKg, previewGrading } from './grading'
import { useMarketabilityPolicy } from '../../hooks/useMarketabilityPolicy'
import AppSelect from '../../components/ui/AppSelect'

import { tr } from '../../i18n'
interface Props {
  /** Total harvested quantity as typed */
  total: string
  values: GradeInputs
  onChange: (values: GradeInputs) => void
  /** Damaged / rejected kg sorted out at grading; the field is shown when a handler is given */
  nonMarketable?: string
  onNonMarketableChange?: (value: string) => void
  reason?: string
  onReasonChange?: (value: string) => void
  /** Offer "also record in Waste Management" for the damaged / rejected kg */
  logWaste?: boolean
  onLogWasteChange?: (value: boolean) => void
  /** Larger touch targets for the worker's phone form */
  touch?: boolean
  /** Shown when the inputs are blank, e.g. that the batch stays ungraded */
  emptyHint?: string
  idPrefix?: string
}

/**
 * Grading Breakdown (FR08) with the live summary (FR09). The farmer weighs each
 * grade, and any damaged / rejected fruit, by hand; nothing is graded
 * automatically. Whatever is not classified yet stays pending. The preview
 * mirrors the backend calculation, which is authoritative once saved.
 */
export default function GradingFields({
  total, values, onChange, nonMarketable = '', onNonMarketableChange, reason = 'damaged', onReasonChange,
  logWaste, onLogWasteChange, touch, emptyHint, idPrefix = 'grade',
}: Props) {
  const { policy, failed } = useMarketabilityPolicy()
  const marketable: GradeLetter[] = policy?.marketable_grades ?? []
  const p = previewGrading(total, values, marketable, nonMarketable)
  const inputCls = touch
    ? 'w-full border border-gray-200 rounded-lg pl-3 pr-9 py-2.5 text-base sm:text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-green-600 focus:border-transparent bg-white'
    : 'w-full pl-3 pr-9 py-2 border border-gray-200 rounded-lg text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent bg-white'
  const withSorting = !!onNonMarketableChange
  const hasRejected = Number(nonMarketable) > 0
  const barTotal = Math.max(p.harvested, p.graded + p.sortedOut) || 1
  const excluded = policy ? p.nonMarketable : 0

  /** One plain kg input: label above, unit inside the field, same look for every grade */
  const cell = (id: string, label: ReactNode, value: string, onValue: (v: string) => void, note?: ReactNode) => (
    <div className="min-w-0">
      <label htmlFor={id} className="block mb-1 text-xs font-medium text-gray-700 truncate">{label}</label>
      <div className="relative">
        <input id={id} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0"
          value={value} onChange={(e) => onValue(e.target.value)}
          aria-describedby={`${idPrefix}-status`} className={inputCls} />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-gray-400" aria-hidden>
          {tr("kg")}
        </span>
      </div>
      {note}
    </div>
  )

  return (
    <fieldset className="space-y-3">
      <legend className="sr-only">{tr("Grading breakdown")}</legend>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2.5">
        {GRADES.map((g) => (
          <div key={g}>
            {cell(`${idPrefix}-${g}`, tr("Grade {0}", g), values[g], (v) => onChange({ ...values, [g]: v }),
              policy && !marketable.includes(g)
                ? <p className="mt-0.5 text-[11px] text-red-700">{tr("Excluded by farm policy")}</p>
                : undefined)}
          </div>
        ))}
        {withSorting && cell(`${idPrefix}-nm`, tr("Damaged / Rejected"), nonMarketable, (v) => onNonMarketableChange!(v))}
      </div>

      {withSorting && hasRejected && (onReasonChange || onLogWasteChange) && (
        <div className="grid gap-3 rounded-lg bg-gray-50 p-3 sm:grid-cols-2 sm:items-end">
          {onReasonChange && (
            <div>
              <label htmlFor={`${idPrefix}-nm-reason`} className="block text-xs font-semibold text-gray-700 mb-1">{tr("Reason for rejection")}</label>
              <AppSelect
                id={`${idPrefix}-nm-reason`}
                value={reason}
                onChange={(v) => onReasonChange(v)}
                options={NON_MARKETABLE_REASONS.map((r) => ({ value: r.value, label: r.label }))}
              />
            </div>
          )}
          {onLogWasteChange && (
            <label className="flex items-start gap-2 text-sm text-gray-800 sm:pb-2.5">
              <input type="checkbox" checked={!!logWaste} onChange={(e) => onLogWasteChange(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-green-700" />
              <span>
                {tr("Also record it in Waste Management")}
                <span className="block text-[11px] text-gray-500">
                  {tr("Linked to this batch. It is counted once and never deducted twice.")}
                </span>
              </span>
            </label>
          )}
        </div>
      )}

      {/* Reconciliation (grades + damaged/rejected + pending = harvested) and live summary */}
      <div id={`${idPrefix}-status`} aria-live="polite">
        {p.empty ? (
          <p className="flex items-start gap-1.5 text-xs text-gray-500">
            <Info size={13} className="shrink-0 mt-px" />
            {emptyHint ?? tr("Enter the weight of each grade. Anything not classified yet stays pending.")}
          </p>
        ) : (
          <div className="rounded-lg bg-gray-50 px-3 py-2.5 space-y-2">
            {failed ? (
              <p className="text-xs text-gray-600">
                {tr("The marketability policy could not be loaded. The yield will be calculated when you save.")}
              </p>
            ) : (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1.5">
                {[
                  [tr("Marketable"), policy ? fmtKg(p.marketable) : '…', 'text-green-800'],
                  [tr("Rejected"), fmtKg(p.sortedOut + excluded), 'text-gray-900'],
                  [tr("Remaining"), fmtKg(p.pending), p.pending > 0 ? 'text-amber-800' : 'text-gray-900'],
                  [tr("Marketable yield"), p.yieldPercent != null && policy ? `${p.yieldPercent}%` : '—', 'text-gray-900'],
                ].map(([name, value, color]) => (
                  <div key={name} className="min-w-0">
                    <dt className="text-[11px] text-gray-500 truncate">{name}</dt>
                    <dd className={`text-sm font-semibold tabular-nums ${color}`}>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-gray-200 gap-px" aria-hidden>
              {GRADES.map((g) => {
                const v = Number(values[g]) || 0
                return v > 0 ? <div key={g} className={GRADE_META[g].dot} style={{ width: `${Math.min(v / barTotal, 1) * 100}%` }} /> : null
              })}
              {p.sortedOut > 0 && <div className={REJECTED_DOT} style={{ width: `${Math.min(p.sortedOut / barTotal, 1) * 100}%` }} />}
              {p.reconciled && p.pending > 0 && <div className={PENDING_DOT} style={{ width: `${(p.pending / barTotal) * 100}%` }} />}
            </div>
            {!p.reconciled ? (
              <p className="flex items-start gap-1.5 text-xs font-medium text-red-700">
                <AlertCircle size={14} className="shrink-0 mt-px" />
                {p.error}
              </p>
            ) : p.pending > 0 ? (
              <p className="flex items-start gap-1.5 text-xs text-amber-800">
                <Info size={14} className="shrink-0 mt-px" />
                {tr("{0} not classified yet. It stays pending and is not counted as marketable until graded.", fmtKg(p.pending))}
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-xs text-green-800">
                <CheckCircle2 size={14} className="shrink-0" />
                {tr("Fully classified: matches the {0} harvested.", fmtKg(p.harvested))}
              </p>
            )}
            {policy && (
              <p className="text-[11px] text-gray-500">
                {tr("Grades {0} count as marketable (farm policy v{1}). Yield = marketable ÷ total harvested.", policy.marketable_grades.join(', '), policy.version)}
              </p>
            )}
          </div>
        )}
      </div>
    </fieldset>
  )
}
