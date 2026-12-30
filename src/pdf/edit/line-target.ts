/**
 * Markups as the target of the builder's line tools: Trim/Extend (`TR`) and Align (`AL`) on the
 * pair machine (`tools/pair.ts`), Offset (`OF`) on the offset machine (`tools/offset.ts`), both
 * through `MARKUP_LINE_TARGET` (`LineModifyTarget`), and Split (`SP`) on the split machine
 * (`tools/split.ts`) through `MARKUP_SPLIT_TARGET` (`SplitTarget`). The picks are `PdfLinePick`s
 * the host finds under the cursor (`./line-pick`); the edits run the line-tool drivers over the
 * markups' chains (`./line-kinds`) and commit one `HistoryMutation`.
 *
 * - **Trim/Extend:** Corner (two picks, both markups trimmed or extended to their corner, the picked
 *   parts kept; a drawing line, a page edge or a markup that cannot change as the second pick is a
 *   fixed boundary), Single (a boundary, then one markup) and Multiple (a boundary, then markups
 *   until Escape). Boundaries are any markup edge of the table, a drawing line or a page edge (Q3).
 *   Arcs are refused (`TRIM_CURVE_REASON`).
 * - **Split:** at a point, or Cut piece between two points of one markup.
 * - **Offset:** a whole chain, a rectangle as a rectangle, an outer loop of an area or perimeter
 *   (A5) with its other loops kept; Copy (default on) keeps the original.
 * - **Align:** a reference (a straight markup edge, a drawing line or a page edge), then the markup
 *   to move: at a free end of a line, a polyline or a length the end moves along its segment onto
 *   the reference; elsewhere the markup turns to the reference's direction about the pick and
 *   slides onto it. No lock (no constraints between markups).
 *
 * Locked markups refuse to change (a locked markup is a boundary or reference all the same); all
 * picks of one edit lie on one page, unless Stitch is on: then picks on the plan's sheets and a
 * linked item's pieces are edited as one drawing in the frame page's mm, and takeoff is cut again
 * in the same step (`./line-stitch`).
 */
import { applyPoint, compose, rotationAbout, translation } from '../../editor/actions/transform'
import { seamPageToPage } from './stitch-modify'
import type {
  LineModifyTarget,
  PairOptions,
  SplitTarget,
} from '../../editor/actions/line-contracts'
import type { ModifyApplied } from '../../editor/actions/modify-contracts'
import type { OffsetOptions } from '../../editor/actions/tools/offset-options'
import { offsetPlacementEdit, trimPair, trimSingle } from '../../editor/line-kinds/tools/drivers'
import { sessionCutPreview } from '../../editor/line-kinds/tools/session-chain'
import {
  chainSegments,
  moveVertex,
  SketchEditError,
  TRIM_CURVE_REASON,
} from '../../geometry/sketch'
import { lineIntersection } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import { markupCommandId, transformedMarkup, transformMarkupsMutation } from '../commands/markups'
import { clonePdfDocument, type PdfDocument } from '../model/document'
import type { PdfMarkup, Point2 } from '../model/markup'
import { isOuterLoop } from '../model/region'
import { pdfLineCommandEdit } from './line-commands'
import {
  fixedBoundary,
  lineChainId,
  lineDraft,
  lineChainOwner,
  lineDraftEdit,
  PDF_LINE_KIND,
  PDF_LINE_STORE,
  type PdfLineDraft,
  pdfLineRoles,
  sessionPick,
} from './line-kinds'
import {
  GUIDE_LINE_MODIFY_REFUSALS,
  guideLineLocked,
  guideLineOffsetEdit,
  guideLinePreviewMarkups,
  guideLinesTransformEdit,
} from '../guide-lines/modify'
import type { PdfLinePick, PdfMarkupLinePick } from './line-pick'
import { samePdfLinePick } from './line-pick'
import { sameSeamItem, stitchedLineEdit, stitchHoldsPages } from './line-stitch'
import {
  MARKUP_MODIFY_REFUSALS,
  type MarkupModifyCommit,
  type MarkupModifyContext,
  PDF_MARKUP_MODIFY_POLICY,
  PDF_MARKUP_MODIFY_TEXTS,
} from './modify-target'

