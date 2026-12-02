import { captureTime } from './cull'
import type { Photo } from './photos'

/**
 * Stacks: runs of near-identical frames (bursts, the same pose a moment later) collapsed into one
 * tile. Grouping is client-side from each thumbnail's 64-bit difference hash, plus EXIF capture time
 * and the classifier's subject when the photos have them.
 */
export interface Stack {
  /** The first member's id: stable while that frame stays in the session. */
  id: string
  /** In shooting order (capture time when every photo has one, else import order). */
  members: Photo[]
  /** The frame the analyzers rate best: what "Keep best" picks. */
  best: Photo
}

/** Hash bits two neighbouring frames may differ by and still stack (of 64). */
const MAX_DISTANCE = 14
/** Frames shot this close together are a burst: allow more change (a subject moving). */
const BURST_SECONDS = 2
const BURST_MAX_DISTANCE = 22
/** A pause longer than this always starts a new stack. */
const MAX_GAP_SECONDS = 8

function popcount(n: number): number {
  n = n - ((n >>> 1) & 0x55555555)
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333)
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

export function hashDistance(a: number[], b: number[]): number {
  if (a.length !== 2 || b.length !== 2) return 64
  return popcount(a[0] ^ b[0]) + popcount(a[1] ^ b[1])
}

function similar(a: Photo, b: Photo): boolean {
  // Two confident, different subjects are never the same shot.
  if (a.category && b.category && a.category !== 'uncategorized' && b.category !== 'uncategorized' && a.category !== b.category) {
    return false
  }
  const ta = captureTime(a)
  const tb = captureTime(b)
  const distance = hashDistance(a.hash, b.hash)
  if (ta && tb) {
    const gap = Math.abs(tb.getTime() - ta.getTime()) / 1000
    if (gap > MAX_GAP_SECONDS) return false
    if (gap <= BURST_SECONDS) return distance <= BURST_MAX_DISTANCE
  }
  return distance <= MAX_DISTANCE
}

/** Technical quality from the analyzers' scores (0.5 = on the flag cut-off), plus the user's stars. */
export function quality(p: Photo): number {
  const exposure = Math.min(p.scores.overexposure ?? 1, p.scores.underexposure ?? 1)
  return (p.issues.length === 0 ? 1 : 0) + (p.scores.blur ?? 0.5) + 0.5 * exposure + 0.1 * p.rating
}

const bestOf = (members: Photo[]) => members.reduce((best, p) => (quality(p) > quality(best) ? p : best))

/** The frame a collapsed stack shows: a pick if there is one, else the best frame that isn't rejected. */
export function coverOf(members: Photo[]): Photo {
  const picked = members.filter((p) => p.status === 'picked')
  if (picked.length > 0) return bestOf(picked)
  const open = members.filter((p) => p.status !== 'rejected')
  return bestOf(open.length > 0 ? open : members)
}

export function buildStacks(photos: Photo[]): Stack[] {
  const timed = photos.length > 0 && photos.every((p) => captureTime(p) !== null)
  const order = timed ? [...photos].sort((a, b) => captureTime(a)!.getTime() - captureTime(b)!.getTime()) : photos
  const runs: Photo[][] = []
  for (const p of order) {
    const run = runs[runs.length - 1]
    if (run && similar(run[run.length - 1], p)) run.push(p)
    else runs.push([p])
  }
  return runs.map((members) => ({ id: members[0].id, members, best: bestOf(members) }))
}
