/**
 * The project query: every primitive agrees with the file query over one PDF document holding the
 * same sheets' pages and markups in the project-wide order (the parity the plan asks for); the
 * index answers (pages, record references, usage, zones, records) agree with nothing loaded, from
 * the stored summaries; the measure answers say they are partial until every sheet is loaded.
 */
import { describe, expect, it } from 'vitest'
import { fileSheetQuery } from './file-query'
import { PROJECT_STORE } from './project-types'
import { COVERED_PRIMITIVES } from './project-query'
import { projectFixture, SHEETS, SPEC, specSectionFixture } from './project-test-fixtures'
import { textReader } from './test-fixtures'
import type { MarkupFilter, SheetQuery, TextHit, UsageRef } from './types'

const collect = async (hits: AsyncIterable<TextHit>): Promise<TextHit[]> => {
  const out: TextHit[] = []
  for await (const hit of hits) out.push(hit)
  return out
}

/** A row without what names the sheet (`ref`) and the place in the order (`order`). */
const plain = <T extends { ref?: unknown; order?: unknown }>(row: T) => {
  const { ref: _ref, order: _order, ...rest } = row
  return rest
}

async function bothOf(load = true) {
  const fixture = await projectFixture()
  const store = fixture.open()
  await store.ready
  if (load) await store.load([SHEETS.a, SHEETS.s, SHEETS.m])
  const file = fileSheetQuery(
    fixture.single,
    textReader(['door on A-101', 'door and DOOR on S-201', 'no match here']),
  )
  return { ...fixture, store, project: store.query, file }
}

const FILTERS: MarkupFilter[] = [
  {},
  { pageIds: ['page-2'] },
  { authors: ['Bob'] },
  { statusIds: ['accepted'] },
  { layerIds: ['hidden-layer'] },
  { kinds: ['measure-count'] },
  { zones: [{ fieldId: 'phases', name: 'Phase 1' }] },
  { text: 'count' },
  { category: { setId: 'phases', name: 'East' } },
  { category: { setId: 'phases', name: null } },
]