/** The refusals of the line tools on markups (the plan's tool table, in the status bar's words). */
export const MARKUP_LINE_REFUSALS = Object.freeze({
  trimKind: 'Trim/Extend works on lines, arrows, polylines and length measurements.',
  splitKind: 'Split works on lines, arrows, polylines and Linear measurements.',
  offsetKind:
    'Offset works on lines, arrows, polylines, polygons, clouds, rectangles, areas, perimeters and Linear measurements.',
  offsetCutout: 'Pick an outer outline of the area to offset it; its holes are kept.',
  alignKind: 'Align moves lines, shapes, text, stamps and length, area and perimeter measurements.',
  boundary: 'Pick a markup edge, a line of the drawing or a page edge as the boundary.',
  reference: 'Pick a markup edge, a line of the drawing or a page edge to align to.',
  straightReference: 'Pick a straight edge to align to.',
  straightMoved: 'Pick a straight edge of the markup to move.',
  samePage: 'Pick on the same page as the first pick.',
  sameMarkup: 'Pick a markup other than the boundary.',
  alignSame: 'Pick a markup other than the reference.',
  aligned: 'The markup is aligned to the reference already.',
  endParallel: 'The end’s segment runs parallel to the reference: pick another reference.',
  curve: `${TRIM_CURVE_REASON}.`,
  locked: MARKUP_MODIFY_REFUSALS.locked,
  gone: 'The markup is no longer on the page.',
})

const R = MARKUP_LINE_REFUSALS

/** What Offset acts on: one chain (loop) of a markup. */
export interface MarkupOffsetLine {
  pageId: string
  markupId: string
  chainId: string
  /**
   * A guide line offset instead: copied or moved parallel; `markupId` and `chainId` are then empty,
   * and `segment` is the line as it was picked.
   */
  guideLineId?: string
  segment?: { start: Point2; end: Point2 }
  /** The picked point, page mm (finds the chain again on a joined item with Stitch on). */
  point?: Point2
}

/** The preview of an edit: the changed and new markups as the edit would leave them. */
export type MarkupLinePreview = PdfMarkup[]

const markupOf = (context: MarkupModifyContext, id: string): PdfMarkup | undefined =>
  context.document.records.markups.find((markup) => markup.id === id)

const newIds = (context: MarkupModifyContext) => () => markupCommandId(context.commandOptions)

/** Runs `mutation` on a copy of the document: throws the command's refusal, as the commit would. */
function dryRun(document: PdfDocument, mutation: HistoryMutation<PdfDocument>): void {
  mutation(clonePdfDocument(document), document)
}

/** The draft of the picked markups. */
const draftOf = (context: MarkupModifyContext, ids: readonly string[]): PdfLineDraft =>
  lineDraft(context.document, ids, newIds(context))

/** A markup edit as the tool's commit, after a dry run. */
function committed(
  context: MarkupModifyContext,
  edit: { mutation: HistoryMutation<PdfDocument>; selectIds: readonly string[] },
): ModifyApplied<MarkupModifyCommit> {
  dryRun(context.document, edit.mutation)
  return { commit: { mutation: edit.mutation, selectIds: edit.selectIds }, note: '' }
}

/** Why a markup pick may not be the one that changes: its kind's role, its lock, an arc. */
function changeRefusal(
  context: MarkupModifyContext,
  pick: PdfLinePick,
  role: 'trim' | 'split' | 'offset' | 'align',
  kindReason: string,
): string | null {
  // A guide line (RG11) is moved by Align and copied by Offset; it is never trimmed or split.
  if (pick.kind === 'fixed' && pick.guideLineId) {
    if (role !== 'align' && role !== 'offset') return GUIDE_LINE_MODIFY_REFUSALS.noLineTool
    return guideLineLocked(context.document, pick.guideLineId)
      ? GUIDE_LINE_MODIFY_REFUSALS.locked
      : null
  }
  if (pick.kind !== 'markup') return kindReason
  const markup = markupOf(context, pick.markupId)
  if (!markup) return R.gone
  if (!pdfLineRoles(markup)[role]) return kindReason
  if (markup.locked) return R.locked
  return null
}

