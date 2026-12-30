/**
 * What drawn and typed marks share, and what a preview of a mark needs: vector art is normalized to
 * a box `SIGNATURE_ART_HEIGHT` art units high with coordinates rounded to two decimals, so its JSON
 * stays small and two marks compare by aspect alone. The dialog's list, the action bar's dropdown
 * and the tool draw a mark's preview as an inline `<svg>` from `markPreview`.
 */
import type { PdfVectorArt } from '../../model/stamp'
import type { PdfSignatureMark } from '../model'

/** The height of every vector art made here, art units; its width follows the ink's aspect. */
export const SIGNATURE_ART_HEIGHT = 100

/** A coordinate as saved: two decimals (a hundredth of a percent of the art's height). */
export const roundArt = (value: number): number => Math.round(value * 100) / 100

/** Width over height of art or of anything with a box. */
export const artAspect = (art: Readonly<{ width: number; height: number }>): number =>
  art.width / art.height

/** The coordinates held by art, over all its paths (capped by `PDF_VECTOR_ART_MAX_NUMBERS`). */
export function vectorArtNumbers(art: PdfVectorArt): number {
  const paths = art.paint === 'stroke' ? art.paths : art.shapes.flat()
  return paths.reduce((sum, path) => sum + path.length, 0)
}

/** One path as SVG commands, y turned down in a box `height` high. */
function svgPolyline(path: readonly number[], height: number, close: boolean): string {
  let d = ''
  for (let i = 0; i + 1 < path.length; i += 2)
    d += `${i === 0 ? 'M' : 'L'}${roundArt(path[i])} ${roundArt(height - path[i + 1])}`
  return close ? `${d}Z` : d
}

/**
 * The art as an SVG path `d` for a viewBox `0 0 width height` (y down).
 * - `stroke` art: open polylines, to be drawn with `fill="none"`, `stroke-width={art.strokeWidth}`
 *   and round caps and joins (a dot is a zero-length line, which a round cap draws as a disc).
 * - `fill` art: closed subpaths, to be filled with `fill-rule="nonzero"`. All shapes go in one
 *   path: the glyphs of a font wind the same way, so filling them together equals filling one over
 *   another.
 */
export function vectorArtSvgPath(art: PdfVectorArt): string {
  return art.paint === 'stroke'
    ? art.paths.map((path) => svgPolyline(path, art.height, false)).join('')
    : art.shapes
        .flat()
        .map((ring) => svgPolyline(ring, art.height, true))
        .join('')
}

/** What a preview of a mark draws: an inline SVG path or a picture. */
export type SignatureMarkPreview =
  | { kind: 'vector'; art: PdfVectorArt; d: string; viewBox: string }
  | { kind: 'image'; dataUrl: string; pixelWidth: number; pixelHeight: number }

/** The preview of a mark (`vectorArtSvgPath` says how a vector one is painted). */
export function markPreview(mark: PdfSignatureMark): SignatureMarkPreview {
  if (mark.kind === 'image')
    return {
      kind: 'image',
      dataUrl: `data:image/png;base64,${mark.png}`,
      pixelWidth: mark.pixelWidth,
      pixelHeight: mark.pixelHeight,
    }
  return {
    kind: 'vector',
    art: mark.art,
    d: vectorArtSvgPath(mark.art),
    viewBox: `0 0 ${mark.art.width} ${mark.art.height}`,
  }
}
