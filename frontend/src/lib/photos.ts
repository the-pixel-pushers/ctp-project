export type QualityIssue = 'overexposed' | 'underexposed' | 'blurry'

/** A photo that has been analyzed by the backend and lives in the gallery. */
export interface Photo {
  id: string
  fileName: string
  /** The original upload, kept so downloads are full resolution. */
  file: File
  /**
   * Object URL of a small JPEG preview (~480px) made in the browser; the backend is stateless and
   * doesn't store images. The grid never renders the original: decoding dozens of camera files
   * (up to ~240 MB each) is what made the gallery slow.
   */
  thumbUrl: string
  resolution: string
  size: string
  issues: QualityIssue[]
  /** Raw backend flags, e.g. { blur: 'SHALLOW_FOCUS', overexposure: 'OK' } */
  flags: Record<string, string>
  /** Raw backend metrics per analyzer, e.g. { blur: { focus_ratio: 31.2, ... } }; used for tuning suggestions. */
  metrics: Record<string, Record<string, number>>
  /** Top content category from the classification analyzer, e.g. 'animals' or 'uncategorized'.
   *  null when classification is switched off on the backend or failed for this photo. */
  category: string | null
  /** The classifier's confidence in `category`, 0-1. */
  categoryConfidence: number | null
  liked: boolean
  dateAdded: string
}

export interface StagedFile {
  id: string
  file: File
  fileName: string
  size: string
  /** Small preview object URL ('' when the file couldn't be decoded). */
  thumbUrl: string
  resolution: string
  status: 'ready' | 'error'
  error?: string
}

export const ACCEPTED_TYPES = ['image/jpeg', 'image/png']
export const ACCEPTED_EXTENSIONS = ['.jpg', '.jpeg', '.png']
export const MAX_FILE_BYTES = 25 * 1024 * 1024

export const ISSUE_META: Record<QualityIssue, { label: string; color: string; bgColor: string; borderColor: string; icon: string }> = {
  overexposed: {
    label: 'Over-exposed',
    color: 'text-amber-300',
    bgColor: 'bg-amber-400/[0.08]',
    borderColor: 'border-amber-400/20',
    icon: '☀️',
  },
  underexposed: {
    label: 'Under-exposed',
    color: 'text-blue-300',
    bgColor: 'bg-blue-400/[0.08]',
    borderColor: 'border-blue-400/20',
    icon: '🌙',
  },
  blurry: {
    label: 'Blurry',
    color: 'text-rose-300',
    bgColor: 'bg-rose-400/[0.08]',
    borderColor: 'border-rose-400/20',
    icon: '◎',
  },
}

export function formatSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function isAcceptedFile(file: File): boolean {
  const name = file.name.toLowerCase()
  return ACCEPTED_TYPES.includes(file.type) || ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))
}

export const THUMB_WIDTH = 480

/**
 * Decode a photo once and produce a small JPEG preview plus its pixel dimensions. Camera originals
 * can be 60 MP (~240 MB decoded), so the gallery must never render them directly.
 */
export async function makeThumbnail(file: File): Promise<{ thumbUrl: string; resolution: string }> {
  // EXIF orientation applied, so portrait-orientation shots aren't sideways.
  const full = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const resolution = `${full.width} × ${full.height}`
  try {
    const scale = Math.min(1, THUMB_WIDTH / full.width)
    const w = Math.max(1, Math.round(full.width * scale))
    const h = Math.max(1, Math.round(full.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(full, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
    if (!blob) throw new Error('Could not encode preview')
    return { thumbUrl: URL.createObjectURL(blob), resolution }
  } finally {
    full.close()
  }
}

/**
 * Run `task` over `items` with at most `limit` in flight, reporting progress after each one.
 * Results keep the input order. The first failure rejects, and no new items are started after it.
 */
export async function mapPool<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
  onProgress?: (done: number, total: number) => void
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let done = 0
  let failed = false
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++
      try {
        results[i] = await task(items[i])
      } catch (e) {
        failed = true
        throw e
      }
      if (!failed) onProgress?.(++done, items.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
