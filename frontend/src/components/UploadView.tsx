import { useRef, useState } from 'react'
import { Upload, X, ArrowUpRight, Images, Sparkles, AlertCircle, ChevronDown } from 'lucide-react'
import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_TYPES,
  MAX_FILE_BYTES,
  formatSize,
  isAcceptedFile,
  makeThumbnail,
  mapPool,
  type Photo,
  type StagedFile,
} from '../lib/photos'
import { analysisFields, cullPhotos } from '../lib/api'
import type { TuningValues } from '../lib/tuning'
import { ProgressBar } from './ProgressBar'

interface UploadViewProps {
  /** `overridesUsed` is the tuning the batch was analyzed with (empty = server defaults). */
  onAnalyzed: (photos: Photo[], overridesUsed: TuningValues) => void
  /** User-tuned analyzer settings sent with the batch (empty = server defaults). */
  overrides: TuningValues
}

interface Progress {
  done: number
  total: number
}

/** Full decodes run this many at a time: a 60 MP camera file is ~240 MB once decoded. */
const PREPARE_CONCURRENCY = 3

const plural = (n: number, word = 'photo') => `${n} ${word}${n !== 1 ? 's' : ''}`

export function UploadView({ onAnalyzed, overrides }: UploadViewProps) {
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

  return (
    <div className="space-y-10">
      {/* Hero Section */}
      <div className="text-center space-y-4 max-w-2xl mx-auto">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-white/[0.06] bg-white/[0.03] text-[11px] font-mono text-neutral-500 uppercase tracking-widest">
          <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          Ready to import
        </div>
        <h1 className="text-5xl sm:text-6xl font-bold tracking-tight text-white leading-[1.05]">
          Drop your
          <br />
          <span className="bg-gradient-to-r from-violet-300 via-fuchsia-300 to-purple-400 bg-clip-text text-transparent">
            photos here
          </span>
        </h1>
        <p className="text-neutral-500 text-base max-w-md mx-auto leading-relaxed">
          Import your shoots and we'll detect exposure issues and blur automatically.
        </p>
      </div>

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

      {/* Drag & Drop Zone */}
      <div
        onClick={() => !busy && inputRef.current?.click()}
        onDragEnter={(e) => { e.preventDefault(); if (!busy) setIsDragging(true) }}
        onDragLeave={(e) => { e.preventDefault(); setIsDragging(false) }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          setIsDragging(false)
          if (e.dataTransfer.files.length > 0) addFiles(e.dataTransfer.files)
        }}
        aria-disabled={busy}
        className={`
          relative group rounded-2xl border transition-all duration-500 overflow-hidden
          ${busy ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
          ${isDragging
            ? 'border-violet-400/40 bg-violet-500/[0.06] scale-[1.005]'
            : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.1] hover:bg-white/[0.03]'
          }
        `}
      >
        {isDragging && (
          <div className="absolute inset-0 bg-gradient-to-b from-violet-500/[0.08] to-transparent pointer-events-none" />
        )}

        <div className="relative flex flex-col items-center justify-center py-24 px-6 pointer-events-none">
          <div
            className={`
              flex items-center justify-center w-14 h-14 rounded-2xl mb-8 transition-all duration-500
              border
              ${isDragging
                ? 'border-violet-400/30 bg-violet-500/10 shadow-[0_0_40px_rgba(139,92,246,0.15)]'
                : 'border-white/[0.06] bg-white/[0.03] group-hover:border-white/[0.1]'
              }
            `}
          >
            <Upload
              className={`w-6 h-6 transition-all duration-500 ${
                isDragging ? 'text-violet-300' : 'text-neutral-500 group-hover:text-neutral-300'
              }`}
              strokeWidth={1.5}
            />
          </div>

          <p className="text-lg font-medium text-neutral-200 mb-1.5">
            Drag & drop files
          </p>
          <p className="text-sm text-neutral-600 mb-8">
            or click anywhere in this area to browse
          </p>

          <span className="px-6 py-3 rounded-full bg-white text-black text-sm font-semibold transition-all duration-300 group-hover:scale-105 group-hover:shadow-[0_0_30px_rgba(255,255,255,0.1)] flex items-center gap-2">
            Choose Files
            <ArrowUpRight className="w-4 h-4" />
          </span>

          <div className="flex items-center gap-4 mt-8">
            {['JPG', 'PNG'].map((fmt) => (
              <span
                key={fmt}
                className="text-[10px] font-mono text-neutral-600 tracking-wider border border-white/[0.04] rounded px-2 py-0.5 uppercase"
              >
                {fmt}
              </span>
            ))}
            <span className="text-[10px] font-mono text-neutral-700 tracking-wider">≤ 25 MB each</span>
          </div>
        </div>
      </div>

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
      {(preparing || stagedFiles.length > 0) && (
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

          {!preparing && (
            <button
              onClick={analyze}
              disabled={ready.length === 0 || busy}
              className="w-full flex items-center justify-center gap-2.5 px-8 py-4 rounded-2xl text-base font-semibold text-black bg-gradient-to-r from-violet-400 to-fuchsia-400 hover:from-violet-300 hover:to-fuchsia-300 shadow-lg shadow-violet-500/25 hover:shadow-violet-500/40 transition-all duration-300 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none"
            >
              <Sparkles className={`w-5 h-5 ${analyzing ? 'animate-pulse' : ''}`} strokeWidth={1.75} />
              {analyzing ? 'Analyzing…' : `Analyze ${plural(ready.length)}`}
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
    </div>
  )
}
