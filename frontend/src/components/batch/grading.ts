import { GradeLetter, GradeQuantities } from '../../types'
import { GRADES } from './GradeBadge'

import { tr } from '../../i18n'
/** The five grade inputs as typed, so a blank stays blank */
export type GradeInputs = Record<GradeLetter, string>

export const EMPTY_GRADE_INPUTS: GradeInputs = { AA: '', A: '', B: '', C: '', D: '' }

/** Pre-fill the inputs from a saved breakdown (a grade with no stored row stays blank) */
export function gradeInputsFrom(q: Partial<Record<GradeLetter, number>> | null | undefined): GradeInputs {
  if (!q) return { ...EMPTY_GRADE_INPUTS }
  return Object.fromEntries(GRADES.map((g) => [g, q[g] ? String(q[g]) : ''])) as GradeInputs
}

// Weights are compared in hundredths of a kg, matching the backend's 0.01 kg
// precision, so 50.1 + 30.1 + 10.05 + 10.05 equals 100.3 exactly
const hundredths = (value: string | number) => Math.round(Number(value) * 100)
const fromHundredths = (n: number) => n / 100

export const fmtKg = (n: number | null | undefined) =>
  `${(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} kg`

export interface GradingPreview {
  /** Nothing typed: the batch is saved as not graded yet */
  empty: boolean
  /** Problem to fix before saving, or null */
  error: string | null
  /** No error: the classified kg fit within the harvested total */
  reconciled: boolean
  harvested: number
  /** Sum of the grades */
  graded: number
  /** Harvested kg not classified yet (grades + damaged/rejected < harvested) */
  pending: number
  marketable: number
  /** Grades the marketability policy excludes (none under the farm's current policy) */
  nonMarketable: number
  /** Damaged / rejected kg sorted out at grading (not in any grade) */
  sortedOut: number
  /** Marketable / harvested x 100, pending kg included in the denominator */
  yieldPercent: number | null
}

/**
 * Live preview of FR09 for the forms:
 *   Total harvested = Marketable + Damaged/Rejected + Pending classification
 * The backend recalculates on save and its figures are the ones shown afterwards.
 */
export function previewGrading(
  total: string, inputs: GradeInputs, marketableGrades: GradeLetter[], nonMarketable = '',
): GradingPreview {
  const harvested = total.trim() === '' ? NaN : hundredths(total)
  const typed = GRADES.filter((g) => (inputs[g] ?? '').trim() !== '')
  const values = Object.fromEntries(GRADES.map((g) => [g, typed.includes(g) ? hundredths(inputs[g]) : 0])) as Record<GradeLetter, number>
  const sortedOut = nonMarketable.trim() === '' ? 0 : hundredths(nonMarketable)
  const graded = GRADES.reduce((s, g) => s + values[g], 0)
  const accounted = graded + (Number.isFinite(sortedOut) ? sortedOut : 0)
  const marketable = marketableGrades.reduce((s, g) => s + values[g], 0)
  const validTotal = Number.isFinite(harvested) && harvested > 0
  const base = {
    harvested: validTotal ? fromHundredths(harvested) : 0,
    graded: fromHundredths(graded),
    pending: validTotal ? fromHundredths(Math.max(harvested - accounted, 0)) : 0,
    marketable: fromHundredths(marketable),
    nonMarketable: fromHundredths(graded - marketable),
    sortedOut: Number.isFinite(sortedOut) ? fromHundredths(sortedOut) : 0,
  }

  if (typed.length === 0 && nonMarketable.trim() === '') {
    return { ...base, empty: true, error: null, reconciled: false, yieldPercent: null }
  }

  let error: string | null = null
  const bad = typed.find((g) => !Number.isFinite(values[g]))
  const negative = typed.find((g) => values[g] < 0)
  const parts = sortedOut ? tr("grades and damaged / rejected kg") : tr("grades")
  if (bad) error = tr("Grade {0} must be a number.", bad)
  else if (negative) error = tr("Grade {0} cannot be negative.", negative)
  else if (!Number.isFinite(sortedOut)) error = tr("Damaged / rejected must be a number.")
  else if (sortedOut < 0) error = tr("Damaged / rejected cannot be negative.")
  else if (!validTotal) error = tr("Enter the total harvested quantity first.")
  else if (accounted === 0) error = tr("Enter the quantity of at least one grade.")
  else if (accounted > harvested) {
    error = tr("The {0} total {1}, which is {2} more than the {3} harvested.",
      parts, fmtKg(fromHundredths(accounted)), fmtKg(fromHundredths(accounted - harvested)), fmtKg(base.harvested))
  }

  const reconciled = error === null
  return {
    ...base,
    empty: false,
    error,
    reconciled,
    yieldPercent: reconciled ? Math.round((marketable / harvested) * 10000) / 100 : null,
  }
}

/** Waste types a farmer can give for damaged / rejected fruit (backend SORTED_OUT_WASTE_TYPES) */
export const NON_MARKETABLE_REASONS = [
  { value: 'damaged', label: tr("Damaged") },
  { value: 'rotten', label: tr("Rotten") },
  { value: 'overripe', label: tr("Overripe") },
  { value: 'other', label: tr("Other") },
] as const

/** Request payload: blanks become 0 once any grade is entered; undefined when nothing was entered */
export function gradesPayload(inputs: GradeInputs, nonMarketable = ''): GradeQuantities | undefined {
  if (GRADES.every((g) => (inputs[g] ?? '').trim() === '') && nonMarketable.trim() === '') return undefined
  return Object.fromEntries(GRADES.map((g) => [g, (inputs[g] ?? '').trim() === '' ? 0 : Number(inputs[g])])) as GradeQuantities
}

export const sameGrades = (a: GradeInputs, b: GradeInputs) =>
  GRADES.every((g) => hundredths(a[g] || 0) === hundredths(b[g] || 0))
