/**
 * The Conditions tree as a person reads it: `takeoffTreeRows` with the rules of `family-label.ts`,
 * so the panel, the Family pickers and the Summary's filter show one tree. The rows' order and the
 * commands stay on the records.
 */
import {
  type FamilyNames,
  type FamilyTree,
  familyTree,
  familyTreeRows,
  NO_FAMILY_NAMES,
  shownFamilyName,
} from '../../takeoff/family-label'
import type { PdfDocumentRecords } from '../model/document'
import { takeoffTreeRows, type TakeoffTreeRow } from '../model/takeoff-tree'

type Records = Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>

/** What the tree leaves out of `records`. */
export const familyTreeOf = (records: Records, names: FamilyNames = NO_FAMILY_NAMES): FamilyTree =>
  familyTree(
    records.takeoffFolders,
    (id) => records.measurementTypes.some((type) => type.folderId === id),
    names,
  )

/** The tree's rows as drawn; a family at the top says its trade with two templates (WB44). */
export function familyRows(
  records: Records,
  tree: FamilyTree,
  names: FamilyNames = NO_FAMILY_NAMES,
  collapsed?: ReadonlySet<string>,
  omit?: ReadonlySet<string>,
): TakeoffTreeRow[] {
  return familyTreeRows(takeoffTreeRows(records, collapsed, omit), tree, (row, depth) => {
    if (row.kind !== 'folder') return row.name
    const shown = shownFamilyName(row.folder, names)
    const link = row.folder.templateLink
    const trade = depth === 0 && link ? names.tradeOf(link) : undefined
    return trade ? `${shown} (${trade})` : shown
  })
}
