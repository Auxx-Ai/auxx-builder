/**
 * The app's one pool of drawing workers (drawing in workers since `PRP-5`): Web Workers that open
 * PDF files (`./drawing-pool.worker.ts`) and draw page regions on `OffscreenCanvas`es, handing back
 * `ImageBitmap`s by transfer, so a slow sheet delays its tiles and never the pointer. Every reader
 * draws through it by its file's key (`fileKey`, the key of the app's caches), so a window of 100
 * sheet files does not start 200 workers. The main thread keeps its own readers for text,
 * bookmarks, layers, linework and the drawings the pool does not take.
 *
 * - **Workers** (`PDF_DRAWING_POOL`): at most `maxWorkers` (half the cores within 2 to 4; 6 in the
 *   desktop app), started when a job finds no free one, ended after `idleWorkerMs` without a job
 *   (one is kept while a reader uses the pool). None without `Worker` or an `OffscreenCanvas` with
 *   a 2D context, and none after a worker reports it cannot draw (Safari): every drawing then
 *   rejects with `PDF_DRAWING_UNAVAILABLE` and the reader draws on the main thread.
 * - **Files** (`open`): a reader's lease names its file and how to read it: the asset store's
 *   `Blob` (sent to the worker as a handle, no copy) or bytes (transferred; read again for each
 *   copy). A worker keeps files open within its document budget (`./drawing-pool-worker.ts`) and
 *   says when it closes one; the last lease of a file released closes it in every worker.
 * - **One queue**, most urgent first: `visible`, then `near`, then `prefetch`
 *   (`PdfTileRequest.priority`), in order of arrival within a class. A worker runs at most
 *   `jobsPerWorker` jobs; prefetch only starts on a worker with nothing to do, so it never holds a
 *   slot a visible drawing could take. A job goes to:
 *   1. the worker that drew its page last (page affinity: two workers parsing one page double what
 *      pdf.js keeps of it) unless that one is saturated; saturated with that same page's drawings
 *      alone, the job waits for it rather than parse the page from cold elsewhere;
 *   2. an idle worker that has its file open;
 *   3. a new copy of its file in an idle (or new) worker, when the file's workers are all busy and
 *      it has fewer than `copiesPerFile` copies (`largeFileCopies` for a file of
 *      `PDF_LARGE_FILE_BYTES` or more, `sharedFileCopies` while other files have drawings queued
 *      or running: a project's sheet files): one hot PDF keeps two workers drawing, as before;
 *   4. the least busy worker that has its file open, with room;
 *   5. for a file open nowhere: an idle worker, a new worker, then the least busy with room.
 *   A job that fits nowhere waits; later jobs that fit go ahead of it.
 * - **Cancellation** is a message: an aborted job rejects at once with an `AbortError` (a waiting
 *   one leaves the queue) and never resolves with a bitmap; a bitmap that still arrives is closed.
 * - **Failures:** a worker that dies hands its jobs back to the queue, up to `jobWorkerDeaths`
 *   dead workers per job; after `consecutiveWorkerDeaths` workers die with no answer in between the
 *   pool is unavailable. A job past its deaths, a file a worker cannot open and a job a worker
 *   failed reject (`PDF_DRAWING_UNAVAILABLE`, or the worker's error), and the reader draws them on
 *   the main thread (`src/pdf/view/region-drawer.ts`).
 */
import { PDF_DRAWING_POOL, PDF_LARGE_FILE_BYTES } from '../../config/pdf-policy'
import { type JobCapabilities, detectJobCapabilities } from '../../jobs'
import type { DrawingResponse, DrawingWorkerPort, PdfDrawJob } from './drawing-pool-protocol'
import type { PdfDrawPriority, PdfTileRequest } from './reader'
import { registerPerfProbe } from './perf-probes'

/** Name of the error a drawing rejects with when no worker can draw it (draw it on the main thread). */
export const PDF_DRAWING_UNAVAILABLE = 'PdfDrawingUnavailable'

