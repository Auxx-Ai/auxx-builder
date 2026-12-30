/**
 * A placed signature's vector art in page mm (`model/stamp.ts`, `PdfVectorArt`): what the batch
 * drawing and export read of it. The art's box is stretched over the stamp's turned box, so a
 * resized or turned signature keeps its look.
 *
 * - **Stroke art** (a drawn mark): open paths, drawn with round caps and joins. The stroke width
 *   follows the box's height, so it stays in proportion when the box keeps its aspect.
 * - **Fill art** (a typed mark): shapes, each a list of closed rings filled together by the nonzero
 *   winding rule, so a glyph's counters stay open.
 *
 * A signature that is a picture draws its file as a custom stamp does (`render/picture.ts`); as for
 * every stamp, picking and the halo follow the box, never the art (`drawing.ts`).
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfMarkupBox } from '../../model/markup'
import {
  type PdfSignatureMarkRole,
  type PdfVectorArt,
  SIGNATURE_DEFAULT_HEIGHT_MM,
} from '../../model/stamp'
import { boxToPage } from './box'

/** The color vector art is drawn in when the stamp's style has no stroke color. */
export const SIGNATURE_FALLBACK_COLOR = '#000000'

/**
 * A path whose points all coincide (a dot) gets its last point moved by this fraction of the stroke
 * width, so every renderer has a direction to put the round caps on. Far below what shows.
 */
const DOT_NUDGE_RATIO = 0.01

/** What vector art draws in a box, page mm. */
export interface SignatureArtDrawing {
  /** Open paths, each at least two points. */
  strokes: { points: Point2[]; widthMm: number }[]
  /** Shapes in drawing order: the closed rings of one are filled together (nonzero). */
  fills: Point2[][][]
}

/** The size a click places a mark at: its default height, the width by `aspect` (width ÷ height). */
export function signatureDefaultSizeMm(
  mark: PdfSignatureMarkRole,
  aspect: number,
): { widthMm: number; heightMm: number } {
  const heightMm = SIGNATURE_DEFAULT_HEIGHT_MM[mark]
  return { widthMm: heightMm * (aspect > 0 && Number.isFinite(aspect) ? aspect : 1), heightMm }
}

/** Width ÷ height of vector art. */
export const vectorArtAspect = (art: PdfVectorArt): number => art.width / art.height

/** The drawing of `art` stretched over `box`. */
export function signatureArtDrawing(box: PdfMarkupBox, art: PdfVectorArt): SignatureArtDrawing {
  const sx = box.widthMm / art.width
  const sy = box.heightMm / art.height
  // The art's origin is its lower-left corner, the box's its center.
  const points = (flat: readonly number[]): Point2[] => {
    const out: Point2[] = []
    for (let i = 0; i + 1 < flat.length; i += 2)
      out.push(
        boxToPage(box, {
          x: flat[i] * sx - box.widthMm / 2,
          y: flat[i + 1] * sy - box.heightMm / 2,
        }),
      )
    return out
  }
  if (art.paint === 'fill')
    return {
      strokes: [],
      fills: art.shapes
        .map((shape) => shape.map(points).filter((ring) => ring.length >= 3))
        .filter((shape) => shape.length > 0),
    }
  const widthMm = art.strokeWidth * sy
  const strokes: SignatureArtDrawing['strokes'] = []
  for (const flat of art.paths) {
    const path = points(flat)
    if (path.length < 2) continue
    const first = path[0]
    if (path.every((p) => p.x === first.x && p.y === first.y)) {
      const last = path[path.length - 1]
      path[path.length - 1] = { x: last.x + widthMm * DOT_NUDGE_RATIO, y: last.y }
    }
    strokes.push({ points: path, widthMm })
  }
  return { strokes, fills: [] }
}
