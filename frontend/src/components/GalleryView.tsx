import { useState, useMemo, useEffect, useCallback, useRef, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import {
  Search,
  Sun,
  Moon,
  CircleDot,
  ShieldCheck,
  Eye,
  Trash2,
  Heart,
  HeartOff,
  Upload,
  Download,
  CheckSquare,
  Square,
  X,
  Loader2,
  LayoutGrid,
} from 'lucide-react'
import { ISSUE_META, type Photo } from '../lib/photos'
import { UNCATEGORIZED, categoryLabel, sortCategories } from '../lib/categories'
import { downloadPhotos } from '../lib/download'
import { CategoryIcon } from './CategoryIcon'
import { PhotoCard } from './PhotoCard'

type FilterMode = 'clean' | 'overexposed' | 'underexposed' | 'blurry' | 'issues' | 'liked' | 'all'

interface PendingDelete {
  ids: string[]
  label: string
}

interface GalleryViewProps {
  photos: Photo[]
  setPhotos: Dispatch<SetStateAction<Photo[]>>
  onGoToUpload: () => void
}

const plural = (n: number, word = 'photo') => `${n} ${word}${n !== 1 ? 's' : ''}`

const ISSUE_FILTERS: ReadonlySet<FilterMode> = new Set(['overexposed', 'underexposed', 'blurry', 'issues'])

/** Photos the classifier didn't label (or that weren't classified at all) share one bucket. */
const subjectOf = (p: Photo) => p.category ?? UNCATEGORIZED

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
    case 'liked':
      return p.liked
    case 'all':
      return true
  }
}

