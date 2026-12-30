/**
 * Leader commands of text boxes and callouts: Add Leader (L6), Delete Leader (L7) and a branch
 * moved to another side (L4, the knee drag's commit is the grip's own
 * `setMarkupGeometriesMutation`; this is the same edit as a command). Each is one undo step,
 * refused whole for a locked markup (`LOCKED_MARKUP_MESSAGE`), another kind or a leader that is
 * gone. The edits themselves are the pure geometry of `markups/geometry/leaders.ts`.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  type LeaderRef,
  withLeaderBranchMoved,
  withLeaderTip,
  withoutLeaderTip,
} from '../markups/geometry/leaders'
import type { PdfDocument } from '../model/document'
import type { PdfBoxSide, PdfMarkup, PdfTextFrameGeometry, Point2 } from '../model/markup'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import {
  type MarkupCommandOptions,
  markupById,
  refuse,
  refuseLocked,
  setMarkupGeometriesMutation,
} from './markups'

export const LEADER_KIND_MESSAGE = 'Select a text box or callout.'
export const LEADER_GONE_MESSAGE = 'The leader no longer exists.'

type TextFrameMarkup = Extract<PdfMarkup, { kind: 'text-box' | 'callout' }>

/** Whether `markup` takes leaders (a text box or a callout, L1). */
export const takesLeaders = (markup: PdfMarkup): markup is TextFrameMarkup =>
  markup.kind === 'text-box' || markup.kind === 'callout'

/** The text box or callout `id`; refuses a locked one, another kind or an unknown id. */
function frameById(candidate: PdfDocument, id: string): TextFrameMarkup {
  const markup = markupById(candidate, id)
  refuseLocked([markup])
  return takesLeaders(markup) ? markup : refuse(LEADER_KIND_MESSAGE)
}

/** Writes `geometry` as the markup's new geometry (one step with the rest of the mutation). */
const writeGeometry = (
  candidate: PdfDocument,
  base: PdfDocument,
  id: string,
  geometry: PdfTextFrameGeometry,
  options?: MarkupCommandOptions,
): void => setMarkupGeometriesMutation([{ id, geometry }], options)(candidate, base)

/**
 * Add Leader (L6): a leader from the side of the box nearest `tip` to `tip`, joining the branch
 * already on that side (its knee kept), else a new branch with its knee landed.
 */
export function addLeaderMutation(
  id: string,
  tip: Point2,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = frameById(candidate, id)
    if (!Number.isFinite(tip.x) || !Number.isFinite(tip.y)) refuse('The leader’s tip is not valid.')
    writeGeometry(candidate, base, id, withLeaderTip(markup.geometry, tip), options)
  }
}

export function addPdfLeader(
  history: PdfHistory,
  id: string,
  tip: Point2,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, addLeaderMutation(id, tip, options))
}

/**
 * Delete Leader (L7): the leader `ref` goes; a branch left without tips goes with it. The markup
 * stays, also with no leader left (a callout stays a callout, L1).
 */
export function deleteLeaderMutation(
  id: string,
  ref: LeaderRef,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = frameById(candidate, id)
    const geometry = withoutLeaderTip(markup.geometry, ref) ?? refuse(LEADER_GONE_MESSAGE)
    writeGeometry(candidate, base, id, geometry, options)
  }
}

export function deletePdfLeader(
  history: PdfHistory,
  id: string,
  ref: LeaderRef,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, deleteLeaderMutation(id, ref, options))
}

/**
 * The branch on side `from` moved to side `to` with its knee at `knee` (L4), merging into a branch
 * already there (which keeps its knee). Moving onto its own side changes nothing.
 */
export function moveLeaderBranchMutation(
  id: string,
  from: PdfBoxSide,
  to: PdfBoxSide,
  knee: Point2,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = frameById(candidate, id)
    const geometry =
      withLeaderBranchMoved(markup.geometry, from, to, knee) ?? refuse(LEADER_GONE_MESSAGE)
    if (geometry !== markup.geometry) writeGeometry(candidate, base, id, geometry, options)
  }
}

export function movePdfLeaderBranch(
  history: PdfHistory,
  id: string,
  from: PdfBoxSide,
  to: PdfBoxSide,
  knee: Point2,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, moveLeaderBranchMutation(id, from, to, knee, options))
}
