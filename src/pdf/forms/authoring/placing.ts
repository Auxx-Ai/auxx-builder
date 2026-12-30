/**
 * Where a placed field goes (`FA-d`): a dragged rectangle, the closed box of linework around a
 * click (filled inset by `FORM_AUTHORING.boxInsetMm`), or the tool's default size at the click.
 * With the Text tool armed a small square box offers a checkbox instead. Pure; page mm (lower-left
 * origin, Y up).
 */
import { FORM_AUTHORING, type FormAuthoringTool } from '../../../config/form-authoring-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfFormBox } from '../../model/owned-form'
import { formToolIsMark } from './form-tools'

/** A straight piece of page linework, page mm. */
export interface FormLineworkSegment {
  a: Point2
  b: Point2
}

/** How far a closed box is looked for from the click, mm (each side). */
export const CLOSED_BOX_SEARCH_MM = 150
/** Segments this close to horizontal or vertical count as such, and ends this close meet, mm. */
const AXIS_TOLERANCE_MM = 0.3
/** The smallest side of a box a click fills, mm (below: hatch, text underlines). */
const MIN_BOX_SIDE_MM = 2

interface AxisLine {
  /** The fixed coordinate (y of a horizontal line, x of a vertical one). */
  at: number
  from: number
  to: number
}

function axisLines(segments: readonly FormLineworkSegment[]) {
  const horizontal: AxisLine[] = []
  const vertical: AxisLine[] = []
  for (const { a, b } of segments) {
    if (Math.abs(a.y - b.y) <= AXIS_TOLERANCE_MM && Math.abs(a.x - b.x) > AXIS_TOLERANCE_MM)
      horizontal.push({ at: (a.y + b.y) / 2, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) })
    else if (Math.abs(a.x - b.x) <= AXIS_TOLERANCE_MM && Math.abs(a.y - b.y) > AXIS_TOLERANCE_MM)
      vertical.push({ at: (a.x + b.x) / 2, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) })
  }
  return { horizontal, vertical }
}

/** Whether the lines at `at` cover `[from, to]` together (a ruled line split at its crossings). */
function covered(lines: readonly AxisLine[], at: number, from: number, to: number): boolean {
  const pieces = lines
    .filter((line) => Math.abs(line.at - at) <= AXIS_TOLERANCE_MM)
    .sort((p, q) => p.from - q.from)
  let reach = from
  for (const piece of pieces) {
    if (piece.from > reach + AXIS_TOLERANCE_MM) break
    reach = Math.max(reach, piece.to)
    if (reach >= to - AXIS_TOLERANCE_MM) return true
  }
  return reach >= to - AXIS_TOLERANCE_MM
}

/**
 * The smallest closed box of axis-aligned linework around `point`, or null: the nearest line above,
 * below, left and right of the point that pass it, whose four sides are drawn along their whole
 * length (pieces joined, as a ruled table splits its lines at the crossings).
 */
