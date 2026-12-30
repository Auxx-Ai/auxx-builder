/**
 * The picture warmer (PDF rendering performance plan): one per open PDF document, it draws the
 * whole-page pictures (`PDF_VIEW.sheetPreviewLongEdgePx`) of the pages the view has not asked for
 * yet, so a jump to a page finds its picture stored (`sheet-previews.ts`) instead of white while
 * pdf.js parses and paints it for the first time. Pages nearest the current one go first, outward
 * in both directions; the order is read again before each drawing, so a page change redirects it.
 *
 * It is a prefetch (a drawing worker with nothing to do, never a slot a visible drawing could
 * take) and draws one page at a time for the whole app (`PDF_VIEW.pictureWarmer.atOnce`). It draws
 * only while the view rests (`pdfViewMotion`, which a hidden app also holds), the tab is visible
 * and the drawing pool has nothing running or queued, so a jump never queues behind a warm. The
 * drawer keeps the picture (`withSharedDrawing` → `keepDrawnWholePage`); the image is closed at
 * once. A failed page is skipped, and `maxFailures` in a row end the warmer.
 */
import { PDF_VIEW } from '../../config/pdf-policy'
import { appDrawingPool, type PdfDrawingPool, type PdfReader } from '../../integrations/pdf'
import { abortError } from '../../jobs/protocol'
import { pdfViewMotion } from '../workspace/view-motion'
import { regionDrawerOf, releaseRegionImage } from './region-drawer'
import { storedPreviewEdge, subscribeSheetPreviews } from './sheet-previews'

/** What a warmer reads and does; the defaults of `startPictureWarmer` are the app's. */
export interface PictureWarmerPorts {
  /** The document's pages to have a picture, as reader page indexes (read before each step). */
  pages(): readonly number[]
  /** The page in view, a reader page index (read before each step). */
  currentPage(): number
  /** Whether page `pageIndex` has a stored picture; resolves once that is known. */
  hasPicture(pageIndex: number, signal: AbortSignal): Promise<boolean>
  /** Draws page `pageIndex` as a prefetch and keeps it. `false`: it could not be drawn here. */
  draw(pageIndex: number, signal: AbortSignal): Promise<boolean>
  /** Whether drawing workers exist (without them nothing is warmed). */
  available(): boolean
  /** Resolves once the views rest; rejects with an `AbortError` on `signal`. */
  rest(signal: AbortSignal): Promise<void>
  /** Whether the drawing pool runs or queues anything. */
  busy(): boolean
  /** Whether the page is visible (not in a background tab). */
  visible(): boolean
  /** Resolves after `ms`; rejects with an `AbortError` on `signal`. */
  sleep(ms: number, signal: AbortSignal): Promise<void>
}

export interface PictureWarmer {
  /** Ends the warmer; a drawing in flight is cancelled. */
  stop(): void
  /** Settles when the warmer has ended (every page done, three failures, or stopped). */
  readonly done: Promise<void>
}

export interface PictureWarmerPolicy {
  atOnce: number
  busyPollMs: number
  maxFailures: number
}

const isAbort = (error: unknown) => (error as { name?: unknown } | null)?.name === 'AbortError'

/** Warmers waiting for a turn, and those drawing (the one-at-a-time rule is app-wide). */
let drawingNow = 0
const turns: (() => void)[] = []

function takeTurn(atOnce: number): boolean {
  if (drawingNow >= atOnce) return false
  drawingNow += 1
  return true
}

function giveTurn() {
  drawingNow -= 1
  turns.shift()?.()
}

/** Resolves when a turn may be free; one that was free is taken by the caller with `takeTurn`. */
const turnFree = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const wake = () => {
      signal.removeEventListener('abort', wake)
      resolve()
    }
    turns.push(wake)
    signal.addEventListener('abort', wake, { once: true })
  })

/** The next page to draw: nearest `current`, the later page first on a tie. */
export function nextWarmPage(pending: readonly number[], current: number): number | null {
  let best: number | null = null
  for (const page of pending) {
    if (best === null) best = page
    else {
      const a = Math.abs(page - current)
      const b = Math.abs(best - current)
      if (a < b || (a === b && page > best)) best = page
    }
  }
  return best
}

/** Whether `fileKey` is a hash (a dropped or library file); not an owned form's copy. */
export const warmableFileKey = (fileKey: string) => /^[0-9a-f]{64}$/.test(fileKey)

