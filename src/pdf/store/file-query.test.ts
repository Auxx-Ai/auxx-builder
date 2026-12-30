/**
 * `fileSheetQuery` (`PS-1` step 2): each primitive agrees with today's whole-document functions on
 * the same document, and a `PdfDocument` is not a `SheetQuery`.
 */
import { describe, expect, expectTypeOf, it } from 'vitest'
import { measurementTypeFollowers } from '../commands/measurement-types'
import { matchesMarkupsListFilter } from '../list/entries'
import {
  markupsListEntriesInDocument,
  markupsListFacetOptionsInDocument,
} from '../list/entries-scan'
import type { PdfDocument } from '../model/document'
import { isTakeoffKind } from '../model/takeoff'
import { categoryValuesOf } from '../takeoff/categories'
import { categoryValueMarkupIdsInDocument } from '../takeoff/category-panel-scan'
import { summedTakeoffMeasures } from '../takeoff/measures'
import { restrictObjectToZones, sumTakeoffQuantities } from '../takeoff/quantities'
import {
  conditionTotalsInDocument,
  takeoffObjectsByConditionInDocument,
} from '../takeoff/quantities-scan'
import { groupObjectsInDocument } from '../takeoff/summary-scan'
import { documentZones } from '../takeoff/zones'
import { fileSheetQuery } from './file-query'
import { storeFixture, textReader } from './test-fixtures'
import type { SheetQuery, TextHit } from './types'

const EVERY = {
  kinds: [],
  subjects: [],
  typeIds: [],
  pageIds: [],
  statusIds: [],
  layerIds: [],
  authors: [],
  text: '',
}

const collect = async (hits: AsyncIterable<TextHit>): Promise<TextHit[]> => {
  const out: TextHit[] = []
  for await (const hit of hits) out.push(hit)
  return out
}

describe('fileSheetQuery: memo and revision', () => {
  it('is one query per document object, with a revision of its own', () => {
    const { document } = storeFixture()
    const query = fileSheetQuery(document)
    expect(fileSheetQuery(document)).toBe(query)
    const next = structuredClone(document)
    expect(fileSheetQuery(next)).not.toBe(query)
    expect(fileSheetQuery(next).revision).not.toBe(query.revision)
    const reader = textReader(['a', 'b'])
    expect(fileSheetQuery(document, reader)).toBe(fileSheetQuery(document, reader))
    expect(fileSheetQuery(document, reader)).not.toBe(query)
  })

  it('keeps a PdfDocument from being passed as a SheetQuery', () => {
    expectTypeOf<PdfDocument>().not.toMatchTypeOf<SheetQuery>()
    const { document } = storeFixture()
    const takesQuery = (query: SheetQuery) => query.revision
    // @ts-expect-error a document (or a view of some pages) is not a whole-set query
    expect(() => takesQuery(document)).not.toThrow()
  })
})

describe('fileSheetQuery: pages', () => {
  it('lists the pages in order with labels, sizes and scales', () => {
    const { document } = storeFixture()
    const rows = fileSheetQuery(document).pages()
    expect(rows.map((row) => [row.id, row.index, row.label])).toEqual(
      document.pages.map((page, index) => [page.id, index, page.label]),
    )
    expect(rows[0].ref).toEqual({ documentId: document.documentId, pageId: 'page-1' })
    expect(rows[0].scaleTag).not.toBeNull()
    expect(rows[1].widthMm).toBe(100)
  })

  it('filters by ids, labels and a typed range; finds and checks labels', () => {
    const { document } = storeFixture()
    document.pages[1].label = 'A-101'
    const query = fileSheetQuery(document)
    expect(query.pages({ ids: ['page-2'] }).map((row) => row.id)).toEqual(['page-2'])
    expect(query.pages({ labels: [' a-101 '] }).map((row) => row.id)).toEqual(['page-2'])
    expect(query.pages({ range: '1' }).map((row) => row.id)).toEqual(['page-1'])
    expect(query.pages({ range: 'A-101' }).map((row) => row.id)).toEqual(['page-2'])
    expect(query.pages({ range: '1-2' })).toHaveLength(2)
    expect(query.pages({ range: 'Z-9' })).toEqual([])
    expect(query.pageOf('a-101')?.id).toBe('page-2')
    expect(query.pageOf('nope')).toBeNull()
    expect(query.labelTaken('A-101')).toBe(true)
    expect(query.labelTaken('a-101', 'page-2')).toBe(false)
    expect(query.labelTaken('B-1')).toBe(false)
  })
})

