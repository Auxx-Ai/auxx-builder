/**
 * The background index queue of project sheet files. Intake writes the cheap entries of each sheet
 * file (sheet, tags, callouts: `../intake/index-at-intake.ts`); the passes that read the page's
 * linework and have the long tails (views, grids, levels, tables) wait here, one sheet file per
 * item, and run one at a time by default (`PDF_INTAKE.queueConcurrency`; each page's passes run in
 * the `pdf.index-passes` job's workers, `src/jobs`). The revision alignment queue
 * (`../revisions/job.ts`) is a queue of the same kind.
 *
 * **Order:** visible sheets first (`visible`, the latest call first: the project store's scroll),
 * then sheets opened or searched (`opened`, `searched`), then the rest in the order intake queued
 * them (`background`). Raising an item's priority moves it; lowering never does. An item runs once
 * per queue (a sheet file is content-addressed: its entries never go stale but by a pass version,
 * which the analysis checks itself).
 *
 * **One work order**: queues made with the same `order` (`createSheetWorkOrder`; the app's index
 * and alignment queues share one) take their items from one ordered list and one count of items at
 * a time (the largest of their counts), in classes:
 *
 * 1. a sheet on screen or opened (`visible`, then `opened`/`searched`), all its work: raising a
 *    sheet file in one queue raises it in the others (its index and its alignment);
 * 2. the `views` step of every drawing (`role: 'index'`; WO7 below);
 * 3. (the links: no item; they listen to the `views` entries);
 * 4. the alignment and Compare of sheets received again (`role: 'alignment'`);
 * 5. the index's later step (grids, levels, tables, tags, pictures).
 *
 * Within a class, the order items were queued in. Nothing of a later class starts while an item
 * of class 1 or 2 waits for room. An alignment item needs its sheet file's index (the grids, WO7):
 * while an index queue of the order holds the same sheet file, the alignment waits, and that index
 * item is lifted to the alignment's place, just ahead of it. A running item waiting for another
 * queue's item (`settled` with `lendSlotOf`: an alignment for the earlier revision's index) gives
 * its place back while it waits, so two queues never hold each other up. Each queue keeps its own
 * count (`setConcurrency`), bytes in flight and pause. A queue made without `order` has one of its
 * own: the order above within itself.
 *
 * **Views first**: an index queue's item runs in two steps, `run(item, signal, 'views')` (class 2)
 * then `'rest'` (class 5), the file read again for the second rather than its linework held between
 * them; an item that starts in class 1 runs once (`'all'`). A file stays queued or running between
 * its steps, so `stateOf`, `settled` and the done count are the whole file's ("Indexing…" until
 * every queued pass is in).
 *
 * The queue knows nothing of readers or storage: `run` indexes one item (`indexSheetFile` in the
 * app). A failed item is reported (`onError`) and not retried in this session unless Analyze asks
 * (`again`); the analysis skips what is current, so the next session's queue resumes where this one
 * stopped.
 *
 * **Bytes in flight:** besides the count, a file starts only while the sizes of the running files
 * and its own stay within `PDF_INTAKE.indexBytesInFlight` (one always runs), as intake's linework
 * passes did before they moved here.
 *
 * **Per sheet file**: `stateOf` says whether a file is queued, running or failed in this session
 * (null: none of these: done, never queued, or cancelled), for the Sheets section's "Indexing…" and
 * "Index failed · Retry" badges; `retry` queues failed ones again, as Analyze does.
 */
import { PDF_INTAKE } from '../../config/pdf-policy'

export type SheetIndexPriority = 'visible' | 'opened' | 'searched' | 'background'

/** What a run of an item does (see the file comment, WO7): every pass, or one of the two steps. */
export type SheetIndexStep = 'all' | 'views' | 'rest'

/** A queue's place in a work order (see the file comment, WO6). */
export type SheetQueueRole = 'index' | 'alignment'

/** The ranks of the classes (lower first; see the file comment). */
const RANK: Readonly<Record<Exclude<SheetIndexPriority, 'background'>, number>> = {
  visible: 0,
  opened: 1,
  searched: 1,
}
/** The views step of an index item, and the background of a queue without a role. */
const VIEWS_RANK = 2
const ALIGNMENT_RANK = 4
const REST_RANK = 5

