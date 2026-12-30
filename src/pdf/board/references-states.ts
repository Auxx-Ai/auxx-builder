/**
 * Where each reference stands, and the tree.
 *
 * - **On the board**: a clip already shows its view (as `placedClipOf` matches it: the same view
 *   reference, or a view inside a clip of its page; an occurrence of an Element board: a clip of its
 *   page showing the occurrence's place).
 * - **Not placed**: resolved, on no clip yet.
 * - **Unresolved**: the reason.
 *
 * A reference with a target expands into the references inside its view (the clip showing it when
 * it is on the board), read when it is expanded. A target already on the path (a loop: A names B,
 * B names A) or past `BOARD_REFERENCES.maxDepth` does not expand. Pure.
 */
import type { BoardClipSource, BoardItem } from '../../board/model'
import {
  BOARD_REFERENCES,
  type BoardReference,
  clipShowingPoint,
  placedClipOf,
  type ReferenceScope,
  referenceKey,
  scopeOf,
} from './references-read'

export type BoardReferenceState =
  | { kind: 'placed'; clipId: string }
  | { kind: 'not-placed' }
  | { kind: 'unresolved'; reason: string }

/** Where `reference` stands on a board of `items`. */
export function referenceState(
  items: readonly BoardItem[],
  reference: BoardReference,
): BoardReferenceState {
  const target = reference.target
  if (!target) return { kind: 'unresolved', reason: reference.unresolved ?? 'Not resolved.' }
  const clip = reference.near
    ? clipShowingPoint(items, target.documentId, target.pageId, reference.near)
    : placedClipOf(items, target)
  return clip ? { kind: 'placed', clipId: clip.id } : { kind: 'not-placed' }
}

/** The references of a level not on the board yet (the References (n) count, Place all). */
export function notPlacedReferences(
  items: readonly BoardItem[],
  references: readonly BoardReference[],
): BoardReference[] {
  return references.filter((reference) => referenceState(items, reference).kind === 'not-placed')
}

/** A row of the panel's tree. */
export interface ReferenceRow {
  /** The row's id in the tree: the keys of its path (the expansion state is kept by it). */
  id: string
  reference: BoardReference
  state: BoardReferenceState
  /** 1: the clip's own references. */
  depth: number
  /** The clip its callout is on, when that clip is on the board (Place connects from it). */
  parentClipId: string | null
  /** Where its own references are read; null when it does not expand. */
  expand: ReferenceScope | null
  expanded: boolean
  /** Expanded and its level not read yet. */
  loading: boolean
}

/** The key of `source`'s target, for the loop check of the tree. */
const targetKeyOf = (source: Pick<BoardClipSource, 'documentId' | 'pageId' | 'viewRef'>) =>
  referenceKey(source)

/**
 * The tree under one root (a clip, or the occurrences of an Element board), flattened in display
 * order. `levelOf` gives a level's references once read (null while it is read); `expanded` holds
 * the row ids that are open.
 */
export function referenceTree(input: {
  items: readonly BoardItem[]
  references: readonly BoardReference[]
  /** The clip the root level's callouts are on (null: none, the occurrences' anchor aside). */
  parentClipId: string | null
  /** The root's own target, so a callout back to it does not expand. */
  rootSource?: Pick<BoardClipSource, 'documentId' | 'pageId' | 'viewRef'> | null
  /** The row id prefix of the root (the group's id). */
  rootId: string
  expanded: ReadonlySet<string>
  levelOf(scope: ReferenceScope): readonly BoardReference[] | null
  maxDepth?: number
}): ReferenceRow[] {
  const maxDepth = input.maxDepth ?? BOARD_REFERENCES.maxDepth
  const rows: ReferenceRow[] = []
  const visit = (
    references: readonly BoardReference[],
    depth: number,
    parentClipId: string | null,
    parentId: string,
    path: ReadonlySet<string>,
  ) => {
    for (const reference of references) {
      const state = referenceState(input.items, reference)
      const id = `${parentId}>${reference.key}`
      const target = reference.target
      const key = target ? targetKeyOf(target) : null
      const placedClip =
        state.kind === 'placed'
          ? (input.items.find((item) => item.id === state.clipId) ?? null)
          : null
      const expand: ReferenceScope | null =
        !target || depth >= maxDepth || (key !== null && path.has(key) && !reference.near)
          ? null
          : reference.near
            ? scopeOf(target, reference.near)
            : scopeOf(placedClip?.kind === 'clip' ? placedClip.source : target)
      const expanded = !!expand && input.expanded.has(id)
      const children = expanded && expand ? input.levelOf(expand) : null
      rows.push({
        id,
        reference,
        state,
        depth,
        parentClipId,
        expand,
        expanded,
        loading: expanded && children === null,
      })
      if (children && key !== null) {
        const nextPath = new Set(path)
        nextPath.add(key)
        visit(children, depth + 1, state.kind === 'placed' ? state.clipId : null, id, nextPath)
      }
    }
  }
  const root = new Set<string>()
  if (input.rootSource) root.add(targetKeyOf(input.rootSource))
  visit(input.references, 1, input.parentClipId, input.rootId, root)
  return rows
}

/** The rows' counts by state (a group's header). */
export function referenceCounts(rows: readonly Pick<ReferenceRow, 'state' | 'depth'>[]): {
  placed: number
  notPlaced: number
  unresolved: number
} {
  const counts = { placed: 0, notPlaced: 0, unresolved: 0 }
  for (const row of rows) {
    if (row.depth !== 1) continue
    if (row.state.kind === 'placed') counts.placed++
    else if (row.state.kind === 'not-placed') counts.notPlaced++
    else counts.unresolved++
  }
  return counts
}

/** The rows whose callouts include `calloutId` (a callout hovered on the canvas). */
export function rowsOfCallout(
  rows: readonly ReferenceRow[],
  clipId: string,
  calloutId: string,
): string[] {
  return rows
    .filter((row) => row.parentClipId === clipId && row.reference.calloutIds.includes(calloutId))
    .map((row) => row.id)
}
