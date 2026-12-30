/**
 * The revision alignment queue in the background work card: one row while revised sheets are
 * aligned ("Aligning 6 revised sheets with their earlier revisions: 2 of 6"), whose end state is
 * the result once the queue is idle ("6 revised sheets aligned…; 1 to check"), attention when there
 * are sheets to check. The card opens by itself when it runs with no intake. Started once by the
 * app's intake runner (`createProjectIntakeRunner`), whichever app the drop came from.
 */
import type { BackgroundRow } from '../../ui/background-work/rows'
import { removeBackgroundRow, setBackgroundRow } from '../../ui/background-work/store'
import {
  onRevisionAlignmentProgress,
  type RevisionAlignmentProgress,
  revisionAlignmentCount,
  revisionAlignmentResultText,
  revisionAlignmentRunningText,
} from './alignment-progress'

const ROW_ID = 'revision-alignment'

const row = (state: BackgroundRow['state'], line: string, share: number | null): BackgroundRow => ({
  id: ROW_ID,
  kind: 'comparing',
  state,
  label: 'Comparing revisions',
  line,
  share,
  timeLeft: null,
  // Progress of work already handed on, not a new drop (FLT8).
  quiet: true,
})

/** The row of `progress`: while it runs, its result, or null when nothing was aligned. */
export function revisionAlignmentRow(progress: RevisionAlignmentProgress): BackgroundRow | null {
  const running = revisionAlignmentRunningText(progress)
  if (running) {
    const count = revisionAlignmentCount(progress)
    return row('running', running, count?.total ? count.done / count.total : null)
  }
  const result = revisionAlignmentResultText(progress)
  return result ? row(result.warning ? 'attention' : 'done', result.text, null) : null
}

let watching = false

/** Shows the queue's progress and result as the row from now on (once per page). */
export function watchRevisionAlignment(): void {
  if (watching) return
  watching = true
  let running = false
  onRevisionAlignmentProgress((progress) => {
    const next = revisionAlignmentRow(progress)
    if (next?.state === 'running') {
      running = true
      setBackgroundRow(next)
      return
    }
    if (!running) return
    running = false
    if (next) setBackgroundRow(next)
    else removeBackgroundRow(ROW_ID)
  })
}
