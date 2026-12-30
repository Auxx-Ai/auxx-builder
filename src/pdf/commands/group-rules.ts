/**
 * Markup group rules (PDF-4 brief, P4-f) shared by the selection, the Inspector and the markup
 * commands: an index of a document's groups, selection units (what a click selects), the groups a
 * selection holds whole, and the rules Rotate and Copy apply to groups. Pure; imports no command so
 * `markups.ts` and `groups.ts` can both use it. The commands are in `groups.ts`.
 *
 * - **Selection units.** A click selects a markup's top-level group as one; inside Edit group
 *   (`editGroupId`) it selects the group directly under the edited one, or the markup itself.
 */
import { normalizeDegrees } from '../../units/angle'
import { type PdfDocument, newPdfId } from '../model/document'
import { groupAncestry, type PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'

export interface GroupRecords {
  groups: readonly PdfMarkupGroup[]
  markups: readonly Pick<PdfMarkup, 'id' | 'groupId' | 'seamItemId'>[]
}

// ── Index (cached per records) ───────────────────────────────────────────────────────────────

/** Lookups over one document's groups and markups, built once per `markups`/`groups` pair. */
export interface PdfGroupIndex {
  groups: ReadonlyMap<string, PdfMarkupGroup>
  /** A markup's innermost group, by markup id (ungrouped markups are absent). */
  groupOf: ReadonlyMap<string, string>
  /** Every markup id in the group or a group nested in it, in markup order. */
  markupIds(groupId: string): readonly string[]
  /** The group's chain from itself up to its top-level group. */
  ancestry(groupId: string): readonly string[]
}

const indexes = new WeakMap<object, WeakMap<object, PdfGroupIndex>>()

/**
 * The index of committed records, cached per `markups` and `groups` array (the page view, picks
 * and the Inspector). Commands use `createPdfGroupIndex`: a candidate is changed in place.
 */
export function pdfGroupIndex(records: GroupRecords): PdfGroupIndex {
  let byGroups = indexes.get(records.markups)
  if (!byGroups) {
    byGroups = new WeakMap()
    indexes.set(records.markups, byGroups)
  }
  let index = byGroups.get(records.groups)
  if (!index) {
    index = createPdfGroupIndex(records)
    byGroups.set(records.groups, index)
  }
  return index
}

/** A fresh index of `records` (not cached). */
export function createPdfGroupIndex(records: GroupRecords): PdfGroupIndex {
  const groups = new Map(records.groups.map((group) => [group.id, group]))
  const groupOf = new Map<string, string>()
  const ancestries = new Map<string, readonly string[]>()
  const ancestry = (groupId: string) => {
    let chain = ancestries.get(groupId)
    if (!chain) {
      chain = groupAncestry(records.groups, groupId)
      ancestries.set(groupId, chain)
    }
    return chain
  }
  const members = new Map<string, string[]>()
  for (const markup of records.markups) {
    if (!markup.groupId) continue
    groupOf.set(markup.id, markup.groupId)
    for (const id of ancestry(markup.groupId)) {
      const list = members.get(id)
      if (list) list.push(markup.id)
      else members.set(id, [markup.id])
    }
  }
  return { groups, groupOf, markupIds: (groupId) => members.get(groupId) ?? [], ancestry }
}

// ── Selection units ──────────────────────────────────────────────────────────────────────────

/**
 * The group a click on `markupId` selects: its top-level group, or inside Edit group of
 * `editGroupId` the group directly under it; null when the click selects the markup alone.
 */
export function selectionUnitGroup(
  records: GroupRecords,
  markupId: string,
  editGroupId: string | null = null,
): string | null {
  const index = pdfGroupIndex(records)
  const groupId = index.groupOf.get(markupId)
  if (!groupId) return null
  const chain = index.ancestry(groupId)
  const at = editGroupId ? chain.indexOf(editGroupId) : -1
  if (at === 0) return null
  if (at > 0) return chain[at - 1]
  return chain[chain.length - 1] ?? null
}

/**
 * The markup ids a click on `markupId` selects: its unit (`selectionUnitGroup`, else itself) with
 * the other pieces of a linked item (`withSeamPieces`).
 */
export function selectionUnitIds(
  records: GroupRecords,
  markupId: string,
  editGroupId: string | null = null,
): readonly string[] {
  const groupId = selectionUnitGroup(records, markupId, editGroupId)
  const unit = groupId ? pdfGroupIndex(records).markupIds(groupId) : [markupId]
  return withSeamPieces(records.markups, unit)
}

/** The outermost groups `ids` holds whole, and the markups not in any of them. */
export function wholeGroupsOf(
  records: GroupRecords,
  ids: readonly string[],
  index: PdfGroupIndex = pdfGroupIndex(records),
): { groupIds: string[]; looseIds: string[] } {
  const selected = new Set(ids)
  const whole = new Map<string, boolean>()
  const isWhole = (groupId: string) => {
    let known = whole.get(groupId)
    if (known === undefined) {
      known = index.markupIds(groupId).every((id) => selected.has(id))
      whole.set(groupId, known)
    }
    return known
  }
  const groupIds: string[] = []
  const looseIds: string[] = []
  for (const id of ids) {
    const groupId = index.groupOf.get(id)
    const chain = groupId ? index.ancestry(groupId) : []
    let outer: string | null = null
    for (const candidate of chain) if (isWhole(candidate)) outer = candidate
    if (!outer) looseIds.push(id)
    else if (!groupIds.includes(outer)) groupIds.push(outer)
  }
  return { groupIds, looseIds }
}

/**
 * The one group the selection is exactly (every markup of it and nothing else), or null: the
 * Inspector's group section and the group grips.
 */
export function selectedGroupId(records: GroupRecords, ids: readonly string[]): string | null {
  if (!ids.length) return null
  const { groupIds, looseIds } = wholeGroupsOf(records, ids)
  return groupIds.length === 1 && !looseIds.length ? groupIds[0] : null
}

/**
 * `ids` with the other pieces of every linked item among them (`seamItemId`), in record order after
 * them: what selecting, deleting and moving a condition act on, stitched or not. `ids` itself when
 * none is a piece.
 */
export function withSeamPieces(
  markups: readonly Pick<PdfMarkup, 'id' | 'seamItemId'>[],
  ids: readonly string[],
): readonly string[] {
  if (!markups.some((markup) => markup.seamItemId)) return ids
  const wanted = new Set(ids)
  const items = new Set(
    markups.flatMap((markup) =>
      markup.seamItemId && wanted.has(markup.id) ? [markup.seamItemId] : [],
    ),
  )
  if (!items.size) return ids
  const out = [...ids]
  for (const markup of markups)
    if (markup.seamItemId && items.has(markup.seamItemId) && !wanted.has(markup.id))
      out.push(markup.id)
  return out.length === ids.length ? ids : out
}

/**
 * The one markup `ids` stands for where one is wanted (grips, Edit sketch): the markup when it is
 * alone, else, when `ids` is one linked item, its piece on the first page `shown` accepts. Null for
 * anything else: several markups stay several.
 */
export function seamPieceShown<T extends Pick<PdfMarkup, 'id' | 'pageId' | 'seamItemId'>>(
  markups: readonly T[],
  ids: readonly string[],
  shown: (pageId: string) => boolean,
): T | null {
  if (ids.length === 1) return markups.find((markup) => markup.id === ids[0]) ?? null
  if (ids.length < 2) return null
  const wanted = new Set(ids)
  const pieces = markups.filter((markup) => wanted.has(markup.id))
  const item = pieces[0]?.seamItemId
  if (!item || pieces.some((piece) => piece.seamItemId !== item)) return null
  return pieces.find((piece) => shown(piece.pageId)) ?? null
}

// ── Rules for other commands ────────────────────────────────────────────────────────────────

/**
 * Degrees wrapped into [0, 360) and snapped to a whole degree when within 1e-9 of one, so turns
 * that add up to a full circle land on 0 rather than on float noise just below 360.
 */
export const turnedDegrees = (degrees: number): number => {
  const turned = normalizeDegrees(degrees)
  const rounded = Math.abs(turned - Math.round(turned)) < 1e-9 ? Math.round(turned) : turned
  return rounded >= 360 ? 0 : rounded
}

/**
 * Rotate of markups: every group the moved markups hold whole turns its `rotationDeg` by
 * `turnDeg` (written back as `/GroupRotation` on export). Groups only partly moved keep theirs.
 */
export function turnWholeGroups(
  candidate: PdfDocument,
  ids: readonly string[],
  turnDeg: number,
): void {
  if (Math.abs(turnDeg) < 1e-9) return
  forWholeGroups(candidate, ids, (group) => {
    group.rotationDeg = turnedDegrees(group.rotationDeg + turnDeg)
  })
}

/**
 * Mirror of markups: every group the mirrored markups hold whole takes the reflected direction
 * `turnDeg − rotationDeg` (`turnDeg`: twice the axis direction), within [0°, 180°), as the frame of
 * a rectangle.
 */
export function reflectWholeGroups(
  candidate: PdfDocument,
  ids: readonly string[],
  turnDeg: number,
): void {
  forWholeGroups(candidate, ids, (group) => {
    const reflected = turnedDegrees(turnDeg - group.rotationDeg)
    group.rotationDeg = reflected >= 180 ? turnedDegrees(reflected - 180) : reflected
  })
}

function forWholeGroups(
  candidate: PdfDocument,
  ids: readonly string[],
  change: (group: PdfDocument['records']['groups'][number]) => void,
): void {
  if (!candidate.records.groups.length) return
  const index = createPdfGroupIndex(candidate.records)
  const moved = new Set(ids)
  for (const group of candidate.records.groups) {
    const members = index.markupIds(group.id)
    if (members.length && members.every((id) => moved.has(id))) change(group)
  }
}

/**
 * The groups copies of markups take (Copy, Meta-drag, Array, paste): every group the originals
 * hold whole is copied with a new id, nested as before; the copied top groups sit in the
 * originals' parent when `target` has it on the copies' page, else at the top. A copy whose own
 * group was not copied whole stays in that group when `target` has it on the copies' page (a copy
 * made inside Edit group joins it), else is ungrouped. `records` are the originals' (a document,
 * or a clipboard from another one), `target` the document the copies go to. Writes `groupId` on
 * `copies` (same order as `originals`) and returns the new groups to add.
 */
export function copiedGroups(
  records: GroupRecords,
  target: Pick<GroupRecords, 'groups'>,
  originals: readonly Pick<PdfMarkup, 'id' | 'groupId'>[],
  copies: Pick<PdfMarkup, 'groupId' | 'pageId'>[],
  options?: { newId?: () => string },
): PdfMarkupGroup[] {
  const index = createPdfGroupIndex(records)
  const { groupIds } = wholeGroupsOf(
    records,
    originals.map((markup) => markup.id),
    index,
  )
  const copiedIds = new Map<string, string>()
  const made: PdfMarkupGroup[] = []
  const pageId = copies[0]?.pageId
  const onTarget = new Set(
    target.groups.filter((group) => group.pageId === pageId).map((group) => group.id),
  )
  const copyTree = (groupId: string, parent: string | undefined) => {
    const group = index.groups.get(groupId)
    if (!group || !pageId) return
    const id = (options?.newId ?? newPdfId)()
    copiedIds.set(groupId, id)
    made.push({
      id,
      pageId,
      name: group.name,
      ...(parent ? { parentGroupId: parent } : {}),
      rotationDeg: group.rotationDeg,
    })
    for (const child of records.groups)
      if (child.parentGroupId === groupId && index.markupIds(child.id).length)
        copyTree(child.id, id)
  }
  for (const groupId of groupIds) {
    const parent = index.groups.get(groupId)?.parentGroupId
    const keep = parent && onTarget.has(parent) ? parent : undefined
    copyTree(groupId, keep)
  }
  originals.forEach((original, i) => {
    const copy = copies[i]
    const own = original.groupId
    const mapped = own ? copiedIds.get(own) : undefined
    if (mapped) copy.groupId = mapped
    else if (own && copy.pageId === pageId && onTarget.has(own)) copy.groupId = own
    else delete copy.groupId
  })
  return made
}
