/**
 * A markup's fill pattern in an exported appearance stream: the hatch of `fillPatternGeometry`
 * (page mm, clipped to the outline by the even-odd rule, anchored at the page origin, H5) written
 * as vector lines in the pattern color, converted to the page's user space by `PageSpace` (crop and
 * media box origin, `UserUnit`; a page's `/Rotate` needs none). The lines lie inside `q … Q` with
 * the outline as an even-odd clip as well (`W* n`), so they stop at a curved outline (ellipse,
 * cloud) exactly where the fill does. All lines are one path, dots another (short round-capped
 * segments, as the page draws them). The state the stream sets before it applies (its `CA` the
 * fill's opacity); a pattern with more elements than the shared limit is a tint of its color at the
 * pattern's coverage (its own `ca`). Written after the fill and before the border.
 */
import { PDFName, PDFNumber, PDFOperator, type PDFContext, type PDFObject } from 'pdf-lib'
import type { Point2 } from '../../geometry/vec2'
import { penMm } from '../../units/paper'
import { fillPatternGeometry } from '../markups/geometry/fill-pattern'
import type { PdfFillPattern } from '../model/markup'
import type { PageSpace } from './page-space'

/** Constants of exported fill patterns. None changes saved data. */
export const FILL_PATTERN_EXPORT = Object.freeze({
  /** Pen of hatch lines, page mm (the page's and the builder's print hatch pen). */
  penMm: penMm('printHatch'),
  /** A dot is a segment this fraction of its diameter long, round caps making it a dot. */
  dotLengthFraction: 0.1,
  /**
   * Decimals of hatch coordinates, user-space units: a hundredth of a point keeps a hatch exact on
   * paper and the stream short (a hatch can hold thousands of segments).
   */
  decimals: 2,
})

const scale = 10 ** FILL_PATTERN_EXPORT.decimals
const fixed = (value: number) => PDFNumber.of(Math.round(value * scale) / scale)
const fine = (value: number) => PDFNumber.of(Math.round(value * 1e4) / 1e4)
type OperatorArg = Parameters<typeof PDFOperator.of>[1] extends (infer A)[] | undefined ? A : never
const op = (name: string, ...args: OperatorArg[]) => PDFOperator.of(name as never, args)

function rgb(hex: string): PDFNumber[] {
  const value = Number.parseInt(hex.slice(1, 7), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((c) => fine(c / 255))
}

/** Writes the even-odd clip of `rings` (closed polylines, page mm) in user space. */
export function ringPathOps(
  rings: readonly (readonly Point2[])[],
  space: PageSpace,
): PDFOperator[] {
  const ops: PDFOperator[] = []
  for (const ring of rings) {
    if (ring.length < 3) continue
    ring.forEach((point, index) => {
      const p = space.toUser(point)
      ops.push(op(index ? 'l' : 'm', fine(p.x), fine(p.y)))
    })
    ops.push(op('h'))
  }
  return ops
}

export interface FillPatternOpsInput {
  /** Every loop of the shape, page mm, filled even-odd (holes stay open). */
  rings: readonly (readonly Point2[])[]
  pattern: PdfFillPattern | undefined
  /** The markup's fill opacity (the tint's `ca` is this times the coverage). */
  opacity: number
  /**
   * The outline as path operators in user space (no painting operator), clipped by the even-odd
   * rule; absent: `rings` as polylines. A curved outline (an ellipse's Béziers) goes here.
   */
  clipPath?: PDFOperator[]
  /** Multiply blend (highlighters), for the tint's own state. */
  multiply?: boolean
  /** The tint state's resource name (unique within the stream); default `GSP`. */
  stateName?: string
}

/**
 * The operators that draw `input.pattern` over its outline, and the opacity state the tint needs
 * (`input.stateName`, to add to the stream's `/ExtGState`); none when there is nothing to draw.
 */
export function fillPatternOps(
  context: PDFContext,
  input: FillPatternOpsInput,
  space: PageSpace,
): { ops: PDFOperator[]; extGState?: Record<string, PDFObject> } {
  const { pattern, rings, opacity } = input
  if (!pattern || !(opacity > 0)) return { ops: [] }
  const geometry = fillPatternGeometry(rings, pattern)
  if (geometry.kind === 'none') return { ops: [] }
  const outline = ringPathOps(rings, space)
  if (!outline.length) return { ops: [] }
  const clip = input.clipPath?.length ? input.clipPath : outline
  if (geometry.kind === 'tint') {
    const alpha = Math.round(opacity * geometry.coverage * 1e4) / 1e4
    const state = context.register(
      context.obj({
        Type: 'ExtGState',
        CA: alpha,
        ca: alpha,
        ...(input.multiply ? { BM: 'Multiply' } : {}),
      }),
    )
    const name = input.stateName ?? 'GSP'
    return {
      ops: [
        op('q'),
        op('gs', PDFName.of(name)),
        op('rg', ...rgb(pattern.color)),
        ...clip,
        op('f*'),
        op('Q'),
      ],
      extGState: { [name]: state },
    }
  }
  const u = space.unitsPerMm
  const ops: PDFOperator[] = [op('q'), ...clip, op('W*'), op('n'), op('RG', ...rgb(pattern.color))]
  const segment = (a: Point2, b: Point2) => {
    const p = space.toUser(a)
    const q = space.toUser(b)
    ops.push(op('m', fixed(p.x), fixed(p.y)), op('l', fixed(q.x), fixed(q.y)))
  }
  if (geometry.pairs.length) {
    ops.push(
      op('w', fine(FILL_PATTERN_EXPORT.penMm * u)),
      op('J', PDFNumber.of(0)),
      op('d', context.obj([]), PDFNumber.of(0)),
    )
    for (let i = 0; i + 1 < geometry.pairs.length; i += 2)
      segment(geometry.pairs[i], geometry.pairs[i + 1])
    ops.push(op('S'))
  }
  if (geometry.dots.length) {
    const half = geometry.dotRadiusMm * FILL_PATTERN_EXPORT.dotLengthFraction
    ops.push(
      op('w', fine(2 * geometry.dotRadiusMm * u)),
      op('J', PDFNumber.of(1)),
      op('d', context.obj([]), PDFNumber.of(0)),
    )
    for (const c of geometry.dots) segment({ x: c.x - half, y: c.y }, { x: c.x + half, y: c.y })
    ops.push(op('S'))
  }
  ops.push(op('Q'))
  return { ops }
}