/** A file for the workers: the asset store's `Blob`, or the reader's own bytes (transferred). */
export type PdfDrawingFile = () => Promise<Blob | Uint8Array | null>

/** A reader's use of the pool for one file. */
export interface PdfDrawingLease {
  /** Draws a region of the file in a worker (see the module comment). */
  draw(request: PdfTileRequest): Promise<ImageBitmap>
  /** The reader is done with the file; the last lease closes it in the workers. */
  release(): void
}

/** What the pool runs now (tests, telemetry). */
export interface PdfDrawingPoolStats {
  workers: number
  /** Files open (or opening) per worker, least recently drawn first as the pool knows them. */
  openFiles: string[][]
  running: number
  queued: number
}

export interface PdfDrawingPool {
  /** Whether workers can draw here (false without them, or once one said it cannot). */
  available(): boolean
  /** Drawings the pool runs at once at most: `maxWorkers × jobsPerWorker` (0 when unavailable). */
  slots(): number
  /**
   * A lease of `fileKey`, read with `file` when a worker opens it. `byteLength`, when the caller
   * knows it, lets a second copy open before the file was first read (else one copy until then).
   */
  open(fileKey: string, file: PdfDrawingFile, byteLength?: number): PdfDrawingLease
  stats(): PdfDrawingPoolStats
  /** Terminates the workers; jobs in flight and later ones reject with an `AbortError`. */
  dispose(): void
}

/** The pool's policy (`PDF_DRAWING_POOL`), tunable in tests. */
export type PdfDrawingPoolPolicy = { [Key in keyof typeof PDF_DRAWING_POOL]: number }
type Policy = PdfDrawingPoolPolicy

export interface PdfDrawingPoolOptions {
  /** Workers at most; default `drawingWorkerLimit()`. */
  maxWorkers?: number
  /** Starts worker `index`; default the drawing worker module. Tests pass fakes. */
  createWorker?: (index: number) => DrawingWorkerPort
  /** Default this page's (`detectJobCapabilities()`). */
  capabilities?: JobCapabilities
  /** Default `PDF_DRAWING_POOL`. */
  policy?: Partial<Policy>
}

/**
 * How many drawing workers the pool starts at most here: none without workers or an
 * `OffscreenCanvas`; `desktopWorkers` in the desktop app (Electron); else half the cores within
 * `minWorkers` to `maxWorkers`.
 */
export function drawingWorkerLimit(
  capabilities: JobCapabilities = detectJobCapabilities(),
  environment: { cores?: number; desktop?: boolean } = {},
  policy: Policy = PDF_DRAWING_POOL,
): number {
  if (!capabilities.worker || !capabilities.offscreenCanvas) return 0
  // The desktop app is Electron (its user agent names it; the bridge is the platform's own).
  const desktop = environment.desktop ?? /\bElectron\//.test(globalThis.navigator?.userAgent ?? '')
  if (desktop) return policy.desktopWorkers
  const cores = environment.cores ?? globalThis.navigator?.hardwareConcurrency ?? 4
  return Math.min(policy.maxWorkers, Math.max(policy.minWorkers, Math.floor(cores / 2)))
}

const defaultWorker = (): DrawingWorkerPort =>
  new Worker(new URL('./drawing-pool.worker.ts', import.meta.url), {
    type: 'module',
    name: 'pdf-drawing',
  }) as unknown as DrawingWorkerPort

const abortError = () => new DOMException('The PDF drawing was canceled.', 'AbortError')

function unavailableError(): Error {
  const error = new Error('No PDF drawing worker is available.')
  error.name = PDF_DRAWING_UNAVAILABLE
  return error
}

function rebuildError(error: { name: string; message: string }): Error {
  const out = new Error(error.message)
  out.name = error.name
  return out
}

const RANK: Record<PdfDrawPriority, number> = { visible: 0, near: 1, prefetch: 2 }

