/**
 * Hands work from one app to the other across a route change (PDF-1 brief, P1-j): a file picked or
 * dropped in the design app's start screen or library goes to the PDF route, and a design backup
 * picked in the PDF app (or its library's New Design) goes to the design app. A navigation loses the
 * user gesture, so the file is picked first and handed over here; the receiving app takes it once
 * when it mounts. In memory only: a reload drops what was not taken.
 */

/** What the design app is asked to do when it mounts. */
export interface DesignHandoff {
  /** `.auxx` design backups to import. */
  files: readonly File[]
  /** Show the library (the PDF app's app switcher). */
  library: boolean
  /** Show the New Design dialog (the PDF app's library). */
  newDesign?: boolean
  /** The library's section (Designs from the PDF app's app switcher); default Designs. */
  section?: 'designs'
}

let pdfFiles: readonly File[] = []
let design: DesignHandoff | null = null
const pdfListeners = new Set<() => void>()

/** Files for the PDF app (`/pdf/new`); a PDF app already shown hears of them (`onPdfHandoff`). */
export function handOffToPdf(files: readonly File[]): void {
  pdfFiles = [...files]
  for (const listener of pdfListeners) listener()
}
/**
 * Calls `listener` when files are handed to the PDF app while it is shown (desktop: a PDF opened
 * from the system while the PDF app is open); returns the unsubscribe.
 */
export function onPdfHandoff(listener: () => void): () => void {
  pdfListeners.add(listener)
  return () => pdfListeners.delete(listener)
}
/** The files handed to the PDF app, once; empty when there are none. */
export function takePdfHandoff(): readonly File[] {
  const files = pdfFiles
  pdfFiles = []
  return files
}

/** A set for the PDF app to show in its Set panel (PDF-5 plan; the rail's Findings, */
export interface PdfSetHandoff {
  id: string
  /**
   * Where the PDF app lands (Home's Checklist and Findings cards): the sidebar's Checklist section,
   * or the Drawing index (the set's findings); absent: the Set panel as it was.
   */
  section?: 'checklist' | 'findings'
}
let pdfSet: PdfSetHandoff | null = null
/**
 * Asks the PDF app to show the set `id` (the rail's Findings), on `section` when given; a PDF app
 * already shown hears of it (`onPdfHandoff`).
 */
export function handOffSetToPdf(id: string, section?: PdfSetHandoff['section']): void {
  pdfSet = section ? { id, section } : { id }
  for (const listener of pdfListeners) listener()
}
/** The set handed to the PDF app, once (a new object each time); null when there is none. */
export function takeSetHandoff(): PdfSetHandoff | null {
  const taken = pdfSet
  pdfSet = null
  return taken
}

/** Markups for the PDF app to select (the Estimator's takeoff sheet). */
export interface PdfMarkupsHandoff {
  documentId: string
  markupIds: readonly string[]
}
let pdfMarkups: PdfMarkupsHandoff | null = null
/**
 * Asks the PDF app to select `markupIds` of `documentId` once it shows that PDF (`/pdf/$id`); a
 * PDF app already shown hears of it (`onPdfHandoff`).
 */
export function handOffMarkupsToPdf(handoff: PdfMarkupsHandoff): void {
  pdfMarkups = {
    documentId: handoff.documentId,
    markupIds: [...handoff.markupIds],
  }
  for (const listener of pdfListeners) listener()
}
/** The markups handed to the PDF app, once (a new object each time); null when there are none. */
export function takeMarkupsHandoff(): PdfMarkupsHandoff | null {
  const taken = pdfMarkups
  pdfMarkups = null
  return taken
}

/**
 * A sheet for the PDF app to show (the project rail's Files): a page of one PDF, or a sheet of the
 * project's register (`PageRef` with `sheetId`), which the PDF app shows at its current revision
 * (`resolvePageRef`; `documentId`/`pageId` the revision it was named at).
 */
