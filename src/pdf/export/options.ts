/**
 * Options of File › Export PDF with markups (PDF-2 brief, P2-l; decision 12), without pdf-lib: the
 * dialog and the app read these, and `export-pdf.ts` (loaded lazily) writes the file.
 */
import type { PdfFontSource } from '../../integrations/pdf/fonts'
import type { PdfTextRun } from '../../integrations/pdf/text'
import type { PdfDocument } from '../model/document'
import type { PdfExportImageEditor } from './image-editor'
import type { FormLinkContext } from '../forms/links'
import type { OwnedFormExportHooks } from './owned-form'

/** With annotations (default), flattened, or no markups (the original bytes, as PDF-1). */
export type PdfExportMode = 'annotations' | 'flattened' | 'none'
export const PDF_EXPORT_MODES: readonly PdfExportMode[] = ['annotations', 'flattened', 'none']

export interface PdfMarkupExportOptions {
  mode: PdfExportMode
  /** Document page ids to write (in document order whatever their order here); absent: all. */
  pageIds?: readonly string[]
  /** Markup statuses to include; absent: every status. */
  statusIds?: readonly string[]
  /** Markup layers to include; absent: every layer. */
  layerIds?: readonly string[]
  /**
   * Include zones: each zone as a polygon annotation on a "Zones" layer (drawn into the page when
   * flattened); absent or false: zones are not exported.
   */
  includeZones?: boolean
  /**
   * Include Auxx data: with annotations only, the document written into the file (`/AuxxData`), so
   * it reopens in Auxx PDF with its takeoff, zones and settings. Absent or false: a clean copy, and
   * Auxx data the source file had is left out.
   */
  includeAuxxData?: boolean
  /**
   * Flatten open note popups: flattened only, the popup of each note (and text markup's note) saved
   * open drawn with its text. Absent or true: drawn (the default).
   */
  flattenNotePopups?: boolean
  /** The bundled family faces (`browserFontSource()` in the app). */
  fonts: PdfFontSource
  /**
   * The bytes of an asset (`session.assetBytes`): the files stamps and images draw. Absent or null
   * for an asset: the markup is drawn as its box.
   */
  assetBytes?: (assetId: string) => Promise<Uint8Array | null>
  /**
   * Edits the pictures of image markups for the exported file (`browserExportImageEditor()` in the
   * app): the kept part of a cropped image, a flip, a reduced size. Absent: the whole stored
   * picture is written, clipped and mirrored by the appearance.
   */
  imageEditor?: PdfExportImageEditor
  /**
   * "Reduce images above … ppi": image markups drawn at more pixels per inch than this are written
   * smaller, the document keeping its stored file. Absent: as stored.
   */
  reduceImagesAbovePpi?: number
  /** The Author field of headers and footers (the markup author); absent: empty. */
  author?: string
  /**
   * The exported file name of a library document by id (`session.linkTargetFileNames()`): a link to
   * another document writes `/GoToR` to it. Absent or not listed: the link's own `fileName`.
   */
  linkFileNames?: ReadonlyMap<string, string>
  /**
   * Documents whose exported file is written beside this one (Export set): a link to one writes
   * `/GoToR` to its name in `linkFileNames` alone, without the folder of the link's `relativePath`.
   */
  linkFilesBeside?: ReadonlySet<string>
  /**
   * Page links followed to the current revision (project-sheets-limits README): a link to an
   * earlier revision of a sheet opens the sheet's current page (`follow`); a page this file leaves
   * out is written as `/GoToR` to the exported file that holds it (`fileOf`, the other sheet's file
   * of an export of one file per sheet). Absent: each link's own page.
   */
  linkPages?: LinkPageFollow
  /** Replaces unreadable saved dates; default the export time. */
  now?: Date
  /**
   * An owned form's export parts from later packages (form authoring, FA42: formats, calculations,
   * Tab order, linked values, buttons); absent: the defaults of `OwnedFormExportHooks`.
   */
  formHooks?: OwnedFormExportHooks
  /**
   * What an owned form's data links read outside the document (FA35, FA36: the person, the
   * project, the Set's values, the drawing index's sheets); default: only the export time.
   */
  formLinkContext?: FormLinkContext
  /**
   * Include searchable OCR text: invisible render-mode-3 text stream written on exported pages when
   * `ocrRunsByPage` supplies runs. Absent or true: included (the default).
   */
  includeOcrText?: boolean
  /**
   * OCR text runs by document page id to write as an invisible searchable text layer when
   * `includeOcrText !== false`.
   */
  ocrRunsByPage?: ReadonlyMap<string, readonly PdfTextRun[]>
  signal?: AbortSignal
  /** After each page: pages written and total. */
  onProgress?: (done: number, total: number) => void
}