export function GalleryView({ photos, setPhotos, onGoToUpload }: GalleryViewProps) {
  const [searchQuery, setSearchQuery] = useState('')
  // Sharp photos are what most people keep, so they're shown first; a batch with none opens on All.
  const [filterMode, setFilterMode] = useState<FilterMode>(() =>
    photos.length > 0 && !photos.some((p) => p.issues.length === 0) ? 'all' : 'clean'
  )
  /** Subject from the classification analyzer; null = any. Combines (AND) with the quality filter. */
  const [subjectFilter, setSubjectFilter] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
  const [isDownloading, setIsDownloading] = useState(false)
  // Press-and-hold preview: the photo shown and an object URL of its original file.
  const [peek, setPeek] = useState<{ id: string; url: string; loaded: boolean } | null>(null)

  // Latest values for the stable card callbacks below (cards are memoized).
  const photosRef = useRef(photos)
  const filteredRef = useRef<Photo[]>([])
  const lastSelectedId = useRef<string | null>(null)
  const downloading = useRef(false)
  useEffect(() => {
    photosRef.current = photos
  }, [photos])

  // Only count selections for photos that still exist.
  const selectedPhotos = useMemo(() => photos.filter((p) => selectedIds.has(p.id)), [photos, selectedIds])
  const selectionMode = selectedPhotos.length > 0

  /* ---------------- Counts (one pass) ---------------- */

  const counts = useMemo(() => {
    const c: Record<FilterMode, number> = {
      clean: 0, overexposed: 0, underexposed: 0, blurry: 0, issues: 0, liked: 0, all: photos.length,
    }
    for (const p of photos) {
      if (p.issues.length === 0) c.clean++
      else c.issues++
      for (const issue of p.issues) c[issue]++
      if (p.liked) c.liked++
    }
    return c
  }, [photos])

  /* ---------------- Likes ---------------- */

  const setLiked = (ids: Set<string>, liked: boolean) => {
    setPhotos((prev) => prev.map((p) => (ids.has(p.id) ? { ...p, liked } : p)))
  }

  const toggleLike = useCallback(
    (id: string) => setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, liked: !p.liked } : p))),
    [setPhotos]
  )

  /* ---------------- Delete ---------------- */

  const deletePhotos = (ids: string[]) => {
    const doomed = new Set(ids)
    photosRef.current.filter((p) => doomed.has(p.id)).forEach((p) => URL.revokeObjectURL(p.thumbUrl))
    setPhotos((prev) => prev.filter((p) => !doomed.has(p.id)))
    setSelectedIds((prev) => new Set([...prev].filter((id) => !doomed.has(id))))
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

  /* ---------------- Subjects ---------------- */

  // Driven by the data, so categories added on the backend show up without a frontend change.
  // The list comes from all photos (chips don't jump around); counts follow the quality filter,
  // so each chip shows how many photos clicking it will reveal.
  const subjects = useMemo(() => {
    const all = new Map<string, number>()
    for (const p of photos) all.set(subjectOf(p), (all.get(subjectOf(p)) ?? 0) + 1)
    return sortCategories(all)
  }, [photos])
  const subjectCounts = useMemo(() => {
    const c = new Map<string, number>()
    for (const p of photos) if (matchesFilter(p, filterMode)) c.set(subjectOf(p), (c.get(subjectOf(p)) ?? 0) + 1)
    return c
  }, [photos, filterMode])
  // Hide all subject UI when the backend has classification switched off.
  const hasSubjects = photos.some((p) => p.category !== null)
  const activeSubject = subjectFilter !== null && subjects.includes(subjectFilter) ? subjectFilter : null

  /* ---------------- Filtering ---------------- */

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase()
    return photos.filter(
      (p) =>
        matchesFilter(p, filterMode) &&
        (activeSubject === null || subjectOf(p) === activeSubject) &&
        // Matches the file name or the subject, so typing "food" finds food photos.
        (!q ||
          p.fileName.toLowerCase().includes(q) ||
          (p.category !== null && categoryLabel(p.category).toLowerCase().includes(q)))
    )
  }, [photos, searchQuery, filterMode, activeSubject])

  useEffect(() => {
    filteredRef.current = filtered
  }, [filtered])

  /* ---------------- Selection ---------------- */

  const toggleSelect = useCallback((id: string, shiftKey: boolean) => {
    // Shift-click selects the range between the last clicked photo and this one.
    const last = lastSelectedId.current
    lastSelectedId.current = id
    if (shiftKey && last) {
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
  }, [])

  const selectMany = (ids: string[]) => setSelectedIds((prev) => new Set([...prev, ...ids]))
  const clearSelection = () => setSelectedIds(new Set())

  const allSelectedLiked = selectionMode && selectedPhotos.every((p) => p.liked)
  const allVisibleSelected = filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id))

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

  // Esc closes the preview, then cancels a pending delete, otherwise clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (peekOpen) closePeek()
      else if (pendingDelete) setPendingDelete(null)
      else setSelectedIds(new Set())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pendingDelete, peekOpen, closePeek])

  /* ---------------- Toolbar ---------------- */

  const filterChips: { label: string; value: FilterMode; icon: ReactNode; active: string }[] = [
    { label: 'Sharp', value: 'clean', icon: <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.5} />, active: 'bg-emerald-300 text-black' },
    { label: 'Over-exposed', value: 'overexposed', icon: <Sun className="w-3.5 h-3.5" strokeWidth={1.5} />, active: 'bg-amber-300 text-black' },
    { label: 'Under-exposed', value: 'underexposed', icon: <Moon className="w-3.5 h-3.5" strokeWidth={1.5} />, active: 'bg-blue-300 text-black' },
    { label: 'Blurry', value: 'blurry', icon: <CircleDot className="w-3.5 h-3.5" strokeWidth={1.5} />, active: 'bg-rose-300 text-black' },
    { label: 'Has issues', value: 'issues', icon: <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />, active: 'bg-white text-black' },
    { label: 'Liked', value: 'liked', icon: <Heart className="w-3.5 h-3.5" strokeWidth={1.5} />, active: 'bg-white text-black' },
    { label: 'All', value: 'all', icon: <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.5} />, active: 'bg-white text-black' },
  ]
  const activeChip = filterChips.find((c) => c.value === filterMode)!
  // "Discard these" works on an issue category, a subject (e.g. all screenshots), or both.
  const canDiscardView = ISSUE_FILTERS.has(filterMode) || activeSubject !== null
  const viewLabel = [
    ISSUE_FILTERS.has(filterMode) ? activeChip.label.toLowerCase() : null,
    activeSubject ? categoryLabel(activeSubject).toLowerCase() : null,
  ]
    .filter(Boolean)
    .join(' ')
  const flaggedIds = photos.filter((p) => p.issues.length > 0).map((p) => p.id)
  const likedPhotos = photos.filter((p) => p.liked)

  return (
    <div className={`space-y-8 ${selectionMode ? 'pb-24' : ''}`}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-white leading-tight">
            Gallery
          </h1>
          <p className="text-neutral-500 text-sm mt-1">
            Click photos to select · Shift-click for a range · Double-click to like · Hold to preview
          </p>
        </div>

        {/* Summary stats */}
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-emerald-400" />
            <div>
              <p className="text-lg font-bold font-mono text-white">{counts.clean}</p>
              <p className="text-[9px] font-mono text-neutral-600 uppercase tracking-wider">Sharp</p>
            </div>
          </div>
          <div className="w-px h-8 bg-white/[0.06]" />
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-amber-400" />
            <div>
              <p className="text-lg font-bold font-mono text-white">{counts.issues}</p>
              <p className="text-[9px] font-mono text-neutral-600 uppercase tracking-wider">Issues</p>
            </div>
          </div>
          <div className="w-px h-8 bg-white/[0.06]" />
          <div className="flex items-center gap-2.5">
            <Heart className="w-3 h-3 text-rose-300 fill-rose-300" strokeWidth={1.5} />
            <div>
              <p className="text-lg font-bold font-mono text-white">{counts.liked}</p>
              <p className="text-[9px] font-mono text-neutral-600 uppercase tracking-wider">Liked</p>
            </div>
          </div>
          <div className="w-px h-8 bg-white/[0.06]" />
          <div>
            <p className="text-lg font-bold font-mono text-white">{photos.length}</p>
            <p className="text-[9px] font-mono text-neutral-600 uppercase tracking-wider">Total</p>
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="rounded-2xl border border-white/[0.05] bg-white/[0.015] p-4 space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-600" strokeWidth={1.5} />
            <input
              type="text"
              placeholder="Search photos..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-11 pr-4 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.05] text-sm text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-violet-500/30 focus:bg-white/[0.04] transition-all font-mono"
            />
          </div>

          {/* Select all visible ⇄ deselect all */}
          <button
            onClick={() => (allVisibleSelected ? clearSelection() : selectMany(filtered.map((p) => p.id)))}
            disabled={filtered.length === 0}
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-white/[0.05] bg-white/[0.03] text-[12px] font-medium text-neutral-400 hover:text-white transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {allVisibleSelected
              ? <><Square className="w-4 h-4" strokeWidth={1.5} />Deselect all</>
              : <><CheckSquare className="w-4 h-4" strokeWidth={1.5} />Select all</>
            }
          </button>

          {/* Discard the current issue category and/or subject */}
          {canDiscardView && (
            <button
              onClick={() => requestDelete(filtered.map((p) => p.id), `these ${viewLabel} photos`)}
              disabled={filtered.length === 0}
              className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-white/[0.05] bg-white/[0.03] text-[12px] font-medium text-neutral-400 hover:text-red-400 hover:border-red-400/20 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-4 h-4" strokeWidth={1.5} />
              Discard these {filtered.length}
            </button>
          )}
        </div>

        {/* Category buttons (segmented) */}
        <div
          role="tablist"
          aria-label="Photo categories"
          className="flex flex-wrap items-center gap-1 p-1 rounded-xl border border-white/[0.05] bg-white/[0.03]"
        >
          {filterChips.map((chip) => {
            const active = filterMode === chip.value
            return (
              <button
                key={chip.value}
                role="tab"
                aria-selected={active}
                onClick={() => setFilterMode(chip.value)}
                className={`flex-1 min-w-max inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium transition-colors duration-200 cursor-pointer ${
                  active ? `${chip.active} font-semibold` : 'text-neutral-500 hover:text-neutral-200 hover:bg-white/[0.04]'
                }`}
              >
                {chip.icon}
                {chip.label}
                <span className={`font-mono text-[10px] ${active ? 'text-black/50' : 'text-neutral-700'}`}>
                  {counts[chip.value]}
                </span>
              </button>
            )
          })}
        </div>

        {/* Subject chips (from the classification analyzer) */}
        {hasSubjects && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-mono text-neutral-600 uppercase tracking-wider mr-1">
              Subject
            </span>
            {[null, ...subjects].map((subject) => {
              const active = activeSubject === subject
              return (
                <button
                  key={subject ?? 'any'}
                  // Clicking the active subject again clears it.
                  onClick={() => setSubjectFilter(active ? null : subject)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-mono tracking-wide transition-all duration-200 cursor-pointer border ${
                    active
                      ? 'bg-violet-300 text-black border-violet-300/40 font-semibold'
                      : 'bg-transparent text-neutral-500 border-white/[0.05] hover:text-neutral-200 hover:border-white/[0.1]'
                  }`}
                >
                  {subject && <CategoryIcon category={subject} className="w-3 h-3" strokeWidth={1.5} />}
                  {subject ? categoryLabel(subject) : 'Any'}
                  <span className={`text-[9px] ${active ? 'text-black/50' : 'text-neutral-700'}`}>
                    {subject ? subjectCounts.get(subject) ?? 0 : counts[filterMode]}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Content */}
      {photos.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-neutral-600">
          <Upload className="w-12 h-12 mb-4 text-neutral-800" strokeWidth={1} />
          <p className="text-sm font-medium text-neutral-500">No photos yet</p>
          <p className="text-[11px] font-mono text-neutral-700 mt-1 mb-6">Upload some photos to analyze them</p>
          <button
            onClick={onGoToUpload}
            className="px-5 py-2 rounded-full bg-white text-black text-[13px] font-semibold hover:scale-105 transition-all cursor-pointer"
          >
            Go to Upload
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-neutral-600">
          <Eye className="w-12 h-12 mb-4 text-neutral-800" strokeWidth={1} />
          <p className="text-sm font-medium text-neutral-500">No photos found</p>
          <p className="text-[11px] font-mono text-neutral-700 mt-1">Try another category or search</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2">
          {filtered.map((photo) => (
            <PhotoCard
              key={photo.id}
              photo={photo}
              selected={selectedIds.has(photo.id)}
              selectionMode={selectionMode}
              onToggleSelect={toggleSelect}
              onToggleLike={toggleLike}
              onDiscard={discardOne}
              onDownload={downloadOne}
              onPeek={openPeek}
            />
          ))}
        </div>
      )}

      {/* Bottom Summary Bar */}
      {filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-white/[0.04] bg-white/[0.01]">
          <p className="text-[11px] font-mono text-neutral-600">
            Showing {filtered.length} of {photos.length} photos
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => requestDelete(flaggedIds, 'all flagged photos')}
              disabled={flaggedIds.length === 0}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full text-[12px] font-mono text-neutral-500 border border-white/[0.05] hover:border-red-400/20 hover:text-red-400 hover:bg-red-400/[0.04] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              Discard all flagged
            </button>
            <button
              onClick={() => download(likedPhotos)}
              disabled={likedPhotos.length === 0 || isDownloading}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full text-[12px] font-mono text-neutral-400 border border-white/[0.05] hover:border-white/[0.15] hover:text-white transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
              Download liked ({likedPhotos.length})
            </button>
            <button
              onClick={() => setLiked(new Set(photos.filter((p) => p.issues.length === 0).map((p) => p.id)), true)}
              disabled={counts.clean === 0}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full text-[12px] font-mono text-black bg-white hover:scale-105 transition-all cursor-pointer font-semibold disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100"
            >
              <Heart className="w-3.5 h-3.5" strokeWidth={1.5} />
              Like all sharp photos
            </button>
          </div>
        </div>
      )}

      {/* Floating selection action bar */}
      {selectionMode && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-max">
          <div className="flex flex-wrap items-center justify-center gap-1 px-2 py-1.5 rounded-full border border-white/[0.08] bg-black/80 backdrop-blur-2xl shadow-2xl shadow-black/60">
            <button
              onClick={clearSelection}
              title="Clear selection (Esc)"
              className="p-2 rounded-full text-neutral-400 hover:text-white hover:bg-white/[0.06] transition-all cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <span className="px-2 text-[13px] font-medium text-white whitespace-nowrap">
              {selectedPhotos.length} selected
            </span>

            <div className="w-px h-5 bg-white/[0.08] mx-1" />

            <button
              onClick={() => setLiked(new Set(selectedPhotos.map((p) => p.id)), !allSelectedLiked)}
              className="flex items-center gap-2 px-3 py-2 rounded-full text-[13px] font-medium text-neutral-300 hover:text-rose-300 hover:bg-rose-500/10 transition-all cursor-pointer"
            >
              {allSelectedLiked
                ? <><HeartOff className="w-3.5 h-3.5" strokeWidth={1.5} />Unlike</>
                : <><Heart className="w-3.5 h-3.5" strokeWidth={1.5} />Like</>
              }
            </button>
            <button
              onClick={() => download(selectedPhotos)}
              disabled={isDownloading}
              className="flex items-center gap-2 px-3 py-2 rounded-full text-[13px] font-medium text-neutral-300 hover:text-white hover:bg-white/[0.06] transition-all cursor-pointer disabled:opacity-50"
            >
              {isDownloading
                ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                : <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
              }
              {selectedPhotos.length > 1 ? 'Download .zip' : 'Download'}
            </button>
            <button
              onClick={() => requestDelete(selectedPhotos.map((p) => p.id), plural(selectedPhotos.length))}
              className="flex items-center gap-2 px-3 py-2 rounded-full text-[13px] font-medium text-red-300 hover:text-red-200 hover:bg-red-500/15 transition-all cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Press-and-hold preview: the whole frame, uncropped. Ignores the pointer so the release still reaches the page. */}
      {peek && peekPhoto && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-4 p-4 bg-black/90 backdrop-blur-sm pointer-events-none select-none">
          <div className="relative w-[92vw] h-[80vh]">
            <img
              src={peekPhoto.thumbUrl}
              alt={peekPhoto.fileName}
              draggable={false}
              className="absolute inset-0 w-full h-full object-contain"
            />
            <img
              src={peek.url}
              alt=""
              draggable={false}
              onLoad={() => setPeek((p) => (p && p.url === peek.url ? { ...p, loaded: true } : p))}
              className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-200 ${
                peek.loaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 max-w-[92vw]">
            <span className="text-[13px] font-medium text-white truncate max-w-[60vw]">{peekPhoto.fileName}</span>
            <span className="text-[10px] font-mono text-white/60 bg-white/[0.06] border border-white/[0.08] px-2 py-0.5 rounded">
              {peekPhoto.resolution} · {peekPhoto.size}
            </span>
            {peekPhoto.issues.length > 0 ? (
              peekPhoto.issues.map((issue) => {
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
            {peekPhoto.category && peekPhoto.category !== UNCATEGORIZED && (
              <span className="inline-flex items-center gap-1 text-[9px] font-mono font-semibold uppercase tracking-[0.12em] px-2 py-0.5 rounded-full border bg-violet-400/[0.08] text-violet-200 border-violet-400/20">
                <CategoryIcon category={peekPhoto.category} className="w-2.5 h-2.5" strokeWidth={2} />
                {categoryLabel(peekPhoto.category)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm px-4"
          onClick={() => setPendingDelete(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-[#111] p-6 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-white">
                Delete {plural(pendingDelete.ids.length)}?
              </h2>
              <p className="text-[13px] text-neutral-500 leading-relaxed">
                This removes {pendingDelete.label} from the gallery. The original files on your computer are not touched.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setPendingDelete(null)}
                className="px-4 py-2 rounded-full text-[13px] font-medium text-neutral-300 hover:bg-white/[0.06] cursor-pointer"
              >
                Cancel
              </button>
              <button
                autoFocus
                onClick={() => { deletePhotos(pendingDelete.ids); setPendingDelete(null) }}
                className="px-4 py-2 rounded-full text-[13px] font-semibold text-white bg-red-500 hover:bg-red-400 cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
