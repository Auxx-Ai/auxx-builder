/**
 * The Slope arrow tool in Edit sketch, the session's own part, beside the Fold tool: two clicks,
 * tail then head, with the usual snaps. A session holds the area's arrows by field beside its
 * chains; Finish puts them on the geometry (`withSketchSurface`). Pure.
 */
import type { SketchPointInference, SketchSnapHold } from '../../../editor/sketch/sketch-inference'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfVaryingArrow } from '../../model/measurement'
import { ARROW_LEAST_RUN_MM, ARROW_TEXTS, type PdfVaryingArrowChange } from '../varying-arrow'

/** The Draw field's value of the Slope arrow tool. */
export const SKETCH_ARROW_MODE = 'slope-arrow'
/** The bar's choice of a field, where the area has several that vary. */
export const SKETCH_ARROW_FIELD = 'sketch-arrow-field'
/** The bar's fields of a drawn arrow (VF39); its value is `sketchArrowInput`. */
export const SKETCH_ARROW_VALUES = 'sketch-arrow-values'

/** Why the tool is off, on the Edit sketch tab. */
export const ARROW_NO_FIELD = 'Only an area with a field that can vary takes a slope arrow.'

/**
 * A press that travels past the click threshold and is released this near (CSS px) to the point it
 * placed is a sloppy click, and leaves that point; the same for the Fold tool.
 */
export const SKETCH_TOOL_CLICK_SLOP_PX = 8

/** The tool's prompts. */
export const ARROW_PROMPTS = Object.freeze({
  tail: 'Slope arrow: click its tail. Lines of the drawing snap.',
  head: 'Slope arrow: click its head; the value rises from tail to head. Lines of the drawing snap.',
  drawn: 'Slope arrow drawn. Type its values. Enter finishes the sketch.',
  clears:
    'Slope arrow drawn. Type its values. Enter finishes the sketch, which clears that field’s point values and any fold only it needed, in one undo step.',
  fields: 'Slope arrow: type its values. Enter finishes the sketch.',
})

/** A drawn arrow whose fields the bar shows (VF39). */
export interface PdfSketchArrowEdit {
  fieldId: string
  /** Counts up each time the fields should take the cursor, in Tail. */
  focus: number
  /** The end a click on a neighbouring object fills, from its row having the focus. */
  pick?: 'tail' | 'head'
}

/** What the bar's arrow fields send: a change of the arrow, or the session's own part. */
export type PdfSketchArrowInput =
  | PdfVaryingArrowChange
  | { pick: 'tail' | 'head' | null }
  | { remove: true }
  | { redraw: true }
  /** Enter in a row with nothing typed: as Enter on the sheet, it finishes the sketch. */
  | { finish: true }

/** The value `SKETCH_ARROW_VALUES` carries. */
export const sketchArrowInput = (input: PdfSketchArrowInput): string => JSON.stringify(input)

/** The input of a `SKETCH_ARROW_VALUES` value; null for anything else. */
export function readSketchArrowInput(value: unknown): PdfSketchArrowInput | null {
  if (typeof value !== 'string') return null
  try {
    const read: unknown = JSON.parse(value)
    return read && typeof read === 'object' ? (read as PdfSketchArrowInput) : null
  } catch {
    return null
  }
}

/** The arrow of `arrows` within `reach` of `point` (page mm), the nearest; null: none. */
export function sketchArrowAt(
  arrows: Readonly<Record<string, PdfVaryingArrow>> | undefined,
  point: Point2,
  reach: number,
): string | null {
  let found: string | null = null
  let nearest = reach
  for (const [id, { tail, head }] of Object.entries(arrows ?? {})) {
    const dx = head.x - tail.x
    const dy = head.y - tail.y
    const along = Math.max(
      0,
      Math.min(1, ((point.x - tail.x) * dx + (point.y - tail.y) * dy) / (dx * dx + dy * dy || 1)),
    )
    const away = Math.hypot(point.x - (tail.x + dx * along), point.y - (tail.y + dy * along))
    if (away <= nearest) {
      found = id
      nearest = away
    }
  }
  return found
}

/** The Slope arrow tool while it runs. */
export interface PdfSketchArrowTool {
  fieldId: string
  from: Point2 | null
  live: Point2 | null
  inference: SketchPointInference | null
  hold?: SketchSnapHold
  /** A press under way that became a drag: `placed` the tail, or came with it already `pressed`. */
  drag?: 'placed' | 'pressed'
}

export const newArrowTool = (fieldId: string): PdfSketchArrowTool => ({
  fieldId,
  from: null,
  live: null,
  inference: null,
})

/**
 * `arrows` with `fieldId`'s drawn from `tail` to `head`. Drawing again replaces it, keeping its values
 * as Design's does; a first arrow is blank until they are given (VF29). `{ error }`: too short.
 */
export function withSketchArrow(
  arrows: Readonly<Record<string, PdfVaryingArrow>> | undefined,
  fieldId: string,
  tail: Point2,
  head: Point2,
): { arrows: Record<string, PdfVaryingArrow> } | { error: string } {
  if (Math.hypot(head.x - tail.x, head.y - tail.y) < ARROW_LEAST_RUN_MM)
    return { error: ARROW_TEXTS.tooShort }
  return {
    arrows: {
      ...arrows,
      [fieldId]: {
        ...(arrows?.[fieldId] ?? { specify: 'values' as const }),
        tail: { x: tail.x, y: tail.y },
        head: { x: head.x, y: head.y },
      },
    },
  }
}

/** The strokes of an arrow in the session's preview, page mm: its shaft and the two sides of its head. */
export function sketchArrowStrokes(tail: Point2, head: Point2): Point2[][] {
  const run = Math.hypot(head.x - tail.x, head.y - tail.y)
  if (!(run > 0)) return []
  const size = Math.min(run / 4, 4)
  const along = { x: (tail.x - head.x) / run, y: (tail.y - head.y) / run }
  const side = (turn: 1 | -1): Point2 => ({
    x: head.x + size * (along.x * 0.87 - turn * along.y * 0.5),
    y: head.y + size * (along.y * 0.87 + turn * along.x * 0.5),
  })
  return [
    [tail, head],
    [side(1), head, side(-1)],
  ]
}

/** What the session's prompt says once an arrow is drawn; null: none new. */
export function sketchArrowNote(
  arrows: Readonly<Record<string, PdfVaryingArrow>> | undefined,
  saved: Readonly<Record<string, PdfVaryingArrow>> | undefined,
  points: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): string | null {
  const drawn = Object.keys(arrows ?? {}).filter((id) => !saved?.[id])
  if (!drawn.length) return null
  const clears = Object.values(points).some((values) =>
    drawn.some((id) => values[id] !== undefined),
  )
  return clears ? ARROW_PROMPTS.clears : ARROW_PROMPTS.drawn
}
