/**
 * A history candidate is a private copy of the committed document that the history throws away
 * when the edit throws. A command that would copy the document again to roll back its own failure
 * (`pipingEdit` of the pipe commands) may instead change such a candidate in place, while the
 * history's `run` holds it here (`withDisposableDraft`): a throw that reaches the history rejects
 * the candidate anyway. A command that edits in place and throws marks the candidate spoiled
 * (`spoilDraft`); when the edit swallowed that throw and finished, the history runs it again on a
 * fresh copy with no draft held, so every command copies as before and nothing half-done is kept.
 */

interface DraftScope {
  /** The candidate the history's edit changes. */
  draft: object
  /** The committed document the candidate is a copy of (frozen): to read, never to change. */
  base: object
  spoiled: boolean
}

let scope: DraftScope | null = null

/**
 * Runs `run` with `draft` held as a disposable candidate of `base`; returns whether a command that
 * edited it in place threw (`spoilDraft`). Nested calls restore the outer scope.
 */
export function withDisposableDraft(draft: object, base: object, run: () => void): boolean {
  const outer = scope
  const own: DraftScope = { draft, base, spoiled: false }
  scope = own
  try {
    run()
  } finally {
    scope = outer
  }
  return own.spoiled
}

/**
 * The committed document `doc` is a disposable candidate of, when `doc` is the candidate the
 * history's edit is running on (`withDisposableDraft`); otherwise undefined, and the command
 * copies before it changes anything.
 */
export function disposableBase<D extends object>(doc: D): D | undefined {
  return scope?.draft === doc ? (scope.base as D) : undefined
}

/** Marks the held candidate `doc` as left half-changed by a command that threw. */
export function spoilDraft(doc: object): void {
  if (scope?.draft === doc) scope.spoiled = true
}
