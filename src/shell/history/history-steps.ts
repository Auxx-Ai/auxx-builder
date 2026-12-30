/** What every document a history holds carries: the revision it is and the one it came from. */
export interface HistoryDocument {
  readonly revisionId: string
  readonly parentRevisionId: string | null
}

export interface Entry<D, C = unknown> {
  before: D
  after: D
  /** What the step changed, when its commit had a change set (`HistoryDraft`). */
  changes?: C
  /** The run a commit belongs to (`CommitOptions.mergeTag`); absent for an ordinary commit. */
  tag?: string
  /** The step's name (`CommitOptions.label`); session-only, never in a snapshot. */
  label?: string
  /**
   * Replay mode: the step's own token, kept when the step is rewritten (a merged run, a change
   * outside Undo), by which `DocumentHistory.dropStep` finds it. Session-only, never in a snapshot.
   */
  key?: object
  /**
   * Replay mode: an accepted edit session's own steps, oldest first (`DocumentHistory.acceptSession`).
   * Each holds its own change (the documents just before and after it), so Undo and Redo of the
   * session apply those changes alone, never what other people changed between them, which the
   * outer `before` to `after` spans. Session-only, never in a snapshot.
   */
  parts?: Entry<D, C>[]
}
export interface Session<S> {
  past: number
  future: number
  floor?: number
  scope?: S
}

/**
 * Whether `a` is `b` or a new revision of it (`revise`): every field other than the revision ids
 * is the same object. A pointer comparison per top-level field.
 */
export function sameRevisionContent(a: HistoryDocument, b: HistoryDocument): boolean {
  if (a === b) return true
  const x = a as unknown as Record<string, unknown>,
    y = b as unknown as Record<string, unknown>
  const keys = Object.keys(x)
  if (keys.length !== Object.keys(y).length) return false
  for (const key of keys)
    if (
      key !== 'revisionId' &&
      key !== 'parentRevisionId' &&
      (!Object.hasOwn(y, key) || x[key] !== y[key])
    )
      return false
  return true
}

/** Only compose a contiguous run. A non-undoable edit can leave a gap anywhere. */
export function sessionChanges<D extends HistoryDocument, C>(
  past: readonly Entry<D, C>[],
  start: number,
  current: D,
  kind: { compose?(first: C, second: C): C },
): C | undefined {
  let changes: C | undefined
  for (let i = start; i < past.length; i++) {
    const entry = past[i]
    const next = past[i + 1]?.before ?? current
    if (entry.changes === undefined || !sameRevisionContent(entry.after, next)) return undefined
    if (changes === undefined) changes = entry.changes
    else if (kind.compose) changes = kind.compose(changes, entry.changes)
    else return undefined
  }
  return changes
}
