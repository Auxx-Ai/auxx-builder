/**
 * The file store's whole-set queries (`PS-1` step 2): every primitive answered by scanning the one
 * document with today's helpers (`markupsListEntriesInDocument`,
 * `takeoffObjectsByConditionInDocument`, `conditionTotalsInDocument`, `groupObjectsInDocument`,
 * `categoryUseInDocument`, `categoryValuesOf` and the rest), so the answers are today's by
 * construction.
 *
 * A document is never changed after a command, so the query is memoized per document object (and
 * reader), as `quantities.ts` memoizes per document; `revision` is a token per document object.
 */
import type { AgentTakeoffMeasure } from '../../agent/core/quantities'
import type { PdfReader } from '../../integrations/pdf'
import { searchText as searchPageText } from '../../integrations/pdf'
import { parsePageTargetRange } from '../commands/page-target'
import { measurementTypeFollowers } from '../commands/measurement-types'
import { type MarkupsListEntry, matchesMarkupsListFilter } from '../list/entries'
import { markupsListNote } from '../list/note-cells'
import {
  markupsListEntriesInDocument,
  usedConditionIdsInDocument,
  markupsListFacetOptionsInDocument,
} from '../list/entries-scan'
import { conditionKindOf, isTakeoffKind } from '../model/takeoff'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfCustomColumn, PdfMarkupsListFilter } from '../model/markups-list'
import { takeoffFolderSubtree } from '../model/takeoff-tree'
import { readerPageTexts } from '../panel/reader-cache'
import { pageScaleTag } from '../panel/page-scale-tag'
import { categoryValuesOf } from '../takeoff/categories'
import {
  categoryUseInDocument,
  categoryValueMarkupIdsInDocument,
  fieldUseInDocument,
  warmFieldUseInDocument,
} from '../takeoff/category-panel-scan'
import {
  summedFieldValues,
  summedFormulaMeasures,
  summedTakeoffMeasures,
} from '../takeoff/measures'
import {
  type ConditionTotals,
  drawnObjectCount,
  restrictObjectToFieldChoices,
  restrictObjectToZones,
  sumTakeoffQuantities,
  type ZonedObjectQuantities,
} from '../takeoff/quantities'
import {
  conditionTotalsInDocument,
  takeoffObjectsByConditionInDocument,
} from '../takeoff/quantities-scan'
import { groupObjectsInDocument } from '../takeoff/summary-scan'
import { documentZones } from '../takeoff/zones'
import type { PageRef } from '../../persistence/page-ref'
import {
  type Breakdown,
  type Group,
  type ListEntriesOptions,
  type Measure,
  type MarkupFilter,
  type MarkupRow,
  type ObjectFilter,
  type ObjectLine,
  type PageFilter,
  type PageRow,
  type RecordFilter,
  type RecordRef,
  SHEET_QUERY,
  type SheetQuery,
  type TextHit,
  type TextSearchOptions,
  type TotalsFilter,
  type Usage,
  type UsageRef,
  type ZoneRow,
} from './types'

/** The empty Markups List filter: every markup. */
const EVERY_MARKUP: PdfMarkupsListFilter = {
  kinds: [],
  subjects: [],
  typeIds: [],
  pageIds: [],
  statusIds: [],
  layerIds: [],
  authors: [],
  text: '',
}

const listFilterOf = (filter: MarkupFilter): PdfMarkupsListFilter => ({
  kinds: [...(filter.kinds ?? [])],
  subjects: [...(filter.subjects ?? [])],
  typeIds: [...(filter.typeIds ?? [])],
  pageIds: [...(filter.pageIds ?? [])],
  statusIds: [...(filter.statusIds ?? [])],
  layerIds: [...(filter.layerIds ?? [])],
  authors: [...(filter.authors ?? [])],
  ...(filter.zones ? { zones: [...filter.zones] } : {}),
  ...(filter.overriddenText ? { overriddenText: true as const } : {}),
  text: filter.text ?? '',
})

const NO_READER = {}
const queries = new WeakMap<PdfDocument, WeakMap<object, SheetQuery>>()
let revisions = 0

/**
 * The whole-set queries over `document`; `reader` (the document's) answers `searchText`, which
 * finds nothing without one. Memoized per document object and reader.
 */
export function fileSheetQuery(document: PdfDocument, reader: PdfReader | null = null): SheetQuery {
  let byReader = queries.get(document)
  if (!byReader) queries.set(document, (byReader = new WeakMap()))
  const key = reader ?? NO_READER
  let query = byReader.get(key)
  if (!query) byReader.set(key, (query = createFileSheetQuery(document, reader)))
  return query
}