describe('fileSheetQuery: usedConditionIds', () => {
  /** What the rows answer: the `typeId`s of `markups()`'s takeoff rows. */
  const ofRows = (document: PdfDocument) =>
    new Set(
      fileSheetQuery(document)
        .markups()
        .flatMap((row) => (isTakeoffKind(row.kind) && row.typeId ? [row.typeId] : [])),
    )

  it('answers as the rows do, for the fixture', () => {
    const { document } = storeFixture()
    const used = fileSheetQuery(document).usedConditionIds()
    expect(used.size).toBeGreaterThan(0)
    expect(used).toEqual(ofRows(document))
  })

  it('keeps the exclusions and the fallback of the rows', () => {
    const { document } = storeFixture()
    const records = document.records
    const measured = records.markups.find((markup) => isTakeoffKind(markup.kind))!
    const onlyWith = (...markups: unknown[]): PdfDocument => ({
      ...document,
      records: { ...records, markups: markups as PdfDocument['records']['markups'] },
    })
    const stray = (typeId: string | undefined, pageId = measured.pageId) => {
      const { typeId: _typeId, ...rest } = measured as typeof measured & { typeId?: string }
      return { ...rest, ...(typeId === undefined ? {} : { typeId }), pageId, id: `m-${typeId}` }
    }
    const otherKind = records.measurementTypes.find((type) => type.kind !== measured.kind)!
    const cases: PdfDocument[] = [
      // A markup on a page that is no current one (an earlier version) has no row.
      onlyWith(stray((measured as { typeId?: string }).typeId, 'an-earlier-page')),
      // A type that is gone, no type, and another kind's type: each row falls back.
      onlyWith(stray('gone')),
      onlyWith(stray(undefined)),
      onlyWith(stray(otherKind.id)),
      // Only markups that are no takeoff: a zone and a length dimension have no condition in use.
      onlyWith(...records.markups.filter((markup) => !isTakeoffKind(markup.kind))),
      onlyWith(),
    ]
    for (const each of cases) {
      expect(fileSheetQuery(each).usedConditionIds()).toEqual(ofRows(each))
    }
    expect(fileSheetQuery(cases[0]).usedConditionIds().size).toBe(0)
    expect(fileSheetQuery(cases[1]).usedConditionIds().size).toBe(1)
  })

  it('builds no row', () => {
    const { document } = storeFixture()
    const measured = document.records.markups.filter((markup) => isTakeoffKind(markup.kind))
    expect(measured.length).toBeGreaterThan(0)
    // A geometry that throws when measured: only a row would read it.
    const unmeasurable = {
      ...document,
      records: {
        ...document.records,
        markups: measured.map((markup) => ({
          ...markup,
          get geometry(): never {
            throw new Error('a row was built')
          },
        })) as unknown as PdfDocument['records']['markups'],
      },
    } satisfies PdfDocument
    expect(fileSheetQuery(unmeasurable).usedConditionIds().size).toBeGreaterThan(0)
  })
})

