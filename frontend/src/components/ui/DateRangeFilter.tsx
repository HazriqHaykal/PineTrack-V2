import * as Popover from '@radix-ui/react-popover'
import { CalendarDays, ChevronDown, X } from 'lucide-react'

import { tr, locale } from '../../i18n'

const short = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/**
 * One toolbar button for a from/to date range, the same height as the toolbar
 * selects. The two date inputs open in a small popover.
 */
export default function DateRangeFilter({ from, to, onChange, className = '' }: {
  from: string; to: string; onChange: (from: string, to: string) => void; className?: string
}) {
  const active = !!from || !!to
  const text = !active ? tr("Any date")
    : from && to ? `${short(from)} – ${short(to)}`
    : from ? tr("From {0}", short(from)) : tr("Until {0}", short(to))
  const invalid = !!from && !!to && from > to
  const inputCls = 'mt-1 w-full h-10 px-3 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-green-500'

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" aria-label={tr("Filter by date")}
          className={`group inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-sm shadow-sm whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500 ${
            active ? 'border-green-600 bg-green-50 text-green-900' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'} ${className}`}>
          <CalendarDays size={15} strokeWidth={1.75} className={active ? 'text-green-700' : 'text-gray-400'} />
          <span className="truncate">{text}</span>
          <ChevronDown size={14} className="ml-auto text-gray-400 transition-transform group-data-[state=open]:rotate-180" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={8}
          className="z-50 w-[min(18rem,calc(100vw-16px))] rounded-xl border border-gray-200 bg-white p-4 shadow-lg focus:outline-none">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium text-gray-700">{tr("From")}
              <input type="date" value={from} max={to || undefined} onChange={(e) => onChange(e.target.value, to)} className={inputCls} />
            </label>
            <label className="text-xs font-medium text-gray-700">{tr("To")}
              <input type="date" value={to} min={from || undefined} onChange={(e) => onChange(from, e.target.value)} className={inputCls} />
            </label>
          </div>
          {invalid && <p className="mt-2 text-xs text-red-700">{tr("The start date is after the end date.")}</p>}
          <div className="mt-3 flex items-center justify-between border-t border-gray-100 pt-3">
            <button type="button" disabled={!active} onClick={() => onChange('', '')}
              className="inline-flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-900 disabled:text-gray-300">
              <X size={14} /> {tr("Clear")}
            </button>
            <Popover.Close className="inline-flex min-h-[36px] items-center rounded-lg bg-green-800 px-4 text-sm font-semibold text-white hover:bg-green-900">
              {tr("Done")}
            </Popover.Close>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
