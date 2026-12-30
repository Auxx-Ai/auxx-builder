/**
 * The grid's short list of its own edits (decision 2): each write's undo targets, undone one at a
 * time, since Edit › Undo goes to the active tab and a background file is not one. A paste over
 * several files has one target per file, so it undoes file by file, and no new history exists: the
 * steps stay in the histories of what changed, in memory until a reload.
 */
import type { TakeoffUndoOutcome, TakeoffUndoTarget } from './contract/write-port'

/** A step of the list: a write's (promotion steps are gone with promote formula). */
export type TakeoffUndoStep = TakeoffUndoTarget

/** Steps kept: older ones stay in their own histories. */
const LIST_LENGTH = 100

export class TakeoffUndoList {
  private done: TakeoffUndoStep[] = []
  private undone: TakeoffUndoStep[] = []

  constructor(
    private readonly move: (target: TakeoffUndoStep, redo: boolean) => Promise<TakeoffUndoOutcome>,
  ) {}

  /** Records steps a write made; a new edit clears what could be redone. */
  push(targets: readonly (TakeoffUndoStep | null | undefined)[]): void {
    const steps = targets.filter((target): target is TakeoffUndoStep => !!target)
    if (!steps.length) return
    this.done.push(...steps)
    this.done.splice(0, Math.max(0, this.done.length - LIST_LENGTH))
    this.undone = []
  }

  get canUndo(): boolean {
    return !!this.done.length
  }

  get canRedo(): boolean {
    return !!this.undone.length
  }

  /** Undoes the newest step; refused, it stays where it was unless it is gone. */
  undo(): Promise<TakeoffUndoOutcome> {
    return this.step(this.done, this.undone, false)
  }

  redo(): Promise<TakeoffUndoOutcome> {
    return this.step(this.undone, this.done, true)
  }

  private async step(
    from: TakeoffUndoStep[],
    to: TakeoffUndoStep[],
    redo: boolean,
  ): Promise<TakeoffUndoOutcome> {
    const target = from.at(-1)
    if (!target)
      return {
        ok: false,
        refusal: {
          code: 'gone',
          message: redo ? 'Nothing here to redo.' : 'Nothing here to undo.',
        },
      }
    const outcome = await this.move(target, redo)
    if (outcome.ok) {
      from.pop()
      to.push(target)
    } else if (outcome.refusal.code === 'gone') from.pop()
    return outcome
  }
}
