/**
 * Markups as the target of the shared modify tools (PDF-2 brief, P2-j; decision 5): the Move, Copy,
 * Array, Rotate, Scale and Mirror machines of `src/editor/actions/tools` drive a
 * `MarkupModifyTarget` (`ModifyTarget`), a `MarkupMoveTarget` (`MoveTarget`) and a
 * `MarkupMirrorTarget`, as the design and the sketch sessions do with theirs. Mirror and Array
 * arrived with pdf-sketch-and-modify.md, PSM-1; Trim/Extend, Split, Offset and Align pick lines
 * instead of acting on the selection, through `./line-target` (`MARKUP_LINE_TARGET`,
 * `MARKUP_SPLIT_TARGET`), with their texts and policy here.
 *
 * - The members are the selected markups of one page: transforms are in that page's mm, so a
 *   selection over several pages is refused (one page at a time, as Bluebeam's page-bound markups).
 *   With Stitch on (`context.stitch`) a selection over the sheets of the stitched plan is taken
 *   whole: the edit is given in the frame page's mm and each other page takes it through the grid
 *   (`./stitch-modify`), in one step, and the linked items it moved or copied are cut again at the
 *   seams. Copies of a linked item are a new linked item. An unlinked takeoff moved or copied onto
 *   a seam is split there, on one sheet as on several.
 * - Locked markups refuse Move, Rotate, Scale, Mirror and Array (decision 5, as the item lock);
 *   Copy may copy them (the copies are unlocked).
 * - Text markups are bound to the page's text: Mirror and Array refuse them.
 * - A result may reach past the page's edge (decision 6); the markups stay on their page.
 * - The commit is one `HistoryMutation` the host runs as one undo step (`runPdfCommand`); a Copy,
 *   an Array and a Mirror with Copy name the copies so the host can select them (and chain From
 *   Last copy).
 *
 * The policy and texts are the PDF's own constants (`PDF_MARKUP_MODIFY_POLICY`): the design's
 * `MODEL_POLICY` module pulls design messages into the PDF chunk, so its values are copied here.
 */
import type { ActionCapability } from '../../editor/actions/action-capability'
import type {
  ModifyApplied,
  ModifyMembers,
  ModifyOptions,
  ModifyTarget,
  ModifyToolId,
  MoveEdit,
  MoveTarget,
  MoveToolId,
} from '../../editor/actions/modify-contracts'
import type { ModifyPolicy, ModifyToolTexts } from '../../editor/actions/modify-policy-types'
import { isMirror, rotationOf, type Transform2D, translation } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import { reflectWholeGroups } from '../commands/group-rules'
import {
  addMarkupCopiesMutation,
  copiedMarkup,
  LOCKED_MARKUP_MESSAGE,
  type MarkupCommandOptions,
  markupCommandId,
  TEXT_MARKUP_MIRROR_MESSAGE,
  transformedMarkup,
  transformMarkupsMutation,
} from '../commands/markups'
import { cutSeamTakeoffs, recutSeamItems } from '../commands/seam-items'
import { selectedGuideLines } from '../guide-lines/picking'
import {
  guideLineMembersRefusal,
  guideLinePreviewMarkups,
  guideLinesArrayEdit,
  guideLinesTransformEdit,
} from '../guide-lines/modify'
import { clonePdfDocument, type PdfDocument } from '../model/document'
import type { PdfMarkup, Point2 } from '../model/markup'
import { isSeamCutKind } from '../takeoff/seam-cut'
import { type MarkupModifyStitch, seamCellOfPage, seamPageTransform } from './stitch-modify'

/**
 * The PDF's modify tools: Move, Copy, Rotate and Scale (decision 5), Mirror with a picked axis
 * (`mirror`, `MM`) or a drawn one (`mirror-draw`, `DM`) and Array, and the line tools Trim/Extend
 * (`TR`), Split (`SP`), Offset (`OF`) and Align (`AL`), Fillet/Chamfer (`FL`), and Split in Knife
 * mode (`knife`, `KN`).
 */
export const PDF_MARKUP_MODIFY_TOOLS = [
  'move',
  'copy',
  'rotate',
  'scale',
  'mirror',
  'mirror-draw',
  'array',
  'trim',
  'split',
  'knife',
  'offset',
  'align',
  'fillet',
] as const
export type PdfMarkupModifyTool = (typeof PDF_MARKUP_MODIFY_TOOLS)[number]
/**
 * The line tools, Fillet/Chamfer and the Knife: they pick lines or draw on a page and need no
 * selection.
 */
