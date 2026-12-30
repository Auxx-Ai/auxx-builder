/**
 * What a whole markup's transform marks are made from, apart from their drawing
 * (`./pdf-transform-marks`). Pure, in page mm.
 */
import type { TransformMarkInput, TransformMarks } from '../../editor/transform-marks'
import { extendedSegment } from '../../geometry/extended-segment'
import type { Point2 } from '../../geometry/vec2'

/** The role `pdfTransformMarkRoles` reports for a fixed reference's dashed extension. */
export const REFERENCE_EXTENSION_ROLE = 'reference-extension'

/** The roles `pdfTransformMarkRoles` reports for what `PdfTransformMarks` adds to the shared marks. */
export const MOVE_ORIGINALS_ROLE = 'originals'
export const MOVE_DIMENSION_ROLE = 'dimension'
export const START_DOT_ROLE = 'start'
/** The role of Trim/Extend's and Align's dashed result (ARX). */
export const MODIFY_RESULT_ROLE = 'result'

/**
 * Whether the overlay draws the filled square at a picked point: not where the tool's marks stand
 * there (the cross, the Start dot) and not beside Mirror's axis. PES-2's snap glyph stays.
 */
export const anchorSquareShown = (view: {
  marks: TransformMarkInput | null
  axis: readonly [Point2, Point2] | null
}): boolean => !view.marks && !view.axis

/** The first point of a line's marks, where the Start dot stands; null for other marks. */
export const lineMarkStart = (input: TransformMarkInput | null): Point2 | null =>
  input?.tool === 'line' ? input.from : null

/** `input` with the host's cursor as its pointer: the preview holds none (it comes from the overlay). */
export const transformMarkInputAt = (
  input: TransformMarkInput,
  pointer: Point2 | null,
): TransformMarkInput => (input.tool === 'line' ? input : { ...input, pointer })

/** The part of `start`–`end` on the page (lower-left origin, Y up); null where it misses the page. */
function segmentOnPage(
  start: Point2,
  end: Point2,
  size: { widthMm: number; heightMm: number },
): [Point2, Point2] | null {
  const dx = end.x - start.x,
    dy = end.y - start.y
  let from = 0,
    to = 1
  const within = (delta: number, room: number): boolean => {
    if (delta === 0) return room >= 0
    const t = room / delta
    if (delta < 0) from = Math.max(from, t)
    else to = Math.min(to, t)
    return from <= to
  }
  if (
    !within(-dx, start.x) ||
    !within(dx, size.widthMm - start.x) ||
    !within(-dy, start.y) ||
    !within(dy, size.heightMm - start.y)
  )
    return null
  const at = (t: number): Point2 => ({ x: start.x + dx * t, y: start.y + dy * t })
  return [at(from), at(to)]
}

/**
 * The dashed line a straight reference lies on. Its reach is the page's diagonal, which takes it to
 * the page's edges from anywhere on the page, and it stops there: pages are stacked, so a line
 * reaching further would cross onto the next sheet. Null for a segment without length or a line
 * that misses the page.
 */
export function pageReferenceExtension(
  reference: readonly [Point2, Point2],
  size: { widthMm: number; heightMm: number },
): [Point2, Point2] | null {
  const line = extendedSegment(reference[0], reference[1], Math.hypot(size.widthMm, size.heightMm))
  return line && segmentOnPage(line[0], line[1], size)
}

/**
 * What the marks draw, for the canvas's `data-pdf-transform-marks`: roles separated by a space, in
 * drawing order, such as `cross reference angle arc`, `originals pick-line dimension start` or
 * `result` (Trim/Extend's and Align's dashed result);
 * empty when nothing is drawn.
 */
export const pdfTransformMarkRoles = (
  marks: TransformMarks | null,
  extension: readonly [Point2, Point2] | null,
  extra: { originals?: boolean; dimension?: boolean; start?: boolean; result?: boolean } = {},
): string =>
  [
    ...(extra.originals ? [MOVE_ORIGINALS_ROLE] : []),
    ...(marks ? [...marks.crosses, ...marks.lines, ...marks.arcs].map((s) => s.role) : []),
    ...(extension ? [REFERENCE_EXTENSION_ROLE] : []),
    ...(extra.result ? [MODIFY_RESULT_ROLE] : []),
    ...(extra.dimension ? [MOVE_DIMENSION_ROLE] : []),
    ...(extra.start ? [START_DOT_ROLE] : []),
  ].join(' ')
