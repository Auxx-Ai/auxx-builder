/**
 * Slow jobs that outlive whoever asked for them, a few at once: `ask` runs `work` under `key`, the
 * key asked last first, so a list scrolled fast finishes the rows now in view and then the ones it
 * passed. Asking for a key already waiting or running shares that job. Past `waitingKept` waiting,
 * the job asked longest ago is dropped: it settles null, and is asked again when next wanted.
 */
interface Waiting<T> {
  work: () => Promise<T | null>
  done: Promise<T | null>
  resolve: (value: T | null) => void
  reject: (reason: unknown) => void
}

export function latestFirstQueue<T>(
  runningAtOnce: number,
  waitingKept: number,
): (key: string, work: () => Promise<T | null>) => Promise<T | null> {
  // Asked last, last.
  const waiting = new Map<string, Waiting<T>>()
  const running = new Map<string, Promise<T | null>>()
  const next = () => {
    while (running.size < runningAtOnce && waiting.size > 0) {
      const key = [...waiting.keys()].at(-1) as string
      const job = waiting.get(key) as Waiting<T>
      waiting.delete(key)
      running.set(key, job.done)
      void Promise.resolve()
        .then(job.work)
        .then(
          (value) => {
            // Release the key before publishing completion: a consumer may immediately retry
            // an empty or failed job, rather than receive its already settled promise again.
            running.delete(key)
            job.resolve(value)
            next()
          },
          (reason) => {
            running.delete(key)
            job.reject(reason)
            next()
          },
        )
    }
  }
  return (key, work) => {
    const shared = running.get(key)
    if (shared) return shared
    let job = waiting.get(key)
    if (job) waiting.delete(key)
    else {
      let resolve!: Waiting<T>['resolve']
      let reject!: Waiting<T>['reject']
      const done = new Promise<T | null>((res, rej) => {
        resolve = res
        reject = rej
      })
      job = { work, done, resolve, reject }
    }
    waiting.set(key, job)
    while (waiting.size > waitingKept) {
      const oldest = waiting.keys().next().value as string
      waiting.get(oldest)?.resolve(null)
      waiting.delete(oldest)
    }
    const { done } = job
    next()
    return done
  }
}
