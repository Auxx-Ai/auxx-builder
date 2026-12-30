/**
 * What a takeoff total reads: a measure or field over the objects a filter leaves, through
 * `query.group`, so the same `partSums` feeding the estimate's passes and no row list.
 *
 * - **Repeat is never multiplied here:** a drawn measure carries it already, and a field's sum counts it
 *   (`summedFieldValues`).
 * - **`categoryTotals` is not read:** it holds no fields or formulas, and grouping by one set drops the
 *   objects it does not reach, which an unfiltered total must count. A filter on a field leaves out
 *   an object the field does not reach (U5), and only such a total.
 * - **Family and Tab** go by folder, by the badge's id where it finds one, else by name, as a project's
 *   folder may be named otherwise in one member PDF. By name a family comes before a tab of its name.
 * - **Thickness:** `[Thickness]` and `[Depth]` read every candidate of the system size
 *   (`depthFieldCandidates`), first with a value.
 *
 * - **A Rows field's total** (OP12): by name, over the same objects (`readRowsTotal`). Its Repeat and
 *   Levels count as a field's do; `Qty`, Area and the like add up as a sum, each part its share (OP11).
 *
 * A name a scope doesn't hold reads nothing there: a family only some PDFs have is no error (PO31).
 */
import type { AgentTakeoffTotals, AgentTakeoffTotalsRequest } from '../../agent/core/quantities'
import { depthFieldCandidates, thicknessAlias } from '../../project-records/fixed-fields'
import type { PdfDocument } from '../model/document'
import { totalReadText } from '../../project-records/total-read'
import type { PdfField, PdfRowsVariable } from '../model/field'
import { rowsTotalNamed } from '../model/rows-field'
import { takeoffFolderSubtree } from '../model/takeoff-tree'
import { categoryKey } from '../model/zone'
import type { ObjectFilter, SheetQuery } from '../store/types'
import { summedMeasureName } from './measures'

type Read = AgentTakeoffTotalsRequest['reads'][number]
type Filter = Read['filters'][number]
type Answer = Omit<AgentTakeoffTotals['reads'][number], 'key'>

const NOTHING: Answer = { value: null, read: null, objectCount: 0 }

/** The field a name or badge stands for in this scope, or undefined. */
function fieldOfRead(
  fields: readonly PdfField[],
  id: string | undefined,
  name: string,
): PdfField | undefined {
  const key = categoryKey(name)
  return (
    (id && fields.find((field) => field.id === id)) ||
    fields.find((field) => categoryKey(field.name) === key) ||
    // A project's field shown beside a PDF's own of its name (`resolveTakeoffSetup`).
    fields.find((field) => categoryKey(field.name) === categoryKey(`${name} (project)`))
  )
}

/** The fields a head reads, in turn: Depth and Thickness are one size (PO13). */
function fieldIdsOfHead(document: Pick<PdfDocument, 'records'>, read: Read): string[] {
  const fields = document.records.fields ?? []
  const named = fieldOfRead(fields, read.fieldId, read.measure)
  const sized = thicknessAlias(read.measure)
    ? depthFieldCandidates(fields).map((field) => field.id)
    : []
  return [...new Set([...(named ? [named.id] : []), ...sized])]
}

/** The conditions under a family or tab filter's folders. */
function conditionsOfFilter(document: Pick<PdfDocument, 'records'>, filter: Filter): Set<string> {
  const folders = document.records.takeoffFolders
  const places = filter.kind === 'tab' ? folders.filter((folder) => !folder.parentId) : folders
  const under = new Set<string>()
  for (const value of filter.values) {
    if (value.name === null) continue
    const key = categoryKey(value.name)
    const named = places.filter(
      (folder) =>
        categoryKey(folder.name) === key ||
        categoryKey(folder.name) === categoryKey(`${value.name} (project)`),
    )
    // A family may share its tab's name (Columns): `Family =` means the family, not all the tab holds.
    const families = filter.kind === 'family' ? named.filter((folder) => folder.parentId) : []
    const found =
      places.filter((folder) => folder.id === value.id).length > 0
        ? places.filter((folder) => folder.id === value.id)
        : families.length
          ? families
          : named
    for (const folder of found)
      for (const id of takeoffFolderSubtree(folders, folder.id)) under.add(id)
  }
  return new Set(
    document.records.measurementTypes
      .filter((type) => type.folderId !== undefined && type.folderId !== null)
      .filter((type) => under.has(type.folderId!))
      .map((type) => type.id),
  )
}

/** A filter's value keys in field `field`: by the badge's choice where it finds one (a rename). */
function keysOfFilter(field: PdfField, filter: Filter): Set<string> {
  return new Set(
    filter.values.map((value) => {
      if (value.name === null) return ''
      const choice = value.id
        ? field.choices?.find((held) => held.id === value.id || held.templateId === value.id)
        : undefined
      return categoryKey(choice?.name ?? value.name)
    }),
  )
}

const narrowed = (held: ReadonlySet<string> | null, under: ReadonlySet<string>) =>
  held ? new Set([...held].filter((id) => under.has(id))) : under