/** Why `pick` is no Trim/Extend boundary or Align reference (straight markup edge or fixed line). */
function lineRefusal(context: MarkupModifyContext, pick: PdfLinePick, reason: string) {
  if (pick.kind === 'fixed') return null
  const markup = markupOf(context, pick.markupId)
  if (!markup || !pdfLineRoles(markup).boundary) return reason
  return null
}

function trimRefusal(
  context: MarkupModifyContext,
  first: PdfLinePick | null,
  pick: PdfLinePick | undefined,
  options: PairOptions,
): string | null {
  if (!pick)
    return first
      ? options.single
        ? R.trimKind
        : R.boundary
      : options.single
        ? R.boundary
        : R.trimKind
  if (first && !pickPagesMeet(context, first, pick)) return R.samePage
  if (options.single) {
    if (!first)
      return (
        lineRefusal(context, pick, R.boundary) ??
        (pick.kind === 'markup' && pick.curve ? R.curve : null)
      )
    const refusal = changeRefusal(context, pick, 'trim', R.trimKind)
    if (refusal) return refusal
    if (first.kind === 'markup' && pick.kind === 'markup' && samePickedItem(context, first, pick))
      return R.sameMarkup
    return pick.kind === 'markup' && pick.curve ? R.curve : null
  }
  if (!first) {
    const refusal = changeRefusal(context, pick, 'trim', R.trimKind)
    if (refusal) return refusal
    return pick.kind === 'markup' && pick.curve ? R.curve : null
  }
  const refusal = lineRefusal(context, pick, R.boundary)
  if (refusal) return refusal
  return pick.kind === 'markup' && pick.curve ? R.curve : null
}

/** A guide line (RG11) stays on its page: it is never read across a seam. */
const isGuide = (pick: PdfLinePick) => pick.kind === 'fixed' && !!pick.guideLineId

/** Whether two picks may make one edit: on one page, or on the sheets of the stitched plan. */
const pickPagesMeet = (context: MarkupModifyContext, a: PdfLinePick, b: PdfLinePick) =>
  a.pageId === b.pageId ||
  (!isGuide(a) && !isGuide(b) && stitchHoldsPages(context.stitch, [a.pageId, b.pageId]))

/** Whether two markup picks name one markup, or (Stitch on) pieces of one linked item. */
const samePickedItem = (context: MarkupModifyContext, a: PdfMarkupLinePick, b: PdfMarkupLinePick) =>
  a.markupId === b.markupId ||
  (!!context.stitch && sameSeamItem(context.document, a.markupId, b.markupId))

/** Whether the markup of `pick` moves as Trim/Extend's second pick (Corner): it may change. */
const trimMovable = (context: MarkupModifyContext, pick: PdfLinePick): pick is PdfMarkupLinePick =>
  changeRefusal(context, pick, 'trim', '') === null

/** The fixed boundary of a pick: its segment as it stands. */
const boundaryOf = (pick: PdfLinePick) => fixedBoundary({ start: pick.start, end: pick.end })

/**
 * A pair's edit before its dry run: the mutation, what it selects, and the markups it leaves
 * (the preview).
 */
interface PairEdit {
  mutation: HistoryMutation<PdfDocument>
  selectIds: readonly string[]
  markups: MarkupLinePreview
}

/** Trim/Extend of the pair through the builder's drivers. */
function trimEdit(
  context: MarkupModifyContext,
  first: PdfLinePick,
  second: PdfLinePick,
  options: PairOptions,
): PairEdit {
  if (options.single) {
    if (second.kind !== 'markup') throw new SketchEditError(R.trimKind)
    const draft = draftOf(context, [second.markupId])
    trimSingle(draft, boundaryOf(first), sessionPick(second), PDF_LINE_KIND, undefined)
    const edit = lineDraftEdit(draft, false, context.commandOptions)
    const pair = first.kind === 'markup' ? [first.markupId, second.markupId] : []
    return withLinearJoin(
      context,
      { mutation: edit.mutation, selectIds: edit.changedIds, markups: edit.markups },
      pair,
    )
  }
  if (first.kind !== 'markup') throw new SketchEditError(R.trimKind)
  const both = trimMovable(context, second)
  const draft = draftOf(context, both ? [first.markupId, second.markupId] : [first.markupId])
  trimPair(
    draft,
    sessionPick(first),
    PDF_LINE_KIND,
    both ? sessionPick(second) : boundaryOf(second),
    both ? PDF_LINE_KIND : null,
    undefined,
    PDF_LINE_STORE,
    R.trimKind,
  )
  const edit = lineDraftEdit(draft, false, context.commandOptions)
  return withLinearJoin(
    context,
    { mutation: edit.mutation, selectIds: edit.changedIds, markups: edit.markups },
    second.kind === 'markup' ? [first.markupId, second.markupId] : [],
  )
}

