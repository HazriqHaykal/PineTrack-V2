import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Download } from 'lucide-react'
import { tr } from '../../i18n'

/** Same card style as the Dashboard */
export const CARD = 'rounded-2xl border border-[#dfe9e2] bg-white shadow-[0_1px_3px_rgba(20,83,45,.07)] min-w-0'
export const TOOLTIP_STYLE = { fontSize: 12, borderRadius: 8, border: '1px solid #dfe9e2', boxShadow: '0 1px 3px rgba(20,83,45,.07)' }

/** Green only; grey for neutral or overdue */
export const GREEN = { main: '#166534', mid: '#4ade80', light: '#bbf7d0', grey: '#d1d5db', greyDark: '#9ca3af' }

export function KpiTile({ label, value, sub, change }: {
  label: string; value: string; sub?: string
  /** Shown only when the previous period has data */
  change?: { text: string; good: boolean } | null
}) {
  return (
    <div className={`${CARD} px-4 py-3.5`}>
      <p className="text-xs font-medium text-gray-500 truncate">{label}</p>
      <p className="mt-1 text-2xl sm:text-[26px] font-bold tracking-tight text-green-900 tabular-nums leading-tight truncate">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-gray-500 truncate">{sub}</p>}
      {change && (
        <p className="mt-0.5 text-xs truncate">
          <span className={`font-semibold tabular-nums ${change.good ? 'text-green-700' : 'text-gray-600'}`}>{change.text}</span>
          <span className="text-gray-400"> {tr("vs previous 30 days")}</span>
        </p>
      )}
    </div>
  )
}

export function Card({ title, sub, children, footer }: {
  title: string; sub: string; children: React.ReactNode; footer?: React.ReactNode
}) {
  return (
    <section className={`${CARD} p-5 flex flex-col`}>
      <h3 className="font-semibold text-gray-900">{title}</h3>
      <p className="text-xs text-gray-500 mt-0.5 mb-4">{sub}</p>
      <div className="flex-1 min-w-0">{children}</div>
      {footer && <div className="mt-3 text-xs text-gray-500">{footer}</div>}
    </section>
  )
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="flex min-h-[160px] items-center justify-center text-center text-sm text-gray-400">{children}</p>
}

export interface HBarRow {
  key: string; label: string; value: number; detail: string
  /** grey for "not recorded" style rows */
  muted?: boolean
}

/** Horizontal bars, largest first; the top row is dark green, the rest lighter */
export function HBarList({ rows, sort = true }: { rows: HBarRow[]; sort?: boolean }) {
  const list = sort ? [...rows].sort((a, b) => b.value - a.value) : rows
  const max = Math.max(1, ...list.map((r) => r.value))
  const topValue = Math.max(...list.map((r) => r.value))
  return (
    <ul className="space-y-3.5">
      {list.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className={`font-medium truncate ${r.muted ? 'text-gray-500' : 'text-gray-900'}`}>{r.label}</span>
            <span className="shrink-0 text-xs text-gray-600 tabular-nums">{r.detail}</span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-gray-100" aria-hidden>
            <div className="h-2 rounded-full" style={{
              width: `${(r.value / max) * 100}%`,
              background: r.muted ? GREEN.grey : r.value === topValue && r.value > 0 ? GREEN.main : GREEN.mid,
            }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Small "label: value" rows */
export function StatRows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="space-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3 border-b border-gray-100 pb-2 last:border-0">
          <dt className="text-gray-600">{k}</dt>
          <dd className="font-semibold text-gray-900 tabular-nums text-right">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Segmented control, green when active; a radio group for keyboard users */
export function SegmentedSwitch<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`${CARD} inline-flex p-1 gap-1`}>
      {options.map((o) => {
        const active = o.value === value
        return (
          <button key={o.value} role="radio" aria-checked={active} onClick={() => onChange(o.value)}
            className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700 ${
              active ? 'bg-green-800 text-white shadow-sm' : 'text-gray-700 hover:bg-green-50'}`}>
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** Underline tabs; one section visible at a time */
export function SectionTabs<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto -mb-px">
      {options.map((o) => {
        const active = o.value === value
        return (
          <button key={o.value} role="tab" aria-selected={active} onClick={() => onChange(o.value)}
            className={`min-h-[44px] shrink-0 px-3 border-b-2 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700 ${
              active ? 'border-green-800 text-green-900' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** One Export PDF button; with more than one report it opens a small menu */
export function ExportMenu({ items, onExport }: {
  items: { type: string; label: string }[]; onExport: (type: string) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [open])

  const button = 'inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#dfe9e2] bg-white px-4 text-sm font-semibold text-gray-800 shadow-[0_1px_3px_rgba(20,83,45,.07)] hover:bg-green-50/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700'

  if (items.length === 1) {
    return <button className={button} onClick={() => onExport(items[0].type)} title={tr("PDF covers the last 30 days")}>
      <Download size={16} /> {tr("Export PDF")}
    </button>
  }
  return (
    <div ref={ref} className="relative">
      <button className={button} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Download size={16} /> {tr("Export PDF")} <ChevronDown size={14} className="text-gray-500" />
      </button>
      {open && (
        <div role="menu" className={`${CARD} absolute right-0 z-20 mt-2 w-60 p-1.5 shadow-lg`}>
          <p className="px-3 pt-1.5 pb-2 text-xs text-gray-500">{tr("PDF covers the last 30 days")}</p>
          {items.map((it) => (
            <button key={it.type} role="menuitem" onClick={() => { setOpen(false); onExport(it.type) }}
              className="flex w-full min-h-[44px] items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-gray-800 hover:bg-green-50 focus:outline-none focus-visible:bg-green-50">
              <Download size={14} className="text-green-800" /> {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
