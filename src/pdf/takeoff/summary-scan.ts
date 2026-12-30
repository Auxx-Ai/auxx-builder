/**
 * The document scan of the Summary's breakdown levels (`summary.ts`) behind the file store's
 * `SheetQuery.split`: imported only by the sheet store (`src/pdf/store/**`), the other scan modules
 * and tests (`.dependency-cruiser.cjs`, `document-scans-store-only`); features ask the store's
 * query.
 */
import { naturalCollator } from '../../units/collation'
import type { PdfDocument } from '../model/document'
import type { PdfCustomColumn } from '../model/markups-list'
import type { PdfTakeoffBreakdown } from '../model/takeoff'
import { type CustomColumnCell, columnFieldIds, formulaFieldsOf } from '../list/custom-columns'
import { customPortionCell, entryOfObject } from '../list/entries'
import { categoryKey } from '../model/zone'
import {
  NO_FIELD_VALUE_LABEL,
  objectInFieldPieces,
  objectOfPortions,
  splitObjectByField,
  type ZonedObjectQuantities,
  type ZonePortion,
} from './quantities'
import {
  breakdownField,
  breakdownLevelFieldId,
  entriesById,
  NO_VALUE,
  type SummaryGroup,
} from './summary'

/**
 * The groups of a field level: each object's parts by its value of the choice field
 * (`splitObjectByField`: a zone's, a hand value, a default, what a value brings), in the field's
 * choice order, other names by name, "(No value)" last. A copies field (Levels) gives a part per
 * value, each a whole copy at its own Repeat, so ×9 at L3 and L4 is two lines of ×9 each.
 */
function fieldGroups(
  document: PdfDocument,
  fieldId: string,
  objects: readonly ZonedObjectQuantities[],
): SummaryGroup[] {
  const groups = new Map<string, SummaryGroup>()
  for (const object of objects)
    for (const part of splitObjectByField(document, object, fieldId)) {
      // U5: an object the field does not reach is on no line of it, (No value) included.
      if (part.notUsed) continue
      const key = part.key ? `field:${part.key}` : ''
      let group = groups.get(key)
      if (!group)
        groups.set(
          key,
          (group = {
            key,
            label: part.name ?? NO_FIELD_VALUE_LABEL,
            rank: part.key ? 0 : 1,
            objects: [],
          }),
        )
      group.objects.push(part.object)
    }
  const field = breakdownField(document, fieldId)
  const order = new Map(
    (field?.choices ?? []).map((choice, at) => [`field:${categoryKey(choice.name)}`, at]),
  )
  return [...groups.values()].sort(
    (a, b) =>
      a.rank - b.rank ||
      (order.get(a.key) ?? 1e9) - (order.get(b.key) ?? 1e9) ||
      naturalCollator.compare(a.label, b.label),
  )
}

/**
 * The groups of a column level: each object split by the fields the column reads
 * (`columnFieldIds`), then its pieces by the column's value there (a rule's band label, a choice),
 * in band or choice order, other values by name, "—" last. Bands of one label are one line.
 */
function columnGroups(
  document: PdfDocument,
  column: PdfCustomColumn,
  objects: readonly ZonedObjectQuantities[],
): SummaryGroup[] {
  const columns = document.records.markupsList.customColumns
  const fieldIds = columnFieldIds(column, columns, formulaFieldsOf(document.records))
  const entries = entriesById(document)
  const groups = new Map<string, SummaryGroup>()
  const rankOf = (cell: CustomColumnCell | undefined): number => {
    if (!cell?.text) return Number.MAX_SAFE_INTEGER
    if (column.kind === 'rule' && typeof cell.sort === 'number') return cell.sort
    if (column.kind === 'choice') {
      const index = column.choices?.indexOf(cell.text) ?? -1
      return index < 0 ? 1e9 : index
    }
    return 1e9
  }
  const add = (cell: CustomColumnCell | undefined, object: ZonedObjectQuantities) => {
    const label = cell?.text || NO_VALUE
    const key = cell?.text ? `value:${label.toLocaleLowerCase()}` : ''
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { key, label, rank: rankOf(cell), objects: [] }))
    else group.rank = Math.min(group.rank, rankOf(cell))
    group.objects.push(object)
  }
  for (const object of objects) {
    const entry = entryOfObject(entries.get(object.markup.id), object.markup)
    let parts: ZonedObjectQuantities[] = [object]
    for (const fieldId of fieldIds)
      parts = parts.flatMap((part) =>
        splitObjectByField(document, part, fieldId).map((piece) => piece.object),
      )
    // Number fields never split rows (F21), but a rule over one reads each zone's piece apart.
    parts = parts.map((part) => objectInFieldPieces(document, part, fieldIds))
    for (const part of parts) {
      if (!entry || !part.portions?.length) {
        add(entry?.custom[column.id], part)
        continue
      }
      // Pieces of one part may still differ (a value read from a zone of another page's name).
      const byLabel = new Map<
        string,
        { cell: CustomColumnCell | undefined; portions: ZonePortion[] }
      >()
      for (const portion of part.portions) {
        const cell = customPortionCell(entry, column, columns, portion)
        const label = cell?.text ?? ''
        const same = byLabel.get(label)
        if (same) same.portions.push(portion)
        else byLabel.set(label, { cell, portions: [portion] })
      }
      for (const { cell, portions } of byLabel.values())
        add(cell, objectOfPortions(document, part, portions))
    }
  }
  return [...groups.values()].sort(
    (a, b) => a.rank - b.rank || naturalCollator.compare(a.label, b.label),
  )
}

/**
 * The lines of breakdown `level` over `objects`, in the Summary's order: the document scan behind
 * the file store's `SheetQuery.split` (`src/pdf/store` and tests only; features ask the query).
 */
export function groupObjectsInDocument(
  document: PdfDocument,
  level: PdfTakeoffBreakdown,
  objects: readonly ZonedObjectQuantities[],
): SummaryGroup[] {
  // A field level.
  const fieldId = breakdownLevelFieldId(level)
  if (fieldId !== null) return fieldGroups(document, fieldId, objects)
  if (level.kind === 'column') {
    const column = document.records.markupsList.customColumns.find(
      (item) => item.id === level.columnId,
    )
    if (column) return columnGroups(document, column, objects)
  }
  const groups = new Map<string, SummaryGroup>()
  for (const object of objects) {
    const { markup } = object
    let key: string
    let label: string
    let rank: number
    if (level.kind === 'page') {
      rank = document.pages.findIndex((page) => page.id === markup.pageId)
      key = markup.pageId
      label = document.pages[rank]?.label ?? markup.pageId
    } else if (level.kind === 'layer') {
      rank = document.layers.findIndex((layer) => layer.id === markup.layerId)
      key = markup.layerId
      label = document.layers[rank]?.name ?? markup.layerId
    } else if (level.kind === 'status') {
      rank = document.markupStatuses.findIndex((status) => status.id === markup.statusId)
      key = markup.statusId
      label = document.markupStatuses[rank]?.name ?? markup.statusId
    } else {
      // A custom column that is gone: one blank line.
      key = ''
      label = NO_VALUE
      rank = Number.MAX_SAFE_INTEGER
    }
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { key, label, rank: rank < 0 ? 1e9 : rank, objects: [] }))
    group.objects.push(object)
  }
  return [...groups.values()].sort(
    (a, b) => a.rank - b.rank || a.label.localeCompare(b.label, undefined, { numeric: true }),
  )
}
