import { useRef, useState } from 'react'
import { X, AlertCircle, ChevronDown, Plus, ArrowRight } from 'lucide-react'
import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_TYPES,
  MAX_FILE_BYTES,
  MAX_FILE_LABEL,
  formatSize,
  isAcceptedFile,
  makeThumbnail,
  mapPool,
  type Photo,
  type StagedFile,
} from '../lib/photos'
import { analysisFields, cullPhotos, warmUp } from '../lib/api'
import { uploadWidth } from '../lib/upload'
import { activePreset, type Tuning, type TuningValues } from '../lib/tuning'
import { ProgressBar } from './ProgressBar'
import { PresetChips } from './PresetChips'
import { DitherField } from './DitherField'

interface UploadViewProps {
  /** `overridesUsed` is the tuning the batch was analyzed with (empty = server defaults). */
  onAnalyzed: (photos: Photo[], overridesUsed: TuningValues) => void
  /** Shared tuning: the preset picked here is the one the batch is analyzed with. */
  tuning: Tuning
}

interface Progress {
  done: number
  total: number
}

/** Full decodes run this many at a time: a 60 MP camera file is ~240 MB once decoded. */
const PREPARE_CONCURRENCY = 3

const plural = (n: number, word = 'photo') => `${n} ${word}${n !== 1 ? 's' : ''}`

