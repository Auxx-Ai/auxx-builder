/**
 * Split… on one selected Linear dimension: one pick between the two witnesses, with the snapping of
 * the Measure tool. A point is projected onto the dimension's witness line and a straight reference
 * square to it counts where it crosses that line; the new witness line starts at the clicked point
 * (DS9). A refused pick stays in the tool with its reason; Escape ends it. The cut is one undo
 * step, and the run ends. Pure.
 */
import { addScaled, type Point2, sub, unit } from '../../../../geometry/vec2'
import { withTraits } from '../../../../shell/tools/hosted-tool-traits'
import { splitLength, splitLengthMutation } from '../../../commands/dimension-strings'
import { newPdfId, type PdfDocument } from '../../../model/document'
import {
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStep,
} from '../../common'
import { lengthOffsetAt, PDF_MEASURE_DIMENSION_POLICY, stringPosition } from './geometry'
import {
  initialMeasureDimensionState,
  type MeasureDimensionState,
  sampleMeasurePointer,
} from './tool'

export const PDF_DIMENSION_SPLIT_TOOL_ID = 'pdf-dimension-split'
export const DIMENSION_SPLIT_PROMPT = 'Click a point or line between the two witnesses.'
const DRAFT_ID = 'pdf-tool-draft:split'

export interface DimensionSplitState {
  /** The dimension being split. */
  id: string
  /** The Measure tool's sampling: its page is the dimension's, its `hover` the live pick. */
  measure: MeasureDimensionState
  error: string
}

export interface DimensionSplitOptions {
  /** Told the two pieces' ids when the cut is written, the one that kept the id first. */
  onSplit?(ids: readonly string[]): void
}

const markupOf = (document: PdfDocument, id: string) => {
  const markup = document.records.markups.find((m) => m.id === id)
  return markup?.kind === 'measure-length' ? markup : null
}

/** Where a pick cuts the dimension: the point on `a` → `b` and where its witness line starts. */
function splitAt(
  document: PdfDocument,
  id: string,
  pick: { point: Point2; line: MeasureDimensionState['picks'][number]['line'] },
): { point: Point2; witnessMm: number } | null {
  const markup = markupOf(document, id)
  if (!markup) return null
  const { a, b } = markup.geometry
  const direction = unit(sub(b, a), PDF_MEASURE_DIMENSION_POLICY.minimumMm)
  if (!direction) return null
  const at = stringPosition({ origin: a, direction }, pick)
  return at === null
    ? null
    : { point: addScaled(a, direction, at), witnessMm: lengthOffsetAt(a, b, pick.point) }
}

function withPointer(
  state: DimensionSplitState,
  pointer: PdfToolPointer,
  context: PdfToolContext,
): DimensionSplitState | null {
  const sampled = sampleMeasurePointer(state.measure, pointer, context)
  return sampled
    ? {
        ...state,
        measure: { ...state.measure, hover: sampled.sample, hold: sampled.hold },
      }
    : null
}

/** The one-pick tool that splits the Linear dimension `id`. */
export function createDimensionSplitTool(
  id: string,
  options: DimensionSplitOptions = {},
): PdfHostedTool<DimensionSplitState> {
  return withTraits(
    {
      id: PDF_DIMENSION_SPLIT_TOOL_ID,
      label: 'Split dimension',
      begin: (context: PdfToolContext): DimensionSplitState => {
        const markup = markupOf(context.document, id)
        return {
          id,
          measure: {
            ...initialMeasureDimensionState({
              kind: 'measure-length',
              typeId: markup?.typeId ?? '',
            }),
            pageId: markup?.pageId ?? null,
          },
          error: '',
        }
      },
      reduce: (
        state: DimensionSplitState,
        event: PdfToolEvent,
        context: PdfToolContext,
      ): PdfToolStep<DimensionSplitState> => {
        switch (event.type) {
          case 'move': {
            const next = withPointer(state, event.pointer, context)
            return { state: next ? { ...next, error: '' } : state }
          }
          case 'click': {
            const next = withPointer(state, event.pointer, context) ?? state
            const sample = next.measure.hover
            const cut =
              sample && splitAt(context.document, id, { point: sample.point, line: sample.line })
            if (!cut) return { state: next }
            const pieceId = (context.newId ?? newPdfId)()
            const newId = () => pieceId
            const result = splitLength(context.document, id, cut.point, cut.witnessMm, { newId })
            if (result.status === 'refused')
              return { state: { ...next, error: result.message }, error: result.message }
            return {
              state: next,
              mutation: splitLengthMutation(id, cut.point, cut.witnessMm, {
                newId,
                ...(options.onSplit ? { onSplit: options.onSplit } : {}),
              }),
              done: true,
            }
          }
          case 'escape':
            return { state, done: true }
          default:
            return { state }
        }
      },
      preview: (state: DimensionSplitState, context: PdfToolContext): PdfToolPreview | null => {
        const sample = state.measure.hover
        const pageId = state.measure.pageId
        if (!sample || !pageId) return null
        const cut = splitAt(context.document, id, { point: sample.point, line: sample.line })
        const pieces =
          cut &&
          splitLength(context.document, id, cut.point, cut.witnessMm, {
            newId: () => DRAFT_ID,
          })
        const valid = pieces?.status === 'ok'
        return {
          pageId,
          // The two pieces as they would be written: the new witness shows at the cursor.
          drafts: valid ? [pieces.kept, pieces.added] : [],
          markers: [
            {
              at: sample.point,
              role: valid ? 'cursor' : 'invalid',
              glyph: sample.glyph,
              targetKey: sample.targetKey,
            },
          ],
          guides: sample.guides.map((guide) => ({ start: guide.start, end: guide.end })),
          measurements: [],
        }
      },
      busy: () => false,
      statusRow: (state: DimensionSplitState) => ({
        label: 'Split dimension tool',
        className: 'pdf-tool-status pdf-dimension-split-status',
        slot: 'after' as const,
        title: 'Split dimension',
        prompt: DIMENSION_SPLIT_PROMPT,
        error: state.error || null,
        ...(state.measure.hover?.snapLabel ? { snap: state.measure.hover.snapLabel } : {}),
        cancel: { label: 'Cancel Split', command: { run: 'host-cancel' as const } },
      }),
    } satisfies Omit<PdfHostedTool<DimensionSplitState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
