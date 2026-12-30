/**
 * The hover preview of a link, the pure part: what a link previews (`linkPreviewSource`), which
 * page of the target that is (`linkPreviewPageId`), the caption (`linkPreviewCaption`), where the
 * popover goes beside the link (`linkPreviewPlacement`), zoom inside the picture
 * (`zoomPreviewAbout`) and the picture cache (`LinkPreviewCache`, per link and target revision).
 */
import { PDF_LINKS } from '../../../config/pdf-policy'
import { currentRevision, type ProjectSheet } from '../../../persistence/project-register'
import type { PdfDocument, PdfPage } from '../../model/document'
import {
  isLinkRegion,
  type PdfLinkAction,
  type PdfLinkBoxMm,
  type PdfLinkRegionSource,
} from '../../model/link'
import { currentPageIdOf } from '../../model/page-versions'
import type { DocumentIndex, DocumentIndexReader } from '../../drawing-index/index-view'
import type { SheetStore } from '../../store/types'
import {
  LINK_URL_REFUSED_MESSAGE,
  linkDocumentMissingMessage,
  linkTargetPage,
  safeLinkUrl,
} from '../targets'

export const LINK_PREVIEW_PAGE_MISSING = 'Page not found.'

/**
 * The document a preview of `documentId` draws: a register sheet's revision (a sheet file) shows
 * the sheet's current revision, as following the link goes there; any other document itself.
 */
export function currentRevisionDocument(
  documentId: string,
  sheets: readonly ProjectSheet[] | undefined,
): string {
  if (!sheets?.length) return documentId
  for (const sheet of sheets) {
    if (!sheet.revisions.some((revision) => revision.documentId === documentId)) continue
    return currentRevision(sheet).documentId
  }
  return documentId
}

/** Which page of the target a preview shows: by id (this PDF) or by label, then index. */
export type LinkPreviewPageRef = { pageId: string } | { pageLabel?: string; pageIndex?: number }

/** What a link previews. */
export type LinkPreviewSource =
  | { kind: 'url'; url: string }
  | { kind: 'missing'; message: string }
  | {
      kind: 'target'
      documentId: string
      page: LinkPreviewPageRef
      /** The region drawn (LK6), else the whole page. */
      region: { boxMm: PdfLinkBoxMm; from?: PdfLinkRegionSource } | null
      /** Another PDF's file name (the caption names it), else null. */
      fileName: string | null
    }

/** What `action`, on `document`, previews. */
export function linkPreviewSource(
  document: Pick<PdfDocument, 'documentId' | 'pages' | 'pageVersions'>,
  action: PdfLinkAction,
): LinkPreviewSource {
  switch (action.kind) {
    case 'url': {
      const url = safeLinkUrl(action.url)
      return url ? { kind: 'url', url } : { kind: 'missing', message: LINK_URL_REFUSED_MESSAGE }
    }
    case 'page': {
      const pageId = currentPageIdOf(document, action.pageId)
      if (!pageId) return { kind: 'missing', message: LINK_PAGE_MISSING_FULL }
      const view = action.view
      return {
        kind: 'target',
        documentId: document.documentId,
        page: { pageId },
        region: view && isLinkRegion(view) ? regionOf(view) : null,
        fileName: null,
      }
    }
    case 'document': {
      const external = action.documentId !== document.documentId
      if (!action.documentId)
        return { kind: 'missing', message: linkDocumentMissingMessage(action.fileName) }
      return {
        kind: 'target',
        documentId: action.documentId,
        page: {
          ...(action.pageLabel !== undefined ? { pageLabel: action.pageLabel } : {}),
          ...(action.pageIndex !== undefined ? { pageIndex: action.pageIndex } : {}),
        },
        region: action.region ? regionOf(action.region) : null,
        fileName: external ? action.fileName || null : null,
      }
    }
  }
}

const LINK_PAGE_MISSING_FULL = 'Page not found: the page this link opens is no longer in this PDF.'

const regionOf = (region: { boxMm: PdfLinkBoxMm; from?: PdfLinkRegionSource }) => ({
  boxMm: { ...region.boxMm },
  ...(region.from ? { from: { ...region.from } } : {}),
})

/**
 * The page of `target` a preview shows, or null when it cannot be found: by id (its current version
 * after a slip sheet), else by label, then index; a document target naming neither shows page 1.
 */