/** Whether `filter` asks for nothing beyond what `conditionTotalsInDocument` memoizes. */
const plainTotals = (filter: TotalsFilter): boolean =>
  !filter.layerIds?.length &&
  !filter.statusIds?.length &&
  (!filter.zones?.length ||
    (filter.zones.length === 1 &&
      filter.zones[0].names.size === 1 &&
      [...filter.zones[0].names][0] !== null))

/** What `each` gives every object of a group, added up by name in the order first read. */
function eachSums(
  objects: readonly ZonedObjectQuantities[],
  each: (object: ZonedObjectQuantities) => readonly AgentTakeoffMeasure[],
): AgentTakeoffMeasure[] {
  const sums = new Map<string, AgentTakeoffMeasure>()
  for (const object of objects)
    for (const measure of each(object)) {
      const key = measure.name.trim().toLowerCase()
      const held = sums.get(key)
      sums.set(
        key,
        held ? { ...held, value: (held.value ?? 0) + (measure.value ?? 0) } : { ...measure },
      )
    }
  return [...sums.values()]
}

function createFileSheetQuery(document: PdfDocument, reader: PdfReader | null): SheetQuery {
  const revision = `file:${document.documentId}:${document.revisionId}:${++revisions}`
  const refOf = (pageId: string): PageRef => ({
    documentId: document.documentId,
    pageId,
  })

  // ── Pages ──
  let pageRows: PageRow[] | null = null
  const allPages = (): PageRow[] =>
    (pageRows ??= document.pages.map(
      (page, index): PageRow => ({
        ref: refOf(page.id),
        id: page.id,
        index,
        label: page.label,
        widthMm: page.widthMm,
        heightMm: page.heightMm,
        rotation: page.rotation,
        scaleTag: pageScaleTag(document, page.id)?.short ?? null,
        ...(page.issue ? { issue: page.issue } : {}),
      }),
    ))
  const pages = (filter: PageFilter = {}): PageRow[] => {
    let rows = allPages()
    if (filter.ids) {
      const ids = new Set(filter.ids)
      rows = rows.filter((row) => ids.has(row.id))
    }
    if (filter.labels) {
      const labels = new Set(filter.labels.map((label) => label.trim().toLowerCase()))
      rows = rows.filter((row) => labels.has(row.label.trim().toLowerCase()))
    }
    if (filter.range !== undefined) {
      const read = parsePageTargetRange(filter.range, allPages())
      if (!read.ok) return []
      const chosen = new Set(read.indexes)
      rows = rows.filter((row) => chosen.has(row.index))
    }
    return rows
  }
  const pageOf = (label: string): PageRow | null => {
    const wanted = label.trim()
    if (!wanted) return null
    const rows = allPages()
    const lower = wanted.toLowerCase()
    return (
      rows.find((row) => row.label.trim() === wanted) ??
      rows.find((row) => row.label.trim().toLowerCase() === lower) ??
      null
    )
  }
  const labelTaken = (label: string, exceptId?: string): boolean => {
    const wanted = label.trim().toLowerCase()
    return document.pages.some(
      (page) => page.id !== exceptId && page.label.trim().toLowerCase() === wanted,
    )
  }

  // ── Markups ──
  let entries: MarkupsListEntry[] | null = null
  const allEntries = () => (entries ??= markupsListEntriesInDocument(document))
  const rowsById = new Map<string, MarkupRow>()
  const rowOf = (entry: MarkupsListEntry): MarkupRow => {
    let row = rowsById.get(entry.markup.id)
    if (row) return row
    const { markup } = entry
    const fields = 'fields' in markup ? markup.fields : undefined
    const note = markupsListNote(markup)
    row = {
      ref: refOf(markup.pageId),
      id: markup.id,
      pageId: markup.pageId,
      order: entry.index,
      pageIndex: entry.pageIndex,
      kind: markup.kind,
      typeId: entry.typeId,
      ...(markup.groupId ? { groupId: markup.groupId } : {}),
      subject: markup.subject,
      author: markup.author,
      statusId: markup.statusId,
      layerId: markup.layerId,
      locked: markup.locked,
      createdAt: markup.createdAt,
      modifiedAt: markup.modifiedAt,
      commentCount: markup.comments.length,
      ...(note ? { note } : {}),
      hidden: entry.hidden,
      searchText: entry.haystack,
      quantities: entry.quantities,
      format: entry.format,
      uncalibrated: entry.value !== null && entry.value.format === null,
      ...(fields ? { fields } : {}),
      customValues: entry.customValues,
    }
    rowsById.set(markup.id, row)
    return row
  }
  const filteredEntries = (filter: MarkupFilter): MarkupsListEntry[] => {
    const listFilter = listFilterOf(filter)
    const ids = filter.ids ? new Set(filter.ids) : null
    const category = filter.category
      ? new Set(
          categoryValueMarkupIdsInDocument(
            document,
            filter.category.setId,
            filter.category.name,
            null,
          ),
        )
      : null
    return allEntries().filter(
      (entry) =>
        (!ids || ids.has(entry.markup.id)) &&
        (!category || category.has(entry.markup.id)) &&
        matchesMarkupsListFilter(entry, listFilter),
    )
  }
  const markups = (filter: MarkupFilter = {}): MarkupRow[] => filteredEntries(filter).map(rowOf)
  let usedConditions: ReadonlySet<string> | null = null
  const usedConditionIds = () => (usedConditions ??= usedConditionIdsInDocument(document))
  const records = async (
    which: readonly string[] | MarkupFilter,
    options: { limit?: number } = {},
  ): Promise<PdfMarkup[]> => {
    let found: PdfMarkup[]
    if (Array.isArray(which)) {
      const ids = new Set(which as readonly string[])
      found = document.records.markups.filter((markup) => ids.has(markup.id))
    } else found = filteredEntries(which as MarkupFilter).map((entry) => entry.markup)
    return options.limit !== undefined ? found.slice(0, options.limit) : found
  }
  const facets = (filter: MarkupFilter = {}) =>
    markupsListFacetOptionsInDocument(document, allEntries(), {
      ...EVERY_MARKUP,
      ...listFilterOf(filter),
    })

  // ── Takeoff objects ──
  const types = new Map(document.records.measurementTypes.map((type) => [type.id, type]))
  // TODO(takeoff-fields:K→A) rank by the fields split by (`fieldSplit`) once objects split by fields.
  const setRank = new Map(
    [...(document.records.fields ?? [])]
      .sort((a, b) => a.order - b.order)
      .map((field, i) => [field.id, i]),
  )
  const objects = (filter: ObjectFilter = {}): ZonedObjectQuantities[] => {
    const byType = takeoffObjectsByConditionInDocument(document)
    let typeIds = filter.typeIds?.length ? new Set(filter.typeIds) : null
    if (filter.folderIds?.length) {
      const folders = new Set(
        filter.folderIds.flatMap((id) => [
          ...takeoffFolderSubtree(document.records.takeoffFolders, id),
        ]),
      )
      const inFolders = document.records.measurementTypes
        .filter((type) => type.folderId !== undefined && folders.has(type.folderId))
        .map((type) => type.id)
      typeIds = new Set(typeIds ? inFolders.filter((id) => typeIds!.has(id)) : inFolders)
    }
    const pageIds = filter.pageIds?.length ? new Set(filter.pageIds) : null
    const layerIds = filter.layerIds?.length ? new Set(filter.layerIds) : null
    const statusIds = filter.statusIds?.length ? new Set(filter.statusIds) : null
    const zones = filter.zones?.length ? [...filter.zones] : null
    if (zones?.some((zone) => !setRank.has(zone.setId))) return []
    zones?.sort((a, b) => setRank.get(a.setId)! - setRank.get(b.setId)!)
    const out: ZonedObjectQuantities[] = []
    for (const [typeId, list] of byType) {
      if (typeIds && !typeIds.has(typeId)) continue
      for (const object of list) {
        const { markup } = object
        if (pageIds && !pageIds.has(markup.pageId)) continue
        if (layerIds && !layerIds.has(markup.layerId)) continue
        if (statusIds && !statusIds.has(markup.statusId)) continue
        let part: ZonedObjectQuantities | null = object
        for (const zone of zones ?? []) {
          part = restrictObjectToZones(document, part, zone.setId, zone.names)
          if (!part) break
        }
        for (const field of filter.fields ?? []) {
          if (!part) break
          part = restrictObjectToFieldChoices(document, part, field.fieldId, field.keys)
        }
        if (part) out.push(part)
      }
    }
    return out
  }

  const totalsCache = new Map<string, ConditionTotals | null>()
  const totals = (typeId: string, filter: TotalsFilter = {}): ConditionTotals | null => {
    if (plainTotals(filter))
      return conditionTotalsInDocument(document, typeId, {
        ...(filter.pageIds?.length ? { pageIds: filter.pageIds } : {}),
        ...(filter.zones?.length
          ? {
              zone: {
                fieldId: filter.zones[0].setId,
                name: [...filter.zones[0].names][0]!,
              },
            }
          : {}),
      })
    const key = JSON.stringify([
      typeId,
      filter.pageIds ?? [],
      filter.layerIds ?? [],
      filter.statusIds ?? [],
      (filter.zones ?? []).map((zone) => [zone.setId, [...zone.names]]),
    ])
    if (totalsCache.has(key)) return totalsCache.get(key)!
    const type = types.get(typeId)
    const result =
      type && isTakeoffKind(type.kind)
        ? sumTakeoffQuantities(
            document,
            typeId,
            conditionKindOf(type.kind),
            objects({ ...filter, typeIds: [typeId] }),
          )
        : null
    totalsCache.set(key, result)
    return result
  }

  const byCondition = (list: readonly ZonedObjectQuantities[]) => {
    const out = new Map<string, ZonedObjectQuantities[]>()
    for (const object of list) {
      const members = out.get(object.markup.typeId)
      if (members) members.push(object)
      else out.set(object.markup.typeId, [object])
    }
    return out
  }
  const conditionRank = new Map(document.records.measurementTypes.map((type, i) => [type.id, i]))
  const split = (level: Breakdown, list: readonly ZonedObjectQuantities[]): ObjectLine[] =>
    level.kind === 'condition'
      ? [...byCondition(list).entries()]
          .map(([typeId, members]) => ({
            key: typeId,
            label: types.get(typeId)?.name ?? typeId,
            rank: conditionRank.get(typeId) ?? Number.MAX_SAFE_INTEGER,
            objects: members,
          }))
          .sort((a, b) => a.rank - b.rank)
      : groupObjectsInDocument(document, level, list)
  const groupsOf = (
    list: readonly ZonedObjectQuantities[],
    levels: readonly Breakdown[],
    measures: readonly Measure[],
  ): Group[] => {
    const [level, ...rest] = levels
    return split(level, list).map((line) => groupOf(line, level, rest, measures))
  }
  const sum = (typeId: string, list: readonly ZonedObjectQuantities[]): ConditionTotals | null => {
    const type = types.get(typeId)
    return type && isTakeoffKind(type.kind)
      ? sumTakeoffQuantities(document, typeId, conditionKindOf(type.kind), list)
      : null
  }
  const groupOf = (
    line: {
      key: string
      label: string
      rank: number
      objects: readonly ZonedObjectQuantities[]
    },
    level: Breakdown | null,
    rest: readonly Breakdown[],
    measures: readonly Measure[],
  ): Group => {
    const typeIds = new Set(line.objects.map((object) => object.markup.typeId))
    const typeId = typeIds.size === 1 ? [...typeIds][0] : undefined
    const type = typeId !== undefined ? types.get(typeId) : undefined
    const group: Group = {
      key: line.key,
      label: line.label,
      rank: line.rank,
      level,
      ...(typeId !== undefined ? { typeId } : {}),
      markupIds: [...new Set(line.objects.map((object) => object.markup.id))],
      objectCount: drawnObjectCount(line.objects),
      children: rest.length ? groupsOf(line.objects, rest, measures) : [],
    }
    if (type && isTakeoffKind(type.kind)) {
      if (measures.includes('totals'))
        group.totals = sumTakeoffQuantities(
          document,
          type.id,
          conditionKindOf(type.kind),
          line.objects,
        )
      if (measures.includes('measures'))
        group.measures = summedTakeoffMeasures(document, line.objects, type)
      if (measures.includes('formulas'))
        group.formulas = summedFormulaMeasures(document, line.objects)
      for (const measure of measures)
        if (typeof measure === 'object' && 'fields' in measure)
          group.fieldSums = summedFieldValues(document, line.objects, measure.fields)
        else if (typeof measure === 'object') group.eachSums = eachSums(line.objects, measure.each)
    }
    return group
  }
  const group = (
    filter: ObjectFilter,
    by: readonly Breakdown[],
    measures: readonly Measure[] = [],
  ): Group[] => {
    const list = objects(filter)
    if (!by.length)
      return [groupOf({ key: '', label: '', rank: 0, objects: list }, null, [], measures)]
    return groupsOf(list, by, measures)
  }

  // ── Usage ──
  const usageOf = (markups: readonly PdfMarkup[], conditionIds?: readonly string[]): Usage => {
    const byPage: Record<string, number> = {}
    for (const markup of markups) byPage[markup.pageId] = (byPage[markup.pageId] ?? 0) + 1
    return {
      markupIds: markups.map((markup) => markup.id),
      byPage,
      locked: markups.filter((markup) => markup.locked).length,
      ...(conditionIds ? { conditionIds } : {}),
    }
  }
  const valueUsage = (rows: ReturnType<typeof categoryValuesOf>): Usage => {
    const ids = new Set<string>()
    const conditionIds = new Set<string>()
    for (const row of rows) {
      for (const zone of row.zones) ids.add(zone.id)
      for (const id of row.handMarkupIds) ids.add(id)
      for (const id of row.edgeMarkupIds) ids.add(id)
      for (const id of row.defaultConditionIds) conditionIds.add(id)
    }
    return usageOf(
      document.records.markups.filter((markup) => ids.has(markup.id)),
      [...conditionIds],
    )
  }
  const usage = (ref: UsageRef): Usage => {
    const all = document.records.markups
    switch (ref.kind) {
      case 'layer':
        return usageOf(all.filter((markup) => markup.layerId === ref.id))
      case 'status':
        return usageOf(all.filter((markup) => markup.statusId === ref.id))
      case 'condition':
        return usageOf(measurementTypeFollowers(document, ref.id))
      case 'zoneSet':
        return valueUsage(categoryValuesOf(document, ref.id))
      case 'categoryValue': {
        const key = ref.name.trim().toLocaleLowerCase()
        return valueUsage(
          categoryValuesOf(document, ref.setId).filter(
            (row) => row.name.trim().toLocaleLowerCase() === key,
          ),
        )
      }
    }
  }

  // ── Zones ──
  const zones = (filter: { setId?: string; name?: string } = {}): ZoneRow[] => {
    const name = filter.name?.trim().toLowerCase()
    // A zone's fields: one row per choice field, its other values as `values`, each row with the
    // zone's every value (`zoneFields`) and typed name; a zone giving no choice, one row by its
    // typed name (`setId` '').
    return documentZones(document).flatMap((zone) => {
      const entries = Object.entries(zone.zoneFields)
      const choices = entries.flatMap(([fieldId, value]) =>
        typeof value === 'string' ? [[fieldId, value] as const] : [],
      )
      if (!choices.length) choices.push(['', zone.subject])
      const others = entries.filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      )
      return choices
        .filter(
          ([fieldId, value]) =>
            (filter.setId === undefined || fieldId === filter.setId) &&
            (name === undefined || value.trim().toLowerCase() === name),
        )
        .map(([fieldId, value]) => ({
          ref: refOf(zone.pageId),
          id: zone.id,
          pageId: zone.pageId,
          setId: fieldId,
          name: value,
          locked: zone.locked,
          ...(others.length ? { values: Object.fromEntries(others) } : {}),
          zoneFields: zone.zoneFields,
          subject: zone.subject,
        }))
    })
  }

  // ── Text ──
  async function* searchText(
    query: string,
    options: TextSearchOptions = {},
  ): AsyncIterable<TextHit> {
    if (!reader || !query.trim()) return
    const wanted = options.pageIds ? new Set(options.pageIds) : null
    const chosen = document.pages.filter((page) => !wanted || wanted.has(page.id))
    const bySource = new Map<number, PdfPage>(chosen.map((page) => [page.sourceIndex, page]))
    const order = new Map(chosen.map((page, index) => [page.id, index]))
    const texts = await readerPageTexts(
      reader,
      chosen.map((page) => page.sourceIndex),
    )
    const hits = searchPageText(texts, query, {
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
      ...(options.contextChars !== undefined ? { contextChars: options.contextChars } : {}),
      ...(options.matchCase ? { matchCase: true } : {}),
      ...(options.wholeWord ? { wholeWord: true } : {}),
    }).flatMap(({ pageIndex, ...hit }) => {
      const page = bySource.get(pageIndex)
      return page ? [{ ...hit, ref: refOf(page.id), pageId: page.id }] : []
    })
    hits.sort((a, b) => order.get(a.pageId)! - order.get(b.pageId)! || a.start - b.start)
    yield* hits
  }

  // ── PS-1 step 2 (list) ──
  const ownColumns = document.records.markupsList.customColumns
  const entriesByColumns = new WeakMap<readonly PdfCustomColumn[], MarkupsListEntry[]>()
  const entriesOf = (options: ListEntriesOptions): MarkupsListEntry[] => {
    const columns = options.customColumns ?? ownColumns
    const map = options.customValueIds
    if (map)
      return markupsListEntriesInDocument(document, columns, (markup) => {
        const values: Record<string, string | number> = {}
        for (const [from, to] of map) {
          const value = markup.customValues?.[from]
          if (value !== undefined) values[to] = value
        }
        return values
      })
    if (columns === ownColumns) return allEntries()
    let list = entriesByColumns.get(columns)
    if (!list)
      entriesByColumns.set(columns, (list = markupsListEntriesInDocument(document, columns)))
    return list
  }
  const listEntries = (options: ListEntriesOptions = {}): readonly MarkupsListEntry[] => {
    const list = entriesOf(options)
    if (!options.ids) return list
    const ids = new Set(options.ids)
    return list.filter((entry) => ids.has(entry.markup.id))
  }

  return {
    [SHEET_QUERY]: true,
    revision,
    pages,
    pageOf,
    labelTaken,
    markups,
    usedConditionIds,
    // A row's `unconfirmed` is never set in a file's rows: nothing to align.
    unconfirmedMarkupIds: () => [],
    records,
    objects,
    totals,
    group,
    usage,
    facets,
    searchText,

    // PS-1 step 2 (list)
    listEntries,
    // `zones` (with colors) and the agent's primitives.
    ...agentQueries(document, refOf, zones),
    // PS-1 step 2 (takeoff)
    split,
    sum,
    categoryUse: (setId: string) => categoryUseInDocument(document, setId),
    fieldUse: (fieldId: string) => fieldUseInDocument(document, fieldId),
    warmFieldUse: (fieldIds, budgetMs) => warmFieldUseInDocument(document, fieldIds, budgetMs),
  }
}

