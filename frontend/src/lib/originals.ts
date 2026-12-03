/**
 * Object URLs of original files for the loupe. Originals can be 60 MP, so only a handful stay alive:
 * the current frame, the preloaded next one and a couple of recent ones. Least recently used go first.
 */
const MAX_LIVE = 4
const cache = new Map<File, string>()

export function originalUrl(file: File): string {
  const hit = cache.get(file)
  if (hit) {
    cache.delete(file) // re-insert: Map order is the recency order
    cache.set(file, hit)
    return hit
  }
  const url = URL.createObjectURL(file)
  cache.set(file, url)
  while (cache.size > MAX_LIVE) {
    const [oldest, oldUrl] = cache.entries().next().value as [File, string]
    URL.revokeObjectURL(oldUrl)
    cache.delete(oldest)
  }
  return url
}
