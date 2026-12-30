/**
 * The Tool Chest's placing tool: a markups tool picked in the panel follows the cursor (at the size
 * it will have there: scaled to the place's scale) and a click stamps it; it stays armed for more
 * stamps until Escape. Since item views the cursor snaps as the drawing tools' points do (the PDF
 * snap engine), Space turns the preview a quarter turn, and a click-drag places the tool at the
 * press point turned toward the release point. The tool commits nothing itself: each click's step
 * carries a `request` (page and point) and the app stamps with `stampToolMutation`, as the Snapshot
 * tool hands its region over (`../tools/snapshot`).
 *
 * WIRING for `P4-k`: host `withToolStampRequests(pdfToolStampTool(tool), (target) => …)` where the
 * callback resolves the author (`resolveMarkupAuthor(appMarkupAuthor())`) and runs
 * `session.run(id, stampToolMutation(tool, target, { author, onStamped }))`, showing the note.
 */
import {
  EMPTY_SNAP_HOLD,
  inferSketchPoint,
  type SketchPointInference,
  type SketchSnapHold,
} from '../../editor/sketch/sketch-inference'
import { carriedSnapSettings } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { withTraits } from '../../shell/tools/hosted-tool-traits'
import {
  OFF_PAGES_MESSAGE,
  PDF_DRAWING_TRAITS,
  PDF_SPACE_FIELD,
  type PdfHostedTool,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStep,
  pagePointer,
} from '../tools/common'
import { inferenceMarks } from '../tools/shapes/sketch-bridge'
import { TOOL_USE_FIELD, toolUseStatusField } from './draw'
import type { PdfMarkupsTool } from './model'
import {
  type PdfToolStampTarget,
  stampedToolMarkups,
  toolScaleLabel,
  toolStampScale,
} from './stamp'

export interface ToolStampState {
  /** The cursor's page sample, its point snapped. */
  hover: PdfPagePointer | null
  /** The snap of the cursor (glyph and guides), or null. */
  inference: SketchPointInference | null
  hold: SketchSnapHold
  /** The turn the tool is placed with, degrees counterclockwise. */
  rotationDeg: number
  /** A click-drag: the place pressed (snapped), the turn following the pointer. */
  drag: PdfPagePointer | null
  /** The note of the place under the cursor (uncalibrated), or ''. */
  note: string
  error: string
}

export interface ToolStampStep extends PdfToolStep<ToolStampState> {
  request?: PdfToolStampTarget
}

export interface ToolStampTool extends PdfHostedTool<ToolStampState> {
  reduce(state: ToolStampState, event: PdfToolEvent, context: PdfToolContext): ToolStampStep
}

const initial = (): ToolStampState => ({
  hover: null,
  inference: null,
  hold: EMPTY_SNAP_HOLD,
  rotationDeg: 0,
  drag: null,
  note: '',
  error: '',
})

/** Degrees in [0, 360). */
const normalized = (deg: number) => ((deg % 360) + 360) % 360

/** A drag shorter than this (CSS px) keeps the turn the tool had. */
const DRAG_TURN_MIN_PX = 4

export interface ToolStampOptions {
  /** The bar's Place switch was turned off: the caller re-arms the tool in Draw. */
  onSwitchUse?: () => void
  /** The tool can be drawn (the bar shows the Place switch); default false. */
  canDraw?: boolean
}