describe('fileSheetQuery: markups, records and facets', () => {
  it('rows are the Markups List entries, in order', () => {
    const { document } = storeFixture()
    const entries = markupsListEntriesInDocument(document)
    const rows = fileSheetQuery(document).markups()
    expect(rows.map((row) => row.id)).toEqual(entries.map((entry) => entry.markup.id))
    // Zones are not listed.
    expect(rows.some((row) => row.kind === 'zone')).toBe(false)
    for (const [i, row] of rows.entries()) {
      const entry = entries[i]
      expect(row.order).toBe(entry.index)
      expect(row.pageIndex).toBe(entry.pageIndex)
      expect(row.typeId).toBe(entry.typeId)
      expect(row.quantities).toEqual(entry.quantities)
      expect(row.searchText).toBe(entry.haystack)
      expect(row.hidden).toBe(entry.hidden)
    }
    expect(rows.find((row) => row.layerId === 'hidden-layer')?.hidden).toBe(true)
  })

  it('filters as the list does, and by ids and category value', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const entries = markupsListEntriesInDocument(document)
    const filters = [
      { typeIds: [slab] },
      { pageIds: ['page-2'] },
      { authors: ['Bob'] },
      { statusIds: ['accepted'] },
      { zones: [{ fieldId: 'phases', name: 'Phase 1' }] },
      { text: 'count' },
    ]
    for (const filter of filters)
      expect(query.markups(filter).map((row) => row.id)).toEqual(
        entries
          .filter((entry) => matchesMarkupsListFilter(entry, { ...EVERY, ...filter }))
          .map((entry) => entry.markup.id),
      )
    const first = entries[0].markup.id
    expect(query.markups({ ids: [first] }).map((row) => row.id)).toEqual([first])
    for (const name of ['East', 'Phase 1', null])
      expect(query.markups({ category: { setId: 'phases', name } }).map((row) => row.id)).toEqual(
        categoryValueMarkupIdsInDocument(document, 'phases', name, null),
      )
  })

  it('loads full records by ids or filter, with a limit', async () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const ids = query.markups({ typeIds: [slab] }).map((row) => row.id)
    const byIds = await query.records(ids)
    expect(byIds.map((markup) => markup.id)).toEqual(ids)
    expect(byIds[0]).toBe(document.records.markups.find((markup) => markup.id === ids[0]))
    expect((await query.records({ typeIds: [slab] }, { limit: 2 })).map((m) => m.id)).toEqual(
      ids.slice(0, 2),
    )
  })

  it('gives the list facet choices', () => {
    const { document } = storeFixture()
    const filter = { ...EVERY, authors: ['Gone'] }
    expect(fileSheetQuery(document).facets({ authors: ['Gone'] })).toEqual(
      markupsListFacetOptionsInDocument(document, markupsListEntriesInDocument(document), filter),
    )
  })
})

