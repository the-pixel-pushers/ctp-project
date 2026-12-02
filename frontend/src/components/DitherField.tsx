import { useEffect, useRef, useState, type ReactNode } from 'react'

/** 8x8 Bayer matrix, thresholds in (0, 1). Ordered dithering gives the regular, riso-like dot grid. */
const BAYER_8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30,
  54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23,
  61, 29, 53, 21,
].map((v) => (v + 0.5) / 64)

/** Ridge height (0 = top, 1 = bottom) of a soft mountain line at x in [0, 1]. */
const ridge = (x: number, base: number, amp: number, seed: number) =>
  base -
  amp *
    (0.55 * Math.sin(x * 5.1 + seed) + 0.3 * Math.sin(x * 11.7 + seed * 2.3) + 0.15 * Math.sin(x * 23.9 + seed * 0.7))

/**
 * Tone (0 = ink, 1 = full hue) of the house landscape: a low sun, three ridges getting denser towards
 * the viewer, a hazy sky and a lake catching the light.
 */
function landscapeTone(x: number, y: number, aspect: number): number {
  const sunDx = (x - 0.7) * aspect
  const sunDy = y - 0.34
  const sun = sunDx * sunDx + sunDy * sunDy
  if (sun < 0.012) return 0.92
  const layers = [
    { y: ridge(x, 0.5, 0.07, 1.3), t: 0.46 },
    { y: ridge(x, 0.63, 0.08, 4.1), t: 0.64 },
    { y: ridge(x, 0.78, 0.05, 7.7), t: 0.84 },
  ]
  // Sky: faint haze thickening towards the horizon, plus a glow around the sun.
  let t = 0.04 + 0.24 * y + 0.18 * Math.exp(-sun * 30)
  for (const layer of layers) if (y > layer.y) t = layer.t - 0.14 * (y - layer.y)
  // Lake: the bottom band mirrors the sky, broken by ripples.
  if (y > 0.88) t = 0.2 + 0.25 * Math.exp(-(((x - 0.7) * aspect) ** 2) * 8) * (0.6 + 0.4 * Math.sin(y * 180 + x * 12))
  return t
}

interface DitherFieldProps {
  className?: string
  /** Optional photo to dither instead of the house landscape (any same-origin/object URL). */
  src?: string
  /** Finest dot size in CSS pixels (fully resolved). */
  dot?: number
  /** Dot size before resolving: the "noisy" state. */
  coarseDot?: number
  /** Resolve (coarse → fine, then the sharp photo when `src` is set) while hovered. */
  resolveOnHover?: boolean
  /** How resolved it rests when not hovered, 0..1. */
  rest?: number
  /** Resolve now, as if hovered (e.g. while a file is dragged over it). */
  resolved?: boolean
  /**
   * Loop by itself between coarse single-hue dots and a finely dithered black-and-white print,
   * instead of resolving on hover. The sharp photo is never shown.
   */
  cycle?: boolean
  /** Drawn over the image; hovering them still counts as hovering the field. */
  children?: ReactNode
}

const RESOLVE_MS = 700

/** Cycle timing (ms): rest coarse, refine, rest fine, coarsen. */
const HOLD_COARSE = 1400
const REFINE = 2600
const HOLD_FINE = 2800
const COARSEN = 2600
/** The cycle moves in discrete plates, not a smooth blend: each step is a redraw. */
const CYCLE_STEPS = 8

const smooth = (x: number) => x * x * (3 - 2 * x)
const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * The brand image: ordered-dithered with square, print-like dots, drawn in canvas from code or from
 * a photo; no gradients, no scanlines. Hover mode resolves coarse noise to the sharp frame (culling
 * noise down to the keeper). Cycle mode loops from one-hue noise to a fine black-and-white print.
 */
