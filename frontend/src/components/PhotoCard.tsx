import { memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { Ban, Check, Download, Flag, Layers, Trash2 } from 'lucide-react'
import type { Photo } from '../lib/photos'
import { UNCATEGORIZED, categoryLabel } from '../lib/categories'

/** How long a press must last before it opens the preview instead of selecting. */
const HOLD_MS = 550
/** The progress ring waits this long before showing, so ordinary clicks don't flash it. */
const RING_DELAY_MS = 150
/** Moving further than this (px) during a press counts as a scroll/drag, not a hold. */
const HOLD_SLOP = 8

/** Set when this card is the cover of a collapsed stack. */
export interface StackInfo {
  id: string
  count: number
  /** Thumbnails of the frames under the cover (up to two), drawn as prints peeking out behind it. */
  under: string[]
}

/** Poses of the prints under a stack's cover: at rest, and fanned out on hover. Index 0 sits just under the cover. */
const UNDER_POSES = [
  'scale-[0.96] rotate-[3deg] translate-x-[5px] -translate-y-[3px] group-hover:rotate-[6deg] group-hover:translate-x-[12px]',
  'scale-[0.92] -rotate-[4deg] -translate-x-[5px] -translate-y-[5px] group-hover:-rotate-[7deg] group-hover:-translate-x-[12px]',
]

interface PhotoCardProps {
  photo: Photo
  selected: boolean
  /** Keyboard cursor: arrows move it, P/X/1-5 act on it. */
  focused: boolean
  /** True when at least one photo is selected — checkboxes stay visible. */
  selectionMode: boolean
  stack?: StackInfo
  /** "2/6" when shown inside an expanded stack. */
  stackPosition?: string
  /** Callbacks take ids so the parent can pass stable functions (cards are memoized). */
  onToggleSelect: (id: string, e: MouseEvent) => void
  onTogglePick: (id: string) => void
  onToggleReject: (id: string) => void
  onDiscard: (id: string) => void
  onDownload: (id: string) => void
  /** Press-and-hold: show this photo full size until the pointer is released. */
  onPeek: (id: string) => void
  onToggleStack: (stackId: string) => void
}

/**
 * A frame on the contact sheet. The image carries only what's in it (the subject); everything about
 * the photographer's decision lives in the caption underneath or in the frame's outline, so the
 * photo itself stays clean. A collapsed stack is a small pile of prints: the frames under the cover
 * peek out at an angle and fan out on hover.
 */
export const PhotoCard = memo(function PhotoCard({
  photo,
  selected,
  focused,
  selectionMode,
  stack,
  stackPosition,
  onToggleSelect,
  onTogglePick,
  onToggleReject,
  onDiscard,
  onDownload,
  onPeek,
  onToggleStack,
}: PhotoCardProps) {
  const [isHovered, setIsHovered] = useState(false)
  const picked = photo.status === 'picked'
  const rejected = photo.status === 'rejected'
  const showCheckbox = selected || selectionMode || isHovered
  const subject = photo.category && photo.category !== UNCATEGORIZED ? photo.category : null

  /* ---------------- Press and hold to preview ---------------- */

  const holdTimer = useRef<number | null>(null)
  const holdStart = useRef<{ x: number; y: number } | null>(null)
  // Set once a hold opened the preview, so the click fired on release doesn't toggle selection.
  const held = useRef(false)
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

  // Frame outline, drawn inside the frame: selection (white) > pick (orange) > keyboard focus (thin white).
  const outline = selected
    ? 'outline-2 -outline-offset-2 outline-white'
    : picked
      ? 'outline-2 -outline-offset-2 outline-accent'
      : focused
        ? 'outline-1 -outline-offset-1 outline-white/80'
        : 'outline-0 outline-transparent'

  return (
    <div
      data-photo-id={photo.id}
      // Off-screen cards skip layout and paint. Stacks opt out: paint containment would clip the
      // prints fanning out past the frame. scroll-margin keeps keyboard focus off the edges.
      style={stack ? undefined : { contentVisibility: 'auto', containIntrinsicSize: 'auto 260px' }}
      className={`group relative select-none scroll-my-24 ${stack ? 'hover:z-10' : ''}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className="relative">
        {/* Stack: the frames under the cover, bottom print first so the cover paints on top. */}
        {stack &&
          stack.under
            .map((url, i) => (
              <div
                key={i}
                aria-hidden
                className={`absolute inset-0 overflow-hidden bg-well ring-1 ring-black/70 shadow-[0_1px_6px_rgba(0,0,0,0.5)] transition-transform duration-200 ease-out ${UNDER_POSES[i]}`}
              >
                <img src={url} alt="" loading="lazy" decoding="async" draggable={false} className="h-full w-full object-cover brightness-50" />
              </div>
            ))
            .reverse()}

        {/* Frame */}
        <div
          className={`relative aspect-[3/2] overflow-hidden bg-well cursor-pointer outline transition-[outline-color] duration-150 [-webkit-touch-callout:none] ${
            stack ? 'shadow-[0_1px_6px_rgba(0,0,0,0.5)]' : ''
          } ${outline}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={cancelHold}
          onPointerLeave={cancelHold}
          onPointerCancel={cancelHold}
          onContextMenu={(e) => {
            if (holdStart.current || held.current) e.preventDefault()
          }}
          onClick={(e) => {
            if (held.current) {
              held.current = false
              return
            }
            onToggleSelect(photo.id, e)
          }}
          onDoubleClick={(e) => {
            e.preventDefault()
            onTogglePick(photo.id)
          }}
        >
          <img
            src={photo.thumbUrl}
            alt={photo.fileName}
            loading="lazy"
            decoding="async"
            draggable={false}
            className={`h-full w-full object-cover transition-[opacity,filter] duration-200 ${rejected ? 'opacity-30 grayscale' : ''}`}
          />

          {/* Hover dim keeps the controls legible; nothing else is drawn on the photo. */}
          <div className={`absolute inset-0 bg-black/30 transition-opacity duration-150 ${isHovered ? 'opacity-100' : 'opacity-0'}`} />

          {/* Press-and-hold progress ring */}
          {holding && (
            <div
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
              style={{ animation: `hold-ring-in 120ms ease-out ${RING_DELAY_MS}ms both` }}
            >
              <svg viewBox="0 0 48 48" className="h-14 w-14 -rotate-90">
                <circle cx="24" cy="24" r="20" fill="rgba(0,0,0,0.45)" stroke="rgba(255,255,255,0.18)" strokeWidth="3" />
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
                  style={{ animation: `hold-sweep ${HOLD_MS - RING_DELAY_MS}ms ease-in-out ${RING_DELAY_MS}ms both` }}
                />
              </svg>
            </div>
          )}

          {/* The only label on the image: what's in it. */}
          {subject && (
            <span
              title={photo.categoryConfidence != null ? `${Math.round(photo.categoryConfidence * 100)}% confident` : undefined}
              className="absolute bottom-0 left-0 z-10 bg-black/75 px-2 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-white"
            >
              {categoryLabel(subject)}
            </span>
          )}

          {/* Controls: hover only (and the checkbox while selecting) */}
          <div className="absolute top-2 right-2 z-20 flex items-center gap-1.5">
            <div className={`flex items-center gap-1.5 transition-opacity duration-150 ${isHovered ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
              <IconButton title="Download original" onClick={() => onDownload(photo.id)}>
                <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
              </IconButton>
              <IconButton title="Remove from session" danger onClick={() => onDiscard(photo.id)}>
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>
            <button
              title={selected ? 'Deselect' : 'Select'}
              onClick={(e) => {
                e.stopPropagation()
                onToggleSelect(photo.id, e)
              }}
              className={`flex h-6 w-6 items-center justify-center border-2 transition-all duration-150 cursor-pointer ${
                selected
                  ? 'border-white bg-white text-black opacity-100'
                  : `border-white/70 bg-black/30 text-transparent hover:border-white ${showCheckbox ? 'opacity-100' : 'opacity-0'}`
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={3} />
            </button>
          </div>

          <div
            className={`absolute bottom-2 right-2 z-20 flex items-center gap-1.5 transition-opacity duration-150 ${
              isHovered ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <IconButton title={rejected ? 'Un-reject (X)' : 'Reject (X)'} active={rejected} onClick={() => onToggleReject(photo.id)}>
              <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton title={picked ? 'Unpick (P)' : 'Pick (P or double-click)'} accent={picked} onClick={() => onTogglePick(photo.id)}>
              <Flag className={`h-3.5 w-3.5 ${picked ? 'fill-white' : ''}`} strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>
      </div>

      {/* Caption: decision, stars, file name, stack. Positioned so it paints over a fanned-out print. */}
      <div className="relative mt-1 flex h-7 items-center gap-2 font-mono text-[11px] leading-none">
        {picked && <span className="font-semibold text-accent-ink">PICK</span>}
        {rejected && <span className="font-semibold text-neutral-500">REJECT</span>}
        {photo.rating > 0 && <span className="tracking-tight text-neutral-200">{'★'.repeat(photo.rating)}</span>}
        <span className={`min-w-0 flex-1 truncate ${rejected ? 'text-neutral-600 line-through' : 'text-neutral-500'}`}>
          {photo.fileName}
        </span>
        {stackPosition && <span className="text-neutral-600">{stackPosition}</span>}
        {stack && (
          <button
            onClick={() => onToggleStack(stack.id)}
            title={`Expand stack of ${stack.count} (S)`}
            className="flex items-center gap-1 border border-line px-1.5 py-0.5 text-neutral-200 hover:border-white hover:text-white cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5" strokeWidth={1.75} />
            {stack.count}
          </button>
        )}
      </div>
    </div>
  )
})

function IconButton({
  title,
  onClick,
  danger = false,
  active = false,
  accent = false,
  children,
}: {
  title: string
  onClick: () => void
  danger?: boolean
  active?: boolean
  accent?: boolean
  children: ReactNode
}) {
  return (
    <button
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className={`p-2 transition-colors duration-150 cursor-pointer ${
        accent
          ? 'bg-accent text-white'
          : active
            ? 'bg-white text-black'
            : `bg-black/60 text-white/80 hover:bg-black/80 hover:text-white ${danger ? 'hover:text-red-300' : ''}`
      }`}
    >
      {children}
    </button>
  )
}
