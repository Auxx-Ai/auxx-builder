/**
 * What the revision alignment queue (`runner.ts`) has done this session, for its progress and its
 * result in the app (the project tab's bar, a row of the background work card): the queue's status
 * plus a tally of the alignments found (`auto-good`), found but poor (`auto-poor`: the markups
 * follow, flagged "check alignment") and failed (the markups stay on their revision until a person
 * aligns it). React-free; `alignment-row.ts` and the bar subscribe.
 *
 * The bulletin's split: intake cannot tell a revised sheet from one reissued without change (only
 * the Compare after the alignment can), so intake's own summary (`ProjectIntakeSummary.sheets`)
 * says what it knows (added, received again, already current) and this tally counts `revised` and
 * `reissued` as the Compares end. Intake notes each volume's received drawings with its items
 * (`noteRevisionAlignmentReceived`), so the result reads "Bulletin 3: 312 sheets received, 6
 * revised, 3 new, 303 reissued without change". A sheet not compared (the alignment failed, its
 * file could not be read) counts as revised, as `issueSheetStatuses` reads it.
 */
import type { SheetIndexQueueStatus } from '../drawing-index/sheet-queue'
import type { IntakeReceived } from '../intake/intake'
import type { RevisionAlignmentResult } from './job'

export interface RevisionAlignmentTally {
  good: number
  poor: number
  failed: number
  /** Items that threw (unreadable files, storage errors). */
  errors: number
  /** Compared with no change outside the title block. */
  reissued: number
  /**
   * The volumes whose revisions this run compares, as intake counted them (`revisions`: the items
   * it queued). Empty when the run's items came from elsewhere.
   */
  received: (IntakeReceived & { revisions: number })[]
}

export interface RevisionAlignmentProgress {
  status: SheetIndexQueueStatus
  tally: RevisionAlignmentTally
}

const EMPTY_STATUS: SheetIndexQueueStatus = { queued: 0, running: 0, done: 0, failed: 0 }
const emptyTally = (): RevisionAlignmentTally => ({
  good: 0,
  poor: 0,
  failed: 0,
  errors: 0,
  reissued: 0,
  received: [],
})

let status: SheetIndexQueueStatus = EMPTY_STATUS
let tally: RevisionAlignmentTally = emptyTally()
const listeners = new Set<(progress: RevisionAlignmentProgress) => void>()

const notify = () => {
  const progress = revisionAlignmentProgress()
  for (const listener of listeners) listener(progress)
}

/** The progress now. */
export const revisionAlignmentProgress = (): RevisionAlignmentProgress => ({ status, tally })

