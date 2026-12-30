/**
 * What the markup type and measurement type commands share (`markup-types.ts`,
 * `measurement-types.ts`): the options of a command that adds an item, the copy name of a
 * duplicated type, the stamping of the followers a type edit changed, and running an adding command
 * on a history.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import type { MarkupCommandOptions } from './markups'

/** The options of a command that adds an item; `onAdded` gets its id. */
export type AddedOptions = MarkupCommandOptions & { onAdded?: (id: string) => void }

/** The next "<name> <n>" (from 2) that `taken` does not refuse. */
export function nextCopyName(name: string, taken: (candidate: string) => boolean): string {
  for (let n = 2; ; n++) if (!taken(`${name} ${n}`)) return `${name} ${n}`
}

/** Writes the chain on every one of `followers` (`materialize`); stamps those that changed. */
export function stampFollowers<T extends { modifiedAt: string }>(
  followers: readonly T[],
  materialize: (follower: T) => boolean,
  now: string,
): void {
  for (const follower of followers) if (materialize(follower)) follower.modifiedAt = now
}

/** Runs a mutation that adds one type; returns its id when committed. */
export function withAdded(
  history: PdfHistory,
  make: (onAdded: (id: string) => void) => HistoryMutation<PdfDocument>,
): { result: PdfCommandResult; typeId: string | null } {
  let typeId: string | null = null
  const result = runPdfCommand(
    history,
    make((id) => (typeId = id)),
  )
  return { result, typeId: result.status === 'committed' ? typeId : null }
}
