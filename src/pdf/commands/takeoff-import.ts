/**
 * Import conditions… and New from template ▸: the chosen folders and conditions of a condition set
 * (another PDF's, or a template's) merged into the document as one undo step. Types and folders
 * only, never objects.
 *
 * - A folder whose name a folder already has at the same place is merged into that folder; other
 *   folders are added at the end of their parent, keeping their nesting.
 * - A condition whose name a condition of its kind already has (names are unique per kind in a
 *   document) is skipped or renamed ("4″ slab (2)"), as chosen once for the import.
 * - Every added folder and condition takes a new id; conditions keep their appearance and
 *   quantities.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument, PdfDocumentRecords } from '../model/document'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { type PdfConditionSet, conditionSetRecords } from '../model/takeoff-set'
import { nextTakeoffOrder, takeoffTreeRows } from '../model/takeoff-tree'
import { type MarkupCommandOptions, markupCommandId, refuse } from './markups'

/** What a condition whose name is taken becomes. */
export type ConditionClash = 'skip' | 'rename'

/** What is taken from the set: the ids checked in the tree; absent: everything. */
export interface ConditionImportChoice {
  folderIds?: ReadonlySet<string>
  conditionIds?: ReadonlySet<string>
}

export interface ConditionImportResult {
  conditions: number
  folders: number
  skipped: number
  renamed: number
}

export const TAKEOFF_IMPORT_MESSAGES = Object.freeze({
  nothingChosen: 'Choose the conditions or families to import.',
  nothingNew: 'Every chosen condition is already in this PDF.',
})

const lower = (name: string) => name.trim().toLowerCase()

/** The folders a choice takes: the chosen ones and every folder above a chosen item. */
function chosenFolders(set: PdfConditionSet, choice: ConditionImportChoice): Set<string> {
  const byId = new Map(set.folders.map((folder) => [folder.id, folder]))
  const out = new Set<string>()
  const withParents = (id: string | null | undefined) => {
    const seen = new Set<string>()
    let at = id ?? null
    while (at && byId.has(at) && !seen.has(at)) {
      seen.add(at)
      out.add(at)
      at = byId.get(at)!.parentId
    }
  }
  for (const folder of set.folders)
    if (!choice.folderIds || choice.folderIds.has(folder.id)) withParents(folder.id)
  for (const type of set.conditions)
    if (!choice.conditionIds || choice.conditionIds.has(type.id)) withParents(type.folderId)
  return out
}

/** `name (2)`, `name (3)`…: the first name no type of the kind has. */
function clashName(taken: ReadonlySet<string>, name: string): string {
  for (let n = 2; ; n++) if (!taken.has(lower(`${name} (${n})`))) return `${name.trim()} (${n})`
}

/** How many chosen conditions the document already has a condition of that name and kind for. */
export function conditionImportClashes(
  records: Pick<PdfDocumentRecords, 'measurementTypes'>,
  set: PdfConditionSet,
  choice: ConditionImportChoice = {},
): number {
  return set.conditions.filter(
    (type) =>
      (!choice.conditionIds || choice.conditionIds.has(type.id)) &&
      records.measurementTypes.some(
        (other) => other.kind === type.kind && lower(other.name) === lower(type.name),
      ),
  ).length
}

/** Merges the chosen part of `set` into the document (one undo step). */
export function importConditionsMutation(
  set: PdfConditionSet,
  choice: ConditionImportChoice,
  clash: ConditionClash,
  options?: MarkupCommandOptions & { onResult?: (result: ConditionImportResult) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const records = candidate.records
    const folders = chosenFolders(set, choice)
    const conditionIds = choice.conditionIds
    const anyCondition = set.conditions.some((type) => !conditionIds || conditionIds.has(type.id))
    if (!folders.size && !anyCondition) refuse(TAKEOFF_IMPORT_MESSAGES.nothingChosen)
    const result: ConditionImportResult = { conditions: 0, folders: 0, skipped: 0, renamed: 0 }
    /** Source folder id → the document's folder. */
    const target = new Map<string, string>()
    // Panel order, depth first: a folder's parent is placed before it.
    for (const row of takeoffTreeRows(conditionSetRecords(set))) {
      if (row.kind === 'folder') {
        if (!folders.has(row.id)) continue
        const parentId = row.folder.parentId ? (target.get(row.folder.parentId) ?? null) : null
        const same = records.takeoffFolders.find(
          (folder) => folder.parentId === parentId && lower(folder.name) === lower(row.name),
        )
        if (same) {
          target.set(row.id, same.id)
          continue
        }
        const folder: PdfTakeoffFolder = {
          id: markupCommandId(options),
          name: row.name.trim(),
          parentId,
          order: nextTakeoffOrder(records, parentId),
        }
        records.takeoffFolders.push(folder)
        target.set(row.id, folder.id)
        result.folders++
        continue
      }
      if (conditionIds && !conditionIds.has(row.id)) continue
      const taken = new Set(
        records.measurementTypes
          .filter((type) => type.kind === row.type.kind)
          .map((t) => lower(t.name)),
      )
      let name = row.type.name.trim()
      if (taken.has(lower(name))) {
        if (clash === 'skip') {
          result.skipped++
          continue
        }
        name = clashName(taken, name)
        result.renamed++
      }
      const folderId = row.type.folderId ? target.get(row.type.folderId) : undefined
      const type = structuredClone(row.type)
      type.id = markupCommandId(options)
      type.name = name
      if (folderId) type.folderId = folderId
      else delete type.folderId
      type.order = nextTakeoffOrder(records, folderId ?? null)
      records.measurementTypes.push(type)
      result.conditions++
    }
    if (!result.conditions && !result.folders) refuse(TAKEOFF_IMPORT_MESSAGES.nothingNew)
    options?.onResult?.(result)
  }
}

/** The status line after an import ("Imported 4 conditions; 1 skipped."). */
export function conditionImportSummary(result: ConditionImportResult): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const parts = [`Imported ${plural(result.conditions, 'condition', 'conditions')}`]
  if (result.folders) parts.push(plural(result.folders, 'new family', 'new families'))
  const tail: string[] = []
  if (result.skipped) tail.push(`${result.skipped} skipped`)
  if (result.renamed) tail.push(`${result.renamed} renamed`)
  return `${parts.join(' in ')}${tail.length ? `; ${tail.join(', ')}` : ''}.`
}
