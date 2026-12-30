/**
 * Opening dropped PDFs from outside a project (Home, the PDF app, the Estimator, and the design
 * canvas's drop menu): asks at the drop point whether to create a new project, add to a project,
 * open as a standalone PDF document, or (on an open PDF canvas) insert as pages. The app shell
 * mounts one host (`PdfOpenHost`) that renders the drop menu and project picker while a request is
 * open. No `src/pdf` import, so the design app, shell and Estimator may request here freely.
 */
import { useSyncExternalStore } from 'react'

/** Where the drop happened, which decides the menu's rows. */
export type PdfOpenPlace = 'outside-project' | 'pdf-canvas'

/**
 * What the request does with the dropped PDFs: `ask` shows the drop menu at `at` (else a small
 * chooser); `new-project` creates a project and starts intake immediately; `add-to-project` adds
 * to `projectId` (or opens the project picker when none is given).
 */
export type PdfOpenAction = 'ask' | 'new-project' | 'add-to-project'

export interface PdfOpenRequest {
  /** Changes with every drop, so a second drop restarts the menu or picker. */
  key: number
  files: readonly File[]
  /** A drop's point in the window: the menu opens there; undefined: centered dialog. */
  at?: { x: number; y: number }
  /** Defaults to `'outside-project'`. */
  place?: PdfOpenPlace
  /** Defaults to `'ask'`. */
  action?: PdfOpenAction
  /** Target project id when adding directly to a known project (e.g. an open design's project). */
  projectId?: string
  /** Opens the PDFs as standalone PDF document(s); absent uses the default app handoff. */
  onOpenPdf?: (files: readonly File[]) => void
  /** Inserts the PDFs as pages into the open standalone PDF (used when `place === 'pdf-canvas'`). */
  onInsertPages?: (files: readonly File[]) => void
}

let request: PdfOpenRequest | null = null
let next = 0
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}

/** Opens the PDF drop menu or action for `input` (replacing an open one). */
export function requestPdfOpen(input: Omit<PdfOpenRequest, 'key'>): void {
  if (!input.files.length) return
  request = { ...input, key: ++next }
  emit()
}

/** Closes the open PDF drop request. */
export function closePdfOpen(): void {
  if (!request) return
  request = null
  emit()
}

/** The request currently open, if any. */
export const currentPdfOpenRequest = (): PdfOpenRequest | null => request

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const usePdfOpenRequest = (): PdfOpenRequest | null =>
  useSyncExternalStore(subscribe, currentPdfOpenRequest, currentPdfOpenRequest)
