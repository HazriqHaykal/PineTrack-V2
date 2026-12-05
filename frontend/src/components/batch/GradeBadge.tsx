import { tr } from '../../i18n'
export type Grade = 'AA' | 'A' | 'B' | 'C' | 'D'
/** Seri Nenas Farm's five grades, best first. The farmer grades by hand, mainly on fruit size and weight. */
export const GRADES: Grade[] = ['AA', 'A', 'B', 'C', 'D']

/**
 * The single source of grade colours for admin and worker pages:
 * AA dark green, A green, B blue, C amber, D red. `accent` is a left border for grade inputs.
 * Every grade is marketable under the farm policy; D is the smallest fruit, not waste.
 */
export const GRADE_META: Record<Grade, { badge: string; dot: string; accent: string; meaning: string }> = {
  AA: { badge: 'bg-green-100 text-green-900 ring-green-300', dot: 'bg-green-900', accent: 'border-l-green-900', meaning: tr("Top size and weight") },
  A:  { badge: 'bg-green-50 text-green-800 ring-green-200',  dot: 'bg-green-600', accent: 'border-l-green-600', meaning: tr("Large fruit") },
  B:  { badge: 'bg-blue-50 text-blue-800 ring-blue-200',     dot: 'bg-blue-500',  accent: 'border-l-blue-500',  meaning: tr("Medium fruit") },
  C:  { badge: 'bg-amber-50 text-amber-800 ring-amber-200',  dot: 'bg-amber-500', accent: 'border-l-amber-500', meaning: tr("Small fruit") },
  D:  { badge: 'bg-red-50 text-red-800 ring-red-200',        dot: 'bg-red-500',   accent: 'border-l-red-500',   meaning: tr("Smallest, still marketable") },
}

/** Same colours as the badge dots, for charts (Tailwind green-900, green-600, blue-500, amber-500, red-500, gray-400) */
export const GRADE_HEX: Record<Grade | 'ungraded', string> = {
  AA: '#14532d', A: '#16a34a', B: '#3b82f6', C: '#f59e0b', D: '#ef4444', ungraded: '#9ca3af',
}

/** Colours for the non-grade parts of a breakdown, shared by every grading bar */
export const REJECTED_DOT = 'bg-gray-600'
export const PENDING_DOT = 'bg-gray-300'

/**
 * The backend stores the grade as free text and defaults to "ungraded", so
 * values like "a", " AA ", or "Grade A" can appear. Reduce any of them to the
 * raw grade, or null when the batch is ungraded or the value is unknown.
 */
export function normalizeGrade(value?: string | null): Grade | null {
  const v = (value ?? '').trim().toUpperCase().replace(/^GRADE\s*/, '')
  return (GRADES as string[]).includes(v) ? (v as Grade) : null
}

/** Overall label of a batch whose grading breakdown holds more than one grade */
export const MIXED_META = { badge: 'bg-slate-50 text-slate-800 ring-slate-300', dot: 'bg-slate-500', meaning: tr("Several grades; see the grading breakdown") }

export const isMixed = (value?: string | null) => (value ?? '').trim().toLowerCase() === 'mixed'

export default function GradeBadge({ grade }: { grade?: string | null }) {
  const g = normalizeGrade(grade)
  const mixed = !g && isMixed(grade)
  const cls = g ? GRADE_META[g].badge : mixed ? MIXED_META.badge : 'bg-gray-50 text-gray-600 ring-gray-200'
  return (
    <span
      title={g ? GRADE_META[g].meaning : mixed ? MIXED_META.meaning : tr("Not graded yet")}
      className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-md text-xs font-medium ring-1 ring-inset ${cls}`}
    >
      {g ? tr("Grade {0}", g) : mixed ? tr("Mixed Grades") : tr("Ungraded")}
    </span>
  )
}
