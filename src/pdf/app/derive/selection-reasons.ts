/**
 * Why each selection command is not offered (out of `pdf-app.tsx`'s Measure block): Edit sketch,
 * Continue count, the line, combine, text, note, leader, node, reset, draw order, align and convert
 * reasons, with the selection reads they share. Pure over the render's values; the root keeps the
 * hooks of the block (`dimensionReasons`, `simplifyPlan`, `usePdfSimplifyTool`).
 */
import { alignAvailability } from '../../commands/align'
import { arrangeAvailability } from '../../commands/arrange'
import { COMBINE_MESSAGES, combineReason } from '../../commands/combine'
import { seamPieceShown } from '../../commands/group-rules'
import { takesLeaders } from '../../commands/leaders'
import { LOCKED_MARKUP_MESSAGE } from '../../commands/markups'
import { PDF_COMBINE_OPERATIONS, type PdfCombineOperation } from '../../edit/combine'
import { convertTargets } from '../../edit/convert'
import { createSimilarRefusal } from '../../edit/create-similar'
import { PDF_FILLET_DEFAULT_MM } from '../../edit/fillet'
import {
  PDF_LINE_COMMANDS,
  type PdfLineCommand,
  pdfLineCommandReason,
} from '../../edit/line-commands'
import type { PdfModifyStore } from '../../edit/modify-store'
import {
  type PdfContextNode,
  type PdfNodeCommandSettings,
  pdfNodeCommandReasons,
} from '../../edit/node-menu'
import { hasNodes } from '../../edit/nodes'
import { PDF_SIMPLIFY_UNAVAILABLE, type PdfSimplifyPlan } from '../../edit/simplify'
import { activeSheetStitch } from '../../edit/stitch-modify'
import { selectedGuideLines } from '../../guide-lines/picking'
import { countItemModeRefusal, countTurnAllReason } from '../../interaction/count-items'
import type { PdfPageContext } from '../../interaction/page-context-pick'
import { overriddenMeasurementFields } from '../../measure/chain'
import { isMeasurementMarkup, scaleAt } from '../../measure/scale'
import { startPdfSketchSession } from '../../measure/sketch'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import { pdfCombineKeeperChoices } from '../../selection-bar/combine'
import type { SeamFrame } from '../../takeoff/seam-cut'

/** The kinds whose text opens in place (Edit text, a double-click; `markupTextEditRequest`). */
export const EDIT_TEXT_KINDS: ReadonlySet<string> = new Set(['text-box', 'callout', 'note'])
/** Draw order reasons while nothing is selected (the actions' own selection reason applies). */
export const NO_ARRANGE_REASONS = {
  front: null,
  forward: null,
  backward: null,
  back: null,
} as const
/** Why Edit text and Reset to type refuse a locked selection (the context menu keeps them for it). */
export const EDIT_TEXT_LOCKED_REASON = 'This markup is locked.'
export const RESET_LOCKED_REASON = 'A selected measurement is locked.'

export interface SelectionReasonsInput {
  /** The selected markups of the active document, in selection order (`selectedMarkupList()`). */
  selectedMarkups: PdfMarkup[]
  selectedIds: readonly string[]
  activeDocument: PdfDocument | null
  /** The active sheet store's document (`sheetStores.viewOf(activeId)`, `dimensionDocument`). */
  sheetDocument: PdfDocument | undefined
  /** The page the active presentation shows. */
  shownPageId: string | null | undefined
  simplifyPlan: PdfSimplifyPlan | null
  /** The stitched plan's frame on the active tab (`stitchSeam`), else null. */
  stitchFrame: SeamFrame | null
  contextLeader: PdfPageContext['leader'] | null
  contextNode: PdfContextNode | null
  /** Read when a fillet size is asked for (the remembered Fillet size). */
  modifyStore: Pick<PdfModifyStore, 'remembered'> | null
}

