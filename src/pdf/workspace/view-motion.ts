/**
 * Whether the PDF app's views are moving (PDF rendering performance plan, `PRP-7` step 1): a
 * camera of a watched presentation changed within the last `PDF_INDEX_REST_MS`. Read from the live
 * cameras (`./camera-store.ts`) by subscribing to them, never by polling; the drawing index's
 * background run waits on `rest` before each page, so its main-thread work does not land under a
 * scroll, a pan or a zoom.
 *
 * The app watches its open presentations (`usePdfViewMotion`); `pdfViewMotion` is the app's. A
 * hidden PDF app holds it (`hold`): the background run waits until the app shows again.
 */
import { useEffect } from 'react'
import { PDF_INDEX_REST_MS } from '../../config/pdf-policy'
import { abortError } from '../../jobs/protocol'
import { type PdfLiveCameras, pdfLiveCameras } from './camera-store'

export interface PdfViewMotion {
  /** A view moved now (the watched cameras call it). */
  moved(): void
  /** Whether a view moved within the rest time. */
  moving(): boolean
  /**
   * Resolves once no view has moved for the rest time: at once when none is moving. Rejects with
   * an `AbortError` when `signal` aborts first.
   */
  rest(signal?: AbortSignal): Promise<void>
  /** Watches the cameras of `presentationIds`; returns the unwatch. */
  watch(presentationIds: Iterable<string>, cameras?: PdfLiveCameras): () => void
  /** Counts as moving until the returned release is called (a hidden app). */
  hold(): () => void
}

export interface PdfViewMotionOptions {
  /** Default `PDF_INDEX_REST_MS`. */
  restMs?: number
  /** Milliseconds; default `Date.now`. */
  now?: () => number
}

export function createPdfViewMotion(options: PdfViewMotionOptions = {}): PdfViewMotion {
  const restMs = options.restMs ?? PDF_INDEX_REST_MS
  const now = options.now ?? (() => Date.now())
  let last = Number.NEGATIVE_INFINITY
  let timer: ReturnType<typeof setTimeout> | undefined
  const waiters = new Set<() => void>()
  let holds = 0

  const moving = () => holds > 0 || now() - last < restMs
  // One timer while someone waits, set for when the view would rest; a move meanwhile sets it on.
  // While held there is none: the last release arms it.
  const arm = () => {
    if (timer !== undefined || waiters.size === 0 || holds > 0) return
    timer = setTimeout(
      () => {
        timer = undefined
        if (moving()) return arm()
        for (const resolve of [...waiters]) resolve()
      },
      Math.max(0, last + restMs - now()),
    )
  }

  const motion: PdfViewMotion = {
    moved() {
      last = now()
    },
    moving,
    rest(signal) {
      if (signal?.aborted) return Promise.reject(abortError())
      if (!moving()) return Promise.resolve()
      return new Promise<void>((resolve, reject) => {
        const settle = () => {
          waiters.delete(rested)
          signal?.removeEventListener('abort', onAbort)
          if (waiters.size === 0 && timer !== undefined) {
            clearTimeout(timer)
            timer = undefined
          }
        }
        const rested = () => {
          settle()
          resolve()
        }
        const onAbort = () => {
          settle()
          reject(abortError())
        }
        waiters.add(rested)
        signal?.addEventListener('abort', onAbort, { once: true })
        arm()
      })
    },
    hold() {
      holds += 1
      let released = false
      return () => {
        if (released) return
        released = true
        holds -= 1
        arm()
      }
    },
    watch(presentationIds, cameras = pdfLiveCameras) {
      const unwatch = [...presentationIds].map((id) => cameras.subscribe(id, motion.moved))
      return () => {
        for (const stop of unwatch) stop()
      }
    },
  }
  return motion
}

/** The app's view motion, which the drawing index's background run waits on. */
export const pdfViewMotion = createPdfViewMotion()

/** Watches the cameras of the open presentations while mounted (the PDF app). */
export function usePdfViewMotion(
  presentationIds: readonly string[],
  cameras: PdfLiveCameras = pdfLiveCameras,
  motion: PdfViewMotion = pdfViewMotion,
): void {
  const ids = presentationIds.join('\u0000')
  useEffect(() => motion.watch(ids ? ids.split('\u0000') : [], cameras), [ids, cameras, motion])
}
