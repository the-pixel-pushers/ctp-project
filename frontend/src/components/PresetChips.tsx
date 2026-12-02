import { Sparkles } from 'lucide-react'
import type { PresetSpec } from '../lib/tuning'

interface PresetChipsProps {
  presets: PresetSpec[]
  /** Preset matching the current tuning, or null when the settings are custom. */
  activeId: string | null
  /** Preset the batch suggestion recommends; its chip gets a marker. */
  suggestedId?: string | null
  onSelect: (preset: PresetSpec) => void
  disabled?: boolean
}

export function PresetChips({ presets, activeId, suggestedId = null, onSelect, disabled = false }: PresetChipsProps) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Scene preset">
      {presets.map((p) => {
        const active = activeId === p.id
        const suggested = suggestedId === p.id
        return (
          <button
            key={p.id}
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(p)}
            disabled={disabled}
            title={suggested ? `Suggested for this batch. ${p.description}` : p.description}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              active
                ? 'bg-white text-black border-white'
                : suggested
                  ? 'border-violet-400/50 text-violet-200 hover:text-white hover:border-violet-300'
                  : 'border-white/[0.08] text-neutral-400 hover:text-white hover:border-white/[0.2]'
            }`}
          >
            {suggested && <Sparkles className="w-3 h-3" strokeWidth={1.5} />}
            {p.label}
          </button>
        )
      })}
    </div>
  )
}
