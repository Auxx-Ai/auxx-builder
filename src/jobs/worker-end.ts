/**
 * Noticing that a worker is gone. A browser says so by an `error` event only when the worker throws;
 * one that was ended without a word (the browser took its memory back, `self.close()`) would leave
 * its job waiting forever. So the worker holds a Web Lock of its own for as long as it lives
 * (`announcingEnd`) and names it to the page, which asks for the same lock (`watchedWorker`): it is
 * granted only when the worker has ended, however it ended, and is told as the worker's `error`.
 * Without Web Locks (Node, tests) both do nothing.
 */
import type { JobHandlers } from './types'

type WorkerLocks = Pick<LockManager, 'request'>

interface AliveMessage {
  type: 'alive'
  lock: string
}

const ownLocks = (): WorkerLocks | null =>
  (globalThis.navigator as { locks?: WorkerLocks } | undefined)?.locks ?? null

/** `handlers`, each run only once the page can notice this worker's end. For `serveJobs`. */
export function announcingEnd<H extends JobHandlers>(
  handlers: H,
  scope: { postMessage(message: AliveMessage): void } = globalThis as never,
  locks: WorkerLocks | null = ownLocks(),
): H {
  if (!locks) return handlers
  const announced = new Promise<void>((resolve) => {
    const lock = `auxx-worker:${crypto.randomUUID()}`
    locks
      .request(lock, () => {
        scope.postMessage({ type: 'alive', lock })
        resolve()
        // Held until the worker ends.
        return new Promise<never>(() => {})
      })
      // Locks refused (an opaque origin): the job runs unwatched.
      .catch(() => resolve())
  })
  return Object.fromEntries(
    Object.entries(handlers).map(([kind, handler]) => [
      kind,
      async (input: never, context: never) => {
        await announced
        return (handler as (input: never, context: never) => unknown)(input, context)
      },
    ]),
  ) as H
}

/** `worker`, given an `error` event when it ends without one. Ending it oneself does no harm. */
export function watchedWorker<W extends EventTarget>(
  worker: W,
  locks: WorkerLocks | null = ownLocks(),
): W {
  if (!locks) return worker
  worker.addEventListener('message', (event) => {
    const data = (event as MessageEvent<Partial<AliveMessage> | null>).data
    if (data?.type !== 'alive' || !data.lock) return
    locks.request(data.lock, () => void worker.dispatchEvent(new Event('error'))).catch(() => {})
  })
  return worker
}