export const PDF_MARKUP_LINE_TOOLS = [
  'trim',
  'split',
  'knife',
  'offset',
  'align',
  'fillet',
] as const
export type PdfMarkupLineTool = (typeof PDF_MARKUP_LINE_TOOLS)[number]
export const isPdfMarkupLineTool = (tool: string): tool is PdfMarkupLineTool =>
  (PDF_MARKUP_LINE_TOOLS as readonly string[]).includes(tool)

/** The tool a running session names (both Mirror entries run Mirror). */
export type PdfMarkupModifySessionTool = Exclude<PdfMarkupModifyTool, 'mirror-draw'>

/**
 * The model tools' behaviour (`MODEL_POLICY`, copied: see the module comment), with Copy from the
 * the last copy by default and Multiple on, Mirror's Copy on by default, and Escape keeping the
 * selection. Trim/Extend and Align show no dry run (the picked line is drawn instead) and select
 * nothing at the first pick; Split splits at a point and cuts pieces.
 */
export const PDF_MARKUP_MODIFY_POLICY: ModifyPolicy = Object.freeze<ModifyPolicy>({
  onZeroMove: {
    move: 'end-silently',
    copy: 'message',
    array: 'message',
    rotate: 'end-silently',
    scale: 'end-silently',
  },
  typedLengthFrom: 'cursor-distance',
  typedMoveChecks: true,
  heldValuesSurviveStepBack: true,
  beginChecksSelection: true,
  rotateReference: 'edge-or-point',
  alignRule: 'rotate-then-translate',
  repeatDefault: { align: false, trim: false },
  preview: { align: true, trim: true },
  escapeStepsBack: { align: true, trim: true },
  alignAligned: 'apply',
  pickSelects: { align: 'none', trim: 'none' },
  endClearsSelection: false,
  offsetHoverAfterPlacement: 'keep',
  split: { atPoint: true, cut: true, closedLoop: 'open' },
  rotateEscapeKeepsSelection: true,
  rotateHeldAngleClick: 'sets-reference',
  scaleEscapeKeepsSelection: true,
  scaleHeldFactorClick: 'sets-reference',
  mirror: { copyDefault: true },
  copy: { fromDefault: 'last', multipleDefault: true },
})

export const MARKUP_MODIFY_REFUSALS = Object.freeze({
  nothingSelected: 'Select markups first.',
  onePage: 'Select markups on one page.',
  /** A linked item's pieces on several sheets, with Stitch off. */
  linkedItem: 'This takeoff continues on another sheet. Turn on Stitch to edit it whole.',
  locked: LOCKED_MARKUP_MESSAGE,
  failed: 'The markups cannot be transformed this way.',
  notOffered: 'This tool is not available for markups.',
  zeroDistance: 'Pick a destination away from the base point.',
  zeroAngle: 'Turn by an angle other than zero.',
  referenceAtOrigin: 'Pick a reference point away from the origin.',
  invalidFactor: 'Enter a factor greater than zero, such as 2 or 150%.',
  unitFactor: 'Scale by a factor other than 1.',
  textMarkup: TEXT_MARKUP_MIRROR_MESSAGE,
  textMarkupArray: 'Text markups cannot be arrayed.',
})

const R = MARKUP_MODIFY_REFUSALS

/** Prompts and refusals per tool, in the model tools' words for markups. */
export const PDF_MARKUP_MODIFY_TEXTS: Readonly<
  Record<PdfMarkupModifySessionTool, ModifyToolTexts>
