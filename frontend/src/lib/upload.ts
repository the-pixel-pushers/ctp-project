import { exifSegment, withExif } from './jpegExif'
import type { Catalog, TuningValues } from './tuning'

/**
 * Upload copies. The backend analyzes a 1000 px-wide proxy of each photo (PHOTOSORT_PROXY_MAX_WIDTH),
 * so sending a 40 MB original mostly ships pixels it throws away. Photos wider than the width below
 * are shrunk in the browser first, keeping their EXIF. The original File stays in the gallery for
 * the loupe and downloads; only the upload is smaller.
 */

/** Default tuning: comfortably above the backend's 1000 px proxy. */
const PROXY_UPLOAD_WIDTH = 2400
/**
 * With the full-resolution face check on (blur `face_reblur` > 0, e.g. the Portrait preset), faces
 * down to FACE_CROP_MIN_WIDTH (3%) of the frame are judged at FACE_REBLUR_WIDTH (128 px), so the
 * frame needs 128 / 0.03 ≈ 4270 px for them to keep full detail.
 */
const FACE_UPLOAD_WIDTH = 4300
const JPEG_QUALITY = 0.92
/** EXIF sits in the first segments; 256 KB covers it with room to spare (APP1 is at most 64 KB). */
const EXIF_SCAN_BYTES = 256 * 1024
/** Full decodes at once, across all chunks in flight: a 61 MP frame is ~240 MB decoded. */
const DECODES_AT_ONCE = 2

/** Upload width for a batch analyzed with `overrides`. */
export function uploadWidth(catalog: Catalog | null, overrides: TuningValues): number {
  // Without the catalog the server default is unknown: keep the detail the face check needs.
  if (!catalog) return FACE_UPLOAD_WIDTH
  const faceReblur =
    overrides.blur?.face_reblur ?? catalog.params.blur?.find((p) => p.key === 'face_reblur')?.default ?? 0
  return faceReblur > 0 ? FACE_UPLOAD_WIDTH : PROXY_UPLOAD_WIDTH
}

let active = 0
const waiting: (() => void)[] = []

async function acquire(): Promise<void> {
  if (active < DECODES_AT_ONCE) {
    active++
    return
  }
  await new Promise<void>((resolve) => waiting.push(resolve))
}

function release(): void {
  const next = waiting.shift()
  if (next) next() // the slot passes straight to the next waiter
  else active--
}

/**
 * Upload copies are remembered per original, so re-analyzing the gallery skips the decode and
 * re-encode (seconds per 60 MP photo). Entries go when the original File is garbage collected (the
 * photo left the gallery). Copies held stay under CACHE_BYTES; past that, new copies aren't kept.
 */
const CACHE_BYTES = 512 * 1024 * 1024
interface CacheEntry {
  width: number
  copy: File
  /** Bytes this entry adds (0 when the copy is the original); shared with `released`. */
  held: { bytes: number }
}
const cache = new WeakMap<File, CacheEntry>()
let cachedBytes = 0
const released = new FinalizationRegistry<{ bytes: number }>((held) => {
  cachedBytes -= held.bytes
})

function remember(file: File, width: number, copy: File): File {
  const bytes = copy === file ? 0 : copy.size
  const entry = cache.get(file)
  const freed = entry?.held.bytes ?? 0
  if (cachedBytes - freed + bytes > CACHE_BYTES) return copy
  cachedBytes += bytes - freed
  if (entry) {
    entry.width = width
    entry.copy = copy
    entry.held.bytes = bytes
  } else {
    const held = { bytes }
    cache.set(file, { width, copy, held })
    released.register(file, held)
  }
  return copy
}

/**
 * A copy of `file` at most `maxWidth` px wide, or `file` itself when it is already that small, the
 * copy wouldn't be smaller, or anything fails (the backend then gets the original, as before).
 */
export async function shrinkForUpload(file: File, maxWidth: number): Promise<File> {
  const hit = cache.get(file)
  if (hit?.width === maxWidth) return hit.copy
  const type = file.type === 'image/png' || /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg'
  await acquire()
  let bitmap: ImageBitmap | null = null
  try {
    // EXIF orientation applied, like the thumbnails: the copy's pixels are upright.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    if (bitmap.width <= maxWidth) return remember(file, maxWidth, file)
    const width = maxWidth
    const height = Math.max(1, Math.round((bitmap.height * maxWidth) / bitmap.width))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    bitmap = null
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, JPEG_QUALITY))
    canvas.width = canvas.height = 0 // free the backing store now, not at GC
    if (!blob) return file

    let body: Blob | Uint8Array<ArrayBuffer> = blob
    if (type === 'image/jpeg') {
      const exif = exifSegment(new Uint8Array(await file.slice(0, EXIF_SCAN_BYTES).arrayBuffer()))
      if (exif) body = withExif(new Uint8Array(await blob.arrayBuffer()), exif)
    }
    const copy = new File([body], file.name, { type, lastModified: file.lastModified })
    return remember(file, maxWidth, copy.size < file.size ? copy : file)
  } catch {
    return file
  } finally {
    bitmap?.close()
    release()
  }
}