describe.each([
  ['every sheet loaded', true],
  ['nothing loaded: from the index', false],
])('project query parity with the file query (%s)', (_, loadAll) => {
  const both = (load = loadAll) => bothOf(load)

  it('pages, labels and ranges', async () => {
    const { project, file } = await both()
    expect(project.pages().map(plain)).toEqual(file.pages().map(plain))
    expect(project.pages()[1].ref).toEqual({
      sheetId: SHEETS.s,
      documentId: 'vol-2',
      pageId: 'page-2',
    })
    for (const filter of [{ ids: ['page-2'] }, { labels: [' s-201 '] }, { range: 'A-101–S-201' }])
      expect(project.pages(filter).map(plain)).toEqual(file.pages(filter).map(plain))
    expect(plain(project.pageOf('m-301')!)).toEqual(plain(file.pageOf('m-301')!))
    expect(project.labelTaken('A-101')).toBe(true)
    expect(project.labelTaken('a-101', 'page-1')).toBe(false)
  })

  it('markup rows for every filter, in the project-wide order', async () => {
    const { project, file } = await both()
    for (const filter of FILTERS)
      expect(project.markups(filter).map(plain)).toEqual(file.markups(filter).map(plain))
    const orders = project.markups().map((row) => row.order)
    expect(orders).toEqual([...orders].sort((a, b) => a - b))
    const s201 = project.markups({ pageIds: ['page-2'] })[0]
    expect(s201.order).toBeGreaterThanOrEqual(PROJECT_STORE.orderSpan)
    expect(s201.ref.sheetId).toBe(SHEETS.s)
  })

  it('records by ids and by filter, with a limit', async () => {
    const { project, file, slab } = await both()
    const ids = file.markups({ typeIds: [slab] }).map((row) => row.id)
    expect(await project.records(ids)).toEqual(await file.records(ids))
    expect(await project.records({ typeIds: [slab] }, { limit: 2 })).toEqual(
      await file.records({ typeIds: [slab] }, { limit: 2 }),
    )
    expect(await project.records({ authors: ['Bob'] })).toEqual(
      await file.records({ authors: ['Bob'] }),
    )
  })

  it('objects, totals, groups, split and sum', async () => {
    const { project, file, slab, folder } = await both()
    const names = new Set<string | null>(['Phase 1'])
    for (const filter of [
      {},
      { typeIds: [slab] },
      { folderIds: [folder] },
      { pageIds: ['page-2'] },
      { layerIds: ['hidden-layer'] },
      { statusIds: ['accepted'] },
      { typeIds: [slab], zones: [{ setId: 'phases', names }] },
    ])
      expect(project.objects(filter)).toEqual(file.objects(filter))
    for (const filter of [
      {},
      { pageIds: ['page-1'] },
      { layerIds: ['hidden-layer'] },
      { zones: [{ setId: 'phases', names }] },
    ])
      expect(project.totals(slab, filter)).toEqual(file.totals(slab, filter))
    expect(project.totals('nope')).toBeNull()
    const by = [{ kind: 'condition' as const }, { kind: 'field' as const, fieldId: 'phases' }]
    expect(project.group({}, by, ['totals', 'measures'])).toEqual(
      file.group({}, by, ['totals', 'measures']),
    )
    expect(project.group({}, [{ kind: 'page' }], ['totals'])).toEqual(
      file.group({}, [{ kind: 'page' }], ['totals']),
    )
    const objects = project.objects({ typeIds: [slab] })
    expect(project.split({ kind: 'layer' }, objects)).toEqual(
      file.split({ kind: 'layer' }, objects),
    )
    expect(project.sum(slab, objects)).toEqual(file.sum(slab, objects))
  })

  it('usage of layers, statuses, conditions, sets and values', async () => {
    const { project, file, slab } = await both()
    const refs: UsageRef[] = [
      { kind: 'layer', id: 'hidden-layer' },
      { kind: 'layer', id: 'markups' },
      { kind: 'status', id: 'accepted' },
      { kind: 'status', id: 'none' },
      { kind: 'condition', id: slab },
      { kind: 'condition', id: 'default-measure-count' },
      { kind: 'zoneSet', id: 'phases' },
      { kind: 'categoryValue', setId: 'phases', name: 'phase 1' },
      { kind: 'categoryValue', setId: 'phases', name: 'East' },
      { kind: 'categoryValue', setId: 'phases', name: 'Nope' },
    ]
    for (const ref of refs) expect(project.usage(ref)).toEqual(file.usage(ref))
  })

  it('facets, zones, list entries, record references and category use', async () => {
    const { project, file } = await both()
    for (const filter of [{}, { authors: ['Gone'] }, { pageIds: ['page-1'] }])
      expect(project.facets(filter)).toEqual(file.facets(filter))
    expect(project.zones().map(plain)).toEqual(file.zones().map(plain))
    expect(project.zones({ setId: 'phases', name: 'PHASE 1' }).map(plain)).toEqual(
      file.zones({ setId: 'phases', name: 'PHASE 1' }).map(plain),
    )
    // An entry names the document it was read from (the view, the single PDF): left out.
    const entries = (query: SheetQuery, ids?: string[]) =>
      query.listEntries(ids ? { ids } : {}).map(({ document: _document, ...entry }) => entry)
    expect(entries(project)).toEqual(entries(file))
    const [first, second] = file.listEntries().map((entry) => entry.markup.id)
    expect(entries(project, [second, first])).toEqual(entries(file, [second, first]))
    for (const filter of [
      {},
      { kinds: ['zone' as const] },
      { pageIds: ['page-2'] },
      { layerIds: [] },
    ])
      expect(project.recordRefs(filter).map(plain)).toEqual(file.recordRefs(filter).map(plain))
    const uses = project.categoryUse('phases')
    const fileUses = file.categoryUse('phases')
    expect(
      uses.map((use) => [use.name, use.edgeLengthMm, use.objects.map((o) => [o.id, o.pageId])]),
    ).toEqual(
      fileUses.map((use) => [use.name, use.edgeLengthMm, use.objects.map((o) => [o.id, o.pageId])]),
    )
  })

  it('text through each sheet file, in page order', async () => {
    const { project, file } = await both()
    const strip = (hit: TextHit) => {
      const { ref: _ref, ...rest } = hit
      return rest
    }
    expect((await collect(project.searchText('door'))).map(strip)).toEqual(
      (await collect(file.searchText('door'))).map(strip),
    )
    expect(await collect(project.searchText('door', { pageIds: ['page-2'], limit: 1 }))).toEqual([
      expect.objectContaining({
        pageId: 'page-2',
        ref: expect.objectContaining({ sheetId: SHEETS.s }),
      }),
    ])
  })

  it('is complete, and a new object with a new revision after an edit', async () => {
    const { store, project } = await both()
    expect(project.coverage).toEqual({
      complete: true,
      sheets: 2,
      loaded: loadAll ? 2 : 0,
      covered: 2,
      uncovered: 0,
      partial: [],
    })
    expect(store.query).toBe(project)
    // An edit needs the sheet loaded: the index answers the rest.
    await store.load([SHEETS.a])
    store.run((candidate) => {
      candidate.records.markups = candidate.records.markups.slice(1)
    })
    expect(store.query).not.toBe(project)
    expect(store.query.revision).not.toBe(project.revision)
  })
})