> = Object.freeze({
  move: {
    title: 'Move',
    prompts: {
      select: 'Select markups to move, then press Enter.',
      base: 'Pick the start point.',
      destination: 'Pick the destination or enter distance and angle.',
    },
    refusals: {
      zeroDistance: R.zeroDistance,
      invalidDistance: 'Enter a valid positive measurement.',
      negativeDistance: 'Move distance must be zero or greater.',
      invalidAngle: 'Enter a finite angle in degrees.',
    },
  },
  copy: {
    title: 'Copy',
    prompts: {
      select: 'Select markups to copy, then press Enter.',
      base: 'Pick the base point.',
      destination: 'Pick the destination or enter distance and angle.',
      next: 'Pick the next destination, or press Escape to finish.',
      nextFromLast: 'Pick the next destination from the last copy, or press Escape to finish.',
    },
    refusals: { zeroDistance: R.zeroDistance },
  },
  array: {
    title: 'Array',
    prompts: {
      select: 'Select markups to array, then press Enter.',
      base: 'Pick the base point.',
      destination:
        'Pick the second point or enter distance and angle; set count and spacing or fit.',
    },
    refusals: { zeroDistance: R.zeroDistance },
  },
  rotate: {
    title: 'Rotate',
    prompts: {
      select: 'Select markups to rotate, then press Enter.',
      origin: 'Pick the origin to rotate about.',
      reference: 'Type the angle, or click to set the reference direction.',
      angle: 'Click to set the angle, or type it.',
    },
    refusals: { zeroAngle: R.zeroAngle, referenceAtOrigin: R.referenceAtOrigin },
  },
  scale: {
    title: 'Scale',
    prompts: {
      select: 'Select markups to scale, then press Enter.',
      origin: 'Pick the origin to scale about.',
      reference: 'Type the factor, or click to set the reference length.',
      factor: 'Click to set the new length, or type the factor.',
    },
    refusals: {
      referenceAtOrigin: R.referenceAtOrigin,
      invalidFactor: R.invalidFactor,
      unitFactor: R.unitFactor,
    },
  },
  trim: {
    title: 'Trim/Extend',
    prompts: {
      first: 'Pick a line, polyline or length on the part to keep.',
      second:
        'Pick a second line on the part to keep, or a markup edge or drawing line to trim to.',
      boundary: 'Pick the boundary: a markup edge, a line of the drawing or a page edge.',
      element: 'Pick the line to trim or extend, on the part to keep.',
      elementMultiple:
        'Pick lines to trim or extend, on the part to keep; Escape picks a new boundary.',
    },
    refusals: {},
  },
  split: {
    title: 'Split',
    prompts: {
      first: 'Pick a line, polyline or Linear where it should split.',
      second:
        'Pick a second point on the same markup to remove the piece between, or press Enter to split here.',
    },
    refusals: {
      secondPick:
        'Pick a second point on the same markup, or press Enter to split at the first point.',
    },
  },
  // Split's Knife mode: Split's bar; its prompts are `PDF_KNIFE_TEXTS` (`./area-cut`).
  knife: { title: 'Split', prompts: {}, refusals: {} },
  offset: {
    title: 'Offset',
    prompts: {
      numerical: 'Hover a markup and click to offset it by the distance, on the cursor’s side.',
      graphical: 'Click a markup to offset.',
      point: 'Click the point the offset should reach, or type the distance.',
    },
    refusals: {
      pick: 'Pick a line, polyline, shape or area to offset.',
    },
  },
  align: {
    title: 'Align',
    prompts: {
      first: 'Pick the reference: a markup edge, a line of the drawing or a page edge.',
      second: 'Pick the edge or the end of a markup to move onto it.',
    },
    refusals: {},
  },
  fillet: {
    title: 'Fillet/Chamfer',
    prompts: {
      fillet:
        'Pick a polyline, polygon or chain measurement near the corner to round, or type the radius.',
      chamfer:
        'Pick a polyline, polygon or chain measurement near the corner to cut, or type the distance.',
    },
    refusals: {},
  },
  mirror: {
    title: 'Mirror',
    prompts: {
      select: 'Select markups to mirror, then press Enter.',
      pick: 'Pick a markup edge, a line of the drawing or a page edge to mirror about.',
      first: 'Pick the first point of the mirror axis.',
      second: 'Pick the second point of the mirror axis.',
    },
    refusals: {
      pickAxis: 'Pick a markup edge, a line of the drawing or a page edge for the axis.',
      curveAxis: 'Pick a straight edge to mirror about.',
      zeroAxis: 'Pick a second point away from the first.',
    },
  },
})

const NOT_OFFERED_TEXTS: ModifyToolTexts = Object.freeze({
  title: '',
  prompts: {},
  refusals: {},
})

/** What the markup targets read: the document as it is now and the selected ids. */
export interface MarkupModifyContext {
  document: PdfDocument
  /** The selected markup ids (`pdfSelectionStore`). */
  ids: readonly string[]
  /** Ids and times of new markups (tests); defaults are random ids and the clock. */
  commandOptions?: MarkupCommandOptions
  /**
   * Other items the Move, Copy, Array, Rotate, Scale and Mirror machines act on instead of markups,
   * with `ids` naming them: form field boxes in Edit form. Absent: markups (`MARKUP_MOVE_TARGET`,
   * `MARKUP_MODIFY_TARGET`).
   */
  targets?: { move: MarkupMoveTarget; modify: MarkupModifyTarget }
  /** Layers hidden in the view: the Knife cuts no markup on them. */
  hiddenLayerIds?: ReadonlySet<string>
  /**
   * Stitch is on: the plan, and the page whose mm the edit's points and delta are in (the pressed
   * sheet for a drag, the active one for a tool). A selection over the plan's sheets is then edited
   * whole. Absent: one page, as without Stitch.
   */
  stitch?: MarkupModifyStitch
}

/** The markups an edit acts on: one page's, in the document's order. */
export interface MarkupMembers {
  pageId: string
  ids: readonly string[]
  /**
   * The selected guide lines of the page that go with them; absent or empty: none.
   */
  guideLineIds?: readonly string[]
  /**
   * A stitched selection over several sheets of the plan: its markups by page, `pageId` being the
   * frame page. Absent: every markup is on `pageId`.
   */
  pages?: readonly { pageId: string; ids: readonly string[] }[]
}