export interface PdfPageHandoff {
  /** The register sheet the page is a revision of; absent: the page alone. */
  sheetId?: string
  documentId: string
  pageId: string
}
let pdfPage: PdfPageHandoff | null = null
/**
 * Asks the PDF app to show page `pageId` of `documentId` (or sheet `sheetId`) once it shows that
 * PDF (its route); a PDF app already shown hears of it (`onPdfHandoff`).
 */
export function handOffPageToPdf(handoff: PdfPageHandoff): void {
  pdfPage = {
    ...(handoff.sheetId !== undefined ? { sheetId: handoff.sheetId } : {}),
    documentId: handoff.documentId,
    pageId: handoff.pageId,
  }
  for (const listener of pdfListeners) listener()
}
/** The page handed to the PDF app, once (a new object each time); null when there is none. */
export function takePageHandoff(): PdfPageHandoff | null {
  const taken = pdfPage
  pdfPage = null
  return taken
}

/** The New PDF dialog asked of the PDF app (the design app's library New › PDF). */
let newPdf: object | null = null
/**
 * Asks the PDF app to show its New PDF dialog (`/pdf/new`); a PDF app already shown hears of it
 * (`onPdfHandoff`).
 */
export function handOffNewPdf(): void {
  newPdf = {}
  for (const listener of pdfListeners) listener()
}
/** The New PDF request handed to the PDF app, once (a new object each time); null when none. */
export function takeNewPdfHandoff(): object | null {
  const taken = newPdf
  newPdf = null
  return taken
}

const designListeners = new Set<() => void>()

/** Work for the design app (`/design`); a design app kept mounted hears of it (`onDesignHandoff`). */
export function handOffToDesign(handoff: Partial<DesignHandoff>): void {
  design = {
    files: [...(handoff.files ?? [])],
    library: handoff.library ?? false,
    ...(handoff.newDesign ? { newDesign: true } : {}),
    ...(handoff.section ? { section: handoff.section } : {}),
  }
  for (const listener of designListeners) listener()
}
/**
 * Calls `listener` when work is handed to the design app while it is mounted: the router keeps it
 * mounted and hidden after leaving its routes, so it takes the work then, not only when it mounts.
 * Returns the unsubscribe.
 */
export function onDesignHandoff(listener: () => void): () => void {
  designListeners.add(listener)
  return () => designListeners.delete(listener)
}
/** Whether the design app has work waiting. */
export function hasDesignHandoff(): boolean {
  return design !== null
}
/** The work handed to the design app, once; null when there is none. */
export function takeDesignHandoff(): DesignHandoff | null {
  const taken = design
  design = null
  return taken
}

let estimatorFiles: readonly File[] = []
const estimatorListeners = new Set<() => void>()

/**
 * Files for the Estimator's import (an `.est` dropped or opened on the home screen); an Estimator
 * already mounted hears of them (`onEstimatorHandoff`).
 */
export function handOffToEstimator(files: readonly File[]): void {
  estimatorFiles = [...files]
  for (const listener of estimatorListeners) listener()
}
/** Calls `listener` when files or an import are handed to the Estimator; returns the unsubscribe. */
export function onEstimatorHandoff(listener: () => void): () => void {
  estimatorListeners.add(listener)
  return () => estimatorListeners.delete(listener)
}
/** The files handed to the Estimator, once; empty when there are none. */
export function takeEstimatorHandoff(): readonly File[] {
  const files = estimatorFiles
  estimatorFiles = []
  return files
}

let estimatorImport = false

/** Asks the Estimator for its import dialog, no file yet (the first visit). */
export function askEstimatorImport(): void {
  estimatorImport = true
  for (const listener of estimatorListeners) listener()
}
/** Whether the import dialog was asked for, once. */
export function takeEstimatorImport(): boolean {
  const taken = estimatorImport
  estimatorImport = false
  return taken
}

/** A file the Estimator imports (an `.est` of WinEst), by its name. */
export const isEstimatorImportFile = (file: { name: string }): boolean => /\.est$/i.test(file.name)

/** A file the PDF app opens: a `.pdf` by its name or type. */
export const isPdfFile = (file: File): boolean =>
  /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