describe('fileSheetQuery: objects, totals and groups', () => {
  it('objects are the takeoff objects, narrowed and clipped by zones', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const all = [...takeoffObjectsByConditionInDocument(document).values()].flat()
    expect(query.objects()).toEqual(all)
    expect(query.objects({ typeIds: [slab] })).toEqual(
      takeoffObjectsByConditionInDocument(document).get(slab),
    )
    expect(query.objects({ layerIds: ['hidden-layer'] }).map((o) => o.markup.layerId)).toEqual([
      'hidden-layer',
    ])
    const names = new Set<string | null>(['Phase 1'])
    expect(query.objects({ typeIds: [slab], zones: [{ setId: 'phases', names }] })).toEqual(
      (takeoffObjectsByConditionInDocument(document).get(slab) ?? []).flatMap((object) => {
        const part = restrictObjectToZones(document, object, 'phases', names)
        return part ? [part] : []
      }),
    )
    expect(query.objects({ zones: [{ setId: 'gone', names }] })).toEqual([])
  })

  it('objects by folder take the folder and its subfolders', () => {
    const { document, slab, folder } = storeFixture()
    const query = fileSheetQuery(document)
    expect(query.objects({ folderIds: [folder] })).toEqual(query.objects({ typeIds: [slab] }))
    expect(query.objects({ folderIds: ['none'] })).toEqual([])
  })

  it('totals agree with conditionTotalsInDocument', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    expect(query.totals(slab)).toBe(conditionTotalsInDocument(document, slab))
    expect(query.totals(slab, { pageIds: ['page-1'] })).toBe(
      conditionTotalsInDocument(document, slab, { pageIds: ['page-1'] }),
    )
    expect(query.totals(slab, { zones: [{ setId: 'phases', names: new Set(['Phase 1']) }] })).toBe(
      conditionTotalsInDocument(document, slab, { zone: { fieldId: 'phases', name: 'Phase 1' } }),
    )
    expect(query.totals('nope')).toBeNull()
    // A filter conditionTotalsInDocument has not: summed the same way over the objects that pass.
    const onLayer = (takeoffObjectsByConditionInDocument(document).get(slab) ?? []).filter(
      (object) => object.markup.layerId === 'hidden-layer',
    )
    expect(query.totals(slab, { layerIds: ['hidden-layer'] })).toEqual(
      sumTakeoffQuantities(document, slab, 'area', onLayer),
    )
  })

  it('groups by condition, then a breakdown level, with totals and measures', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const groups = query.group(
      {},
      [{ kind: 'condition' }, { kind: 'page' }],
      ['totals', 'measures'],
    )
    const slabGroup = groups.find((group) => group.key === slab)!
    expect(slabGroup.label).toBe('Slab')
    expect(slabGroup.totals).toEqual(conditionTotalsInDocument(document, slab))
    const type = document.records.measurementTypes.find((t) => t.id === slab)!
    const objects = takeoffObjectsByConditionInDocument(document).get(slab) ?? []
    expect(slabGroup.measures).toEqual(summedTakeoffMeasures(document, objects, type))
    const lines = groupObjectsInDocument(document, { kind: 'page' }, objects)
    expect(slabGroup.children.map((child) => [child.key, child.label, child.objectCount])).toEqual(
      lines.map((line) => [line.key, line.label, line.objects.length]),
    )
    expect(slabGroup.children[0].totals).toEqual(
      conditionTotalsInDocument(document, slab, { pageIds: [lines[0].key] }),
    )
    // Conditions in the order of the measurement types; the count is its own condition.
    expect(groups).toHaveLength(2)
    expect(groups.every((group) => group.level?.kind === 'condition')).toBe(true)
  })

  it('groups by a category set as the Summary splits it', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const level = { kind: 'field' as const, fieldId: 'phases' }
    const groups = query.group({ typeIds: [slab] }, [level], ['totals'])
    const lines = groupObjectsInDocument(
      document,
      level,
      takeoffObjectsByConditionInDocument(document).get(slab)!,
    )
    expect(groups.map((group) => [group.label, group.objectCount])).toEqual(
      lines.map((line) => [line.label, line.objects.length]),
    )
    for (const [i, group] of groups.entries())
      expect(group.totals).toEqual(sumTakeoffQuantities(document, slab, 'area', lines[i].objects))
  })

  it('without levels, one group of everything; no sums across conditions', () => {
    const { document } = storeFixture()
    const [all] = fileSheetQuery(document).group({}, [], ['totals'])
    expect(all.objectCount).toBe(fileSheetQuery(document).objects().length)
    expect(all.typeId).toBeUndefined()
    expect(all.totals).toBeUndefined()
  })
})

describe('fileSheetQuery: usage and zones', () => {
  it('counts the users of layers, statuses, conditions and category values', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const layer = query.usage({ kind: 'layer', id: 'hidden-layer' })
    expect(layer.markupIds).toHaveLength(1)
    expect(layer.byPage).toEqual({ 'page-1': 1 })
    expect(query.usage({ kind: 'status', id: 'accepted' }).markupIds).toEqual(layer.markupIds)
    expect(query.usage({ kind: 'layer', id: 'none' }).markupIds).toEqual([])
    expect(query.usage({ kind: 'condition', id: slab }).markupIds).toEqual(
      measurementTypeFollowers(document, slab).map((markup) => markup.id),
    )
    const phase = query.usage({ kind: 'categoryValue', setId: 'phases', name: 'phase 1' })
    const row = categoryValuesOf(document, 'phases').find((value) => value.name === 'Phase 1')!
    expect(phase.markupIds).toEqual([
      ...row.zones.map((zone) => zone.id),
      ...row.handMarkupIds,
      ...row.edgeMarkupIds,
    ])
    expect(phase.locked).toBe(1)
    const set = query.usage({ kind: 'zoneSet', id: 'phases' })
    expect(set.markupIds).toHaveLength(3)
    expect(set.byPage).toEqual({ 'page-1': 1, 'page-2': 2 })
  })

  it('lists zones as documentZones, by set and name', () => {
    const { document } = storeFixture()
    const query = fileSheetQuery(document)
    expect(query.zones().map((zone) => zone.id)).toEqual(documentZones(document).map((z) => z.id))
    expect(query.zones({ setId: 'phases', name: 'PHASE 1' })).toHaveLength(2)
    expect(query.zones({ setId: 'other' })).toEqual([])
    expect(query.zones()[1]).toMatchObject({ pageId: 'page-2', locked: true, name: 'Phase 1' })
  })
})

