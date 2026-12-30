/**
 * Precise overlap of a markup and a changed area: whether the markup's **geometry** touches a box
 * (a Compare region, page mm), not its bounding box, so a long wall run whose box crosses a change
 * elsewhere is not flagged. One helper for the alignment's `changed` flag
 * (`store/project-alignment.ts`) and the takeoff rows of What changed (`project/issue-impact.ts`),
 * so the two agree.
 *
 * - The **bounding box** is the cheap first test: a markup whose extent (bulges flattened) misses
 *   the box is outside with no clipping, and an area whose extent lies inside the box is inside.
 * - **Takeoff objects** are clipped by the zone split's machinery (`splitByPolygon`, `zone-split.ts`)
 *   with the box as the only zone, as drawn: lengths (polylength, perimeter: every loop) cut at the
 *   box, bulges flattened at `CLIP_FLATTEN_MM`, inside when some length lies in it; areas by `jsts`
 *   overlay, holes respected (a box inside a hole is outside), inside when some area lies in it;
 *   counts inside when a point lies in the box or on its border. A Linear drawn as a band is tested
 *   on its drawn line (no document is read here); a band's square steps are skipped as the split
 *   skips them.
 * - A **length** measurement (`measure-length`) by its segment.
 * - **Everything else** (text, clouds, shapes, angles, radii, ...) by its bounding box: their marks
 *   are small or are the area they cover.
 *
 * A box touching the markup only at a point is outside for lengths and areas (nothing lies in it),
 * inside for a count point on its border. A box with no width or height falls back to the bounding
 * box test. Pure; nothing is cached (callers filter by page and memoize).
 */
import type { Point2 } from '../../geometry/vec2'
import { markupExtent } from '../commands/markups'
import type { PdfMarkup } from '../model/markup'
import { type PaperMeasure, paperMeasure } from '../measure/quantities'
import {
  flattenLoop,
  flattenSegments,
  isTakeoffMarkup,
  type PdfTakeoffMarkup,
  splitByPolygon,
} from './zone-split'

/** An axis-aligned box, page mm (`IssueCompareBox`'s shape). */
export interface AreaBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** How much of a markup lies in an area. */
export interface MarkupPartInArea {
  inside: boolean
  /**
   * Takeoff objects: the share of the object inside, 0 to 1 (lengths by length, areas by area,
   * counts by points); absent for other markups.
   */
  share?: number
  /** Takeoff objects, when inside: the part of its paper measure inside (page mm, as drawn). */
  paper?: PaperMeasure
}

const OUTSIDE: MarkupPartInArea = { inside: false }

const boxesOverlap = (a: AreaBox, b: AreaBox) =>
  a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY

const boxHolds = (outer: AreaBox, inner: AreaBox) =>
  inner.minX >= outer.minX &&
  inner.maxX <= outer.maxX &&
  inner.minY >= outer.minY &&
  inner.maxY <= outer.maxY

function extentOf(points: readonly Point2[]): AreaBox {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const p of points) {
    if (p.x < box.minX) box.minX = p.x
    if (p.y < box.minY) box.minY = p.y
    if (p.x > box.maxX) box.maxX = p.x
    if (p.y > box.maxY) box.maxY = p.y
  }
  return box
}

/** A takeoff object's extent with its bulges flattened (a bulge can leave the vertices' box). */
function takeoffExtent(markup: PdfTakeoffMarkup): AreaBox {
  switch (markup.kind) {
    case 'measure-count':
      return extentOf(markup.geometry.points)
    case 'measure-polylength':
      return extentOf(flattenSegments(markup.geometry.points, false).flat())
    case 'measure-area':
    case 'measure-perimeter':
      return extentOf(markup.geometry.loops.flatMap((loop) => flattenLoop(loop)))
  }
}