export function DitherField({
  className = '',
  src,
  dot = 2,
  coarseDot = 7,
  resolveOnHover = false,
  rest = 0.35,
  resolved = false,
  cycle = false,
  children,
}: DitherFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Reduced motion: a cycling plate just rests on its finest step.
  const [progress, setProgress] = useState(() => (cycle && prefersReducedMotion() ? 1 : 0))
  const [hovered, setHovered] = useState(false)
  const [image, setImage] = useState<HTMLImageElement | null>(null)

  // Load the photo to dither.
  useEffect(() => {
    if (!src) return
    let alive = true
    const img = new Image()
    img.onload = () => alive && setImage(img)
    img.src = src
    return () => {
      alive = false
    }
  }, [src])
  const photo = src && image?.src === new URL(src, location.href).href ? image : null

  // Hover mode: ease progress towards its target (rest, or fully resolved while hovered).
  const target = (resolveOnHover && hovered) || resolved ? 1 : rest
  const progressRef = useRef(0)
  useEffect(() => {
    if (cycle) return
    let frame = 0
    let last = performance.now()
    const step = (now: number) => {
      const dt = (now - last) / RESOLVE_MS
      last = now
      const p = progressRef.current
      const next = p < target ? Math.min(target, p + dt) : Math.max(target, p - dt)
      progressRef.current = next
      setProgress(next)
      if (next !== target) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target, cycle])

  // Cycle mode: a slow loop, quantized to plates (React skips the render when the step is unchanged).
  useEffect(() => {
    if (!cycle || prefersReducedMotion()) return
    let frame = 0
    const start = performance.now()
    const period = HOLD_COARSE + REFINE + HOLD_FINE + COARSEN
    const tick = (now: number) => {
      let t = (now - start) % period
      let p: number
      if (t < HOLD_COARSE) p = 0
      else if ((t -= HOLD_COARSE) < REFINE) p = smooth(t / REFINE)
      else if ((t -= REFINE) < HOLD_FINE) p = 1
      else p = 1 - smooth((t - HOLD_FINE) / COARSEN)
      setProgress(Math.round(p * (CYCLE_STEPS - 1)) / (CYCLE_STEPS - 1))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [cycle])

  // Dot size steps from coarse to fine; the canvas only redraws when the plate changes.
  const fineness = cycle ? progress : Math.min(1, progress / 0.85)
  const dotSize = Math.max(dot, Math.round(coarseDot + (dot - coarseDot) * fineness))
  // Cycle mode also moves from one hue on ink to a black-and-white print with more grey levels.
  const mono = cycle ? progress : 0
  const levels = 2 + Math.round(2 * mono)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const draw = () => {
      const styles = getComputedStyle(canvas)
      const ink = hex(styles.getPropertyValue('--color-well').trim() || '#0a0a09')
      const hue = hex(styles.getPropertyValue('--color-accent').trim() || '#c8501e')
      const paper = hex(styles.getPropertyValue('--color-paper').trim() || '#f1ece2')
      const light = mix(hue, paper, mono)
      const palette = Array.from({ length: levels }, (_, i) => mix(ink, light, i / (levels - 1)))
      const w = Math.max(1, Math.floor(canvas.clientWidth / dotSize))
      const h = Math.max(1, Math.floor(canvas.clientHeight / dotSize))
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const tones = photo ? photoTones(photo, w, h) : null
      const out = ctx.createImageData(w, h)
      const steps = levels - 1
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const t = tones ? tones[y * w + x] : landscapeTone(x / w, y / h, w / h)
          // Ordered dither between the two nearest of `levels` tones.
          const scaled = Math.min(1, Math.max(0, t)) * steps
          const base = Math.min(steps - 1, Math.floor(scaled))
          const c = palette[base + (scaled - base > BAYER_8[(y % 8) * 8 + (x % 8)] ? 1 : 0)]
          const i = (y * w + x) * 4
          out.data[i] = c[0]
          out.data[i + 1] = c[1]
          out.data[i + 2] = c[2]
          out.data[i + 3] = 255
        }
      }
      ctx.putImageData(out, 0, 0)
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [dotSize, levels, mono, photo])

  // Hover mode finishes by revealing the sharp frame under the dots.
  const revealPhoto = !cycle && photo !== null && progress > 0.92

  return (
    <div
      className={`relative overflow-hidden bg-well ${className}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {photo && !cycle && <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" draggable={false} />}
      <canvas
        ref={canvasRef}
        aria-hidden
        className={`absolute inset-0 h-full w-full transition-opacity duration-300 ${revealPhoto ? 'opacity-0' : 'opacity-100'}`}
        // Pixelated scaling keeps every dot a crisp square, not a blurry upscale.
        style={{ imageRendering: 'pixelated' }}
      />
      {children}
    </div>
  )
}

const mix = (a: number[], b: number[], t: number): [number, number, number] => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
]

function hex(color: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(color)
  const n = m ? parseInt(m[1], 16) : 0
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Luminance (0..1) of a photo cover-cropped to w×h, with a gentle contrast curve for print. */
function photoTones(img: HTMLImageElement, w: number, h: number): Float32Array {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const tones = new Float32Array(w * h)
  if (!ctx) return tones
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight)
  const dw = img.naturalWidth * scale
  const dh = img.naturalHeight * scale
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh)
  const { data } = ctx.getImageData(0, 0, w, h)
  for (let i = 0; i < w * h; i++) {
    const l = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255
    tones[i] = l * l * (3 - 2 * l) // smoothstep: deeper shadows, cleaner highlights
  }
  return tones
}