/** What an export run ended with, for the dialog's result line. */
export type PdfExportOutcome =
  | {
      status: 'done'
      bytes: Uint8Array
      fileName: string
      pages: number
      /** What the export left out or moved (a project's sheets); absent: nothing. */
      notes?: readonly string[]
    }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

/** The error a cancelled export rejects with (`name` `AbortError`). */
export function exportAbortError(): Error {
  return new DOMException('The PDF export was canceled.', 'AbortError')
}

const PDF_EXTENSION = '.pdf'

/**
 * Decision 12: `<name>.pdf` with annotations (and without markups), `<name> (flattened).pdf`
 * flattened. The name is the document's, or its source file's without the extension.
 */
export function markupExportFileName(
  document: { name: string; source: { fileName: string } },
  mode: PdfExportMode,
): string {
  const source = document.source.fileName.trim().replace(/\.pdf$/i, '')
  const name = document.name.trim() || source || 'Untitled PDF'
  return `${name}${mode === 'flattened' ? ' (flattened)' : ''}${PDF_EXTENSION}`
}

/** The dialog's first choices: every status, the visible markup layers (decision 11). */
export function defaultExportFilters(document: PdfDocument): {
  statusIds: string[]
  layerIds: string[]
} {
  return {
    statusIds: document.markupStatuses.map((status) => status.id),
    layerIds: document.layers.filter((layer) => layer.visible).map((layer) => layer.id),
  }
}

/**
 * The page ids of a typed range such as `1-3, 5, 8-` by page number from 1 in document order (an
 * open end runs to the last page). An error message when the text names no page or a page that
 * does not exist.
 */
export function parsePageRange(
  document: PdfDocument,
  text: string,
): { pageIds: string[] } | { error: string } {
  const count = document.pages.length
  const chosen = new Set<number>()
  const parts = text
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (!parts.length) return { error: 'Enter pages, such as 1-3, 5.' }
  for (const part of parts) {
    const match = /^(\d*)\s*[-–]\s*(\d*)$/.exec(part) ?? /^(\d+)$/.exec(part)
    if (!match) return { error: `“${part}” is not a page or a range.` }
    const single = match.length === 2
    const from = match[1] ? Number(match[1]) : 1
    const to = single ? from : match[2] ? Number(match[2]) : count
    if (from < 1 || to > count || from > to)
      return { error: `Pages run from 1 to ${count}; “${part}” is outside them.` }
    for (let page = from; page <= to; page++) chosen.add(page - 1)
  }
  return { pageIds: document.pages.filter((_, index) => chosen.has(index)).map((page) => page.id) }
}

/** How page links are followed in an export (`PdfMarkupExportOptions.linkPages`). */
export interface LinkPageFollow {
  /** The page a link to `pageId` opens now (a sheet's current revision); `pageId` itself if none. */
  follow(pageId: string): string
  /** The exported file holding page `pageId` (written beside this one) and its index there. */
  fileOf?(pageId: string): { fileName: string; pageIndex: number } | null
}
