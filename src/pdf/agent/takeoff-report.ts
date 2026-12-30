/**
 * What `get_takeoff` reports beyond the totals: conditions narrowed to a folder or a list, broken
 * down as the Summary breaks down (choice fields, a choice or rule column, page, layer, status;
 * `SheetQuery.split`), custom column totals per line, a rule column's "without a band" parts, and
 * each object's parts across zones with their zones, quantities and column values. Every number is
 * the Summary's own sum, so the agent reads what the user sees: quantities and number and formula
 * column totals count each part's Repeat ("Typical L3–L11" brings ×9, counted nine times), already
 * applied, and each part says its `repeat`.
 *
 * Edge tags: when the PDF has a field that applies to edges, every area, perimeter and Linear
 * condition, breakdown line and part carries `edgeLengths`: the length of every edge, of the
 * untagged edges, and per tag (`objectEdgeLengths`: cut by the line's zones and multiplied as its
 * quantities are).
 *
 * Holes: an Area condition whose objects have holes lists them, each with its object, loop, one
 * hole's size and its holes fields' values; nothing fixed names a kind.
 *
 * The objects and the conditions' totals come from the sheet store's query (`PS-1` step 2), never
 * from the document's records; the document gives the setup (conditions, fields, columns).
 */
import { isFieldNames } from '../model/field'
import { ROWS_QTY_NAME, ROWS_TOTAL_MARK, rowsFieldsOf } from '../model/rows-field'
import { readFieldRows } from '../takeoff/field-rows'
import { rowsTotalMeasures } from '../takeoff/measures'
import { capList } from '../../agent/core/paging'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { PdfDocument } from '../model/document'
import type { PdfCustomColumn } from '../model/markups-list'
import {
  conditionKindOf,
  isTakeoffKind,
  type PdfTakeoffBreakdown,
  type PdfTakeoffKind,
} from '../model/takeoff'
import { countItemPieceOf } from '../model/count-geometry'
import { takeoffFolderSubtree } from '../model/takeoff-tree'
import type { PdfMeasurementType } from '../model/measurement-type'
import { columnFieldIds, formulaFieldsOf, formulaNameKey } from '../list/custom-columns'
import {
  customPortionCell,
  entryOfObject,
  type MarkupsListEntry,
  markupsListPartsFieldIds,
} from '../list/entries'
import { breakdownName, customColumnSum, NO_VALUE } from '../takeoff/summary'
import {
  type ConditionTotals,
  splitObjectByField,
  sumTakeoffQuantities,
  type ZonedObjectQuantities,
} from '../takeoff/quantities'
import type { ObjectFilter, SheetQuery } from '../store/types'
import { repeatFactorOf } from '../takeoff/repeat'
import { fieldValue } from '../takeoff/field-values'
import { edgeTagLengthsOut, fieldNameOf, isFieldRefRefusal, pdfFieldOf } from './field-refs'
import { round } from './define'
import { holeSummaries } from './summaries'
import { hasTaggableEdges } from '../model/edge-tags'
import { edgeSetIds, objectsEdgeLengths } from '../takeoff/edge-lengths'

/** A breakdown level as the agent names it: choice fields and columns by id or name (C1). */
export type TakeoffLevelInput =
  | 'page'
  | 'layer'
  | 'status'
  | { fieldId: string }
  | { column: string }

export interface TakeoffReportInput {
  pageIds?: readonly string[]
  folderId?: string
  conditionIds?: readonly string[]
  /** A choice field (id, name or id prefix): a first breakdown level by its values. */
  fieldId?: string
  columns?: readonly string[]
  breakdown?: readonly TakeoffLevelInput[]
  zoneParts?: boolean
}

const kindOf = (type: PdfMeasurementType) => conditionKindOf(type.kind as PdfTakeoffKind)

