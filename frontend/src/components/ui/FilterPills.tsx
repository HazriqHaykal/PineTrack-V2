import { tr } from '../../i18n'

export interface FilterPill<T extends string> {
  value: T
  label: string
  count?: number
  /** Optional colour dot, e.g. a status colour */
  dot?: string
}

/** Rounded green filter pills with counts, as on the Harvest page */
export default function FilterPills<T extends string>({ label = tr("Filter by status"), value, onChange, pills, loading }: {
  label?: string
  value: T
  onChange: (v: T) => void
  pills: FilterPill<T>[]
  loading?: boolean
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {pills.map((p) => {
        const on = value === p.value
        return (
          <button key={p.value} type="button" aria-pressed={on} onClick={() => onChange(p.value)}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
              on ? 'bg-green-800 text-white' : 'bg-green-50 text-green-900 hover:bg-green-100'}`}>
            {p.dot && <span className={`h-1.5 w-1.5 rounded-full ${p.dot} ${on ? 'ring-1 ring-white/70' : ''}`} aria-hidden />}
            {p.label}
            {p.count !== undefined && (
              <span className={`tabular-nums ${on ? 'text-white/80' : 'text-green-900/60'}`}>{loading ? '—' : p.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
