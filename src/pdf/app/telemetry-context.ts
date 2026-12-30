/**
 * Auxx PDF's telemetry context: what an interaction opened in the PDF app happened in, read from
 * the open PDF's agent host (registered while a PDF is shown, whether or not agents are allowed):
 * the page and markup counts, the zoom the page view last reported (`notePdfZoom`), the running
 * tool and the selection's size. Counts only, never content.
 */
import { currentAgentHost } from '../../agent/core/registry'
import type { PdfAgentHost } from '../agent/host'
import type { PdfDocument } from '../model/document'
import { type InteractionContext, registerContextProvider } from '../../telemetry'

const documentCounts = new WeakMap<PdfDocument, Readonly<Record<string, number>>>()

/** The PDF's size: its pages and markups. */
export function pdfCounts(document: PdfDocument): Readonly<Record<string, number>> {
  const cached = documentCounts.get(document)
  if (cached) return cached
  const counts = Object.freeze({
    pages: document.pages.length,
    markups: document.records.markups.length,
  })
  documentCounts.set(document, counts)
  return counts
}

/** The zoom of the page view the pointer last zoomed or scrolled (null: none yet). */
let zoom: number | null = null

/** The page view's zoom changed (its wheel handler, `src/pdf/view/page-view.tsx`). */
export function notePdfZoom(value: number): void {
  zoom = value
}

/** The context of the PDF open in `host`. */
export function pdfContext(host: PdfAgentHost): InteractionContext {
  const document = host.document() as PdfDocument | null
  const tool = host.activeTool()
  return {
    view: 'pdf-page',
    ...(tool ? { tool } : {}),
    selection: host.selection().length,
    ...(document ? { document: pdfCounts(document) } : {}),
    ...(zoom !== null ? { extra: { zoom } } : {}),
  }
}

/** The provider: nothing while no PDF is open. */
export function pdfTelemetryContext(): InteractionContext {
  try {
    const host = currentAgentHost()
    return host?.kind === 'pdf' ? pdfContext(host as PdfAgentHost) : {}
  } catch {
    return {}
  }
}

let registered = false

/** Registers the PDF app's provider once per page (the PDF chunk's entry, `src/pdf/index.tsx`). */
export function registerPdfTelemetryContext(): void {
  if (registered) return
  registered = true
  try {
    registerContextProvider('pdf', pdfTelemetryContext)
  } catch {
    registered = false
  }
}
