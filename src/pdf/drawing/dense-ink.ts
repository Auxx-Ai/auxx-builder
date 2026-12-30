/**
 * Dense ink: a small part of a sheet holding thousands of very short strokes, as traced artwork or
 * a heavily detailed section. It may be real drawing, so it keeps its ink and its snapping; readers
 * only stop looking for items in it. Pure, one page.
 */
import { PDF_DENSE_INK } from '../../config/pdf-policy'
import type { PdfBox } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'

export interface DenseInk {
  boxMm: PdfBox
  /** Its short strokes. */
  segments: number
}

const cache = new WeakMap<PageLinework, DenseInk[]>()

/** The page's dense ink, most strokes first. */
export function denseInkOf(linework: PageLinework): DenseInk[] {
  const known = cache.get(linework)
  if (known) return known
  const D = PDF_DENSE_INK
  const c = linework.coords
  const cells = new Map<string, number>()
  for (let s = 0; s < linework.segmentCount; s++) {
    const dx = c[4 * s + 2] - c[4 * s]
    const dy = c[4 * s + 3] - c[4 * s + 1]
    if (dx * dx + dy * dy >= D.maxStrokeMm * D.maxStrokeMm) continue
    const key = `${Math.floor(c[4 * s] / D.cellMm)}:${Math.floor(c[4 * s + 1] / D.cellMm)}`
    cells.set(key, (cells.get(key) ?? 0) + 1)
  }
  const dense = new Set([...cells].filter(([, n]) => n >= D.minStrokes).map(([key]) => key))
  const taken = new Set<string>()
  const out: DenseInk[] = []
  for (const first of dense) {
    if (taken.has(first)) continue
    taken.add(first)
    const stack = [first]
    let segments = 0
    const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    while (stack.length) {
      const key = stack.pop()!
      segments += cells.get(key)!
      const [x, y] = key.split(':').map(Number)
      box.minX = Math.min(box.minX, x * D.cellMm)
      box.minY = Math.min(box.minY, y * D.cellMm)
      box.maxX = Math.max(box.maxX, (x + 1) * D.cellMm)
      box.maxY = Math.max(box.maxY, (y + 1) * D.cellMm)
      for (let dx = -D.joinCells; dx <= D.joinCells; dx++)
        for (let dy = -D.joinCells; dy <= D.joinCells; dy++) {
          const next = `${x + dx}:${y + dy}`
          if (dense.has(next) && !taken.has(next)) {
            taken.add(next)
            stack.push(next)
          }
        }
    }
    if (segments >= D.minSegments) out.push({ boxMm: box, segments })
  }
  out.sort((a, b) => b.segments - a.segments)
  cache.set(linework, out)
  return out
}