/** One sheet file to index: its SHA-256 and what `run` needs to read it. */
export interface SheetIndexItem {
  projectId: string
  sha256: string
  /**
   * The file's size, for the bytes-in-flight budget (`bytesInFlight`). Unknown: the whole budget,
   * so the file runs alone.
   */
  bytes?: number
}

/** A sheet file's place in the queue this session. */
export type SheetIndexState = 'queued' | 'running' | 'failed'

export interface SheetIndexQueueStatus {
  queued: number
  running: number
  done: number
  failed: number
}

export interface SheetIndexQueue {
  /**
   * Queues sheet files not queued or done yet; those queued already are raised to `priority`.
   * `again` (Analyze, asked for by hand): also those run before in this session, not a running one.
   */
  enqueue(
    items: readonly SheetIndexItem[],
    priority?: SheetIndexPriority,
    options?: { again?: boolean },
  ): void
  /** Sheet file `sha256`'s state this session, or null: done, never queued, cancelled. */
  stateOf(sha256: string): SheetIndexState | null
  /** Queues the failed sheet files among `sha256s` again, as opened ones (Retry). */
  retry(sha256s: readonly string[]): void
  /**
   * Items at the same time from now, clamped to `PDF_INTAKE.queueConcurrency`; no argument: the
   * queue's own count. Intake raises it while it runs and gives it back after.
   */
  setConcurrency(count?: number): void
  /**
   * Raises queued sheet files (by SHA-256) to `priority`; the visible ones in the order given. In
   * a work order, the same files in the order's other queues too (WO6).
   */
  prioritize(sha256s: readonly string[], priority: SheetIndexPriority): void
  /**
   * Starts no new sheet file for `ms` from now (an interaction goes on: a project tab scrolling,
   * whose pages the main thread must draw); the running ones go on. A later call extends it.
   */
  pause(ms: number): void
  /** Takes queued sheet files out (all without an argument); running ones are cancelled. */
  cancel(sha256s?: readonly string[]): void
  status(): SheetIndexQueueStatus
  /** Calls `listener` after each change of the status; returns the unsubscribe. */
  subscribe(listener: (status: SheetIndexQueueStatus) => void): () => void
  /** Resolves once nothing is queued or running. */
  idle(): Promise<void>
  /**
   * Resolves once none of `sha256s` is queued or running (each ran, failed or was cancelled; one
   * never queued is settled): what runs after a sheet file's passes waits for them. `lendSlotOf`:
   * the signal of a running item of the work order that waits for these (an alignment for a sheet's
   * index), which gives its place back until they are settled.
   */
  settled(sha256s: readonly string[], options?: { lendSlotOf?: AbortSignal }): Promise<void>
  /** Cancels everything; the queue takes nothing more. */
  dispose(): void
}

export interface SheetIndexQueueOptions {
  /**
   * Runs one sheet file's `step` (`'all'` but for an index queue's two steps, WO7); rejects to
   * report a failure. Stops on `signal`.
   */
  run(item: SheetIndexItem, signal: AbortSignal, step: SheetIndexStep): Promise<void>
  /** Items at the same time; clamped to `PDF_INTAKE.queueConcurrency`. */
  concurrency?: number
  /**
   * Bytes of sheet files running at the same time, default `PDF_INTAKE.indexBytesInFlight`: a file
   * starts when the bytes in flight and its own stay within it, and one file always runs, as at
   * intake. A multi-file drop raises the concurrency for the whole drop; without the budget, four
   * large files ran side by side and the tab ran out of memory.
   */
  bytesInFlight?: number
  onError?(item: SheetIndexItem, error: unknown): void
  /** The work order shared with other queues (WO6); absent: one of its own. */
  order?: SheetWorkOrder
  /**
   * The queue's place in the order (see the file comment): `index` runs each item in two steps,
   * `alignment` comes after the views and waits for its sheet file in the index queues; absent:
   * one step, class 2.
   */
  role?: SheetQueueRole
}

interface Entry {
  item: SheetIndexItem
  rank: number
  order: number
  /** The step the entry runs next: `first` (views, or all in class 1) or `rest` (WO7). */
  step: 'first' | 'rest'
}

interface Running {
  controller: AbortController
  /** Waits it lends its place for (`settled` with `lendSlotOf`). */
  lent: number
}