const quantitiesOut = (totals: ConditionTotals) =>
  Object.values(totals.quantities).map((quantity) => ({
    number: quantity.def.number,
    label: quantity.def.label,
    quantity: quantity.def.quantity,
    value: quantity.value === null ? null : round(quantity.value, 3),
    text: quantity.text,
  }))

const distinctMarkups = (objects: readonly ZonedObjectQuantities[]) => [
  ...new Set(objects.map((object) => object.markup.id)),
]

/** The report's setup resolved against `document`, or the refusal. */
function resolved(document: PdfDocument, input: TakeoffReportInput) {
  const records = document.records
  /** A choice field by id, name or id prefix; another kind does not break down (F21). */
  const fieldOf = (ref: string) => {
    const field = pdfFieldOf(document, ref)
    if (isFieldRefRefusal(field)) return field
    return field.kind === 'choice'
      ? field
      : { refusal: `${field.name} is a ${field.kind} field; break down by a choice field.` }
  }
  const columnOf = (ref: string) =>
    records.markupsList.customColumns.find((column) => column.id === ref) ??
    records.markupsList.customColumns.find(
      (column) => formulaNameKey(column.name) === formulaNameKey(ref),
    )
  const levels: PdfTakeoffBreakdown[] = []
  for (const level of input.breakdown ?? []) {
    if (typeof level === 'string') levels.push({ kind: level })
    else if ('fieldId' in level) {
      const field = fieldOf(level.fieldId)
      if (isFieldRefRefusal(field)) return field.refusal
      levels.push({ kind: 'field', fieldId: field.id })
    } else {
      const column = columnOf(level.column)
      if (!column) return `There is no custom column "${level.column}".`
      if (column.kind !== 'rule' && column.kind !== 'choice' && column.kind !== 'text')
        return `${column.name} is a ${column.kind} column; break down by a rule, choice or text column.`
      levels.push({ kind: 'column', columnId: column.id })
    }
  }
  let firstFieldId: string | null = null
  if (input.fieldId !== undefined) {
    const field = fieldOf(input.fieldId)
    if (isFieldRefRefusal(field)) return field.refusal
    firstFieldId = field.id
    if (!levels.some((level) => level.kind === 'field' && level.fieldId === field.id))
      levels.unshift({ kind: 'field', fieldId: field.id })
  }
  if (levels.length > 3) return 'A breakdown has at most 3 levels (fieldId counts as one).'
  const columns: PdfCustomColumn[] = []
  for (const ref of input.columns ?? []) {
    const column = columnOf(ref)
    if (!column) return `There is no custom column "${ref}".`
    if (!columns.includes(column)) columns.push(column)
  }
  let conditions = records.measurementTypes.filter((type) => isTakeoffKind(type.kind))
  if (input.folderId !== undefined) {
    if (!records.takeoffFolders.some((folder) => folder.id === input.folderId))
      return `There is no takeoff folder "${input.folderId}".`
    const folders = takeoffFolderSubtree(records.takeoffFolders, input.folderId)
    conditions = conditions.filter((type) => type.folderId && folders.has(type.folderId))
  }
  if (input.conditionIds) {
    const missing = input.conditionIds.find((id) => !conditions.some((type) => type.id === id))
    if (missing)
      return records.measurementTypes.some((type) => type.id === missing)
        ? `The condition "${missing}" is not in the folder asked for.`
        : `There is no takeoff condition "${missing}".`
    const wanted = new Set(input.conditionIds)
    conditions = conditions.filter((type) => wanted.has(type.id))
  }
  // The fields parts are split by (F6): the asked one, the breakdown's, those the columns read.
  const partSets: string[] = []
  const addSet = (id: string) => void (partSets.includes(id) || partSets.push(id))
  if (firstFieldId) addSet(firstFieldId)
  for (const level of levels) if (level.kind === 'field') addSet(level.fieldId)
  for (const column of columns)
    for (const id of columnFieldIds(
      column,
      records.markupsList.customColumns,
      formulaFieldsOf(records),
    ))
      addSet(id)
  if (input.zoneParts && !partSets.length) {
    const fallback = markupsListPartsFieldIds(document)
    if (!fallback.length) return 'zoneParts needs a field that zones set: the PDF has none.'
    for (const id of fallback) addSet(id)
  }
  return { levels, columns, conditions, partSets }
}

