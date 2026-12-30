/**
 * The Conditions panel's tree: folders and conditions (measurement types of the takeoff kinds)
 * under their parent, in one order per parent. Pure reads of the saved records, shared by the
 * panel, the Summary and the takeoff commands.
 */
import type { PdfDocumentRecords } from './document'
import { naturalCollator } from '../../units/collation'
import { isDefaultMeasurementType, type PdfMeasurementType } from './measurement-type'
import {
  isTakeoffKind,
  type PdfConditionKind,
  type PdfTakeoffFolder,
  type PdfTakeoffKind,
  takeoffKindOf,
} from './takeoff'

type TakeoffRecords = Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>

/** A condition: a measurement type of a takeoff kind. */
export type PdfCondition = PdfMeasurementType & { kind: PdfTakeoffKind }

export const isCondition = (type: PdfMeasurementType): type is PdfCondition =>
  isTakeoffKind(type.kind)

/** The document's conditions, in record order. */
export const conditionsOf = (
  records: Pick<PdfDocumentRecords, 'measurementTypes'>,
): PdfCondition[] => records.measurementTypes.filter(isCondition)

/** One entry among a parent's children: a folder or a condition. */
export type TakeoffSibling =
  | {
      kind: 'folder'
      id: string
      name: string
      order: number | undefined
      folder: PdfTakeoffFolder
    }
  | { kind: 'condition'; id: string; name: string; order: number | undefined; type: PdfCondition }

/** Sibling order: by `order` (absent last), then by name, then folders first, then by id. */
export function compareSiblings(a: TakeoffSibling, b: TakeoffSibling): number {
  const oa = a.order ?? Number.POSITIVE_INFINITY
  const ob = b.order ?? Number.POSITIVE_INFINITY
  if (oa !== ob) return oa < ob ? -1 : 1
  return (
    naturalCollator.compare(a.name, b.name) ||
    (a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )
}

/** The parent of a condition: its folder when the document has it, else the top level. */
export function conditionParent(
  records: Pick<PdfDocumentRecords, 'takeoffFolders'>,
  type: Pick<PdfMeasurementType, 'folderId'>,
): string | null {
  const id = type.folderId
  return id && records.takeoffFolders.some((folder) => folder.id === id) ? id : null
}

/** The children of `parentId` (`null`: the top level), in panel order, minus the `omit` ids. */
export function takeoffChildren(
  records: TakeoffRecords,
  parentId: string | null,
  omit: ReadonlySet<string> = new Set(),
): TakeoffSibling[] {
  const out: TakeoffSibling[] = []
  for (const folder of records.takeoffFolders)
    if (folder.parentId === parentId)
      out.push({ kind: 'folder', id: folder.id, name: folder.name, order: folder.order, folder })
  for (const type of conditionsOf(records))
    if (conditionParent(records, type) === parentId && !omit.has(type.id))
      out.push({ kind: 'condition', id: type.id, name: type.name, order: type.order, type })
  return out.sort(compareSiblings)
}

/** The order a new last child of `parentId` takes. */
export function nextTakeoffOrder(records: TakeoffRecords, parentId: string | null): number {
  let max = -1
  for (const sibling of takeoffChildren(records, parentId))
    if (sibling.order !== undefined && sibling.order > max) max = sibling.order
  return Math.floor(max) + 1
}

/** A folder's depth: 1 at the top level. 0 for an unknown folder. */
export function takeoffFolderDepth(
  folders: readonly PdfTakeoffFolder[],
  id: string | null,
): number {
  let depth = 0
  const seen = new Set<string>()
  let at = id
  while (at && !seen.has(at)) {
    seen.add(at)
    const folder = folders.find((candidate) => candidate.id === at)
    if (!folder) break
    depth++
    at = folder.parentId
  }
  return depth
}

/** The folder `id` and every folder nested in it. */
export function takeoffFolderSubtree(
  folders: readonly PdfTakeoffFolder[],
  id: string,
): Set<string> {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const folder of folders)
      if (folder.parentId && out.has(folder.parentId) && !out.has(folder.id)) {
        out.add(folder.id)
        grew = true
      }
  }
  return out
}

/** How many folder levels `id` holds, itself included (1: no subfolders). */
export function takeoffFolderHeight(folders: readonly PdfTakeoffFolder[], id: string): number {
  const children = folders.filter((folder) => folder.parentId === id)
  return 1 + Math.max(0, ...children.map((child) => takeoffFolderHeight(folders, child.id)))
}

/** One row of the tree in panel order, with its depth (0: top level). */
export type TakeoffTreeRow = TakeoffSibling & { depth: number; parentId: string | null }

/**
 * Every folder and condition in panel order (depth first); folders in `collapsed` hide what they
 * hold, and the conditions in `omit` are left out.
 */
export function takeoffTreeRows(
  records: TakeoffRecords,
  collapsed: ReadonlySet<string> = new Set(),
  omit: ReadonlySet<string> = new Set(),
): TakeoffTreeRow[] {
  const rows: TakeoffTreeRow[] = []
  const walk = (parentId: string | null, depth: number, seen: Set<string>) => {
    for (const child of takeoffChildren(records, parentId, omit)) {
      rows.push({ ...child, depth, parentId })
      if (child.kind === 'folder' && !collapsed.has(child.id) && !seen.has(child.id))
        walk(child.id, depth + 1, new Set(seen).add(child.id))
    }
  }
  walk(null, 0, new Set())
  return rows
}

/**
 * The rows a search and a used-only filter leave, of `rows` (every row, `takeoffTreeRows` without
 * `collapsed`), or null while nothing narrows them. A search matches a name: a folder's match
 * brings its conditions. `used` leaves the conditions in it; `keep` stays whatever the rest say.
 * A folder shows with a condition it holds, or alone when its own name matches (not under `used`).
 */
