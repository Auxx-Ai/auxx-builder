/**
 * Records mapped from an earlier revision of a sheet onto a later one (markups mapped at read
 * time): through a similarity from the earlier page's mm to the later page's. Pure; new objects.
 *
 * - **Markups** move, turn and scale as Move/Rotate/Scale move them (`transformedMarkup`); their
 *   page is the later one. A measurement's own scale (`ownScale`) is divided by the scale, so its
 *   value stays.
 * - **Groups** take the later page and turn with the transform.
 * - **Calibrations** map their outline and picked points, and their ratio (real mm per paper mm)
 *   is divided by the scale: a drawing printed larger has fewer real mm per paper mm.
 * - An Auto-setup mark keyed to the earlier page is keyed to the later one
 *   (`withAutoSetupMarkOnPage`).
 */
import type { Transform2D } from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import { similarityAffine } from '../compare/alignment'
import { transformedMarkup } from '../commands/markups'
import { withAutoSetupMarkOnPage } from '../model/auto-setup-mark'
import type { PdfCalibration, PdfCalibrationSource } from '../model/calibration'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import { applySimilarity, type PdfSimilarityTransform } from '../model/page-alignment'

/** A similarity as the markup transform (`transformedMarkup`'s). */
export function similarityTransform2D(transform: PdfSimilarityTransform): Transform2D {
  const [a, b, c, d, tx, ty] = similarityAffine(transform)
  return { a, b, c, d, tx, ty }
}

const turned = (degrees: number, by: number) => {
  const value = (((degrees + by) % 360) + 360) % 360
  return value >= 360 ? 0 : value
}

const mappedSource = (
  source: PdfCalibrationSource,
  map: (point: Point2) => Point2,
): PdfCalibrationSource =>
  source.kind === 'points' ? { ...source, a: map(source.a), b: map(source.b) } : source

/** `markup` on `pageId`, through `transform` from its own page's mm. */
export function mappedMarkup(
  markup: PdfMarkup,
  transform: PdfSimilarityTransform,
  pageId: string,
): PdfMarkup {
  const next = transformedMarkup(markup, similarityTransform2D(transform))
  const own = (next as { ownScale?: { ratio: number; source: PdfCalibrationSource } }).ownScale
  if (own) {
    const map = (point: Point2) => applySimilarity(transform, point)
    ;(next as { ownScale?: unknown }).ownScale = {
      ...own,
      ratio: own.ratio / transform.scale,
      source: mappedSource(own.source, map),
    }
  }
  return withAutoSetupMarkOnPage({ ...next, pageId }, markup.pageId, pageId)
}

/** `group` on `pageId`, turned with `transform`. */
export function mappedGroup(
  group: PdfMarkupGroup,
  transform: PdfSimilarityTransform,
  pageId: string,
): PdfMarkupGroup {
  return { ...group, pageId, rotationDeg: turned(group.rotationDeg, transform.rotationDeg) }
}

/** `calibration` on `pageId`: outline and points mapped, the ratio divided by the scale. */
export function mappedCalibration(
  calibration: PdfCalibration,
  transform: PdfSimilarityTransform,
  pageId: string,
): PdfCalibration {
  const map = (point: Point2) => applySimilarity(transform, point)
  const next: PdfCalibration = {
    ...calibration,
    pageId,
    region: calibration.region
      ? { ...calibration.region, outline: calibration.region.outline.map(map) }
      : null,
    ratio: calibration.ratio / transform.scale,
    source: mappedSource(calibration.source, map),
  }
  return withAutoSetupMarkOnPage(next, calibration.pageId, pageId)
}