export function linkPreviewPageId(
  target: Pick<PdfDocument, 'pages' | 'pageVersions'>,
  page: LinkPreviewPageRef,
): string | null {
  if ('pageId' in page) return currentPageIdOf(target, page.pageId)
  if (page.pageLabel === undefined && page.pageIndex === undefined)
    return target.pages[0]?.id ?? null
  return linkTargetPage(target.pages, page)
}

/** A sheet as the drawing index read it (`IndexedSheet`), the part the caption reads. */
export interface LinkPreviewSheet {
  sheetNumber: string | null
  title: string | null
  /** Null while the page's views are not indexed. */
  views: { number: string | null; title: string | null; scale: string | null }[] | null
}

/**
 * The sheet of page `pageId` of `document` as the index has it, for the caption: an open document's
 * page through its sheet store (`indexOf`: its own file's index, a project tab's sheet file), else
 * the document's own index; null when none has the page.
 */
export async function previewSheetOf(
  document: PdfDocument,
  pageId: string,
  reader: DocumentIndexReader,
  store?: Pick<SheetStore, 'indexOf'> | null,
): Promise<LinkPreviewSheet | null> {
  const reads: DocumentIndex[] = store
    ? await store.indexOf([{ documentId: document.documentId, pageId }], { reader })
    : [await reader.read(document)]
  for (const read of reads) {
    const sheet = read.sheets?.find((each) => each.pageId === pageId)
    if (sheet) return sheet
  }
  return null
}

/** The caption under the picture: a line naming the sheet (and view), the file, and a note. */
export interface LinkPreviewCaption {
  /** "A-501 · 5 · WALL SECTION · 1 1/2" = 1'-0"" or "A-101 · FIRST FLOOR PLAN". */
  title: string
  /** The other PDF's file name, or null. */
  file: string | null
  /** Why a region's view cannot be found, or null. */
  note: string | null
}

const join = (parts: readonly (string | null | undefined)[]) =>
  parts.filter((part): part is string => !!part && !!part.trim()).join(' · ')

/**
 * The caption of a preview of `page` (its number from 1 in `pageNumber`): the sheet number (the
 * index's, else the page label), then for a region with `from` the view's detail, title and scale,
 * else the sheet's title; `sheet` is the drawing index's reading, null when not indexed.
 */
export function linkPreviewCaption(input: {
  page: Pick<PdfPage, 'label'>
  pageNumber: number
  sheet: LinkPreviewSheet | null
  from?: PdfLinkRegionSource | null
  fileName?: string | null
}): LinkPreviewCaption {
  const { page, sheet, from } = input
  const number = sheet?.sheetNumber || from?.sheet || page.label || `Page ${input.pageNumber}`
  let note: string | null = null
  let title: string
  if (from) {
    const views = sheet?.views ?? null
    const view =
      views && from.detail !== null
        ? (views.find((item) => sameDetail(item.number, from.detail)) ?? null)
        : null
    if (views && from.detail !== null && !view)
      note = `View ${from.detail} is no longer on ${from.sheet || number}.`
    title = join([number, from.detail, view?.title ?? from.title ?? null, view?.scale ?? null])
  } else title = join([number, sheet?.title ?? null])
  return { title, file: input.fileName ?? null, note }
}

const sameDetail = (a: string | null, b: string | null) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

/** Where the popover goes: client px of its top-left corner, and the side of the link it is on. */
export interface LinkPreviewPlacement {
  left: number
  top: number
  side: 'right' | 'left' | 'below' | 'above'
}

/**
 * The popover of `size` beside `anchor` (the link's client box) inside `viewport`: to the right
 * when it fits, else the left, else below, else above; always kept inside the viewport.
 */