describe('project query from the index (nothing loaded)', () => {
  it('pages with scale tags, record references, usage, zones and records for every sheet', async () => {
    const { project, file, slab, store } = await bothOf(false)
    expect(store.isLoaded(SHEETS.a)).toBe(false)
    expect(project.pages().map(plain)).toEqual(file.pages().map(plain))
    expect(project.recordRefs().map(plain)).toEqual(file.recordRefs().map(plain))
    for (const ref of [
      { kind: 'layer', id: 'hidden-layer' },
      { kind: 'condition', id: slab },
      { kind: 'zoneSet', id: 'phases' },
      { kind: 'categoryValue', setId: 'phases', name: 'East' },
    ] as UsageRef[])
      expect(project.usage(ref)).toEqual(file.usage(ref))
    expect(project.zones().map(plain)).toEqual(file.zones().map(plain))
    // Records load the sheets they need.
    const ids = file.markups({ authors: ['Bob'] }).map((row) => row.id)
    expect(await project.records(ids)).toEqual(await file.records(ids))
    expect(await project.records({ typeIds: [slab] })).toEqual(
      await file.records({ typeIds: [slab] }),
    )
  })

  it('is complete with nothing loaded, and as complete with one sheet loaded', async () => {
    const { project, store, file } = await bothOf(false)
    expect(project.coverage).toMatchObject({ complete: true, loaded: 0, uncovered: 0 })
    expect(project.markups().map(plain)).toEqual(file.markups().map(plain))
    await store.load([SHEETS.a])
    const half = store.query
    expect(half.coverage).toMatchObject({ complete: true, loaded: 1 })
    expect(half.markups().map(plain)).toEqual(file.markups().map(plain))
    expect(half.totals(file.markups({ kinds: ['measure-area'] })[0].typeId!)).toEqual(
      file.totals(file.markups({ kinds: ['measure-area'] })[0].typeId!),
    )
  })

  it('a sheet stored without a summary is uncovered until loaded', async () => {
    const fixture = await projectFixture()
    const stored = fixture.storage.stored('project-1', SHEETS.s)!
    // Rewritten by something that wrote no summary (an older build).
    await fixture.storage.saveRecords('project-1', {
      writes: [
        {
          sheetId: SHEETS.s,
          baseRevision: stored.revision,
          records: {
            pdfSchemaVersion: stored.pdfSchemaVersion,
            setupRevision: 0,
            markups: stored.markups,
            groups: stored.groups,
            calibrations: stored.calibrations,
          },
        },
      ],
    })
    const store = fixture.open()
    await store.ready
    const query: SheetQuery = store.query
    expect(query.coverage).toMatchObject({
      complete: false,
      uncovered: 1,
      partial: COVERED_PRIMITIVES,
    })
    expect(query.recordRefs().every((row) => row.ref.sheetId === SHEETS.a)).toBe(true)
    await store.load([SHEETS.s])
    expect(store.query.coverage).toMatchObject({ uncovered: 0, loaded: 1 })
    expect(store.query.recordRefs().some((row) => row.ref.sheetId === SHEETS.s)).toBe(true)
  })
})

describe('project query: text of a spec section', () => {
  it('searches every page of the section, each hit with its own page', async () => {
    const fixture = await specSectionFixture()
    const store = fixture.open()
    await store.ready
    // The section's file is not open: the search opens it and reads all three pages.
    const hits = await collect(store.query.searchText('gasket'))
    expect(hits.map((hit) => [hit.pageId, hit.ref])).toEqual([
      [
        SPEC.pageIds[1],
        { sheetId: SHEETS.m, documentId: `sf-${SPEC.sha}`, pageId: SPEC.pageIds[1] },
      ],
    ])
    expect(hits[0]!.context).toContain('gasket')
    expect(
      (await collect(store.query.searchText('gasket', { pageIds: [SPEC.pageIds[1]!] }))).length,
    ).toBe(1)
    expect(
      await collect(store.query.searchText('gasket', { pageIds: [SPEC.pageIds[0]!] })),
    ).toEqual([])
    expect((await collect(store.query.searchText('section'))).map((hit) => hit.pageId)).toEqual([
      SPEC.pageIds[0],
      SPEC.pageIds[2],
    ])
  })
})
