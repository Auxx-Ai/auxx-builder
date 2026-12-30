/**
 * What the PDF snap provider reads besides the markups (PDF-3 plan; brief, P3-g): the page's
 * linework from the tab's linework cache (`P3-c`), and the geometry of measurements through a
 * callback, so the measure packages plug in without the provider knowing their records.
 *
 * Coordinates: page mm of the page (origin at the lower-left corner of the unrotated page, Y up),
 * the frame of markups and linework alike. Angles in radians, counterclockwise positive.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfHiddenMask } from '../../integrations/pdf/hidden-ops'
import type { SheetFurniture } from '../drawing/sheet-furniture'
import { type RegionEdgeInput, regionEdgesBasis } from '../drawing-index/region-edges'
import type { PdfDocument } from '../model/document'
import type {
  LineworkCache,
  LineworkState,
  LineworkVisibility,
  SnapClassesRequest,
} from '../view/linework-cache'
import { DEFAULT_PDF_LINEWORK_SNAP_OPTIONS, type PdfLineworkSnapOptions } from './settings'
import type { PdfSnapStitch } from './stitch-targets'

/** A circular arc of snap geometry: from `startAngle` through the signed `sweep` (±2π a circle). */
export interface PdfSnapArc {
  center: Point2
  radiusMm: number
  startAngle: number
  sweep: number
}

/** A point of supplied snap geometry. */
export interface PdfSnapGeometryPoint {
  /** Unique within the source. */
  id: string
  point: Point2
  /** Default `endpoint`. */
  kind?: 'endpoint' | 'center' | 'quadrant'
}

/** A straight segment, or a circular arc when `arc` is set (`start`/`end` its ends). */
export interface PdfSnapGeometrySegment {
  /** Unique within the source. */
  id: string
  start: Point2
  end: Point2
  arc?: PdfSnapArc
  /** Offer the midpoint (default true). */
  midpoint?: boolean
}

export interface PdfSnapGeometry {
  points: readonly PdfSnapGeometryPoint[]
  segments: readonly PdfSnapGeometrySegment[]
}

export const EMPTY_PDF_SNAP_GEOMETRY: PdfSnapGeometry = Object.freeze({
  points: Object.freeze([]) as readonly PdfSnapGeometryPoint[],
  segments: Object.freeze([]) as readonly PdfSnapGeometrySegment[],
})

/** What a geometry source is asked for: one page, layers and the items being edited left out. */
export interface PdfSnapGeometryQuery {
  document: PdfDocument
  pageId: string
  hiddenLayerIds: ReadonlySet<string>
  /** Markups (measurements) being edited: offer nothing of them. */
  exceptIds: ReadonlySet<string>
}

/**
 * The geometry of the measurements on a page (P3-d kinds, drawn by P3-i and P3-j): their points,
 * dimension lines, chains and arcs. The provider keys them `measure:<id>`.
 */
export type PdfMeasurementSnapSource = (query: PdfSnapGeometryQuery) => PdfSnapGeometry

/** The content the provider snaps to beside the markups; every part is optional. */
export interface PdfSnapContent {
  /** The page's linework state with the tab's layer visibility (`LineworkCache.state`), or null. */
  linework?(pageId: string): LineworkState | null
  measurements?: PdfMeasurementSnapSource
  /**
   * How the linework is offered (the snap menu's Join dashed lines and Snap to hatching), read at
   * each query so a change applies at once; absent: `DEFAULT_PDF_LINEWORK_SNAP_OPTIONS`.
   */
  lineworkOptions?(): PdfLineworkSnapOptions
  /**
   * Markups the tab hides or dims: never snapped to. Read at each query; keep the same set object
   * while it does not change (the targets are cached by it). Absent or empty: none.
   */
  concealedIds?(): ReadonlySet<string> | null
  /**
   * The page's snap classes: one `SNAP_CLASS` byte per segment of the page's `PageLinework`
   * (`./snap-class.ts`), or null before they are read (snap as before). Read at each query; asking
   * starts the reading once the page's linework is in.
   */
  snapClasses?(pageId: string): Uint8Array | null
  /**
   * Whether the guide lines of the page are snapped to now (the snap menu's Guide lines switch and
   * View › Show guide lines), read at each query; absent: they are.
   */
  guideLines?(): boolean
  /**
   * The points of a page that may be snapped to, read at each query (a stitched view offers only
   * the active sheet's cell); absent or null: all of them.
   */
  acceptsPoint?(pageId: string): ((point: Point2) => boolean) | null
  /**
   * The stitched plan of a page (`stitchSnapSource`), read at each query; null: not stitched. Its
   * active cell replaces `acceptsPoint`, and each neighbour near the cursor is snapped to through
   * its fit: its linework, snap classes, hidden items and measurements read through this same
   * content with its page id, its markups from the document.
   */
  stitch?(pageId: string): PdfSnapStitch | null
}