/** One edit: the mutation to run as one undo step, and the copies it adds (Copy only). */
export interface MarkupModifyCommit {
  mutation: HistoryMutation<PdfDocument>
  /** The ids a successful commit should select: the moved markups, or the copies. */
  selectIds: readonly string[]
}

/** The preview: the markups as the edit would leave them (moved ones, or the copies). */
export type MarkupModifyPreview = PdfMarkup[]

/** The markups with `ids`, in the document's order (unknown ids are left out). */
export function selectedMarkups(document: PdfDocument, ids: readonly string[]): PdfMarkup[] {
  const wanted = new Set(ids)
  return document.records.markups.filter((markup) => wanted.has(markup.id))
}

/**
 * The members of a markup tool, or why not: something selected, all on one page, none locked
 * unless the tool copies, and no text markup where the tool refuses them (`textMarkupRefusal`:
 * Mirror and Array).
 */
export function markupMembers(
  context: MarkupModifyContext,
  copies: boolean,
  textMarkupRefusal?: string,
  tool: 'move' | 'copy' | 'array' | 'rotate' | 'scale' | 'mirror' = copies ? 'copy' : 'move',
): ModifyMembers<MarkupMembers> {
  const markups = selectedMarkups(context.document, context.ids)
  // Guide lines (RG11) go with the markups; other targets (form fields) never have them.
  const guides = context.targets ? [] : selectedGuideLines(context.document, context.ids)
  if (!markups.length && !guides.length) return { refusal: R.nothingSelected }
  const across = markups.some((markup) => markup.pageId !== markups[0].pageId)
  const stitch = across ? stitchOver(context, markups) : null
  if (across && !stitch)
    return { refusal: !context.stitch && linkedAcross(markups) ? R.linkedItem : R.onePage }
  const pageId = stitch?.pageId ?? markups[0]?.pageId ?? guides[0].pageId
  // Guide lines stay one page's: the frame page's.
  if (guides.some((line) => line.pageId !== pageId)) return { refusal: R.onePage }
  if (!copies && markups.some((markup) => markup.locked)) return { refusal: R.locked }
  if (textMarkupRefusal && markups.some((markup) => markup.kind === 'text-markup'))
    return { refusal: textMarkupRefusal }
  const guideRefusal = guideLineMembersRefusal(guides, tool, copies)
  if (guideRefusal) return { refusal: guideRefusal }
  return {
    members: {
      pageId,
      ids: markups.map((markup) => markup.id),
      ...(guides.length ? { guideLineIds: guides.map((line) => line.id) } : {}),
      ...(stitch ? { pages: idsByPage(markups) } : {}),
    },
    note: '',
  }
}

/** The context's stitch when it holds every page of `markups` and its own frame page. */
function stitchOver(
  context: MarkupModifyContext,
  markups: readonly PdfMarkup[],
): MarkupModifyStitch | null {
  const { stitch } = context
  if (!stitch || context.targets) return null
  const inPlan = (pageId: string) => !!seamCellOfPage(stitch.frame, pageId)
  return inPlan(stitch.pageId) && markups.every((markup) => inPlan(markup.pageId)) ? stitch : null
}

/** Whether a linked item among `markups` has pieces on two of their pages. */
const linkedAcross = (markups: readonly PdfMarkup[]): boolean =>
  markups.some(
    (markup) =>
      !!markup.seamItemId &&
      markups.some(
        (other) => other.seamItemId === markup.seamItemId && other.pageId !== markup.pageId,
      ),
  )

/** The markups' ids by page, in the document's order. */
function idsByPage(markups: readonly PdfMarkup[]): { pageId: string; ids: string[] }[] {
  const byPage = new Map<string, string[]>()
  for (const markup of markups)
    byPage.set(markup.pageId, [...(byPage.get(markup.pageId) ?? []), markup.id])
  return [...byPage].map(([pageId, ids]) => ({ pageId, ids }))
}

/** The guide lines of the members (`MarkupMembers.guideLineIds`). */
const guideIdsOf = (members: MarkupMembers): readonly string[] => members.guideLineIds ?? []

/** Runs both halves of an edit in one step: the markups' mutation, then the guide lines'. */
function bothMutations(
  markups: HistoryMutation<PdfDocument> | null,
  guides: HistoryMutation<PdfDocument> | null,
): HistoryMutation<PdfDocument> {
  if (!guides) return markups!
  if (!markups) return guides
  return (candidate, base) => {
    markups(candidate, base)
    guides(candidate, base)
  }
}

const errorMessage = (error: unknown): string | null =>
  error instanceof Error && error.message ? error.message : null

