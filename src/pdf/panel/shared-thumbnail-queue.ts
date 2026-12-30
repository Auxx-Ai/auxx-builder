import { latestFirstQueue } from './latest-first-queue'

/** Distinguishes a missing stored picture from a request evicted before it ran. */
export const THUMBNAIL_DROPPED = Symbol('thumbnail request dropped')
/** Retry a dropped request only while its requesting row remains mounted. */
export function retryDroppedThumbnail(signal: AbortSignal, work: () => void): void {
  if (signal.aborted) return
  const timer = setTimeout(() => {
    signal.removeEventListener('abort', cancel)
    if (!signal.aborted) work()
  }, 100)
  const cancel = () => clearTimeout(timer)
  signal.addEventListener('abort', cancel, { once: true })
}
export function storedThumbnailQueue<T>(runningAtOnce: number, waitingKept: number) {
  const ask = latestFirstQueue<{ value: T | null }>(runningAtOnce, waitingKept)
  return (key: string, work: () => Promise<T | null>) =>
    ask(key, async () => ({ value: await work() })).then((result) =>
      result ? result.value : THUMBNAIL_DROPPED,
    )
}

/**
 * Thumbnail jobs are shared by mounted consumers. A running drawing finishes into the cache
 * even if its row leaves; a waiting one with no remaining consumer skips the page replay.
 * This avoids cancelling a sidebar's drawing when its copy in a bar unmounts.
 */
export function sharedThumbnailQueue<T>(runningAtOnce: number, waitingKept: number) {
  const ask = latestFirstQueue<T>(runningAtOnce, waitingKept)
  const jobs = new Map<
    string,
    { consumers: number; work: () => Promise<T | null>; done?: Promise<T | null> }
  >()
  const acquire = (key: string, work: () => Promise<T | null>) => {
    let job = jobs.get(key)
    if (!job) {
      job = { consumers: 0, work }
      jobs.set(key, job)
    }
    const held = job
    held.consumers++
    const done = ask(key, () => (held.consumers > 0 ? held.work() : Promise.resolve(null)))
    held.done = done
    void done.then(
      () => {
        if (jobs.get(key) === held && held.done === done) jobs.delete(key)
      },
      () => {
        if (jobs.get(key) === held && held.done === done) jobs.delete(key)
      },
    )
    let released = false
    return {
      done,
      release() {
        if (released) return
        released = true
        held.consumers--
      },
    }
  }
  return Object.assign(acquire, { size: () => jobs.size })
}
