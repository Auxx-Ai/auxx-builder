/**
 * Used by in a PDF: the families and tabs a set can name.
 *
 * Every family can be named (WB75), one that gives nothing yet too. Its conditions see every set
 * while no family gives them anything (WB49, `setUsedInFolder`), so the name holds its place: once
 * it gives them values it keeps reading the set, where one left off stops. A family a match emptied
 * is left out, as in the tree, unless the set names it, since a saved id must keep reading. Names
 * are labels (`family-label.ts`), so a saved bracket is not read. A tab holding only a family of
 * its name is one row standing for both ids, as the tree draws it.
 */
import {
  type FamilyNames,
  familyLabel,
  NO_FAMILY_NAMES,
  shownFamilyName,
} from '../../takeoff/family-label'
import type { UsedByOption } from '../../ui/used-by-picker'
import { folderChain, isUsedByFamily } from '../model/condition-family'
import type { PdfDocumentRecords } from '../model/document'
import { familyTreeOf } from './family-rows'

/**
 * The tree's rows that Used by can name, parents first, siblings in their order. `named`: the set's
 * list as saved.
 */
export function usedByOptions(
  records: Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>,
  names: FamilyNames = NO_FAMILY_NAMES,
  named: readonly string[] = [],
): UsedByOption[] {
  const folders = records.takeoffFolders
  const { hidden, merged } = familyTreeOf(records, names)
  const out: UsedByOption[] = []
  // The families a tab's row stands for: drawn on that row, not on their own.
  const within = new Set<string>()
  const visit = (parentId: string | null) => {
    const level = folders
      .filter((folder) => folder.parentId === parentId)
      .sort((a, b) => a.order - b.order)
    for (const folder of level) {
      if (!within.has(folder.id) && (!hidden.has(folder.id) || named.includes(folder.id))) {
        // A tab holding only a family of its name is one row for both.
        const ids = [folder.id]
        for (let at = merged.get(folder.id); at && !ids.includes(at); at = merged.get(at)) {
          ids.push(at)
          within.add(at)
        }
        out.push({
          id: folder.id,
          name: shownFamilyName(folder, names),
          path: familyLabel(folders, folder.id, names),
          ...(ids.length > 1 ? { ids } : {}),
        })
      }
      visit(folder.id)
    }
  }
  visit(null)
  return out
}

/**
 * The families the Fields dialog's sidebar filter offers: Used by's rows at or under a family, as
 * `{ id, label }` with `id` the row's deepest folder. A tab with no family above or in it is left
 * out, since every field reaches it (WB49) and the filter would keep them all.
 */
export function fieldFilterFamilies(
  records: Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>,
  names: FamilyNames = NO_FAMILY_NAMES,
): { id: string; label: string }[] {
  const folders = records.takeoffFolders
  return usedByOptions(records, names).flatMap((option) => {
    const id = option.ids?.at(-1) ?? option.id
    return folderChain(folders, id).some(isUsedByFamily) ? [{ id, label: option.path }] : []
  })
}