/**
 * Trim/Extend joins two Linears it leaves touching: the picked pair, the first pick (Corner) or the
 * boundary (Single, Multiple) kept, as Join would in the same step: differing hand values become
 * segment values. Linears that may not join (another condition, ends apart, a value a segment
 * cannot hold) are left as trimmed.
 */
function withLinearJoin(
  context: MarkupModifyContext,
  edit: PairEdit,
  ids: readonly string[],
): PairEdit {
  if (ids.length !== 2 || ids[0] === ids[1]) return edit
  const linear = (id: string) =>
    context.document.records.markups.find((markup) => markup.id === id)?.kind ===
    'measure-polylength'
  if (!ids.every(linear)) return edit
  const after = clonePdfDocument(context.document)
  try {
    edit.mutation(after, context.document)
  } catch {
    return edit
  }
  const join = pdfLineCommandEdit('join', after, ids, context.commandOptions)
  if ('error' in join) return edit
  return {
    mutation: (candidate, base) => {
      edit.mutation(candidate, base)
      join.mutation(candidate, base)
    },
    selectIds: join.selectIds,
    markups: edit.markups,
  }
}

function alignRefusal(
  context: MarkupModifyContext,
  first: PdfLinePick | null,
  pick: PdfLinePick | undefined,
): string | null {
  if (!pick) return first ? R.alignKind : R.reference
  if (!first) {
    const refusal = lineRefusal(context, pick, R.reference)
    if (refusal) return refusal
    return pick.kind === 'markup' && pick.curve ? R.straightReference : null
  }
  if (!pickPagesMeet(context, first, pick)) return R.samePage
  const refusal = changeRefusal(context, pick, 'align', R.alignKind)
  if (refusal) return refusal
  if (first.kind === 'markup' && pick.kind === 'markup' && samePickedItem(context, first, pick))
    return R.alignSame
  if (
    first.kind === 'fixed' &&
    pick.kind === 'fixed' &&
    !!pick.guideLineId &&
    first.guideLineId === pick.guideLineId
  )
    return R.alignSame
  return pick.kind === 'markup' && pick.curve ? R.straightMoved : null
}

const TURN_TOLERANCE_RAD = 1e-9
const SLIDE_TOLERANCE_MM = 1e-6

/** The foot of `point` on the line through `a` and `b`. */
function footOn(point: Point2, a: Point2, b: Point2): Point2 {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length2 = dx * dx + dy * dy
  const t = length2 > 0 ? ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2 : 0
  return { x: a.x + t * dx, y: a.y + t * dy }
}

/** The signed turn (−π/2, π/2] that makes direction `from` parallel to `to`. */
function parallelTurn(from: Point2, to: Point2): number {
  let turn = Math.atan2(to.y, to.x) - Math.atan2(from.y, from.x)
  turn = ((turn % Math.PI) + Math.PI) % Math.PI
  return turn > Math.PI / 2 ? turn - Math.PI : turn
}

