/**
 * Snap targets of the guide lines on a page: each guide line as a straight segment across its page
 * (the line clipped to the page box, `guideLineSegment`), keyed `guide-line:<id>` with the source
 * `guide-line`. The engine then gives the nearest point on it, its crossings with other guide
 * lines, the linework, markups and measurements, and the provider the perpendicular foot from a
 * drawing start. A guide line has no ends and no midpoint (it is infinite), so none is offered, nor
 * construction lines through its clipped ends.
 *
 * Guide lines snap on a page too dense for its linework (they sit in the page's sinks, beside the
 * markups). Guide lines being moved (`exceptIds`) offer nothing. Pure.
 */
import type { PdfDocument } from '../model/document'
import { guideLineSegment } from '../model/guide-line'
import { addStraight, newSink, type PdfTargetSink } from './sink'

/** The key prefix of a guide line target (`guide-line:<id>`). */
export const GUIDE_LINE_TARGET_PREFIX = 'guide-line:'

/** The guide line id of a target key, or null for any other key. */
export function guideLineIdOfTarget(key: string | null | undefined): string | null {
  if (!key?.startsWith(GUIDE_LINE_TARGET_PREFIX)) return null
  const rest = key.slice(GUIDE_LINE_TARGET_PREFIX.length)
  const end = rest.indexOf(':')
  return end < 0 ? rest : rest.slice(0, end)
}

/** The guide lines of `pageId` as segment targets; none for a page not in the document. */
export function guideLineTargetSink(
  document: PdfDocument,
  pageId: string,
  exceptIds: ReadonlySet<string> = new Set(),
): PdfTargetSink {
  const sink = newSink()
  const lines = document.records.guideLines
  if (!lines?.length) return sink
  const page = document.pages.find((item) => item.id === pageId)
  if (!page) return sink
  for (const line of lines) {
    if (line.pageId !== pageId || exceptIds.has(line.id)) continue
    const segment = guideLineSegment(line, page)
    if (!segment) continue
    addStraight(sink, `${GUIDE_LINE_TARGET_PREFIX}${line.id}`, segment.a, segment.b, 'guide-line', {
      midpoint: false,
      projections: false,
      equalSpan: false,
    })
  }
  return sink
}
