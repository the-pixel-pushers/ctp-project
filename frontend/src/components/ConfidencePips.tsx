/**
 * A tiny 5-step confidence meter (0.5-1.0 maps to 1-5 filled pips). Square, monochrome, no colour:
 * it reads as instrument detail, not an alert.
 */
export function ConfidencePips({ value }: { value: number }) {
  const filled = Math.max(1, Math.min(5, Math.round((value - 0.5) * 10)))
  return (
    <span className="inline-flex gap-px" aria-label={`${Math.round(value * 100)}% confident`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`h-1.5 w-[3px] ${i <= filled ? 'bg-muted' : 'bg-line-strong'}`} />
      ))}
    </span>
  )
}
