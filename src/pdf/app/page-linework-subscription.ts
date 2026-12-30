interface Subscribable {
  subscribe(listener: () => void): () => void
}

/** Follow the current page's reader and emit only when its visible notice changes. */
export function subscribePageLineworkNotice({
  cacheOf,
  read,
  onContent,
  notify,
}: {
  cacheOf(): Subscribable | null
  read(): string | null
  onContent(listener: () => void): (() => void) | undefined
  notify(): void
}): () => void {
  let cache: Subscribable | null = null
  let offCache: (() => void) | undefined
  let notice = read()
  const watch = () => {
    const nextCache = cacheOf()
    if (nextCache !== cache) {
      offCache?.()
      cache = nextCache
      offCache = cache?.subscribe(watch)
    }
    const next = read()
    if (next !== notice) {
      notice = next
      notify()
    }
  }
  const offContent = onContent(watch)
  watch()
  return () => {
    offCache?.()
    offContent?.()
  }
}
