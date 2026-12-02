import { memo, useEffect, useRef, useState, type PointerEvent } from 'react'
import { Check, Download, Heart, Trash2 } from 'lucide-react'
import { ISSUE_META, type Photo } from '../lib/photos'
import { UNCATEGORIZED, categoryLabel } from '../lib/categories'
import { CategoryIcon } from './CategoryIcon'

/** How long a press must last before it opens the preview instead of selecting. */
const HOLD_MS = 550
/** The progress ring waits this long before showing, so ordinary clicks don't flash it. */
const RING_DELAY_MS = 150
/** Moving further than this (px) during a press counts as a scroll/drag, not a hold. */
const HOLD_SLOP = 8

interface PhotoCardProps {
  photo: Photo
  selected: boolean
  /** True when at least one photo is selected — checkboxes stay visible. */
  selectionMode: boolean
  /** Callbacks take the photo id so the parent can pass stable functions (cards are memoized). */
  onToggleSelect: (id: string, shiftKey: boolean) => void
  onToggleLike: (id: string) => void
  onDiscard: (id: string) => void
  onDownload: (id: string) => void
  /** Press-and-hold: show this photo full size until the pointer is released. */
  onPeek: (id: string) => void
}

// Memoized: with hundreds of cards, liking or selecting one photo must not re-render the rest.
export const PhotoCard = memo(function PhotoCard({
  photo,
  selected,
  selectionMode,
  onToggleSelect,
  onToggleLike,
  onDiscard,
  onDownload,
  onPeek,
}: PhotoCardProps) {
  const [isHovered, setIsHovered] = useState(false)
  const hasIssues = photo.issues.length > 0
  const showCheckbox = selected || selectionMode || isHovered
  // "Uncategorized" isn't worth a pill on every card; it's still a group/filter in the gallery.
  const showCategory = photo.category !== null && photo.category !== UNCATEGORIZED

  /* ---------------- Press and hold to preview ---------------- */

  const holdTimer = useRef<number | null>(null)
  const holdStart = useRef<{ x: number; y: number } | null>(null)
  // Set once a hold opened the preview, so the click fired on release doesn't toggle selection.
  const held = useRef(false)
  // Drives the progress ring; React skips the re-render when it's already false (plain clicks).
  const [holding, setHolding] = useState(false)

  const cancelHold = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
    holdTimer.current = null
    holdStart.current = null
    setHolding(false)
  }

  useEffect(() => cancelHold, [])

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    held.current = false
    // Buttons on the card (select, like, download, delete) keep their own behaviour.
    if (e.button !== 0 || (e.target as Element).closest('button')) return
    cancelHold()
    holdStart.current = { x: e.clientX, y: e.clientY }
    setHolding(true)
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null
      held.current = true
      setHolding(false)
      onPeek(photo.id)
    }, HOLD_MS)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = holdStart.current
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > HOLD_SLOP) cancelHold()
  }

  return (
    <div
      // Off-screen cards skip layout and paint entirely.
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 240px' }}
      className={`group relative overflow-hidden transition-shadow duration-300 cursor-pointer rounded-xl select-none [-webkit-touch-callout:none] ${
        selected
          ? 'ring-2 ring-violet-400 ring-offset-2 ring-offset-[#0a0a0a]'
          : hasIssues ? 'ring-1 ring-white/[0.04]' : ''
      }`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      // Long-press on touch would otherwise open the browser's image menu.
      onContextMenu={(e) => { if (holdStart.current || held.current) e.preventDefault() }}
      onClick={(e) => {
        if (held.current) { held.current = false; return }
        onToggleSelect(photo.id, e.shiftKey)
      }}
      onDoubleClick={(e) => { e.preventDefault(); onToggleLike(photo.id) }}
    >
      {/* Image */}
      <div className="relative overflow-hidden aspect-[3/2]">
        <img
          src={photo.thumbUrl}
          alt={photo.fileName}
          loading="lazy"
          decoding="async"
          draggable={false}
          className={`w-full h-full object-cover transition-transform duration-300 ease-out ${
            isHovered ? 'scale-[1.08]' : 'scale-100'
          } ${selected ? 'scale-[0.97]' : ''}`}
        />

        {/* Vignette */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/0 to-black/20" />

        {/* Hover / selected overlay */}
        <div
          className={`absolute inset-0 transition-opacity duration-300 ${
            selected ? 'bg-violet-500/15 opacity-100' : 'bg-black/30'
          } ${selected || isHovered ? 'opacity-100' : 'opacity-0'}`}
        />

        {/* Press-and-hold progress ring: draws clockwise 12 → 3 → 6 → 9 → 12, closing as the preview opens */}
        {holding && (
          <div
            className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none"
            style={{ animation: `hold-ring-in 120ms ease-out ${RING_DELAY_MS}ms both` }}
          >
            {/* rotate(-90°) moves the stroke's start from 3 o'clock to 12; it then runs clockwise */}
            <svg viewBox="0 0 48 48" className="w-14 h-14 -rotate-90 drop-shadow-[0_0_6px_rgba(0,0,0,0.6)]">
              <circle cx="24" cy="24" r="20" fill="rgba(0,0,0,0.35)" stroke="rgba(255,255,255,0.18)" strokeWidth="3" />
              <circle
                cx="24"
                cy="24"
                r="20"
                fill="none"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
                pathLength={100}
                strokeDasharray="100"
                style={{
                  animation: `hold-sweep ${HOLD_MS - RING_DELAY_MS}ms ease-in-out ${RING_DELAY_MS}ms both`,
                }}
              />
            </svg>
          </div>
        )}

        {/* Issue pills — top left, always visible */}
        <div className="absolute top-2.5 left-2.5 z-20 flex flex-wrap gap-1 pr-24">
          {hasIssues ? (
            photo.issues.map((issue) => {
              const meta = ISSUE_META[issue]
              return (
                <span
                  key={issue}
                  className={`inline-flex items-center gap-1 text-[9px] font-mono font-semibold uppercase tracking-[0.12em] px-2 py-0.5 rounded-full border ${meta.bgColor} ${meta.color} ${meta.borderColor}`}
                >
                  <span className="text-[8px]">{meta.icon}</span>
                  {meta.label}
                </span>
              )
            })
          ) : (
            <span className="inline-flex items-center gap-1 text-[9px] font-mono font-semibold uppercase tracking-[0.12em] px-2 py-0.5 rounded-full border bg-emerald-400/[0.08] text-emerald-300 border-emerald-400/20">
              ✓ Sharp
            </span>
          )}
          {showCategory && photo.category && (
            <span
              title={photo.categoryConfidence != null ? `${Math.round(photo.categoryConfidence * 100)}% confident` : undefined}
              className="inline-flex items-center gap-1 text-[9px] font-mono font-semibold uppercase tracking-[0.12em] px-2 py-0.5 rounded-full backdrop-blur-md border bg-violet-400/[0.08] text-violet-200 border-violet-400/20"
            >
              <CategoryIcon category={photo.category} className="w-2.5 h-2.5" strokeWidth={2} />
              {categoryLabel(photo.category)}
            </span>
          )}
        </div>

        {/* Top right: hover actions + selection checkbox */}
        <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
          <div
            className={`flex items-center gap-1.5 transition-all duration-300 ${
              isHovered ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-1 pointer-events-none'
            }`}
          >
            <button
              title="Download original"
              onClick={(e) => { e.stopPropagation(); onDownload(photo.id) }}
              className="p-2 rounded-full transition-all duration-200 cursor-pointer border bg-black/50 text-white/70 border-white/[0.08] hover:bg-black/50 hover:text-white"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              title="Delete"
              onClick={(e) => { e.stopPropagation(); onDiscard(photo.id) }}
              className="p-2 rounded-full transition-all duration-200 cursor-pointer border bg-black/50 text-white/70 border-white/[0.08] hover:bg-red-500/20 hover:text-red-300 hover:border-red-400/20"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>

          <button
            title={selected ? 'Deselect' : 'Select'}
            onClick={(e) => { e.stopPropagation(); onToggleSelect(photo.id, e.shiftKey) }}
            className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all duration-200 cursor-pointer ${
              selected
                ? 'bg-violet-400 border-violet-400 text-black opacity-100'
                : `bg-black/30 border-white/60 text-transparent hover:border-white ${showCheckbox ? 'opacity-100' : 'opacity-0'}`
            }`}
          >
            <Check className="w-3.5 h-3.5" strokeWidth={3} />
          </button>
        </div>

        {/* Like button — bottom right, always visible when liked */}
        <button
          title={photo.liked ? 'Unlike' : 'Like (or double-click)'}
          onClick={(e) => { e.stopPropagation(); onToggleLike(photo.id) }}
          className={`absolute bottom-2.5 right-2.5 z-30 p-2 rounded-full transition-all duration-200 cursor-pointer border ${
            photo.liked
              ? 'bg-rose-500/20 text-rose-300 border-rose-400/20 opacity-100'
              : `bg-black/50 text-white/70 border-white/[0.08] hover:bg-black/50 hover:text-white ${isHovered ? 'opacity-100' : 'opacity-0'}`
          }`}
        >
          <Heart className={`w-3.5 h-3.5 ${photo.liked ? 'fill-rose-300' : ''}`} strokeWidth={1.5} />
        </button>

        {/* File info — bottom, hover */}
        <div
          className={`absolute bottom-2.5 left-2.5 right-12 z-20 flex items-center justify-between transition-all duration-300 ${
            isHovered ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1'
          }`}
        >
          <span className="text-[11px] font-medium text-white/80 truncate">{photo.fileName}</span>
          <span className="text-[9px] font-mono text-white/50 bg-black/60 border border-white/[0.06] px-2 py-0.5 rounded ml-2 flex-shrink-0">
            {photo.resolution}
          </span>
        </div>
      </div>

      {/* Minimal bottom bar — visible when NOT hovered */}
      <div className={`absolute bottom-0 left-0 right-0 pl-3 pr-12 py-2 bg-gradient-to-t from-black/70 to-transparent pointer-events-none transition-opacity duration-300 ${
        isHovered ? 'opacity-0' : 'opacity-100'
      }`}>
        <p className="text-[10px] font-mono text-white/50 truncate">{photo.fileName}</p>
      </div>
    </div>
  )
})