/** Calls `listener` after each change; returns the unsubscribe. */
export function onRevisionAlignmentProgress(
  listener: (progress: RevisionAlignmentProgress) => void,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The queue's status changed (the runner forwards `SheetIndexQueue.subscribe`). */
export function noteRevisionAlignmentStatus(next: SheetIndexQueueStatus): void {
  // A new run after the last one ended starts a new tally.
  const idle = status.queued === 0 && status.running === 0
  if (idle && (next.queued > 0 || next.running > 0)) tally = emptyTally()
  status = next
  notify()
}

/** An item ended with an alignment record. */
export function noteRevisionAligned(result: RevisionAlignmentResult & { status: 'aligned' }): void {
  const confidence = result.outcome.alignment.confidence
  tally = {
    ...tally,
    ...(confidence === 'failed'
      ? { failed: tally.failed + 1 }
      : confidence === 'auto-poor'
        ? { poor: tally.poor + 1 }
        : { good: tally.good + 1 }),
    ...(result.change === 'reissued' ? { reissued: tally.reissued + 1 } : {}),
  }
  notify()
}

/**
 * A volume's drawings handed to the queue (`revisions` items, queued just before): counted into
 * this run's result. Ignored when the queue is idle (its items had been aligned already).
 */
export function noteRevisionAlignmentReceived(
  received: IntakeReceived & { revisions: number },
): void {
  if (!status.queued && !status.running) return
  tally = { ...tally, received: [...tally.received, received] }
  notify()
}

/** An item threw. */
export function noteRevisionAlignmentError(): void {
  tally = { ...tally, errors: tally.errors + 1 }
  notify()
}

/** Back to nothing (tests). */
export function resetRevisionAlignmentProgress(): void {
  status = EMPTY_STATUS
  tally = emptyTally()
  notify()
}

const sheets = (n: number) => (n === 1 ? '1 revised sheet' : `${n} revised sheets`)
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/** The issue's name when every volume of the run came with the same one, else null. */
const issueOf = (received: RevisionAlignmentTally['received']) => {
  const names = new Set(received.map((each) => each.issueName))
  const [name] = names
  return names.size === 1 ? (name ?? null) : null
}

/** How far the run is: items finished of all it held; null while idle. */
export function revisionAlignmentCount(
  progress: RevisionAlignmentProgress,
): { done: number; total: number } | null {
  const { queued, running } = progress.status
  if (!queued && !running) return null
  const { good, poor, failed, errors } = progress.tally
  const total = good + poor + failed + errors + queued + running
  return { done: total - queued - running, total }
}

/**
 * "Bulletin 3: comparing 309 sheets received again with their earlier revisions: 120 of 309" while
 * running (intake noted the volume), "Aligning 6 revised sheets with their earlier revisions: 2 of
 * 6" for items from elsewhere; else null.
 */
export function revisionAlignmentRunningText(progress: RevisionAlignmentProgress): string | null {
  const { queued, running } = progress.status
  if (!queued && !running) return null
  const finished = progress.tally.good + progress.tally.poor + progress.tally.failed
  const total = finished + progress.tally.errors + queued + running
  const count = `${total - queued - running} of ${total}`
  if (!progress.tally.received.length)
    return `Aligning ${sheets(total)} with their earlier revisions: ${count}`
  const issue = issueOf(progress.tally.received)
  const text = `${plural(total, 'sheet')} received again with their earlier revisions: ${count}`
  return issue ? `${issue}: comparing ${text}` : `Comparing ${text}`
}

/**
 * The bulletin's split once the queue is idle: "Bulletin 3: 312 sheets received, 6 revised, 3 new,
 * 303 reissued without change" (null when intake noted no volume for the run). Revised is every
 * sheet received again and not found reissued (not compared counts as revised); sheets byte-identical
 * to their current revision are "already current".
 */
export function revisionAlignmentSplitText(tally: RevisionAlignmentTally): string | null {
  if (!tally.received.length) return null
  const sum = (pick: (each: RevisionAlignmentTally['received'][number]) => number) =>
    tally.received.reduce((total, each) => total + pick(each), 0)
  const revisions = sum((each) => each.revisions)
  const added = sum((each) => each.added)
  const unchanged = sum((each) => each.unchanged)
  const reissued = Math.min(tally.reissued, revisions)
  const parts = [
    `${plural(revisions + added + unchanged, 'sheet')} received`,
    `${revisions - reissued} revised`,
    ...(added ? [`${added} new`] : []),
    ...(reissued ? [`${reissued} reissued without change`] : []),
    ...(unchanged ? [`${unchanged} already current`] : []),
  ]
  const issue = issueOf(tally.received)
  return `${issue ? `${issue}: ` : ''}${parts.join(', ')}`
}

/**
 * The result once the queue is idle: the bulletin's split when intake noted its volumes
 * (`revisionAlignmentSplitText`), else "6 revised sheets aligned with their earlier revisions",
 * with the poor and failed counts; null when nothing was aligned in this run.
 */
export function revisionAlignmentResultText(
  progress: RevisionAlignmentProgress,
): { text: string; warning: boolean } | null {
  const { good, poor, failed, errors } = progress.tally
  const total = good + poor + failed + errors
  if (!total) return null
  const split = revisionAlignmentSplitText(progress.tally)
  const parts = split ? [split] : [`${sheets(good + poor)} aligned with their earlier revisions`]
  if (poor) parts.push(`${poor} to check`)
  if (failed)
    parts.push(
      `${failed} could not be aligned (their markups stay on the earlier revision until you align them)`,
    )
  if (errors) parts.push(`${errors} could not be read`)
  return { text: `${parts.join('; ')}.`, warning: poor + failed + errors > 0 }
}