interface Job {
  id: number
  fileKey: string
  request: PdfTileRequest
  rank: number
  /** Order of arrival (a job handed back keeps its place). */
  seq: number
  resolve: (image: ImageBitmap) => void
  reject: (error: unknown) => void
  /** Resolved, rejected or cancelled: a later answer is dropped (a bitmap is closed). */
  settled: boolean
  worker: PoolWorker | null
  /** Workers that died with the job on them. */
  deaths: number
  onAbort?: () => void
}

/** A file as one worker has it: its bytes being read for the worker, or posted to it. */
type WorkerFile = 'loading' | 'open'

interface PoolWorker {
  port: DrawingWorkerPort
  dead: boolean
  /** Jobs posted and not yet answered (cancelled ones too, until the worker says so). */
  jobs: Map<number, Job>
  files: Map<string, WorkerFile>
  /** Jobs given to the worker while their file's bytes are read, posted after the `open`. */
  deferred: Map<string, Job[]>
  /** The pages of each file drawn here last, most recent last (page affinity). */
  pages: Map<string, number[]>
  usedAt: number
  idleTimer?: ReturnType<typeof setTimeout>
}

interface FileEntry {
  fileKey: string
  /** How each lease reads the file; the latest is used. */
  sources: Map<number, PdfDrawingFile>
  /** The file's size once read. */
  size: number | null
  /** The asset store's handle, kept while leased (no bytes on the main thread). */
  blob: Blob | null
  /** No worker can open it: drawn on the main thread. */
  failed: boolean
}

