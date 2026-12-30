/**
 * Confirm asks first while a shift is detected and not fixed: one wording and one rule for Project
 * › Levels and grids and the Drawing index's Levels tab, here because the page may not import
 * `src/pdf`. Confirm before the rule leaves the floors wrong, and a rule added later does not
 * repair them (`pdf/drawing-index/level-review-shift-order.test.ts`). Pure apart from the `ask` and
 * `openRevisionLinks` it is given.
 */
import { shiftReaches } from '../persistence/level-shifts'
import type { ConfirmResult } from './hooks/use-confirm'
import type { LevelReviewShiftNotice } from './level-review-port'

/** The answers to the dialog: Check revision links… is the third button of `useConfirm`. */
export interface ShiftWarningOptions {
  title: string
  description: string
  confirmText: string
  alternateText: string
  destructive: true
}

/**
 * The shifts a Confirm runs into: every one for Confirm all (`names` null), and for Confirm on rows
 * those reaching one of the names of the levels chosen.
 */
export function shiftsInTheWay(
  notices: readonly LevelReviewShiftNotice[],
  names: readonly string[] | null,
): LevelReviewShiftNotice[] {
  if (!names) return [...notices]
  return notices.filter((notice) => names.some((name) => shiftReaches(notice.shift, name)))
}

/** The dialog over `notices`, naming each shift. */
export function shiftWarningOptions(
  notices: readonly LevelReviewShiftNotice[],
): ShiftWarningOptions {
  const several = notices.length > 1
  return {
    title: several ? 'Fix these level shifts first?' : 'Fix this level shift first?',
    description: `${notices.map((notice) => notice.text).join(' ')} Confirming now puts floors in the wrong place: views end up on the wrong levels, with an extra level, and a rule added afterward can’t repair ${several ? 'them' : 'it'}.`,
    confirmText: 'Confirm anyway',
    alternateText: 'Check revision links…',
    destructive: true,
  }
}

/**
 * Whether Confirm goes ahead: at once with no shift in the way, else as the person answers; Check
 * revision links… opens that dialog on the first shift's issue, and Confirm does not run.
 */
export async function confirmPastShifts(
  ask: (options: ShiftWarningOptions) => Promise<ConfirmResult>,
  notices: readonly LevelReviewShiftNotice[],
  names: readonly string[] | null,
  openRevisionLinks: (issueId: string) => void,
): Promise<boolean> {
  const inTheWay = shiftsInTheWay(notices, names)
  const [first] = inTheWay
  if (!first) return true
  const answer = await ask(shiftWarningOptions(inTheWay))
  if (answer === 'alternate') openRevisionLinks(first.issueId)
  return answer === true
}
