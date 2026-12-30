/**
 * Overlapping Volume only shapes: flagged with the amount, and the estimator adjusts with an add or
 * deduct. Nothing is saved, so taking the deepest surface at each point can come later. Overlaps
 * are read for areas, once per document, by the zones' rule (`regionOverlapsThatCount`), so a
 * sliver along a shared border is none: a warning of the object's value (`volumeOverlapIssues`).
 */
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { regionOverlapsThatCount } from '../model/region-repair'
import { measuredQuantities, measurementScale } from '../measure/scale'
import { countsAsOf } from './counts-as'

/** One other Volume only shape a shape overlaps. */
export interface PdfVolumeOverlap {
  otherId: string
  /** The plan area both cover, real mm². */
  areaMm2: number
  /** What is counted twice, real mm³: that area × the shallower shape's average depth. */
  volumeMm3: number
}

type Area = Extract<PdfMarkup, { kind: 'measure-area' }>

interface Shape {
  markup: Area
  box: { minX: number; minY: number; maxX: number; maxY: number }
  ratio: number
  depthMm: number
}

const shapeOf = (document: PdfDocument, markup: Area): Shape | null => {
  const ratio = measurementScale(document, markup)?.ratio
  if (!ratio) return null
  const points = markup.geometry.loops.flat()
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const real = measuredQuantities(document, markup).quantities
  const solid = real?.solidAreaMm2
  return {
    markup,
    ratio,
    // Of the points: a shape with an arc is never ruled out by it (`apart`).
    box: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
    depthMm: solid && real?.volumeMm3 ? Math.abs(real.volumeMm3 / solid) : 0,
  }
}

const hasBulge = (shape: Shape) =>
  shape.markup.geometry.loops.some((loop) => loop.some((vertex) => vertex.bulge))

const apart = (a: Shape, b: Shape) =>
  !hasBulge(a) &&
  !hasBulge(b) &&
  (a.box.maxX <= b.box.minX ||
    b.box.maxX <= a.box.minX ||
    a.box.maxY <= b.box.minY ||
    b.box.maxY <= a.box.minY)

function overlapsOf(document: PdfDocument): ReadonlyMap<string, PdfVolumeOverlap[]> {
  const out = new Map<string, PdfVolumeOverlap[]>()
  const byPage = new Map<string, Shape[]>()
  for (const markup of document.records.markups) {
    if (markup.kind !== 'measure-area' || countsAsOf(document, markup) !== 'volumeOnly') continue
    const shape = shapeOf(document, markup)
    if (!shape) continue
    const page = byPage.get(markup.pageId)
    if (page) page.push(shape)
    else byPage.set(markup.pageId, [shape])
  }
  for (const shapes of byPage.values())
    shapes.forEach((a, at) => {
      for (const b of shapes.slice(at + 1)) {
        if (apart(a, b)) continue
        const pieces = regionOverlapsThatCount(a.markup.geometry.loops, b.markup.geometry.loops)
        if (!pieces?.length) continue
        const shared = pieces.reduce((sum, piece) => sum + piece.areaMm2, 0)
        const areaMm2 = shared * a.ratio * a.ratio
        const volumeMm3 = areaMm2 * Math.min(a.depthMm, b.depthMm)
        const add = (id: string, otherId: string) => {
          const list = out.get(id) ?? []
          list.push({ otherId, areaMm2, volumeMm3 })
          out.set(id, list)
        }
        add(a.markup.id, b.markup.id)
        add(b.markup.id, a.markup.id)
      }
    })
  return out
}

const known = new WeakMap<object, ReadonlyMap<string, PdfVolumeOverlap[]>>()

/** The other Volume only areas `markupId` overlaps, on its page; [] for none. */
export function volumeOnlyOverlaps(document: PdfDocument, markupId: string): PdfVolumeOverlap[] {
  let overlaps = known.get(document.records)
  if (!overlaps) {
    overlaps = overlapsOf(document)
    known.set(document.records, overlaps)
  }
  return overlaps.get(markupId) ?? []
}
