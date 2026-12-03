import {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
  type Dispatch,
  type MouseEvent,
  type ReactNode,
  type SetStateAction,
} from 'react'
import {
  Search,
  Sun,
  Moon,
  CircleDot,
  ShieldCheck,
  Eye,
  Trash2,
  Flag,
  Ban,
  Upload,
  Download,
  CheckSquare,
  Square,
  X,
  Loader2,
  LayoutGrid,
  Undo2,
  Layers,
} from 'lucide-react'
import { ISSUE_META, type CullStatus, type Photo } from '../lib/photos'
import { UNCATEGORIZED, categoryLabel, sortCategories } from '../lib/categories'
import { downloadPhotos } from '../lib/download'
import {
  FACET_KEYS,
  NO_FACETS,
  acceptedStatus,
  facetRows,
  facetValue,
  matchesFacets,
  suggestionFor,
  type FacetKey,
  type Facets,
} from '../lib/cull'
import { CategoryIcon } from './CategoryIcon'
import { PhotoCard, type StackInfo } from './PhotoCard'
import { FacetMenu } from './FacetMenu'
import { DitherField } from './DitherField'
import { buildStacks, coverOf, quality, type Stack } from '../lib/stacks'
import { Loupe } from './Loupe'

type FilterMode = 'clean' | 'overexposed' | 'underexposed' | 'blurry' | 'issues' | 'picked' | 'rejected' | 'all'
type GridSize = 'S' | 'M' | 'L'

interface PendingDelete {
  ids: string[]
  label: string
}

/** Status and rating before a change, so Cmd/Ctrl+Z can put them back. */
interface HistoryEntry {
  before: Map<string, Pick<Photo, 'status' | 'rating'>>
}

interface GalleryViewProps {
  photos: Photo[]
  setPhotos: Dispatch<SetStateAction<Photo[]>>
  onGoToUpload: () => void
  /** Detection tuning (and its re-analysis feedback), drawn right above the filter tabs it drives. */
  tuning?: ReactNode
}

const plural = (n: number, word = 'photo') => `${n} ${word}${n !== 1 ? 's' : ''}`

const ISSUE_FILTERS: ReadonlySet<FilterMode> = new Set(['overexposed', 'underexposed', 'blurry', 'issues'])

const GRID_CLASSES: Record<GridSize, string> = {
  S: 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7',
  M: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5',
  L: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
}
/** Subject and rating are chips; faces and capture time live in dropdowns to keep the bar short. */
const MENU_KEYS: ReadonlySet<FacetKey> = new Set(['faces', 'time'])

const GRID_KEY = 'photocull.gridSize'
const STACK_KEY = 'photocull.stacks'

/** What the grid draws, in order. */
type GridItem =
  | { kind: 'photo'; photo: Photo; stackPosition?: string }
  | { kind: 'stack'; stack: Stack; cover: Photo; info: StackInfo }
  | { kind: 'stack-head'; stack: Stack; count: number }
  | { kind: 'break'; key: string }

function matchesFilter(p: Photo, mode: FilterMode): boolean {
  switch (mode) {
    case 'clean':
      return p.issues.length === 0
    case 'overexposed':
    case 'underexposed':
    case 'blurry':
      return p.issues.includes(mode)
    case 'issues':
      return p.issues.length > 0
    case 'picked':
    case 'rejected':
      return p.status === mode
    case 'all':
      return true
  }
}

/** Text entry swallows shortcuts; checkboxes and buttons don't. */
function isTyping(target: EventTarget | null) {
  if (target instanceof HTMLInputElement) return !['checkbox', 'radio', 'range', 'button'].includes(target.type)
  return target instanceof HTMLElement && (target.isContentEditable || /^(TEXTAREA|SELECT)$/.test(target.tagName))
}