/** Align of `moved` onto the line of `reference`. */
function alignEdit(
  context: MarkupModifyContext,
  reference: PdfLinePick,
  moved: PdfLinePick,
): PairEdit {
  if (moved.kind === 'fixed' && moved.guideLineId)
    return alignGuideLineEdit(context, reference, moved)
  if (moved.kind !== 'markup') throw new SketchEditError(R.alignKind)
  const markup = markupOf(context, moved.markupId)
  if (!markup) throw new SketchEditError(R.gone)
  const draft = draftOf(context, [markup.id])
  const chain = draft.chains.find((item) => item.id === moved.chainId)
  if (moved.freeEnd && chain && !chain.closed) {
    // A free end moves along its segment's line onto the reference.
    const segment = chainSegments(chain).find(
      (item) => item.startVertexId === moved.freeEnd || item.endVertexId === moved.freeEnd,
    )
    if (segment && !segment.curve) {
      const atStart = segment.startVertexId === moved.freeEnd
      const end = atStart ? segment.start : segment.end
      const fixed = atStart ? segment.end : segment.start
      const hit = lineIntersection(fixed, end, reference.start, reference.end)
      if (!hit) throw new SketchEditError(R.endParallel)
      if (Math.hypot(hit.point.x - end.x, hit.point.y - end.y) <= SLIDE_TOLERANCE_MM)
        throw new SketchEditError(R.aligned)
      draft.chains = draft.chains.map((item) =>
        item.id === chain.id ? moveVertex(item, moved.freeEnd!, hit.point) : item,
      )
      const edit = lineDraftEdit(draft, false, context.commandOptions)
      return { mutation: edit.mutation, selectIds: [markup.id], markups: edit.markups }
    }
  }
  // The markup turns about the pick to the reference's direction, then slides onto it.
  const turn = parallelTurn(
    { x: moved.end.x - moved.start.x, y: moved.end.y - moved.start.y },
    { x: reference.end.x - reference.start.x, y: reference.end.y - reference.start.y },
  )
  const turned = Math.abs(turn) > TURN_TOLERANCE_RAD ? rotationAbout(moved.point, turn) : null
  const at = turned ? applyPoint(turned, moved.point) : moved.point
  const foot = footOn(at, reference.start, reference.end)
  const slide = { x: foot.x - at.x, y: foot.y - at.y }
  const slides = Math.hypot(slide.x, slide.y) > SLIDE_TOLERANCE_MM
  if (!turned && !slides) throw new SketchEditError(R.aligned)
  const transform = turned ? compose(turned, translation(slide)) : translation(slide)
  // A refusal of the kind (a non-finite result) surfaces before the step.
  const result = transformedMarkup(markup, transform)
  return {
    mutation: transformMarkupsMutation([markup.id], transform, context.commandOptions),
    selectIds: [markup.id],
    markups: [result],
  }
}

/**
 * Align of a guide line (RG11) onto the line of `reference`: turned about the pick to the
 * reference's direction (a guide line stays horizontal or vertical, so an angled reference is
 * refused) and slid onto it.
 */
function alignGuideLineEdit(
  context: MarkupModifyContext,
  reference: PdfLinePick,
  moved: PdfLinePick & { kind: 'fixed'; guideLineId?: string },
): PairEdit {
  const turn = parallelTurn(
    { x: moved.end.x - moved.start.x, y: moved.end.y - moved.start.y },
    { x: reference.end.x - reference.start.x, y: reference.end.y - reference.start.y },
  )
  const turned = Math.abs(turn) > TURN_TOLERANCE_RAD ? rotationAbout(moved.point, turn) : null
  const at = turned ? applyPoint(turned, moved.point) : moved.point
  const foot = footOn(at, reference.start, reference.end)
  const slide = { x: foot.x - at.x, y: foot.y - at.y }
  const slides = Math.hypot(slide.x, slide.y) > SLIDE_TOLERANCE_MM
  if (!turned && !slides) throw new SketchEditError(R.aligned)
  const transform = turned ? compose(turned, translation(slide)) : translation(slide)
  let edit: ReturnType<typeof guideLinesTransformEdit>
  try {
    edit = guideLinesTransformEdit(
      context.document,
      [moved.guideLineId!],
      transform,
      false,
      context.commandOptions,
    )
  } catch (error) {
    throw new SketchEditError(refusalOf(error) ?? MARKUP_MODIFY_REFUSALS.failed)
  }
  return {
    mutation: edit.mutation!,
    selectIds: edit.selectIds,
    markups: guideLinePreviewMarkups(context.document, edit.lines),
  }
}

