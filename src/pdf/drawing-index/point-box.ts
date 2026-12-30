import type { PdfBox, PdfPoint } from '../../integrations/pdf'
import { boxOfPoints, padBox } from '../drawing/frame'

/**
 * The box around `points`, grown by `pad` on every side. No points give an inverted box (infinite
 * minimums, negative-infinite maximums) that holds nothing.
 */
export const pointsBox = (points: Iterable<PdfPoint>, pad = 0): PdfBox =>
  padBox(
    boxOfPoints(points) ?? {
      minX: Number.POSITIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
    },
    pad,
  )