/** A page id no page has: `pageIds: []` asks for no page, where an empty filter means every page. */
const NO_PAGE = ''

/**
 * The conditions of `query` as `get_takeoff` reports them (`input` narrows and breaks them down),
 * with the setup of `document`, or the refusal.
 */
export function takeoffReport(
  query: SheetQuery,
  document: PdfDocument,
  input: TakeoffReportInput,
): Record<string, unknown> | string {
  const setup = resolved(document, input)
  if (typeof setup === 'string') return setup
  const { levels, columns, conditions, partSets } = setup
  const records = document.records
  const folders = new Map(records.takeoffFolders.map((folder) => [folder.id, folder.name]))
  const pageFilter: Pick<ObjectFilter, 'pageIds'> = input.pageIds
    ? { pageIds: input.pageIds.length ? input.pageIds : [NO_PAGE] }
    : {}
  // The list's cells per part (custom columns), from the store's list entries.
  let listEntries: Map<string, MarkupsListEntry> | null = null
  const entryOf = (markupId: string) =>
    (listEntries ??= new Map(query.listEntries().map((entry) => [entry.markup.id, entry]))).get(
      markupId,
    )
  const allColumns = records.markupsList.customColumns
  const limit = AGENT_LIMITS.maxListedRecords

  // The objects, their lines and sums are the query's (`objects`, `split`, `sum`).
  const sumOf = (type: PdfMeasurementType, list: readonly ZonedObjectQuantities[]) =>
    query.sum(type.id, list) ?? sumTakeoffQuantities(document, type.id, kindOf(type), list)
  const sumsOf = (objects: readonly ZonedObjectQuantities[]) => {
    const sums = columns.flatMap((column) => {
      const total = customColumnSum(document, column, objects)
      return total === null ? [] : [{ id: column.id, name: column.name, total: round(total, 3) }]
    })
    return sums.length ? { columns: sums } : {}
  }

  // ET10: edge lengths by tag of areas, perimeters and Linears, when a set applies to edges.
  const edgeSets = edgeSetIds(document).length > 0
  const edgesOf = (type: PdfMeasurementType, objects: readonly ZonedObjectQuantities[]) => {
    if (!edgeSets || !hasTaggableEdges(type.kind)) return {}
    const lengths = objectsEdgeLengths(document, objects)
    if (!lengths) return {}
    return {
      edgeLengths: {
        totalMm: round(lengths.totalMm, 3),
        untaggedMm: round(lengths.untaggedMm, 3),
        tags: edgeTagLengthsOut(document, lengths),
      },
    }
  }

  const groupsOf = (
    type: PdfMeasurementType,
    objects: readonly ZonedObjectQuantities[],
    rest: readonly PdfTakeoffBreakdown[],
  ): Record<string, unknown>[] => {
    const [level, ...deeper] = rest
    if (!level) return []
    return query.split(level, objects).map((group) => {
      const totals = sumOf(type, group.objects)
      return {
        level: breakdownName(level, document),
        label: group.label,
        objectCount: distinctMarkups(group.objects).length,
        quantities: quantitiesOut(totals),
        ...edgesOf(type, group.objects),
        ...sumsOf(group.objects),
        ...(deeper.length ? { groups: groupsOf(type, group.objects, deeper) } : {}),
      }
    })
  }

  const withoutBand = (type: PdfMeasurementType, objects: readonly ZonedObjectQuantities[]) =>
    columns
      .filter((column) => column.kind === 'rule')
      .map((column) => {
        const none = query
          .split({ kind: 'column', columnId: column.id }, objects)
          .find((group) => group.label === NO_VALUE && group.key === '')
        const ids = none ? distinctMarkups(none.objects) : []
        return {
          id: column.id,
          name: column.name,
          withoutBand: {
            objectCount: ids.length,
            markupIds: capList(ids, limit).rows,
            ...(none
              ? {
                  quantities: quantitiesOut(sumOf(type, none.objects)),
                }
              : {}),
          },
        }
      })

  /** A part's Repeat (F18), already in its quantities; nothing for ×1. */
  const repeatOf = (part: ZonedObjectQuantities) => {
    const factor = repeatFactorOf(document, part.markup, part.portions?.[0]?.part)
    return factor === 1 ? {} : { repeat: round(factor, 4) }
  }

  /** The value of each field a part was split by (F6), with the zone that gave it. */
  const zonesOfPart = (part: ZonedObjectQuantities) => {
    const portion = part.portions?.[0]
    return (part.fieldClip ?? []).map(({ fieldId }) => {
      const resolved = fieldValue(document, part.markup, fieldId, portion?.part)
      const value = resolved.value
      const name =
        portion?.copies?.[fieldId] ??
        (isFieldNames(value) ? (value[0] ?? null) : typeof value === 'string' ? value : null)
      return {
        field: fieldNameOf(document, fieldId),
        zone: name,
        ...(resolved.origin === 'zone' && resolved.zoneId ? { zoneId: resolved.zoneId } : {}),
      }
    })
  }

  /** The parts of `objects`, at most `limit`; `partsTruncated` when more were left out. */
  const partsOf = (
    type: PdfMeasurementType,
    objects: readonly ZonedObjectQuantities[],
  ): { parts: Record<string, unknown>[]; partsTruncated?: true } => {
    const out: Record<string, unknown>[] = []
    for (const object of objects) {
      let parts: ZonedObjectQuantities[] = [object]
      for (const fieldId of partSets)
        parts = parts.flatMap((part) =>
          splitObjectByField(document, part, fieldId).map((piece) => piece.object),
        )
      const entry = columns.length
        ? entryOfObject(entryOf(object.markup.id), object.markup)
        : undefined
      // A count's item group is a row of its own (CI11): say which points it is. A Linear's value
      // set too, its own values' row saying which segments it is.
      const item = countItemPieceOf(object.markup)
      const itemOrigin = !item
        ? {}
        : object.markup.kind === 'measure-polylength'
          ? { ...(item.groupId ? { origin: 'item' } : {}), segmentIndexes: item.indexes }
          : item.groupId
            ? { origin: 'item', itemIndexes: item.indexes }
            : {}
      for (const part of parts) {
        if (out.length >= limit) return { parts: out, partsTruncated: true }
        const values = columns.map((column) => {
          const sum = customColumnSum(document, column, [part])
          if (sum !== null) return [column.name, round(sum, 3)] as const
          const labels = new Set<string>()
          if (entry && part.portions?.length)
            for (const portion of part.portions) {
              const text = customPortionCell(entry, column, allColumns, portion)?.text
              if (text) labels.add(text)
            }
          else if (entry?.custom[column.id]?.text) labels.add(entry.custom[column.id].text)
          return [column.name, labels.size ? [...labels].join(', ') : null] as const
        })
        out.push({
          markupId: object.markup.id,
          ...itemOrigin,
          zones: zonesOfPart(part),
          share: round(
            part.portions ? part.portions.reduce((sum, portion) => sum + portion.share, 0) : 1,
            4,
          ),
          quantities: quantitiesOut(sumOf(type, [part])),
          ...edgesOf(type, [part]),
          ...repeatOf(part),
          ...(values.length ? { columns: Object.fromEntries(values) } : {}),
        })
      }
    }
    return { parts: out }
  }

  /**
   * OP12, OP20: what `objects` hold of each Rows field: its totals added up, in the measures' units,
   * each object's rows by names (what a row reads, its choices' and defaults' too). None with no rows.
   */
  const rowsOf = (objects: readonly ZonedObjectQuantities[]) => {
    const out = rowsFieldsOf(records.fields).flatMap((field) => {
      const held = objects.flatMap((object) => {
        const read = readFieldRows(document, object.markup, field.id)
        return read?.rows.length
          ? [{ markupId: object.markup.id, inherited: read.inherited, read }]
          : []
      })
      if (!held.length) return []
      const totals: Record<string, number> = {}
      for (const object of objects)
        for (const measure of rowsTotalMeasures(document, object))
          if (
            typeof measure.value === 'number' &&
            measure.name.startsWith(`${field.name} ${ROWS_TOTAL_MARK} `)
          )
            totals[measure.name] = round((totals[measure.name] ?? 0) + measure.value, 3)
      const seen = new Set<string>()
      const listed = held.filter(({ markupId }) => {
        if (seen.has(markupId)) return false
        seen.add(markupId)
        return true
      })
      const capped = capList(listed, limit)
      return [
        {
          field: field.name,
          fieldId: field.id,
          totals,
          objects: capped.rows.map(({ markupId, inherited, read }) => ({
            markupId,
            ...(inherited ? { inherited: true } : {}),
            rows: read.rows.map((row) => ({
              id: row.row.id,
              [ROWS_QTY_NAME]: row.qty,
              ...Object.fromEntries(
                Object.values(row.cells).map((cell) => [cell.variable.name, cell.value]),
              ),
            })),
          })),
          ...(capped.rows.length < listed.length ? { objectsTruncated: true } : {}),
        },
      ]
    })
    return out.length ? { rows: out } : {}
  }

  /** HF17: the holes of `objects`' areas, at most `limit`; `holesTruncated` when more were left out. */
  const holesOf = (objects: readonly ZonedObjectQuantities[]) => {
    const seen = new Set<string>()
    const holes = objects.flatMap(({ markup }) => {
      if (seen.has(markup.id)) return []
      seen.add(markup.id)
      return holeSummaries(document, markup).map((hole) => ({ markupId: markup.id, ...hole }))
    })
    if (!holes.length) return {}
    const capped = capList(holes, limit)
    return {
      holes: capped.rows,
      ...(capped.rows.length < holes.length ? { holesTruncated: true } : {}),
    }
  }

  const report = conditions.map((type) => {
    const objects = query.objects({ typeIds: [type.id], ...pageFilter })
    const totals = query.totals(type.id, pageFilter) ?? sumOf(type, objects)
    const bands = withoutBand(type, objects)
    const columnsOut = columns.map((column) => {
      const total = customColumnSum(document, column, objects)
      const band = bands.find((item) => item.id === column.id)
      return {
        id: column.id,
        name: column.name,
        kind: column.kind,
        ...(total !== null ? { total: round(total, 3) } : {}),
        ...(band ? { withoutBand: band.withoutBand } : {}),
      }
    })
    return {
      id: type.id,
      name: type.name,
      kind: kindOf(type),
      measurementKind: type.kind,
      folder: type.folderId ? (folders.get(type.folderId) ?? null) : null,
      objectCount: totals.objectCount,
      uncalibrated: totals.uncalibrated,
      quantities: quantitiesOut(totals),
      ...edgesOf(type, objects),
      ...rowsOf(objects),
      ...holesOf(objects),
      ...(columnsOut.length ? { columns: columnsOut } : {}),
      ...(levels.length && objects.length ? { breakdown: groupsOf(type, objects, levels) } : {}),
      ...(input.zoneParts ? partsOf(type, objects) : {}),
    }
  })
  return {
    ...(levels.length ? { breakdown: levels.map((level) => breakdownName(level, document)) } : {}),
    ...(input.zoneParts ? { partsBy: partSets.map((id) => fieldNameOf(document, id)) } : {}),
    conditions: report,
  }
}
