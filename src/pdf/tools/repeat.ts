/**
 * Repeat on the bar of a PDF drawing tool: on, the tool stays armed after each item it saves; off,
 * it ends after one. One mechanism for every tool: the tool host (`usePdfToolHost`, both the PDF
 * app's and the boards') shows the switch, takes its value and passes each step through
 * `repeatStep`; no reducer knows of it.
 *
 * - Off, a step that saved an item (`stepSavedItem`) and left the tool armed ends the tool.
 * - On, a step that saved an item and ended the tool (Text box, Snapshot, Fill area, a session's
 *   Finish) starts a fresh run instead (`begin`), unless Escape or Cancel ended it: those leave.
 *   A session's save on close (S6) already opens a fresh session and stays as it is.
 *
 * The defaults are today's (TF11): off where one item ended the tool, on for the rest. The value is
 * remembered per tool id for the app session, never saved.
 */
import { DRAWING_REPEAT_TOOLTIP } from '../../shell/ui/editor-action-status'
import type {
  PdfToolContext,
  PdfToolEvent,
  PdfToolStatusField,
  PdfToolStatusRow,
  PdfToolStep,
} from './common'

/** The bar switch's field (`TypedInput.field`); the host takes it, the tool never sees it. */
export const PDF_REPEAT_FIELD = 'tool.repeat'

/**
 * The tools with a Repeat switch and its default (TF11), by tool id. Not here, so without the
 * switch: Calibrate and ⇧ L (Dimension with text), whose one item is the run's whole purpose (a
 * scale; one dimension whose text opens), the one-off runs with ids of their own (Continue
 * Linear), and the tools out of the plan's scope (TF12: Edit sketch, Edit form, Stamp, Image,
 * Signature, Crop, Tag edges, Split …).
 */
export const PDF_TOOL_REPEAT_DEFAULTS: Readonly<Record<string, boolean>> = Object.freeze({
  // Markup shapes (Polygon is a sketch session).
  'pdf-pen': true,
  'pdf-highlighter': true,
  'pdf-cloud': true,
  'pdf-line': true,
  'pdf-arrow': true,
  'pdf-polyline': true,
  'pdf-polygon': true,
  'pdf-rectangle': true,
  'pdf-ellipse': true,
  // Text: the highlight stays; a box, a callout and a note end after one.
  'pdf-text-markup': true,
  'pdf-text-box': false,
  'pdf-callout': false,
  'pdf-note': false,
  // Measure.
  'pdf-measure-count': true,
  'pdf-measure': true,
  'pdf-measure-length': true,
  'pdf-measure-angle': true,
  'pdf-measure-radius': true,
  'pdf-measure-diameter': true,
  'pdf-measure-arc-length': true,
  'pdf-measure-polylength': true,
  'pdf-measure-area': true,
  'pdf-measure-perimeter': true,
  'pdf-fill-area': false,
  'pdf-draw-zone': true,
  // The rest.
  'pdf-link': true,
  'pdf-combine': true,
  'pdf-paint-bucket': true,
  'pdf-snapshot': false,
  'pdf-scale-region': false,
})

const remembered = new Map<string, boolean>()

/** Whether tool `id` repeats now: as last set this session, else its default; null: no switch. */
export function pdfToolRepeat(id: string): boolean | null {
  return remembered.get(id) ?? PDF_TOOL_REPEAT_DEFAULTS[id] ?? null
}

/** Sets tool `id`'s Repeat for the rest of the session; a tool without the switch is ignored. */
export function setPdfToolRepeat(id: string, on: boolean): void {
  if (id in PDF_TOOL_REPEAT_DEFAULTS) remembered.set(id, on)
}

/** Forgets every value set (tests). */
export function resetPdfToolRepeats(): void {
  remembered.clear()
}

/** Whether `step` saved an item (`PdfToolStep.saved`; absent: it commits, edits or mutates). */
export function stepSavedItem(step: PdfToolStep<unknown>): boolean {
  return step.saved ?? (!!step.commit?.length || !!step.edits?.length || !!step.mutation)
}

/** Events that end a run whatever Repeat says: the person leaves. */
const LEAVING: ReadonlySet<PdfToolEvent['type']> = new Set(['escape', 'cancel', 'finish'])

/**
 * `step` of a tool whose Repeat is `repeat` (null: the tool has no switch, the step stands), after
 * `event`: off, a saved item ends the tool; on, a run ended by its saved item starts again with
 * `begin(context)`.
 */
export function repeatStep<S>(
  tool: { begin(context: PdfToolContext): S },
  step: PdfToolStep<S>,
  event: PdfToolEvent,
  context: PdfToolContext,
  repeat: boolean | null,
): PdfToolStep<S> {
  if (repeat === null || !stepSavedItem(step)) return step
  if (!repeat) return step.done ? step : { ...step, done: true }
  if (!step.done || LEAVING.has(event.type)) return step
  return { ...step, done: false, state: tool.begin(context) }
}

/** The Repeat switch (TF11), as Align's and Trim's (`REPEAT_TOOLTIP`) with a drawing's words. */
export function repeatStatusField(on: boolean): PdfToolStatusField {
  return {
    kind: 'switch',
    field: PDF_REPEAT_FIELD,
    label: 'Repeat',
    tooltip: DRAWING_REPEAT_TOOLTIP,
    on,
    focus: true,
  }
}

/** `row` with the Repeat switch after its fields; null: the tool has none, `row` as it is. */
export function withRepeatSwitch(row: PdfToolStatusRow, repeat: boolean | null): PdfToolStatusRow {
  if (repeat === null) return row
  const field = repeatStatusField(repeat)
  return { ...row, row: { ...row.row, fields: [...(row.row?.fields ?? []), field] } }
}
