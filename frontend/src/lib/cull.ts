import { UNCATEGORIZED, categoryLabel } from './categories'
import type { CullStatus, Photo, QualityIssue } from './photos'

/* ---------------- AI suggestion ---------------- */

export interface SuggestionReason {
  issue: QualityIssue
  label: string
  /** 0-1: how sure the analyzer is, from how far its score sits below the 0.5 cut-off. */
  confidence: number
}

export interface Suggestion {
  verdict: 'keep' | 'reject'
  /** Why it suggests rejecting, most confident first. Empty for 'keep'. */
  reasons: SuggestionReason[]
  confidence: number
}

const ISSUE_SOURCE: Record<QualityIssue, { analyzer: string; label: string }> = {
  blurry: { analyzer: 'blur', label: 'blur' },
  overexposed: { analyzer: 'overexposure', label: 'over-exposed' },
  underexposed: { analyzer: 'underexposure', label: 'under-exposed' },
}

/**
 * Analyzer scores put the flag cut-off at 0.5 (flagged photos score below it). A score right at the
 * cut-off is a coin flip (confidence 0.5); a score of 0 is certain (1.0). Missing scores read as 0.5.
 */
const confidenceBelow = (score: number | null | undefined) =>
  score == null ? 0.5 : Math.min(1, Math.max(0.5, 1 - score))
const confidenceAbove = (score: number | null | undefined) =>
  score == null ? 0.5 : Math.min(1, Math.max(0.5, score))

/** What the analyzers suggest. A suggestion, never a decision: status stays the user's. */
export function suggestionFor(p: Photo): Suggestion {
  if (p.issues.length === 0) {
    const quality = ['blur', 'overexposure', 'underexposure'].map((a) => confidenceAbove(p.scores[a]))
    return { verdict: 'keep', reasons: [], confidence: Math.min(...quality) }
  }
  const reasons = p.issues
    .map((issue) => ({
      issue,
      label: ISSUE_SOURCE[issue].label,
      confidence: confidenceBelow(p.scores[ISSUE_SOURCE[issue].analyzer]),
    }))
    .sort((a, b) => b.confidence - a.confidence)
  return { verdict: 'reject', reasons, confidence: reasons[0].confidence }
}

/** The status accepting a suggestion gives (the "A" key). */
export const acceptedStatus = (s: Suggestion): CullStatus => (s.verdict === 'keep' ? 'picked' : 'rejected')

/* ---------------- Metadata ---------------- */

const scene = (p: Photo) => p.metrics.scene ?? {}

/** Faces at least 5% of the frame wide; null when the backend didn't report it. */
export function faceCount(p: Photo): number | null {
  const n = scene(p).face_count
  return n === undefined ? null : n
}

/** EXIF capture time as a Date holding the camera's wall clock in UTC fields; null without EXIF. */
export function captureTime(p: Photo): Date | null {
  const t = scene(p).exif_capture_time
  return t === undefined ? null : new Date(t * 1000)
}

const pad = (n: number) => String(n).padStart(2, '0')

/** "14:32:07" (camera clock). */
export const formatTime = (d: Date) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`

/** "2024-06-01 14:32" (camera clock). */
export const formatDateTime = (d: Date) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`

function formatShutter(seconds: number): string {
  if (seconds >= 1) return `${Number(seconds.toFixed(1))}s`
  return `1/${Math.round(1 / seconds)}`
}

/** "f/2.8 · 1/500 · ISO 400 · 85mm", only the parts the file carries; '' for stripped files. */
export function exposureLine(p: Photo): string {
  const m = scene(p)
  const parts: string[] = []
  if (m.exif_f_number) parts.push(`f/${Number(m.exif_f_number.toFixed(1))}`)
  if (m.exif_exposure_time) parts.push(formatShutter(m.exif_exposure_time))
  if (m.exif_iso) parts.push(`ISO ${Math.round(m.exif_iso)}`)
  const focal = m.exif_focal_length_35mm ?? m.exif_focal_length
  if (focal) parts.push(`${Math.round(focal)}mm`)
  return parts.join(' · ')
}

/* ---------------- Chip filters (subject, faces, rating, capture time) ---------------- */

export type FacetKey = 'subject' | 'faces' | 'rating' | 'time'

export interface FacetOption {
  value: string
  label: string
}

export interface FacetRow {
  key: FacetKey
  label: string
  options: FacetOption[]
}

/** One chosen value per row (null = any). Rows AND together and with the quality tab. */
export type Facets = Record<FacetKey, string | null>

export const NO_FACETS: Facets = { subject: null, faces: null, rating: null, time: null }
export const FACET_KEYS = Object.keys(NO_FACETS) as FacetKey[]

/** Hour of capture as a sortable key ("2024-06-01 14"); null without EXIF time. */
function hourKey(p: Photo): string | null {
  const d = captureTime(p)
  return d ? formatDateTime(d).slice(0, 13) : null
}

/** A photo's value in a row; null when it has none (it then never matches a chosen value). */
export function facetValue(p: Photo, key: FacetKey): string | null {
  switch (key) {
    case 'subject':
      return p.category ?? UNCATEGORIZED
    case 'faces': {
      const n = faceCount(p)
      return n === null ? null : n >= 2 ? '2+' : String(n)
    }
    case 'rating':
      return String(p.rating)
    case 'time':
      return hourKey(p)
  }
}

export const matchesFacets = (p: Photo, facets: Facets, skip?: FacetKey) =>
  FACET_KEYS.every((key) => key === skip || facets[key] === null || facetValue(p, key) === facets[key])

/** Rows worth showing for these photos; a row only appears when the data has something to filter by. */
export function facetRows(photos: Photo[], subjects: string[]): FacetRow[] {
  const rows: FacetRow[] = []
  if (photos.some((p) => p.category !== null)) {
    rows.push({ key: 'subject', label: 'Subject', options: subjects.map((s) => ({ value: s, label: categoryLabel(s) })) })
  }
  if (photos.some((p) => faceCount(p) !== null)) {
    rows.push({
      key: 'faces',
      label: 'Faces',
      options: [
        { value: '0', label: 'None' },
        { value: '1', label: '1 face' },
        { value: '2+', label: '2+ faces' },
      ],
    })
  }
  if (photos.some((p) => p.rating > 0)) {
    rows.push({
      key: 'rating',
      label: 'Rating',
      options: [
        ...[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: '★'.repeat(n) })),
        { value: '0', label: 'Unrated' },
      ],
    })
  }
  const hours = [...new Set(photos.map(hourKey).filter((h): h is string => h !== null))].sort()
  if (hours.length > 1) {
    const oneDay = new Set(hours.map((h) => h.slice(0, 10))).size === 1
    rows.push({
      key: 'time',
      label: 'Captured',
      // "14:00" within one day; "06-01 14:00" when the shoot spans days.
      options: hours.map((h) => ({ value: h, label: `${oneDay ? '' : h.slice(5, 10) + ' '}${h.slice(11)}:00` })),
    })
  }
  return rows
}
