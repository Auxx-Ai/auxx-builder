/**
 * Guide lines under the markup modify tools: Move, Copy, Array, Rotate in quarter turns (RG8) and
 * Mirror take the selected guide lines beside the selected markups (`../edit/modify-target.ts`),
 * Offset copies or moves a picked guide line and Align moves one onto a reference
 * (`../edit/line-target.ts`). The edits here are the guide-line half: their mutation (the commands
 * of `../commands/guide-lines.ts`), the ids to select and a preview drawn as thin line markups
 * across the page. Scale is refused (a guide line has no size). Pure.
 */
import { type Transform2D, translation } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { Point2 } from '../../geometry/vec2'
import {
  addGuideLinesMutation,
  GUIDE_LINE_ANGLED_MESSAGE,
  GUIDE_LINE_REFUSALS,
  LOCKED_GUIDE_LINE_MESSAGE,
  transformedGuideLine,
  transformGuideLinesMutation,
} from '../commands/guide-lines'
import { type MarkupCommandOptions, markupCommandId } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import {
  guideLineSegment,
  isAxisGuideLine,
  movedGuideLine,
  type PdfGuideLine,
} from '../model/guide-line'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  defaultLineEnds,
  defaultMarkupStyle,
  type PdfMarkup,
} from '../model/markup'
import { DEFAULT_GUIDE_LINE_COLOR } from './preferences'
import { selectedGuideLines } from './picking'

export const GUIDE_LINE_MODIFY_REFUSALS = Object.freeze({
  locked: LOCKED_GUIDE_LINE_MESSAGE,
  angled: GUIDE_LINE_ANGLED_MESSAGE,
  scale: 'Guide lines are not scaled: leave them out of the selection.',
  noLineTool: 'Guide lines cannot be trimmed, split or filleted. Use Move, Offset or Align.',
  transform: GUIDE_LINE_REFUSALS.transform,
})

/** The id prefix of a guide line's preview markup (never a saved id). */
export const GUIDE_LINE_PREVIEW_PREFIX = 'guide-line-preview:'

/**
 * Guide lines as preview markups: a thin line across the page in the guide-line color, for the
 * modify tools' dry runs (their preview draws markups). Lines off their page draw nothing.
 */
export function guideLinePreviewMarkups(
  document: Pick<PdfDocument, 'pages'>,
  lines: readonly PdfGuideLine[],
  color: string = DEFAULT_GUIDE_LINE_COLOR,
): PdfMarkup[] {
  const out: PdfMarkup[] = []
  for (const line of lines) {
    const page = document.pages.find((item) => item.id === line.pageId)
    const segment = page ? guideLineSegment(line, page) : null
    if (!segment) continue
    out.push({
      id: `${GUIDE_LINE_PREVIEW_PREFIX}${line.id}`,
      pageId: line.pageId,
      kind: 'line',
      geometry: { start: segment.a, end: segment.b, lineEnds: defaultLineEnds('line') },
      subject: 'Guide line',
      author: '',
      statusId: DEFAULT_MARKUP_STATUS_ID,
      layerId: DEFAULT_MARKUP_LAYER_ID,
      comments: [],
      createdAt: '',
      modifiedAt: '',
      locked: false,
      style: {
        ...defaultMarkupStyle('line'),
        strokeColor: line.color ?? color,
        lineWidthMm: 0.2,
      },
    } as PdfMarkup)
  }
  return out
}

/** A guide-line edit: its mutation, the guide lines to select after it, and the lines it leaves. */
export interface GuideLineEdit {
  mutation: HistoryMutation<PdfDocument> | null
  selectIds: string[]
  lines: PdfGuideLine[]
}

const NO_EDIT: GuideLineEdit = Object.freeze({ mutation: null, selectIds: [], lines: [] })

/** The guide lines of `ids` (selection ids, markups among them ignored). */
export const guideLinesAmong = selectedGuideLines