/** What the order sees of a queue. */
interface Member {
  readonly role: SheetQueueRole | null
  readonly queued: ReadonlyMap<string, Entry>
  readonly running: ReadonlyMap<string, Running>
  disposed(): boolean
  /** Running items not lending their place. */
  active(): number
  concurrency(): number
  /** Whether a pause holds new starts; the order is pumped again when it ends. */
  paused(): boolean
  fits(entry: Entry): boolean
  start(entry: Entry, rank: number): void
  /** Raises a queued entry to `rank` at `order` (never lowers), or a running one's later step. */
  raise(sha256: string, rank: number, order: number, visible: boolean): void
  changed(): void
}

/**
 * The shared order of several queues (see the file comment, WO6): one ordered list, one count of
 * items at a time. Its members are internal to this file.
 */
export interface SheetWorkOrder {
  /** @internal The queues of the order. */
  readonly members: Set<Member>
  /** @internal The order key of a raise: the latest visible call first, in its own order. */
  orderFor(priority: SheetIndexPriority, index: number): number
  /** @internal A new visible call. */
  visibleCall(): void
  /** @internal Starts what may start, then tells every queue. */
  pump(): void
}

interface Candidate {
  member: Member
  entry: Entry
  rank: number
  order: number
  /** An index item lifted to its alignment's place comes before it (-1). */
  sub: number
  at: number
}

/** A new work order for queues to share (see the file comment). */
export function createSheetWorkOrder(): SheetWorkOrder {
  const members = new Set<Member>()
  let counter = 0
  let visibleEpoch = 0
  let pumping = false
  let again = false

  /** An index entry at the place of an alignment that needs its sheet file (WO7). */
  const candidateOf = (member: Member, entry: Entry, at: number): Candidate => {
    const own: Candidate = { member, entry, rank: entry.rank, order: entry.order, sub: 0, at }
    if (member.role !== 'index') return own
    let best = own
    for (const other of members) {
      if (other.role !== 'alignment' || other.disposed()) continue
      const needing = other.queued.get(entry.item.sha256)
      if (needing && needing.rank <= best.rank)
        best = { ...own, rank: needing.rank, order: needing.order, sub: -1 }
    }
    return best
  }
  /** An alignment item waits while an index queue holds its sheet file. */
  const ready = (member: Member, entry: Entry) =>
    member.role !== 'alignment' ||
    ![...members].some(
      (other) =>
        other.role === 'index' &&
        !other.disposed() &&
        (other.queued.has(entry.item.sha256) || other.running.has(entry.item.sha256)),
    )

  const startOne = (): boolean => {
    let active = 0
    let limit = 0
    for (const member of members) {
      if (member.disposed()) continue
      active += member.active()
      limit = Math.max(limit, member.concurrency())
    }
    if (active >= limit) return false
    const candidates: Candidate[] = []
    let at = 0
    for (const member of members) {
      at++
      if (member.disposed() || member.paused()) continue
      for (const entry of member.queued.values()) candidates.push(candidateOf(member, entry, at))
    }
    candidates.sort((a, b) => a.rank - b.rank || a.order - b.order || a.sub - b.sub || a.at - b.at)
    const blocked = new Set<Member>()
    for (const candidate of candidates) {
      const { member, entry } = candidate
      if (blocked.has(member) || member.active() >= member.concurrency()) continue
      if (!ready(member, entry)) continue
      if (!member.fits(entry)) {
        // The next in order waits for room rather than being passed by smaller ones behind it;
        // nothing of a later class passes a sheet on screen or a views step (WO6).
        if (candidate.rank <= VIEWS_RANK) return false
        blocked.add(member)
        continue
      }
      member.start(entry, candidate.rank)
      return true
    }
    return false
  }

  return {
    members,
    orderFor: (priority, index) =>
      priority === 'visible' ? -(visibleEpoch * 1_000_000) + index : ++counter,
    visibleCall: () => {
      visibleEpoch++
    },
    pump() {
      // A pump asked for while one runs (a listener queueing more) runs once more after it.
      if (pumping) {
        again = true
        return
      }
      pumping = true
      try {
        do {
          again = false
          while (startOne()) {}
        } while (again)
      } finally {
        pumping = false
      }
      for (const member of [...members]) member.changed()
    },
  }
}

