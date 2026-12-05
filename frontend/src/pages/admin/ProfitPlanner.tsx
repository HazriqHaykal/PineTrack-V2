import React, { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Calculator, ChevronRight, History, Info, Scale, SlidersHorizontal, Target, TrendingUp } from 'lucide-react'
import AdminLayout from '../../components/layout/AdminLayout'
import GradeBadge, { GRADES, type Grade } from '../../components/batch/GradeBadge'
import { apiClient, apiErrorMessage } from '../../services/api'
import {
  FertiliserBasis, HistoricalYield, LabourBasis, PlannerCostLine, PlannerInput, PlannerMode, PlannerResult, WhatIfResult,
} from '../../types'

import { tr, locale } from '../../i18n'
// ── Formatting ───────────────────────────────────────────────────────────────

const num = (n: number, digits = 2) => n.toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: digits })
const rm = (n: number) => `${n < 0 ? '−' : ''}RM ${Math.abs(n).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const rate = (n: number) => `RM ${num(n, 4)}`
const kg = (n: number) => `${num(n)} kg`
const ha = (n: number) => `${num(n, 3)} ha`
const formatDate = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })

// ── Inputs ───────────────────────────────────────────────────────────────────

type FieldKey =
  | 'target_profit' | 'planned_harvest_kg' | 'land_area_ha'
  | 'selling_price_per_kg' | 'variable_cost_per_kg'
  | 'marketable_yield_percent' | 'productivity_kg_per_ha'
  | 'labour_cost' | 'labour_worker_days' | 'fertiliser_cost' | 'land_rental_per_ha' | 'fixed_cost'

type Values = Record<FieldKey, string>
type Errors = Partial<Record<FieldKey | 'grades', string>>
type GradeValues = Record<Grade, string>

// No prices or costs are prefilled: they must come from the farm, not from the app
const EMPTY: Values = {
  target_profit: '', planned_harvest_kg: '', land_area_ha: '',
  selling_price_per_kg: '', variable_cost_per_kg: '',
  marketable_yield_percent: '', productivity_kg_per_ha: '',
  labour_cost: '', labour_worker_days: '', fertiliser_cost: '', land_rental_per_ha: '', fixed_cost: '',
}
const EMPTY_GRADES: GradeValues = { AA: '', A: '', B: '', C: '', D: '' }

type Basis = 'harvest' | 'land'
type MixSource = 'historical' | 'manual'

interface GradeState { on: boolean; source: MixSource; prices: GradeValues; mix: GradeValues }

const LABOUR_BASIS: { value: LabourBasis; label: string; unit: string }[] = [
  { value: 'per_marketable_kg', label: tr("Per marketable kg"), unit: tr("RM / marketable kg") },
  { value: 'per_hectare', label: tr("Per hectare per cycle"), unit: tr("RM / ha / cycle") },
  { value: 'per_worker_day', label: tr("Per worker-day"), unit: tr("RM / worker-day") },
  { value: 'per_cycle', label: tr("Lump sum per cycle"), unit: tr("RM / cycle") },
]
const FERTILISER_BASIS: { value: FertiliserBasis; label: string; unit: string }[] = [
  { value: 'per_hectare', label: tr("Per hectare per cycle"), unit: tr("RM / ha / cycle") },
  { value: 'per_cycle', label: tr("Lump sum per cycle"), unit: tr("RM / cycle") },
]

/**
 * Basic checks so obviously incomplete input is not sent. The backend
 * validates again and is the only place anything is calculated.
 * Optional expenses left blank are simply not included.
 */
function buildInput(
  mode: PlannerMode, basis: Basis, v: Values, labourBasis: LabourBasis, fertBasis: FertiliserBasis,
  grade: GradeState, historyMix: Record<Grade, number> | null,
): { input: PlannerInput | null; errors: Errors; mixTotal: number | null } {
  const errors: Errors = {}
  const parse = (raw: string, rule: 'positive' | 'nonnegative' | 'percent'): { n?: number; error?: string } => {
    const t = raw.trim()
    if (t === '') return {}
    const n = Number(t)
    if (!Number.isFinite(n)) return { error: tr("Enter a number") }
    if (rule === 'positive' && n <= 0) return { error: tr("Must be greater than 0") }
    if (rule === 'nonnegative' && n < 0) return { error: tr("Cannot be negative") }
    if (rule === 'percent' && (n <= 0 || n > 100)) return { error: tr("Between 0 and 100") }
    return { n }
  }
  const read = (key: FieldKey, rule: 'positive' | 'nonnegative' | 'percent') => {
    const { n, error } = parse(v[key], rule)
    if (error) errors[key] = error
    return n
  }

  const price = grade.on ? undefined : read('selling_price_per_kg', 'positive')
  const variable = read('variable_cost_per_kg', 'nonnegative')
  const yieldPct = read('marketable_yield_percent', 'percent')
  const productivity = read('productivity_kg_per_ha', 'positive')
  const target = mode === 'target_profit' ? read('target_profit', 'nonnegative') : undefined
  const harvest = mode === 'forecast' && basis === 'harvest' ? read('planned_harvest_kg', 'positive') : undefined
  const land = mode === 'forecast' && basis === 'land' ? read('land_area_ha', 'positive') : undefined
  const labour = read('labour_cost', 'nonnegative')
  const days = labour !== undefined && labourBasis === 'per_worker_day' ? read('labour_worker_days', 'positive') : undefined
  if (labour !== undefined && labourBasis === 'per_worker_day' && days === undefined && !errors.labour_worker_days) {
    errors.labour_worker_days = tr("Enter the worker-days per cycle")
  }
  const fertiliser = read('fertiliser_cost', 'nonnegative')
  const rental = read('land_rental_per_ha', 'nonnegative')
  const other = read('fixed_cost', 'nonnegative')

  // Grade pricing: a price for every grade with a share, and shares that add up to 100%
  let gradePricing: PlannerInput['grade_pricing']
  let mixTotal: number | null = null
  if (grade.on) {
    const prices: Partial<Record<Grade, number>> = {}
    const mix: Partial<Record<Grade, number>> = {}
    let gradeError = ''
    for (const g of GRADES) {
      const p = parse(grade.prices[g], 'nonnegative')
      if (p.error) gradeError = tr("Grade {0} price: {1}", g, p.error)
      else if (p.n !== undefined) prices[g] = p.n
      if (grade.source === 'manual') {
        const m = parse(grade.mix[g], 'nonnegative')
        if (m.error || (m.n !== undefined && m.n > 100)) gradeError = tr("Grade {0} share must be between 0 and 100", g)
        else if (m.n !== undefined) mix[g] = m.n
      }
    }
    const shares = grade.source === 'manual' ? mix : historyMix ?? {}
    if (grade.source === 'manual') {
      mixTotal = Math.round(Object.values(mix).reduce((a, b) => a + (b ?? 0), 0) * 100) / 100
      if (!gradeError && Math.abs(mixTotal - 100) > 0.01) gradeError = tr("The grade shares add up to {0}%; they must add up to 100%.", num(mixTotal))
    } else if (!historyMix) {
      gradeError = tr("Not enough recorded grading to use. Enter the shares yourself.")
    }
    const unpriced = GRADES.filter((g) => (shares[g] ?? 0) > 0 && prices[g] === undefined)
    if (!gradeError && unpriced.length) gradeError = tr("Enter a price for grade {0}.", unpriced.join(', '))
    if (gradeError) errors.grades = gradeError
    gradePricing = { prices, mix_source: grade.source, ...(grade.source === 'manual' ? { mix_percent: mix } : {}) }
  }

  const required = [variable, yieldPct, productivity, grade.on ? 0 : price,
    mode === 'target_profit' ? target : basis === 'harvest' ? harvest : land]
  if (Object.keys(errors).length || required.some((x) => x === undefined)) return { input: null, errors, mixTotal }
  return {
    errors,
    mixTotal,
    input: {
      mode,
      ...(price !== undefined ? { selling_price_per_kg: price } : {}),
      variable_cost_per_kg: variable!,
      marketable_yield_percent: yieldPct!, productivity_kg_per_ha: productivity!,
      ...(mode === 'target_profit' ? { target_profit: target } : basis === 'harvest' ? { planned_harvest_kg: harvest } : { land_area_ha: land }),
      ...(labour !== undefined ? { labour_cost: labour, labour_basis: labourBasis, ...(days !== undefined ? { labour_worker_days: days } : {}) } : {}),
      ...(fertiliser !== undefined ? { fertiliser_cost: fertiliser, fertiliser_basis: fertBasis } : {}),
      ...(rental !== undefined ? { land_rental_per_ha: rental } : {}),
      ...(other !== undefined ? { fixed_cost: other } : {}),
      ...(gradePricing ? { grade_pricing: gradePricing } : {}),
    },
  }
}

/** Info button that reveals a short explanation under the label (works with touch, keyboard and screen readers) */
function HelpToggle({ id, text }: { id: string; text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={`${id}-help`}
        aria-label={tr("What is this?")} title={text}
        className="ml-1 inline-flex align-middle text-gray-400 hover:text-gray-600 focus:outline-none focus-visible:text-green-700">
        <Info size={13} />
      </button>
      {open && <span id={`${id}-help`} className="block mt-1 mb-1.5 rounded-md bg-gray-50 border border-gray-200 px-2.5 py-1.5 text-xs font-normal text-gray-600">{text}</span>}
    </>
  )
}

function NumberField({ id, label, unit, value, onChange, error, hint, help, disabled }: {
  id: string; label: string; unit: string; value: string; onChange: (v: string) => void
  error?: string; hint?: React.ReactNode; help?: string; disabled?: boolean
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-gray-600 mb-1">
        {label}{help && <HelpToggle id={id} text={help} />}
      </label>
      <div className={`flex items-center rounded-lg border focus-within:ring-2 focus-within:ring-green-500 ${
        disabled ? 'bg-gray-50' : 'bg-white'} ${error ? 'border-red-300' : 'border-gray-200'}`}>
        <input
          id={id} type="number" inputMode="decimal" min="0" step="any" value={value} disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
          className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm tabular-nums focus:outline-none disabled:text-gray-400"
        />
        <span className="pr-3 text-xs text-gray-500 whitespace-nowrap">{unit}</span>
      </div>
      {error ? <p id={`${id}-error`} className="mt-1 text-xs text-red-700">{error}</p> : hint}
    </div>
  )
}

function Select<T extends string>({ id, label, value, options, onChange }: {
  id: string; label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-gray-600 mb-1">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}
        className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-500">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}

// ── Historical yield ─────────────────────────────────────────────────────────

function HistoryHint({ history, error, onUse, inUse }: {
  history: HistoricalYield | null; error: string; onUse: () => void; inUse: boolean
}) {
  if (error) return <p className="mt-1 text-xs text-gray-500">{error}</p>
  if (!history) return <p className="mt-1 text-xs text-gray-400">{tr("Checking farm records…")}</p>
  if (!history.available) {
    return <p className="mt-1 text-xs text-gray-500 truncate" title={[history.message, history.rules].filter(Boolean).join(' ')}>{tr("No farm records to use yet")}</p>
  }
  const excluded = history.excluded_legacy_batches + history.excluded_ungraded_batches
  const details = [
    tr("{0} graded batches ({1} – {2}), weighted by quantity.", history.included_batches, formatDate(history.period_start), formatDate(history.period_end)),
    excluded > 0 ? tr("{0} legacy or ungraded batch(es) excluded.", excluded) : '',
    history.rules ?? '',
  ].filter(Boolean).join(' ')
  return (
    <p className="mt-1 flex items-center gap-1.5 text-xs text-gray-500">
      <History size={12} className="shrink-0" aria-hidden />
      <span className="cursor-help underline decoration-dotted decoration-gray-300 underline-offset-2" title={details}>
        {tr("Based on farm records ({0}%)", history.marketable_yield_percent)}
      </span>
      {!inUse && (
        <button type="button" onClick={onUse} className="font-medium text-green-700 hover:underline">{tr("Use")}</button>
      )}
    </p>
  )
}

// ── Grade-based pricing ──────────────────────────────────────────────────────

function GradePricingFields({ grade, setGrade, history, error, mixTotal }: {
  grade: GradeState; setGrade: (g: GradeState) => void; history: HistoricalYield | null; error?: string; mixTotal: number | null
}) {
  const historyMix = history?.grade_mix_available ? history.grade_mix_percent : null
  const update = (part: 'prices' | 'mix', g: Grade, v: string) => setGrade({ ...grade, [part]: { ...grade[part], [g]: v } })
  return (
    <div className="space-y-4">
      <label className="flex items-start gap-2 text-sm text-gray-800">
        <input type="checkbox" checked={grade.on} onChange={(e) => setGrade({ ...grade, on: e.target.checked })}
          className="mt-0.5 accent-green-700" />
        <span>{tr("Estimate revenue with a price for each grade instead of one average price")}</span>
      </label>
      {grade.on && (
        <>
          <div role="radiogroup" aria-label={tr("Grade mix")} className="space-y-1.5 text-sm">
            <label className={`flex items-start gap-2 ${historyMix ? 'text-gray-700' : 'text-gray-400'}`}>
              <input type="radio" name="mix" disabled={!historyMix} checked={grade.source === 'historical'}
                onChange={() => setGrade({ ...grade, source: 'historical' })} className="mt-0.5 accent-green-700" />
              <span>
                {tr("Use the recorded grade mix")}
                {history && (historyMix ? (
                  <span className="block text-xs text-gray-500">
                    {tr("{0} graded batches, {1} – {2}", history.included_batches, formatDate(history.period_start), formatDate(history.period_end))}
                  </span>
                ) : (
                  <span className="block text-xs text-gray-500">{tr("Not available: at least {0} graded batches are needed.", history.min_batches)}</span>
                ))}
              </span>
            </label>
            <label className="flex items-start gap-2 text-gray-700">
              <input type="radio" name="mix" checked={grade.source === 'manual'}
                onChange={() => setGrade({ ...grade, source: 'manual' })} className="mt-0.5 accent-green-700" />
              <span>{tr("Enter my own planning shares")}</span>
            </label>
          </div>

          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-gray-500">
                <th className="text-left font-medium pb-1.5">{tr("Grade")}</th>
                <th className="text-right font-medium pb-1.5 px-2">{tr("Share of marketable kg")}</th>
                <th className="text-right font-medium pb-1.5">{tr("Price (RM/kg)")}</th>
              </tr>
            </thead>
            <tbody>
              {GRADES.map((g) => (
                <tr key={g} className="border-t border-gray-100">
                  <td className="py-1.5"><GradeBadge grade={g} /></td>
                  <td className="py-1.5 px-2 text-right">
                    {grade.source === 'historical' ? (
                      <span className="tabular-nums text-gray-800">{historyMix ? `${num(historyMix[g])}%` : '—'}</span>
                    ) : (
                      <input type="number" min="0" max="100" step="any" inputMode="decimal" value={grade.mix[g]}
                        onChange={(e) => update('mix', g, e.target.value)} aria-label={tr("Grade {0} share (%)", g)}
                        className="w-20 rounded-md border border-gray-200 px-2 py-1 text-right text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-green-500" />
                    )}
                  </td>
                  <td className="py-1.5 text-right">
                    <input type="number" min="0" step="any" inputMode="decimal" value={grade.prices[g]}
                      onChange={(e) => update('prices', g, e.target.value)} aria-label={tr("Grade {0} price (RM/kg)", g)}
                      className="w-24 rounded-md border border-gray-200 px-2 py-1 text-right text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-green-500" />
                  </td>
                </tr>
              ))}
            </tbody>
            {grade.source === 'manual' && mixTotal != null && (
              <tfoot>
                <tr className="border-t border-gray-200 text-xs">
                  <td className="pt-1.5 text-gray-500">{tr("Total")}</td>
                  <td className={`pt-1.5 px-2 text-right tabular-nums font-semibold ${Math.abs(mixTotal - 100) <= 0.01 ? 'text-green-800' : 'text-amber-700'}`}>
                    {num(mixTotal)}%
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
          {error && <p className="text-xs text-red-700">{error}</p>}
          <p className="text-xs text-gray-500">
            <span title={tr("All five grades are marketable. Shares are of marketable kg, so they must add up to 100%. Rejected and damaged fruit is already left out by the marketable yield. A grade with no share needs no price.")} className="cursor-help">{tr("Shares of marketable kg must add up to 100%.")}</span>
          </p>
        </>
      )}
    </div>
  )
}

// ── Results ──────────────────────────────────────────────────────────────────

const tone = (n: number) => (n > 0 ? 'positive' : n < 0 ? 'negative' : 'zero')

const COST_LABEL: Record<PlannerCostLine['key'], string> = {
  variable: tr("Variable cost"), labour: tr("Labour"), fertiliser: tr("Fertiliser"),
  land_rental: tr("Land rental"), other_fixed: tr("Other fixed costs"),
}

function costBasis(c: PlannerCostLine, r: PlannerResult): string {
  if (!c.entered || c.rate == null) return tr("Not entered")
  switch (c.basis) {
    case 'per_marketable_kg': return tr("{0} per marketable kg × {1}", rate(c.rate), kg(r.marketable_kg))
    case 'per_hectare': return tr("{0} per ha × {1}", rm(c.rate), ha(r.land_ha))
    case 'per_worker_day': return tr("{0} per worker-day × {1} days", rm(c.rate), num(c.worker_days ?? 0))
    default: return tr("Lump sum per planning cycle")
  }
}

/** An expandable detail block under the main results */
function More({ title, children, open }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="group rounded-xl border border-gray-200 bg-white text-sm" open={open}>
      <summary className="flex items-center gap-2 cursor-pointer list-none px-4 py-2.5 font-medium text-gray-800 hover:bg-gray-50 rounded-xl [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronRight size={15} className="ml-auto text-gray-500 transition-transform group-open:rotate-90" />
      </summary>
      <div className="border-t border-gray-100 px-4 py-3">{children}</div>
    </details>
  )
}

function Results({ r, mode }: { r: PlannerResult; mode: PlannerMode }) {
  const t = tone(r.profit)
  const profitBox = {
    positive: 'bg-green-50 border-green-200',
    negative: 'bg-red-50 border-red-200',
    zero: 'bg-white border-gray-200',
  }[t]
  const profitText = { positive: 'text-green-900', negative: 'text-red-800', zero: 'text-gray-900' }[t]
  const metrics = [
    { label: mode === 'target_profit' ? tr("Required harvest") : tr("Harvest quantity"), value: kg(r.harvest_kg),
      sub: tr("{0} marketable", kg(r.marketable_kg)) },
    { label: r.harvest_source === 'land_area' ? tr("Land used") : tr("Land required"), value: ha(r.land_ha) },
    { label: tr("Estimated revenue"), value: rm(r.revenue),
      sub: r.price_basis === 'grade' && r.effective_price_per_kg != null ? tr("Grade-weighted {0}/kg", rate(r.effective_price_per_kg)) : undefined },
    { label: tr("Total costs"), value: rm(r.total_cost) },
  ]
  const chart = [
    { name: tr("Revenue"), value: r.revenue, fill: '#166534' },
    { name: tr("Total costs"), value: r.total_cost, fill: '#9ca3af' },
    { name: tr("Profit"), value: r.profit, fill: r.profit < 0 ? '#dc2626' : r.profit > 0 ? '#16a34a' : '#6b7280' },
  ]

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
        <div className={`rounded-xl border px-5 py-4 ${profitBox}`}>
          <p className="text-xs font-medium uppercase tracking-wide text-gray-600">{tr("Expected profit")}</p>
          <p className={`mt-1 text-3xl font-bold tracking-tight tabular-nums break-words ${profitText}`}>{rm(r.profit)}</p>
          <p className="mt-1 text-xs text-gray-600">
            {r.profit_margin_percent != null ? tr("Profit margin {0}%", r.profit_margin_percent) : tr("Profit margin not defined (no revenue)")}
          </p>
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-3">
          {metrics.map((m) => (
            <div key={m.label} className="rounded-xl border border-gray-100 bg-white px-4 py-3 min-w-0">
              <dt className="text-xs text-gray-500">{m.label}</dt>
              <dd className="mt-0.5 text-lg font-semibold text-gray-900 tabular-nums leading-snug break-words">{m.value}</dd>
              {m.sub && <dd className="text-[11px] text-gray-500 truncate">{m.sub}</dd>}
            </div>
          ))}
        </dl>
      </div>

      {r.notes.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 space-y-1">
          {r.notes.map((n) => (
            <p key={n} className="flex gap-2 text-sm text-amber-900"><AlertTriangle size={14} className="shrink-0 mt-0.5" />{tr(n)}</p>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <More title={tr("Break-even point")}>
          {r.break_even_harvest_kg != null ? (
            <dl className="grid grid-cols-3 gap-3">
              {[
                [tr("Harvest"), kg(r.break_even_harvest_kg)],
                [tr("Marketable"), kg(r.break_even_marketable_kg ?? 0)],
                [tr("Land"), ha(r.break_even_land_ha ?? 0)],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-gray-500">{label}</dt>
                  <dd className="font-semibold text-gray-900 tabular-nums break-words">{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-gray-700">{tr("Not reachable: under these assumptions each extra harvested kg costs more than it earns.")}</p>
          )}
          <p className="mt-2 text-xs text-gray-500">{tr("The harvest at which expected revenue equals estimated costs.")}</p>
        </More>

        <More title={tr("Cost breakdown")}>
          <table className="w-full text-sm">
            <tbody>
              {r.cost_breakdown.map((c) => (
                <tr key={c.key} className="border-t border-gray-100 first:border-t-0">
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal align-top">
                    <span className="text-gray-900">{COST_LABEL[c.key]}</span>
                    <span className="block text-xs text-gray-500 break-words">{costBasis(c, r)}</span>
                  </th>
                  <td className={`py-1.5 text-right tabular-nums align-top whitespace-nowrap ${c.entered ? 'text-gray-900' : 'text-gray-400'}`}>
                    {c.entered ? rm(c.amount) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-gray-300">
                <th scope="row" className="pt-2 text-left font-semibold text-gray-900">{tr("Total costs")}</th>
                <td className="pt-2 text-right font-semibold tabular-nums text-gray-900 whitespace-nowrap">{rm(r.total_cost)}</td>
              </tr>
            </tfoot>
          </table>
          <div className="mt-4 h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#4b5563' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} width={64}
                  tickFormatter={(v: number) => `RM ${Math.abs(v) >= 1000 ? `${num(v / 1000, 1)}k` : num(v, 0)}`} />
                <ReferenceLine y={0} stroke="#9ca3af" />
                <Tooltip cursor={{ fill: '#f9fafb' }} contentStyle={{ fontSize: 12, borderRadius: 8 }}
                  formatter={(v) => [rm(Number(v)), '']} separator="" />
                <Bar dataKey="value" radius={[4, 4, 4, 4]} maxBarSize={64}>
                  {chart.map((d) => <Cell key={d.name} fill={d.fill} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </More>

        {r.grade_revenue && (
          <More title={tr("Revenue by grade")}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[360px] text-sm">
                <thead>
                  <tr className="text-xs text-gray-500">
                    <th className="text-left font-medium pb-1.5">{tr("Grade")}</th>
                    <th className="text-right font-medium pb-1.5 px-2">{tr("Share")}</th>
                    <th className="text-right font-medium pb-1.5 px-2">{tr("Marketable kg")}</th>
                    <th className="text-right font-medium pb-1.5 px-2">{tr("Price/kg")}</th>
                    <th className="text-right font-medium pb-1.5">{tr("Revenue")}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.grade_revenue.map((g) => (
                    <tr key={g.grade} className="border-t border-gray-100 tabular-nums">
                      <td className="py-1.5"><GradeBadge grade={g.grade} /></td>
                      <td className="py-1.5 px-2 text-right">{num(g.share_percent)}%</td>
                      <td className="py-1.5 px-2 text-right">{num(g.marketable_kg)}</td>
                      <td className="py-1.5 px-2 text-right">{rate(g.price_per_kg)}</td>
                      <td className="py-1.5 text-right whitespace-nowrap">{rm(g.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-gray-500">
              {r.grade_mix_source === 'historical' && r.grade_mix_history
                ? tr("Grade mix from {0} graded batches recorded {1} – {2}.", r.grade_mix_history.included_batches,
                    formatDate(r.grade_mix_history.period_start), formatDate(r.grade_mix_history.period_end))
                : tr("Grade mix entered as a planning assumption.")}
            </p>
          </More>
        )}

        <More title={tr("Calculation assumptions and formulas")}>
          {r.required_harvest_exact_kg != null && r.required_harvest_exact_kg !== r.harvest_kg && (
            <p className="mb-3 text-xs text-gray-600">
              {tr("The exact requirement is {0}; it is rounded up to whole kg and every figure above uses {1}.", kg(r.required_harvest_exact_kg), kg(r.harvest_kg))}
            </p>
          )}
          <ol className="space-y-2.5">
            {r.steps.map((s) => (
              <li key={s.label}>
                <p className="font-medium text-gray-900">{tr(s.label)}</p>
                <p className="text-xs text-gray-500 break-words">{s.formula}</p>
                <p className="text-xs text-gray-800 tabular-nums mt-0.5 break-words">{s.working}</p>
              </li>
            ))}
          </ol>
          <ul className="mt-3 pt-3 border-t border-gray-200 space-y-1 text-xs text-gray-600 list-disc pl-4">
            <li>{tr("Variable cost and labour per kg are charged per marketable kg; fertiliser and rental per hectare are charged on the land required; other fixed costs once per planning cycle.")}</li>
            <li>{tr("Each expense is entered once, in one unit, so nothing is counted twice. Leave labour out of the variable cost when you enter it separately.")}</li>
            <li>{tr("Expenses left blank are not included. PineTrack does not fill in prices, costs or yields for you.")}</li>
            <li>{tr("Money is rounded to RM 0.01, quantities to 0.01 kg and land to 0.001 ha; arithmetic is exact until then.")}
              {mode === 'target_profit' && tr(" The required harvest is rounded up to whole kg and required land is rounded up, so the target is still met.")}</li>
            <li>{tr("Calculation version")} {r.calculation_version}{tr(". Nothing is saved, and no farm records are changed.")}</li>
          </ul>
        </More>
      </div>
    </div>
  )
}

// ── What-if scenarios ────────────────────────────────────────────────────────

const SCENARIO_LABEL: Record<string, string> = {
  Conservative: tr("Conservative"), Expected: tr("Expected"), Optimistic: tr("Optimistic"),
}

const ASSUMPTION_FORMAT: Record<string, (n: number) => string> = {
  selling_price_per_kg: rate,
  variable_cost_per_kg: rate,
  labour_cost: rate,
  fertiliser_cost: rm,
  land_rental_per_ha: rm,
  fixed_cost: rm,
  marketable_yield_percent: (n) => `${num(n)}%`,
  productivity_kg_per_ha: (n) => `${num(n)} kg/ha`,
}

/**
 * Optional sensitivity check: the backend derives Conservative and Optimistic
 * versions of the calculated plan with fixed, documented rules, and calculates
 * all three with the same service as the main result.
 */
function WhatIfScenarios({ input }: { input: PlannerInput | null }) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<WhatIfResult | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open || !input) { setData(null); setError(''); return }
    const controller = new AbortController()
    setLoading(true)
    apiClient.getWhatIf(input, controller.signal)
      .then((d) => { setData(d); setError('') })
      .catch((err) => { if (!controller.signal.aborted) setError(apiErrorMessage(err, tr("Could not calculate the scenarios"))) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [open, input])

  const target = input?.mode === 'target_profit'
  const rows: { label: string; get: (r: PlannerResult) => string; strong?: boolean }[] = [
    { label: target ? tr("Required harvest") : tr("Harvest quantity"), get: (r) => kg(r.harvest_kg) },
    { label: target ? tr("Land required") : tr("Land"), get: (r) => ha(r.land_ha) },
    { label: tr("Expected revenue"), get: (r) => rm(r.revenue) },
    { label: tr("Total costs"), get: (r) => rm(r.total_cost) },
    { label: tr("Expected profit"), get: (r) => rm(r.profit), strong: true },
  ]

  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="what-if-panel"
        className="flex w-full items-center gap-2 px-5 py-3.5 text-left">
        <Scale size={15} className="text-gray-500" />
        <span className="text-sm font-semibold text-gray-900">{tr("Explore What-If Scenarios")}</span>
        <span className="text-xs text-gray-500">{tr("(Optional)")}</span>
        <ChevronRight size={16} className={`ml-auto text-gray-500 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>

      {open && (
        <div id="what-if-panel" className="border-t border-gray-100 p-5 space-y-4">
          <p className="text-xs text-gray-600 max-w-3xl">
            {target
              ? tr("The same target profit under less and more favourable assumptions: how much harvest and land each would need.")
              : tr("The same planned harvest under less and more favourable assumptions: how the profit would change.")}
            {' '}{tr("Expected is your calculated plan. These are hypothetical adjustments, not AI forecasts, market predictions or guarantees.")}
          </p>

          {!input ? (
            <p className="text-sm text-gray-500">{tr("Calculate a plan first to compare scenarios.")}</p>
          ) : error ? (
            <p className="flex gap-2 text-sm text-red-700"><AlertTriangle size={15} className="shrink-0 mt-0.5" />{error}</p>
          ) : !data ? (
            <p className="text-sm text-gray-400">{tr("Calculating scenarios…")}</p>
          ) : (
            <div className={loading ? 'opacity-70 transition-opacity' : ''}>
              <div className="overflow-x-auto -mx-5 px-5">
                <table className="w-full min-w-[480px] text-sm">
                  <thead>
                    <tr className="text-xs">
                      <th className="text-left font-medium text-gray-500 py-2 pr-3">{tr("Estimate")}</th>
                      {data.scenarios.map((s) => (
                        <th key={s.label} scope="col"
                          className={`text-right font-semibold py-2 px-2 ${s.label === 'Expected' ? 'bg-green-50 rounded-t-lg text-green-800' : 'text-gray-700'}`}>
                          {SCENARIO_LABEL[s.label] ?? s.label}{s.label === 'Expected' && <span className="block text-[10px] font-normal text-gray-500">{tr("your inputs")}</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.label} className="border-t border-gray-100">
                        <th scope="row" className={`text-left py-2 pr-3 whitespace-nowrap ${row.strong ? 'font-semibold text-gray-900' : 'font-normal text-gray-700'}`}>
                          {row.label}
                        </th>
                        {data.scenarios.map((s) => {
                          const r = s.result
                          const profitTone = row.strong && r ? (r.profit > 0 ? 'text-green-800' : r.profit < 0 ? 'text-red-700' : '') : ''
                          return (
                            <td key={s.label} className={`py-2 px-2 text-right tabular-nums whitespace-nowrap ${row.strong ? 'font-semibold' : ''} ${profitTone} ${s.label === 'Expected' ? 'bg-green-50' : ''}`}>
                              {r ? row.get(r) : '—'}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {data.scenarios.filter((s) => s.error).map((s) => (
                <p key={s.label} className="mt-3 flex gap-2 text-xs text-amber-900">
                  <AlertTriangle size={13} className="shrink-0 mt-px" /><span><span className="font-semibold">{SCENARIO_LABEL[s.label] ?? s.label}:</span> {s.error}</span>
                </p>
              ))}

              <details className="group mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm">
                <summary className="flex items-center gap-2 cursor-pointer list-none font-medium text-gray-800">
                  {tr("View Assumptions")}
                  <ChevronRight size={15} className="ml-auto text-gray-500 transition-transform group-open:rotate-90" />
                </summary>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[480px] text-xs">
                    <thead>
                      <tr className="text-gray-500">
                        <th className="text-left font-medium py-1.5 pr-3">{tr("Assumption")}</th>
                        {data.scenarios.map((s) => <th key={s.label} className="text-right font-medium py-1.5 px-2">{SCENARIO_LABEL[s.label] ?? s.label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {data.rules.map((rule) => (
                        <tr key={rule.field} className="border-t border-gray-200">
                          <th scope="row" className="text-left font-normal text-gray-700 py-1.5 pr-3">{tr(rule.label)}</th>
                          {data.scenarios.map((s) => {
                            const change = s.label === 'Conservative' ? rule.conservative : s.label === 'Optimistic' ? rule.optimistic : null
                            const value = s.inputs[rule.field]
                            return (
                              <td key={s.label} className="text-right py-1.5 px-2 tabular-nums text-gray-900 whitespace-nowrap">
                                {value != null ? (ASSUMPTION_FORMAT[rule.field] ?? num)(value) : '—'}
                                {change && <span className="block text-[10px] text-gray-500">{change}</span>}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className="mt-3 space-y-1 text-xs text-gray-600 list-disc pl-4">
                  <li>{tr("Prices, costs and productivity change by a percentage of your input; marketable yield changes by percentage points and stays between 1% and 100%.")}</li>
                  <li>{tr("Expenses you left blank stay blank, and each expense keeps the unit you entered it in. Grade prices all change by the same percentage.")}</li>
                  <li>{target ? tr("The target profit") : tr("The planned harvest or land area")} {tr("is the same in every scenario.")}</li>
                  <li>{tr("Each scenario is calculated with the same formulas as the main result.")}</li>
                  <li>{data.note}</li>
                </ul>
              </details>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function ProfitPlanner() {
  const [mode, setMode] = useState<PlannerMode>('target_profit')
  const [basis, setBasis] = useState<Basis>('harvest')
  const [values, setValues] = useState<Values>(EMPTY)
  const [labourBasis, setLabourBasis] = useState<LabourBasis>('per_marketable_kg')
  const [fertBasis, setFertBasis] = useState<FertiliserBasis>('per_hectare')
  const [grade, setGrade] = useState<GradeState>({ on: false, source: 'manual', prices: EMPTY_GRADES, mix: EMPTY_GRADES })
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [history, setHistory] = useState<HistoricalYield | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [calculated, setCalculated] = useState<{ input: PlannerInput; key: string; result: PlannerResult } | null>(null)
  const [calcError, setCalcError] = useState('')
  const [calculating, setCalculating] = useState(false)
  const [showErrors, setShowErrors] = useState(false)

  useEffect(() => {
    apiClient.getHistoricalYield(12)
      .then((h) => {
        setHistory(h)
        // Offer the recorded yield as the starting assumption; it can be overwritten
        if (h.available && h.marketable_yield_percent != null) {
          setValues((v) => (v.marketable_yield_percent ? v : { ...v, marketable_yield_percent: String(h.marketable_yield_percent) }))
        }
        if (h.grade_mix_available) setGrade((g) => ({ ...g, source: 'historical' }))
      })
      .catch((err) => setHistoryError(apiErrorMessage(err, tr("Historical yield could not be loaded. Enter the yield manually."))))
  }, [])

  const set = (key: FieldKey) => (v: string) => setValues((prev) => ({ ...prev, [key]: v }))
  const historyMix = history?.grade_mix_available ? history.grade_mix_percent : null
  const { input, errors, mixTotal } = useMemo(
    () => buildInput(mode, basis, values, labourBasis, fertBasis, grade, historyMix),
    [mode, basis, values, labourBasis, fertBasis, grade, historyMix],
  )
  const inputKey = input ? JSON.stringify(input) : ''
  const stale = !!calculated && calculated.key !== inputKey
  // Field errors show as soon as a value is typed; "required" only after a calculate attempt
  const visible = (k: keyof Errors) => errors[k]

  // A result for the other mode would be misleading next to these inputs
  useEffect(() => { setCalculated(null); setCalcError('') }, [mode])

  async function calculate(e?: React.FormEvent) {
    e?.preventDefault()
    setShowErrors(true)
    if (!input) return
    setCalculating(true)
    try {
      const result = await apiClient.calculatePlan(input)
      setCalculated({ input, key: inputKey, result })
      setCalcError('')
    } catch (err) {
      setCalculated(null)
      setCalcError(apiErrorMessage(err, tr("Could not calculate this plan")))
    } finally {
      setCalculating(false)
    }
  }

  const historyInUse = !!history?.available && values.marketable_yield_percent === String(history.marketable_yield_percent)
  const labourUnit = LABOUR_BASIS.find((b) => b.value === labourBasis)!.unit
  const fertUnit = FERTILISER_BASIS.find((b) => b.value === fertBasis)!.unit
  const expensesEntered = (['labour_cost', 'fertiliser_cost', 'land_rental_per_ha', 'fixed_cost'] as const)
    .filter((k) => values[k].trim() !== '').length
  const missingBasics = showErrors && !input && Object.keys(errors).length === 0

  const advancedCount = expensesEntered + (grade.on ? 1 : 0)

  return (
    <AdminLayout>
      <div className="space-y-5 max-w-5xl">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900">{tr("Harvest & Profit Planner")}</h1>
          <p className="text-sm sm:text-base text-gray-500 mt-1">
            {tr("Plan a harvest and see the expected revenue, costs and profit. Estimates only.")}
          </p>
        </div>

        {/* 1. Choose a goal */}
        <div role="tablist" aria-label={tr("Planning mode")} className="inline-flex flex-wrap rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
          {([
            ['target_profit', tr("Target Profit"), Target],
            ['forecast', tr("Harvest Forecast"), TrendingUp],
          ] as const).map(([m, label, Icon]) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                mode === m ? 'bg-green-800 text-white' : 'text-gray-600 hover:text-gray-900'
              }`}>
              <Icon size={15} /> {label}
            </button>
          ))}
        </div>

        {/* 2. Enter values */}
        <form onSubmit={calculate} noValidate className="bg-white rounded-2xl border border-gray-100 shadow-sm">
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4">
            {mode === 'target_profit' ? (
              <NumberField id="target_profit" label={tr("Target profit")} unit="RM" value={values.target_profit}
                onChange={set('target_profit')} error={visible('target_profit')}
                help={tr("The profit you want for this planning cycle, after all the costs entered below.")} />
            ) : (
              <div>
                <div role="radiogroup" aria-label={tr("Plan from")} className="mb-2 flex flex-wrap gap-x-4 text-xs font-medium text-gray-600">
                  {([['harvest', tr("Planned harvest")], ['land', tr("Available land")]] as const).map(([b, label]) => (
                    <label key={b} className="inline-flex items-center gap-1.5">
                      <input type="radio" name="basis" checked={basis === b} onChange={() => setBasis(b)} className="accent-green-700" />
                      {label}
                    </label>
                  ))}
                </div>
                {basis === 'harvest' ? (
                  <NumberField id="planned_harvest_kg" label={tr("Planned harvest quantity")} unit="kg" value={values.planned_harvest_kg}
                    onChange={set('planned_harvest_kg')} error={visible('planned_harvest_kg')} />
                ) : (
                  <NumberField id="land_area_ha" label={tr("Available land area")} unit="ha" value={values.land_area_ha}
                    onChange={set('land_area_ha')} error={visible('land_area_ha')} />
                )}
              </div>
            )}
            <NumberField id="selling_price_per_kg" label={tr("Selling price")} unit={tr("RM / kg")} value={values.selling_price_per_kg}
              onChange={set('selling_price_per_kg')} error={grade.on ? undefined : visible('selling_price_per_kg')} disabled={grade.on}
              help={tr("Average price received per marketable kg, across all grades sold.")}
              hint={grade.on ? <p className="mt-1 text-xs text-gray-500">{tr("Using grade prices (Advanced Options).")}</p> : undefined} />
            <NumberField id="marketable_yield_percent" label={tr("Expected marketable yield")} unit="%" value={values.marketable_yield_percent}
              onChange={set('marketable_yield_percent')} error={visible('marketable_yield_percent')}
              help={tr("The share of harvested weight that can be sold (Grades AA to D) after rejection and spoilage. It is rarely 100%, even though all five grades are sold.")}
              hint={<HistoryHint history={history} error={historyError} inUse={historyInUse}
                onUse={() => history?.marketable_yield_percent != null && set('marketable_yield_percent')(String(history.marketable_yield_percent))} />} />
            <NumberField id="productivity_kg_per_ha" label={tr("Expected productivity")} unit={tr("kg / ha")} value={values.productivity_kg_per_ha}
              onChange={set('productivity_kg_per_ha')} error={visible('productivity_kg_per_ha')}
              help={tr("Harvested weight per hectare in one planning cycle, before grading. Used to work out the land needed.")} />
            <NumberField id="variable_cost_per_kg" label={tr("Variable cost")} unit={tr("RM / marketable kg")} value={values.variable_cost_per_kg}
              onChange={set('variable_cost_per_kg')} error={visible('variable_cost_per_kg')}
              help={tr("Costs that grow with each kilogram sold, such as packing and handling. Leave labour out if you enter it under Additional Farm Expenses.")} />
          </div>

          {/* Advanced options: extra costs and grade pricing, closed by default */}
          <div className="border-t border-gray-100">
            <button type="button" onClick={() => setAdvancedOpen((o) => !o)} aria-expanded={advancedOpen} aria-controls="advanced-panel"
              className="flex w-full items-center gap-2 px-5 py-3 text-left hover:bg-gray-50">
              <SlidersHorizontal size={15} className="text-gray-500" />
              <span className="text-sm font-semibold text-gray-900">{tr("Advanced Options")}</span>
              <span className="text-xs text-gray-500">
                {advancedCount ? tr("{0} in use", advancedCount) : tr("Extra costs and grade prices (optional)")}
              </span>
              <ChevronRight size={16} className={`ml-auto text-gray-500 transition-transform ${advancedOpen ? 'rotate-90' : ''}`} />
            </button>
            {advancedOpen && (
              <div id="advanced-panel" className="grid grid-cols-1 lg:grid-cols-2 gap-6 px-5 pb-5 pt-1">
                <fieldset className="min-w-0">
                  <legend className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">{tr("Additional costs")}</legend>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
                    <Select id="labour_basis" label={tr("Labour paid")} value={labourBasis} options={LABOUR_BASIS} onChange={setLabourBasis} />
                    <NumberField id="labour_cost" label={tr("Labour cost")} unit={labourUnit} value={values.labour_cost}
                      onChange={set('labour_cost')} error={visible('labour_cost')} />
                    {labourBasis === 'per_worker_day' && (
                      <NumberField id="labour_worker_days" label={tr("Worker-days per cycle")} unit={tr("days")} value={values.labour_worker_days}
                        onChange={set('labour_worker_days')} error={visible('labour_worker_days')}
                        help={tr("Workers x days worked in the planning cycle, e.g. 4 workers for 10 days = 40.")} />
                    )}
                    <Select id="fertiliser_basis" label={tr("Fertiliser basis")} value={fertBasis} options={FERTILISER_BASIS} onChange={setFertBasis} />
                    <NumberField id="fertiliser_cost" label={tr("Fertiliser cost")} unit={fertUnit} value={values.fertiliser_cost}
                      onChange={set('fertiliser_cost')} error={visible('fertiliser_cost')} />
                    <NumberField id="land_rental_per_ha" label={tr("Land rental")} unit={tr("RM / ha / cycle")} value={values.land_rental_per_ha}
                      onChange={set('land_rental_per_ha')} error={visible('land_rental_per_ha')}
                      help={tr("Rent for one hectare over one planning cycle. It is charged on the land the plan needs.")} />
                    <NumberField id="fixed_cost" label={tr("Other fixed costs")} unit={tr("RM / cycle")} value={values.fixed_cost}
                      onChange={set('fixed_cost')} error={visible('fixed_cost')}
                      help={tr("Costs that do not change with the harvest size, such as equipment upkeep or utilities, for one planning cycle.")} />
                  </div>
                  <p className="mt-2 text-xs text-gray-500">{tr("Blank costs are not included.")}</p>
                </fieldset>
                <fieldset className="min-w-0 lg:border-l lg:border-gray-100 lg:pl-6">
                  <legend className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">{tr("Grade-based pricing")}</legend>
                  <GradePricingFields grade={grade} setGrade={setGrade} history={history} error={errors.grades} mixTotal={mixTotal} />
                </fieldset>
              </div>
            )}
          </div>

          {/* 3. Calculate */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 border-t border-gray-100 px-5 py-3">
            <div className="text-xs text-red-700">
              {missingBasics && <p>{tr("Fill in every basic planning input to calculate.")}</p>}
              {showErrors && errors.grades && !advancedOpen && <p>{errors.grades}</p>}
            </div>
            <button type="submit" disabled={calculating}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-green-800 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-green-900 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2">
              <Calculator size={16} /> {calculating ? tr("Calculating…") : stale ? tr("Recalculate") : tr("Calculate")}
            </button>
          </div>
        </form>

        {/* 4. View results */}
        <section aria-live="polite" aria-label={tr("Estimated results")}>
          {calcError ? (
            <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />{calcError}
            </div>
          ) : calculated ? (
            <>
              {stale && (
                <p className="mb-3 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertTriangle size={14} className="shrink-0" />{tr("The inputs have changed. Calculate again to update these results.")}
                </p>
              )}
              <div className={stale ? 'opacity-60' : ''}><Results r={calculated.result} mode={calculated.input.mode} /></div>
              <p className="mt-3 text-xs text-gray-500">{calculated.result.disclaimer}</p>
            </>
          ) : (
            <div className="flex items-center gap-3 rounded-xl border border-dashed border-gray-300 bg-white/60 px-4 py-3 text-sm text-gray-500">
              <Calculator size={18} className="shrink-0 text-orange-500" />
              {mode === 'target_profit'
                ? tr("Enter your target and press Calculate to see the harvest, land and profit you need.")
                : tr("Enter your plan and press Calculate to see the expected revenue, costs and profit.")}
            </div>
          )}
        </section>

        {/* What-if, only once there are results */}
        {calculated && <WhatIfScenarios input={!stale ? calculated.input : null} />}
      </div>
    </AdminLayout>
  )
}