describe('fileSheetQuery: text', () => {
  it('finds text through the reader, in page order', async () => {
    const { document } = storeFixture()
    // Page 2 first in the order: hits follow the order, not the source pages.
    document.pages.reverse()
    const query = fileSheetQuery(document, textReader(['door on one', 'door and DOOR']))
    const hits = await collect(query.searchText('door'))
    expect(hits.map((hit) => hit.pageId)).toEqual(['page-2', 'page-2', 'page-1'])
    expect(hits[0].ref).toEqual({ documentId: document.documentId, pageId: 'page-2' })
    expect(await collect(query.searchText('door', { pageIds: ['page-1'] }))).toHaveLength(1)
    expect(await collect(query.searchText('door', { limit: 1 }))).toHaveLength(1)
    expect(await collect(fileSheetQuery(document).searchText('door'))).toEqual([])
  })

  it('passes Match case and Whole word to the matcher', async () => {
    const { document } = storeFixture()
    const query = fileSheetQuery(document, textReader(['doors on one', 'door and DOOR']))
    expect(await collect(query.searchText('DOOR', { matchCase: true }))).toHaveLength(1)
    const words = await collect(query.searchText('door', { wholeWord: true }))
    expect(words.map((hit) => hit.pageId)).toEqual(['page-2', 'page-2'])
  })
})

// PS-1 step 2 (list)
describe('fileSheetQuery: list entries', () => {
  it('are the Markups List entries, memoized, narrowed by ids in the list order', () => {
    const { document } = storeFixture()
    const query = fileSheetQuery(document)
    const entries = query.listEntries()
    expect(entries).toEqual(markupsListEntriesInDocument(document))
    expect(query.listEntries()).toBe(entries)
    expect(query.listEntries({ customColumns: document.records.markupsList.customColumns })).toBe(
      entries,
    )
    expect(entries.map((entry) => entry.markup.id)).toEqual(query.markups().map((row) => row.id))
    const [first, second] = entries.map((entry) => entry.markup.id)
    expect(query.listEntries({ ids: [second, first] }).map((entry) => entry.markup.id)).toEqual([
      first,
      second,
    ])
  })

  it('have the cells of other custom columns, values read through a column map', () => {
    const { document } = storeFixture()
    const markup = document.records.markups.find((item) => item.kind !== 'zone')!
    markup.customValues = { own: 'Steel' }
    const columns = [{ id: 'listed', name: 'Trade', kind: 'text' as const }]
    const query = fileSheetQuery(document)
    const plain = query.listEntries({ customColumns: columns })
    expect(plain).toEqual(markupsListEntriesInDocument(document, columns))
    expect(plain.find((entry) => entry.markup.id === markup.id)?.custom.listed?.text ?? '').toBe('')
    const mapped = query.listEntries({
      customColumns: columns,
      customValueIds: new Map([['own', 'listed']]),
    })
    const entry = mapped.find((item) => item.markup.id === markup.id)!
    expect(entry.customValues).toEqual({ listed: 'Steel' })
    expect(entry.custom.listed?.text).toBe('Steel')
  })
})

