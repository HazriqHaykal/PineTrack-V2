import { tr } from '../../i18n'
export type Grade = 'AA' | 'A' | 'B' | 'C' | 'D'
/** Seri Nenas Farm's five grades, best first. The farmer grades by hand, mainly on fruit size and weight. */
export const GRADES: Grade[] = ['AA', 'A', 'B', 'C', 'D']

/**
 * The single source of grade colours for admin and worker pages.
 * Every grade is marketable under the farm policy (D is the smallest fruit, not waste),
 * so all five share one neutral badge. Dots, chart fills and the `accent` left border
 * (for grade inputs) use a green ramp, darkest for AA, spaced two shades apart so
 * neighbouring grades stay easy to tell apart.
 */
const GRADE_BADGE = 'bg-white text-gray-800 ring-gray-300'

export const GRADE_META: Record<Grade, { badge: string; dot: string; accent: string; meaning: string }> = {
  AA: { badge: GRADE_BADGE, dot: 'bg-green-950', accent: 'border-l-green-950', meaning: tr("Top size and weight") },
  A:  { badge: GRADE_BADGE, dot: 'bg-green-800', accent: 'border-l-green-800', meaning: tr("Large fruit") },
  B:  { badge: GRADE_BADGE, dot: 'bg-green-600', accent: 'border-l-green-600', meaning: tr("Medium fruit") },
  C:  { badge: GRADE_BADGE, dot: 'bg-green-400', accent: 'border-l-green-400', meaning: tr("Small fruit") },
  D:  { badge: GRADE_BADGE, dot: 'bg-green-200', accent: 'border-l-green-200', meaning: tr("Smallest, still marketable") },
}

/** Same colours as the badge dots, for charts (Tailwind green-950, green-800, green-600, green-400, green-200, gray-400) */
export const GRADE_HEX: Record<Grade | 'ungraded', string> = {
  AA: '#052e16', A: '#166534', B: '#16a34a', C: '#4ade80', D: '#bbf7d0', ungraded: '#9ca3af',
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
