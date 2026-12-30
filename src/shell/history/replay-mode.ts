/**
 * Replay merging of a `DocumentHistory`: the types the history needs of `src/live`, and the parts
 * of replay mode that are plain functions of the history's undo steps. The shell may not import
 * `src/live` (`shell-only-shared`), so what the history needs of it is declared here as structural
 * twins of `src/live/ops.ts` (`LiveOp`) and `src/live/replay/types.ts`. A `DocumentHistory` is a
 * `ReplayHistory` of that file (`src/live/replay/replay.test.ts` holds the two together).
 */

import type { Entry, Session } from './history-steps'

type ReplayJson = null | boolean | number | string | ReplayJson[] | { [key: string]: ReplayJson }
type ReplayPath = readonly { c: string; id: string }[]
export type HistoryOp =
  | { op: 'set'; at: ReplayPath; field: readonly string[]; value?: ReplayJson }
  | {
      op: 'insert'
      at: ReplayPath
      collection: string
      record: { [key: string]: ReplayJson }
      after: { id: string; order?: number } | null
    }
  | { op: 'remove'; at: ReplayPath }
  | { op: 'move'; at: ReplayPath; after: { id: string } | null }
export interface HistoryReplayNote {
  type: 'gone' | 'renumbered' | 'dependents' | 'kind'
  ids: string[]
  detail?: string
}
/** `ReplayKind`: the kind's operation spec and how an edit's own change is applied again. */
export interface HistoryReplayKind<D> {
  readonly spec: object
  replay(
    candidate: D,
    base: D,
    intent: readonly HistoryOp[],
    context?: HistoryReplayContext<D>,
  ): HistoryReplayNote[]
}
/** `ReplayContext`: the document the edit was made on, and what other tabs changed since. */
export interface HistoryReplayContext<D> {
  madeOn: D
  remote: readonly HistoryOp[]
  ops?: readonly HistoryOp[]
  batches?: readonly { userId: string; seq: number; ops: readonly HistoryOp[] }[]
}
/** `ReplayEngine`: the operation functions of `src/live`, handed over with the kind. */
export interface HistoryReplayEngine {
  diff(spec: object, before: object, after: object): HistoryOp[]
  change(spec: object, candidate: object, from: object, to: object): HistoryOp[]
  /**
   * The ids of the records `ops` set fields of or remove whose value there differs between `from`
   * and `to` (a field's value, or the record gone); optional.
   */
  changedSince?(spec: object, ops: readonly HistoryOp[], from: object, to: object): string[]
}
/** `ReplayRefused`, told by its name. */
export type HistoryReplayRefusal = Error & {
  readonly reason: 'gone' | 'taken' | 'invalid' | 'conflict'
  readonly ids: readonly string[]
  readonly by: readonly string[]
  readonly sketch?: boolean
}
/**
 * A `ReplayRefused` made here (the shell cannot import its class): told by its name and fields.
 * `sketch`: a session's Finish refused because what it was worked out from changed (LD3).
 */
function replayRefusal(
  reason: HistoryReplayRefusal['reason'],
  message: string,
  ids: readonly string[],
  sketch?: boolean,
): HistoryReplayRefusal {
  const error = new Error(message) as Error & Record<string, unknown>
  error.name = 'ReplayRefused'
  error.reason = reason
  error.ids = ids
  error.by = []
  if (sketch) error.sketch = true
  return error as unknown as HistoryReplayRefusal
}
/** The message of a session's Finish refused because what it was worked out from changed. */
export const SESSION_START_CHANGED =
  'Somebody else changed what you were editing while you edited it.'
export type HistoryReplayResult<D> =
  | { status: 'committed'; document: D; notes: HistoryReplayNote[] }
  | { status: 'no-change'; notes: HistoryReplayNote[] }
  | { status: 'rejected'; errors: string[]; refusal?: HistoryReplayRefusal }
export const isReplayRefusal = (error: unknown): error is HistoryReplayRefusal =>
  error instanceof Error && error.name === 'ReplayRefused'

/**
 * The refusal of a commit worked out from `startedOn` (`CommitOptions.startedOn`, LD3) when a field
 * its `intent` sets, or a record it removes, differs between `startedOn` and `current`; null when
 * nothing does, or the engine cannot tell.
 */
export function startedOnRefusal(
  engine: HistoryReplayEngine | null,
  spec: object,
  intent: readonly HistoryOp[],
  startedOn: object,
  current: object,
): { status: 'rejected'; errors: string[]; refusal: HistoryReplayRefusal } | null {
  const ids = engine?.changedSince?.(spec, intent, startedOn, current) ?? []
  if (!ids.length) return null
  return {
    status: 'rejected',
    errors: [SESSION_START_CHANGED],
    refusal: replayRefusal('conflict', SESSION_START_CHANGED, ids, true),
  }
}

/** The undo step a commit, Undo or Redo made in replay mode, by its entry's token. */
export interface StepMade {
  action: 'commit' | 'undo' | 'redo'
  key: object
}

/**
 * `DocumentHistory.dropStep` on its undo steps (`past`, `future`, changed in place) and open
 * `session`: forgets the step `made` names. False when it is not found there.
 */
export function dropMadeStep<D, C>(
  past: Entry<D, C>[],
  future: Entry<D, C>[],
  session: Session<unknown> | null,
  made: StepMade,
): boolean {
  // By the step's token: a merged run and a change outside Undo rewrite the entry itself.
  const find = (list: Entry<D, C>[]) => list.findIndex((entry) => entry.key === made.key)
  // A commit inside an accepted session's step: that part goes; the step when it was the last.
  if (made.action === 'commit')
    for (const list of [past, future])
      for (let i = 0; i < list.length; i++) {
        const parts = list[i].parts
        const at = parts?.findIndex((part) => part.key === made.key) ?? -1
        if (!parts || at < 0) continue
        const rest = parts.filter((_, index) => index !== at)
        if (!rest.length) list.splice(i, 1)
        else
          list[i] = {
            ...list[i],
            before: rest[0].before,
            after: rest[rest.length - 1].after,
            parts: rest,
          }
        return true
      }
  const floor = session ? session.past : 0
  const inPast = find(past)
  const inFuture = find(future)
  switch (made.action) {
    case 'commit':
      if (inPast >= floor && inPast >= 0) {
        past.splice(inPast, 1)
        if (session?.floor !== undefined && inPast < session.floor) session.floor--
        future.length = 0
        if (session) session.future = 0
      } else if (inFuture >= 0) future.splice(0, inFuture + 1)
      else return false
      break
    case 'undo':
      if (inFuture < 0) return false
      past.push(...future.splice(inFuture, 1))
      break
    case 'redo':
      if (inPast < floor || inPast < 0) return false
      future.push(...past.splice(inPast, 1))
      break
  }
  if (session && future.length < session.future) session.future = future.length
  return true
}
