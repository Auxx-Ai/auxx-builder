/**
 * Neighbour changes: what a register edit (an insert by intake or Bring in issue, later Move and
 * Delete) did to the order of each sheet's revisions, for the re-alignment and Compare recompute of
 * D4. Pure.
 *
 * Per sheet whose order changed, the revisions whose **revision before** is now a different one,
 * with the old and the new one before: a new revision (`added`, nothing before it until now), the
 * revision after an inserted or removed one, a revision now first (its new before null: it loses
 * its alignment). `current` says whether the sheet's current (last) revision changed; only an
 * insert at the end supersedes the current revision (a snapshot, as before issue order).
 *
 * Sheets new to the register (no order before) and sheets removed from it are not listed.
 */
import type { ProjectSheet } from '../../persistence/project-register'

/** A revision, by its page. */
export interface RevisionRef {
  documentId: string
  pageId: string
}

/** One revision whose revision before changed. */
export interface NeighbourRevision {
  revision: RevisionRef
  /** The revision before it until now; null: it was first, or is new (`added`). */
  oldBefore: RevisionRef | null
  /** The revision before it now; null: it is now first (no alignment). */
  newBefore: RevisionRef | null
  /** The revision is new with this edit. */
  added: boolean
}

/** One sheet whose order of revisions changed. */
export interface NeighbourChange {
  sheetId: string
  /** The revisions whose revision before changed, in the sheet's (new) order. */
  revisions: NeighbourRevision[]
  /** The sheet's current revision is now a different one. */
  current: boolean
}

/** A sheet's revisions as refs, oldest first: the order a later `neighbourChanges` compares to. */
export const revisionOrder = (sheet: Pick<ProjectSheet, 'revisions'>): RevisionRef[] =>
  sheet.revisions.map((revision) => ({
    documentId: revision.documentId,
    pageId: revision.pageId,
  }))

/** Every sheet's order (`revisionOrder`), by id: taken before an edit of the whole register. */
export const registerOrder = (
  sheets: readonly Pick<ProjectSheet, 'id' | 'revisions'>[] | undefined,
): Map<string, RevisionRef[]> =>
  new Map((sheets ?? []).map((sheet) => [sheet.id, revisionOrder(sheet)]))

const keyOf = (ref: RevisionRef) => `${ref.documentId}\u0000${ref.pageId}`
const sameRef = (a: RevisionRef | null, b: RevisionRef | null) =>
  a === b || (!!a && !!b && a.documentId === b.documentId && a.pageId === b.pageId)

/**
 * The neighbour changes between `before` (sheet id → its revisions' order before the edit; only
 * these sheets are compared) and `after` (the register after it). Sheets with no change are left
 * out; the result is in `after`'s sheet order.
 */
export function neighbourChanges(
  before: ReadonlyMap<string, readonly RevisionRef[]>,
  after: readonly Pick<ProjectSheet, 'id' | 'revisions'>[],
): NeighbourChange[] {
  const changes: NeighbourChange[] = []
  for (const sheet of after) {
    const old = before.get(sheet.id)
    if (!old) continue
    const oldBefore = new Map<string, RevisionRef | null>()
    old.forEach((ref, index) => {
      const key = keyOf(ref)
      if (!oldBefore.has(key)) oldBefore.set(key, index ? old[index - 1]! : null)
    })
    const now = revisionOrder(sheet)
    const revisions: NeighbourRevision[] = []
    now.forEach((ref, index) => {
      const newBefore = index ? now[index - 1]! : null
      const key = keyOf(ref)
      const added = !oldBefore.has(key)
      const was = oldBefore.get(key) ?? null
      if (added || !sameRef(was, newBefore))
        revisions.push({ revision: ref, oldBefore: was, newBefore, added })
    })
    const current = !sameRef(old.at(-1) ?? null, now.at(-1) ?? null)
    if (revisions.length || current) changes.push({ sheetId: sheet.id, revisions, current })
  }
  return changes
}
