/**
 * Fill area's holes at Finish ("Finish" step 2): a filled part comes as the rings its cell mask was
 * traced into, an outer loop and the inner loops of the islands the flood left out (columns,
 * shafts). Islands up to the bar's maximum real size are kept as holes with Columns as holes on and
 * filled (dropped) with it off; larger islands always stay holes, as the flood leaves them out.
 * Without a scale the real size cannot be read and every island stays a hole: a shaft is never
 * filled by guess.
 *
 * The result is an Area's region (`PdfMeasureAreaGeometry`, A5): loops whose nesting is derived by
 * the even-odd rule, so the order and the winding do not matter. Every hole is plain: it holds no
 * value of a holes field, so it takes its family's defaults. Pure, page mm.
 */
import { PDF_FILL_ROOMS } from '../../config/pdf-fill-rooms-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../model/measurement'
import { regionIssues } from '../model/region'
import { pointsBox, ringArea, ringHolds } from './region-raster'
import type { TextPhrase } from './text-phrases'

/** A filled part as traced: its outer ring and the rings of the islands inside it (page mm). */
export interface FillPartRings {
  outer: readonly Point2[]
  inner: readonly (readonly Point2[])[]
}

export interface FillHolesOptions {
  /** Real mm per paper mm at the part (the page's or region's scale); null: no scale. */
  ratio: number | null
  /** Columns as holes (the bar's switch): small islands kept as holes (true) or filled (false). */
  columnsAsHoles: boolean
  /** The bar's maximum size, real mm²; default `PDF_FILL_ROOMS.maxColumnHoleRealMm2` (1 m²). */
  maxHoleRealMm2?: number
}

/** What became of one island of a part. */
export interface FillIsland {
  /** Index into the part's `inner`. */
  inner: number
  /** Its area on paper, page mm². */
  areaMm2: number
  /** Its real area, mm², or null without a scale. */
  realAreaMm2: number | null
  /** At most the maximum size (a column); false when larger or when no scale reads it. */
  small: boolean
  /** Kept as a hole (its loop index in `loops`), or null when filled. */
  loop: number | null
}

export interface FillHolesResult {
  /** The Area's geometry: its `loops`. */
  geometry: PdfMeasureAreaGeometry
  islands: FillIsland[]
  /** Islands filled (Columns as holes off, or noise below `PDF_FILL_ROOMS.minIslandMm2`). */
  filled: number
  /** The region's problems (`regionIssues`); empty when the loops make a valid Area. */
  issues: string[]
}

const vertices = (ring: readonly Point2[]): PdfMeasureVertex[] =>
  ring.map((p) => ({ x: p.x, y: p.y }))

/** The islands of one part decided, as `holesOfParts` does for several. */
export function holesOfPart(part: FillPartRings, options: FillHolesOptions): FillHolesResult {
  return holesOfParts([part], options)
}

/**
 * The holes of `parts` decided and their loops joined into one Area's region (one part: one room;
 * several: Merge, F9, the parts' loops side by side under the even-odd rule). Outer rings with
 * fewer than three points or no area are left out.
 */
export function holesOfParts(
  parts: readonly FillPartRings[],
  options: FillHolesOptions,
): FillHolesResult {
  const max = options.maxHoleRealMm2 ?? PDF_FILL_ROOMS.maxColumnHoleRealMm2
  const ratio = options.ratio && options.ratio > 0 ? options.ratio : null
  const loops: PdfMeasureVertex[][] = []
  const islands: FillIsland[] = []
  let filled = 0
  for (const part of parts) {
    if (part.outer.length < 3 || Math.abs(ringArea(part.outer)) <= 0) continue
    loops.push(vertices(part.outer))
    part.inner.forEach((ring, inner) => {
      const areaMm2 = ring.length >= 3 ? Math.abs(ringArea(ring)) : 0
      const realAreaMm2 = ratio ? areaMm2 * ratio * ratio : null
      const small = realAreaMm2 !== null && realAreaMm2 <= max
      const noise = areaMm2 < PDF_FILL_ROOMS.minIslandMm2
      const keep = !noise && (!small || options.columnsAsHoles)
      if (!keep) filled += 1
      const loop = keep ? loops.length : null
      if (keep) loops.push(vertices(ring))
      islands.push({
        inner,
        areaMm2,
        realAreaMm2,
        small,
        loop,
      })
    })
  }
  const geometry: PdfMeasureAreaGeometry = { loops }
  return { geometry, islands, filled, issues: regionIssues(geometry.loops) }
}

/**
 * Whether an island is annotation rather than a hole: a tag's or a callout's box around its text,
 * or an island smaller than `PDF_FILL_ROOMS.annotationIslandMm2` on paper that an annotation line
 * ends at (an arrowhead, a callout's dot). Such islands are filled, whatever Columns as holes says.
 * A box much roomier than the text in it is a labeled shaft, elevator or stair ("SHAFT", "STAIR
 * 1"), and no annotation.
 */
export function annotationIsland(
  ring: readonly Point2[],
  page: { phrases?: readonly TextPhrase[]; marks?: Float64Array },
): boolean {
  if (ring.length < 3) return true
  const box = pointsBox(ring)
  const across = Math.min(box.maxX - box.minX, box.maxY - box.minY)
  const area = Math.abs(ringArea(ring))
  let textArea = 0
  for (const { box: text } of page.phrases ?? []) {
    const middle = { x: (text.minX + text.maxX) / 2, y: (text.minY + text.maxY) / 2 }
    if (
      middle.x < box.minX ||
      middle.x > box.maxX ||
      middle.y < box.minY ||
      middle.y > box.maxY ||
      !ringHolds(ring, middle)
    )
      continue
    const width = text.maxX - text.minX
    const height = text.maxY - text.minY
    if (across <= Math.min(width, height) * PDF_FILL_ROOMS.annotationTextHeights) return true
    textArea += width * height
  }
  if (textArea > 0 && textArea >= area * PDF_FILL_ROOMS.annotationTextShare) return true
  if (area >= PDF_FILL_ROOMS.annotationIslandMm2) return false
  const reach = PDF_FILL_ROOMS.annotationReachMm
  const marks = page.marks ?? new Float64Array()
  for (let i = 0; i < marks.length; i += 2)
    if (
      marks[i] >= box.minX - reach &&
      marks[i] <= box.maxX + reach &&
      marks[i + 1] >= box.minY - reach &&
      marks[i + 1] <= box.maxY + reach
    )
      return true
  return false
}