/** The app's drawing pool (see the module comment). */
export function createDrawingPool(options: PdfDrawingPoolOptions = {}): PdfDrawingPool {
  const policy: Policy = { ...PDF_DRAWING_POOL, ...options.policy }
  const createWorker = options.createWorker ?? defaultWorker
  const maxWorkers = Math.max(
    0,
    Math.floor(options.maxWorkers ?? drawingWorkerLimit(options.capabilities, undefined, policy)),
  )
  let supported = maxWorkers > 0
  let disposed = false
  const workers: PoolWorker[] = []
  const files = new Map<string, FileEntry>()
  let queue: Job[] = []
  let nextId = 1
  let nextSeq = 1
  let nextLease = 1
  let nextWorker = 0
  let clock = 0
  /** Workers that died since one last answered (`consecutiveWorkerDeaths`). */
  let deathsInARow = 0

  const live = () => workers.filter((worker) => !worker.dead)

  const finish = (job: Job) => {
    job.settled = true
    if (job.onAbort) job.request.signal?.removeEventListener('abort', job.onAbort)
  }
  const settleReject = (job: Job, error: unknown) => {
    if (job.settled) return
    finish(job)
    job.reject(error)
  }

  const post = (worker: PoolWorker, message: Parameters<DrawingWorkerPort['postMessage']>[0]) => {
    try {
      worker.port.postMessage(message)
      return true
    } catch {
      failWorker(worker)
      return false
    }
  }

  const postDraw = (worker: PoolWorker, job: Job) => {
    const { signal: _signal, priority: _priority, onHiddenDrawn: _told, ...drawJob } = job.request
    post(worker, {
      type: 'draw',
      id: job.id,
      fileKey: job.fileKey,
      job: drawJob satisfies PdfDrawJob,
    })
  }

  // ── Workers ────────────────────────────────────────────────────────────────────────────────

  const stopIdle = (worker: PoolWorker) => {
    if (worker.idleTimer !== undefined) clearTimeout(worker.idleTimer)
    worker.idleTimer = undefined
  }

  const terminate = (worker: PoolWorker) => {
    worker.dead = true
    stopIdle(worker)
    try {
      worker.port.terminate()
    } catch {
      // Already gone.
    }
    const at = workers.indexOf(worker)
    if (at >= 0) workers.splice(at, 1)
  }

  /** Ends an idle worker after `idleWorkerMs`, keeping the most recently used while files are leased. */
  const scheduleIdle = (worker: PoolWorker) => {
    stopIdle(worker)
    if (worker.dead || worker.jobs.size > 0 || disposed) return
    worker.idleTimer = setTimeout(() => {
      worker.idleTimer = undefined
      if (worker.dead || worker.jobs.size > 0) return
      const keep = files.size > 0 ? policy.keptIdleWorkers : 0
      const idle = live()
        .filter((other) => other.jobs.size === 0)
        .sort((a, b) => b.usedAt - a.usedAt)
      if (idle.indexOf(worker) < keep) return
      terminate(worker)
    }, policy.idleWorkerMs)
  }

  /**
   * Ends `worker` and hands its jobs back to the queue; a job that was on `jobWorkerDeaths` dead
   * workers rejects, and `consecutiveWorkerDeaths` in a row make the pool unavailable.
   */
  const failWorker = (worker: PoolWorker) => {
    if (worker.dead) return
    terminate(worker)
    const jobs = [...worker.jobs.values()]
    worker.jobs.clear()
    worker.deferred.clear()
    for (const job of jobs) {
      job.worker = null
      if (job.settled) continue
      job.deaths++
      if (job.deaths >= policy.jobWorkerDeaths) settleReject(job, unavailableError())
      else queue.push(job)
    }
    if (++deathsInARow >= policy.consecutiveWorkerDeaths) markUnavailable()
    pump()
  }

  /** No worker can draw here: everything goes to the main thread from now on. */
  const markUnavailable = () => {
    if (!supported) return
    supported = false
    for (const worker of [...workers]) {
      const jobs = [...worker.jobs.values()]
      terminate(worker)
      for (const job of jobs) settleReject(job, unavailableError())
    }
    const waiting = queue
    queue = []
    for (const job of waiting) settleReject(job, unavailableError())
  }

  const startWorker = (): PoolWorker | null => {
    if (!supported || live().length >= maxWorkers) return null
    let port: DrawingWorkerPort
    try {
      port = createWorker(nextWorker++)
    } catch {
      if (live().length === 0) markUnavailable()
      return null
    }
    const worker: PoolWorker = {
      port,
      dead: false,
      jobs: new Map(),
      files: new Map(),
      deferred: new Map(),
      pages: new Map(),
      usedAt: ++clock,
    }
    workers.push(worker)
    port.addEventListener('message', (event) => {
      if (!worker.dead && !disposed) answer(worker, event.data)
      else if (event.data.type === 'drawn') event.data.bitmap.close()
    })
    port.addEventListener('error', () => failWorker(worker))
    port.addEventListener('messageerror', () => failWorker(worker))
    return worker
  }

  // ── Files ──────────────────────────────────────────────────────────────────────────────────

  /** Whether a file other than `fileKey` has a drawing queued or running. */
  const othersDrawing = (fileKey: string) =>
    queue.some((job) => !job.settled && job.fileKey !== fileKey) ||
    live().some((worker) => [...worker.jobs.values()].some((job) => job.fileKey !== fileKey))

  /**
   * Copies of `file` allowed: one until its size is known (a large file gets no second copy), and
   * `sharedFileCopies` while other files have drawings queued or running (a project's sheets; a
   * file only leased, such as an idle reader kept after its tab closed, does not compete).
   */
  const copiesAllowed = (file: FileEntry) =>
    file.size === null || file.size >= PDF_LARGE_FILE_BYTES
      ? policy.largeFileCopies
      : othersDrawing(file.fileKey)
        ? policy.sharedFileCopies
        : policy.copiesPerFile

  const sourceOf = (file: FileEntry): PdfDrawingFile | undefined =>
    [...file.sources.values()].at(-1)

  /** Reads `file` for a worker: the kept `Blob`, else from the latest lease. */
  const readFile = async (file: FileEntry): Promise<Blob | Uint8Array | null> => {
    if (file.blob) return file.blob
    const source = sourceOf(file)
    const read = source ? await source() : null
    if (read && !(read instanceof Uint8Array)) file.blob = read
    if (read) file.size = read instanceof Uint8Array ? read.byteLength : read.size
    return read
  }

  /** `fileKey` cannot be drawn in workers: its jobs reject so their readers draw them. */
  const fileFailed = (fileKey: string) => {
    const file = files.get(fileKey)
    if (file) file.failed = true
    for (const worker of live()) {
      if (!worker.files.has(fileKey)) continue
      worker.files.delete(fileKey)
      worker.pages.delete(fileKey)
      worker.deferred.delete(fileKey)
      for (const job of [...worker.jobs.values()]) {
        if (job.fileKey !== fileKey) continue
        worker.jobs.delete(job.id)
        settleReject(job, unavailableError())
      }
      scheduleIdle(worker)
    }
    queue = queue.filter((job) => {
      if (job.fileKey !== fileKey) return true
      settleReject(job, unavailableError())
      return false
    })
    pump()
  }

  /** Opens `file` in `worker`: its bytes are read, then posted (jobs given meanwhile wait). */
  const openIn = (worker: PoolWorker, file: FileEntry) => {
    worker.files.set(file.fileKey, 'loading')
    void readFile(file).then(
      (read) => {
        if (worker.dead || worker.files.get(file.fileKey) !== 'loading') return
        if (!read) return fileFailed(file.fileKey)
        worker.files.set(file.fileKey, 'open')
        const transfer = read instanceof Uint8Array ? [read.buffer as ArrayBuffer] : []
        try {
          worker.port.postMessage({ type: 'open', fileKey: file.fileKey, file: read }, transfer)
        } catch {
          return failWorker(worker)
        }
        const waiting = worker.deferred.get(file.fileKey) ?? []
        worker.deferred.delete(file.fileKey)
        for (const job of waiting) if (!job.settled && job.worker === worker) postDraw(worker, job)
        // Its size is known now: waiting jobs may take a second copy.
        pump()
      },
      () => {
        if (!worker.dead && worker.files.get(file.fileKey) === 'loading') fileFailed(file.fileKey)
      },
    )
  }

  // ── The queue ──────────────────────────────────────────────────────────────────────────────

  const limitOf = (job: Job) => (job.rank === RANK.prefetch ? 1 : policy.jobsPerWorker)

  const drewPage = (worker: PoolWorker, job: Job) =>
    worker.pages.get(job.fileKey)?.includes(job.request.pageIndex) ?? false

  const leastBusy = (candidates: PoolWorker[], limit: number) => {
    let best: PoolWorker | undefined
    for (const worker of candidates) {
      if (worker.jobs.size >= limit) continue
      if (!best || worker.jobs.size < best.jobs.size) best = worker
    }
    return best
  }

  /** An idle worker without `fileKey`, the one with the fewest files open, else a new one. */
  const freeWorkerFor = (fileKey: string): PoolWorker | null => {
    const idle = live()
      .filter((worker) => worker.jobs.size === 0 && !worker.files.has(fileKey))
      .sort((a, b) => a.files.size - b.files.size)
    return idle[0] ?? startWorker()
  }

  /** The worker `job` goes to now, opening its file there when needed; null to wait. */
  const route = (job: Job): PoolWorker | null => {
    const file = files.get(job.fileKey)
    if (!file) return null
    const limit = limitOf(job)
    const holders = live().filter((worker) => worker.files.has(job.fileKey))
    // 1. Page affinity. Saturated with the same page's drawings (its regions, arrived together),
    //    the job waits for it: those end in a fraction of a second once the page is parsed, where
    //    another worker would parse the page from cold (seconds on a dense structural sheet:
    //    its operator list and image decoding, not the painting).
    const affine = holders.find((worker) => drewPage(worker, job))
    if (affine) {
      if (affine.jobs.size < limit) return affine
      const samePage = (running: Job) =>
        running.fileKey === job.fileKey && running.request.pageIndex === job.request.pageIndex
      if ([...affine.jobs.values()].every(samePage)) return null
    }
    // 2. An idle worker with the file.
    const idleHolder = holders.find((worker) => worker.jobs.size === 0)
    if (idleHolder) return idleHolder
    // 3. Another copy of a busy file (or its first).
    if (holders.length < copiesAllowed(file)) {
      const free = freeWorkerFor(job.fileKey)
      if (free) {
        openIn(free, file)
        return free
      }
    }
    // Its size is not known yet (its first copy is being read): wait to see whether a second copy
    // may open, rather than doubling up on the first.
    if (file.size === null && holders.length > 0) return null
    // 4. The least busy holder with room.
    const holder = leastBusy(holders, limit)
    if (holder) return holder
    // 5. A file open nowhere goes to the least busy worker with room.
    if (holders.length === 0) {
      const any = leastBusy(live(), limit)
      if (any) {
        openIn(any, file)
        return any
      }
    }
    return null
  }

  const send = (worker: PoolWorker, job: Job) => {
    stopIdle(worker)
    worker.usedAt = ++clock
    job.worker = worker
    worker.jobs.set(job.id, job)
    const pages = (worker.pages.get(job.fileKey) ?? []).filter((p) => p !== job.request.pageIndex)
    pages.push(job.request.pageIndex)
    // As many as the worker keeps parsed per file (`PDF_PAGE_CLEANUP.keptPages`).
    while (pages.length > 3) pages.shift()
    worker.pages.set(job.fileKey, pages)
    if (worker.files.get(job.fileKey) === 'loading') {
      const waiting = worker.deferred.get(job.fileKey) ?? []
      waiting.push(job)
      worker.deferred.set(job.fileKey, waiting)
    } else postDraw(worker, job)
  }

  let pumping = false
  let pumpAgain = false
  /** Starts every waiting job that fits now, most urgent first. */
  const pump = () => {
    if (pumping) {
      pumpAgain = true
      return
    }
    pumping = true
    try {
      do {
        pumpAgain = false
        queue = queue.filter((job) => !job.settled)
        queue.sort((a, b) => a.rank - b.rank || a.seq - b.seq)
        const waiting: Job[] = []
        for (const job of queue) {
          if (job.settled) continue
          if (!supported) {
            settleReject(job, unavailableError())
            continue
          }
          const worker = route(job)
          if (worker) send(worker, job)
          else waiting.push(job)
        }
        queue = waiting
      } while (pumpAgain)
    } finally {
      pumping = false
    }
    for (const worker of live())
      if (worker.jobs.size === 0 && !worker.idleTimer) scheduleIdle(worker)
  }

  const answer = (worker: PoolWorker, message: DrawingResponse) => {
    if (message.type === 'opened' || message.type === 'drawn') deathsInARow = 0
    switch (message.type) {
      case 'opened':
        return
      case 'unavailable':
        return markUnavailable()
      case 'open-failed':
        return fileFailed(message.fileKey)
      case 'closed':
        worker.files.delete(message.fileKey)
        worker.pages.delete(message.fileKey)
        return
    }
    const job = worker.jobs.get(message.id)
    worker.jobs.delete(message.id)
    if (message.type === 'missing') {
      worker.files.delete(message.fileKey)
      worker.pages.delete(message.fileKey)
      if (job && !job.settled) {
        job.worker = null
        queue.push(job)
      }
    } else if (message.type === 'drawn') {
      if (!job || job.settled) message.bitmap.close()
      else {
        finish(job)
        if (message.hiddenApplied !== undefined) job.request.onHiddenDrawn?.(message.hiddenApplied)
        job.resolve(message.bitmap)
      }
    } else if (message.type === 'failed' && job) {
      settleReject(job, rebuildError(message.error))
    }
    pump()
  }

  // ── Leases ─────────────────────────────────────────────────────────────────────────────────

  const draw = (fileKey: string, request: PdfTileRequest) =>
    new Promise<ImageBitmap>((resolve, reject) => {
      if (disposed || request.signal?.aborted) return reject(abortError())
      const file = files.get(fileKey)
      if (!file) return reject(abortError())
      if (!supported || file.failed) return reject(unavailableError())
      const job: Job = {
        id: nextId++,
        fileKey,
        request,
        rank: RANK[request.priority ?? 'visible'] ?? 0,
        seq: nextSeq++,
        resolve,
        reject,
        settled: false,
        worker: null,
        deaths: 0,
      }
      const { signal } = request
      if (signal) {
        job.onAbort = () => {
          if (job.settled) return
          finish(job)
          reject(abortError())
          const worker = job.worker
          if (!worker) {
            queue = queue.filter((other) => other !== job)
            return
          }
          const waiting = worker.deferred.get(fileKey)
          if (waiting?.includes(job)) {
            // Never posted: nothing to cancel in the worker.
            worker.deferred.set(
              fileKey,
              waiting.filter((other) => other !== job),
            )
            worker.jobs.delete(job.id)
            pump()
            return
          }
          post(worker, { type: 'cancel', id: job.id })
        }
        signal.addEventListener('abort', job.onAbort, { once: true })
      }
      queue.push(job)
      pump()
    })

  /** The last lease of `fileKey` is gone: closed in every worker, its waiting jobs cancelled. */
  const closeFile = (fileKey: string) => {
    files.delete(fileKey)
    queue = queue.filter((job) => {
      if (job.fileKey !== fileKey) return true
      settleReject(job, abortError())
      return false
    })
    for (const worker of live()) {
      const state = worker.files.get(fileKey)
      if (!state) continue
      worker.files.delete(fileKey)
      worker.pages.delete(fileKey)
      for (const job of worker.deferred.get(fileKey) ?? []) {
        worker.jobs.delete(job.id)
        settleReject(job, abortError())
      }
      worker.deferred.delete(fileKey)
      if (state === 'open') post(worker, { type: 'close', fileKey })
      for (const job of worker.jobs.values())
        if (job.fileKey === fileKey) settleReject(job, abortError())
    }
    pump()
  }

  return {
    available: () => supported && !disposed,
    slots: () => (supported && !disposed ? maxWorkers * policy.jobsPerWorker : 0),
    open(fileKey, source, byteLength) {
      const lease = nextLease++
      let file = files.get(fileKey)
      if (!file) {
        file = { fileKey, sources: new Map(), size: null, blob: null, failed: false }
        files.set(fileKey, file)
      }
      if (file.size === null && byteLength !== undefined && byteLength > 0) file.size = byteLength
      file.sources.set(lease, source)
      const entry = file
      let released = false
      return {
        draw: (request) => (released ? Promise.reject(abortError()) : draw(fileKey, request)),
        release() {
          if (released) return
          released = true
          entry.sources.delete(lease)
          if (entry.sources.size === 0 && files.get(fileKey) === entry) closeFile(fileKey)
        },
      }
    },
    stats: () => ({
      workers: live().length,
      openFiles: live().map((worker) => [...worker.files.keys()]),
      running: live().reduce((sum, worker) => sum + worker.jobs.size, 0),
      queued: queue.length,
    }),
    dispose() {
      if (disposed) return
      disposed = true
      for (const worker of [...workers]) {
        const jobs = [...worker.jobs.values()]
        terminate(worker)
        for (const job of jobs) settleReject(job, abortError())
      }
      const waiting = queue
      queue = []
      for (const job of waiting) settleReject(job, abortError())
      files.clear()
    },
  }
}

let appPool: PdfDrawingPool | null = null

/** The app's drawing pool, created on first use (no worker starts before a drawing). */
export function appDrawingPool(): PdfDrawingPool {
  if (!appPool) {
    appPool = createDrawingPool()
    registerPerfProbe('drawingPool', () => {
      const stats = appPool?.stats()
      return stats
        ? {
            workers: stats.workers,
            openFiles: stats.openFiles.map((files) => files.length),
            running: stats.running,
            queued: stats.queued,
          }
        : null
    })
  }
  return appPool
}

/** Replaces the app's drawing pool (tests); `null` disposes it and creates a new one on next use. */
export function setAppDrawingPool(pool: PdfDrawingPool | null): void {
  if (appPool && appPool !== pool) appPool.dispose()
  appPool = pool
}