export function selectionReasons(input: SelectionReasonsInput) {
  const {
    selectedMarkups,
    selectedIds,
    activeDocument,
    simplifyPlan,
    contextLeader,
    contextNode,
    modifyStore,
  } = input
  // Guide lines: in a PDF saved with it, on project Sheets for the session.
  const guideLinesOffered = !!activeDocument
  const selectedGuides = activeDocument ? selectedGuideLines(activeDocument, selectedIds) : []
  // A linked item is selected whole; Edit sketch takes its piece on the page shown.
  const sketchPiece = seamPieceShown(
    selectedMarkups,
    selectedMarkups.map((markup) => markup.id),
    (pageId) => pageId === input.shownPageId,
  )
  const editSketchReason =
    sketchPiece && activeDocument
      ? sketchPiece.kind === 'measure-count'
        ? countItemModeRefusal(sketchPiece)
        : (() => {
            const start = startPdfSketchSession(activeDocument, sketchPiece.id)
            return start.status === 'refused' ? start.message : null
          })()
      : selectedMarkups.length > 1
        ? 'Select one area, perimeter, Linear, polyline, polygon, cloud, polygon link or count.'
        : 'Select an area, perimeter, Linear, polyline, polygon, cloud, polygon link or count first.'
  const createSimilarReason = createSimilarRefusal(selectedMarkups)
  // Continue count: the Count tool adding points to the one selected count.
  const continueCountReason =
    selectedMarkups.length !== 1 || selectedMarkups[0].kind !== 'measure-count'
      ? 'Select one count.'
      : selectedMarkups[0].locked
        ? 'The count is locked.'
        : null
  const turnAllReason = countTurnAllReason(activeDocument, selectedMarkups)
  const simplifyReason = simplifyPlan?.offered
    ? null
    : selectedMarkups.some((markup) => hasNodes(markup.kind) && markup.locked)
      ? LOCKED_MARKUP_MESSAGE
      : PDF_SIMPLIFY_UNAVAILABLE
  // Join and the other line commands across the sheets of the stitched plan.
  const lineStitch = activeSheetStitch(input.stitchFrame)
  const lineCommandReasons = Object.fromEntries(
    PDF_LINE_COMMANDS.map((command) => [
      command,
      pdfLineCommandReason(command, selectedMarkups, activeDocument ?? undefined, lineStitch),
    ]),
  ) as Record<PdfLineCommand, string | null>
  // Combine shapes: the selection's guards, in selection order.
  const combineDocument = input.sheetDocument
  const combineReasons = Object.fromEntries(
    PDF_COMBINE_OPERATIONS.map((operation) => [
      operation,
      combineDocument
        ? combineReason(combineDocument, selectedIds, operation)
        : COMBINE_MESSAGES.nothing,
    ]),
  ) as Record<PdfCombineOperation, string | null>
  const combineKeepers =
    combineDocument && selectedIds.length > 1
      ? pdfCombineKeeperChoices(combineDocument, selectedIds)
      : []
  const editTextReason =
    selectedMarkups.length > 1
      ? 'Select one text box, callout or note.'
      : !selectedMarkups.length || !EDIT_TEXT_KINDS.has(selectedMarkups[0].kind)
        ? 'Select a text box, callout or note first.'
        : selectedMarkups[0].locked
          ? EDIT_TEXT_LOCKED_REASON
          : null
  const fitBoxToTextReason = !selectedMarkups.length
    ? 'Select a text box or callout first.'
    : selectedMarkups.some((markup) => markup.kind !== 'text-box' && markup.kind !== 'callout')
      ? 'Select only text boxes and callouts.'
      : null
  // A text markup's note: Add note on one without, Remove note on one with.
  const noteTarget =
    selectedMarkups.length === 1 && selectedMarkups[0].kind === 'text-markup'
      ? selectedMarkups[0]
      : null
  const noteTargetReason = !noteTarget
    ? 'Select one highlight, underline or strikeout.'
    : noteTarget.locked
      ? LOCKED_MARKUP_MESSAGE
      : null
  const addNoteReason =
    noteTargetReason ?? (noteTarget?.geometry.note ? 'The text markup already has a note.' : null)
  const removeNoteReason =
    noteTargetReason ?? (noteTarget?.geometry.note ? null : 'The text markup has no note.')
  // Leaders: Add leader on one text box or callout; Delete leader on the leader the right-click
  // found, while that markup is still the one selected.
  const addLeaderReason =
    selectedMarkups.length !== 1 || !takesLeaders(selectedMarkups[0])
      ? 'Select one text box or callout.'
      : selectedMarkups[0].locked
        ? LOCKED_MARKUP_MESSAGE
        : null
  const leaderMarkup =
    contextLeader &&
    selectedMarkups.length === 1 &&
    selectedMarkups[0].id === contextLeader.markupId
      ? selectedMarkups[0]
      : null
  const deleteLeaderReason = !leaderMarkup
    ? 'Right-click a leader.'
    : leaderMarkup.locked
      ? LOCKED_MARKUP_MESSAGE
      : null
  // The node and edge menus: while the right-clicked node or edge is on the one selected markup.
  // Fillet corner rounds with the Fillet tool's size (a size typed in real units at the corner's
  // scale).
  const nodeMarkup =
    contextNode && selectedMarkups.length === 1 && selectedMarkups[0].id === contextNode.markupId
      ? selectedMarkups[0]
      : null
  const nodeSettings: PdfNodeCommandSettings = {
    filletSizeMm: (pageId, point) => {
      const fillet = modifyStore?.remembered.fillet
      const ratio =
        fillet?.typedReal != null && activeDocument
          ? scaleAt(activeDocument, pageId, point)?.ratio
          : undefined
      return fillet?.typedReal != null && ratio
        ? fillet.typedReal / ratio
        : (fillet?.sizeMm ?? PDF_FILLET_DEFAULT_MM)
    },
  }
  const nodeReasons =
    nodeMarkup && contextNode && activeDocument
      ? pdfNodeCommandReasons(activeDocument, contextNode, nodeSettings)
      : undefined
  const selectedMeasurements = selectedMarkups.filter(isMeasurementMarkup)
  // Plain markups following a type reset too.
  const typedOwn = selectedMarkups.filter((markup) => !!markup.ownStyle?.length)
  const resetToTypeReason = typedOwn.length
    ? typedOwn.some((markup) => markup.locked)
      ? RESET_LOCKED_REASON
      : null
    : !selectedMeasurements.length
      ? 'Select a measurement first.'
      : selectedMeasurements.some((markup) => markup.locked)
        ? RESET_LOCKED_REASON
        : selectedMeasurements.some(
              (markup) => overriddenMeasurementFields(markup.overrides, markup.labelText).size > 0,
            )
          ? null
          : 'The selected measurements follow their type.'
  const selectionLocked = selectedMarkups.some((markup) => markup.locked)
  // Reset label position: over the selection's moved labels.
  const movedLabels = selectedMarkups.filter((markup) => markup.labelOffset)
  const resetLabelPositionReason = !movedLabels.length
    ? 'No label of the selection was moved.'
    : movedLabels.some((markup) => markup.locked)
      ? 'A locked markup cannot be changed. Unlock it first.'
      : null
  // Draw order: why each of the four commands is not offered for the selection.
  const arrangeReasons =
    activeDocument && selectedMarkups.length
      ? arrangeAvailability(
          activeDocument,
          selectedMarkups.map((markup) => markup.id),
        )
      : NO_ARRANGE_REASONS
  // Align and Distribute: why each row is not offered for the selection.
  const alignReasons =
    activeDocument && selectedMarkups.length
      ? alignAvailability(
          activeDocument,
          selectedMarkups.map((markup) => markup.id),
        )
      : undefined
  // Convert to and Duplicate as: the kinds every selected markup can become.
  const convertTargetList = convertTargets(selectedMarkups, 'convert')
  const duplicateTargetList = convertTargets(selectedMarkups, 'duplicate')
  const convertReason =
    selectedMarkups.length && selectedMarkups.every((markup) => markup.locked)
      ? LOCKED_MARKUP_MESSAGE
      : null
  return {
    guideLinesOffered,
    selectedGuides,
    sketchPiece,
    editSketchReason,
    createSimilarReason,
    continueCountReason,
    turnAllReason,
    simplifyReason,
    lineCommandReasons,
    combineReasons,
    combineKeepers,
    editTextReason,
    fitBoxToTextReason,
    noteTarget,
    addNoteReason,
    removeNoteReason,
    addLeaderReason,
    leaderMarkup,
    deleteLeaderReason,
    nodeMarkup,
    nodeSettings,
    nodeReasons,
    resetToTypeReason,
    selectionLocked,
    resetLabelPositionReason,
    arrangeReasons,
    alignReasons,
    convertTargetList,
    duplicateTargetList,
    convertReason,
  }
}

export type SelectionReasons = ReturnType<typeof selectionReasons>
