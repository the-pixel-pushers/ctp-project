import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { FacetRow } from '../lib/cull'

interface FacetMenuProps {
  row: FacetRow
  /** Chosen option value; null = any. */
  value: string | null
  /** Live count per option value, given the other filters. */
  counts: Map<string, number>
  onChange: (value: string | null) => void
  /** Which edge the menu lines up with. */
  align?: 'left' | 'right'
}

/** A chip filter folded into a dropdown: the button shows the row and its current value. */
export function FacetMenu({ row, value, counts, onChange, align = 'left' }: FacetMenuProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  // Close on a click outside or Escape. Escape is caught before the gallery's shortcuts see it.
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const chosen = row.options.find((o) => o.value === value)

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`inline-flex items-center gap-2 border px-3 py-1.5 text-[13px] transition-colors duration-150 cursor-pointer ${
          chosen
            ? 'border-white bg-white font-semibold text-black'
            : open
              ? 'border-line-strong text-white'
              : 'border-line text-neutral-400 hover:border-line-strong hover:text-white'
        }`}
      >
        {row.label}
        {chosen && <span className="font-normal text-black/60">{chosen.label}</span>}
        <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} strokeWidth={1.75} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={row.label}
          className={`absolute top-full z-30 mt-1 max-h-72 w-max min-w-full overflow-y-auto border border-line-strong bg-raised py-1 shadow-md shadow-black/40 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {[null, ...row.options].map((option) => {
            const v = option?.value ?? null
            const active = value === v
            const n = option ? (counts.get(option.value) ?? 0) : null
            return (
              <button
                key={v ?? 'any'}
                role="option"
                aria-selected={active}
                disabled={n === 0 && !active}
                onClick={() => {
                  onChange(v)
                  setOpen(false)
                }}
                className="flex w-full items-center gap-3 px-3 py-1.5 text-left text-[13px] text-neutral-300 hover:bg-white/[0.06] hover:text-white cursor-pointer disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-neutral-300"
              >
                <Check className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-accent-ink' : 'invisible'}`} strokeWidth={2} />
                <span className="flex-1">{option ? option.label : 'Any'}</span>
                {n !== null && <span className="font-mono text-[11px] text-neutral-500">{n}</span>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
