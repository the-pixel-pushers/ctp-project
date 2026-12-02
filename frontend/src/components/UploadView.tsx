import { useRef, useState } from 'react'
import { Upload, X, ArrowRight, Images, Sparkles, AlertCircle, ChevronDown, Lock, Plus } from 'lucide-react'
import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_TYPES,
  MAX_FILE_BYTES,
  ISSUE_META,
  formatSize,
  isAcceptedFile,
  makeThumbnail,
  mapPool,
  type Photo,
  type StagedFile,
} from '../lib/photos'
import { analysisFields, cullPhotos } from '../lib/api'
import { activePreset, type Tuning, type TuningValues } from '../lib/tuning'
import { ProgressBar } from './ProgressBar'
import { PresetChips } from './PresetChips'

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

    setPreparing({ done: 0, total: accepted.length })
    try {
      const staged = await mapPool(
        accepted,
        PREPARE_CONCURRENCY,
        async (file): Promise<StagedFile> => {
          const base = { id: crypto.randomUUID(), file, fileName: file.name, size: formatSize(file.size) }
          if (file.size > MAX_FILE_BYTES) {
            return { ...base, thumbUrl: '', resolution: '—', status: 'error', error: 'Larger than 25 MB' }
          }
          try {
            return { ...base, ...(await makeThumbnail(file)), status: 'ready' }
          } catch {
            return { ...base, thumbUrl: '', resolution: '—', status: 'error', error: 'Could not read image' }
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
        (done, total) => setAnalyzing({ done, total })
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
          resolution: staged.resolution,
          size: staged.size,
          ...analysisFields(result.analyses),
          liked: false,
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

  const dropHandlers = {
    onClick: () => !busy && inputRef.current?.click(),
    onDragEnter: (e: React.DragEvent) => { e.preventDefault(); if (!busy) setIsDragging(true) },
    onDragLeave: (e: React.DragEvent) => { e.preventDefault(); setIsDragging(false) },
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragging(false)
      if (e.dataTransfer.files.length > 0) addFiles(e.dataTransfer.files)
    },
  }

  return (
    <div className="space-y-8">
      {/* Hero: what PhotoCull does. Shrinks once a batch is in progress. */}
      <div className={`text-center max-w-2xl mx-auto transition-all duration-500 ${hasBatch ? 'space-y-2' : 'space-y-4'}`}>
        {!hasBatch && (
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-white/[0.06] bg-white/[0.03] text-[11px] font-mono text-neutral-500 tracking-wide">
            <Lock className="w-3 h-3 text-emerald-400" strokeWidth={2} />
            Private · photos are analyzed, never stored
          </div>
        )}
        <h1
          className={`font-bold tracking-tight text-white leading-[1.05] transition-all duration-500 ${
            hasBatch ? 'text-3xl sm:text-4xl' : 'text-5xl sm:text-6xl'
          }`}
        >
          Find your keepers{' '}
          <span className="bg-gradient-to-r from-violet-300 via-fuchsia-300 to-purple-400 bg-clip-text text-transparent">
            in seconds.
          </span>
        </h1>
        {!hasBatch && (
          <p className="text-neutral-500 text-base max-w-lg mx-auto leading-relaxed">
            PhotoCull flags blurry, over- and under-exposed shots so you only review the photos worth keeping.
          </p>
        )}
      </div>

      {!hasBatch && <SampleTiles />}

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

      {/* Error banner */}
      {error && (
        <div className="flex items-center gap-3 px-4 py-3 rounded-xl border border-red-400/20 bg-red-500/[0.06] text-red-300 text-[13px]">
          <AlertCircle className="w-4 h-4 flex-shrink-0" strokeWidth={1.5} />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss error" className="p-1 rounded hover:bg-red-500/10 cursor-pointer">
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {/* Batch summary, progress and the Analyze action */}
      {hasBatch && (
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-6 space-y-6">
          {preparing ? (
            <ProgressBar label="Preparing photos…" done={preparing.done} total={preparing.total} />
          ) : analyzing ? (
            <ProgressBar label="Analyzing photos…" done={analyzing.done} total={analyzing.total} />
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center justify-center w-11 h-11 rounded-xl border border-white/[0.06] bg-white/[0.03]">
                <Images className="w-5 h-5 text-neutral-400" strokeWidth={1.5} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-base font-semibold text-white">{plural(ready.length)} ready</p>
                <p className="text-[11px] font-mono text-neutral-600">{formatSize(readyBytes)} total</p>
              </div>
              <button
                onClick={clearAll}
                className="text-[11px] font-mono text-neutral-600 hover:text-red-400 transition-colors cursor-pointer tracking-wide uppercase"
              >
                Clear all
              </button>
            </div>
          )}

          {/* Scene preset the batch will be analyzed with */}
          {catalog && (
            <div className="space-y-2.5 pt-1 border-t border-white/[0.04]">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-4">
                <p className="text-[11px] font-mono uppercase tracking-wider text-neutral-500">Scene preset</p>
                <p className="text-[11px] text-neutral-600">
                  {preset
                    ? preset.description
                    : 'Custom settings from Detection tuning. Pick a preset to replace them.'}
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
              className="w-full flex items-center justify-center gap-2.5 px-8 py-4 rounded-2xl text-base font-semibold text-black bg-gradient-to-r from-violet-400 to-fuchsia-400 hover:from-violet-300 hover:to-fuchsia-300 shadow-lg shadow-violet-500/25 hover:shadow-violet-500/40 transition-all duration-300 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none"
            >
              <Sparkles className={`w-5 h-5 ${analyzing ? 'animate-pulse' : ''}`} strokeWidth={1.75} />
              {analyzing ? 'Analyzing…' : `Analyze ${plural(ready.length)}`}
              {catalog && (
                <span className="font-normal text-black/60">· {preset ? preset.label : 'Custom'}</span>
              )}
            </button>
          )}

          {skipped.length > 0 && !preparing && (
            <div className="space-y-2">
              <button
                onClick={() => setShowSkipped((s) => !s)}
                className="flex items-center gap-1.5 text-[11px] font-mono text-red-400/80 hover:text-red-300 cursor-pointer"
              >
                <ChevronDown className={`w-3 h-3 transition-transform ${showSkipped ? 'rotate-180' : ''}`} strokeWidth={1.5} />
                {plural(skipped.length, 'file')} skipped
              </button>
              {showSkipped && (
                <ul className="space-y-1 pl-4">
                  {skipped.map((f) => (
                    <li key={f.id} className="flex gap-3 text-[11px] font-mono">
                      <span className="text-neutral-400 truncate">{f.fileName}</span>
                      <span className="text-red-400/80 flex-shrink-0">{f.error ?? 'Error'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Drop zone: one line before a batch, a slim "add more" bar after. The whole box is clickable. */}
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
        className={`group relative rounded-2xl border border-dashed transition-all duration-300 ${
          busy ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
        } ${
          isDragging
            ? 'border-violet-400/60 bg-violet-500/[0.08] scale-[1.005]'
            : 'border-white/[0.1] bg-white/[0.015] hover:border-white/[0.2] hover:bg-white/[0.03]'
        }`}
      >
        {hasBatch ? (
          <div className="flex items-center justify-center gap-2 py-3 px-6 pointer-events-none text-[13px] text-neutral-500 group-hover:text-neutral-200 transition-colors">
            <Plus className="w-4 h-4" strokeWidth={1.75} />
            Add more photos
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-center justify-center gap-x-4 gap-y-3 py-8 px-6 pointer-events-none">
            <div
              className={`flex items-center justify-center w-10 h-10 rounded-xl border transition-colors duration-300 ${
                isDragging ? 'border-violet-400/40 bg-violet-500/10' : 'border-white/[0.08] bg-white/[0.03]'
              }`}
            >
              <Upload
                className={`w-5 h-5 transition-colors ${isDragging ? 'text-violet-300' : 'text-neutral-400 group-hover:text-white'}`}
                strokeWidth={1.5}
              />
            </div>
            <p className="text-base text-neutral-300">
              {isDragging ? 'Release to add your photos' : 'Drop photos or'}
            </p>
            {!isDragging && (
              <span className="px-5 py-2 rounded-full bg-white text-black text-sm font-semibold transition-transform duration-300 group-hover:scale-105">
                Browse
              </span>
            )}
            <span className="sm:ml-4 text-[11px] font-mono text-neutral-600 tracking-wide">
              JPG · PNG · ≤ 25 MB
            </span>
          </div>
        )}
      </div>

      {/* How it works */}
      {!hasBatch && (
        <ol className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-[12px] text-neutral-500">
          {['Drop a shoot', 'Pick a scene', 'Keep the sharp ones'].map((step, i) => (
            <li key={step} className="flex items-center gap-3">
              {i > 0 && <ArrowRight className="w-3.5 h-3.5 text-neutral-700" strokeWidth={1.5} aria-hidden />}
              <span className="flex items-center gap-2">
                <span className="flex items-center justify-center w-5 h-5 rounded-full border border-white/[0.1] text-[10px] font-mono text-neutral-400">
                  {i + 1}
                </span>
                {step}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/* ---------------- Sample result tiles ---------------- */

interface Sample {
  label: string
  pill: string
  /** Background of the stand-in "photo". */
  scene: string
  /** Extra classes on the subject layer (blur, washed out…). */
  subject: string
  tilt: string
}

// Decorative stand-ins (no real photos) wearing the same tags the gallery uses.
const SAMPLES: Sample[] = [
  {
    label: '✓ Sharp',
    pill: 'bg-emerald-400/[0.12] text-emerald-300 border-emerald-400/25',
    scene: 'from-indigo-500/50 via-violet-500/30 to-fuchsia-500/40',
    subject: '',
    tilt: '-rotate-3',
  },
  {
    label: `${ISSUE_META.blurry.icon} ${ISSUE_META.blurry.label}`,
    pill: `${ISSUE_META.blurry.bgColor} ${ISSUE_META.blurry.color} ${ISSUE_META.blurry.borderColor}`,
    scene: 'from-rose-500/40 via-purple-500/30 to-sky-500/30',
    subject: 'blur-[5px]',
    tilt: '-rotate-1 translate-y-2',
  },
  {
    label: `${ISSUE_META.overexposed.icon} ${ISSUE_META.overexposed.label}`,
    pill: `${ISSUE_META.overexposed.bgColor} ${ISSUE_META.overexposed.color} ${ISSUE_META.overexposed.borderColor}`,
    scene: 'from-amber-100/80 via-white/70 to-amber-200/60',
    subject: 'opacity-30',
    tilt: 'rotate-1 translate-y-2',
  },
  {
    label: `${ISSUE_META.underexposed.icon} ${ISSUE_META.underexposed.label}`,
    pill: `${ISSUE_META.underexposed.bgColor} ${ISSUE_META.underexposed.color} ${ISSUE_META.underexposed.borderColor}`,
    scene: 'from-slate-900 via-slate-950 to-black',
    subject: 'opacity-20',
    tilt: 'rotate-3',
  },
]

function SampleTiles() {
  return (
    <div aria-hidden className="flex justify-center gap-3 sm:gap-5 select-none">
      {SAMPLES.map((s) => (
        <div
          key={s.label}
          className={`relative w-[22%] max-w-[150px] aspect-[4/5] rounded-xl overflow-hidden border border-white/[0.08] shadow-xl shadow-black/40 bg-gradient-to-br ${s.scene} ${s.tilt} transition-transform duration-500 hover:rotate-0 hover:-translate-y-1`}
        >
          {/* Stand-in subject: a head-and-shoulders silhouette over a horizon */}
          <div className={`absolute inset-0 ${s.subject}`}>
            <div className="absolute inset-x-0 bottom-0 h-1/3 bg-black/25" />
            <div className="absolute left-1/2 -translate-x-1/2 top-[28%] w-[34%] aspect-square rounded-full bg-white/70" />
            <div className="absolute left-1/2 -translate-x-1/2 bottom-0 w-[64%] h-[34%] rounded-t-full bg-white/60" />
          </div>
          <span
            className={`absolute top-2 left-2 inline-flex items-center gap-1 text-[8px] sm:text-[9px] font-mono font-semibold uppercase tracking-[0.1em] px-1.5 sm:px-2 py-0.5 rounded-full border bg-black/40 ${s.pill}`}
          >
            {s.label}
          </span>
        </div>
      ))}
    </div>
  )
}
