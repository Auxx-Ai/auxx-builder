/**
 * The PDF app lends what What changed in <issue> does to documents, so the agent's `resolve_impact`
 * does the same: Carry forward (the markups copied onto the new revision, one undo step on that
 * PDF) and a board clip's Update (the board's own Update, one undo step on the board). Absent while
 * the PDF app is not mounted (headless): those actions are refused.
 */
import type { IssuePair } from './register'

export interface ProjectIssueRunner {
  /** Copies `markupIds` of the older revision onto the newer one; the refusal, or null. */
  carry(pair: IssuePair, markupIds: readonly string[]): Promise<string | null>
  /** Updates clip `clipId` of board `boardId` to the newer revision; the refusal, or null. */
  updateClip(boardId: string, clipId: string, pair: IssuePair): Promise<string | null>
}

let lent: ProjectIssueRunner | null = null

/** Lends `runner`; returns the release, which clears it only while it is current. */
export function lendProjectIssueRunner(runner: ProjectIssueRunner): () => void {
  lent = runner
  return () => {
    if (lent === runner) lent = null
  }
}

/** The PDF app's runner, or null. */
export const projectIssueRunner = (): ProjectIssueRunner | null => lent
