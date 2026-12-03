/**
 * Moving EXIF between JPEGs. A canvas re-encode drops all metadata, but the backend reads capture
 * time, exposure and focal length from EXIF, so a shrunk upload copy gets the original's EXIF
 * segment back. The canvas has already applied the EXIF rotation to the pixels, so the copied
 * Orientation tag is reset to 1 (upright), or the backend would rotate the photo a second time.
 *
 * Byte-level and dependency-free so it can be tested outside the browser.
 */

const SOI = 0xffd8
const APP0 = 0xffe0
const APP1 = 0xffe1
const SOS = 0xffda
const ORIENTATION = 0x0112
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] // "Exif\0\0"

/**
 * The EXIF APP1 segment of a JPEG (marker and length included), with Orientation set to 1. null
 * when there is none, or it isn't within `jpeg` (callers may pass just the start of a file).
 */
export function exifSegment(jpeg: Uint8Array): Uint8Array | null {
  const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength)
  if (jpeg.length < 4 || view.getUint16(0) !== SOI) return null
  let pos = 2
  // Metadata segments come before the image data (SOS); each is marker, length, payload.
  while (pos + 4 <= jpeg.length) {
    const marker = view.getUint16(pos)
    if ((marker & 0xff00) !== 0xff00 || marker === SOS) return null
    const end = pos + 2 + view.getUint16(pos + 2) // the length counts its own two bytes
    if (end > jpeg.length) return null
    if (marker === APP1 && EXIF_HEADER.every((b, i) => jpeg[pos + 4 + i] === b)) {
      const segment = jpeg.slice(pos, end)
      resetOrientation(segment, 4 + EXIF_HEADER.length)
      return segment
    }
    pos = end
  }
  return null
}

/** `jpeg` with `segment` inserted after SOI (and after a leading JFIF APP0, kept for decoders). */
export function withExif(jpeg: Uint8Array<ArrayBuffer>, segment: Uint8Array): Uint8Array<ArrayBuffer> {
  const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength)
  if (jpeg.length < 4 || view.getUint16(0) !== SOI) return jpeg
  let at = 2
  if (view.getUint16(2) === APP0) at = 4 + view.getUint16(4)
  if (at > jpeg.length) return jpeg
  const out = new Uint8Array(jpeg.length + segment.length)
  out.set(jpeg.subarray(0, at), 0)
  out.set(segment, at)
  out.set(jpeg.subarray(at), at + segment.length)
  return out
}

/** Set IFD0's Orientation to 1 in place. `tiff` is where the TIFF header starts in `segment`. */
function resetOrientation(segment: Uint8Array, tiff: number): void {
  const view = new DataView(segment.buffer, segment.byteOffset, segment.byteLength)
  if (tiff + 8 > segment.length) return
  const order = view.getUint16(tiff)
  const little = order === 0x4949 // "II"; "MM" is big-endian
  if (!little && order !== 0x4d4d) return
  const ifd0 = tiff + view.getUint32(tiff + 4, little)
  if (ifd0 + 2 > segment.length) return
  const count = view.getUint16(ifd0, little)
  for (let i = 0; i < count; i++) {
    const entry = ifd0 + 2 + i * 12 // tag(2) type(2) count(4) value(4)
    if (entry + 12 > segment.length) return
    if (view.getUint16(entry, little) === ORIENTATION) {
      view.setUint16(entry + 8, 1, little) // a SHORT sits in the first two bytes of the value field
      return
    }
  }
}