/** The `ObjectFilter` of a read's filters; null when a filter leaves nothing, with what's missing. */
function objectFilterOf(
  document: Pick<PdfDocument, 'records'>,
  filters: readonly Filter[],
): { filter: ObjectFilter } | { missing?: string } {
  let typeIds: ReadonlySet<string> | null = null
  const fields: { fieldId: string; keys: ReadonlySet<string> }[] = []
  for (const filter of filters) {
    if (filter.kind === 'field') {
      const field = fieldOfRead(document.records.fields ?? [], filter.fieldId, filter.name)
      if (!field) return { missing: filter.name }
      fields.push({ fieldId: field.id, keys: keysOfFilter(field, filter) })
      continue
    }
    typeIds = narrowed(typeIds, conditionsOfFilter(document, filter))
  }
  if (typeIds && !typeIds.size) return {}
  return {
    filter: {
      ...(typeIds ? { typeIds: [...typeIds] } : {}),
      ...(fields.length ? { fields } : {}),
    },
  }
}

/**
 * A read of a Rows field's total (OP12): its `Family` and `Tab` narrow the objects and its other
 * filters are the rows' (OP42). Null: the read names no Rows field.
 */
function readRowsTotal(
  document: Pick<PdfDocument, 'records'>,
  query: Pick<SheetQuery, 'group'>,
  read: Read,
): Answer | null {
  const own = read.filters.filter((filter) => filter.kind === 'field')
  const text = totalReadText({
    measure: read.measure,
    filters: own.map((filter) => ({
      kind: filter.kind,
      name: filter.name,
      values: filter.values.map((value) => value.name),
    })),
  }).slice(1, -1)
  const total = rowsTotalNamed<PdfRowsVariable, PdfField>(document.records.fields, text)
  if (!total) return null
  if ('problem' in total) return NOTHING
  const narrowed = objectFilterOf(
    document,
    read.filters.filter((filter) => filter.kind !== 'field'),
  )
  if (!('filter' in narrowed)) return { ...NOTHING, ...narrowed }
  const groups = query.group(
    narrowed.filter,
    [{ kind: 'condition' as const }],
    [{ fields: [{ key: read.key, fieldIds: [], rowsTotal: text }] }],
  )
  let value: number | null = null
  let objectCount = 0
  for (const group of groups) {
    objectCount += group.objectCount
    const sum = group.fieldSums?.[read.key]
    if (typeof sum === 'number') value = (value ?? 0) + sum
  }
  return { value, read: value === null ? null : 'field', objectCount }
}

/**
 * One read: a measure the takeoff adds up reads `query.group`'s `measures`; anything else is a
 * condition's formula, else a field added up (PO36).
 */
export function readTotalInQuery(
  document: Pick<PdfDocument, 'records'>,
  query: Pick<SheetQuery, 'group'>,
  read: Read,
): Answer {
  const rows = readRowsTotal(document, query, read)
  if (rows) return rows
  const narrowed = objectFilterOf(document, read.filters)
  if (!('filter' in narrowed)) return { ...NOTHING, ...narrowed }
  const by = [{ kind: 'condition' as const }]
  const measure = summedMeasureName(read.measure)
  if (measure) {
    const groups = query.group(narrowed.filter, by, ['measures'])
    const key = categoryKey(measure)
    let value: number | null = null
    let objectCount = 0
    for (const group of groups) {
      objectCount += group.objectCount
      for (const held of group.measures ?? [])
        if (categoryKey(held.name) === key && typeof held.value === 'number')
          value = (value ?? 0) + held.value
    }
    // PLV21: a Height only the fields can work out measures nothing: its per-copy field adds up.
    if (value !== null) return { value, read: 'measure', objectCount }
    const fallen = fieldTotal(document, query, read, narrowed.filter, false)
    return fallen.value === null ? { value, read: 'measure', objectCount } : fallen
  }
  return fieldTotal(document, query, read, narrowed.filter, true)
}

/** A read that adds up a field over `filter`'s objects: with `formulas`, a condition's first. */
function fieldTotal(
  document: Pick<PdfDocument, 'records'>,
  query: Pick<SheetQuery, 'group'>,
  read: Read,
  filter: ObjectFilter,
  formulas: boolean,
): Answer {
  const by = [{ kind: 'condition' as const }]
  const fieldIds = fieldIdsOfHead(document, read)
  const fieldRead = { key: read.key, fieldIds }
  const groups = query.group(filter, by, [
    ...(formulas ? (['formulas'] as const) : []),
    { fields: [fieldRead] },
  ])
  const key = categoryKey(read.measure)
  let value: number | null = null
  let objectCount = 0
  for (const group of groups) {
    objectCount += group.objectCount
    const own = group.formulas?.find((held) => categoryKey(held.name) === key)
    const sum = typeof own?.value === 'number' ? own.value : group.fieldSums?.[read.key]
    if (typeof sum === 'number') value = (value ?? 0) + sum
  }
  return { value, read: value === null ? null : 'field', objectCount }
}
