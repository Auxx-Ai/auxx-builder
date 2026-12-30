/**
 * One drawing worker's request handler (protocol version 2): opens the files it is sent, each by
 * its `fileKey`, draws each `draw` job with that file's `PdfRegionBitmaps` and posts the bitmap
 * back by transfer, one drawing at a time. Jobs that arrive while their file opens wait for it; a
 * `cancel` aborts its job, which answers `cancelled` and never a bitmap.
 *
 * **Open files** are kept least recently drawn first, within `PDF_DRAWING_POOL.documents` files and
 * `documentBytes` (each file's size plus `documentOverheadBytes` for what pdf.js holds of an open
 * document). Opening one more closes the least recently drawn files that are not being drawn (the
 * newest stays even over the budget) and tells the pool (`closed`). The worker keeps the
 * `PDF_PAGE_CLEANUP.keptPages` pages it drew last parsed over all its files (one `PageBudget` per
 * worker, `createRegionBitmaps`); each file has its own idle cleanup (`createPageCleanup`).
 *
 * **Closing** a file destroys its pdf.js document, which also removes the `FontFace`s pdf.js added
 * to this worker's `self.fonts` for it (pdf.js `FontLoader.clear` on destroy; `cleanup(true)` keeps
 * them while the file is open), so thousands of opens and closes do not pile up fonts.
 *
 * Dependencies are passed in so a unit test can run it over a fake port.
 */
import { PDF_DRAWING_POOL } from '../../config/pdf-policy'
import { span } from '../../telemetry'
import type { DrawingResponse, DrawingWorkerScope, PdfDrawJob } from './drawing-pool-protocol'
import type { PdfRegionBitmaps } from './region-drawing'

/** Refusal posted when this worker cannot draw (no `OffscreenCanvas` or no fonts here). */
export const PDF_DRAWING_UNSUPPORTED_REASON = 'This browser cannot draw PDF pages in a worker.'

/** The refusal of a file that did not open in a worker. */
export const PDF_DRAWING_OPEN_FAILED_REASON = 'The PDF could not be opened for drawing.'

/** How many files a worker keeps open (`PDF_DRAWING_POOL`). */
export interface DrawingWorkerDocumentPolicy {
  documents: number
  documentBytes: number
  documentOverheadBytes: number
}

export interface DrawingWorkerDependencies {
  /**
   * Opens a file for drawing here; null when this worker cannot draw at all (`workerDrawing()`);
   * rejects when the file does not open.
   */
  open(bytes: Uint8Array): Promise<PdfRegionBitmaps | null>
  /** Default `PDF_DRAWING_POOL`. */
  policy?: DrawingWorkerDocumentPolicy
}

/** What a worker reports of its open files (tests). */
export interface DrawingWorkerState {
  /** Open (or opening) files, least recently drawn first. */
  files(): string[]
  /** Bytes they count against `documentBytes`. */
  bytes(): number
}

interface OpenFile {
  fileKey: string
  opening: Promise<PdfRegionBitmaps | null>
  /** The file's size plus the overhead per document. */
  bytes: number
  /** Drawings of it running. */
  running: number
  /** The pool closed it while it was drawn: closed when its drawings end. */
  closeWhenIdle: boolean
}

const isAbort = (error: unknown) => (error as { name?: unknown } | null)?.name === 'AbortError'

