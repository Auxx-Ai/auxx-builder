/**
 * Strokes grouped into symbols by their boxes: a circle and the bars across it are one symbol
 * although no end of one touches the other, as `edgeClusters` alone would join them. Pure.
 */
import type { PdfBox } from '../../integrations/pdf'

/** Groups whose boxes come within `gapMm` of each other merged, until none do. */
export function mergeTouching<G extends { segments: number[]; box: PdfBox }>(
  groups: readonly G[],
  gapMm: number,
): G[] {
  let out = groups.map((group) => ({ ...group, box: { ...group.box } }))
  for (let merged = true; merged; ) {
    merged = false
    out.sort((a, b) => a.box.minX - b.box.minX)
    const next: G[] = []
    for (const group of out) {
      // The first group kept so far whose box comes within the gap of this one.
      const into = next.find(
        (other) =>
          other.box.maxX + gapMm >= group.box.minX &&
          other.box.minX - gapMm <= group.box.maxX &&
          other.box.minY - gapMm <= group.box.maxY &&
          group.box.minY - gapMm <= other.box.maxY,
      )
      if (!into) {
        next.push(group)
        continue
      }
      into.segments = [...into.segments, ...group.segments]
      into.box = {
        minX: Math.min(into.box.minX, group.box.minX),
        minY: Math.min(into.box.minY, group.box.minY),
        maxX: Math.max(into.box.maxX, group.box.maxX),
        maxY: Math.max(into.box.maxY, group.box.maxY),
      }
      merged = true
    }
    out = next
  }
  return out
}
