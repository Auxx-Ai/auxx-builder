/**
 * What the running hosted tool is, read from the tool host of this render: the sketch session (Edit
 * sketch, Fill area, a measure's or Draw zone's sketch run), Select text, Edit form, the measure
 * tools, the snap host's activity and the pane's tool cursor. Plain functions of the render's
 * values; each is the root's expression as it was, so the root reads them where it read the
 * expressions (the busy predicates of effects-review.md §3).
 */
import type { PdfModifyState } from '../../../../edit/modify-store'
import { markupModifyCursor } from '../../../../edit/modify-cursor'
import {
  PDF_EDIT_FORM_TOOL_ID,
  type EditFormState,
} from '../../../../forms/authoring/edit-form-tool'
import { SKETCH_ARROW_MODE } from '../../../../measure/sketch/arrow-tool'
import { SKETCH_FOLD_MODE } from '../../../../measure/sketch/fold-tool'
import {
  editSketchPageGone,
  type EditSketchState,
  PDF_EDIT_SKETCH_TOOL_ID,
  pdfSketchIdle,
  pdfSketchLineRuns,
  type PdfSketchState,
  pdfSketchSteps,
} from '../../../../measure/sketch'
import { pdfSketchFollowing } from '../../../../measure/sketch/sketch-grip-move'
import type { PdfDocument } from '../../../../model/document'
import { NO_TOOL_STEPS, type PdfHostedTool, type PdfToolSteps } from '../../../../tools/common'
import { fillAreaSteps, type FillAreaState, PDF_FILL_AREA_TOOL_ID } from '../../../../tools/fill'
import { PDF_HIDE_SIMILAR_TOOL_ID } from '../../../../tools/hide-similar/hide-similar-tool'
import { PDF_INSPECT_TOOL_ID } from '../../../../tools/inspect/inspect-tool'
import { PDF_SELECT_TEXT_TOOL_ID, type PdfSelectTextToolState } from '../../../../tools/text'
import { painterCursor } from '../../../../../ui/tool-cursor'
import { formSessionRests } from '../../../form-session-wiring'

/** The parts of the tool host these read (`usePdfToolHost`'s result). */
export interface ToolHostView {
  readonly toolId: string | null
  readonly state: unknown
  readonly steps?: PdfToolSteps
}

const hasMachine = (sketch: unknown): sketch is PdfSketchState =>
  typeof sketch === 'object' && sketch !== null && 'machine' in sketch

/**
 * The sketch session of the running tool. While Edit sketch runs, or a tool drawing in a sketch
 * session (Area, Perimeter, Draw zone and Polygon and Linear), ⌘/Ctrl Z, ⇧ ⌘/Ctrl Z and Delete act
 * on the sketch (its own undo), the modify chords and menus start the session's own tools and
 * ⌘/Ctrl Enter finishes it. Draw zone holds its session in `inner`. (The shape tools keep a
 * sketch-engine `sketch` too; only a PDF sketch session has a machine.) Fill area is a sketch
 * session too: its own undo, ⌘/Ctrl Enter Finish.
 */
export function sketchSessionOf(
  host: ToolHostView,
  activeDocument: PdfDocument | null | undefined,
) {
  const state = host.state as { sketch?: unknown; inner?: { sketch?: unknown } } | null
  const own = state?.sketch
  const toolSketch: unknown = hasMachine(own) ? own : state?.inner?.sketch
  const fillRuns = host.toolId === PDF_FILL_AREA_TOOL_ID
  const machine = hasMachine(toolSketch) ? toolSketch : null
  const sketchRuns = fillRuns || host.toolId === PDF_EDIT_SKETCH_TOOL_ID || !!machine
  // The session's tool, pressed on the Edit sketch tab (ES4); Fill area has no such tools.
  const sketchTool =
    !fillRuns && machine
      ? machine.foldTool
        ? SKETCH_FOLD_MODE
        : machine.arrowTool
          ? SKETCH_ARROW_MODE
          : pdfSketchFollowing(machine)
            ? 'move'
            : machine.machine.tool
      : null
  // A varying area's session, whose Fold tool is live (VF4).
  const sketchSurface =
    !fillRuns && typeof toolSketch === 'object' && toolSketch !== null
      ? (toolSketch as PdfSketchState).surface
      : undefined
  const sketchFolds = !!sketchSurface && !sketchSurface.arrowsOnly
  // An area with a field that can vary, whose Slope arrow tool is live (VF32, VF38).
  const sketchArrows = !!sketchSurface?.fieldIds?.length
  // The session with its own right-click menu: Edit sketch, the Sketch switch of a chain measure
  // tool or of Draw zone; not Fill area (no points or lines to edit).
  const sketch = state?.sketch ?? state?.inner?.sketch
  const menuSketch =
    !fillRuns && hasMachine(sketch) && 'kind' in sketch ? (sketch as PdfSketchState) : null
  // What the run takes of Undo and Redo now: its last placed point instead of the document's last
  // command. Never in a sketch session, which has its own undo. In a session, the running Line's
  // points step back as a plain drawing's do.
  const toolSteps: PdfToolSteps = sketchRuns
    ? machine && pdfSketchLineRuns(machine)
      ? { back: true, forward: false }
      : NO_TOOL_STEPS
    : (host.steps ?? NO_TOOL_STEPS)
  // An empty new session has no history of its own: Undo is the document's (a saved Linear, Area).
  // So it is while Edit sketch's markup has lost its page: only the document's Undo brings it back.
  const sessionHistory =
    sketchRuns &&
    !(!fillRuns && machine && pdfSketchIdle(machine)) &&
    !(
      host.toolId === PDF_EDIT_SKETCH_TOOL_ID &&
      activeDocument &&
      editSketchPageGone(host.state as EditSketchState, activeDocument)
    )
  const sketchSteps = fillRuns
    ? fillAreaSteps(host.state as FillAreaState | null)
    : sketchRuns && machine
      ? pdfSketchSteps(machine)
      : NO_TOOL_STEPS
  return {
    toolSketch,
    fillRuns,
    sketchRuns,
    sketchTool,
    sketchSurface,
    sketchFolds,
    sketchArrows,
    menuSketch,
    toolSteps,
    sessionHistory,
    sketchSteps,
  }
}

