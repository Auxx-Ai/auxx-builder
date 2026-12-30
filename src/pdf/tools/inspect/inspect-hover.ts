import type { Point2 } from '../../../geometry/vec2'
import type { InspectEvidence, InspectResult } from '../../drawing-index/inspect-types'
import type { DocumentIndex } from '../../drawing-index/index-view'
/** Stored candidates only: hover never loads text, linework, models or analysis passes. */
export function inspectHoverEvidence(
  documentId: string,
  pageId: string,
  point: Point2,
  index: DocumentIndex | undefined,
  results: readonly InspectResult[],
): InspectEvidence | null {
  const contains = (e: InspectEvidence) =>
    e.documentId === documentId &&
    e.pageId === pageId &&
    point.x >= e.boxMm.minX &&
    point.x <= e.boxMm.maxX &&
    point.y >= e.boxMm.minY &&
    point.y <= e.boxMm.maxY
  const candidates: { priority: number; evidence: InspectEvidence }[] = []
  for (const tag of index?.tags ?? [])
    if (tag.pageId === pageId) {
      const evidence = {
        documentId,
        pageId,
        boxMm: tag.boxMm,
        entryId: tag.entryId,
        label: tag.text,
      }
      if (contains(evidence)) candidates.push({ priority: 0, evidence })
    }
  for (const shape of index?.shapes ?? [])
    if (shape.pageId === pageId) {
      const evidence = {
        documentId,
        pageId,
        boxMm: shape.boxMm,
        entryId: shape.entryId,
        label: 'Shape',
      }
      if (contains(evidence)) candidates.push({ priority: 1, evidence })
    }
  for (const result of results)
    for (const item of result.items)
      if (contains(item.evidence))
        candidates.push({
          priority:
            ({ tag: 0, column: 1, wall: 2, markup: 3, slab: 4 } as Record<string, number>)[
              item.kind
            ] ?? 5,
          evidence: item.evidence,
        })
  candidates.sort(
    (a, b) =>
      a.priority - b.priority ||
      (a.evidence.boxMm.maxX - a.evidence.boxMm.minX) *
        (a.evidence.boxMm.maxY - a.evidence.boxMm.minY) -
        (b.evidence.boxMm.maxX - b.evidence.boxMm.minX) *
          (b.evidence.boxMm.maxY - b.evidence.boxMm.minY),
  )
  return candidates[0]?.evidence ?? null
}
