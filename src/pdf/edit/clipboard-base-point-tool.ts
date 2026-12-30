/**
 * Copy with Base Point (⇧⌘/Ctrl C) and Cut with Base Point (⇧⌘/Ctrl X) on markups, as a hosted
 * tool: the base point is picked with the PDF snap rules (the page's markups, measurements and
 * linework, as the modify tools' first pick), Enter takes the default (the centre of the
 * selection's extent, Q2), Escape ends and keeps the earlier clipboard. With markups on several
 * pages the point is picked on the page under the pointer, which must be one of the selection's
 * pages; it is kept in that page's mm with its page id.
 *
 * The tool commits nothing itself: its last step carries the picked point (`request`), which the
 * app turns into the copy or the cut (`copySelectedMarkups`, `cutSelectedMarkups`), so a cut deletes
 * the markups only once the point is picked, in one undo step. Pure.
 */
import {
  EMPTY_SNAP_HOLD,
  inferSketchPoint,
  type SketchPointInference,
  type SketchSnapHold,
} from '../../editor/sketch/sketch-inference'
import { carriedSnapSettings } from '../../editor/snap/settings'
import { withTraits } from '../../shell/tools/hosted-tool-traits'
import type { PdfClipboardBasePoint } from '../clipboard/clipboard'
import {
  OFF_PAGES_MESSAGE,
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolMarker,
  type PdfToolPreview,
  type PdfToolStep,
  pagePointer,
} from '../tools/common'
import { inferenceMarks } from '../tools/shapes/sketch-bridge'

export type ClipboardBasePointKind = 'copy' | 'cut'

export const PDF_CLIPBOARD_BASE_POINT_TOOL_IDS: Readonly<Record<ClipboardBasePointKind, string>> = {
  copy: 'pdf-clipboard-copy-base-point',
  cut: 'pdf-clipboard-cut-base-point',
}

export const CLIPBOARD_BASE_POINT_TEXTS = Object.freeze({
  prompt: 'Pick the base point. Enter: the center.',
  otherPage: 'Pick the base point on a page of the selected markups.',
  titles: { copy: 'Copy with Base Point', cut: 'Cut with Base Point' },
  keys: { copy: '⇧ ⌘/Ctrl C', cut: '⇧ ⌘/Ctrl X' },
})

export interface ClipboardBasePointState {
  hover: PdfPagePointer | null
  /** The snapped point a click would pick, on the hovered page. */
  live: { x: number; y: number } | null
  inference: SketchPointInference | null
  hold: SketchSnapHold
  error: string
}

/** What the tool is started with. */
export interface ClipboardBasePointSetup {
  kind: ClipboardBasePointKind
  /** The pages of the selected markups: the point must be picked on one of them. */
  pageIds: readonly string[]
  /** Enter's base point: the centre of the selection's extent on its first markup's page. */
  fallback: PdfClipboardBasePoint
}

/** A step that may carry the picked base point for the app. */
export interface ClipboardBasePointStep extends PdfToolStep<ClipboardBasePointState> {
  request?: PdfClipboardBasePoint
}

const initial = (): ClipboardBasePointState => ({
  hover: null,
  live: null,
  inference: null,
  hold: EMPTY_SNAP_HOLD,
  error: '',
})

function withSample(
  state: ClipboardBasePointState,
  sample: PdfPagePointer,
  setup: ClipboardBasePointSetup,
): ClipboardBasePointState {
  const inference = inferSketchPoint({
    input: sample.point,
    mmPerPixel: sample.mmPerPixel,
    targets: sample.targets,
    hold: state.hold,
    acquired: sample.acquired,
    settings: carriedSnapSettings('sketch', sample),
  })
  const allowed = setup.pageIds.includes(sample.page.pageId)
  return {
    ...state,
    hover: sample,
    inference,
    hold: inference.hold,
    live: inference.point,
    error: allowed ? '' : CLIPBOARD_BASE_POINT_TEXTS.otherPage,
  }
}

export function reduceClipboardBasePoint(
  state: ClipboardBasePointState,
  event: PdfToolEvent,
  context: PdfToolContext,
  setup: ClipboardBasePointSetup,
): ClipboardBasePointStep {
  switch (event.type) {
    case 'move':
    case 'drag': {
      const sample = pagePointer(event.pointer, context, null)
      if (!sample) return { state: { ...state, hover: null, live: null, error: '' } }
      return { state: withSample(state, sample, setup) }
    }
    case 'click':
    case 'drag-end': {
      const sample = pagePointer(event.pointer, context, null)
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      const next = withSample(state, sample, setup)
      if (next.error) return { state: next, error: next.error }
      return {
        state: initial(),
        request: { pageId: sample.page.pageId, point: next.live ?? sample.point },
        done: true,
      }
    }
    case 'enter':
      return { state: initial(), request: setup.fallback, done: true }
    // The bar offers no Drop: the state stays.
    case 'drop-draft':
      return { state }
    case 'escape':
    case 'finish':
    case 'cancel':
      return { state: initial(), done: true }
    case 'drag-start':
    case 'step-back':
    case 'step-forward':
    case 'double-click':
    case 'typed':
      return { state }
  }
}

export function clipboardBasePointPreview(
  state: ClipboardBasePointState,
  setup: ClipboardBasePointSetup,
): PdfToolPreview | null {
  const pageId = state.hover?.page.pageId ?? setup.fallback.pageId
  const markers: PdfToolMarker[] = []
  // The default the Enter key takes, on its page.
  if (pageId === setup.fallback.pageId) markers.push({ at: setup.fallback.point, role: 'vertex' })
  const marks = inferenceMarks(state.inference, state.hover ? state.live : null)
  if (marks.cursor) markers.push(state.error ? { ...marks.cursor, role: 'invalid' } : marks.cursor)
  return { pageId, drafts: [], markers, guides: marks.guides, measurements: [] }
}

/**
 * The tool for one run. `onEnd` is called once when the run ends: with the picked base point (or
 * Enter's default), or null when it ended without one (Escape, Cancel, another tool).
 */
export function pdfClipboardBasePointTool(
  setup: ClipboardBasePointSetup,
  onEnd: (basePoint: PdfClipboardBasePoint | null) => void,
): PdfHostedTool<ClipboardBasePointState> {
  const title = CLIPBOARD_BASE_POINT_TEXTS.titles[setup.kind]
  let ended = false
  return withTraits(
    {
      id: PDF_CLIPBOARD_BASE_POINT_TOOL_IDS[setup.kind],
      label: title,
      begin: (_context: PdfToolContext) => initial(),
      reduce: (state: ClipboardBasePointState, event: PdfToolEvent, context: PdfToolContext) => {
        const step = reduceClipboardBasePoint(state, event, context, setup)
        if (step.done && !ended) {
          ended = true
          onEnd(step.request ?? null)
        }
        return step
      },
      preview: (state: ClipboardBasePointState) => clipboardBasePointPreview(state, setup),
      busy: () => false,
      statusRow: (state: ClipboardBasePointState) => ({
        label: `${title} tool`,
        className: 'pdf-tool-status pdf-clipboard-base-point-status',
        slot: 'after' as const,
        title,
        keys: CLIPBOARD_BASE_POINT_TEXTS.keys[setup.kind],
        prompt: CLIPBOARD_BASE_POINT_TEXTS.prompt,
        error: state.error || null,
        cancel: { label: `Cancel ${title}`, command: { run: 'host-cancel' as const } },
        accept: {
          label: 'Use the center of the selection',
          text: 'Center',
          command: { run: 'enter' as const, focus: true },
        },
      }),
    },
    PDF_DRAWING_TRAITS,
  )
}
