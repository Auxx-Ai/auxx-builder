/**
 * Where the Perimeter strip tool snaps on a clip's page (`DB-R`): the PDF snap engine
 * (`src/pdf/snap`) over the page's markups (their vertices, midpoints, crossings and edges) and,
 * once read, the page's linework, kept inside the clip's region. The linework of a clip's PDF is
 * read through its source reader (`ClipSource.reader`) on first use, so a snap made before it is
 * read takes the markups only.
 */
import { INTERACTION_DEFAULTS } from '../../config/editor-policy'
import { regionContains } from '../../board/loops'
import type { BoardClip, BoardPagePoint, BoardRegion } from '../../board/model'
import type { PdfDocument } from '../model/document'
import { lineworkSnapContent, type PdfSnapContent, pdfPageSourceIndex, pdfSnapPoint } from '../snap'
import { createReaderLineworkCache, type LineworkCache } from '../view/linework-cache'
import type { ClipSource } from './clip-pictures'

export interface StripSnapQuery {
  document: PdfDocument
  pageId: string
  /** The pointer on the page, page mm. */
  point: BoardPagePoint
  /** How far a target attracts, page mm. */
  toleranceMm: number
  /** The clip's region on the page: snaps outside it (or in a hole, DB22) are not taken. */
  region?: BoardRegion
  /** The page's linework (`lineworkSnapContent`); absent: the markups only. */
  content?: PdfSnapContent
}

/** The snapped point of `query`, or null when nothing is within the tolerance. */
export function snapStripPoint(query: StripSnapQuery): BoardPagePoint | null {
  const result = pdfSnapPoint({
    document: query.document,
    pageId: query.pageId,
    point: query.point,
    mmPerPixel: query.toleranceMm / INTERACTION_DEFAULTS.snapAttractionPx,
    ...(query.content ? { content: query.content } : {}),
  })
  if (!result.glyph) return null
  if (query.region && !regionContains(query.region, result.point)) return null
  return { x: result.point.x, y: result.point.y }
}

/** A clip's snap: its PDF as read now (`ClipSourceResolver.get`), else nothing. */
export type StripSnapper = (
  clip: BoardClip,
  point: BoardPagePoint,
  toleranceMm: number,
) => BoardPagePoint | null

/** A clip's PDF as read now and what it snaps to beside its markups (its linework, once read). */
export type ClipSnapSource = (
  documentId: string,
) => { document: PdfDocument; content?: PdfSnapContent } | null

/**
 * The clips' PDFs with their linework, each read once through its reader (per drawn file: a slip
 * sheet's new file is read again). Shared by the strip tool's snap and Edit sketch on a clip.
 */
export function createClipSnapSource(
  source: (documentId: string) => ClipSource | string | null,
): ClipSnapSource {
  const linework = new Map<string, { file: string; cache: LineworkCache | null }>()
  const lineworkOf = (documentId: string, clipSource: ClipSource): LineworkCache | null => {
    const file = clipSource.document.source?.assetId ?? ''
    const known = linework.get(documentId)
    if (known && known.file === file) return known.cache
    known?.cache?.clear()
    const entry: { file: string; cache: LineworkCache | null } = { file, cache: null }
    linework.set(documentId, entry)
    clipSource.reader().then(
      (reader) => {
        if (linework.get(documentId) === entry) entry.cache = createReaderLineworkCache(reader)
      },
      () => {},
    )
    return null
  }
  return (documentId) => {
    const clipSource = source(documentId)
    if (!clipSource || typeof clipSource === 'string') return null
    const { document } = clipSource
    const cache = lineworkOf(documentId, clipSource)
    return {
      document,
      ...(cache
        ? {
            content: lineworkSnapContent(cache, {
              pageIndex: (id) => pdfPageSourceIndex(document, id),
            }),
          }
        : {}),
    }
  }
}

/** The strip tool's snap over the clips' sources (`createClipSnapSource`), kept inside the clip. */
export function createStripSnapper(
  source: (documentId: string) => ClipSource | string | null,
): StripSnapper {
  return snapperOf(createClipSnapSource(source))
}

/** The strip tool's snap over a shared `ClipSnapSource`. */
export function snapperOf(snapSource: ClipSnapSource): StripSnapper {
  return (clip, point, toleranceMm) => {
    const read = snapSource(clip.source.documentId)
    if (!read) return null
    return snapStripPoint({
      document: read.document,
      pageId: clip.source.pageId,
      point,
      toleranceMm,
      region: clip.source.region,
      ...(read.content ? { content: read.content } : {}),
    })
  }
}
