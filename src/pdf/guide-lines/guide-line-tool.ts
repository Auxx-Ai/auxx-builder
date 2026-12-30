/**
 * The Guide line tool (Edit › Guide line, `GL`): the keyboard and touch way to make a guide line.
 * The line follows the snapped cursor across the page under it; a click places it there, a typed
 * position (a digit opens the Position badge, read in the rulers' units on a calibrated page)
 * places it at that distance from the page's ruler origin. Space, or Horizontal / Vertical in the
 * action bar, switches the orientation (as seen on screen). The tool stays on for the next line;
 * Escape ends it. Each line is one undo step. Pure.
 */
import { withTraits } from '../../shell/tools/hosted-tool-traits'
import type { Point2 } from '../../geometry/vec2'
import { addGuideLinesMutation } from '../commands/guide-lines'
import { markupCommandId } from '../commands/markups'
import {
  createGuideLine,
  guideLineAtPosition,
  type PdfGuideLine,
  type PdfGuideLineDirection,
} from '../model/guide-line'
import { pdfSnapPoint } from '../snap/provider'
import {
  OFF_PAGES_MESSAGE,
  PDF_DRAWING_TRAITS,
  PDF_SPACE_FIELD,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolPage,
  type PdfToolPointer,
  type PdfToolStatusField,
  pagePointer,
} from '../tools/common'
import { rememberedToolMode } from '../tools/tool-mode-memory'
import { rulerFrame } from '../view/rulers'
import { guideLinePositionAtReading, guideLineReading } from './location'
import { guideLinePreviewMarkups } from './modify'

export const PDF_GUIDE_LINE_TOOL_ID = 'pdf-guide-line'

/** As seen on screen: `level` a line across the screen, `upright` a line up and down it. */
export type GuideLineScreenOrientation = 'level' | 'upright'

export interface PdfGuideLineToolState {
  orientation: GuideLineScreenOrientation
  page: PdfToolPage | null
  /** The snapped cursor, page mm. */
  cursor: Point2 | null
  glyph: string | null
  error: string | null
}

/**
 * The page direction of a line seen `orientation` on page `page` (the view's and the page's
 * rotation turn it): the top ruler's direction for a level line, the left ruler's for an upright.
 */
export function guideLineDirectionOnScreen(
  page: PdfToolPage['slot'],
  orientation: GuideLineScreenOrientation,
): Exclude<PdfGuideLineDirection, { angle: number }> {
  const frame = rulerFrame(page)
  const along = orientation === 'level' ? frame.right : frame.down
  return Math.abs(along.x) >= Math.abs(along.y) ? 'horizontal' : 'vertical'
}

/** The action bar's Orientation field: Horizontal or Vertical, as seen on screen. */
export const GUIDE_LINE_ORIENTATION_FIELD = 'guide-line-orientation'

const ORIENTATION_OPTIONS: readonly {
  value: GuideLineScreenOrientation
  label: string
  tooltip: string
}[] = [
  { value: 'level', label: 'Horizontal', tooltip: 'Horizontal guide line (Space turns it)' },
  { value: 'upright', label: 'Vertical', tooltip: 'Vertical guide line (Space turns it)' },
]

/** The tool's fields in the action bar: Orientation. */
export function guideLineToolStatusFields(state: PdfGuideLineToolState): PdfToolStatusField[] {
  return [
    {
      kind: 'choice',
      field: GUIDE_LINE_ORIENTATION_FIELD,
      label: 'Orientation',
      as: 'buttons',
      value: state.orientation,
      options: ORIENTATION_OPTIONS,
    },
  ]
}

/** The guide line the tool would place now (through the cursor), or null off every page. */
export function guideLineToolLine(
  state: PdfGuideLineToolState,
  id = 'guide-line-tool',
): PdfGuideLine | null {
  if (!state.page || !state.cursor) return null
  return createGuideLine({
    id,
    pageId: state.page.pageId,
    direction: guideLineDirectionOnScreen(state.page.slot, state.orientation),
    point: state.cursor,
  })
}

function sampleAt(
  pointer: PdfToolPointer,
  context: PdfToolContext,
): { page: PdfToolPage; point: Point2; glyph: string | null } | null {
  const sample = pagePointer(pointer, context, null)
  if (!sample) return null
  if (pointer.alt) return { page: sample.page, point: sample.point, glyph: null }
  const snapped = pdfSnapPoint(
    {
      document: context.document,
      pageId: sample.page.pageId,
      point: sample.point,
      mmPerPixel: sample.mmPerPixel,
      hiddenLayerIds: context.hiddenLayerIds,
      ...(context.snapContent ? { content: context.snapContent } : {}),
    },
    pointer.snap ? { settings: pointer.snap } : {},
  )
  return { page: sample.page, point: snapped.point, glyph: snapped.glyph ?? null }
}

