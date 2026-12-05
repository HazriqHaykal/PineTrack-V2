import type { ChangeEvent } from 'react'
import { tr } from '../../i18n'

/** Optional quality measurements as typed; blank means not measured */
export interface QualityInputs {
  maturity_index: string
  hormone_application_date: string
  brix: string
}

export const EMPTY_QUALITY: QualityInputs = { maturity_index: '', hormone_application_date: '', brix: '' }

/** Backend limit; far above any pineapple juice, so it only catches typing errors */
export const BRIX_MAX = 40

export function qualityInputsFrom(h: {
  maturity_index?: string | null; hormone_application_date?: string | null; brix?: number | null
}): QualityInputs {
  return {
    maturity_index: h.maturity_index ?? '',
    hormone_application_date: h.hormone_application_date ?? '',
    brix: h.brix != null ? String(h.brix) : '',
  }
}

/**
 * Request fields. On create a blank is left out; on update a blank is sent as
 * null so a value can be cleared.
 */
export function qualityPayload(q: QualityInputs, mode: 'create' | 'update') {
  const blank = mode === 'create' ? undefined : null
  return {
    maturity_index: q.maturity_index.trim() || blank,
    hormone_application_date: q.hormone_application_date || blank,
    brix: q.brix.trim() === '' ? blank : Number(q.brix),
  }
}

/** A problem to fix before saving, or null. The backend checks the same rules. */
export function qualityError(q: QualityInputs, harvestDate?: string): string | null {
  if (q.brix.trim() !== '') {
    const b = Number(q.brix)
    if (!Number.isFinite(b) || b < 0 || b > BRIX_MAX) return tr("Brix must be a number from 0 to {0}.", BRIX_MAX)
  }
  if (q.maturity_index.trim().length > 20) return tr("Maturity index can be at most 20 characters.")
  const today = new Date().toISOString().split('T')[0]
  if (q.hormone_application_date) {
    if (q.hormone_application_date > today) return tr("Hormone application date cannot be in the future.")
    if (harvestDate && q.hormone_application_date > harvestDate) return tr("Hormone application date cannot be after the harvest date.")
  }
  return null
}

/**
 * Maturity index, hormone application date and Brix. All optional, recorded
 * only: nothing here grades fruit or drives a harvest recommendation.
 *
 * The maturity index is free text in the farm's own terms; its scale is not
 * hardcoded until it is confirmed from the farm. Values already recorded are
 * offered as suggestions.
 */
export default function QualityFields({
  values, onChange, harvestDate, suggestions = [], idPrefix = 'quality', inputCls, labelCls,
}: {
  values: QualityInputs
  onChange: (values: QualityInputs) => void
  /** The hormone is applied before the harvest, so the date picker stops there */
  harvestDate?: string
  suggestions?: string[]
  idPrefix?: string
  inputCls: string
  labelCls: string
}) {
  const today = new Date().toISOString().split('T')[0]
  const maxDate = harvestDate && harvestDate < today ? harvestDate : today
  const set = (key: keyof QualityInputs) => (e: ChangeEvent<HTMLInputElement>) =>
    onChange({ ...values, [key]: e.target.value })

  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <div>
        <label htmlFor={`${idPrefix}-maturity`} className={labelCls}>{tr("Maturity index")}</label>
        <input id={`${idPrefix}-maturity`} type="text" maxLength={20} autoComplete="off"
          list={suggestions.length ? `${idPrefix}-maturity-list` : undefined}
          placeholder={tr("As used on the farm")} value={values.maturity_index}
          onChange={set('maturity_index')} className={inputCls} />
        {suggestions.length > 0 && (
          <datalist id={`${idPrefix}-maturity-list`}>
            {suggestions.map((s) => <option key={s} value={s} />)}
          </datalist>
        )}
      </div>
      <div>
        <label htmlFor={`${idPrefix}-hormone`} className={labelCls}>{tr("Hormone application date")}</label>
        <input id={`${idPrefix}-hormone`} type="date" max={maxDate}
          value={values.hormone_application_date} onChange={set('hormone_application_date')} className={inputCls} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-brix`} className={labelCls}>{tr("Brix (°Brix)")}</label>
        <input id={`${idPrefix}-brix`} type="number" inputMode="decimal" min="0" max={BRIX_MAX} step="0.1"
          placeholder={tr("e.g. 14.5")} value={values.brix} onChange={set('brix')}
          className={`${inputCls} tabular-nums`} />
      </div>
    </div>
  )
}