/** Runs `mutation` on a copy of `document`: throws the command's refusal, as the commit would. */
function dryRun(document: PdfDocument, mutation: HistoryMutation<PdfDocument>): void {
  const candidate = clonePdfDocument(document)
  mutation(candidate, document)
}

/** The members transformed (not copied), or the refusal a commit would give. */
function transformedMembers(
  context: MarkupModifyContext,
  members: MarkupMembers,
  transform: Transform2D,
): PdfMarkup[] | { error: string } {
  if (!context.document.pages.some((p) => p.id === members.pageId))
    return { error: 'The markup’s page is not in the document.' }
  const out: PdfMarkup[] = []
  try {
    for (const { markups, transform: each } of placedPages(context, members, transform))
      for (const markup of markups) out.push(transformedMarkup(markup, each, context.document))
    const guides = guidesTransformEdit(context, members, transform, false)
    out.push(...guideLinePreviewMarkups(context.document, guides.lines))
  } catch (error) {
    return { error: errorMessage(error) ?? R.failed }
  }
  return out
}

/** The guide-line half of a transform (none without guide lines). */
const guidesTransformEdit = (
  context: MarkupModifyContext,
  members: MarkupMembers,
  transform: Transform2D,
  copy: boolean,
) =>
  guideLinesTransformEdit(
    context.document,
    guideIdsOf(members),
    transform,
    copy,
    context.commandOptions,
  )

/** The copies a Copy placement adds (new ids, unlocked), transformed. */
function copiesOf(
  context: MarkupModifyContext,
  members: MarkupMembers,
  transform: Transform2D,
): PdfMarkup[] {
  return selectedMarkups(context.document, members.ids).map((markup) =>
    transformedMarkup(copiedMarkup(markup, context.commandOptions), transform, context.document),
  )
}

/** One transform of the members: moved in place, or copied (Copy, Mirror with Copy). */
function applyTransform(
  context: MarkupModifyContext,
  members: MarkupMembers,
  transform: Transform2D,
  copy: boolean,
): ModifyApplied<MarkupModifyCommit> {
  const guides = guidesTransformEdit(context, members, transform, copy)
  const stitched = stitchedPages(context, members)
  if (stitched) return applyStitchedTransform(context, stitched, transform, copy, guides)
  const cut = cutStitch(context, members)
  if (copy) {
    const copies = copiesOf(context, members, transform)
    const originals = selectedMarkups(context.document, members.ids)
    // Copies keep their groups: groups copied whole, a copy inside Edit group joins it.
    const added = copies.length
      ? addMarkupCopiesMutation(originals, copies, context.commandOptions)
      : null
    // Mirrored copies: the groups copied whole take the reflected direction, as their members.
    const markupMutation: HistoryMutation<PdfDocument> | null =
      added && isMirror(transform)
        ? (candidate, base) => {
            added(candidate, base)
            reflectWholeGroups(
              candidate,
              copies.map((c) => c.id),
              (rotationOf(transform) * 180) / Math.PI,
            )
          }
        : added
    if (cut && markupMutation)
      return stitchedCommit(context, cut, markupMutation, new Set(), ids(copies), guides)
    const mutation = bothMutations(markupMutation, guides.mutation)
    dryRun(context.document, mutation)
    return {
      commit: { mutation, selectIds: [...copies.map((c) => c.id), ...guides.selectIds] },
      note: '',
    }
  }
  const moved = members.ids.length
    ? transformMarkupsMutation(members.ids, transform, context.commandOptions)
    : null
  if (cut && moved) return stitchedCommit(context, cut, moved, new Set(), members.ids, guides)
  const mutation = bothMutations(moved, guides.mutation)
  dryRun(context.document, mutation)
  return { commit: { mutation, selectIds: [...members.ids, ...guides.selectIds] }, note: '' }
}

function previewTransform(
  context: MarkupModifyContext,
  members: MarkupMembers,
  transform: Transform2D,
): MarkupModifyPreview | { error: string } {
  return transformedMembers(context, members, transform)
}

/**
 * Array: one row of copies of the members per displacement, nearest first, added in one step with
 * their groups (as Copy); the copies are selected.
 */
