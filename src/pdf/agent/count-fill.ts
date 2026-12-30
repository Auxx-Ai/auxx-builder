/**
 * `create_measurement { rotate: 'align-to-fill', snapToFill }` (improvement log IL-79): each point
 * of a count turned to the solid filled shape under it (a column's poché), as Detect from drawing
 * turns a point placed in the app (`detectedRotation`: the shape's angle, a quarter turn more when
 * the condition's rectangle matches it the other way round), and with `snapToFill` moved to that
 * shape's center, also from a shape within `COUNT_FILL_SNAP_REACH_MM` of the point.
 *
 * The shapes are read from the page's linework (`../measure/detect-fill`), the same reading the
 * app's snapping and Detect use. Pure.
 */
import { PDF_SIZED_COUNT } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import { countFootprintOf, footprintMatch } from '../measure/count-footprint'
import { COUNT_ON_SHAPE_MM, COUNT_SHAPE_MAX_PAPER_MM } from '../measure/count-on-shape'
import { measurementTypeOf } from '../measure/chain'
import { filledOutlineAt } from '../measure/detect-fill'
import { type DetectLineworkIndex, outlineFootprint } from '../measure/detect-footprint'
import { scaleAt } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { detectedRotation } from '../tools/measure/count/count-placement'

/** With `snapToFill`, a filled shape this close to a point (paper mm, about 8.5 pt) takes it. */
export const COUNT_FILL_SNAP_REACH_MM = 3

export interface CountFillInput {
  document: PdfDocument
  pageId: string
  /** The count's condition (absent: the count's default). */
  typeId?: string
  index: DetectLineworkIndex
  /** Page mm. */
  points: readonly Point2[]
  /** Radians per point, or absent (0). */
  rotations?: readonly number[]
  rotate: boolean
  snap: boolean
}

export interface CountFillResult {
  points: Point2[]
  /** Radians per point. */
  rotations: number[]
  /** Points turned to their shape, moved to its center, and with no shape found (indexes). */
  aligned: number[]
  snapped: number[]
  noShape: number[]
}

/** The points and rotations of a count aligned to (and with `snap` moved onto) their filled shapes. */
export function alignCountToFills(input: CountFillInput): CountFillResult {
  const { document, pageId, index } = input
  const type = measurementTypeOf(document, { kind: 'measure-count', typeId: input.typeId ?? '' })
  const footprint = countFootprintOf(type)
  const result: CountFillResult = {
    points: [],
    rotations: [],
    aligned: [],
    snapped: [],
    noShape: [],
  }
  input.points.forEach((point, i) => {
    const rotation = input.rotations?.[i] ?? 0
    const scale = scaleAt(document, pageId, point)
    const ratio = scale && scale.ratio > 0 ? scale.ratio : null
    const found = filledOutlineAt(index, point, {
      maxSizeMm: ratio ? PDF_SIZED_COUNT.maxSizeMm / ratio : COUNT_SHAPE_MAX_PAPER_MM,
      reachMm: input.snap ? COUNT_FILL_SNAP_REACH_MM : COUNT_ON_SHAPE_MM,
      // A shape beside the point (not under it) is taken only at the condition's size.
      ...(footprint && ratio
        ? { accept: (outline) => !!footprintMatch(outlineFootprint(outline, ratio), footprint) }
        : {}),
    })
    if (!found) {
      result.noShape.push(i)
      result.points.push({ ...point })
      result.rotations.push(rotation)
      return
    }
    const { outline } = found
    if (input.snap) {
      result.points.push({ ...outline.center })
      result.snapped.push(i)
    } else result.points.push({ ...point })
    const turned =
      input.rotate && footprint && outline.shape === 'rectangular'
        ? detectedRotation(
            {
              center: outline.center,
              rotationRad: outline.rotationRad,
              footprint: outlineFootprint(outline, ratio ?? 1),
            },
            footprint,
          )
        : null
    if (turned !== null) result.aligned.push(i)
    result.rotations.push(turned ?? rotation)
  })
  return result
}