/** A new queue (see the file comment). */
export function createSheetIndexQueue(options: SheetIndexQueueOptions): SheetIndexQueue {
  const { min, max, preferred } = PDF_INTAKE.queueConcurrency
  const clamp = (count: number) => Math.max(min, Math.min(max, Math.floor(count)))
  const own = clamp(options.concurrency ?? preferred)
  let concurrency = own
  const budget = options.bytesInFlight ?? PDF_INTAKE.indexBytesInFlight
  const role = options.role ?? null
  const order = options.order ?? createSheetWorkOrder()
  const rankOf = (priority: SheetIndexPriority) =>
    priority !== 'background' ? RANK[priority] : role === 'alignment' ? ALIGNMENT_RANK : VIEWS_RANK
  const weightOf = (item: SheetIndexItem) =>
    item.bytes !== undefined && item.bytes >= 0 ? item.bytes : budget
  /** Bytes of the running items. */
  let heldBytes = 0
  const queued = new Map<string, Entry>()
  const running = new Map<string, Running>()
  /** Raises of a running item's later step (WO7), by SHA-256. */
  const raisedRunning = new Map<string, { rank: number; order: number }>()
  const seen = new Set<string>()
  /** The items that failed this session and were not queued again since, by SHA-256. */
  const failedItems = new Map<string, SheetIndexItem>()
  const listeners = new Set<(status: SheetIndexQueueStatus) => void>()
  let idleWaiters: (() => void)[] = []
  let settledWaiters: { sha256s: readonly string[]; resolve: () => void }[] = []
  let done = 0
  let failed = 0
  let disposed = false
  /** No new item starts before this (`pause`), ms since the epoch. */
  let pausedUntil = 0
  let resumeTimer: ReturnType<typeof setTimeout> | null = null

  const status = (): SheetIndexQueueStatus => ({
    queued: queued.size,
    running: running.size,
    done,
    failed,
  })
  const pendingOf = (sha256s: readonly string[]) =>
    sha256s.some((sha256) => queued.has(sha256) || running.has(sha256))
  const changed = () => {
    const now = status()
    for (const listener of listeners) listener(now)
    if (settledWaiters.length) {
      const waiting = settledWaiters
      settledWaiters = []
      for (const waiter of waiting)
        if (pendingOf(waiter.sha256s)) settledWaiters.push(waiter)
        else waiter.resolve()
    }
    if (!now.queued && !now.running) {
      const waiters = idleWaiters
      idleWaiters = []
      for (const resolve of waiters) resolve()
    }
  }

  const start = (entry: Entry, rank: number) => {
    const { item } = entry
    const weight = weightOf(item)
    heldBytes += weight
    queued.delete(item.sha256)
    const controller = new AbortController()
    running.set(item.sha256, { controller, lent: 0 })
    // An index item runs its views first, unless it starts as a sheet on screen or opened (WO7).
    const step: SheetIndexStep =
      role !== 'index'
        ? 'all'
        : entry.step === 'rest'
          ? 'rest'
          : rank < VIEWS_RANK
            ? 'all'
            : 'views'
    void options
      .run(item, controller.signal, step)
      .then(
        () => {
          if (controller.signal.aborted) return
          if (step !== 'views' || disposed) {
            done++
            return
          }
          // Its later step, in class 5 unless raised meanwhile; still queued (WO7).
          const raised = raisedRunning.get(item.sha256)
          queued.set(item.sha256, {
            item,
            rank: raised ? Math.min(raised.rank, REST_RANK) : REST_RANK,
            order: raised ? raised.order : entry.order,
            step: 'rest',
          })
        },
        (error: unknown) => {
          if (controller.signal.aborted) return
          failed++
          failedItems.set(item.sha256, item)
          options.onError?.(item, error)
        },
      )
      .finally(() => {
        heldBytes -= weight
        raisedRunning.delete(item.sha256)
        running.delete(item.sha256)
        order.pump()
      })
  }

  const member: Member = {
    role,
    queued,
    running,
    disposed: () => disposed,
    active: () => {
      let count = 0
      for (const run of running.values()) if (!run.lent) count++
      return count
    },
    concurrency: () => concurrency,
    paused() {
      const wait = pausedUntil - Date.now()
      if (wait <= 0) return false
      if (resumeTimer === null)
        resumeTimer = setTimeout(() => {
          resumeTimer = null
          order.pump()
        }, wait)
      return true
    },
    fits: (entry) => running.size === 0 || heldBytes + weightOf(entry.item) <= budget,
    start,
    raise(sha256, rank, at, visible) {
      const held = queued.get(sha256)
      if (held) {
        if (rank < held.rank || (visible && rank === held.rank))
          queued.set(sha256, { ...held, rank, order: at })
        return
      }
      if (role !== 'index' || !running.has(sha256)) return
      const before = raisedRunning.get(sha256)
      if (!before || rank < before.rank || (visible && rank === before.rank))
        raisedRunning.set(sha256, { rank, order: at })
    },
    changed,
  }
  order.members.add(member)

  /**
   * Raises `sha256s` to `priority` in `targets` (default every queue of the order: a sheet's index
   * and its alignment, WO6), as a new visible call unless `newCall` is false. Background raises
   * nothing.
   */
  const raiseIn = (
    sha256s: readonly string[],
    priority: SheetIndexPriority,
    targets: Iterable<Member> = order.members,
    newCall = true,
  ) => {
    if (priority === 'background') return
    if (priority === 'visible' && newCall) order.visibleCall()
    const each = [...targets].filter((target) => !target.disposed())
    sha256s.forEach((sha256, index) => {
      const at = order.orderFor(priority, index)
      for (const target of each) target.raise(sha256, RANK[priority], at, priority === 'visible')
    })
  }

  const queue: SheetIndexQueue = {
    enqueue(items, priority = 'background', options) {
      if (disposed) return
      if (priority === 'visible') order.visibleCall()
      items.forEach((item, index) => {
        const held = queued.get(item.sha256)
        if (held) {
          if (rankOf(priority) < held.rank)
            queued.set(item.sha256, {
              ...held,
              item: item.bytes === undefined ? { ...item, bytes: held.item.bytes } : item,
              rank: rankOf(priority),
              order: order.orderFor(priority, index),
            })
          return
        }
        if (running.has(item.sha256) || (seen.has(item.sha256) && !options?.again)) return
        seen.add(item.sha256)
        failedItems.delete(item.sha256)
        queued.set(item.sha256, {
          item,
          rank: rankOf(priority),
          order: order.orderFor(priority, index),
          step: 'first',
        })
      })
      // A sheet on screen or opened: its work in the order's other queues too (WO6).
      raiseIn(
        items.map((item) => item.sha256),
        priority,
        [...order.members].filter((other) => other !== member),
        false,
      )
      order.pump()
    },
    stateOf(sha256) {
      if (running.has(sha256)) return 'running'
      if (queued.has(sha256)) return 'queued'
      return failedItems.has(sha256) ? 'failed' : null
    },
    retry(sha256s) {
      const items = sha256s.flatMap((sha256) => {
        const item = failedItems.get(sha256)
        return item ? [item] : []
      })
      if (items.length) queue.enqueue(items, 'opened', { again: true })
    },
    setConcurrency(count) {
      concurrency = count === undefined ? own : clamp(count)
      order.pump()
    },
    prioritize(sha256s, priority) {
      raiseIn(sha256s, priority)
      order.pump()
    },
    pause(ms) {
      pausedUntil = Math.max(pausedUntil, Date.now() + ms)
      // The timer of an earlier pause pumps the order, which waits again for what is left.
    },
    cancel(sha256s) {
      const which = sha256s ?? [...queued.keys(), ...running.keys()]
      for (const sha256 of which) {
        queued.delete(sha256)
        running.get(sha256)?.controller.abort()
        raisedRunning.delete(sha256)
        seen.delete(sha256)
        failedItems.delete(sha256)
      }
      order.pump()
    },
    status,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    idle() {
      if (!queued.size && !running.size) return Promise.resolve()
      return new Promise((resolve) => idleWaiters.push(resolve))
    },
    settled(sha256s, options) {
      if (!pendingOf(sha256s)) return Promise.resolve()
      const waiting = new Promise<void>((resolve) => settledWaiters.push({ sha256s, resolve }))
      const signal = options?.lendSlotOf
      const lender = signal
        ? [...order.members]
            .flatMap((each) => [...each.running.values()])
            .find((run) => run.controller.signal === signal)
        : undefined
      if (!lender) return waiting
      // Its place back to the order while it waits (see the file comment).
      lender.lent++
      order.pump()
      return waiting.finally(() => {
        lender.lent--
      })
    },
    dispose() {
      disposed = true
      if (resumeTimer !== null) clearTimeout(resumeTimer)
      resumeTimer = null
      queued.clear()
      raisedRunning.clear()
      for (const run of running.values()) run.controller.abort()
      order.pump()
    },
  }
  return queue
}