/**
 * The snap host's activity (P3, `usePdfToolSnapAssist`'s `active`). Select text snaps to nothing:
 * Tab is not taken to step through snaps under its cursor. Edit form resting in Select: Tab steps
 * through the field boxes (FA21).
 */
export const snapHostActive = (host: ToolHostView): boolean =>
  !!host.toolId &&
  host.toolId !== PDF_SELECT_TEXT_TOOL_ID &&
  host.toolId !== PDF_INSPECT_TOOL_ID &&
  host.toolId !== PDF_HIDE_SIMILAR_TOOL_ID &&
  !(host.toolId === PDF_EDIT_FORM_TOOL_ID && formSessionRests(host.state as EditFormState | null))

/** Select text's state (view state of the active tab), or null while another tool runs. */
export const selectTextStateOf = (host: ToolHostView) =>
  host.toolId === PDF_SELECT_TEXT_TOOL_ID ? (host.state as PdfSelectTextToolState | null) : null

/**
 * P4 `drawingToolRuns`: a tool that draws runs. Select text snaps to nothing, and its Shift and
 * Alt are its own.
 */
export const drawingToolRunsOf = (host: ToolHostView): boolean =>
  !!host.toolId &&
  !selectTextStateOf(host) &&
  host.toolId !== PDF_INSPECT_TOOL_ID &&
  host.toolId !== PDF_HIDE_SIMILAR_TOOL_ID

/** P8 `measureToolRuns`: the tools the scale regions show for. */
export const measureToolRunsOf = (host: ToolHostView): boolean =>
  !!host.toolId &&
  (host.toolId.startsWith('pdf-measure') ||
    host.toolId.startsWith('pdf-calibrate') ||
    host.toolId === 'pdf-scale-region' ||
    host.toolId === PDF_FILL_AREA_TOOL_ID ||
    host.toolId === PDF_EDIT_SKETCH_TOOL_ID)

/**
 * Edit form (`FA-d`), P9: whether it runs, and its state.
 */
export function formSessionOf(host: ToolHostView) {
  const formRuns = host.toolId === PDF_EDIT_FORM_TOOL_ID
  const formState = formRuns ? (host.state as EditFormState | null) : null
  return { formRuns, formState }
}

/**
 * The active pane's tool cursor: the paintbrush while Match properties runs (on markups or in Edit
 * form), else the running modify tool's or hosted tool's, else in Select at rest the selection
 * modifier's. The pipette's is the pane's own.
 */
export function paneToolCursorOf(input: {
  host: ToolHostView
  hostedTool: PdfHostedTool<unknown> | null
  formRuns: boolean
  formState: EditFormState | null
  painter: { active: boolean; sample?: unknown }
  modifySession: PdfModifyState['session']
  atRest: boolean
  selectModifierCursor: ReturnType<typeof painterCursor>
}) {
  const { host, hostedTool, formState, painter, modifySession } = input
  return (
    (input.formRuns
      ? painterCursor(!!formState?.match, !!formState?.match?.sourceId)
      : painterCursor(painter.active, !!painter.sample)) ??
    (modifySession
      ? markupModifyCursor(modifySession)
      : hostedTool && hostedTool.id === host.toolId && host.state
        ? hostedTool.toolCursor?.(host.state)
        : undefined) ??
    (input.atRest ? input.selectModifierCursor : undefined)
  )
}
