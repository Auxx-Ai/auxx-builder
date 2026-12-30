/**
 * The app's `PdfFillAreaSource`: the pages Fill area reads and their face maps, fetched when the
 * session first asks for them and cached.
 *
 * - **Pages** come from `load` (the app reads the page's text and linework through the drawing
 *   source, with the drawing index's views, scales and title block, as Pick region does, and the
 *   gridlines the grids pass stored, which the face map leaves out), one read per document and
 *   page; `forget` drops a document's.
 * - **Hidden drawing items** are no edges: a page hiding some is its own entry, keyed by its mask,
 *   with their segments among its ignores. Only this page data holds them: they are the tab's, for
 *   the session, so neither the Set's edge rules nor the other readers of the page see them. A
 *   change of mask takes no new reading.
 * - **Face maps** come from a `FaceMapClient` (the `pdf.face-map` worker job; in process where no
 *   worker runs), which keeps the latest request and caches the maps.
 * - A read that is not ready starts the fetch and answers null; when the page or the map arrives
 *   `ready` runs (the app sends `FILL_READY_FIELD` to the running tool, which reads again).
 */
import type { PageLinework } from '../../../integrations/pdf/linework'
import type { PdfBox } from '../../../integrations/pdf/page-geometry'
import type { PageScales } from '../../drawing-index/passes'
import type { FaceMap } from '../../drawing/face-map'
import { scaleOfText } from '../../drawing/title-block'
import { scaleAt } from '../../measure/scale'
import { pageScaleOf } from '../../measure/regions'
import type { PdfDocument } from '../../model/document'
import type { FaceMapPageData } from '../../jobs/face-map'
import { FaceMapClient, type FaceMapRequest } from '../../jobs/face-map-client'
import {
  type FillAreaMapRequest,
  type FillAreaPage,
  fillAreaPage,
  type PdfFillAreaSource,
} from './fill-area-tool'

export const FILL_PAGE_UNREADABLE_MESSAGE = 'This page could not be read for Fill area.'

/** What the tab hides of a page's drawing. */
export interface FillAreaHidden {
  /** Names what is hidden (`PdfHiddenMask.key`). */
  key: string
  /** The segments of `linework` it hides; null when they cannot be told. */
  segments(linework: PageLinework): Promise<readonly number[] | null>
}

export interface FillAreaSourceOptions {
  /** The page's data, or null when it cannot be read. */
  load(documentId: string, pageId: string): Promise<FaceMapPageData | null>
  /** What the tab hides of a page; null or absent: nothing. */
  hidden?(pageId: string): FillAreaHidden | null
  /** A page or a map that was asked for arrived. */
  ready(): void
  client?: FaceMapClient
}

export interface FillAreaSourceController extends PdfFillAreaSource {
  /** Forgets a document's pages and maps (its drawing or index changed, or it closed). */
  forget(documentId: string): void
  dispose(): void
}

/**
 * The scales a page's face map reads gap sizes in (real mm per paper mm): where the document is
 * calibrated, its calibration at each view (as measurements read it); else the scale the drawing
 * index read for the view or the sheet.
 */
