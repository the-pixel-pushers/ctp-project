/**
 * Packing uploads into requests. A request carries at most `maxFiles` items and `maxBytes` bytes, and
 * at most `inFlight` requests run at once. Sizes are only known once an item is prepared (shrunk), so
 * items are prepared a few ahead and packed in order as they become ready.
 *
 * Dependency-free so it can be tested outside the browser.
 */

export interface BatchLimits {
  maxFiles: number
  /** Sum of item sizes per request. An item bigger than this still goes, alone. */
  maxBytes: number
  inFlight: number
  /** Items prepared ahead of the one being packed; bounds the memory held by prepared copies. */
  lookahead: number
}

/**
 * Prepare `count` items, send them in batches within `limits`, and return the per-item results in
 * input order. `send` must return one result per item, in order. The first failure rejects; batches
 * still in flight then finish quietly and stop reporting progress.
 */
export async function sendInBatches<T extends { size: number }, R>(
  count: number,
  prepare: (index: number) => Promise<T>,
  send: (items: T[]) => Promise<R[]>,
  limits: BatchLimits,
  onProgress?: (itemsDone: number) => void
): Promise<R[]> {
  const results = new Array<R>(count)
  const prepared: (Promise<T> | undefined)[] = []
  const running = new Set<Promise<void>>()
  // Set from the batch callbacks; the cast stops TypeScript narrowing it to `null` for good.
  let failure = null as { error: unknown } | null
  let done = 0
  let batch: { index: number; item: T }[] = []
  let bytes = 0

  const dispatch = async () => {
    while (running.size >= limits.inFlight) await Promise.race(running)
    if (failure) throw failure.error
    const sent = batch
    batch = []
    bytes = 0
    const task: Promise<void> = send(sent.map((b) => b.item)).then(
      (out) => {
        if (out.length !== sent.length) throw new Error(`Expected ${sent.length} results, got ${out.length}`)
        out.forEach((r, k) => (results[sent[k].index] = r))
        done += sent.length
        if (!failure) onProgress?.(done)
      },
      (error: unknown) => {
        failure ??= { error }
      }
    )
    // A failed result check above lands here too, so no rejection is ever left unhandled.
    const tracked: Promise<void> = task
      .catch((error: unknown) => {
        failure ??= { error }
      })
      .finally(() => running.delete(tracked))
    running.add(tracked)
  }

  const start = (i: number) => {
    if (i < count) prepared[i] = prepare(i)
  }
  for (let i = 0; i < Math.min(limits.lookahead, count); i++) start(i)

  for (let i = 0; i < count; i++) {
    if (failure) break
    const item = await prepared[i]!
    prepared[i] = undefined
    start(i + limits.lookahead)
    if (batch.length > 0 && (batch.length >= limits.maxFiles || bytes + item.size > limits.maxBytes)) {
      await dispatch()
    }
    batch.push({ index: i, item })
    bytes += item.size
  }
  if (!failure && batch.length > 0) await dispatch()
  await Promise.all(running)
  if (failure) throw failure.error
  return results
}