export function installDrawingWorker(
  scope: DrawingWorkerScope,
  dependencies: DrawingWorkerDependencies,
): DrawingWorkerState {
  const policy = dependencies.policy ?? PDF_DRAWING_POOL
  /** Least recently drawn first. */
  const files = new Map<string, OpenFile>()
  const jobs = new Map<number, { controller: AbortController; fileKey: string }>()
  /** No drawing here at all (`unavailable` sent). */
  let unavailable = false
  const reply = (message: DrawingResponse, transfer: Transferable[] = []) =>
    scope.postMessage(message, transfer)

  const touch = (file: OpenFile) => {
    files.delete(file.fileKey)
    files.set(file.fileKey, file)
  }

  /** Destroys `file`'s document (now, or once it has opened). */
  const destroy = (file: OpenFile) => {
    void file.opening.then(
      (drawer) => drawer?.close(),
      () => {},
    )
  }

  const closeFile = (file: OpenFile, notify: boolean) => {
    if (files.get(file.fileKey) !== file) return
    files.delete(file.fileKey)
    destroy(file)
    if (notify) reply({ type: 'closed', fileKey: file.fileKey })
  }

  /** Closes the least recently drawn files not being drawn while over the budget (never the newest). */
  const trim = () => {
    let total = 0
    for (const file of files.values()) total += file.bytes
    const newest = [...files.keys()].at(-1)
    for (const file of [...files.values()]) {
      if (files.size <= policy.documents && total <= policy.documentBytes) return
      if (file.fileKey === newest || file.running > 0) continue
      total -= file.bytes
      closeFile(file, true)
    }
  }

  const open = (fileKey: string, source: Blob | Uint8Array) => {
    const existing = files.get(fileKey)
    if (existing) {
      existing.closeWhenIdle = false
      touch(existing)
      void existing.opening.then(
        (drawer) => {
          if (drawer && files.get(fileKey) === existing)
            reply({ type: 'opened', fileKey, pageCount: drawer.pageCount })
        },
        () => {},
      )
      return
    }
    const size = source instanceof Uint8Array ? source.byteLength : source.size
    const opening = (async () => {
      if (unavailable) return null
      const bytes =
        source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer())
      return dependencies.open(bytes)
    })()
    const file: OpenFile = {
      fileKey,
      opening,
      bytes: size + policy.documentOverheadBytes,
      running: 0,
      closeWhenIdle: false,
    }
    files.set(fileKey, file)
    // Swallowed here; each user of `opening` handles its own outcome.
    opening.catch(() => {})
    opening.then(
      (drawer) => {
        if (!drawer) {
          files.delete(fileKey)
          if (!unavailable) {
            unavailable = true
            reply({ type: 'unavailable', reason: PDF_DRAWING_UNSUPPORTED_REASON })
          }
          return
        }
        if (files.get(fileKey) !== file) return
        reply({ type: 'opened', fileKey, pageCount: drawer.pageCount })
      },
      (error: unknown) => {
        if (files.get(fileKey) === file) files.delete(fileKey)
        reply({
          type: 'open-failed',
          fileKey,
          reason:
            error instanceof Error && error.message
              ? error.message
              : PDF_DRAWING_OPEN_FAILED_REASON,
        })
      },
    )
    trim()
  }

  /**
   * One drawing at a time, in order of arrival: pdf.js parses and draws in this one thread, so two
   * drawings at once only interleave and both finish late. The pool's second job per worker waits
   * here, ready to start without a round trip.
   */
  let drawing = false
  const turns: (() => void)[] = []
  /** Resolves true when it is this drawing's turn, false when `signal` aborts first. */
  const takeTurn = (signal: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      if (!drawing) {
        drawing = true
        return resolve(true)
      }
      const go = () => {
        signal.removeEventListener('abort', onAbort)
        resolve(true)
      }
      const onAbort = () => {
        const at = turns.indexOf(go)
        if (at >= 0) turns.splice(at, 1)
        resolve(false)
      }
      turns.push(go)
      signal.addEventListener('abort', onAbort, { once: true })
    })
  const passTurn = () => {
    const next = turns.shift()
    if (next) next()
    else drawing = false
  }

  const draw = async (id: number, fileKey: string, job: PdfDrawJob) => {
    const file = files.get(fileKey)
    if (!file) return reply({ type: 'missing', id, fileKey })
    touch(file)
    const controller = new AbortController()
    jobs.set(id, { controller, fileKey })
    file.running++
    try {
      const opened = await file.opening.catch(() => null)
      if (controller.signal.aborted) return reply({ type: 'cancelled', id })
      if (!opened) {
        return reply({
          type: 'failed',
          id,
          error: {
            name: 'Error',
            message: unavailable ? PDF_DRAWING_UNSUPPORTED_REASON : PDF_DRAWING_OPEN_FAILED_REASON,
          },
        })
      }
      if (!(await takeTurn(controller.signal))) return reply({ type: 'cancelled', id })
      let bitmap: ImageBitmap
      let hiddenApplied: boolean | undefined
      try {
        bitmap = await opened.draw({
          ...job,
          signal: controller.signal,
          ...(job.hidden ? { onHiddenDrawn: (applied) => (hiddenApplied = applied) } : {}),
        })
      } finally {
        passTurn()
      }
      if (controller.signal.aborted) {
        bitmap.close()
        return reply({ type: 'cancelled', id })
      }
      reply(
        { type: 'drawn', id, bitmap, ...(hiddenApplied === undefined ? {} : { hiddenApplied }) },
        [bitmap],
      )
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return reply({ type: 'cancelled', id })
      reply({
        type: 'failed',
        id,
        error: {
          name: error instanceof Error ? error.name : 'Error',
          message: error instanceof Error ? error.message : String(error),
        },
      })
    } finally {
      jobs.delete(id)
      file.running--
      if (file.running === 0 && file.closeWhenIdle) closeFile(file, false)
      else trim()
    }
  }

  const close = (fileKey: string) => {
    const file = files.get(fileKey)
    if (!file) return
    if (file.running === 0) return closeFile(file, false)
    file.closeWhenIdle = true
    for (const job of jobs.values()) if (job.fileKey === fileKey) job.controller.abort()
  }

  scope.addEventListener('message', (event) => {
    const request = event.data
    switch (request.type) {
      case 'open':
        open(request.fileKey, request.file)
        break
      case 'draw':
        void span('worker.drawing-pool.draw', () => draw(request.id, request.fileKey, request.job))
        break
      case 'cancel':
        jobs.get(request.id)?.controller.abort()
        break
      case 'close':
        close(request.fileKey)
        break
    }
  })

  return {
    files: () => [...files.keys()],
    bytes: () => [...files.values()].reduce((sum, file) => sum + file.bytes, 0),
  }
}