/** Starts a warmer over `ports`. */
export function createPictureWarmer(
  ports: PictureWarmerPorts,
  policy: PictureWarmerPolicy = PDF_VIEW.pictureWarmer,
): PictureWarmer {
  const controller = new AbortController()
  const { signal } = controller
  const settled = new Set<number>()

  /** Waits until a drawing may start now: shown, at rest and with the pool idle. */
  const ready = async () => {
    for (;;) {
      if (signal.aborted) throw abortError()
      if (!ports.visible() || ports.busy()) {
        await ports.sleep(policy.busyPollMs, signal)
        continue
      }
      await ports.rest(signal)
      // Rest takes time: what was true before may not be.
      if (ports.visible() && !ports.busy()) return
    }
  }

  const run = async () => {
    let failures = 0
    while (!signal.aborted) {
      const pending = ports.pages().filter((page) => !settled.has(page))
      const page = nextWarmPage(pending, ports.currentPage())
      if (page === null || !ports.available()) return
      if (await ports.hasPicture(page, signal)) {
        settled.add(page)
        continue
      }
      await ready()
      // The order may have changed while waiting (a jump): choose again before drawing.
      if (
        nextWarmPage(
          ports.pages().filter((p) => !settled.has(p)),
          ports.currentPage(),
        ) !== page
      )
        continue
      if (!takeTurn(policy.atOnce)) {
        await turnFree(signal)
        continue
      }
      // The turn is taken: the pool may have been given work by another warmer meanwhile.
      if (ports.busy()) {
        giveTurn()
        continue
      }
      try {
        await ports.draw(page, signal)
        failures = 0
        settled.add(page)
      } catch (error) {
        if (signal.aborted || isAbort(error)) {
          if (signal.aborted) return
          // Cancelled by the pool (a worker closed): tried again later, not a failure.
          continue
        }
        settled.add(page)
        failures += 1
        if (failures >= policy.maxFailures) return
      } finally {
        giveTurn()
      }
    }
  }

  const done = run().then(
    () => undefined,
    (error) => {
      if (!isAbort(error)) throw error
    },
  )
  return {
    stop: () => controller.abort(),
    done,
  }
}

const sleepFor = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(abortError())
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })

/** How long a stored picture's lookup is waited for before the page is taken as having none. */
const KNOWN_WAIT_MS = 3000

export interface StartPictureWarmerOptions {
  /** The document's reader (the drawer it is drawn through is registered for it). */
  reader: PdfReader
  /** The key of the file the reader draws (`readerFileKeys`); a hash. */
  fileKey: string
  pages(): readonly number[]
  currentPage(): number
  pool?: PdfDrawingPool
}

/** The app's warmer for one document: ends with `stop` (the reader released). */
export function startPictureWarmer(options: StartPictureWarmerOptions): PictureWarmer {
  const { reader, fileKey } = options
  const pool = () => options.pool ?? appDrawingPool()
  return createPictureWarmer({
    pages: options.pages,
    currentPage: options.currentPage,
    hasPicture(pageIndex, signal) {
      const edge = storedPreviewEdge(fileKey, pageIndex)
      if (edge !== null) return Promise.resolve(edge > 0)
      return new Promise<boolean>((resolve) => {
        const finish = (value: boolean) => {
          stop()
          clearTimeout(timer)
          signal.removeEventListener('abort', onAbort)
          resolve(value)
        }
        const stop = subscribeSheetPreviews(() => {
          const known = storedPreviewEdge(fileKey, pageIndex)
          if (known !== null) finish(known > 0)
        })
        const timer = setTimeout(() => finish(false), KNOWN_WAIT_MS)
        const onAbort = () => finish(true)
        signal.addEventListener('abort', onAbort, { once: true })
      })
    },
    async draw(pageIndex, signal) {
      const image = await regionDrawerOf(reader)({
        pageIndex,
        pxPerMm: 1,
        longEdgePx: PDF_VIEW.sheetPreviewLongEdgePx,
        priority: 'prefetch',
        transient: true,
        signal,
      })
      // A canvas is the main thread's drawing (form values, a worker that failed): not kept.
      const workers = 'close' in image
      releaseRegionImage(image)
      return workers
    },
    available: () => pool().available(),
    rest: (signal) => pdfViewMotion.rest(signal),
    busy() {
      const stats = pool().stats()
      return stats.running > 0 || stats.queued > 0
    },
    visible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
    sleep: sleepFor,
  })
}