/** Whether segment ab has a piece of positive length in `box` (Liang–Barsky). */
function segmentInBox(a: Point2, b: Point2, box: AreaBox): boolean {
  const dx = b.x - a.x
  const dy = b.y - a.y
  let low = 0
  let high = 1
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0
    const t = q / p
    if (p < 0) low = Math.max(low, t)
    else high = Math.min(high, t)
    return low <= high
  }
  if (
    !clip(-dx, a.x - box.minX) ||
    !clip(dx, box.maxX - a.x) ||
    !clip(-dy, a.y - box.minY) ||
    !clip(dy, box.maxY - a.y)
  )
    return false
  // A zero-length segment in the box is a point mark: inside.
  return high > low || (dx === 0 && dy === 0)
}

/** A markup's extent for the first test: a takeoff object's with its bulges flattened. */
const extentForTest = (markup: PdfMarkup): AreaBox =>
  isTakeoffMarkup(markup) ? takeoffExtent(markup) : markupExtent(markup)

function partInArea(markup: PdfMarkup, boxMm: AreaBox, extent: AreaBox): MarkupPartInArea {
  if (!boxesOverlap(extent, boxMm)) return OUTSIDE
  const degenerate = !(boxMm.maxX > boxMm.minX && boxMm.maxY > boxMm.minY)
  if (markup.kind === 'measure-length')
    return { inside: degenerate || segmentInBox(markup.geometry.a, markup.geometry.b, boxMm) }
  if (!isTakeoffMarkup(markup) || degenerate) return { inside: true }
  // An area wholly in the box: all of it, with no overlay.
  if (markup.kind === 'measure-area' && boxHolds(boxMm, extent))
    return { inside: true, share: 1, paper: paperMeasure(markup, 'total') }
  const rectangle: Point2[] = [
    { x: boxMm.minX, y: boxMm.minY },
    { x: boxMm.maxX, y: boxMm.minY },
    { x: boxMm.maxX, y: boxMm.maxY },
    { x: boxMm.minX, y: boxMm.maxY },
  ]
  // Every loop of a perimeter is drawn, so every loop is tested ('total').
  const part = splitByPolygon(markup, rectangle, 'total').parts.find((each) => each.zoneId !== null)
  if (!part || part.share <= 0) return { inside: false, share: 0 }
  return { inside: true, share: part.share, paper: part.paper }
}

/**
 * How much of `markup` lies in `boxMm` (page mm, the markup's page; see the file comment): whether
 * it does, and for a takeoff object its share and paper measure inside.
 */
export const markupPartInArea = (markup: PdfMarkup, boxMm: AreaBox): MarkupPartInArea =>
  partInArea(markup, boxMm, extentForTest(markup))

/** Whether `markup`'s geometry touches `boxMm` (page mm, its page; see the file comment). */
export const markupInArea = (markup: PdfMarkup, boxMm: AreaBox): boolean =>
  markupPartInArea(markup, boxMm).inside

/** A changed area as Compare saves it (`IssueCompareRegion`): its box on each revision. */
export interface ChangedArea {
  olderMm: AreaBox
  newerMm: AreaBox
}

/** A markup on a changed area, with the first area it touches. */
export interface ChangedAreaHit<R extends ChangedArea = ChangedArea> {
  markupId: string
  region: R
}

/**
 * The markups of `markups` on a changed area of `regions`, each with the first region (in order)
 * its geometry touches (`markupInArea`): on `side` `'newer'` against each region's `newerMm` (a
 * markup as shown on the new revision), on `'older'` against `olderMm` (a markup on the revision
 * Compare replaced, e.g. one that could not follow). The caller gives markups of the compared page
 * only. In `markups` order.
 */
export function markupsOnChangedAreas<R extends ChangedArea>(
  markups: readonly PdfMarkup[],
  regions: readonly R[],
  side: 'newer' | 'older',
): ChangedAreaHit<R>[] {
  if (!regions.length) return []
  const boxes = regions.map((region) => (side === 'newer' ? region.newerMm : region.olderMm))
  const out: ChangedAreaHit<R>[] = []
  for (const markup of markups) {
    // Each markup's extent once; boxes it misses cost nothing more.
    const extent = extentForTest(markup)
    const at = boxes.findIndex((box) => partInArea(markup, box, extent).inside)
    if (at >= 0) out.push({ markupId: markup.id, region: regions[at] })
  }
  return out
}