// PS-1 step 2 (agent) ───────────────────────────────────────────────────────────────────────────

/**
 * The agent's primitives over `document`: `recordRefs`, a scan of `records.markups`, and `zones`
 * (the rows of `zones`) with each zone's color.
 */
function agentQueries(
  document: PdfDocument,
  refOf: (pageId: string) => PageRef,
  zones: SheetQuery['zones'],
): Pick<SheetQuery, 'recordRefs' | 'indexRecords' | 'zones'> {
  let all: RecordRef[] | null = null
  const allRefs = (): RecordRef[] =>
    (all ??= document.records.markups.map(
      (markup, order): RecordRef => ({
        ref: refOf(markup.pageId),
        id: markup.id,
        pageId: markup.pageId,
        kind: markup.kind,
        layerId: markup.layerId,
        typeId: 'typeId' in markup && typeof markup.typeId === 'string' ? markup.typeId : null,
        order,
      }),
    ))
  const matcher = (filter: RecordFilter) => {
    const ids = filter.ids ? new Set(filter.ids) : null
    const pageIds = filter.pageIds ? new Set(filter.pageIds) : null
    const kinds = filter.kinds ? new Set(filter.kinds) : null
    const layerIds = filter.layerIds ? new Set(filter.layerIds) : null
    const typeIds = filter.typeIds ? new Set(filter.typeIds) : null
    return (row: Omit<RecordRef, 'ref' | 'order'>) =>
      (!ids || ids.has(row.id)) &&
      (!pageIds || pageIds.has(row.pageId)) &&
      (!kinds || kinds.has(row.kind)) &&
      (!layerIds || layerIds.has(row.layerId)) &&
      (!typeIds || (row.typeId !== null && typeIds.has(row.typeId)))
  }
  const recordRefs = (filter: RecordFilter = {}): RecordRef[] => allRefs().filter(matcher(filter))
  // The records themselves, as `recordRefs` finds them (a project's window: its index rows).
  const indexRecords = (filter: RecordFilter = {}): PdfMarkup[] => {
    const matches = matcher(filter)
    const refs = allRefs()
    return document.records.markups.filter((_, i) => matches(refs[i]))
  }
  let colors: Map<string, string | null> | null = null
  const colorOf = (id: string) =>
    (colors ??= new Map(
      documentZones(document).map((zone) => [zone.id, zone.style.strokeColor]),
    )).get(id)
  const coloredZones: SheetQuery['zones'] = (filter) =>
    zones(filter).map((row) => {
      const color = colorOf(row.id)
      return color === undefined ? row : { ...row, color }
    })
  return { recordRefs, indexRecords, zones: coloredZones }
}