function applyArray(
  context: MarkupModifyContext,
  members: MarkupMembers,
  displacements: readonly Point2[],
): ModifyApplied<MarkupModifyCommit> {
  const stitched = stitchedPages(context, members)
  if (stitched) return applyStitchedArray(context, members, stitched, displacements)
  const originals = selectedMarkups(context.document, members.ids)
  const rows = displacements.map((step) =>
    originals.map((markup) =>
      transformedMarkup(copiedMarkup(markup, context.commandOptions), translation(step)),
    ),
  )
  const markupMutation: HistoryMutation<PdfDocument> | null = originals.length
    ? (candidate, base) => {
        for (const copies of rows)
          addMarkupCopiesMutation(originals, copies, context.commandOptions)(candidate, base)
      }
    : null
  const guides = guideLinesArrayEdit(
    context.document,
    guideIdsOf(members),
    displacements,
    context.commandOptions,
  )
  const cut = cutStitch(context, members)
  if (cut && markupMutation)
    return stitchedCommit(context, cut, markupMutation, new Set(), ids(rows.flat()), guides)
  const mutation = bothMutations(markupMutation, guides.mutation)
  dryRun(context.document, mutation)
  return {
    commit: {
      mutation,
      selectIds: [...rows.flat().map((copy) => copy.id), ...guides.selectIds],
    },
    note: '',
  }
}

/** The preview of an Array: every copy of the row, under ids of its own (`<id>:array<k>`). */
function previewArray(
  context: MarkupModifyContext,
  members: MarkupMembers,
  displacements: readonly Point2[],
): MarkupModifyPreview | { error: string } {
  const out: PdfMarkup[] = []
  try {
    displacements.forEach((step, k) => {
      for (const { markups, transform } of placedPages(context, members, translation(step)))
        for (const markup of markups)
          out.push(transformedMarkup({ ...markup, id: `${markup.id}:array${k}` }, transform))
    })
    const guides = guideLinesArrayEdit(context.document, guideIdsOf(members), displacements)
    out.push(...guideLinePreviewMarkups(context.document, guides.lines))
  } catch (error) {
    return { error: errorMessage(error) ?? R.failed }
  }
  return out
}

/** A stitched edit's members on one page, with the edit as that page takes it. */
interface PlacedPage {
  pageId: string
  markups: PdfMarkup[]
  transform: Transform2D
}

/**
 * The members by page when the edit is a stitched one: some member lies off the frame page. Null:
 * one page, today's edit.
 */
function stitchedPages(
  context: MarkupModifyContext,
  members: MarkupMembers,
): { stitch: MarkupModifyStitch; pages: { pageId: string; markups: PdfMarkup[] }[] } | null {
  const { stitch } = context
  if (!stitch || context.targets || members.pageId !== stitch.pageId) return null
  const markups = selectedMarkups(context.document, members.ids)
  if (!markups.some((markup) => markup.pageId !== members.pageId)) return null
  const byPage = new Map<string, PdfMarkup[]>()
  for (const markup of markups)
    byPage.set(markup.pageId, [...(byPage.get(markup.pageId) ?? []), markup])
  return { stitch, pages: [...byPage].map(([pageId, list]) => ({ pageId, markups: list })) }
}

/** `transform` as each page of a stitched edit takes it; throws for a page outside the plan. */
function placed(
  stitch: MarkupModifyStitch,
  pages: readonly { pageId: string; markups: PdfMarkup[] }[],
  transform: Transform2D,
): PlacedPage[] {
  return pages.map(({ pageId, markups }) => {
    const each = seamPageTransform(stitch.frame, stitch.pageId, pageId, transform)
    if (!each) throw new Error(R.onePage)
    return { pageId, markups, transform: each }
  })
}

const ids = (markups: readonly PdfMarkup[]) => markups.map((markup) => markup.id)

/** A takeoff that Stitch cuts at the seams and that is not cut yet. */
const unlinkedTakeoff = (markup: PdfMarkup) =>
  !markup.seamItemId && isSeamCutKind(markup.kind) && !('ownScale' in markup)

/**
 * The stitch a one-page edit is committed through (`stitchedCommit`) when an unlinked takeoff is
 * among its members, so one moved or copied onto a seam is split in the edit and its pieces are
 * selected (STS1); null: today's commit.
 */
function cutStitch(
  context: MarkupModifyContext,
  members: MarkupMembers,
): MarkupModifyStitch | null {
  const { stitch } = context
  if (!stitch || context.targets) return null
  return selectedMarkups(context.document, members.ids).some(unlinkedTakeoff) ? stitch : null
}

/** The members with the edit each takes: by page when stitched, else all with `transform`. */
function placedPages(
  context: MarkupModifyContext,
  members: MarkupMembers,
  transform: Transform2D,
): PlacedPage[] {
  const stitched = stitchedPages(context, members)
  if (stitched) return placed(stitched.stitch, stitched.pages, transform)
  const markups = selectedMarkups(context.document, members.ids)
  return [{ pageId: members.pageId, markups, transform }]
}

/** A new `seamItemId` for each linked item among `markups`: its copies are an item of their own. */
function freshSeamItems(
  context: MarkupModifyContext,
  markups: readonly PdfMarkup[],
): Map<string, string> {
  const fresh = new Map<string, string>()
  for (const markup of markups)
    if (markup.seamItemId && !fresh.has(markup.seamItemId))
      fresh.set(markup.seamItemId, markupCommandId(context.commandOptions))
  return fresh
}

