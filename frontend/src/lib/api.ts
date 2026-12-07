import { sendInBatches } from './batching'
import type { Photo, QualityIssue } from './photos'
import { shrinkForUpload } from './upload'
import type { TuningValues } from './tuning'

// In dev, Vite proxies /api to the FastAPI backend (see vite.config.ts).
// Set VITE_API_URL to point at a backend elsewhere (e.g. http://localhost:8000).
export const API_BASE: string = import.meta.env.VITE_API_URL ?? ''

/** Must match PHOTOSORT_MAX_FILES_PER_BATCH on the backend. */
const MAX_FILES_PER_BATCH = 100

export interface AnalysisOut {
  status: 'success' | 'error'
  flag: string | null
  score: number | null
  metrics: Record<string, number>
  error: string | null
}

export interface ImageResult {
  filename: string
  status: 'success' | 'error'
  analyses: Record<string, AnalysisOut>
  error: string | null
}

interface CullBatchResponse {
  batch_id: string
  total_processed: number
  results: ImageResult[]
}

/**
 * Wake the backend without waiting for it. A deployed server scales to zero when idle and needs a
 * while to start and load CLIP, so pinging it when the page opens (and when photos are added) lets
 * that happen while thumbnails are being made, instead of on the first analysis request.
 * `no-cors`: the response is never read, so no CORS check can fail it.
 */
export function warmUp(): void {
  fetch(`${API_BASE}/health`, { mode: 'no-cors' }).catch(() => {
    /* best effort: a real request reports the error */
  })
}

async function postBatch(files: File[], overrides: TuningValues, skip: string[]): Promise<ImageResult[]> {
  const form = new FormData()
  for (const file of files) form.append('files', file, file.name)
  if (Object.keys(overrides).length > 0) form.append('tuning', JSON.stringify(overrides))
  for (const name of skip) form.append('skip', name)

  let res: Response
  try {
    res = await fetch(`${API_BASE}/api/v1/cull-batch`, { method: 'POST', body: form })
  } catch {
    // A deployed server on a free host sleeps when idle and takes a minute to wake up.
    throw new Error(
      API_BASE
        ? 'Could not reach the analysis server. If it was idle it may be waking up; try again in a minute.'
        : 'Could not reach the backend. Is it running on http://localhost:8000?'
    )
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.detail ? String(body.detail) : `Backend returned ${res.status}`)
  }
  const data: CullBatchResponse = await res.json()
  return data.results
}

/**
 * Files per request. Small batches let the progress bar move steadily; two requests in flight keep
 * the backend's worker pool busy while the next batch uploads.
 */
const BATCH_FILES = Math.min(8, MAX_FILES_PER_BATCH)
const BATCHES_IN_FLIGHT = 2
/**
 * Bytes of photos per request. Cloud Run rejects request bodies over 32 MiB with a 413 that carries no
 * CORS headers, so the browser only sees a network error; this leaves room for multipart overhead.
 */
const BATCH_BYTES = 24 * 1024 * 1024
/**
 * Largest single upload. Must not exceed PHOTOSORT_MAX_FILE_BYTES on the backend, and stays under
 * Cloud Run's 32 MiB request cap. Originals may be bigger (see MAX_FILE_BYTES): they are shrunk first,
 * and a copy still over this (shrinking failed, or a huge PNG) is reported as an error, not sent.
 */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024

/** Post the files that fit; the rest get an error result without a request. Order is kept. */
async function postFitting(files: File[], overrides: TuningValues, skip: string[]): Promise<ImageResult[]> {
  const fits = (f: File) => f.size <= MAX_UPLOAD_BYTES
  const toSend = files.filter(fits)
  const sent = toSend.length > 0 ? await postBatch(toSend, overrides, skip) : []
  if (sent.length !== toSend.length) throw new Error(`Expected ${toSend.length} results, got ${sent.length}`)
  let k = 0
  return files.map((f) =>
    fits(f)
      ? sent[k++]
      : {
          filename: f.name,
          status: 'error',
          analyses: {},
          error: 'Too large to upload, even after shrinking (limit 25 MB)',
        }
  )
}

/**
 * Send files to the backend for analysis. Results come back in the same order as `files`.
 * `overrides` are the user's tuned analyzer settings (only values that differ from the server
 * defaults). `onProgress` is called with the number of files analyzed so far. With `maxWidth`,
 * wider photos are shrunk before upload (see `uploadWidth`); the result filenames don't change.
 * Analyzers named in `skip` are not run (a server that doesn't know one ignores it).
 */