// PS-1 step 2 (agent)
describe('fileSheetQuery: recordRefs', () => {
  it('lists every record in record order, zones included, and filters by its fields', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const all = query.recordRefs()
    expect(all.map((row) => row.id)).toEqual(document.records.markups.map((markup) => markup.id))
    expect(all.map((row) => row.order)).toEqual(all.map((_, index) => index))
    expect(all.some((row) => row.kind === 'zone')).toBe(
      document.records.markups.some((markup) => markup.kind === 'zone'),
    )
    const first = document.records.markups[0]
    expect(query.recordRefs({ ids: [first.id] })).toEqual([
      expect.objectContaining({
        id: first.id,
        pageId: first.pageId,
        ref: { documentId: document.documentId, pageId: first.pageId },
        kind: first.kind,
        layerId: first.layerId,
      }),
    ])
    expect(query.recordRefs({ typeIds: [slab] }).map((row) => row.id)).toEqual(
      document.records.markups
        .filter((markup) => 'typeId' in markup && markup.typeId === slab)
        .map((markup) => markup.id),
    )
    const pageId = document.pages[0].id
    expect(query.recordRefs({ pageIds: [pageId], kinds: ['zone'] }).map((row) => row.id)).toEqual(
      document.records.markups
        .filter((markup) => markup.pageId === pageId && markup.kind === 'zone')
        .map((markup) => markup.id),
    )
    expect(query.recordRefs({ layerIds: [] })).toEqual([])
  })
})

describe('fileSheetQuery: zone colors (PS-1 step 2, agent)', () => {
  it('gives each zone row its outline color', () => {
    const { document } = storeFixture()
    const zones = documentZones(document)
    expect(zones.length).toBeGreaterThan(0)
    expect(
      fileSheetQuery(document)
        .zones()
        .map((row) => [row.id, row.color]),
    ).toEqual(zones.map((zone) => [zone.id, zone.style.strokeColor]))
  })
})

// PS-1 step 2 (takeoff)
describe('fileSheetQuery: split, sum and category use', () => {
  it('split is the Summary grouping of one level, and by condition in condition order', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const objects = query.objects()
    for (const level of [
      { kind: 'page' as const },
      { kind: 'layer' as const },
      { kind: 'field' as const, fieldId: 'phases' },
    ])
      expect(query.split(level, objects)).toEqual(groupObjectsInDocument(document, level, objects))
    const byCondition = query.split({ kind: 'condition' }, objects)
    // In the order of the measurement types (the defaults first).
    expect(byCondition.map((line) => [line.key, line.objects.length])).toEqual([
      ['default-measure-count', 1],
      [slab, 3],
    ])
    expect(byCondition[1].label).toBe('Slab')
  })

  it('sum adds objects as totals does, null for no takeoff condition', () => {
    const { document, slab } = storeFixture()
    const query = fileSheetQuery(document)
    const objects = query.objects({ typeIds: [slab] })
    expect(query.sum(slab, objects)).toEqual(conditionTotalsInDocument(document, slab))
    const onPage = objects.filter((object) => object.markup.pageId === 'page-2')
    expect(query.sum(slab, onPage)).toEqual(query.totals(slab, { pageIds: ['page-2'] }))
    expect(query.sum('nope', objects)).toBeNull()
  })

  it('category use gives each value its objects (in order) and agrees with the filter', () => {
    const { document } = storeFixture()
    const query = fileSheetQuery(document)
    const uses = query.categoryUse('phases')
    expect(uses).toBe(query.categoryUse('phases'))
    for (const use of uses) {
      expect(use.objects.map((object) => object.id)).toEqual(
        categoryValueMarkupIdsInDocument(document, 'phases', use.name, null),
      )
      const orders = use.objects.map((object) => object.order)
      expect(orders).toEqual([...orders].sort((a, b) => a - b))
    }
    expect(uses.map((use) => use.name).sort()).toEqual(['East', 'Phase 1', null].sort())
    const every = new Set(query.objects().map((object) => object.markup.id))
    expect(new Set(uses.flatMap((use) => use.objects.map((object) => object.id)))).toEqual(every)
  })
})