export function GalleryView({ photos, setPhotos, onGoToUpload, tuning }: GalleryViewProps) {
  const [searchQuery, setSearchQuery] = useState('')
  // Sharp photos are what most people keep, so they're shown first; a batch with none opens on All.
  const [filterMode, setFilterMode] = useState<FilterMode>(() =>
    photos.length > 0 && !photos.some((p) => p.issues.length === 0) ? 'all' : 'clean'
  )
  const [facets, setFacets] = useState<Facets>(NO_FACETS)
  const [gridSize, setGridSize] = useState<GridSize>(() => {
    const saved = localStorage.getItem(GRID_KEY)
    return saved === 'S' || saved === 'L' ? saved : 'M'
  })
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  // Keyboard cursor: the id, plus its slot, so focus stays put when the photo leaves the view.
  const [focus, setFocus] = useState<{ id: string; index: number } | null>(null)
  const [loupeOpen, setLoupeOpen] = useState(false)
  const [autoAdvance, setAutoAdvance] = useState(true)
  // Stacks: near-duplicate runs collapse into one tile; expanded ones show every frame.
  const [stackMode, setStackMode] = useState(() => localStorage.getItem(STACK_KEY) !== 'off')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
  const [isDownloading, setIsDownloading] = useState(false)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [toast, setToast] = useState<{ id: number; text: string; undo: boolean } | null>(null)
  // Press-and-hold preview: the photo shown and an object URL of its original file.
  const [peek, setPeek] = useState<{ id: string; url: string; loaded: boolean } | null>(null)

  useEffect(() => localStorage.setItem(GRID_KEY, gridSize), [gridSize])
  useEffect(() => localStorage.setItem(STACK_KEY, stackMode ? 'on' : 'off'), [stackMode])

  // Latest values for the stable card callbacks below (cards are memoized).
  const photosRef = useRef(photos)
  const filteredRef = useRef<Photo[]>([])
  const lastSelectedId = useRef<string | null>(null)
  const downloading = useRef(false)
  const gridRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    photosRef.current = photos
  }, [photos])

  const focusOn = useCallback((id: string) => setFocus({ id, index: filteredRef.current.findIndex((p) => p.id === id) }), [])

  // Only count selections for photos that still exist.
  const selectedPhotos = useMemo(() => photos.filter((p) => selectedIds.has(p.id)), [photos, selectedIds])
  const selectionMode = selectedPhotos.length > 0

  /* ---------------- Counts (one pass) ---------------- */

  const counts = useMemo(() => {
    const c: Record<FilterMode, number> = {
      clean: 0, overexposed: 0, underexposed: 0, blurry: 0, issues: 0, picked: 0, rejected: 0,
      all: photos.length,
    }
    for (const p of photos) {
      if (p.issues.length === 0) c.clean++
      else c.issues++
      for (const issue of p.issues) c[issue]++
      if (p.status !== 'unreviewed') c[p.status]++
    }
    return c
  }, [photos])

  /* ---------------- Toast + undo ---------------- */

  const toastSeq = useRef(0)
  const showToast = (text: string, undo = true) => setToast({ id: ++toastSeq.current, text, undo })
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), 3000)
    return () => window.clearTimeout(t)
  }, [toast])

  /** Change status/rating of some photos, remembering the old values for undo. */
  const decide = (ids: string[], change: (p: Photo) => Partial<Pick<Photo, 'status' | 'rating'>>, message: string) => {
    if (ids.length === 0) return
    const wanted = new Set(ids)
    const before = new Map(
      photosRef.current.filter((p) => wanted.has(p.id)).map((p) => [p.id, { status: p.status, rating: p.rating }])
    )
    setHistory((h) => [...h.slice(-49), { before }])
    setPhotos((prev) => prev.map((p) => (wanted.has(p.id) ? { ...p, ...change(p) } : p)))
    showToast(message)
  }

  const undo = () => {
    const last = history[history.length - 1]
    if (!last) return
    setHistory((h) => h.slice(0, -1))
    setPhotos((prev) => prev.map((p) => (last.before.has(p.id) ? { ...p, ...last.before.get(p.id)! } : p)))
    showToast(`Undone · ${plural(last.before.size)}`, false)
  }

  const statusWord: Record<CullStatus, string> = { picked: 'Picked', rejected: 'Rejected', unreviewed: 'Cleared' }
  const setStatus = (ids: string[], status: CullStatus) =>
    decide(ids, () => ({ status }), `${statusWord[status]} ${plural(ids.length)}`)

  /** Card buttons and double-click toggle: pressing Pick on a picked photo un-picks it. */
  // The memoized callbacks below call the latest `decide` through this ref.
  const decideRef = useRef(decide)
  useEffect(() => {
    decideRef.current = decide
  })
  const togglePick = useCallback((id: string) => {
    const p = photosRef.current.find((x) => x.id === id)
    if (!p) return
    focusOn(id)
    decideRef.current([id], () => ({ status: p.status === 'picked' ? 'unreviewed' : 'picked' }), p.status === 'picked' ? 'Unpicked 1 photo' : 'Picked 1 photo')
  }, [focusOn])
  const toggleReject = useCallback((id: string) => {
    const p = photosRef.current.find((x) => x.id === id)
    if (!p) return
    focusOn(id)
    decideRef.current([id], () => ({ status: p.status === 'rejected' ? 'unreviewed' : 'rejected' }), p.status === 'rejected' ? 'Un-rejected 1 photo' : 'Rejected 1 photo')
  }, [focusOn])

  /* ---------------- Delete ---------------- */

  const deletePhotos = (ids: string[]) => {
    const doomed = new Set(ids)
    photosRef.current.filter((p) => doomed.has(p.id)).forEach((p) => URL.revokeObjectURL(p.thumbUrl))
    setPhotos((prev) => prev.filter((p) => !doomed.has(p.id)))
    setSelectedIds((prev) => new Set([...prev].filter((id) => !doomed.has(id))))
    // Undo can't bring removed photos back; drop their history so it never half-applies.
    setHistory((h) => h.filter((e) => ![...e.before.keys()].some((id) => doomed.has(id))))
  }

  const requestDelete = (ids: string[], label: string) => {
    if (ids.length === 0) return
    setPendingDelete({ ids, label })
  }

  const discardOne = useCallback((id: string) => {
    const photo = photosRef.current.find((p) => p.id === id)
    if (photo) setPendingDelete({ ids: [id], label: photo.fileName })
  }, [])

  /* ---------------- Download ---------------- */

  const download = useCallback(async (toDownload: Photo[]) => {
    if (toDownload.length === 0 || downloading.current) return
    downloading.current = true
    setIsDownloading(true)
    try {
      await downloadPhotos(toDownload)
    } finally {
      downloading.current = false
      setIsDownloading(false)
    }
  }, [])

  const downloadOne = useCallback(
    (id: string) => {
      const photo = photosRef.current.find((p) => p.id === id)
      if (photo) download([photo])
    },
    [download]
  )

  /* ---------------- Chip rows (subject, faces, rating, captured) ---------------- */

  // Driven by the data, so categories added on the backend show up without a frontend change.
  const subjects = useMemo(() => {
    const all = new Map<string, number>()
    for (const p of photos) {
      const s = p.category ?? UNCATEGORIZED
      all.set(s, (all.get(s) ?? 0) + 1)
    }
    return sortCategories(all)
  }, [photos])
  const rows = useMemo(() => facetRows(photos, subjects), [photos, subjects])
  // A chosen value whose row vanished (e.g. all ratings cleared) stops filtering.
  const activeFacets = useMemo(() => {
    const live = { ...NO_FACETS }
    for (const row of rows) {
      const v = facets[row.key]
      if (v !== null && row.options.some((o) => o.value === v)) live[row.key] = v
    }
    return live
  }, [rows, facets])
  // Live counts: how many photos each chip would show, given the tab and the other rows.
  const rowCounts = useMemo(() => {
    const c = Object.fromEntries(FACET_KEYS.map((k) => [k, new Map<string, number>()])) as Record<FacetKey, Map<string, number>>
    for (const p of photos) {
      if (!matchesFilter(p, filterMode)) continue
      for (const key of FACET_KEYS) {
        if (!matchesFacets(p, activeFacets, key)) continue
        const v = facetValue(p, key)
        if (v !== null) c[key].set(v, (c[key].get(v) ?? 0) + 1)
      }
    }
    return c
  }, [photos, filterMode, activeFacets])
  const anyFacet = FACET_KEYS.some((k) => activeFacets[k] !== null)
  const setFacet = (key: FacetKey, value: string | null) => setFacets((f) => ({ ...f, [key]: value }))
  const chipRows = rows.filter((r) => !MENU_KEYS.has(r.key))
  const menuRows = rows.filter((r) => MENU_KEYS.has(r.key))

  /* ---------------- Filtering ---------------- */

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase()
    return photos.filter(
      (p) =>
        matchesFilter(p, filterMode) &&
        matchesFacets(p, activeFacets) &&
        // Matches the file name or the subject, so typing "food" finds food photos.
        (!q || p.fileName.toLowerCase().includes(q) || (p.category !== null && categoryLabel(p.category).toLowerCase().includes(q)))
    )
  }, [photos, searchQuery, filterMode, activeFacets])

  const stacks = useMemo(() => buildStacks(photos), [photos])

  /** Grid items, plus `view`: the photos the keyboard walks through, in screen order. */
  const { items, view } = useMemo(() => {
    if (!stackMode) {
      return { items: filtered.map((photo): GridItem => ({ kind: 'photo', photo })), view: filtered }
    }
    const visible = new Set(filtered.map((p) => p.id))
    const items: GridItem[] = []
    const view: Photo[] = []
    for (const stack of stacks) {
      const members = stack.members.filter((p) => visible.has(p.id))
      if (members.length === 0) continue
      if (members.length === 1) {
        items.push({ kind: 'photo', photo: members[0] })
        view.push(members[0])
      } else if (expanded.has(stack.id)) {
        items.push({ kind: 'stack-head', stack, count: members.length })
        members.forEach((photo, i) => {
          items.push({ kind: 'photo', photo, stackPosition: `${i + 1}/${members.length}` })
          view.push(photo)
        })
        items.push({ kind: 'break', key: `end-${stack.id}` })
      } else {
        const cover = coverOf(members)
        // Built here (memoized) so the memoized card gets a stable object.
        const under = members.filter((p) => p !== cover).slice(0, 2).map((p) => p.thumbUrl)
        items.push({ kind: 'stack', stack, cover, info: { id: stack.id, count: members.length, under } })
        view.push(cover)
      }
    }
    return { items, view }
  }, [stackMode, filtered, stacks, expanded])
  const stackOf = useMemo(() => {
    const m = new Map<string, Stack>()
    for (const s of stacks) if (s.members.length > 1) for (const p of s.members) m.set(p.id, s)
    return m
  }, [stacks])
  const stackCount = useMemo(() => stacks.filter((s) => s.members.length > 1).length, [stacks])

  useEffect(() => {
    filteredRef.current = view
  }, [view])

  // Resolve the cursor against the view: same photo if still shown, else whichever now sits in its slot.
  const focusIndex = useMemo(() => {
    if (!focus || view.length === 0) return -1
    if (view[focus.index]?.id === focus.id) return focus.index
    const i = view.findIndex((p) => p.id === focus.id)
    return i !== -1 ? i : Math.min(focus.index, view.length - 1)
  }, [view, focus])
  const focused = focusIndex >= 0 ? view[focusIndex] : null

  /* ---------------- Selection ---------------- */

  const toggleSelect = useCallback((id: string, e: MouseEvent) => {
    focusOn(id)
    // Shift-click selects the range between the last clicked photo and this one.
    const last = lastSelectedId.current
    lastSelectedId.current = id
    if (e.shiftKey && last) {
      const order = filteredRef.current.map((p) => p.id)
      const a = order.indexOf(last)
      const b = order.indexOf(id)
      if (a !== -1 && b !== -1) {
        const [start, end] = a < b ? [a, b] : [b, a]
        setSelectedIds((prev) => new Set([...prev, ...order.slice(start, end + 1)]))
        return
      }
    }
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [focusOn])

  const selectMany = (ids: string[]) => setSelectedIds((prev) => new Set([...prev, ...ids]))
  const clearSelection = () => setSelectedIds(new Set())

  const allVisibleSelected = filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id))

  /** What keyboard actions apply to: the selection if there is one, otherwise the focused photo. */
  const targetIds = () => (selectedPhotos.length > 0 ? selectedPhotos.map((p) => p.id) : focused ? [focused.id] : [])

  /* ---------------- Press-and-hold preview ---------------- */

  // Thumbnails are only ~480px, so the preview also decodes the original, shown over the thumbnail once loaded.
  const openPeek = useCallback((id: string) => {
    const photo = photosRef.current.find((p) => p.id === id)
    if (!photo) return
    const url = URL.createObjectURL(photo.file)
    setPeek((prev) => {
      if (prev) URL.revokeObjectURL(prev.url)
      return { id, url, loaded: false }
    })
  }, [])

  const closePeek = useCallback(() => {
    setPeek((prev) => {
      if (prev) URL.revokeObjectURL(prev.url)
      return null
    })
  }, [])

  const peekPhoto = peek ? photos.find((p) => p.id === peek.id) : undefined
  const peekOpen = peek !== null

  // The preview lasts while the pointer is held: releasing it anywhere closes it.
  useEffect(() => {
    if (!peekOpen) return
    window.addEventListener('pointerup', closePeek)
    window.addEventListener('pointercancel', closePeek)
    window.addEventListener('blur', closePeek)
    return () => {
      window.removeEventListener('pointerup', closePeek)
      window.removeEventListener('pointercancel', closePeek)
      window.removeEventListener('blur', closePeek)
    }
  }, [peekOpen, closePeek])

  /* ---------------- Stacks ---------------- */

  const toggleStack = useCallback((stackId: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(stackId)) next.delete(stackId)
      else next.add(stackId)
      return next
    })
  }, [])

  /** One keystroke for a burst: pick the frame the analyzers rate best, reject the rest. */
  const keepBest = (stack: Stack) => {
    const best = stack.members.reduce((a, b) => (quality(b) > quality(a) ? b : a))
    decide(
      stack.members.map((p) => p.id),
      (p) => ({ status: p.id === best.id ? 'picked' : 'rejected' }),
      `Kept best of ${stack.members.length}`
    )
  }

  /* ---------------- Keyboard ---------------- */

  /** Columns in the grid right now (responsive), so ↑/↓ move by one row. */
  const columns = () => {
    const grid = gridRef.current
    return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1
  }

  const moveFocus = (delta: number) => {
    if (view.length === 0) return
    // The first arrow press lands on the first photo.
    const index = focusIndex === -1 ? 0 : Math.max(0, Math.min(view.length - 1, focusIndex + delta))
    setFocus({ id: view[index].id, index })
  }

  /**
   * After deciding on a single photo, go to the next one (like a contact-sheet loupe). If the
   * decision moves the photo out of this tab (e.g. un-picking under "Picked"), the next photo
   * slides into its slot by itself, so the cursor stays where it is.
   */
  const afterDecision = (ids: string[], status: CullStatus) => {
    if (!autoAdvance || ids.length !== 1 || selectedPhotos.length > 0 || !focused) return
    if (matchesFilter({ ...focused, status }, filterMode)) moveFocus(1)
  }

  // Re-registered each render so it always sees the current view; cheap compared to a keypress.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur()
        return
      }
      if (peek) {
        if (e.key === 'Escape') closePeek()
        return
      }
      if (pendingDelete) {
        if (e.key === 'Escape') setPendingDelete(null)
        return
      }
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        selectMany(filtered.map((p) => p.id))
        return
      }
      if (mod || e.altKey) return

      const step = loupeOpen ? 1 : columns()
      let handled = true
      switch (e.key) {
        case 'ArrowRight':
          moveFocus(1)
          break
        case 'ArrowLeft':
          moveFocus(-1)
          break
        case 'ArrowDown':
          moveFocus(step)
          break
        case 'ArrowUp':
          moveFocus(-step)
          break
        case ' ':
        case 'Enter':
          if (!focused) moveFocus(0)
          if (view.length > 0) setLoupeOpen((open) => !open)
          break
        case 'Escape':
          if (loupeOpen) setLoupeOpen(false)
          else clearSelection()
          break
        default: {
          const key = e.key.toLowerCase()
          const ids = targetIds()
          if (key === 'p' || key === 'x' || key === 'u') {
            const status: CullStatus = key === 'p' ? 'picked' : key === 'x' ? 'rejected' : 'unreviewed'
            setStatus(ids, status)
            afterDecision(ids, status)
          } else if (key === 'a') {
            decide(ids, (p) => ({ status: acceptedStatus(suggestionFor(p)) }), `Accepted suggestion for ${plural(ids.length)}`)
            if (focused) afterDecision(ids, acceptedStatus(suggestionFor(focused)))
          } else if (key === 's' && stackMode && focused && stackOf.has(focused.id)) {
            toggleStack(stackOf.get(focused.id)!.id)
          } else if (key === 'k' && stackMode && focused && stackOf.has(focused.id)) {
            keepBest(stackOf.get(focused.id)!)
          } else if (/^[0-5]$/.test(e.key)) {
            const n = Number(e.key)
            decide(ids, () => ({ rating: n }), n === 0 ? `Cleared rating on ${plural(ids.length)}` : `Rated ${'★'.repeat(n)} · ${plural(ids.length)}`)
          } else {
            handled = false
          }
        }
      }
      if (handled) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Keep the keyboard focus on screen.
  const focusedId = focused?.id ?? null
  useEffect(() => {
    if (!focusedId || loupeOpen) return
    document.querySelector(`[data-photo-id="${CSS.escape(focusedId)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [focusedId, loupeOpen])

  /* ---------------- Toolbar ---------------- */

  const icon = (Icon: typeof Sun) => <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
  const filterChips: { label: string; value: FilterMode; icon: ReactNode; active: string }[] = [
    { label: 'Sharp', value: 'clean', icon: icon(ShieldCheck), active: 'bg-emerald-300 text-black' },
    { label: 'Over-exposed', value: 'overexposed', icon: icon(Sun), active: 'bg-amber-300 text-black' },
    { label: 'Under-exposed', value: 'underexposed', icon: icon(Moon), active: 'bg-blue-300 text-black' },
    { label: 'Blurry', value: 'blurry', icon: icon(CircleDot), active: 'bg-rose-300 text-black' },
    { label: 'Has issues', value: 'issues', icon: icon(Eye), active: 'bg-white text-black' },
    { label: 'Picked', value: 'picked', icon: icon(Flag), active: 'bg-accent text-white' },
    { label: 'Rejected', value: 'rejected', icon: icon(Ban), active: 'bg-white text-black' },
    { label: 'All', value: 'all', icon: icon(LayoutGrid), active: 'bg-white text-black' },
  ]
  const activeChip = filterChips.find((c) => c.value === filterMode)!
  // "Discard these" works on an issue tab, rejected photos, or any chip filter.
  const canDiscardView = ISSUE_FILTERS.has(filterMode) || filterMode === 'rejected' || anyFacet
  const viewLabel = [
    ISSUE_FILTERS.has(filterMode) || filterMode === 'rejected' ? activeChip.label.toLowerCase() : null,
    activeFacets.subject ? categoryLabel(activeFacets.subject).toLowerCase() : null,
  ]
    .filter(Boolean)
    .join(' ')
  const flaggedIds = photos.filter((p) => p.issues.length > 0).map((p) => p.id)
  const pickedPhotos = photos.filter((p) => p.status === 'picked')
  const reviewed = counts.picked + counts.rejected
  const reviewedPct = photos.length > 0 ? (reviewed / photos.length) * 100 : 0

  const label = 'font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-500'
  // The header plate dithers the session's best pick (or the house landscape before there is one).
  const plateSrc = (pickedPhotos[0] ?? photos[0])?.thumbUrl

  return (
    <div className={`space-y-8 ${selectionMode ? 'pb-24' : 'pb-10'}`}>
      {/* Header plate: the session's best pick, cycling from coarse ink to a fine black-and-white print */}
      <section>
        <DitherField key={plateSrc ?? 'landscape'} src={plateSrc} cycle dot={1} coarseDot={6} className="h-32 sm:h-44 w-full" />
        <div className="flex flex-col gap-6 border-b border-line py-6 sm:flex-row sm:items-end sm:justify-between">
          <h1 className="font-display text-6xl sm:text-7xl font-bold tracking-[-0.03em] leading-[0.9]">
            Gallery<span className="text-accent-ink">.</span>
          </h1>
          <dl className="grid grid-cols-4 divide-x divide-line border-l border-line">
            <Stat value={counts.clean} label="Sharp" />
            <Stat value={counts.issues} label="Issues" />
            <Stat value={counts.picked} label="Picked" accent />
            <Stat value={photos.length} label="Total" />
          </dl>
        </div>
      </section>

      {/* Review progress */}
      {photos.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between font-mono text-[12px]">
            <span className="text-neutral-400">
              <span className="text-white">{reviewed}</span> of {photos.length} reviewed ·{' '}
              <span className="text-accent-ink">{counts.picked}</span> picked · {counts.rejected} rejected
            </span>
            <span className="text-neutral-600">{Math.round(reviewedPct)}%</span>
          </div>
          <div className="h-[3px] bg-line">
            <div className="h-full bg-accent transition-[width] duration-300 ease-out" style={{ width: `${reviewedPct}%` }} />
          </div>
        </div>
      )}

      {/* Toolbar: no box, just rules */}
      <div className="space-y-5">
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" strokeWidth={1.5} />
            <input
              type="text"
              placeholder="Search by file name or subject…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full border-b border-line bg-transparent py-2.5 pl-7 pr-2 text-[15px] text-neutral-100 placeholder-neutral-600 transition-colors focus:border-white focus:outline-none"
            />
          </div>

          <div className="flex items-center border border-line" role="radiogroup" aria-label="Thumbnail size">
            {(['S', 'M', 'L'] as const).map((size) => (
              <button
                key={size}
                role="radio"
                aria-checked={gridSize === size}
                onClick={() => setGridSize(size)}
                title={{ S: 'Small thumbnails', M: 'Medium thumbnails', L: 'Large thumbnails' }[size]}
                className={`w-10 py-2 font-mono text-[12px] transition-colors duration-150 cursor-pointer ${
                  gridSize === size ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                }`}
              >
                {size}
              </button>
            ))}
          </div>

          <ToolbarButton onClick={() => setStackMode((v) => !v)} active={stackMode}>
            <Layers className="h-4 w-4" strokeWidth={1.5} />
            Stack similar
            {stackCount > 0 && <span className={`font-mono text-[11px] ${stackMode ? 'text-black/55' : 'text-neutral-500'}`}>{stackCount}</span>}
          </ToolbarButton>

          <ToolbarButton
            onClick={() => (allVisibleSelected ? clearSelection() : selectMany(filtered.map((p) => p.id)))}
            disabled={filtered.length === 0}
          >
            {allVisibleSelected ? <Square className="h-4 w-4" strokeWidth={1.5} /> : <CheckSquare className="h-4 w-4" strokeWidth={1.5} />}
            {allVisibleSelected ? 'Deselect all' : 'Select all'}
          </ToolbarButton>

          {canDiscardView && (
            <ToolbarButton
              danger
              onClick={() => requestDelete(filtered.map((p) => p.id), `these ${viewLabel || 'filtered'} photos`)}
              disabled={filtered.length === 0}
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.5} />
              Discard these {filtered.length}
            </ToolbarButton>
          )}
        </div>

        {/* Detection tuning: what counts as blurry or badly exposed, right above the tabs it feeds */}
        {tuning && <div className="space-y-3">{tuning}</div>}

        {/* Quality + status tabs */}
        <div role="tablist" aria-label="Photo categories" className="flex flex-wrap items-stretch border border-line">
          {filterChips.map((chip, i) => {
            const active = filterMode === chip.value
            return (
              <button
                key={chip.value}
                role="tab"
                aria-selected={active}
                onClick={() => setFilterMode(chip.value)}
                className={`flex-1 min-w-max inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                  i > 0 ? 'border-l border-line' : ''
                } ${active ? `${chip.active} font-semibold` : 'text-neutral-400 hover:text-white hover:bg-white/[0.04]'}`}
              >
                {chip.icon}
                {chip.label}
                <span className={`font-mono text-[11px] ${active ? 'opacity-60' : 'text-neutral-600'}`}>{counts[chip.value]}</span>
              </button>
            )
          })}
        </div>

        {/* Subject and rating chips (click again to clear), faces and capture time in dropdowns */}
        {rows.length > 0 && (
          <div className="space-y-3">
            {chipRows.map((row, i) => (
              <div key={row.key} className="flex flex-wrap items-center gap-2">
                <span className={`w-20 shrink-0 ${label}`}>{row.label}</span>
                {[null, ...row.options].map((option) => {
                  const value = option?.value ?? null
                  const active = activeFacets[row.key] === value
                  const n = option ? rowCounts[row.key].get(option.value) ?? 0 : null
                  return (
                    <button
                      key={value ?? 'any'}
                      onClick={() => setFacet(row.key, active ? null : value)}
                      disabled={n === 0 && !active}
                      className={`inline-flex items-center gap-1.5 border px-3 py-1.5 text-[13px] transition-colors duration-150 cursor-pointer disabled:cursor-default disabled:opacity-35 ${
                        active
                          ? 'border-white bg-white font-semibold text-black'
                          : 'border-line text-neutral-400 hover:border-line-strong hover:text-white disabled:hover:border-line disabled:hover:text-neutral-400'
                      }`}
                    >
                      {row.key === 'subject' && option && <CategoryIcon category={option.value} className="h-3.5 w-3.5" strokeWidth={1.5} />}
                      {option ? option.label : 'Any'}
                      {n !== null && <span className={`font-mono text-[11px] ${active ? 'text-black/50' : 'text-neutral-600'}`}>{n}</span>}
                    </button>
                  )
                })}
                {/* The dropdowns ride at the end of the first row. */}
                {i === 0 && menuRows.length > 0 && (
                  <div className="ml-auto flex items-center gap-2 pl-4">
                    {menuRows.map((menu, j) => (
                      <FacetMenu
                        key={menu.key}
                        row={menu}
                        value={activeFacets[menu.key]}
                        counts={rowCounts[menu.key]}
                        onChange={(v) => setFacet(menu.key, v)}
                        align={j === menuRows.length - 1 ? 'right' : 'left'}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
            {chipRows.length === 0 && (
              <div className="flex items-center gap-2">
                {menuRows.map((menu) => (
                  <FacetMenu
                    key={menu.key}
                    row={menu}
                    value={activeFacets[menu.key]}
                    counts={rowCounts[menu.key]}
                    onChange={(v) => setFacet(menu.key, v)}
                  />
                ))}
              </div>
            )}
            {anyFacet && (
              <button onClick={() => setFacets(NO_FACETS)} className="text-[13px] text-neutral-500 underline underline-offset-4 hover:text-white cursor-pointer">
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* Content */}
      {photos.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-neutral-600">
          <Upload className="w-12 h-12 mb-4 text-neutral-700" strokeWidth={1} />
          <p className="text-sm font-medium text-neutral-400">No photos yet</p>
          <p className="text-[12px] text-neutral-600 mt-1 mb-6">Upload some photos to analyze them</p>
          <button onClick={onGoToUpload} className="px-5 py-2 bg-white text-black text-[13px] font-semibold hover:bg-neutral-200 transition-colors cursor-pointer">
            Go to Upload
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-neutral-600">
          <Eye className="w-12 h-12 mb-4 text-neutral-700" strokeWidth={1} />
          <p className="text-sm font-medium text-neutral-400">No photos found</p>
          <p className="text-[12px] text-neutral-600 mt-1">Try another tab, chip or search</p>
        </div>
      ) : (
        <div ref={gridRef} className={`grid gap-x-4 gap-y-3 ${GRID_CLASSES[gridSize]}`}>
          {items.map((item) => {
            if (item.kind === 'break') return <div key={item.key} aria-hidden className="col-span-full h-2" />
            if (item.kind === 'stack-head') {
              return (
                <div key={`head-${item.stack.id}`} className="col-span-full flex flex-wrap items-center gap-x-5 gap-y-2 border-l-2 border-accent pl-3 py-1 mt-2">
                  <span className="font-mono text-[12px] uppercase tracking-[0.14em] text-neutral-400">
                    Stack · {item.count} similar frames
                  </span>
                  <button onClick={() => keepBest(item.stack)} className="text-[13px] font-medium text-white hover:text-accent-ink cursor-pointer">
                    Keep best, reject rest <kbd>K</kbd>
                  </button>
                  <button onClick={() => toggleStack(item.stack.id)} className="text-[13px] text-neutral-400 hover:text-white cursor-pointer">
                    Collapse <kbd>S</kbd>
                  </button>
                </div>
              )
            }
            const photo = item.kind === 'stack' ? item.cover : item.photo
            return (
              <PhotoCard
                key={item.kind === 'stack' ? `stack-${item.stack.id}` : photo.id}
                photo={photo}
                selected={selectedIds.has(photo.id)}
                focused={photo.id === focused?.id}
                selectionMode={selectionMode}
                stack={item.kind === 'stack' ? item.info : undefined}
                stackPosition={item.kind === 'photo' ? item.stackPosition : undefined}
                onToggleSelect={toggleSelect}
                onTogglePick={togglePick}
                onToggleReject={toggleReject}
                onDiscard={discardOne}
                onDownload={downloadOne}
                onPeek={openPeek}
                onToggleStack={toggleStack}
              />
            )
          })}
        </div>
      )}

      {/* Bottom Summary Bar */}
      {filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <div className="flex items-center gap-4">
            <p className="text-[12px] font-mono text-neutral-500">
              Showing {filtered.length} of {photos.length} photos
            </p>
            <p className="hidden xl:block text-[12px] text-neutral-500">
              <Kbd>P</Kbd> pick · <Kbd>X</Kbd> reject · <Kbd>1</Kbd>–<Kbd>5</Kbd> rate · <Kbd>S</Kbd> stack · <Kbd>Space</Kbd> loupe
            </p>
            <label className="flex items-center gap-2 text-[12px] text-neutral-400 cursor-pointer hover:text-white">
              <input type="checkbox" checked={autoAdvance} onChange={(e) => setAutoAdvance(e.target.checked)} className="accent-[var(--color-accent)]" />
              Next photo after pick / reject
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SummaryButton danger onClick={() => requestDelete(flaggedIds, 'all flagged photos')} disabled={flaggedIds.length === 0}>
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              Discard all flagged
            </SummaryButton>
            <SummaryButton onClick={() => download(pickedPhotos)} disabled={pickedPhotos.length === 0 || isDownloading}>
              <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
              Download picked ({pickedPhotos.length})
            </SummaryButton>
            <button
              onClick={() => {
                const ids = photos.filter((p) => p.issues.length === 0 && p.status === 'unreviewed').map((p) => p.id)
                setStatus(ids, 'picked')
              }}
              disabled={!photos.some((p) => p.issues.length === 0 && p.status === 'unreviewed')}
              className="flex items-center gap-1.5 px-4 py-2 text-[13px] text-white bg-accent hover:bg-accent-ink transition-colors cursor-pointer font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Flag className="w-3.5 h-3.5" strokeWidth={1.75} />
              Pick all sharp
            </button>
          </div>
        </div>
      )}

      {/* Floating selection action bar */}
      {selectionMode && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-max">
          <div className="flex flex-wrap items-center justify-center gap-1 px-2 py-1.5 border border-white/[0.1] bg-[#1a1918] shadow-xl shadow-black/50">
            <button onClick={clearSelection} title="Clear selection (Esc)" className="p-2 text-neutral-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer">
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <span className="px-2 text-[13px] font-medium text-white whitespace-nowrap">{selectedPhotos.length} selected</span>
            <div className="w-px h-5 bg-white/[0.1] mx-1" />
            <BarAction onClick={() => setStatus(selectedPhotos.map((p) => p.id), 'picked')} hotkey="P" className="hover:text-accent-ink">
              <Flag className="w-3.5 h-3.5" strokeWidth={1.75} />
              Pick
            </BarAction>
            <BarAction onClick={() => setStatus(selectedPhotos.map((p) => p.id), 'rejected')} hotkey="X">
              <Ban className="w-3.5 h-3.5" strokeWidth={1.75} />
              Reject
            </BarAction>
            <BarAction onClick={() => download(selectedPhotos)} disabled={isDownloading}>
              {isDownloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Download className="w-3.5 h-3.5" strokeWidth={1.5} />}
              {selectedPhotos.length > 1 ? 'Download .zip' : 'Download'}
            </BarAction>
            <BarAction
              onClick={() => requestDelete(selectedPhotos.map((p) => p.id), plural(selectedPhotos.length))}
              className="text-red-300 hover:text-red-200 hover:bg-red-500/15"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              Remove
            </BarAction>
          </div>
        </div>
      )}

      {/* Toast: confirms each decision and offers undo */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          className={`fixed left-1/2 -translate-x-1/2 z-[55] flex items-center gap-3 pl-4 pr-2 py-2 border border-white/[0.1] bg-[#1a1918] text-[13px] text-white shadow-xl shadow-black/50 animate-[toast-in_150ms_ease-out] ${
            selectionMode ? 'bottom-24' : 'bottom-6'
          }`}
        >
          {toast.text}
          {toast.undo && history.length > 0 && (
            <button onClick={undo} className="flex items-center gap-1.5 px-2 py-1 text-neutral-300 hover:text-white hover:bg-white/[0.08] cursor-pointer">
              <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              Undo <Kbd>⌘Z</Kbd>
            </button>
          )}
        </div>
      )}

      {/* Full-screen loupe (Space) */}
      {loupeOpen && focused && (
        <Loupe
          photo={focused}
          next={view[focusIndex + 1] ?? null}
          position={focusIndex + 1}
          total={view.length}
          onSetStatus={(status) => {
            setStatus([focused.id], status)
            afterDecision([focused.id], status)
          }}
          onRate={(n) => decide([focused.id], () => ({ rating: n }), n === 0 ? 'Cleared rating' : `Rated ${'★'.repeat(n)}`)}
          onAccept={() => {
            const status = acceptedStatus(suggestionFor(focused))
            decide([focused.id], () => ({ status }), 'Accepted suggestion')
            afterDecision([focused.id], status)
          }}
          onClose={() => setLoupeOpen(false)}
        />
      )}

      {/* Press-and-hold preview: the whole frame, uncropped. Ignores the pointer so the release still reaches the page. */}
      {peek && peekPhoto && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-4 p-4 bg-black/90 pointer-events-none select-none">
          <div className="relative w-[92vw] h-[80vh]">
            <img src={peekPhoto.thumbUrl} alt={peekPhoto.fileName} draggable={false} className="absolute inset-0 w-full h-full object-contain" />
            <img
              src={peek.url}
              alt=""
              draggable={false}
              onLoad={() => setPeek((p) => (p && p.url === peek.url ? { ...p, loaded: true } : p))}
              className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-200 ${peek.loaded ? 'opacity-100' : 'opacity-0'}`}
            />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 max-w-[92vw]">
            <span className="text-[13px] font-medium text-white truncate max-w-[60vw]">{peekPhoto.fileName}</span>
            <span className="text-[11px] font-mono text-white/60 bg-white/[0.06] border border-white/[0.08] px-2 py-0.5 rounded">
              {peekPhoto.resolution} · {peekPhoto.size}
            </span>
            {peekPhoto.issues.map((issue) => {
              const meta = ISSUE_META[issue]
              return (
                <span key={issue} className={`inline-flex items-center gap-1 text-[10px] font-mono font-semibold uppercase tracking-[0.1em] px-2 py-0.5 border bg-black/60 ${meta.color} ${meta.borderColor}`}>
                  {meta.icon} {meta.label}
                </span>
              )
            })}
            {peekPhoto.category && peekPhoto.category !== UNCATEGORIZED && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold uppercase tracking-[0.1em] px-2 py-0.5 border bg-black/60 text-neutral-200 border-white/15">
                <CategoryIcon category={peekPhoto.category} className="w-2.5 h-2.5" strokeWidth={2} />
                {categoryLabel(peekPhoto.category)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {pendingDelete && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4" onClick={() => setPendingDelete(null)}>
          <div className="w-full max-w-sm border border-white/[0.1] bg-[#1a1918] p-6 space-y-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-white">Remove {plural(pendingDelete.ids.length)}?</h2>
              <p className="text-[13px] text-neutral-400 leading-relaxed">
                This removes {pendingDelete.label} from the gallery. The original files on your computer are not touched.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setPendingDelete(null)} className="px-4 py-2 text-[13px] font-medium text-neutral-300 hover:bg-white/[0.06] cursor-pointer">
                Cancel
              </button>
              <button
                autoFocus
                onClick={() => {
                  deletePhotos(pendingDelete.ids)
                  setPendingDelete(null)
                }}
                className="px-4 py-2 text-[13px] font-semibold text-white bg-red-500 hover:bg-red-400 cursor-pointer"
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ---------------- Small pieces ---------------- */

function Kbd({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>
}

function Stat({ value, label, accent = false }: { value: number; label: string; accent?: boolean }) {
  return (
    <div className="px-5 first:pl-5">
      <dd className={`font-display text-3xl font-bold tabular-nums ${accent ? 'text-accent-ink' : 'text-white'}`}>{value}</dd>
      <dt className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">{label}</dt>
    </div>
  )
}

function ToolbarButton({
  onClick,
  disabled,
  danger = false,
  active = false,
  children,
}: {
  onClick: () => void
  disabled?: boolean
  danger?: boolean
  active?: boolean
  children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`flex items-center gap-2 whitespace-nowrap border px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? 'border-white bg-white text-black'
          : danger
            ? 'border-line text-neutral-300 hover:border-red-400/40 hover:text-red-300'
            : 'border-line text-neutral-300 hover:border-line-strong hover:text-white'
      }`}
    >
      {children}
    </button>
  )
}

function SummaryButton({ onClick, disabled, danger = false, children }: { onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-1.5 px-4 py-2 text-[13px] text-neutral-300 border border-line transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        danger ? 'hover:border-red-400/30 hover:text-red-300 hover:bg-red-400/[0.05]' : 'hover:border-white/[0.2] hover:text-white'
      }`}
    >
      {children}
    </button>
  )
}

function BarAction({
  onClick,
  disabled,
  hotkey,
  className = 'hover:text-white',
  children,
}: {
  onClick: () => void
  disabled?: boolean
  hotkey?: string
  className?: string
  children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-2 px-3 py-2 text-[13px] font-medium text-neutral-300 hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-50 ${className}`}
    >
      {children}
      {hotkey && <kbd>{hotkey}</kbd>}
    </button>
  )
}