export function fillAreaPageScales(
  document: Pick<PdfDocument, 'records'> | null,
  pageId: string,
  views: readonly { boxMm: PdfBox; scale?: string | null }[],
  sheetScale: string | null,
): PageScales {
  const read = (text: string | null | undefined) =>
    text ? (scaleOfText(text)?.ratio ?? null) : null
  const calibrated = (box: PdfBox) =>
    document
      ? (scaleAt(document, pageId, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
          ?.ratio ?? null)
      : null
  const page = document ? (pageScaleOf(document as PdfDocument, pageId)?.ratio ?? null) : null
  return {
    views: views.map((view) => ({
      boxMm: view.boxMm,
      ratio: calibrated(view.boxMm) ?? read(view.scale),
    })),
    sheet: page ?? read(sheetScale),
  }
}

type PageEntry = FillAreaPage | { unreadable: string } | 'loading'

/** `data` with `segments` among its ignored lines. */
function withoutSegments(data: FaceMapPageData, segments: readonly number[]): FaceMapPageData {
  const ignore = data.edges?.ignore
  return {
    ...data,
    edges: {
      ...data.edges,
      ignore: {
        segments: [...new Set([...(ignore?.segments ?? []), ...segments])].sort((a, b) => a - b),
        signatures: ignore?.signatures ?? [],
      },
    },
  }
}

export function createFillAreaSource(options: FillAreaSourceOptions): FillAreaSourceController {
  const client = options.client ?? new FaceMapClient()
  const readings = new Map<string, Promise<FaceMapPageData | null>>()
  const pages = new Map<string, PageEntry>()
  const unreadableMaps = new Map<string, { unreadable: string }>()
  const asked = new Set<string>()
  let disposed = false
  const pageKeyOf = (documentId: string, pageId: string) => `${documentId}|${pageId}`
  const toRequest = (request: FillAreaMapRequest, page: FillAreaPage): FaceMapRequest => ({
    pageKey: request.pageKey,
    page: page.data,
    at: request.at,
    gapRealMm: request.gapRealMm,
    ...(request.boundaries.length ? { boundaries: request.boundaries } : {}),
    ...(request.maxDoorRealMm ? { maxDoorRealMm: request.maxDoorRealMm } : {}),
    ...(request.drawing === false ? { drawing: false } : {}),
    ...(request.extent ? { extent: request.extent } : {}),
  })
  const readingOf = (documentId: string, pageId: string) => {
    const key = pageKeyOf(documentId, pageId)
    let reading = readings.get(key)
    if (!reading) {
      reading = options.load(documentId, pageId).catch(() => null)
      readings.set(key, reading)
    }
    return reading
  }
  const hiddenData = async (data: FaceMapPageData | null, hidden: FillAreaHidden | null) => {
    if (!data?.linework || !hidden) return data
    const segments = await hidden.segments(data.linework).catch(() => null)
    return segments?.length ? withoutSegments(data, segments) : data
  }
  /** Forgets one key's page and maps. */
  const drop = (key: string) => {
    pages.delete(key)
    unreadableMaps.delete(key)
    client.forget(key)
  }
  const pageByKey = (pageKey: string): FillAreaPage | null => {
    const entry = pages.get(pageKey)
    return entry && entry !== 'loading' && !('unreadable' in entry) ? entry : null
  }
  return {
    page(documentId, pageId) {
      const hidden = options.hidden?.(pageId) ?? null
      const pageKey = pageKeyOf(documentId, pageId)
      const key = hidden ? `${pageKey}|h${hidden.key}` : pageKey
      const entry = pages.get(key)
      if (entry === 'loading') return null
      if (entry) return entry
      // A page keeps one entry, the mask it has now.
      for (const held of [...pages.keys()])
        if (held === pageKey || held.startsWith(`${pageKey}|h`)) drop(held)
      pages.set(key, 'loading')
      void readingOf(documentId, pageId)
        .then((data) => hiddenData(data, hidden))
        .then((data) => {
          if (disposed || pages.get(key) !== 'loading') return
          pages.set(
            key,
            data ? fillAreaPage(key, pageId, data) : { unreadable: FILL_PAGE_UNREADABLE_MESSAGE },
          )
          options.ready()
        })
      return null
    },
    map(request) {
      const unreadable = unreadableMaps.get(request.pageKey)
      if (unreadable) return unreadable
      const page = pageByKey(request.pageKey)
      if (!page) return null
      const wanted = toRequest(request, page)
      const cached: FaceMap | null = client.cached(wanted)
      if (cached) return cached
      if (asked.has(request.key)) return null
      asked.add(request.key)
      void client
        .request(wanted)
        .then((result) => {
          asked.delete(request.key)
          if (disposed || !result) return
          if ('unreadable' in result) unreadableMaps.set(request.pageKey, result)
          options.ready()
        })
        .catch(() => {
          asked.delete(request.key)
          if (disposed) return
          unreadableMaps.set(request.pageKey, { unreadable: FILL_PAGE_UNREADABLE_MESSAGE })
          options.ready()
        })
      return null
    },
    forget(documentId) {
      for (const key of [...readings.keys()])
        if (key.startsWith(`${documentId}|`)) readings.delete(key)
      for (const key of [...pages.keys()]) if (key.startsWith(`${documentId}|`)) drop(key)
    },
    dispose() {
      disposed = true
      client.dispose()
      readings.clear()
      pages.clear()
    },
  }
}