export function closedBoxAround(
  point: Point2,
  segments: readonly FormLineworkSegment[],
): PdfFormBox | null {
  const { horizontal, vertical } = axisLines(segments)
  const across = (line: AxisLine, value: number) =>
    line.from - AXIS_TOLERANCE_MM <= value && line.to + AXIS_TOLERANCE_MM >= value
  const below = horizontal.filter((line) => line.at < point.y && across(line, point.x))
  const above = horizontal.filter((line) => line.at > point.y && across(line, point.x))
  const left = vertical.filter((line) => line.at < point.x && across(line, point.y))
  const right = vertical.filter((line) => line.at > point.x && across(line, point.y))
  if (!below.length || !above.length || !left.length || !right.length) return null
  // Nearest first on every side; the first combination whose sides close is the box.
  const near = (lines: AxisLine[], value: number) =>
    [...new Set(lines.map((line) => line.at))].sort(
      (p, q) => Math.abs(p - value) - Math.abs(q - value),
    )
  const bottoms = near(below, point.y).slice(0, 4)
  const tops = near(above, point.y).slice(0, 4)
  const lefts = near(left, point.x).slice(0, 4)
  const rights = near(right, point.x).slice(0, 4)
  let best: PdfFormBox | null = null
  let bestArea = Infinity
  for (const minY of bottoms)
    for (const maxY of tops)
      for (const minX of lefts)
        for (const maxX of rights) {
          const area = (maxX - minX) * (maxY - minY)
          if (area >= bestArea) continue
          if (maxX - minX < MIN_BOX_SIDE_MM || maxY - minY < MIN_BOX_SIDE_MM) continue
          if (
            covered(horizontal, minY, minX, maxX) &&
            covered(horizontal, maxY, minX, maxX) &&
            covered(vertical, minX, minY, maxY) &&
            covered(vertical, maxX, minY, maxY)
          ) {
            best = { minX, minY, maxX, maxY }
            bestArea = area
          }
        }
  return best
}

/** `box` shrunk by `inset` on every side (FA23), never below a tenth of its size. */
export function insetBox(box: PdfFormBox, inset: number = FORM_AUTHORING.boxInsetMm): PdfFormBox {
  const dx = Math.min(inset, (box.maxX - box.minX) * 0.45)
  const dy = Math.min(inset, (box.maxY - box.minY) * 0.45)
  return { minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX - dx, maxY: box.maxY - dy }
}

/**
 * The tool's default box at a click (FA23): checkboxes and radio buttons centred on the click,
 * the other kinds with the click at their top-left corner, as Acrobat places a field.
 */
export function defaultBoxAt(tool: FormAuthoringTool, point: Point2): PdfFormBox {
  const { widthMm, heightMm } = FORM_AUTHORING.defaultSizeMm[tool]
  if (formToolIsMark(tool))
    return {
      minX: point.x - widthMm / 2,
      minY: point.y - heightMm / 2,
      maxX: point.x + widthMm / 2,
      maxY: point.y + heightMm / 2,
    }
  return { minX: point.x, minY: point.y - heightMm, maxX: point.x + widthMm, maxY: point.y }
}

/** The box of two dragged corners, or null when it has no area. */
export function boxFromDrag(a: Point2, b: Point2): PdfFormBox | null {
  const box = {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  }
  return box.maxX - box.minX > 0.5 && box.maxY - box.minY > 0.5 ? box : null
}

/** What a click places: the box it fills or the default one, and whether a checkbox is offered. */
export interface FormClickPlacement {
  box: PdfFormBox
  /** A closed box of the page is filled. */
  filled: boolean
  /** The Text tool on a small square box: a checkbox is offered instead (FA23, Space). */
  offersCheckbox: boolean
}

/** A square box under `checkboxOfferMaxMm` (sides within a fifth of each other). */
export function squareSmallBox(box: PdfFormBox): boolean {
  const width = box.maxX - box.minX
  const height = box.maxY - box.minY
  const side = Math.max(width, height)
  return side < FORM_AUTHORING.checkboxOfferMaxMm && Math.abs(width - height) <= side * 0.2
}

/**
 * Where a click of `tool` at `point` places its box, given the closed box around it (or null).
 * Checkboxes and radio buttons fill only a small square box, else they take their default size.
 */
export function clickPlacement(
  tool: FormAuthoringTool,
  point: Point2,
  closedBox: PdfFormBox | null,
): FormClickPlacement {
  // A checkbox or radio button fills only a small square box (a table cell would make it huge).
  if (closedBox && (!formToolIsMark(tool) || squareSmallBox(closedBox))) {
    const box = insetBox(closedBox)
    return { box, filled: true, offersCheckbox: tool === 'text' && squareSmallBox(closedBox) }
  }
  return { box: defaultBoxAt(tool, point), filled: false, offersCheckbox: false }
}