/**
 * Why the guide lines among `ids` cannot take part in a modify tool, or null: Scale refuses them;
 * a tool that changes them refuses a locked one (Copy and Array may copy it).
 */
export function guideLineMembersRefusal(
  lines: readonly PdfGuideLine[],
  tool: 'move' | 'copy' | 'array' | 'rotate' | 'scale' | 'mirror',
  copies: boolean,
): string | null {
  if (!lines.length) return null
  if (tool === 'scale') return GUIDE_LINE_MODIFY_REFUSALS.scale
  if (!copies && lines.some((line) => line.locked)) return GUIDE_LINE_MODIFY_REFUSALS.locked
  return null
}

/**
 * The guide lines `ids` under `transform` (Move, Rotate, Mirror), or with `copy` new copies of them
 * (Copy, Mirror with Copy). Throws the refusal of a transform that scales or leaves a line angled.
 */
export function guideLinesTransformEdit(
  document: PdfDocument,
  ids: readonly string[],
  transform: Transform2D,
  copy: boolean,
  options?: MarkupCommandOptions,
): GuideLineEdit {
  const lines = selectedGuideLines(document, ids)
  if (!lines.length) return NO_EDIT
  const moved = lines.map((line) => {
    const next = transformedGuideLine(line, transform)
    if (!next) throw new Error(GUIDE_LINE_MODIFY_REFUSALS.transform)
    if (!isAxisGuideLine(next)) throw new Error(GUIDE_LINE_MODIFY_REFUSALS.angled)
    return next
  })
  if (!copy)
    return {
      mutation: transformGuideLinesMutation(
        lines.map((line) => line.id),
        transform,
      ),
      selectIds: lines.map((line) => line.id),
      lines: moved,
    }
  const copies = moved.map((line) => ({ ...line, id: markupCommandId(options), locked: false }))
  return {
    mutation: addGuideLinesMutation(copies),
    selectIds: copies.map((line) => line.id),
    lines: copies,
  }
}

/** Array: one copy of each guide line `ids` per displacement, nearest first, in one step. */
export function guideLinesArrayEdit(
  document: PdfDocument,
  ids: readonly string[],
  displacements: readonly Point2[],
  options?: MarkupCommandOptions,
): GuideLineEdit {
  const lines = selectedGuideLines(document, ids)
  if (!lines.length || !displacements.length) return NO_EDIT
  const copies = displacements.flatMap((step) =>
    lines.map((line) =>
      movedGuideLine({ ...line, id: markupCommandId(options), locked: false }, step),
    ),
  )
  return {
    mutation: addGuideLinesMutation(copies),
    selectIds: copies.map((line) => line.id),
    lines: copies,
  }
}

/**
 * Offset of one guide line (RG11): moved, or with `copy` a parallel copy, `distanceMm` to `side`
 * of the segment `start` → `end` it was picked as (1: left, the builder's `sideOf`).
 */
export function guideLineOffsetEdit(
  document: PdfDocument,
  id: string,
  segment: { start: Point2; end: Point2 },
  distanceMm: number,
  side: 1 | -1,
  copy: boolean,
  options?: MarkupCommandOptions,
): GuideLineEdit {
  const dx = segment.end.x - segment.start.x
  const dy = segment.end.y - segment.start.y
  const size = Math.hypot(dx, dy)
  if (!(size > 0)) throw new Error(GUIDE_LINE_MODIFY_REFUSALS.transform)
  const step = { x: (-dy / size) * distanceMm * side, y: (dx / size) * distanceMm * side }
  return guideLinesTransformEdit(document, [id], translation(step), copy, options)
}

/** Whether a guide line `id` is locked (a pick of Offset as a move, of Align). */
export const guideLineLocked = (document: Pick<PdfDocument, 'records'>, id: string): boolean =>
  !!document.records.guideLines?.some((line) => line.id === id && line.locked)