/** The pair's edit on one page: Trim/Extend or Align. */
const pagePairEdit = (
  context: MarkupModifyContext,
  tool: string,
  first: PdfLinePick,
  second: PdfLinePick,
  options: PairOptions,
): PairEdit =>
  tool === 'trim' ? trimEdit(context, first, second, options) : alignEdit(context, first, second)

const pickedIds = (...picks: PdfLinePick[]) =>
  picks.flatMap((pick) => (pick.kind === 'markup' ? [pick.markupId] : []))

/** The pair's edit: across the stitched plan's sheets when it reaches them, else on one. */
function pairEdit(
  context: MarkupModifyContext,
  tool: string,
  first: PdfLinePick,
  second: PdfLinePick,
  options: PairOptions,
): PairEdit {
  if (!isGuide(first) && !isGuide(second)) {
    const stitched = stitchedLineEdit(
      context,
      pickedIds(first, second),
      [first, second],
      (plan) => pagePairEdit(plan.context, tool, plan.pick(first), plan.pick(second), options),
      second.kind === 'markup' ? second.markupId : undefined,
    )
    if (stitched) return stitched
  }
  return pagePairEdit(context, tool, first, second, options)
}

const refusalOf = (error: unknown): string | null =>
  error instanceof Error && error.message ? error.message : null

const baseTarget = {
  mode: 'design' as const,
  policy: PDF_MARKUP_MODIFY_POLICY,
  texts: (tool: string) => PDF_MARKUP_MODIFY_TEXTS[tool as keyof typeof PDF_MARKUP_MODIFY_TEXTS],
  available: () => ({ allowed: true as const }),
  refusalOf,
}

/** The markups an Offset placement leaves (preview) or its commit, across the plan with Stitch on. */
function offsetEdit(
  context: MarkupModifyContext,
  line: MarkupOffsetLine,
  distanceMm: number,
  side: 1 | -1,
  copy: boolean,
) {
  if (!line.guideLineId) {
    const stitched = stitchedLineEdit(
      context,
      [line.markupId],
      [],
      (plan) => {
        const markupId = plan.id(line.markupId)
        // A piece's chain is found again on the joined item, at the picked point.
        const at = line.point
        const repicked =
          markupId !== line.markupId && at
            ? plan.pick({
                kind: 'markup',
                pageId: line.pageId,
                markupId: line.markupId,
                chainId: line.chainId,
                startVertexId: '',
                start: at,
                end: at,
                point: at,
              })
            : null
        const chainId =
          repicked?.kind === 'markup'
            ? repicked.chainId
            : markupId === line.markupId
              ? line.chainId
              : lineChainId(markupId)
        const edit = pageOffsetEdit(
          plan.context,
          { pageId: line.pageId, markupId, chainId },
          distanceMm * plan.scale(line.pageId),
          side,
          copy,
        )
        return {
          mutation: edit.mutation,
          selectIds: copy ? edit.newIds : edit.changedIds,
          markups: edit.markups,
        }
      },
      line.markupId,
    )
    if (stitched)
      return {
        mutation: stitched.mutation,
        newIds: copy ? stitched.selectIds : [],
        changedIds: copy ? [] : stitched.selectIds,
        markups: stitched.markups,
      }
  }
  return pageOffsetEdit(context, line, distanceMm, side, copy)
}

/** The markups an Offset placement on one page leaves (preview) or its commit. */
function pageOffsetEdit(
  context: MarkupModifyContext,
  line: MarkupOffsetLine,
  distanceMm: number,
  side: 1 | -1,
  copy: boolean,
) {
  if (line.guideLineId && line.segment) {
    // A guide line (RG11): a parallel copy, or the line moved.
    const edit = guideLineOffsetEdit(
      context.document,
      line.guideLineId,
      line.segment,
      distanceMm,
      side,
      copy,
      context.commandOptions,
    )
    return {
      mutation: edit.mutation!,
      newIds: copy ? edit.selectIds : [],
      changedIds: copy ? [] : edit.selectIds,
      markups: guideLinePreviewMarkups(context.document, edit.lines),
    }
  }
  const draft = draftOf(context, [line.markupId])
  offsetPlacementEdit(
    draft,
    PDF_LINE_KIND,
    { kind: 'chain', chainId: line.chainId },
    distanceMm,
    side,
    copy,
    PDF_LINE_STORE,
  )
  return lineDraftEdit(draft, false, context.commandOptions)
}