/** A copy of `markup` (`copiedMarkup`); a linked piece's keeps its cut edges, under a new item. */
function stitchedCopy(
  context: MarkupModifyContext,
  markup: PdfMarkup,
  fresh: ReadonlyMap<string, string>,
): PdfMarkup {
  const itemId = markup.seamItemId ? fresh.get(markup.seamItemId) : undefined
  const copy = copiedMarkup(markup, { ...context.commandOptions, seam: itemId ? 'item' : 'none' })
  if (itemId) copy.seamItemId = itemId
  return copy
}

const turnDegrees = (transform: Transform2D) => (rotationOf(transform) * 180) / Math.PI

/**
 * A stitched commit: `markups`, the linked items `items` cut again at the seams by the frame, the
 * unlinked takeoffs it moved or added split there (`cutSeamTakeoffs`, STS1), then the guide lines,
 * as one step; a cut's refusal refuses it all. The cuts' new pieces take ids from a pool, so the
 * commit writes the ids its dry run did, and the ids to select are read from that dry run: `plain`
 * where they still stand, and every piece of `items` and of the items the split made. What this
 * commit cut, the app's stitched wrapper (`seamRecutMutation`) does not cut again.
 */
function stitchedCommit(
  context: MarkupModifyContext,
  stitch: MarkupModifyStitch,
  markups: HistoryMutation<PdfDocument>,
  items: ReadonlySet<string>,
  plain: readonly string[],
  guides: { mutation: HistoryMutation<PdfDocument> | null; selectIds: readonly string[] },
): ModifyApplied<MarkupModifyCommit> {
  const pool: string[] = []
  const options = context.commandOptions
  const made = new Set<string>()
  const mutation: HistoryMutation<PdfDocument> = (candidate, base) => {
    let next = 0
    const newId = () => (pool[next++] ??= markupCommandId(options))
    const write = { newId, ...(options?.now ? { now: options.now } : {}) }
    markups(candidate, base)
    recutSeamItems(candidate, stitch.frame, items, write)
    for (const itemId of cutSeamTakeoffs(candidate, base, stitch.frame, write)) made.add(itemId)
    guides.mutation?.(candidate, base)
  }
  const candidate = clonePdfDocument(context.document)
  mutation(candidate, context.document)
  const kept = new Set(plain)
  const linked = (m: PdfMarkup) =>
    !!m.seamItemId && (items.has(m.seamItemId) || made.has(m.seamItemId))
  const selectIds = candidate.records.markups
    .filter((m) => kept.has(m.id) || linked(m))
    .map((m) => m.id)
  return { commit: { mutation, selectIds: [...selectIds, ...guides.selectIds] }, note: '' }
}

/** Move, Rotate, Scale, Mirror or a Copy over the sheets of a stitched plan. */
function applyStitchedTransform(
  context: MarkupModifyContext,
  { stitch, pages }: NonNullable<ReturnType<typeof stitchedPages>>,
  transform: Transform2D,
  copy: boolean,
  guides: { mutation: HistoryMutation<PdfDocument> | null; selectIds: readonly string[] },
): ModifyApplied<MarkupModifyCommit> {
  const each = placed(stitch, pages, transform)
  if (copy) {
    const fresh = freshSeamItems(
      context,
      each.flatMap((page) => page.markups),
    )
    const copied = each.map((page) => ({
      ...page,
      copies: page.markups.map((markup) =>
        transformedMarkup(stitchedCopy(context, markup, fresh), page.transform, context.document),
      ),
    }))
    const markups: HistoryMutation<PdfDocument> = (candidate, base) => {
      for (const page of copied) {
        addMarkupCopiesMutation(page.markups, page.copies, context.commandOptions)(candidate, base)
        if (isMirror(page.transform))
          reflectWholeGroups(
            candidate,
            page.copies.map((c) => c.id),
            turnDegrees(page.transform),
          )
      }
    }
    const plain = copied.flatMap((page) => page.copies.map((c) => c.id))
    return stitchedCommit(context, stitch, markups, new Set(fresh.values()), plain, guides)
  }
  const moved = each.flatMap((page) => page.markups)
  const markups: HistoryMutation<PdfDocument> = (candidate, base) => {
    for (const page of each)
      transformMarkupsMutation(
        page.markups.map((m) => m.id),
        page.transform,
        context.commandOptions,
      )(candidate, base)
  }
  const items = new Set(moved.flatMap((m) => (m.seamItemId ? [m.seamItemId] : [])))
  const plain = moved.map((m) => m.id)
  return stitchedCommit(context, stitch, markups, items, plain, guides)
}

