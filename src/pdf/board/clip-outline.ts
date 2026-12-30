/**
 * The adapter Edit sketch on a clip calls:
 *
 * - `clipOutlineOf(clip)`: the loops and masks a session starts from (a box or polygon region as
 *   one loop).
 * - `applyClipOutline(store, clipId, { loops, masks }, { pageRotationCw })`: Finish. Checks the
 *   outline (`outlineIssues`: closed simple loops apart from each other, masks inside the outline),
 *   then one undo step "Edit outline" that writes the region as `loops`, the masks and
 *   `outlineEdited`, with the placement recomputed so the page stays put on the board (DB24).
 *   Pass the clip's page `/Rotate` (`BoardScene.pageRotation(clip)`): the placement depends on it.
 *
 * Loops are page mm; a vertex's `bulge` makes the segment it starts an arc (`tan(sweep / 4)`,
 * positive counterclockwise), as the PDF sketch saves its chains.
 */
import { regionLoops } from '../../board/loops'
import type { BoardClip, BoardLoop, BoardLoopVertex, BoardMask } from '../../board/model'
import { type BoardOutlineIssue, outlineIssues } from '../../board/outline'
import type { BoardStore } from './board-store'
import { clipOutlineRefusal, editClipOutline } from './edits'

export type { BoardLoop, BoardLoopVertex, BoardMask, BoardOutlineIssue }

/** A clip's outline as a session edits it: the region's loops and the masks (page mm). */
export interface ClipOutline {
  loops: BoardLoop[]
  masks: BoardMask[]
}

/** The outline a session on `clip` starts from (copies). */
export function clipOutlineOf(clip: BoardClip): ClipOutline {
  return {
    loops: regionLoops(clip.source.region),
    masks: structuredClone(clip.masks ?? []),
  }
}

/** Why `outline` cannot be kept, one sentence per issue (empty when it can). */
export const clipOutlineReasons = (outline: ClipOutline): string[] => [
  ...new Set(
    outlineIssues({ region: { kind: 'loops', loops: outline.loops }, masks: outline.masks }).map(
      (issue) => issue.message,
    ),
  ),
]

/**
 * Finish of Edit sketch on clip `clipId`: validated, then one undo step (see the module comment).
 * A refusal changes nothing and gives the reasons to show.
 */
export function applyClipOutline(
  store: Pick<BoardStore, 'document' | 'run'>,
  clipId: string,
  outline: ClipOutline,
  options: { pageRotationCw?: number; label?: string } = {},
): { ok: true } | { ok: false; reasons: string[] } {
  const next = { region: { kind: 'loops' as const, loops: outline.loops }, masks: outline.masks }
  const refusal = clipOutlineRefusal(store.document, clipId, next)
  if (refusal)
    return {
      ok: false,
      reasons: refusal.issues.length
        ? [...new Set(refusal.issues.map((issue) => issue.message))]
        : [refusal.message],
    }
  const result = store.run(
    editClipOutline(clipId, next, options.pageRotationCw ?? 0),
    options.label ?? 'Edit outline',
  )
  return result.ok ? { ok: true } : { ok: false, reasons: [result.error] }
}