/**
 * Where a page's linework is read (Seam 2): the linework cache of the file the page is in (one per
 * reader, so per file) and the page in that file (`PageContent.sourceIndex`).
 */
export interface LineworkPage {
  cache: Pick<LineworkCache, 'state'> & Partial<Pick<LineworkCache, 'snapClasses'>>
  pageIndex: number
}

/** How linework snap content reads the tab's state besides the pages' linework. */
export interface LineworkSnapOptions {
  visibility?(): LineworkVisibility | undefined
  measurements?: PdfMeasurementSnapSource
  lineworkOptions?(): PdfLineworkSnapOptions
  /**
   * The project's edge rules for a page (its ignores and annotation layers, with their
   * `regionEdgesBasis`; see `snapClassesRequestOf`); absent or undefined: none.
   */
  snapRules?(pageId: string): SnapClassesRequest | undefined
  /**
   * The drawing items the tab hides on a page: their paths leave the index every snap, line pick
   * and printed dimension reads. Read at each query; keep the same mask while it does not change.
   * Absent or null: none.
   */
  hiddenOf?(pageId: string): PdfHiddenMask | null
}

/**
 * Snap content over each page's linework (`lineworkOf`: its file's cache and page, null for a page
 * without content); `visibility` gives the tab's layer visibility now.
 */
export function pageLineworkSnapContent(
  lineworkOf: (pageId: string) => LineworkPage | null,
  options: LineworkSnapOptions = {},
): PdfSnapContent {
  return {
    linework(pageId) {
      const page = lineworkOf(pageId)
      if (!page || page.pageIndex < 0) return null
      // Snap to hatching off: the index without hatch (L3, L4); the read is the same either way.
      const hatch = (options.lineworkOptions?.() ?? DEFAULT_PDF_LINEWORK_SNAP_OPTIONS).snapHatching
      const hidden = options.hiddenOf?.(pageId) ?? null
      return page.cache.state(page.pageIndex, options.visibility?.(), {
        hatch,
        ...(hidden ? { hidden } : {}),
      })
    },
    snapClasses(pageId) {
      const page = lineworkOf(pageId)
      if (!page || page.pageIndex < 0 || !page.cache.snapClasses) return null
      return page.cache.snapClasses(page.pageIndex, options.snapRules?.(pageId))
    },
    ...(options.measurements ? { measurements: options.measurements } : {}),
    ...(options.lineworkOptions ? { lineworkOptions: options.lineworkOptions } : {}),
  }
}

/**
 * Snap content over one file's linework cache (a single PDF, a board strip's page):
 * `pageIndex` maps a page id to the reader's page index (`PdfPage.sourceIndex`).
 */
export function lineworkSnapContent(
  cache: LineworkPage['cache'],
  options: LineworkSnapOptions & { pageIndex(pageId: string): number | null | undefined },
): PdfSnapContent {
  return pageLineworkSnapContent((pageId) => {
    const pageIndex = options.pageIndex(pageId)
    return pageIndex === null || pageIndex === undefined ? null : { cache, pageIndex }
  }, options)
}

/** The reader page index of `pageId` in `document` (its `sourceIndex`), or null. */
export const pdfPageSourceIndex = (document: PdfDocument, pageId: string): number | null =>
  document.pages.find((page) => page.id === pageId)?.sourceIndex ?? null

/**
 * The snap classes request of a page from the project's edge rules as `regionEdgeInputFor` gives
 * them: the ignores and annotation layers, keyed by `regionEdgesBasis`, with the set's sheet
 * furniture once it is read.
 */
export function snapClassesRequestOf(
  input: RegionEdgeInput,
  furniture?: SheetFurniture | null,
): SnapClassesRequest {
  const basis = regionEdgesBasis(input)
  return {
    basis: furniture ? `${basis}|f${furniture.basis}` : basis,
    ...(input.ignore ? { ignore: input.ignore } : {}),
    ...(input.annotationLayers ? { annotationLayers: input.annotationLayers } : {}),
    ...(furniture ? { furniture: furniture.keys } : {}),
  }
}
