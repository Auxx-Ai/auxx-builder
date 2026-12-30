/**
 * One writer per document between a window and the in-app runner of local documents (headless
 * document tools): an agent may edit a library document no window shows through the runner
 * (`src/agent/local/runner.ts`), and a window opening that document takes it over.
 *
 * - **The runner** holds the document's writer lock (`documentWriterLock`, an exclusive Web Lock)
 *   while it has the document open (`holdDocumentWriter`; not taken when another runner or a
 *   take-over holds it) and refuses a document another tab marks open (`tab-presence.ts`).
 * - **A window opening the document** marks it open first, then asks every runner of this browser
 *   to give it up (`takeOverDocument`: a message to this page's runners and, through a
 *   `BroadcastChannel`, to other tabs' and windows'), and waits for the writer lock: the runner
 *   finishes its call, saves, closes and releases, and only then the window reads the document.
 *   The window does not keep the lock, so two windows of one document still open side by side as
 *   before (their conflict pause is unchanged); it waits at most `HANDOVER_TIMEOUT_MS`.
 *
 * Without Web Locks (where the library is not writable anyway) there is no runner and nothing to
 * hand over.
 */
import { STORAGE_KEY } from './library-store'
import type { PresenceKind } from './tab-presence'

/** The exclusive Web Lock of the one writer of document `id`. */
export const documentWriterLock = (kind: PresenceKind, id: string): string =>
  `${STORAGE_KEY}:writer:${kind}:${id}`

/** The channel take-over requests go by between this browser's tabs and windows. */
export const HANDOVER_CHANNEL = `${STORAGE_KEY}:handover`

/** Adjustable policy: the longest a window waits for a runner to give a document up. */
export const HANDOVER_TIMEOUT_MS = 5000

/** What `navigator.locks` offers that the handover uses (tests pass their own). */
export interface HandoverLocks {
  request<T>(
    name: string,
    options: { ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => Promise<T>,
  ): Promise<T>
}

/** A take-over request. */
export interface HandoverRequest {
  type: 'take-over'
  kind: PresenceKind
  id: string
}

/** The page's link to the other tabs (a `BroadcastChannel`; tests pass their own). */
export interface HandoverChannel {
  post(message: HandoverRequest): void
  listen(listener: (message: HandoverRequest) => void): () => void
}

const browserLocks = (): HandoverLocks | null =>
  typeof navigator !== 'undefined' && navigator.locks
    ? (navigator.locks as unknown as HandoverLocks)
    : null

/** A channel over `BroadcastChannel`, or none where it is missing. */
export function broadcastHandoverChannel(): HandoverChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  let sender: BroadcastChannel | null = null
  return {
    post(message) {
      try {
        sender ??= new BroadcastChannel(HANDOVER_CHANNEL)
        sender.postMessage(message)
      } catch {
        // Closed or unavailable: this page's runners were told directly.
      }
    },
    listen(listener) {
      const channel = new BroadcastChannel(HANDOVER_CHANNEL)
      channel.onmessage = (event: MessageEvent) => {
        const message = event.data as Partial<HandoverRequest> | null
        if (
          message?.type === 'take-over' &&
          typeof message.kind === 'string' &&
          typeof message.id === 'string'
        )
          listener(message as HandoverRequest)
      }
      return () => channel.close()
    },
  }
}

/** This page's runners, told directly (a `BroadcastChannel` does not deliver to its sender). */
const pageListeners = new Set<(message: HandoverRequest) => void>()

/**
 * Calls `listener` when a window of this browser takes a document over (this page's and, through
 * `channel`, the others'); returns the unsubscribe.
 */
export function onTakeOverRequest(
  listener: (message: HandoverRequest) => void,
  channel: HandoverChannel | null = broadcastHandoverChannel(),
): () => void {
  pageListeners.add(listener)
  const off = channel?.listen(listener) ?? (() => {})
  return () => {
    pageListeners.delete(listener)
    off()
  }
}

/** The writer lock as the runner holds it. */
export interface HeldWriter {
  release(): void
}

/**
 * Takes document `id`'s writer lock and holds it until `release`; null when another runner or a
 * take-over holds it now (never waits), or without Web Locks.
 */
export function holdDocumentWriter(
  kind: PresenceKind,
  id: string,
  locks: HandoverLocks | null = browserLocks(),
): Promise<HeldWriter | null> {
  if (!locks) return Promise.resolve(null)
  return new Promise<HeldWriter | null>((resolve) => {
    let release = () => {}
    const released = new Promise<void>((done) => {
      release = done
    })
    void locks
      .request(documentWriterLock(kind, id), { ifAvailable: true }, async (lock) => {
        if (!lock) {
          resolve(null)
          return
        }
        resolve({ release })
        await released
      })
      .catch(() => resolve(null))
  })
}

/**
 * What a take-over found: `'free'` when no runner held the document, so what the window read before
 * is current; `'released'` when a runner held it and let go (it saved first), and `'timeout'` when
 * one did not let go in time. After either of the last two the window reads the document again.
 */
export type TakeOverResult = 'free' | 'released' | 'timeout'

/**
 * A window is opening document `id`: every runner of this browser that has it gives it up (its
 * call finished and saved), and this resolves once none holds it (`'free'` at once when none did,
 * `'released'` after one let go), or after `timeoutMs` (`'timeout'`: open it all the same; its
 * conflict pause covers a late save).
 */
export async function takeOverDocument(
  kind: PresenceKind,
  id: string,
  options: {
    locks?: HandoverLocks | null
    channel?: HandoverChannel | null
    timeoutMs?: number
  } = {},
): Promise<TakeOverResult> {
  const locks = options.locks === undefined ? browserLocks() : options.locks
  if (!locks) return 'free'
  const message: HandoverRequest = { type: 'take-over', kind, id }
  for (const listener of [...pageListeners]) listener(message)
  const channel = options.channel === undefined ? broadcastHandoverChannel() : options.channel
  channel?.post(message)
  const name = documentWriterLock(kind, id)
  // A lock nobody holds is free at once, and the caller need not read again.
  const free = await locks
    .request(name, { ifAvailable: true }, async (lock) => lock !== null)
    .catch(() => false)
  if (free) return 'free'
  const controller = new AbortController()
  const timer = globalThis.setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? HANDOVER_TIMEOUT_MS,
  )
  try {
    await locks.request(name, { signal: controller.signal }, async () => {})
    return 'released'
  } catch {
    return 'timeout'
  } finally {
    globalThis.clearTimeout(timer)
  }
}

/**
 * Whether a window reads document again after its take-over: not when no runner held it; after a
 * release, a timeout, a failed take-over or one that reported nothing, it does.
 */
export const readAgainAfterTakeOver = (result: unknown): boolean => result !== 'free'