export function linkPreviewPlacement(
  anchor: { left: number; top: number; width: number; height: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  gap: number = PDF_LINKS.previewGapPx,
): LinkPreviewPlacement {
  const right = anchor.left + anchor.width
  const bottom = anchor.top + anchor.height
  const clampX = (x: number) => Math.max(gap, Math.min(x, viewport.width - size.width - gap))
  const clampY = (y: number) => Math.max(gap, Math.min(y, viewport.height - size.height - gap))
  const besideTop = clampY(anchor.top + anchor.height / 2 - size.height / 2)
  if (right + gap + size.width + gap <= viewport.width)
    return { left: right + gap, top: besideTop, side: 'right' }
  if (anchor.left - gap - size.width - gap >= 0)
    return { left: anchor.left - gap - size.width, top: besideTop, side: 'left' }
  const centredX = clampX(anchor.left + anchor.width / 2 - size.width / 2)
  if (bottom + gap + size.height + gap <= viewport.height)
    return { left: centredX, top: bottom + gap, side: 'below' }
  return { left: centredX, top: clampY(anchor.top - gap - size.height), side: 'above' }
}

/** Zoom and pan inside a preview's picture: a scale (1 = fitted) and the offset, CSS px. */
export interface PreviewZoom {
  scale: number
  x: number
  y: number
}

export const PREVIEW_ZOOM_FIT: Readonly<PreviewZoom> = Object.freeze({ scale: 1, x: 0, y: 0 })

/**
 * `zoom` scaled by `factor` about `at` (px inside the frame of `frame` size), between fitted and
 * `PDF_LINKS.previewMaxZoom`, the picture kept covering the frame.
 */
export function zoomPreviewAbout(
  zoom: PreviewZoom,
  factor: number,
  at: { x: number; y: number },
  frame: { width: number; height: number },
): PreviewZoom {
  const scale = Math.max(1, Math.min(PDF_LINKS.previewMaxZoom, zoom.scale * factor))
  const k = scale / zoom.scale
  return clampPreviewPan(
    { scale, x: at.x - (at.x - zoom.x) * k, y: at.y - (at.y - zoom.y) * k },
    frame,
  )
}

/** `zoom` with its offset kept so the scaled picture covers the frame (no gap at an edge). */
export function clampPreviewPan(
  zoom: PreviewZoom,
  frame: { width: number; height: number },
): PreviewZoom {
  const minX = frame.width - frame.width * zoom.scale
  const minY = frame.height - frame.height * zoom.scale
  return {
    scale: zoom.scale,
    x: Math.min(0, Math.max(minX, zoom.x)) + 0,
    y: Math.min(0, Math.max(minY, zoom.y)) + 0,
  }
}

// ── The picture cache (LK16) ────────────────────────────────────────────────────────────────

/** A document's revision for the cache: a number per document object (edits make new objects). */
const revisions = new WeakMap<object, number>()
let nextRevision = 1
export function documentRevision(document: object): number {
  let revision = revisions.get(document)
  if (revision === undefined) {
    revision = nextRevision++
    revisions.set(document, revision)
  }
  return revision
}

/** The cache key of a link's picture: the link, the target page and region, revision and width. */
export function linkPreviewKey(input: {
  markupId: string
  documentId: string
  pageId: string
  region: PdfLinkBoxMm | null
  revision: number
  widthPx: number
}): string {
  const box = input.region
    ? [input.region.minX, input.region.minY, input.region.maxX, input.region.maxY]
        .map((v) => v.toFixed(2))
        .join(',')
    : 'page'
  return `${input.markupId}|${input.documentId}|${input.pageId}|${box}|${input.revision}|${input.widthPx}`
}

/**
 * Pictures by key, the most recently used last; past `limit` the oldest is dropped and `release`
 * called on its value (an object URL revoked). A failed draw is not kept.
 */
export class LinkPreviewCache<V> {
  private readonly entries = new Map<string, Promise<V>>()
  constructor(
    private readonly limit: number = PDF_LINKS.previewCacheSize,
    private readonly release: (value: V) => void = () => {},
  ) {}

  get size(): number {
    return this.entries.size
  }

  /** The picture of `key`, drawn by `draw` when it is not kept. */
  get(key: string, draw: () => Promise<V>): Promise<V> {
    const kept = this.entries.get(key)
    if (kept) {
      this.entries.delete(key)
      this.entries.set(key, kept)
      return kept
    }
    const drawn = draw()
    this.entries.set(key, drawn)
    drawn.catch(() => {
      if (this.entries.get(key) === drawn) this.entries.delete(key)
    })
    while (this.entries.size > this.limit) {
      const [oldest, value] = this.entries.entries().next().value as [string, Promise<V>]
      this.entries.delete(oldest)
      value.then(this.release, () => {})
    }
    return drawn
  }

  /** Drops every picture. */
  clear(): void {
    for (const value of this.entries.values()) value.then(this.release, () => {})
    this.entries.clear()
  }
}
