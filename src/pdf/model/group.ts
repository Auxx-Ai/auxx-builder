/**
 * Markup groups (schema 5, brief decision 7): `records.groups`. A Bluebeam-style, named, nestable
 * group of markups on one page that selects, moves, rotates, copies and deletes as one. A markup
 * belongs to at most one group (`markup.groupId`, the innermost); a group may sit in another group
 * (`parentGroupId`) on the same page, to any depth, without cycles. Not the builder's linked group
 * types.
 *
 * Imported Bluebeam groups (`/GroupNesting` on a head annotation, members as replies with `/IRT`
 * and `/RT /Group`) keep their name and rotation; Export writes every group back that way. An empty
 * group (no markup in it or in any group under it) is valid but meaningless: commands that remove
 * markups from groups prune them with `pruneEmptyGroups`.
 */

export interface PdfMarkupGroup {
  id: string
  /** The page of every member; a group never spans pages. */
  pageId: string
  /** Any text, not unique (Bluebeam's default is "Group"); the Tool Chest reads named groups. */
  name: string
  /** The group this one sits in, on the same page; absent: a top-level group. */
  parentGroupId?: string
  /**
   * The group's rotation, counterclockwise degrees in [0, 360), from `/GroupRotation` on import
   * and written back on export. Members are saved already rotated; this is never applied again.
   */
  rotationDeg: number
}

/** A new group's name, as Bluebeam's. */
export const DEFAULT_MARKUP_GROUP_NAME = 'Group'

interface GroupedRecords {
  groups: readonly PdfMarkupGroup[]
  markups: readonly { id: string; groupId?: string }[]
}

/** The group's chain from itself up to its top-level group; stops on a cycle or a missing parent. */
export function groupAncestry(groups: readonly PdfMarkupGroup[], groupId: string): string[] {
  const byId = new Map(groups.map((group) => [group.id, group]))
  const chain: string[] = []
  let current = byId.get(groupId)
  while (current && !chain.includes(current.id)) {
    chain.push(current.id)
    current = current.parentGroupId ? byId.get(current.parentGroupId) : undefined
  }
  return chain
}

/** The top-level group a markup belongs to (what a click selects), or `null` when ungrouped. */
export function topGroupOf(
  groups: readonly PdfMarkupGroup[],
  markup: { groupId?: string },
): string | null {
  if (!markup.groupId) return null
  const chain = groupAncestry(groups, markup.groupId)
  return chain.length ? chain[chain.length - 1] : null
}

/**
 * `topGroupOf` over many markups of one `groups`: the groups are read once and each group's top
 * remembered (a selection's checks walk every markup of the document, B10: 6,000 in 800 groups).
 */
export function topGroupLookup(
  groups: readonly PdfMarkupGroup[],
): (markup: { groupId?: string }) => string | null {
  const byId = new Map(groups.map((group) => [group.id, group]))
  const tops = new Map<string, string | null>()
  return (markup) => {
    if (!markup.groupId) return null
    let top = tops.get(markup.groupId)
    if (top !== undefined) return top
    const chain: string[] = []
    let current = byId.get(markup.groupId)
    while (current && !chain.includes(current.id)) {
      chain.push(current.id)
      current = current.parentGroupId ? byId.get(current.parentGroupId) : undefined
    }
    top = chain.length ? chain[chain.length - 1] : null
    tops.set(markup.groupId, top)
    return top
  }
}

/** The group and every group nested in it, at any depth (the group first). */
export function groupWithDescendants(groups: readonly PdfMarkupGroup[], groupId: string): string[] {
  const children = new Map<string, string[]>()
  for (const group of groups)
    if (group.parentGroupId)
      children.set(group.parentGroupId, [...(children.get(group.parentGroupId) ?? []), group.id])
  const out: string[] = []
  const stack = [groupId]
  while (stack.length) {
    const id = stack.pop() as string
    if (out.includes(id)) continue
    out.push(id)
    stack.push(...(children.get(id) ?? []))
  }
  return out
}

/** The ids of every markup in the group or in a group nested in it, in markup order. */
export function groupMarkupIds(records: GroupedRecords, groupId: string): string[] {
  const ids = new Set(groupWithDescendants(records.groups, groupId))
  return records.markups
    .filter((markup) => markup.groupId && ids.has(markup.groupId))
    .map((markup) => markup.id)
}

/** Groups with no markup in them or in any group nested in them. */
export function emptyGroupIds(records: GroupedRecords): Set<string> {
  const filled = new Set<string>()
  for (const markup of records.markups)
    if (markup.groupId)
      for (const id of groupAncestry(records.groups, markup.groupId)) filled.add(id)
  return new Set(records.groups.filter((group) => !filled.has(group.id)).map((g) => g.id))
}

/** The groups without the empty ones (`emptyGroupIds`); the same array when none is empty. */
export function pruneEmptyGroups<G extends GroupedRecords>(records: G): G['groups'] {
  const empty = emptyGroupIds(records)
  return empty.size ? records.groups.filter((group) => !empty.has(group.id)) : records.groups
}
