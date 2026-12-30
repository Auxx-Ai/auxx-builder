/**
 * Paper geometry of a takeoff package on a PDF page. A package point is paper inches from the
 * top-left corner of the page as the source program shows it, y down
 * (`src/import/takeoff-package.ts`); a PDF markup point is page millimetres from the lower-left
 * corner of the unrotated page, y up (`src/pdf/model/document.ts`). The page as shown (its
 * `/Rotate` applied) is the frame both agree on:
 *
 *   paper inches → shown mm (× 25.4 × `scale`, from the top-left) → page mm (`shownMmToPageMm`).
 *
 * `scale` is 1 when the PDF page shows at the package's paper size. When it does not (a drawing
 * reissued at another size), the geometry is scaled uniformly from the top-left corner by the
 * smaller of the two ratios, so it stays on the page; the page's calibration is divided by the same
 * factor so real values do not change (`calibrationRatio`). Pure.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PkgPage, PkgPoint } from '../../../import/takeoff-package'
import { shownMmToPageMm, shownSizeMm } from '../../../integrations/pdf/page-geometry'
import { MM_PER_INCH } from '../../../units/length'
import type { PdfPageRotation } from '../../model/document'

/** A PDF page's geometry: its unrotated size in mm and its `/Rotate`. */
export interface TakeoffPageGeometry {
  widthMm: number
  heightMm: number
  rotation: PdfPageRotation
}

/** Aspect ratios further apart than this (relative) are reported (`TakeoffPageTransform.aspectOff`). */
export const TAKEOFF_ASPECT_TOLERANCE = 0.01
/** Sizes closer than this (relative) are the same size: no scaling. */
const SAME_SIZE = 1e-4

/** How a package page lands on a PDF page. */
export interface TakeoffPageTransform {
  /** The PDF page geometry. */
  page: TakeoffPageGeometry
  /** Shown mm per paper mm of the package (1: the same size). */
  scale: number
  /** The shown page's aspect differs from the package page's by more than 1%. */
  aspectOff: boolean
  /** A paper point in page mm. */
  point: (point: PkgPoint) => Point2
  /** A direction in the package's paper frame (radians, y down) as a page-mm angle in [0, 2π). */
  angle: (radians: number, at: PkgPoint) => number
  /** A paper length (inches) in shown mm. */
  length: (inches: number) => number
}

const TURN = 2 * Math.PI

/** The transform of package page `pkgPage` onto a PDF page of `page`'s geometry. */
export function takeoffPageTransform(
  pkgPage: Pick<PkgPage, 'sizeIn'>,
  page: TakeoffPageGeometry,
): TakeoffPageTransform {
  const shown = shownSizeMm(page, page.rotation)
  const paperW = pkgPage.sizeIn.width * MM_PER_INCH
  const paperH = pkgPage.sizeIn.height * MM_PER_INCH
  const kx = shown.widthMm / paperW
  const ky = shown.heightMm / paperH
  let scale = Math.min(kx, ky)
  if (Math.abs(kx - 1) < SAME_SIZE && Math.abs(ky - 1) < SAME_SIZE) scale = 1
  const aspectOff = Math.abs(kx / ky - 1) > TAKEOFF_ASPECT_TOLERANCE
  const point = ([x, y]: PkgPoint): Point2 =>
    shownMmToPageMm(page, page.rotation, {
      x: x * MM_PER_INCH * scale,
      y: y * MM_PER_INCH * scale,
    })
  const angle = (radians: number, at: PkgPoint): number => {
    const a = point(at)
    const b = point([at[0] + Math.cos(radians), at[1] + Math.sin(radians)])
    const turned = Math.atan2(b.y - a.y, b.x - a.x)
    const normal = ((turned % TURN) + TURN) % TURN
    return normal >= TURN - 1e-12 ? 0 : normal
  }
  return {
    page,
    scale,
    aspectOff,
    point,
    angle,
    length: (inches) => inches * MM_PER_INCH * scale,
  }
}

/**
 * A page calibration's ratio (real mm per paper mm) for a package page's `realPerPaper` on a page
 * scaled by `scale`: paper drawn `scale` times larger reads as the same real length.
 */
export const calibrationRatio = (realPerPaper: number, scale: number): number =>
  realPerPaper / scale
