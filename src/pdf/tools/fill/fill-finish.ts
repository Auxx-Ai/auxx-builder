/**
 * Fill area's Finish: the selection's mask turned into the regions of the markups to create. Pure,
 * page mm.
 *
 * 1. **Parts:** the mask's 4-connected parts, traced with their holes (`maskParts`).
 * 2. **Refine** (`refineFillParts`): each part's rings moved onto the drawing's lines
 *    (`refineOutline`; chords, Pen edges and boundaries keep their place), then to the walls'
 *    centerline or outside face (`measureToOffset`, F6). A part where a wall face found no wall
 *    counts toward the note (`measureToNote`). Without the page read for regions the traced rings
 *    are kept.
 * 3. **Holes**: annotation islands (an arrowhead, a callout's dot, a tag's box: `annotationIsland`)
 *    are filled first; other islands up to the maximum size are kept as holes with Columns as holes
 *    on, filled with it off (`holesOfPart`); larger islands stay holes.
 * 4. **Room names**: the text inside each part becomes its subject (`roomNameIn`).
 * 5. One region per part, or one for all with Merge (F9; parts side by side under the even-odd
 *    rule). A refined region that is not valid falls back to the traced one; a part that is not
 *    valid either is left out and counted.
 */
import type { Point2 } from '../../../geometry/vec2'
import {
  type FillMeasureTo,
  type FillOutlineSegment,
  type FillRefinedPart,
  type FillTracedPart,
  refineFillParts,
} from '../../drawing/fill-outline'
import { annotationIsland, type FillPartRings, holesOfParts } from '../../drawing/fill-holes'
import { pointsBox } from '../../drawing/region-raster'
import type { PageEdges } from '../../drawing/regions'
import { roomNameIn } from '../../drawing/room-names'
import type { TextPhrase } from '../../drawing/text-phrases'
import type { PdfMeasureAreaGeometry } from '../../model/measurement'

// Refining moved to the drawing modules with the rooms pass, which refines rooms too.
export {
  type FillRefineContext,
  type FillRefinedPart,
  type FillTracedPart,
  refineFillParts,
} from '../../drawing/fill-outline'

export interface FillFinishOptions {
  /** Columns as holes (F8). */
  columnsAsHoles: boolean
  /** The bar's maximum hole size, real mm². */
  maxHoleRealMm2: number
  /** Room names (F4). */
  roomNames: boolean
  /** One region of every part (F9). */
  merge: boolean
  measureTo: FillMeasureTo
}

/** What Finish reads of the page beside the map. */
export interface FillFinishPage {
  edges?: PageEdges
  skip?: ReadonlySet<number>
  /** The page's text phrases (room names, annotation islands). */
  phrases?: readonly TextPhrase[]
  /** The ends of the page's annotation lines (`FaceMap.marks`): annotation islands. */
  marks?: Float64Array
  /** Real mm per paper mm at a point, null: no scale. */
  ratioAt?: (p: Point2) => number | null
}

/** One region Finish makes. */
export interface FillFinishRegion {
  geometry: PdfMeasureAreaGeometry
  /** The room name read inside it (F4), or null. */
  name: string | null
  /** Its parts' outlines, page mm (the preview's outline of a room measured to the inside face). */
  fellBack: boolean
}

export interface FillFinishResult {
  regions: FillFinishRegion[]
  /** Parts left out: no valid region could be made of them. */
  invalid: number
  /** Parts measured to the inside face for want of a wall. */
  fellBack: number
  /** The status note (`measureToNote`), or null. */
  note: string | null
}

const centreOf = (ring: readonly Point2[]): Point2 => {
  const box = pointsBox(ring)
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
}

/** The traced parts of a mask over its grid (step 1), shared with the Paint bucket. */
export { fillMaskParts } from '../../drawing/face-pick'

/** Steps 2 to 5 for the parts of a mask (see the file comment). */
export function finishFillParts(
  traced: readonly FillTracedPart[],
  page: FillFinishPage,
  options: FillFinishOptions & { cellMm: number; keep: readonly FillOutlineSegment[] },
): FillFinishResult {
  const plain = traced.map((part) => ({
    outer: part.outer,
    inner: part.inner.filter((ring) => !annotationIsland(ring, page)),
  }))
  const refined = refineFillParts(plain, {
    ...(page.edges ? { edges: page.edges } : {}),
    ...(page.skip ? { skip: page.skip } : {}),
    ...(page.ratioAt ? { ratioAt: page.ratioAt } : {}),
    cellMm: options.cellMm,
    keep: options.keep,
    measureTo: options.measureTo,
  })
  const holeOptions = (ring: readonly Point2[]) => ({
    ratio: page.ratioAt?.(centreOf(ring)) ?? null,
    columnsAsHoles: options.columnsAsHoles,
    maxHoleRealMm2: options.maxHoleRealMm2,
  })
  const nameOf = (part: FillPartRings): string | null =>
    options.roomNames && page.phrases ? roomNameIn(part, { phrases: page.phrases }) : null
  // A part's region, refined, else as traced; null when neither is valid.
  const regionOf = (part: FillRefinedPart) => {
    for (const rings of [part, part.traced]) {
      if (rings.outer.length < 3) continue
      const result = holesOfParts([rings], holeOptions(rings.outer))
      if (!result.issues.length && result.geometry.loops.length) return { rings, result }
    }
    return null
  }
  let invalid = 0
  const valid: {
    part: FillRefinedPart
    rings: FillTracedPart
    geometry: PdfMeasureAreaGeometry
  }[] = []
  for (const part of refined.parts) {
    const region = regionOf(part)
    if (!region) invalid++
    else valid.push({ part, rings: region.rings, geometry: region.result.geometry })
  }
  let regions: FillFinishRegion[]
  if (options.merge && valid.length > 1) {
    // Rooms refined onto one line touch, which a region may not: then their traced outlines,
    // half a cell inside the lines, are merged instead.
    let rings = valid.map((item) => item.rings)
    let merged = holesOfParts(rings, holeOptions(rings[0].outer))
    if (merged.issues.length) {
      rings = valid.map((item) => item.part.traced)
      merged = holesOfParts(rings, holeOptions(rings[0].outer))
    }
    const names = [
      ...new Set(valid.map((item) => nameOf(item.rings)).filter((name) => name !== null)),
    ]
    regions = merged.issues.length
      ? valid.map((item) => ({
          geometry: item.geometry,
          name: nameOf(item.rings),
          fellBack: item.part.fellBack,
        }))
      : [
          {
            geometry: merged.geometry,
            name: names[0] ?? null,
            fellBack: valid.some((item) => item.part.fellBack),
          },
        ]
  } else
    regions = valid.map((item) => ({
      geometry: item.geometry,
      name: nameOf(item.rings),
      fellBack: item.part.fellBack,
    }))
  return { regions, invalid, fellBack: refined.fellBack, note: refined.note }
}
