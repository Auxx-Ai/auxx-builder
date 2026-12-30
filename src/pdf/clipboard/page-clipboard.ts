/**
 * The page clipboard (copy and paste of pages in the Pages section): copied pages name the source
 * file they are in (its asset id and page indexes) with their labels and their markups, so a paste
 * can append them to this or another PDF document of this browser.
 *
 * - It lives in memory and in `localStorage` (`auxx-pdf-page-clipboard`, version 2), apart from
 *   the markup clipboard, so copying markups does not forget copied pages and the other way round.
 * - A paste appends copies of the pages to the target's source (`session.addPages`): from the
 *   target's own file when it is the one copied from, else from the copied file's bytes (the asset
 *   store, or the tab's copy of a session-only file). The markups come along with new ids, on the
 *   new pages; a status or layer the target lacks falls back to the defaults. The pages' page
 *   scales and scale regions come along with new ids too, and measurements carry the types they use
 *   (`adoptMeasurementTypes`: the target's type of the same name, else the copied type, else the
 *   kind's Default). The pages' zones (zone markups since schema 16) and objects come along with
 *   the project fields they hold values of (`fields`): the target's field of the same id or name,
 *   else a copy (`adoptPastedFields`, `adoptPastedZoneFields`). Plain markups carry the markup
 *   types they follow (as the markup clipboard): the target's type of the same id, else of the same
 *   kind and name, else the copied type (`adoptMarkupTypes`); an older clipboard without them
 *   pastes them untyped with their look, so no version step. The pages' guide lines come along with
 *   new ids on the new pages; an older clipboard has none, so no version step.
 */
import { usedMarkupTypes } from '../commands/markup-types'
import { copiedMarkup, type MarkupCommandOptions, markupCommandId } from '../commands/markups'
import { usedMeasurementTypes } from '../commands/measurement-types'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfGuideLine } from '../model/guide-line'
import type { PdfMarkupType } from '../model/markup-type'
import type { PdfMeasurementType } from '../model/measurement-type'
import { DEFAULT_MARKUP_LAYER_ID, DEFAULT_MARKUP_STATUS_ID, type PdfMarkup } from '../model/markup'
import type { PdfField } from '../model/field'
import { isZoneMarkup, ZONES_LAYER_ID } from '../model/zone'
import type { PdfPageAddition } from '../session/page-files'
import type { ClipboardStorage } from './clipboard'
import { copiedFields } from './clipboard-fields'

export const PDF_PAGE_CLIPBOARD_KEY = 'auxx-pdf-page-clipboard'
/**
 * 2 since `LDR-1` (PDF schema 32): text boxes and callouts hold `leaders`. 3 since PDF schema 34:
 * links hold their look. Only the current version is read, its markups as current PDF data.
 */
export const PDF_PAGE_CLIPBOARD_VERSION = 3

export interface PdfPageClipboard {
  version: typeof PDF_PAGE_CLIPBOARD_VERSION
  documentId: string
  /** The source file the pages are in. */
  assetId: string
  /** In page order: the page's id in the copied document, its source index and label. */
  pages: { id: string; sourceIndex: number; label: string }[]
  /** The markups on those pages, as saved. */
  markups: PdfMarkup[]
  /** The page scales and scale regions of those pages (absent in older clipboards). */
  calibrations?: PdfCalibration[]
  /** The guide lines of those pages (RG9; absent: none, or an older clipboard). */
  guideLines?: PdfGuideLine[]
  /** The measurement types the copied measurements use (absent in older clipboards). */
  measurementTypes?: PdfMeasurementType[]
  /** The markup types the copied plain markups follow (absent: none). */
  markupTypes?: PdfMarkupType[]
  /**
   * The project fields the copied markups hold values of (zones' `zoneFields` included; absent:
   * none). An older clipboard's `zoneSets` (before fields) and `zones` list (before zones were
   * markups) are ignored.
   */
  fields?: PdfField[]
}

let memory: PdfPageClipboard | null = null

const browserStorage = (): ClipboardStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The clipboard of the pages with `pageIds` (in page order), or null when none of them is there. */
export function pageClipboard(
  document: PdfDocument,
  pageIds: readonly string[],
): PdfPageClipboard | null {
  const wanted = new Set(pageIds)
  const pages = document.pages.filter((page) => wanted.has(page.id))
  if (!pages.length) return null
  const markups = structuredClone(
    document.records.markups.filter((markup) => wanted.has(markup.pageId)),
  )
  return {
    version: PDF_PAGE_CLIPBOARD_VERSION,
    documentId: document.documentId,
    assetId: document.source.assetId,
    pages: pages.map((page) => ({
      id: page.id,
      sourceIndex: page.sourceIndex,
      label: page.label,
    })),
    markups,
    calibrations: structuredClone(
      document.records.calibrations.filter((calibration) => wanted.has(calibration.pageId)),
    ),
    ...guideLinesOfPages(document, wanted),
    measurementTypes: usedMeasurementTypes(document, markups),
    ...(markups.some((markup) => markup.markupTypeId)
      ? { markupTypes: usedMarkupTypes(document, markups) }
      : {}),
    ...copiedFields(document, markups),
  }
}

/** The guide lines on the copied pages (none: no key). */
function guideLinesOfPages(
  document: PdfDocument,
  pageIds: ReadonlySet<string>,
): Pick<PdfPageClipboard, 'guideLines'> {
  const lines = (document.records.guideLines ?? []).filter((line) => pageIds.has(line.pageId))
  return lines.length ? { guideLines: structuredClone(lines) } : {}
}

