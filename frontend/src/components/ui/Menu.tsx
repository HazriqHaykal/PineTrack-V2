import { ReactNode, useEffect, useId, useRef, useState } from 'react'

export interface MenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  disabled?: boolean
  /** Shown under the label, e.g. why the item is disabled */
  hint?: string
  danger?: boolean
}

/**
 * A small dropdown menu: touch-sized rows, closes on Escape or a tap outside,
 * arrow keys move between items, and focus returns to the button on close.
 */
export default function Menu({ trigger, label, items, align = 'right', buttonClassName = '', disabled = false }: {
  /** Button content (icon and/or text) */
  trigger: ReactNode
  /** Accessible name of the button */
  label: string
  items: MenuItem[]
  align?: 'left' | 'right'
  buttonClassName?: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()

  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) close(false) }
    document.addEventListener('pointerdown', outside)
    // Focus the first enabled item
    list.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close() ; return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const buttons = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])
    if (!buttons.length) return
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1
      : (at + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next].focus()
  }

  return (
    <div ref={root} className="relative inline-block" onKeyDown={onKeyDown}>
      <button ref={button} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? id : undefined} disabled={disabled} onClick={() => setOpen((v) => !v)} className={buttonClassName}>
        {trigger}
      </button>
      {open && (
        <div ref={list} id={id} role="menu" aria-label={label}
          className={`absolute z-[1100] mt-1.5 min-w-[220px] rounded-xl border border-gray-200 bg-white p-1 shadow-lg ${
            align === 'right' ? 'right-0' : 'left-0'}`}>
          {items.map((item) => (
            <button key={item.label} type="button" role="menuitem" disabled={item.disabled}
              onClick={() => { close(); item.onSelect() }}
              className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm min-h-[44px] disabled:cursor-not-allowed disabled:opacity-50 ${
                item.danger ? 'text-red-700 hover:bg-red-50 focus:bg-red-50' : 'text-gray-800 hover:bg-green-50 focus:bg-green-50'} focus:outline-none`}>
              {item.icon && <span className="mt-0.5 shrink-0">{item.icon}</span>}
              <span className="min-w-0">
                <span className="block font-medium">{item.label}</span>
                {item.hint && <span className="block text-xs font-normal text-gray-500">{item.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