/** The step that places `line`: one undo step; the tool stays on. */
const placed = (state: PdfGuideLineToolState, line: PdfGuideLine) => ({
  state: { ...state, error: null },
  mutation: addGuideLinesMutation([line]),
})

const ORIENTATIONS = ['level', 'upright'] as const

/** `state` turned to `orientation`, which the next run starts with. */
function oriented(
  state: PdfGuideLineToolState,
  orientation: GuideLineScreenOrientation,
  context: PdfToolContext,
): PdfGuideLineToolState {
  context.toolModes?.set(PDF_GUIDE_LINE_TOOL_ID, orientation)
  return { ...state, orientation }
}

const begin = (context: PdfToolContext): PdfGuideLineToolState => ({
  orientation:
    rememberedToolMode(context.toolModes, PDF_GUIDE_LINE_TOOL_ID, ORIENTATIONS) ?? 'upright',
  page: null,
  cursor: null,
  glyph: null,
  error: null,
})

export const PDF_GUIDE_LINE_TOOL: PdfHostedTool<PdfGuideLineToolState> = withTraits(
  {
    id: PDF_GUIDE_LINE_TOOL_ID,
    label: 'Guide line',
    begin,
    reduce(state, event, context) {
      switch (event.type) {
        case 'move':
        case 'drag': {
          const at = sampleAt(event.pointer, context)
          return {
            state: {
              ...state,
              page: at?.page ?? null,
              cursor: at?.point ?? null,
              glyph: at?.glyph ?? null,
            },
          }
        }
        case 'click': {
          const at = sampleAt(event.pointer, context)
          if (!at) return { state: { ...state, error: OFF_PAGES_MESSAGE } }
          const next = { ...state, page: at.page, cursor: at.point, glyph: at.glyph }
          const line = guideLineToolLine(next, markupCommandId(context))
          return line ? placed(next, line) : { state: next }
        }
        case 'typed': {
          if (event.input.field === GUIDE_LINE_ORIENTATION_FIELD) {
            const value = event.input.value
            return value === 'level' || value === 'upright'
              ? { state: oriented(state, value, context) }
              : { state }
          }
          if (event.input.field === PDF_SPACE_FIELD) {
            const orientation = state.orientation === 'level' ? 'upright' : 'level'
            return { state: oriented(state, orientation, context) }
          }
          if (event.input.field !== 'length' || event.input.value === null) return { state }
          const reading = Number(event.input.value)
          if (!Number.isFinite(reading)) return { state }
          if (!event.input.commit) return { state }
          const line = guideLineToolLine(state, markupCommandId(context))
          if (!line || !state.page) return { state: { ...state, error: OFF_PAGES_MESSAGE } }
          const page = context.document.pages.find((item) => item.id === line.pageId)
          const frame = rulerFrame(state.page.slot, page)
          const position = guideLinePositionAtReading(frame, line, reading)
          return placed(state, guideLineAtPosition(line, position))
        }
        case 'escape':
        case 'finish':
        case 'cancel':
          return { state, done: true }
        default:
          return { state }
      }
    },
    preview(state, context) {
      const line = guideLineToolLine(state)
      if (!line || !state.page || !state.cursor) return null
      const page = context.document.pages.find((item) => item.id === line.pageId)
      const frame = rulerFrame(state.page.slot, page)
      return {
        pageId: line.pageId,
        drafts: guideLinePreviewMarkups(context.document, [line]),
        markers: [
          {
            at: state.cursor,
            role: 'cursor',
            glyph: (state.glyph as never) ?? null,
          },
        ],
        guides: [],
        measurements: [
          {
            field: 'length',
            label: 'Position',
            kind: 'length',
            value: guideLineReading(frame, line),
            at: state.cursor,
          },
        ],
      }
    },
    busy: () => false,
    space: () => true,
    typing: () => ({ to: 'badge', chars: 'signed' }),
    statusRow: (state) => ({
      label: 'Guide line tool',
      className: 'pdf-tool-status pdf-guide-line-tool-status',
      slot: 'after',
      title: 'Guide line',
      keys: 'GL',
      prompt: `Click to place a ${state.orientation === 'level' ? 'horizontal' : 'vertical'} guide line, or type its position. Space turns it.`,
      error: state.error,
      row: { fields: guideLineToolStatusFields(state) },
      cancel: { label: 'End guide lines', command: { run: 'host-cancel' } },
    }),
  } satisfies Omit<PdfHostedTool<PdfGuideLineToolState>, 'traits'>,
  PDF_DRAWING_TRAITS,
)
