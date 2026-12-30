/**
 * The edit tools across the sheets of one stitched plan: an edit is given in the page mm of one
 * sheet (the pressed one for a drag, the active one for a tool) and reaches every other sheet of
 * the plan through the grid: `T_P = (P.toPage ∘ A.toGrid) ∘ T ∘ (A.toPage ∘ P.toGrid)`. Fits are
 * similarities, so a move, turn, uniform scale or mirror stays one on each page, whatever turn or
 * scale lies between the sheets.
 */
import { compose, type Transform2D } from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import { transformedMarkup } from '../commands/markups'
import type { PdfMarkup } from '../model/markup'
import type { SeamCell, SeamFrame } from '../takeoff/seam-cut'

/** The stitched plan an edit runs in, and the page whose mm its points and delta are in. */
export interface MarkupModifyStitch {
  frame: SeamFrame
  pageId: string
}

/** The plan's cell on `pageId`: the active one where it is on that page, else the first. */
export function seamCellOfPage(frame: SeamFrame, pageId: string): SeamCell | null {
  const cells = frame.cells.filter((cell) => cell.pageId === pageId)
  return cells.find((cell) => cell.key === frame.activeKey) ?? cells[0] ?? null
}

/** A tool session's stitch: the frame, read in the active sheet's page mm. Null without one. */
export function activeSheetStitch(frame: SeamFrame | null): MarkupModifyStitch | null {
  const active = frame?.cells.find((cell) => cell.key === frame.activeKey)
  return frame && active ? { frame, pageId: active.pageId } : null
}

/** Basis length, mm: large enough that a grid far from the origin keeps the terms' digits. */
const BASIS_MM = 1000

/** The affine map `map` is, read from three points (exact for a fit, a similarity). */
export function affineOfMap(map: (point: Point2) => Point2): Transform2D {
  const o = map({ x: 0, y: 0 })
  const ex = map({ x: BASIS_MM, y: 0 })
  const ey = map({ x: 0, y: BASIS_MM })
  return {
    a: (ex.x - o.x) / BASIS_MM,
    b: (ex.y - o.y) / BASIS_MM,
    c: (ey.x - o.x) / BASIS_MM,
    d: (ey.y - o.y) / BASIS_MM,
    tx: o.x,
    ty: o.y,
  }
}

/** Page mm of `from` to page mm of `to` through the grid; null: a page outside the plan. */
export function seamPageToPage(frame: SeamFrame, from: string, to: string): Transform2D | null {
  const source = seamCellOfPage(frame, from)
  const target = seamCellOfPage(frame, to)
  if (!source || !target) return null
  return compose(affineOfMap(source.toGrid), affineOfMap(target.toPage))
}

const TERM_TOLERANCE = 1e-12
const near = (value: number, to: number) =>
  Math.abs(value - to) <= TERM_TOLERANCE * Math.max(1, Math.abs(to))
const snapTerm = (value: number) => [0, 1, -1].find((exact) => near(value, exact)) ?? value

/**
 * The rounding of a composition taken off the linear terms, so a move stays a translation and a
 * scale stays `scaleAbout`'s shape (`scaleOf`), as the markup transforms read them.
 */
function tidy(t: Transform2D): Transform2D {
  const a = snapTerm(t.a)
  const b = snapTerm(t.b)
  const c = snapTerm(t.c)
  let d = snapTerm(t.d)
  if (b === 0 && c === 0 && near(d, a)) d = a
  return { a, b, c, d, tx: t.tx, ty: t.ty }
}

/**
 * `transform`, given in the page mm of `framePageId`, as page `pageId` takes it; null: a page outside
 * the plan. The frame page's own is `transform` itself.
 */
export function seamPageTransform(
  frame: SeamFrame,
  framePageId: string,
  pageId: string,
  transform: Transform2D,
): Transform2D | null {
  if (pageId === framePageId) return transform
  const into = seamPageToPage(frame, pageId, framePageId)
  const back = seamPageToPage(frame, framePageId, pageId)
  if (!into || !back) return null
  return tidy(compose(compose(into, transform), back))
}

/**
 * Previewed markups as a pane draws them: on their own page where it is shown, else, for a sheet of
 * the plan drawn around the shown one (Single page), carried onto the shown sheet's page through the
 * grid, so a moved piece on a neighbour shows where it will land. A markup on neither is left out.
 */
export function stitchPreviewOnShown(
  markups: readonly PdfMarkup[],
  frame: SeamFrame | null,
  shown: (pageId: string) => boolean,
): PdfMarkup[] {
  if (!frame) return [...markups]
  const active = frame.cells.find((cell) => cell.key === frame.activeKey)
  const host = active && shown(active.pageId) ? active.pageId : null
  return markups.flatMap((markup) => {
    if (shown(markup.pageId) || !host) return [markup]
    const carry = seamPageToPage(frame, markup.pageId, host)
    if (!carry) return [markup]
    try {
      return [{ ...transformedMarkup(markup, tidy(carry)), pageId: host }]
    } catch {
      return []
    }
  })
}