export async function cullPhotos(
  files: File[],
  overrides: TuningValues = {},
  onProgress?: (done: number, total: number) => void,
  maxWidth?: number,
  skip: string[] = []
): Promise<ImageResult[]> {
  onProgress?.(0, files.length)
  return sendInBatches(
    files.length,
    // Shrinking is throttled inside shrinkForUpload; the lookahead keeps a batch ready while one uploads.
    (i) => (maxWidth ? shrinkForUpload(files[i], maxWidth) : Promise.resolve(files[i])),
    (batch) => postFitting(batch, overrides, skip),
    { maxFiles: BATCH_FILES, maxBytes: BATCH_BYTES, inFlight: BATCHES_IN_FLIGHT, lookahead: BATCH_FILES + 2 },
    (done) => onProgress?.(done, files.length)
  )
}

export interface PresetSuggestion {
  preset_id: string
  /** Share of the batch matching the preset's scene, 0..1. */
  confidence: number
  matched: number
  total: number
  reasons: string[]
  alternatives: { preset_id: string; confidence: number }[]
}

/**
 * Ask the backend for the best scene preset for a batch analyzed with default tuning.
 * Resolves to null when no scene stands out (stay on Default).
 */
export async function suggestPreset(photos: Pick<Photo, 'flags' | 'metrics'>[]): Promise<PresetSuggestion | null> {
  const res = await fetch(`${API_BASE}/api/v1/suggest-preset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ photos: photos.map(({ flags, metrics }) => ({ flags, metrics })) }),
  })
  if (!res.ok) throw new Error(`Backend returned ${res.status}`)
  return res.json()
}

export type AnalysisFields = Pick<
  Photo,
  'issues' | 'flags' | 'scores' | 'metrics' | 'category' | 'categoryConfidence'
>

/** The analysis-derived Photo fields, shared by first analysis and re-analysis. */
export function analysisFields(analyses: Record<string, AnalysisOut>): AnalysisFields {
  return {
    issues: issuesFromAnalyses(analyses),
    flags: Object.fromEntries(Object.entries(analyses).map(([name, a]) => [name, a.flag ?? 'ERROR'])),
    scores: Object.fromEntries(Object.entries(analyses).map(([name, a]) => [name, a.score])),
    metrics: Object.fromEntries(Object.entries(analyses).map(([name, a]) => [name, a.metrics ?? {}])),
    ...categoryFromAnalyses(analyses),
  }
}

/**
 * Subject tagging doesn't depend on tuning, so re-analysis skips the classifier (CLIP, the slowest
 * analyzer) and keeps each photo's previous result.
 */
export const REANALYZE_SKIP = ['classification']

/** `fields` with `previous`'s classification result wherever `analyses` has none. */
export function keepClassification(
  previous: AnalysisFields,
  fields: AnalysisFields,
  analyses: Record<string, AnalysisOut>
): AnalysisFields {
  if (analyses.classification) return fields
  const carry = <V,>(from: Record<string, V>, into: Record<string, V>) =>
    'classification' in from ? { ...into, classification: from.classification } : into
  return {
    ...fields,
    flags: carry(previous.flags, fields.flags),
    scores: carry(previous.scores, fields.scores),
    metrics: carry(previous.metrics, fields.metrics),
    category: previous.category,
    categoryConfidence: previous.categoryConfidence,
  }
}

/** Translate the backend's analyzer flags into the issue tags the gallery groups by. */
export function issuesFromAnalyses(analyses: Record<string, AnalysisOut>): QualityIssue[] {
  const issues: QualityIssue[] = []
  if (analyses.overexposure?.flag === 'OVEREXPOSED') issues.push('overexposed')
  if (analyses.underexposure?.flag === 'UNDEREXPOSED') issues.push('underexposed')
  // SHALLOW_FOCUS (intentional background blur) counts as fine.
  if (analyses.blur?.flag === 'BLURRY') issues.push('blurry')
  return issues
}

/** The classification analyzer's top category (flag 'ANIMALS' -> 'animals') and its confidence. */
export function categoryFromAnalyses(analyses: Record<string, AnalysisOut>): {
  category: string | null
  categoryConfidence: number | null
} {
  const c = analyses.classification
  if (c?.status !== 'success' || !c.flag) return { category: null, categoryConfidence: null }
  return { category: c.flag.toLowerCase(), categoryConfidence: c.score }
}