/** The placing tool of one markups tool (`id` `pdf-tool-chest`). */
export function pdfToolStampTool(
  tool: PdfMarkupsTool,
  options: ToolStampOptions = {},
): ToolStampTool {
  const sampled = (
    state: ToolStampState,
    pointer: PdfToolPointer,
    context: PdfToolContext,
  ): ToolStampState => {
    const sample = pagePointer(pointer, context, null)
    if (!sample) return { ...state, hover: null, inference: null, note: '', error: '' }
    const inference = inferSketchPoint({
      input: sample.point,
      mmPerPixel: sample.mmPerPixel,
      targets: sample.targets,
      hold: state.hold,
      acquired: sample.acquired,
      settings: carriedSnapSettings('sketch', sample),
    })
    const hover = { ...sample, point: inference.point }
    const note =
      toolStampScale(context.document, tool, { pageId: hover.page.pageId, point: hover.point })
        .note ?? ''
    return { ...state, hover, inference, hold: inference.hold, note, error: '' }
  }
  /** The turn toward `pointer` from the drag's press point, or the tool's turn when too close. */
  const dragTurn = (
    state: ToolStampState,
    pointer: PdfToolPointer,
    context: PdfToolContext,
  ): number => {
    const anchor = state.drag
    if (!anchor) return state.rotationDeg
    const sample = pagePointer(pointer, context, anchor.page.pageId)
    if (!sample) return state.rotationDeg
    const dx = sample.point.x - anchor.point.x
    const dy = sample.point.y - anchor.point.y
    if (Math.hypot(dx, dy) < DRAG_TURN_MIN_PX * pointer.mmPerPixel) return state.rotationDeg
    return normalized(Math.round((Math.atan2(dy, dx) * 180) / Math.PI))
  }
  const target = (at: PdfPagePointer, rotationDeg: number): PdfToolStampTarget => ({
    pageId: at.page.pageId,
    point: { ...at.point },
    ...(rotationDeg ? { rotationDeg } : {}),
  })
  const reduce = (
    state: ToolStampState,
    event: PdfToolEvent,
    context: PdfToolContext,
  ): ToolStampStep => {
    switch (event.type) {
      case 'move':
        return { state: sampled(state, event.pointer, context) }
      case 'drag-start': {
        const next = sampled(state, event.pointer, context)
        if (!next.hover)
          return { state: { ...next, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
        return { state: { ...next, drag: next.hover } }
      }
      case 'drag':
        if (!state.drag) return { state: sampled(state, event.pointer, context) }
        return { state: { ...state, rotationDeg: dragTurn(state, event.pointer, context) } }
      case 'drag-end': {
        if (!state.drag) return { state }
        const rotationDeg = dragTurn(state, event.pointer, context)
        const at = state.drag
        return {
          state: { ...state, drag: null, hover: at, rotationDeg },
          request: target(at, rotationDeg),
        }
      }
      case 'click': {
        const next = sampled(state, event.pointer, context)
        if (!next.hover)
          return { state: { ...next, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
        return { state: next, request: target(next.hover, next.rotationDeg) }
      }
      case 'typed':
        if (event.input.field === PDF_SPACE_FIELD)
          return { state: { ...state, rotationDeg: normalized(state.rotationDeg + 90) } }
        if (event.input.field === TOOL_USE_FIELD) {
          if (event.input.value === false || event.input.value === 'false') options.onSwitchUse?.()
          return { state }
        }
        return { state }
      case 'escape':
        if (state.drag) return { state: { ...state, drag: null } }
        return { state: initial(), done: true }
      // The bar offers no Drop: the state stays.
      case 'drop-draft':
        return { state }
      case 'finish':
      case 'cancel':
        return { state: initial(), done: true }
      case 'step-back':
      case 'step-forward':
      case 'double-click':
      case 'enter':
        return { state }
    }
  }
  const preview = (state: ToolStampState, context: PdfToolContext): PdfToolPreview | null => {
    const at = state.drag ?? state.hover
    if (!at) return null
    let n = 0
    const drafts = stampedToolMarkups(context.document, tool, target(at, state.rotationDeg), {
      now: '',
      newId: () => `pdf-tool-draft-${++n}`,
    })
    const marks = inferenceMarks(state.drag ? null : state.inference, at.point)
    return {
      pageId: at.page.pageId,
      drafts: drafts ?? [],
      markers: marks.cursor ? [marks.cursor] : [{ at: at.point as Point2, role: 'cursor' }],
      guides: marks.guides,
      measurements: [],
    }
  }
  const turned = (state: ToolStampState) =>
    state.rotationDeg ? `, turned ${state.rotationDeg}°` : ''
  return withTraits(
    {
      id: 'pdf-tool-chest',
      kind: tool.markups[0]?.kind ?? 'rectangle',
      label: tool.name,
      begin: (_context: PdfToolContext) => initial(),
      reduce,
      preview,
      busy: (state: ToolStampState) => state.drag !== null,
      space: () => true,
      statusRow: (state: ToolStampState) => ({
        label: 'Tool Chest tool',
        className: 'pdf-tool-status pdf-tool-chest-status',
        slot: 'after' as const,
        title: tool.name,
        prompt:
          state.note ||
          `Click to place ${tool.name} (${toolScaleLabel(tool.scale)}${turned(state)}); drag to turn it, Space turns it 90°.`,
        error: state.error || null,
        cancel: { label: 'Stop placing', command: { run: 'host-cancel' as const } },
        ...(options.canDraw ? { row: { fields: [toolUseStatusField('place')] } } : {}),
      }),
    },
    PDF_DRAWING_TRAITS,
  )
}

/** The tool as the host runs it: every click's place goes to `onRequest` (the app stamps). */
export function withToolStampRequests(
  tool: ToolStampTool,
  onRequest: (target: PdfToolStampTarget) => void,
): PdfHostedTool<ToolStampState> {
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context)
      if (step.request) onRequest(step.request)
      return step
    },
  }
}