/** Trim/Extend, Align and Offset on markups. */
export const MARKUP_LINE_TARGET: LineModifyTarget<
  MarkupModifyContext,
  PdfLinePick,
  MarkupOffsetLine,
  MarkupModifyCommit,
  MarkupLinePreview
> = {
  ...baseTarget,
  samePick: samePdfLinePick,
  accepts(context, tool, first, pick, options = {}) {
    return tool === 'trim'
      ? trimRefusal(context, first, pick, options)
      : alignRefusal(context, first, pick)
  },
  pair(context, tool, first, second, options = {}) {
    const edit = pairEdit(context, tool, first, second, options)
    return committed(context, { mutation: edit.mutation, selectIds: edit.selectIds })
  },
  // The dry run for the hovered second pick: the markups the click would leave, or its refusal
  // (the pick's refusal first, as the click would give it).
  pairPreview(context, tool, first, second, options = {}) {
    const refusal =
      tool === 'trim'
        ? trimRefusal(context, first, second, options)
        : alignRefusal(context, first, second)
    if (refusal) return { error: refusal }
    try {
      return pairEdit(context, tool, first, second, options).markups
    } catch (error) {
      return { error: refusalOf(error) ?? MARKUP_MODIFY_REFUSALS.failed }
    }
  },
  offsetTarget(context, pick, options: OffsetOptions) {
    if (pick.kind === 'fixed' && pick.guideLineId) {
      // Offset as a move changes the guide line: a locked one is refused; a copy is allowed.
      if (!options.copy && guideLineLocked(context.document, pick.guideLineId))
        return GUIDE_LINE_MODIFY_REFUSALS.locked
      const segment = { start: pick.start, end: pick.end }
      return {
        line: {
          pageId: pick.pageId,
          markupId: '',
          chainId: '',
          guideLineId: pick.guideLineId,
          segment,
        },
        segment,
      }
    }
    if (pick.kind !== 'markup') return R.offsetKind
    const markup = markupOf(context, pick.markupId)
    if (!markup) return R.gone
    const role = pdfLineRoles(markup).offset
    if (!role) return R.offsetKind
    if (
      role === 'outer' &&
      (markup.kind === 'measure-area' || markup.kind === 'measure-perimeter') &&
      !isOuterLoop(markup.geometry.loops, lineChainOwner(pick.chainId).loop)
    )
      return R.offsetCutout
    // Offset as a move changes the markup: a locked one is refused at the pick; a copy is allowed.
    if (!options.copy && markup.locked) return R.locked
    return {
      line: { pageId: pick.pageId, markupId: markup.id, chainId: pick.chainId, point: pick.point },
      segment: {
        start: pick.start,
        end: pick.end,
        ...(pick.curve ? { curve: pick.curve } : {}),
      },
    }
  },
  offset(context, line, distanceMm, side, copy) {
    const edit = offsetEdit(context, line, distanceMm, side, copy)
    return committed(context, {
      mutation: edit.mutation,
      selectIds: copy ? edit.newIds : edit.changedIds,
    })
  },
  offsetPreview(context, line, distanceMm, side, copy) {
    try {
      return offsetEdit(context, line, distanceMm, side, copy).markups
    } catch (error) {
      return { error: refusalOf(error) ?? MARKUP_MODIFY_REFUSALS.failed }
    }
  },
}

/** The points a Cut piece would remove (Split's preview), or null. */
export type MarkupSplitPreview = Point2[]

/** A Split edit of the markups `ids` on one page: the draft's pieces as one step. */
function pageSplitEdit(
  context: MarkupModifyContext,
  ids: readonly string[],
  edit: (draft: PdfLineDraft) => void,
) {
  const draft = draftOf(context, ids)
  edit(draft)
  const result = lineDraftEdit(draft, true, context.commandOptions)
  return { mutation: result.mutation, selectIds: [...result.changedIds, ...result.newIds] }
}

