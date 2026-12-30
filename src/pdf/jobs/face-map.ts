/**
 * The `pdf.face-map` job: the face map of one view of a page (`buildFaceMap`,
 * `../drawing/face-map.ts`) off the main thread. The page goes to the worker once, as its text runs
 * and linework with the views, scales and gridlines the drawing index read (what `regionPage`
 * needs); the worker reads it for regions once and keeps it, so a new gap size or a new boundary
 * sends only the request. A worker that no longer holds the page answers `missing` and the client
 * sends it again (`./face-map-client.ts`), as `pdf.index-passes` does.
 *
 * This module has no worker URL, so the worker (`./face-map.worker.ts`) bundles it without itself;
 * the registration and the client are in `./face-map-client.ts`.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { JobHandler } from '../../jobs'
import { type PageScales, ratioAt } from '../drawing-index/passes'
import type { RegionEdgeInput } from '../drawing-index/region-edges'
import { buildFaceMap, type FaceMap, type FaceSegment } from '../drawing/face-map'
import { type RegionPage, regionPage } from '../drawing/regions'
import { type RoomOutputs, roomOutputs } from '../drawing/room-outputs'

/** One page as the face map reads it, page mm. */
export interface FaceMapPageData {
  runs: readonly PdfTextRun[]
  /** With its paths (styles: fills and halftone strokes); null when it could not be read. */
  linework: PageLinework | null
  titleBlockMm: PdfBox | null
  views: readonly { boxMm: PdfBox }[]
  /** The scales by view and of the sheet (`pageScalesOf`); absent: no scale. */
  scales?: PageScales
  /** The page's gridlines (no edges). */
  gridLines?: readonly FaceSegment[]
  /**
   * The Set's edge rules for the page (ignored lines, annotation layer names, the file's layer
   * names). A change sends the page again (the app forgets its maps).
   */
  edges?: RegionEdgeInput
}

export interface FaceMapJobInput {
  /** The page's key (document and page); a worker keeps one page. */
  pageKey: string
  /** The page; absent, the one kept under `pageKey`. */
  page?: FaceMapPageData
  /** The view holding this point; null: the page. */
  at: Point2 | null
  /** Close gaps up to this, real mm; null: none. */
  gapRealMm: number | null
  boundaries: FaceSegment[]
  cellMm?: number
  /** Split faces at necks up to this, real mm; absent: none. */
  maxDoorRealMm?: number
  /** False: only the boundaries are edges (the Paint bucket's Markups only); absent: true. */
  drawing?: boolean
  /** The page's box the window may reach (the Paint bucket's); absent: the drawing's extent. */
  extent?: PdfBox
}

/** The map; `missing` when the page is not kept (send it again); `unreadable` without linework. */
export type FaceMapJobOutput = { map: FaceMap } | { missing: true } | { unreadable: string }

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.face-map': { input: FaceMapJobInput; output: FaceMapJobOutput }
  }
}

export const FACE_MAP_JOB = 'pdf.face-map' as const

/**
 * A page read for regions from its data (null: no linework, or too dense). Without X'd openings:
 * finding them is most of the reading (0.3 to 3 s on the TOWER1 framing plans), and their diagonals
 * only split the shaft's own face, never the room around it (the shaft is its hole).
 */
export function faceMapRegionPage(data: FaceMapPageData): RegionPage | null {
  return regionPage({
    openings: false,
    runs: data.runs,
    linework: data.linework,
    titleBlockMm: data.titleBlockMm,
    views: data.views,
    gridLines: data.gridLines ?? [],
    ...(data.scales ? { ratioAt: (p: Point2) => ratioAt(data.scales, p) } : {}),
    ...(data.edges?.ignore ? { ignore: data.edges.ignore } : {}),
    ...(data.edges?.annotationLayers ? { annotationLayers: data.edges.annotationLayers } : {}),
    ...(data.edges?.layerNames ? { layerNames: data.edges.layerNames } : {}),
  })
}

/** A page's linework with nothing on it (the Paint bucket's Markups only on any page). */
export function emptyPageLinework(): PageLinework {
  return {
    pageIndex: 0,
    segmentCount: 0,
    coords: new Float64Array(0),
    segmentGroups: new Int32Array(0),
    segmentArcs: new Int32Array(0),
    segmentFlags: new Uint8Array(0),
    arcs: [],
    groups: [],
    lineCount: 0,
    lines: new Float64Array(0),
    lineGroups: new Int32Array(0),
    lineFlags: new Uint8Array(0),
    segmentLines: new Int32Array(0),
    tooDense: false,
  }
}

/**
 * The page read with no linework and no text, its views, title block and scales kept: the read a
 * face map of markups only takes where the page itself cannot be read.
 */
export function emptyFaceMapRegionPage(
  data: Pick<FaceMapPageData, 'titleBlockMm' | 'views' | 'scales'>,
): RegionPage {
  return faceMapRegionPage({
    runs: [],
    linework: emptyPageLinework(),
    titleBlockMm: data.titleBlockMm,
    views: data.views,
    ...(data.scales ? { scales: data.scales } : {}),
  })!
}

/**
 * The takeoff outputs of a page (wall runs and faces, doors, footprints per view) from the same
 * page data the face map reads; null when the page cannot be read for regions. The worker can call
 * it on the page it keeps (`faceMapRegionPage`); a job kind comes with the pass.
 */
export function roomOutputsOfPage(data: FaceMapPageData, pageId: string): RoomOutputs | null {
  const read = faceMapRegionPage(data)
  return read ? roomOutputs(read, { pageId }) : null
}

/** A handler of `pdf.face-map` with its own kept page, read for regions once (one per worker). */
export function createFaceMapJob(): JobHandler<'pdf.face-map'> {
  let kept: {
    key: string
    data: FaceMapPageData
    read: RegionPage | null
    empty?: RegionPage
  } | null = null
  return (input) => {
    if (input.page)
      kept = { key: input.pageKey, data: input.page, read: faceMapRegionPage(input.page) }
    else if (kept?.key !== input.pageKey) return { missing: true }
    const page = kept!
    // Markups only (the Paint bucket) fills a page that cannot be read for regions, too.
    const read =
      page.read ??
      (input.drawing === false ? (page.empty ??= emptyFaceMapRegionPage(page.data)) : null)
    if (!read) return { unreadable: 'This page has no linework to fill from, or too much.' }
    return {
      map: buildFaceMap({
        read,
        at: input.at,
        gapRealMm: input.gapRealMm,
        boundaries: input.boundaries,
        pageKey: input.pageKey,
        ...(input.cellMm !== undefined ? { cellMm: input.cellMm } : {}),
        ...(input.maxDoorRealMm ? { maxDoorRealMm: input.maxDoorRealMm } : {}),
        ...(input.drawing === false ? { drawing: false } : {}),
        ...(input.extent ? { extent: input.extent } : {}),
      }),
    }
  }
}

/** The handler the worker serves, and the main thread runs where no worker does. */
export const faceMapJob = createFaceMapJob()