/** An Array over the sheets of a stitched plan: each row's copies of a linked item are one item. */
function applyStitchedArray(
  context: MarkupModifyContext,
  members: MarkupMembers,
  { stitch, pages }: NonNullable<ReturnType<typeof stitchedPages>>,
  displacements: readonly Point2[],
): ModifyApplied<MarkupModifyCommit> {
  const items = new Set<string>()
  const rows = displacements.map((step) => {
    const each = placed(stitch, pages, translation(step))
    const fresh = freshSeamItems(
      context,
      each.flatMap((page) => page.markups),
    )
    for (const itemId of fresh.values()) items.add(itemId)
    return each.map((page) => ({
      originals: page.markups,
      copies: page.markups.map((markup) =>
        transformedMarkup(stitchedCopy(context, markup, fresh), page.transform),
      ),
    }))
  })
  const markups: HistoryMutation<PdfDocument> = (candidate, base) => {
    for (const row of rows)
      for (const page of row)
        addMarkupCopiesMutation(
          page.originals,
          page.copies,
          context.commandOptions,
        )(candidate, base)
  }
  const guides = guideLinesArrayEdit(
    context.document,
    guideIdsOf(members),
    displacements,
    context.commandOptions,
  )
  const plain = rows.flatMap((row) => row.flatMap((page) => page.copies.map((c) => c.id)))
  return stitchedCommit(context, stitch, markups, items, plain, guides)
}

const baseTarget = {
  mode: 'design' as const,
  policy: PDF_MARKUP_MODIFY_POLICY,
  texts(tool: ModifyToolId): ModifyToolTexts {
    return (PDF_MARKUP_MODIFY_TEXTS as Record<string, ModifyToolTexts>)[tool] ?? NOT_OFFERED_TEXTS
  },
  refusalOf: errorMessage,
}

/** Whether the tool may start on the context's selection. */
function available(context: MarkupModifyContext, copies: boolean): ActionCapability {
  const result = markupMembers(context, copies)
  return 'refusal' in result ? { allowed: false, reason: result.refusal } : { allowed: true }
}

export type MarkupModifyTarget = ModifyTarget<
  MarkupModifyContext,
  MarkupMembers,
  MarkupModifyCommit,
  MarkupModifyPreview
>

/**
 * Rotate, Scale and Mirror on markups (a rigid turn or a uniform scale about a picked origin, a
 * reflection across an axis; Mirror's Copy keeps the originals).
 */
export const MARKUP_MODIFY_TARGET: MarkupModifyTarget = {
  ...baseTarget,
  available: (context) => available(context, false),
  members(context, tool) {
    if (tool === 'mirror') return markupMembers(context, false, R.textMarkup, 'mirror')
    if (tool !== 'rotate' && tool !== 'scale') return { refusal: R.notOffered }
    return markupMembers(context, false, undefined, tool)
  },
  apply: (context, members, transform, options: ModifyOptions) =>
    applyTransform(context, members, transform, options.copy),
  preview: (context, members, transform) => previewTransform(context, members, transform),
}

export type MarkupMoveTarget = MoveTarget<
  MarkupModifyContext,
  MarkupMembers,
  MarkupModifyCommit,
  MarkupModifyPreview
>

/** Move, Copy and Array on markups. */
export const MARKUP_MOVE_TARGET: MarkupMoveTarget = {
  ...baseTarget,
  available: (context) => available(context, false),
  members(context, tool: MoveToolId) {
    if (tool === 'array') return markupMembers(context, false, R.textMarkupArray, 'array')
    return markupMembers(context, tool === 'copy', undefined, tool === 'copy' ? 'copy' : 'move')
  },
  selected(context) {
    const markups = selectedMarkups(context.document, context.ids)
    const guides = context.targets ? [] : selectedGuideLines(context.document, context.ids)
    const across = markups.some((markup) => markup.pageId !== markups[0].pageId)
    const stitch = across ? stitchOver(context, markups) : null
    return {
      pageId: stitch?.pageId ?? markups[0]?.pageId ?? guides[0]?.pageId ?? '',
      ids: markups.map((markup) => markup.id),
      ...(guides.length ? { guideLineIds: guides.map((line) => line.id) } : {}),
    }
  },
  apply(context, members, edit: MoveEdit) {
    if (edit.tool === 'array') return applyArray(context, members, edit.displacements)
    return applyTransform(context, members, translation(edit.delta), edit.tool === 'copy')
  },
  preview(context, members, edit: MoveEdit) {
    if (edit.tool === 'array') return previewArray(context, members, edit.displacements)
    const transform = translation(edit.delta)
    return previewTransform(context, members, transform)
  },
}
