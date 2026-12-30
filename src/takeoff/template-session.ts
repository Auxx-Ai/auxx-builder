/**
 * A book's template edited from a project: what the Takeoff template screen commits to when no
 * book's history stands behind it. The screen commits synchronously, so an edit shows at once and
 * is written through the book's route after, one at a time and in order.
 *
 * - **Direct.** The person edits the book: each edit is a write, and Undo walks them as writes that
 *   take the template back, part by part, so a book moved on elsewhere refuses rather than loses work.
 *   A refused write reads the book again.
 * - **As a request (ED8).** The book has editors and this person is not one: the edits stay a draft
 *   here, shown as if made, and Send hands the whole session over as one request.
 *
 * Pure of React, so `template-tile.tsx` only draws it.
 */
import type { TakeoffTemplate } from './contract/template'
import { reviseTemplate, sameTemplate, type TemplateEdit } from './contract/template-edits'

/** What a write came to. */
export type TemplateWriteOutcome = { status: string } | { refusal: string }

export type TemplateSessionWrite = (
  edit: TemplateEdit,
  note?: string,
) => Promise<TemplateWriteOutcome>

export interface TemplateSessionState {
  template: TakeoffTemplate
  /** Edits waiting in a draft (as a request). */
  changes: number
  canUndo: boolean
  canRedo: boolean
}

export interface TemplateSession {
  state(): TemplateSessionState
  subscribe(listener: () => void): () => void
  /** The edit's own refusal, or null. */
  commit(edit: TemplateEdit): string | null
  undo(): void
  redo(): void
  /** A read of the book: taken unless a write on its way or a draft stands over it. */
  bookMoved(template: TakeoffTemplate): void
  /** As a request: the draft as one request. */
  send(note?: string): Promise<TemplateWriteOutcome>
  discard(): void
  /** Resolves once every write on its way has landed. */
  settled(): Promise<void>
}

export function createTemplateSession(options: {
  template: TakeoffTemplate
  requests: boolean
  write: TemplateSessionWrite
  reread(): Promise<TakeoffTemplate | null>
  onRefusal?(text: string): void
}): TemplateSession {
  const { requests, write, reread, onRefusal } = options
  /** The book as last read; a draft is what stands over it. */
  let base = options.template
  let shown = options.template
  let done: TakeoffTemplate[] = []
  let undone: TakeoffTemplate[] = []
  let writes = 0
  let turn: Promise<void> = Promise.resolve()
  const listeners = new Set<() => void>()
  let snapshot: TemplateSessionState | null = null

  const changed = () => {
    snapshot = null
    for (const listener of [...listeners]) listener()
  }

  const queue = (edit: TemplateEdit) => {
    writes += 1
    turn = turn.then(async () => {
      const outcome = await write(edit).catch((error: unknown) => ({
        refusal: error instanceof Error ? error.message : String(error),
      }))
      writes -= 1
      const refused = 'refusal' in outcome
      if (refused) onRefusal?.(outcome.refusal)
      if (writes) return
      // The last write landed: the book as it stands, and what a refusal took back is gone.
      const read = await reread().catch(() => null)
      if (!read || writes) return
      base = read
      shown = read
      if (refused) {
        done = []
        undone = []
      }
      changed()
    })
  }

  const move = (from: TakeoffTemplate[], to: TakeoffTemplate[]) => {
    const target = from.pop()
    if (!target) return
    to.push(shown)
    const before = shown
    shown = target
    if (!requests) queue(reviseTemplate({ before, template: target }))
    changed()
  }

  return {
    state() {
      snapshot ??= {
        template: shown,
        changes: requests ? done.length : 0,
        canUndo: done.length > 0,
        canRedo: undone.length > 0,
      }
      return snapshot
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    commit(edit) {
      let next: TakeoffTemplate
      try {
        next = edit(shown)
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
      if (sameTemplate(next, shown)) return null
      done.push(shown)
      undone = []
      shown = next
      if (!requests) queue(edit)
      changed()
      return null
    },
    undo: () => move(done, undone),
    redo: () => move(undone, done),
    bookMoved(template) {
      if (requests ? done.length > 0 : writes > 0) return
      base = template
      shown = template
      changed()
    },
    async send(note) {
      if (!done.length) return { status: 'unchanged' }
      const outcome = await write(reviseTemplate({ before: base, template: shown }), note).catch(
        (error: unknown) => ({
          refusal: error instanceof Error ? error.message : String(error),
        }),
      )
      if (!('refusal' in outcome)) {
        shown = base
        done = []
        undone = []
        changed()
      }
      return outcome
    },
    discard() {
      shown = base
      done = []
      undone = []
      changed()
    },
    settled: () => turn,
  }
}