export function writePageClipboard(
  clipboard: PdfPageClipboard,
  storage: ClipboardStorage | null = browserStorage(),
): void {
  memory = structuredClone(clipboard)
  try {
    storage?.setItem(PDF_PAGE_CLIPBOARD_KEY, JSON.stringify(clipboard))
  } catch {
    // Quota or a private window: the clipboard stays in this tab's memory.
  }
}

/** A parsed clipboard, or null when the value is not one this build reads. */
export function parsePageClipboard(value: unknown): PdfPageClipboard | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<PdfPageClipboard>
  if (v.version !== PDF_PAGE_CLIPBOARD_VERSION) return null
  if (typeof v.documentId !== 'string' || typeof v.assetId !== 'string') return null
  if (!Array.isArray(v.pages) || !v.pages.length || !Array.isArray(v.markups)) return null
  if (v.calibrations !== undefined && !Array.isArray(v.calibrations)) return null
  if (v.guideLines !== undefined && !Array.isArray(v.guideLines)) return null
  if (v.measurementTypes !== undefined && !Array.isArray(v.measurementTypes)) return null
  if (v.markupTypes !== undefined && !Array.isArray(v.markupTypes)) return null
  if (v.fields !== undefined && !Array.isArray(v.fields)) return null
  const pageOk = (page: unknown) => {
    const p = page as PdfPageClipboard['pages'][number]
    return (
      !!p &&
      typeof p.id === 'string' &&
      typeof p.label === 'string' &&
      Number.isSafeInteger(p.sourceIndex) &&
      p.sourceIndex >= 0
    )
  }
  return v.pages.every(pageOk) ? (v as PdfPageClipboard) : null
}

/** The clipboard: `localStorage` first (another tab may have copied), then this tab's memory. */
export function readPageClipboard(
  storage: ClipboardStorage | null = browserStorage(),
): PdfPageClipboard | null {
  try {
    const text = storage?.getItem(PDF_PAGE_CLIPBOARD_KEY)
    if (text) {
      const parsed = parsePageClipboard(JSON.parse(text))
      if (parsed) return parsed
    }
  } catch {
    // Unreadable: fall back to memory.
  }
  return memory ? structuredClone(memory) : null
}

/** Forgets this tab's memory copy (tests). */
export function resetPageClipboardMemory(): void {
  memory = null
}

/**
 * What `session.addPages` needs to paste `clipboard` into `document`: the pages to append (from
 * `from`, the target's own file or the copied file's bytes), their labels to keep, and the markups
 * and calibrations for the new page ids, with the measurement and markup types and the fields the
 * markups carry.
 */
export function pastedPagesRequest(
  document: PdfDocument,
  clipboard: PdfPageClipboard,
  from: 'self' | Uint8Array,
  options?: MarkupCommandOptions,
): {
  additions: PdfPageAddition[]
  labels: string[]
  markups: (pageIds: readonly string[]) => PdfMarkup[]
  calibrations: (pageIds: readonly string[]) => PdfCalibration[]
  guideLines: (pageIds: readonly string[]) => PdfGuideLine[]
  measurementTypes: PdfMeasurementType[]
  markupTypes: PdfMarkupType[]
  fields: PdfField[]
} {
  const statuses = new Set(document.markupStatuses.map((status) => status.id))
  const layers = new Set(document.layers.map((layer) => layer.id))
  return {
    additions: clipboard.pages.map((page) => ({
      kind: 'copy',
      from,
      sourceIndex: page.sourceIndex,
    })),
    labels: clipboard.pages.map((page) => page.label),
    markups: (pageIds) => {
      const target = new Map(clipboard.pages.map((page, index) => [page.id, pageIds[index]]))
      return clipboard.markups.flatMap((markup) => {
        const pageId = target.get(markup.pageId)
        if (!pageId) return []
        const copy = copiedMarkup(markup, { ...options, pageId })
        if (!statuses.has(copy.statusId)) copy.statusId = DEFAULT_MARKUP_STATUS_ID
        // A zone keeps the Zones layer, which the paste seeds (`adoptPastedZoneFields`).
        if (!layers.has(copy.layerId))
          copy.layerId = isZoneMarkup(copy) ? ZONES_LAYER_ID : DEFAULT_MARKUP_LAYER_ID
        return [copy]
      })
    },
    calibrations: (pageIds) => {
      const target = new Map(clipboard.pages.map((page, index) => [page.id, pageIds[index]]))
      return (clipboard.calibrations ?? []).flatMap((calibration) => {
        const pageId = target.get(calibration.pageId)
        if (!pageId) return []
        return [{ ...structuredClone(calibration), id: markupCommandId(options), pageId }]
      })
    },
    guideLines: (pageIds) => {
      const target = new Map(clipboard.pages.map((page, index) => [page.id, pageIds[index]]))
      return (clipboard.guideLines ?? []).flatMap((line) => {
        const pageId = target.get(line.pageId)
        if (!pageId) return []
        return [{ ...structuredClone(line), id: markupCommandId(options), pageId }]
      })
    },
    measurementTypes: structuredClone(clipboard.measurementTypes ?? []),
    markupTypes: structuredClone(clipboard.markupTypes ?? []),
    fields: structuredClone(clipboard.fields ?? []),
  }
}
