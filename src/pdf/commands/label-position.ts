/**
 * Moving labels: a label's own place as an offset in the frame of what it labels (`labelOffset`,
 * `src/pdf/markups/label-place.ts`), and Reset label position; a label's own turn
 * (`labelRotationDeg`, LB28). Each is one atomic `PdfHistory` step over every markup named; a
 * markup that takes no label (`takesLabel`) or is locked refuses the whole step. Nothing here moves
 * geometry.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { normalizeLabelRotation } from '../markups/label-place'
import { type PdfLabelLeader, type PdfLabelOffset, takesLabel } from '../model/label-text'
import type { PdfMarkup } from '../model/markup'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import {
  type MarkupCommandOptions,
  markupCommandTime,
  markupsById,
  refuse,
  refuseLocked,
} from './markups'

export const LABEL_POSITION_ONLY_MESSAGE = 'Only labeled markups have a label position.'

/** One label's new place: an offset, or null for its default place. */
export interface PdfLabelOffsetEdit {
  id: string
  offset: PdfLabelOffset | null
}

function labelledById(candidate: PdfDocument, ids: readonly string[]): PdfMarkup[] {
  const markups = markupsById(candidate, ids)
  if (!markups.every((markup) => takesLabel(markup.kind))) refuse(LABEL_POSITION_ONLY_MESSAGE)
  refuseLocked(markups)
  return markups
}

const sameOffset = (a: PdfLabelOffset | undefined, b: PdfLabelOffset | undefined): boolean =>
  a?.alongMm === b?.alongMm && a?.acrossMm === b?.acrossMm

/** Writes `offset` on `markup` (deleting it for null); true when it changed. */
function writeOffset(markup: PdfMarkup, offset: PdfLabelOffset | null, now: string): boolean {
  const next = offset ? { alongMm: offset.alongMm, acrossMm: offset.acrossMm } : undefined
  if (sameOffset(markup.labelOffset, next)) return false
  if (next) markup.labelOffset = next
  else delete markup.labelOffset
  markup.modifiedAt = now
  return true
}

/** Sets the labels' places (the text grip's drag, LB18); null puts a label home. */
export function setLabelOffsetMutation(
  edits: readonly PdfLabelOffsetEdit[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    for (const edit of edits)
      if (
        edit.offset &&
        !(Number.isFinite(edit.offset.alongMm) && Number.isFinite(edit.offset.acrossMm))
      )
        refuse('A label position must be finite.')
    const markups = labelledById(
      candidate,
      edits.map((edit) => edit.id),
    )
    const now = markupCommandTime(options)
    const byId = new Map(markups.map((markup) => [markup.id, markup]))
    for (const edit of edits) {
      const markup = byId.get(edit.id)
      if (markup) writeOffset(markup, edit.offset, now)
    }
  }
}

/** Reset label position (LB20): the labels of `ids` back at their default places. */
export function resetLabelPositionMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = labelledById(candidate, ids)
    const now = markupCommandTime(options)
    for (const markup of markups) writeOffset(markup, null, now)
  }
}

/** Sets the turn of the labels of `ids`, degrees (LB28); null is Auto. One undo step. */
export function setLabelRotationMutation(
  ids: readonly string[],
  degrees: number | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (degrees !== null && !Number.isFinite(degrees)) refuse('A label rotation must be finite.')
    const markups = labelledById(candidate, ids)
    const now = markupCommandTime(options)
    const next = degrees === null ? undefined : normalizeLabelRotation(degrees)
    for (const markup of markups) {
      if (markup.labelRotationDeg === next) continue
      if (next === undefined) delete markup.labelRotationDeg
      else markup.labelRotationDeg = next
      markup.modifiedAt = now
    }
  }
}

/** Sets the own leader of the labels of `ids` (LB32); null follows their type. One undo step. */
export function setLabelLeaderMutation(
  ids: readonly string[],
  leader: PdfLabelLeader | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = labelledById(candidate, ids)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      if ((markup.labelLeader ?? null) === leader) continue
      if (leader === null) delete markup.labelLeader
      else markup.labelLeader = leader
      markup.modifiedAt = now
    }
  }
}

/** The own leader `markups` share, Mixed where they differ; undefined follows the type (LB32). */
export function labelLeaderState(markups: readonly PdfMarkup[]): {
  value: PdfLabelLeader | undefined
  mixed: boolean
} {
  const leaders = new Set(markups.map((markup) => markup.labelLeader))
  return leaders.size > 1
    ? { value: undefined, mixed: true }
    : { value: markups[0]?.labelLeader, mixed: false }
}

/** The turn `markups` share, Mixed where they differ; undefined is Auto (LB28). */
export function labelRotationState(markups: readonly PdfMarkup[]): {
  value: number | undefined
  mixed: boolean
} {
  const turns = new Set(markups.map((markup) => markup.labelRotationDeg))
  return turns.size > 1
    ? { value: undefined, mixed: true }
    : { value: markups[0]?.labelRotationDeg, mixed: false }
}

export const setPdfLabelOffsets = (
  history: PdfHistory,
  edits: readonly PdfLabelOffsetEdit[],
  options?: MarkupCommandOptions,
): PdfCommandResult => runPdfCommand(history, setLabelOffsetMutation(edits, options))

export const resetPdfLabelPositions = (
  history: PdfHistory,
  ids: readonly string[],
  options?: MarkupCommandOptions,
): PdfCommandResult => runPdfCommand(history, resetLabelPositionMutation(ids, options))

/** Whether any of `markups` has a label away from its default place (Reset label position shown). */
export const hasMovedLabel = (markups: readonly PdfMarkup[]): boolean =>
  markups.some((markup) => markup.labelOffset !== undefined)