export function narrowedTakeoffRows(
  rows: readonly TakeoffTreeRow[],
  filter: { query: string; used?: ReadonlySet<string>; keep?: ReadonlySet<string> },
): Set<string> | null {
  const { used, keep } = filter
  const needle = filter.query.trim().toLocaleLowerCase()
  if (!needle && !used) return null
  const byId = new Map(rows.map((row) => [row.id, row]))
  /** The row with the folders holding it, nearest first. */
  const chain = (row: TakeoffTreeRow) => {
    const out = [row]
    const seen = new Set([row.id])
    for (let at = byId.get(row.parentId ?? ''); at && !seen.has(at.id); ) {
      out.push(at)
      seen.add(at.id)
      at = byId.get(at.parentId ?? '')
    }
    return out
  }
  const named = (row: TakeoffTreeRow) =>
    chain(row).some((each) => each.name.toLocaleLowerCase().includes(needle))
  const shown = new Set<string>()
  for (const row of rows) {
    const passes =
      row.kind === 'condition'
        ? keep?.has(row.id) || ((!needle || named(row)) && (!used || used.has(row.id)))
        : !used && named(row)
    if (passes) for (const each of chain(row)) shown.add(each.id)
  }
  return shown
}

/**
 * The Default conditions the Conditions panel leaves out: those no markup uses, except `keepId`
 * (the active condition). A Default only takes objects drawn without a condition, imported or
 * falling back from a deleted condition, so it shows once it holds some.
 */
export function idleDefaultConditionIds(
  records: Pick<PdfDocumentRecords, 'measurementTypes' | 'markups'>,
  keepId: string | null = null,
): Set<string> {
  const used = new Set<string>()
  for (const markup of records.markups) if ('typeId' in markup) used.add(markup.typeId)
  return new Set(
    conditionsOf(records)
      .filter((type) => isDefaultMeasurementType(type) && type.id !== keepId && !used.has(type.id))
      .map((type) => type.id),
  )
}

/** The conditions in panel order (inside every folder). */
export const conditionsInPanelOrder = (records: TakeoffRecords): PdfCondition[] =>
  takeoffTreeRows(records).flatMap((row) => (row.kind === 'condition' ? [row.type] : []))

/** Where a drop in the tree puts its items: among the children of `parentId`, before `beforeId`. */
export interface TakeoffDropTarget {
  parentId: string | null
  /** `null`: after the last child. */
  beforeId: string | null
}

/**
 * The rows `ids` as the items a drag moves together (tree list drag plan): in panel order, without
 * the rows a folder among them holds (they move with it). Unknown ids are left out.
 */
export function takeoffMoveItems(
  records: TakeoffRecords,
  ids: Iterable<string>,
): { kind: 'folder' | 'condition'; id: string }[] {
  const wanted = new Set(ids)
  const rows = takeoffTreeRows(records)
  const parentOf = new Map(rows.map((row) => [row.id, row.parentId]))
  const covered = (id: string) => {
    const seen = new Set<string>()
    for (let at = parentOf.get(id) ?? null; at && !seen.has(at); at = parentOf.get(at) ?? null) {
      if (wanted.has(at)) return true
      seen.add(at)
    }
    return false
  }
  return rows
    .filter((row) => wanted.has(row.id) && !covered(row.id))
    .map((row) => ({ kind: row.kind, id: row.id }))
}

/**
 * The tree drop place of the shared list drag (`useListDrag` with `tree`) as the command's
 * target: into a folder at the end of its rows, or before or after a row among its siblings,
 * stepping past the rows being moved (`movingIds`). Null for a row not in the tree.
 */
export function takeoffDropTargetOf(
  records: TakeoffRecords,
  target: { kind: 'before' | 'after' | 'into'; id: string },
  movingIds: Iterable<string> = [],
): TakeoffDropTarget | null {
  if (target.kind === 'into')
    return records.takeoffFolders.some((folder) => folder.id === target.id)
      ? { parentId: target.id, beforeId: null }
      : null
  const row = takeoffTreeRows(records).find((candidate) => candidate.id === target.id)
  if (!row) return null
  const moving = new Set(movingIds)
  const siblings = takeoffChildren(records, row.parentId).map((child) => child.id)
  const from = siblings.indexOf(row.id) + (target.kind === 'after' ? 1 : 0)
  return {
    parentId: row.parentId,
    beforeId: siblings.slice(from).find((id) => !moving.has(id)) ?? null,
  }
}

/** What the family `folderId`, or the nearest above it, says its conditions are drawn as. */
export function familyDrawnAs(
  folders: readonly PdfTakeoffFolder[],
  folderId: string,
): PdfConditionKind | undefined {
  const seen = new Set<string>()
  let id: string | null = folderId
  while (id && !seen.has(id)) {
    seen.add(id)
    const folder = folders.find((candidate) => candidate.id === id)
    if (!folder) return undefined
    if (folder.family?.drawnAs) return folder.family.drawnAs
    id = folder.parentId
  }
  return undefined
}

/**
 * What a new condition of the family `folderId` is drawn as (bug 7): its Drawn as, else the kind of
 * its first condition, in the folder or below. Undefined with neither.
 */
export function familyConditionKind(
  records: TakeoffRecords,
  folderId: string,
): PdfTakeoffKind | undefined {
  const drawn = familyDrawnAs(records.takeoffFolders, folderId)
  if (drawn) return takeoffKindOf(drawn)
  const inside = takeoffFolderSubtree(records.takeoffFolders, folderId)
  return conditionsOf(records).find((type) => type.folderId && inside.has(type.folderId))?.kind
}