/**
 * A Split edit at `picks` (of one markup, or with Stitch on of a linked item's pieces, joined
 * first): `edit` gets the draft and the picks as they read on it.
 */
function splitEdit(
  context: MarkupModifyContext,
  picks: readonly PdfMarkupLinePick[],
  edit: (draft: PdfLineDraft, picks: readonly PdfMarkupLinePick[]) => void,
) {
  const ids = [...new Set(picks.map((pick) => pick.markupId))]
  const stitched = stitchedLineEdit(
    context,
    ids,
    picks,
    (plan) => {
      const read = picks.map((pick) => plan.pick(pick) as PdfMarkupLinePick)
      return pageSplitEdit(plan.context, [read[0].markupId], (draft) => edit(draft, read))
    },
    picks[0].markupId,
  )
  return committed(context, stitched ?? pageSplitEdit(context, [ids[0]], (d) => edit(d, picks)))
}

/** Whether Cut piece's two picks are on one chain, or (Stitch on) on pieces of one linked item. */
function oneSplitLine(context: MarkupModifyContext, first: PdfLinePick, pick: PdfLinePick) {
  if (first.kind !== 'markup' || pick.kind !== 'markup') return false
  if (first.chainId === pick.chainId) return true
  return (
    stitchHoldsPages(context.stitch, [first.pageId, pick.pageId]) &&
    sameSeamItem(context.document, first.markupId, pick.markupId)
  )
}

/** Split at a point and Cut piece on markups. */
export const MARKUP_SPLIT_TARGET: SplitTarget<
  MarkupModifyContext,
  PdfLinePick,
  MarkupModifyCommit,
  MarkupSplitPreview
> = {
  ...baseTarget,
  samePick: samePdfLinePick,
  accepts(context, first, pick) {
    if (!pick) return first ? PDF_MARKUP_MODIFY_TEXTS.split.refusals.secondPick : R.splitKind
    const refusal = changeRefusal(context, pick, 'split', R.splitKind)
    if (refusal) return refusal
    if (first && !oneSplitLine(context, first, pick))
      return PDF_MARKUP_MODIFY_TEXTS.split.refusals.secondPick
    return null
  },
  point: (pick) => pick.point,
  cuts: () => true,
  splitAt(context, at) {
    if (at.kind !== 'markup') throw new SketchEditError(R.splitKind)
    return splitEdit(context, [at], (draft, [pick]) =>
      PDF_LINE_KIND.split(draft, sessionPick(pick)),
    )
  },
  cut(context, first, second) {
    if (first.kind !== 'markup' || second.kind !== 'markup') throw new SketchEditError(R.splitKind)
    return splitEdit(context, [first, second], (draft, [a, b]) => {
      const at = { itemId: a.markupId, point: a.point }
      const to = { itemId: b.markupId, point: b.point }
      PDF_LINE_KIND.cut(draft, sessionPick(a), sessionPick(b), at, to)
    })
  },
  cutPreview(context, first, second) {
    if (first.kind !== 'markup' || second.kind !== 'markup') return null
    const stitch = context.stitch
    if (stitch && oneSplitLine(context, first, second) && first.chainId !== second.chainId) {
      // Read on the joined item, then shown on the first pick's page.
      try {
        let points: MarkupSplitPreview | null = null
        stitchedLineEdit(context, [first.markupId, second.markupId], [first, second], (plan) => {
          const a = plan.pick(first) as PdfMarkupLinePick
          const b = plan.pick(second) as PdfMarkupLinePick
          points = sessionCutPreview(
            draftOf(plan.context, [a.markupId]),
            sessionPick(a),
            sessionPick(b),
          )
          return { mutation: () => {}, selectIds: [] }
        })
        const back = seamPageToPage(stitch.frame, stitch.pageId, first.pageId)
        const shown = points as MarkupSplitPreview | null
        return shown && back ? shown.map((point) => applyPoint(back, point)) : shown
      } catch {
        return null
      }
    }
    const draft = draftOf(context, [first.markupId])
    return sessionCutPreview(draft, sessionPick(first), sessionPick(second))
  },
}