export function UploadView({ onAnalyzed, tuning }: UploadViewProps) {
  const { catalog, overrides } = tuning
  const preset = catalog ? activePreset(catalog, tuning.values) : null
  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([])
  const [isDragging, setIsDragging] = useState(false)
  const [preparing, setPreparing] = useState<Progress | null>(null)
  const [analyzing, setAnalyzing] = useState<Progress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showSkipped, setShowSkipped] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const busy = preparing !== null || analyzing !== null

  const addFiles = async (fileList: FileList | File[]) => {
    if (busy) return
    const files = Array.from(fileList)
    const accepted = files.filter(isAcceptedFile)
    const rejected = files.length - accepted.length
    setError(rejected > 0 ? `${plural(rejected, 'file')} skipped — only JPG and PNG are supported` : null)
    if (accepted.length === 0) return
    warmUp() // the page may have been open long enough for the server to go back to sleep

    setPreparing({ done: 0, total: accepted.length })
    try {
      const staged = await mapPool(
        accepted,
        PREPARE_CONCURRENCY,
        async (file): Promise<StagedFile> => {
          const base = { id: crypto.randomUUID(), file, fileName: file.name, size: formatSize(file.size) }
          if (file.size > MAX_FILE_BYTES) {
            return { ...base, thumbUrl: '', hash: [], resolution: '—', status: 'error', error: `Larger than ${MAX_FILE_LABEL}` }
          }
          try {
            return { ...base, ...(await makeThumbnail(file)), status: 'ready' }
          } catch {
            return { ...base, thumbUrl: '', hash: [], resolution: '—', status: 'error', error: 'Could not read image' }
          }
        },
        (done, total) => setPreparing({ done, total })
      )
      setStagedFiles((prev) => [...prev, ...staged])
    } finally {
      setPreparing(null)
    }
  }

  const revoke = (files: StagedFile[]) => files.forEach((f) => f.thumbUrl && URL.revokeObjectURL(f.thumbUrl))

  const clearAll = () => {
    revoke(stagedFiles)
    setStagedFiles([])
    setError(null)
  }

  const analyze = async () => {
    const toUpload = stagedFiles.filter((f) => f.status === 'ready')
    if (toUpload.length === 0 || busy) return

    setError(null)
    setAnalyzing({ done: 0, total: toUpload.length })
    const overridesUsed = overrides // the settings may change while the request is in flight
    try {
      const results = await cullPhotos(
        toUpload.map((f) => f.file),
        overridesUsed,
        (done, total) => setAnalyzing({ done, total }),
        uploadWidth(catalog, overridesUsed)
      )
      const today = new Date().toISOString().slice(0, 10)
      const analyzed: Photo[] = []
      const failed = new Map<string, string>()

      results.forEach((result, i) => {
        const staged = toUpload[i]
        if (result.status === 'error') {
          failed.set(staged.id, result.error ?? 'Analysis failed')
          return
        }
        analyzed.push({
          id: staged.id,
          fileName: staged.fileName,
          file: staged.file,
          thumbUrl: staged.thumbUrl, // ownership of the object URL moves to the gallery
          hash: staged.hash,
          resolution: staged.resolution,
          size: staged.size,
          ...analysisFields(result.analyses),
          status: 'unreviewed',
          rating: 0,
          dateAdded: today,
        })
      })

      // Keep only files that failed (plus any that were already invalid) in the staging list.
      const uploadedIds = new Set(toUpload.map((f) => f.id))
      setStagedFiles((prev) =>
        prev
          .filter((f) => !uploadedIds.has(f.id) || failed.has(f.id))
          .map((f) => (failed.has(f.id) ? { ...f, status: 'error', error: failed.get(f.id) } : f))
      )
      if (failed.size > 0) setError(`${plural(failed.size, 'file')} could not be analyzed`)
      if (analyzed.length > 0) onAnalyzed(analyzed, overridesUsed)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Analysis failed')
    } finally {
      setAnalyzing(null)
    }
  }

  const ready = stagedFiles.filter((f) => f.status === 'ready')
  const skipped = stagedFiles.filter((f) => f.status === 'error')
  const readyBytes = ready.reduce((acc, f) => acc + f.file.size, 0)

  const hasBatch = preparing !== null || stagedFiles.length > 0
  // Once a shoot is staged, the hero dithers its first frame: your photos, in ink.
  const heroSrc = ready.find((f) => f.thumbUrl)?.thumbUrl

  // dragenter/dragleave also fire when crossing child elements, so count depth instead of trusting one leave.
  const dragDepth = useRef(0)
  const dropHandlers = {
    onClick: () => !busy && inputRef.current?.click(),
    onDragEnter: (e: React.DragEvent) => {
      e.preventDefault()
      dragDepth.current++
      if (!busy) setIsDragging(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      e.preventDefault()
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setIsDragging(false)
    },
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      dragDepth.current = 0
      setIsDragging(false)
      if (!busy && e.dataTransfer.files.length > 0) addFiles(e.dataTransfer.files)
    },
  }

  const label = 'font-mono text-[11px] uppercase tracking-[0.16em] text-dim'

  return (
    <div className="space-y-12">
      {/* Hero and drop zone in one: click or drop a shoot on the landscape. With a shoot staged it
          dithers the first frame and takes more photos. Dragging over it resolves the dots. */}
      <div
        {...dropHandlers}
        role="button"
        tabIndex={busy ? -1 : 0}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !busy) {
            e.preventDefault()
            inputRef.current?.click()
          }
        }}
        aria-disabled={busy}
        aria-label={hasBatch ? 'Add more photos' : 'Choose photos to analyze'}
        className={`group relative outline-offset-4 transition-[outline-color] duration-150 focus-visible:outline-2 focus-visible:outline-white ${
          busy ? 'cursor-not-allowed' : 'cursor-pointer'
        } ${isDragging ? 'outline-2 outline-accent' : ''}`}
      >
        <DitherField
          key={heroSrc ?? 'landscape'}
          src={heroSrc}
          resolveOnHover
          resolved={isDragging}
          className={`w-full transition-[aspect-ratio] duration-500 ${
            hasBatch ? 'aspect-[3/1] sm:aspect-[21/5]' : 'aspect-[4/3] sm:aspect-[2/1] lg:aspect-[21/8]'
          }`}
        >
          {/* Call to action set in solid ink blocks along the bottom edge, so it reads over any part of the image. */}
          <div className={`pointer-events-none absolute inset-0 flex flex-col justify-end p-4 sm:p-6 ${busy ? 'opacity-0' : ''}`}>
            {hasBatch ? (
              <span className="inline-flex items-center gap-2 self-start bg-well px-4 py-2.5 text-[14px] font-medium text-white transition-colors group-hover:bg-white group-hover:text-black">
                <Plus className="h-4 w-4" strokeWidth={1.75} />
                {isDragging ? 'Release to add' : 'Add more photos'}
              </span>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <p className="self-start bg-well px-4 py-2 font-display text-3xl font-bold tracking-tight text-white sm:text-5xl">
                  {isDragging ? 'Release to add' : 'Drop a shoot here'}
                </p>
                <div className="flex items-stretch self-start sm:self-auto">
                  <span className="hidden items-center bg-well px-4 text-[13px] text-neutral-400 sm:flex">JPG or PNG, up to {MAX_FILE_LABEL}</span>
                  <span className="flex items-center gap-2 bg-white px-5 py-3 text-[14px] font-semibold text-black transition-colors group-hover:bg-accent group-hover:text-white">
                    Browse files
                    <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={2} />
                  </span>
                </div>
              </div>
            )}
          </div>
        </DitherField>
      </div>

      {/* Headline: editorial, asymmetric */}
      {hasBatch ? (
        <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight leading-none">
          Ready to cull<span className="text-accent-ink">.</span>
        </h1>
      ) : (
        <section className="grid items-end gap-8 lg:grid-cols-[1.5fr_1fr]">
          <h1 className="font-display text-6xl sm:text-7xl lg:text-[6.5rem] font-bold tracking-[-0.03em] leading-[0.92]">
            Find your
            <br />
            keepers<span className="text-accent-ink">.</span>
          </h1>
          <div className="space-y-5 lg:pb-3">
            <p className="max-w-md text-[17px] leading-relaxed text-neutral-300">
              PhotoCull reads every frame for blur, exposure and subject, stacks the near-duplicates, and leaves the
              final call to you. Photos are sent to the server only to be analyzed, and never stored.
            </p>
          </div>
        </section>
      )}

      {/* Hidden file input */}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={[...ACCEPTED_TYPES, ...ACCEPTED_EXTENSIONS].join(',')}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files)
          e.target.value = '' // allow re-selecting the same files
        }}
      />

      {/* Error */}
      {error && (
        <div className="flex items-center gap-3 border border-red-400/30 px-4 py-3 text-[14px] text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss error" className="p-1 hover:text-red-200 cursor-pointer">
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {/* Batch: count, preset, Analyze */}
      {hasBatch && (
        <section className="space-y-8">
          {preparing ? (
            <ProgressBar label="Preparing photos…" done={preparing.done} total={preparing.total} />
          ) : analyzing ? (
            <ProgressBar label="Analyzing photos…" done={analyzing.done} total={analyzing.total} />
          ) : (
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
              <div>
                <p className="font-display text-5xl font-bold tracking-tight">
                  {ready.length} <span className="text-neutral-500">photo{ready.length !== 1 && 's'}</span>
                </p>
                <p className="mt-1 font-mono text-[12px] text-neutral-500">{formatSize(readyBytes)} total</p>
              </div>
              <button onClick={clearAll} className={`${label} hover:text-red-400 transition-colors cursor-pointer`}>
                Clear all
              </button>
            </div>
          )}

          {catalog && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <p className={label}>Scene preset</p>
                <p className="text-[13px] text-neutral-500">
                  {preset ? preset.description : 'Custom settings from Detection tuning. Pick a preset to replace them.'}
                </p>
              </div>
              <PresetChips
                presets={catalog.presets}
                activeId={preset?.id ?? null}
                onSelect={tuning.applyPreset}
                disabled={analyzing !== null}
              />
            </div>
          )}

          {!preparing && (
            <button
              onClick={analyze}
              disabled={ready.length === 0 || busy}
              className="group flex w-full items-center justify-between bg-accent px-6 py-5 text-left text-white transition-colors duration-150 hover:bg-accent-ink cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span className="font-display text-2xl font-bold tracking-tight">
                {analyzing ? 'Analyzing…' : `Analyze ${plural(ready.length)}`}
              </span>
              <span className="flex items-center gap-3 font-mono text-[12px] uppercase tracking-[0.14em] text-white/75">
                {catalog && (preset ? preset.label : 'Custom')}
                <ArrowRight className="h-5 w-5 transition-transform duration-150 group-hover:translate-x-1" strokeWidth={1.75} />
              </span>
            </button>
          )}

          {skipped.length > 0 && !preparing && (
            <div className="space-y-2">
              <button
                onClick={() => setShowSkipped((v) => !v)}
                className="flex items-center gap-1.5 font-mono text-[12px] text-red-400/80 hover:text-red-300 cursor-pointer"
              >
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showSkipped ? 'rotate-180' : ''}`} strokeWidth={1.5} />
                {plural(skipped.length, 'file')} skipped
              </button>
              {showSkipped && (
                <ul className="space-y-1 pl-5">
                  {skipped.map((f) => (
                    <li key={f.id} className="flex gap-3 font-mono text-[12px]">
                      <span className="truncate text-neutral-400">{f.fileName}</span>
                      <span className="shrink-0 text-red-400/80">{f.error ?? 'Error'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}

      {/* How it works: three columns divided by rules */}
      {!hasBatch && (
        <ul className="grid border-t border-line sm:grid-cols-3">
          {[
            ['Drop a shoot', 'Hundreds of frames at once, shrunk in your browser before upload.'],
            ['Pick a scene', 'Portrait, concert, landscape: presets tune what counts as soft or dark.'],
            ['Keep the sharp ones', 'Pick, reject and rate from the keyboard; stacks fold the bursts away.'],
          ].map(([title, text], i) => (
            <li key={title} className={`space-y-2 py-6 sm:px-6 ${i > 0 ? 'border-t sm:border-t-0 sm:border-l border-line' : 'sm:pl-0'}`}>
              <p className="font-display text-xl font-bold tracking-tight">{title}</p>
              <p className="text-[14px] leading-relaxed text-neutral-500">{text}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
