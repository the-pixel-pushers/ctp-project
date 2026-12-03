import type { CullStatus, Photo } from '../lib/photos'
import { captureTime, exposureLine, faceCount, formatDateTime, suggestionFor } from '../lib/cull'
import { categoryLabel, UNCATEGORIZED } from '../lib/categories'
import { originalUrl } from '../lib/originals'
import { ConfidencePips } from './ConfidencePips'

interface LoupeProps {
  photo: Photo
  /** The next frame in the view, decoded ahead so stepping forward is instant. */
  next: Photo | null
  position: number
  total: number
  onSetStatus: (status: CullStatus) => void
  onRate: (rating: number) => void
  onAccept: () => void
  onClose: () => void
}

/**
 * Full-screen loupe (Space). Keys are handled by the culling view, so P/X/1-5/arrows work exactly as
 * in the grid; the controls here mirror them for the mouse and show which key does what.
 */
export function Loupe({ photo, next, position, total, onSetStatus, onRate, onAccept, onClose }: LoupeProps) {
  const suggestion = suggestionFor(photo)
  const taken = captureTime(photo)
  const faces = faceCount(photo)
  const exposure = exposureLine(photo)
  const meta = [
    exposure,
    taken && formatDateTime(taken),
    photo.resolution,
    photo.size,
    faces !== null && `${faces} face${faces === 1 ? '' : 's'}`,
    photo.category && photo.category !== UNCATEGORIZED && categoryLabel(photo.category),
  ].filter(Boolean)

  return (
    <div role="dialog" aria-label="Loupe" className="fixed inset-0 z-50 flex flex-col bg-well">
      {/* Top strip: position and exit */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-4 font-mono text-[12px] text-muted">
        <span className="tabular-nums">
          {position} <span className="text-dim">/ {total}</span>
        </span>
        <span className="truncate px-4 text-paper">{photo.fileName}</span>
        <button onClick={onClose} className="flex items-center gap-1.5 hover:text-paper cursor-pointer">
          Close <kbd>Esc</kbd>
        </button>
      </div>

      {/* The frame: thumbnail first, the original paints over it once decoded. */}
      <div className="relative min-h-0 flex-1">
        <img
          src={photo.thumbUrl}
          alt=""
          draggable={false}
          className="absolute inset-0 h-full w-full object-contain p-2"
        />
        <img
          key={photo.id}
          src={originalUrl(photo.file)}
          alt={photo.fileName}
          draggable={false}
          decoding="async"
          className={`absolute inset-0 h-full w-full object-contain p-2 ${photo.status === 'rejected' ? 'opacity-40' : ''}`}
        />
        {next && <img src={originalUrl(next.file)} alt="" decoding="async" className="hidden" />}
      </div>

      {/* Bottom strip: decision, rating, AI note, metadata */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-t border-line px-4 py-3 text-[13px]">
        <div className="flex items-center gap-1">
          <StatusButton label="Pick" hotkey="P" on={photo.status === 'picked'} accent onClick={() => onSetStatus('picked')} />
          <StatusButton label="Reject" hotkey="X" on={photo.status === 'rejected'} onClick={() => onSetStatus('rejected')} />
          <StatusButton label="Unflag" hotkey="U" on={false} onClick={() => onSetStatus('unreviewed')} />
        </div>

        <div className="flex items-center gap-0.5" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              title={`${n} star${n > 1 ? 's' : ''} (${n})`}
              onClick={() => onRate(photo.rating === n ? 0 : n)}
              className={`px-0.5 text-[18px] leading-none cursor-pointer ${n <= photo.rating ? 'text-paper' : 'text-line-strong hover:text-muted'}`}
            >
              ★
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-muted">
          <span className="font-mono text-[10px] uppercase tracking-wider text-dim">Suggests</span>
          <span className="text-paper">{suggestion.verdict === 'keep' ? 'keep' : 'reject'}</span>
          {suggestion.reasons.length > 0 && <span>{suggestion.reasons.map((r) => r.label).join(', ')}</span>}
          {suggestion.verdict === 'keep' && <span>no issues found</span>}
          <ConfidencePips value={suggestion.confidence} />
          <button onClick={onAccept} className="ml-1 flex items-center gap-1.5 hover:text-paper cursor-pointer">
            accept <kbd>A</kbd>
          </button>
        </div>

        <p className="ml-auto truncate font-mono text-[12px] text-muted">{meta.join('  ·  ')}</p>
      </div>
    </div>
  )
}

function StatusButton({
  label,
  hotkey,
  on,
  accent = false,
  onClick,
}: {
  label: string
  hotkey: string
  on: boolean
  accent?: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={`flex items-center gap-2 border px-3 py-1.5 cursor-pointer transition-colors duration-100 ${
        on
          ? accent
            ? 'border-accent bg-accent text-canvas'
            : 'border-paper bg-paper text-canvas'
          : 'border-line-strong text-muted hover:text-paper'
      }`}
    >
      {label}
      <span className={`font-mono text-[10px] ${on ? 'text-canvas/70' : 'text-dim'}`}>{hotkey}</span>
    </button>
  )
}
