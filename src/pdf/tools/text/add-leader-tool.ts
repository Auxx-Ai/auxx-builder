/**
 * **Add Leader** (`pdf-add-leader`): a short run on one text box or callout, as Bluebeam's. The
 * leader follows the pointer from the side of the box nearest it (a branch already on that side
 * shows with its knee, which the new leader shares); a click places its tip and commits it
 * (`addLeaderMutation`, one undo step) and the run ends. Escape ends it with nothing added. The tip
 * snaps as a drawn point does, its angle measured from the knee. A locked markup refuses with the
 * lock's message; a markup deleted meanwhile ends the run. Pure.
 */
import {
  EMPTY_SNAP_HOLD,
  inferSketchPoint,
  type SketchPointInference,
  type SketchSnapHold,
} from '../../../editor/sketch/sketch-inference'
import { carriedSnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import { addLeaderMutation, takesLeaders } from '../../commands/leaders'
import { LOCKED_MARKUP_MESSAGE } from '../../commands/markups'
import { leaderKnee, nearestBoxSide, withLeaderTip } from '../../markups/geometry/leaders'
import type { PdfMarkup } from '../../model/markup'
import {
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolMarker,
  type PdfToolPreview,
  type PdfToolStatusRow,
  type PdfToolStep,
  pagePointer,
} from '../common'
import { inferenceMarks } from '../shapes/sketch-bridge'
import { previewMarkup } from './shared'

export const PDF_ADD_LEADER_TOOL_ID = 'pdf-add-leader'

export const ADD_LEADER_TEXTS = Object.freeze({
  title: 'Add leader',
  prompt: 'Click where the leader points. It leaves the side nearest the pointer.',
  gone: 'The markup no longer exists.',
})

export interface AddLeaderState {
  /** The snapped tip a click would place, on the markup's page; null before the pointer is there. */
  live: Point2 | null
  inference: SketchPointInference | null
  hold: SketchSnapHold
  error: string
}

const initial = (): AddLeaderState => ({
  live: null,
  inference: null,
  hold: EMPTY_SNAP_HOLD,
  error: '',
})

type FrameMarkup = Extract<PdfMarkup, { kind: 'text-box' | 'callout' }>

/** The text box or callout the run adds to, as it is now; null when it is gone. */
function frameOf(context: PdfToolContext, markupId: string): FrameMarkup | null {
  const markup = context.document.records.markups.find((m) => m.id === markupId)
  return markup && takesLeaders(markup) ? markup : null
}

/**
 * The knee a leader to `point` would leave from: the branch's on the side nearest it, else a new
 * one's at the full landing (the angle snap's start).
 */
function kneeToward(markup: FrameMarkup, point: Point2): Point2 {
  const side = nearestBoxSide(markup.geometry.box, point)
  const branch = markup.geometry.leaders.find((b) => b.side === side)
  return branch ? branch.knee : leaderKnee(markup.geometry.box, side)
}

function withPointer(
  state: AddLeaderState,
  event: Extract<PdfToolEvent, { pointer: unknown }>,
  context: PdfToolContext,
  markup: FrameMarkup,
): AddLeaderState {
  const sample = pagePointer(event.pointer, context, markup.pageId)
  if (!sample) return { ...state, live: null, inference: null }
  const inference = inferSketchPoint({
    input: sample.point,
    mmPerPixel: sample.mmPerPixel,
    start: kneeToward(markup, sample.point),
    targets: sample.targets,
    hold: state.hold,
    acquired: sample.acquired,
    settings: carriedSnapSettings('sketch', sample),
  })
  return { ...state, live: inference.point, inference, hold: inference.hold, error: '' }
}

export function reduceAddLeader(
  state: AddLeaderState,
  event: PdfToolEvent,
  context: PdfToolContext,
  markupId: string,
): PdfToolStep<AddLeaderState> {
  if (event.type === 'escape' || event.type === 'finish' || event.type === 'cancel')
    return { state: initial(), done: true }
  const markup = frameOf(context, markupId)
  if (!markup) return { state: initial(), error: ADD_LEADER_TEXTS.gone, done: true }
  switch (event.type) {
    case 'move':
    case 'drag':
      return { state: withPointer(state, event, context, markup) }
    case 'click':
    case 'drag-end': {
      if (markup.locked) {
        const next = { ...state, error: LOCKED_MARKUP_MESSAGE }
        return { state: next, error: LOCKED_MARKUP_MESSAGE }
      }
      const next = withPointer(state, event, context, markup)
      if (!next.live) return { state: next }
      return { state: initial(), mutation: addLeaderMutation(markupId, next.live), done: true }
    }
    default:
      return { state }
  }
}

/** The markup with the new leader drawn, its knee and the snapped cursor. */
export function addLeaderPreview(
  state: AddLeaderState,
  context: PdfToolContext,
  markupId: string,
): PdfToolPreview | null {
  const markup = frameOf(context, markupId)
  if (!markup) return null
  const marks = inferenceMarks(state.inference, state.live)
  if (!state.live)
    return { pageId: markup.pageId, drafts: [], markers: [], guides: [], measurements: [] }
  const geometry = withLeaderTip(markup.geometry, state.live)
  const side = nearestBoxSide(markup.geometry.box, state.live)
  const knee = geometry.leaders.find((branch) => branch.side === side)?.knee
  const markers: PdfToolMarker[] = [
    ...(knee ? [{ at: knee, role: 'vertex' as const }] : []),
    ...(marks.cursor
      ? [markup.locked ? { ...marks.cursor, role: 'invalid' as const } : marks.cursor]
      : []),
  ]
  return {
    pageId: markup.pageId,
    drafts: [
      previewMarkup({
        kind: markup.kind,
        pageId: markup.pageId,
        geometry,
        style: markup.style,
      } as Parameters<typeof previewMarkup>[0]),
    ],
    markers,
    guides: marks.guides,
    measurements: [],
  }
}

function addLeaderStatusRow(state: AddLeaderState): PdfToolStatusRow {
  return {
    label: `${ADD_LEADER_TEXTS.title} tool`,
    className: 'pdf-tool-status pdf-add-leader-tool-status',
    slot: 'after',
    title: ADD_LEADER_TEXTS.title,
    prompt: ADD_LEADER_TEXTS.prompt,
    error: state.error || null,
    cancel: { label: 'Cancel add leader', command: { run: 'host-cancel' } },
  }
}

/** Add Leader for the text box or callout `markupId`, for one run. */
export function pdfAddLeaderTool(markupId: string): PdfHostedTool<AddLeaderState> {
  return withTraits(
    {
      id: PDF_ADD_LEADER_TOOL_ID,
      label: ADD_LEADER_TEXTS.title,
      begin: (_context: PdfToolContext) => initial(),
      reduce: (state: AddLeaderState, event: PdfToolEvent, context: PdfToolContext) =>
        reduceAddLeader(state, event, context, markupId),
      preview: (state: AddLeaderState, context: PdfToolContext) =>
        addLeaderPreview(state, context, markupId),
      busy: () => false,
      statusRow: (state: AddLeaderState) => addLeaderStatusRow(state),
    },
    PDF_DRAWING_TRAITS,
  )
}
