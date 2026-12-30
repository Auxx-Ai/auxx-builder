/**
 * The arrow-key nudge of a board's selection, on the rule the builder and the PDF app share
 * (`src/shell/tools/selection-nudge`): one step is `NUDGE.stepPx` screen pixels at the zoom rounded
 * to 1, 2 or 5 × 10ⁿ board mm, Shift `NUDGE.largeFactor` times that; presses less than
 * `NUDGE.runGapMs` apart on the same selection are one undo step (the store's `mergeTag`). The
 * board's axes are the screen's (Y up), so an arrow moves the items the way it points. Locked items
 * stay; a selection with nothing movable is not nudged.
 */
import type { BoardDocument } from '../../board/document'
import { boardItemLocked } from '../../board/model'
import type { RunResult } from '../../shell/history/document-store'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  type NudgeDirection,
  type NudgeRun,
  nextNudgeRun,
  nudgeStep,
} from '../../shell/tools/selection-nudge'
import { moveItems } from './edits'

/** The kinds a nudge moves (frames are not selected yet). */
const NUDGED = new Set<string>(['clip', 'connector', 'markup', 'strip'])

export interface BoardNudgeInput {
  board: BoardDocument
  ids: readonly string[]
  direction: NudgeDirection
  large: boolean
  /** Board mm per CSS pixel at the canvas's zoom. */
  mmPerPixel: number
  previous: NudgeRun | null
  now: number
  newTag(): string
  run(mutate: HistoryMutation<BoardDocument>, label: string, mergeTag: string): RunResult
}

/** Nudges the selection; `run` is the run the press joined (null: nothing moved). */
export function nudgeBoardSelection(input: BoardNudgeInput): { run: NudgeRun | null } {
  const chosen = new Set(input.ids)
  const movable = input.board.items
    .filter((item) => chosen.has(item.id) && NUDGED.has(item.kind) && !boardItemLocked(item))
    .map((item) => item.id)
  const step = nudgeStep(input.mmPerPixel, input.large)
  if (!movable.length || !(step > 0)) return { run: null }
  const run = nextNudgeRun(input.previous, movable, input.now, input.newTag)
  const delta = { x: input.direction.x * step + 0, y: input.direction.y * step + 0 }
  input.run(moveItems(movable, delta), 'Nudge', run.tag)
  return { run }
}
