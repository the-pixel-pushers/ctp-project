import { mapPool, type Photo, type QualityIssue } from './photos'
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

async function postBatch(files: File[], overrides: TuningValues): Promise<ImageResult[]> {
  const form = new FormData()
  for (const file of files) form.append('files', file, file.name)
  if (Object.keys(overrides).length > 0) form.append('tuning', JSON.stringify(overrides))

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
 * Files per request. Small chunks let the progress bar move steadily; two requests in flight keep
 * the backend's worker pool busy while the next chunk uploads.
 */
const CHUNK_SIZE = Math.min(8, MAX_FILES_PER_BATCH)
const CHUNKS_IN_FLIGHT = 2

/**
 * Send files to the backend for analysis. Results come back in the same order as `files`.
 * `overrides` are the user's tuned analyzer settings (only values that differ from the server
 * defaults). `onProgress` is called with the number of files analyzed so far. With `maxWidth`,
 * wider photos are shrunk before upload (see `uploadWidth`); the result filenames don't change.
 */
export async function cullPhotos(
  files: File[],
  overrides: TuningValues = {},
  onProgress?: (done: number, total: number) => void,
  maxWidth?: number
): Promise<ImageResult[]> {
  const chunks: File[][] = []
  for (let i = 0; i < files.length; i += CHUNK_SIZE) chunks.push(files.slice(i, i + CHUNK_SIZE))
  let done = 0
  let failed = false // a chunk still in flight after a failure must not revive the caller's progress UI
  onProgress?.(0, files.length)
  const perChunk = await mapPool(chunks, CHUNKS_IN_FLIGHT, async (chunk) => {
    try {
      // Shrinking is throttled inside shrinkForUpload, so chunks in flight share its decode slots.
      const upload = maxWidth ? await Promise.all(chunk.map((f) => shrinkForUpload(f, maxWidth))) : chunk
      const results = await postBatch(upload, overrides)
      done += chunk.length
      if (!failed) onProgress?.(done, files.length)
      return results
    } catch (e) {
      failed = true
      throw e
    }
  })
  return perChunk.flat()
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
