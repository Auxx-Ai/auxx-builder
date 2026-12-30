/**
 * The modify chords and menus while a PDF sketch session runs, as the builder's
 * `sketchSessionHandlers`: MV, CO, AR, RO, RE, MM, DM, AL, TR, SP and OF start the session's own
 * tool, sent to the running tool as its Modify field. The session never ends for them (before AR-2
 * they started the markup modify tools, which ended the session and dropped an invalid sketch).
 *
 * The Draw keys (L, R, C, A, E, K, V and `DI`) set the bar's Draw field the same way
 * (`sketchModeEvent`), and `SN` runs the session's Simplify (`sketchSimplifyEvent`).
 */
import {
  isPdfSketchModifyTool,
  type PdfSketchMode,
  SKETCH_MODE_FIELD,
  SKETCH_MODIFY_FIELD,
} from '../measure/sketch'
import type { SKETCH_ARROW_MODE } from '../measure/sketch/arrow-tool'
import type { SKETCH_FOLD_MODE } from '../measure/sketch/fold-tool'
import { SKETCH_SIMPLIFY_FIELD } from '../measure/sketch/sketch-simplify'
import type { PdfToolEvent } from '../tools/common'

/** The event that starts `tool` in a running sketch session; null for a tool it does not have. */
export function sketchModifyEvent(tool: string): PdfToolEvent | null {
  return isPdfSketchModifyTool(tool)
    ? { type: 'typed', input: { field: SKETCH_MODIFY_FIELD, value: tool } }
    : null
}

/** The event that switches a running sketch session's Draw field to `mode` (a bar key, `DI`). */
export function sketchModeEvent(
  mode: PdfSketchMode | typeof SKETCH_FOLD_MODE | typeof SKETCH_ARROW_MODE,
): PdfToolEvent {
  return { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: mode } }
}

/**
 * The event that runs a sketch session's Simplify (`SN`, the Edit menu): its bar field; a special
 * tool's value (`pdfSketchSimplifyValue`) runs that tool.
 */
export const sketchSimplifyEvent = (value = 'run'): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_SIMPLIFY_FIELD, value },
})
