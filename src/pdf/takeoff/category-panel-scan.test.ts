/**
 * The Categories scan's answers kept between edits: what an answer reads, that only what it reads
 * starts it over, and that over random edits each answer equals a fresh one. A thawed copy of a
 * document is the fresh one: nothing is kept for it, and no per-list memo reaches it. Made-up
 * numbers.
 */
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { propertySeeds } from '../../test-support/property-seeds'
import { T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { defaultMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { fileSheetQuery } from '../store/file-query'
import * as panel from './category-panel'
import { categoryPanelSets } from './category-panel'
import { fieldUseInDocument, warmFieldUseInDocument } from './category-panel-scan'

/** Each object an answer reads (`objectFieldNames`), counted; the real reader still answers. */
let reads: MockInstance<typeof panel.objectFieldNames>

/**
 * Random edits per seed: 40 in a normal run; `AUXX_DEEP=1` runs 120 for a local soak (with
 * `AUXX_PROPERTY_SEEDS` for more seeds than the 2 here).
 */
const STEPS = process.env.AUXX_DEEP ? 120 : 40

let n = 0
const id = () => `id-${++n}`

const deepFreeze = <T>(value: T): T => {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const child of Object.values(value)) deepFreeze(child)
  return value
}

const choices = (...names: string[]) => names.map((name) => ({ id: `c-${name}`, name }))

const FIELDS: PdfField[] = [
  {
    id: 'phase',
    name: 'Phase',
    kind: 'choice',
    order: 0,
    splitRows: true,
    choices: choices('A', 'B', 'C'),
  },
  // Given by zones, and by what the choices of Phase bring.
  {
    id: 'trade',
    name: 'Trade',
    kind: 'choice',
    order: 1,
    choices: choices('Concrete', 'Steel'),
  },
  // Read off the drawing: a scale or a move changes it. None where the object has no area: a
  // Linear's or a count's [Object Area] reads 0, not blank, so the formula gives none itself.
  {
    id: 'size',
    name: 'Size',
    kind: 'choice',
    order: 2,
    choices: choices('Large', 'Small'),
    default: {
      kind: 'formula',
      text: 'if([Object Area] > 500000000, "Large", if([Object Area] > 0, "Small", ""))',
    },
  },
  // Read off the whole seam-linked item: a part takes its share of a Rows total (OP36).
  {
    id: 'runs',
    name: 'Runs',
    kind: 'rows',
    order: 3,
    variables: [
      {
        id: 'len',
        name: 'Len',
        kind: 'number',
        readOnly: true,
        total: true,
        default: { kind: 'formula', text: '100000' },
      },
    ],
  },
  {
    id: 'item-size',
    name: 'Item size',
    kind: 'choice',
    order: 4,
    choices: choices('Long', 'Short'),
    default: { kind: 'formula', text: 'if([Runs · Len] > 40000, "Long", "Short")' },
  },
  {
    id: 'walls-only',
    name: 'Walls only',
    kind: 'choice',
    order: 5,
    usedBy: ['walls'],
    choices: choices('X'),
  },
  // A view on the first page.
  {
    id: 'level',
    name: 'Level',
    kind: 'choice',
    order: 6,
    choices: choices('L1', 'L2'),
    byView: {
      views: [{ pageId: 'PAGE1', name: 'L1', box: { minX: 0, minY: 0, maxX: 500, maxY: 500 } }],
    },
  } as unknown as PdfField,
  // Held by edges.
  {
    id: 'edge-type',
    name: 'Edge type',
    kind: 'choice',
    order: 7,
    several: 'tags',
    appliesTo: 'both',
    choices: choices('Glazing', 'Plain'),
  },
  { id: 'thickness', name: 'Thickness', kind: 'length', order: 8 },
]

const square = (x: number, y: number, w: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + w },
  { x, y: y + w },
]

/** Two pages: areas, a Linear, a count, a seam-linked item across the pages, zones on both. */
function start(): PdfDocument {
  const document = createPdfDocument({
    assetId: 'a'.repeat(64),
    fileName: 'scan.pdf',
    byteLength: 10,
    pageCount: 2,
    pages: [
      { sourceIndex: 0, widthMm: 1000, heightMm: 1000, rotation: 0 },
      { sourceIndex: 1, widthMm: 1000, heightMm: 1000, rotation: 0 },
    ],
  })
  const [page1, page2] = document.pages.map((page) => page.id)
  document.records.fields = structuredClone(FIELDS).map((field) => {
    const view = field as { byView?: { views: { pageId: string }[] } }
    for (const entry of view.byView?.views ?? []) entry.pageId = page1
    return field
  })
  document.records.fields[0].choices![0].brings = { trade: 'Concrete' }
  document.records.takeoffFolders.push({
    id: 'walls',
    name: 'Walls',
    parentId: null,
    order: 0,
    family: { hiddenQuantities: [2] },
  } as PdfTakeoffFolder)
  document.records.measurementTypes.push(
    { ...defaultMeasurementType('measure-area'), id: 'slab', name: 'Slab' },
    { ...defaultMeasurementType('measure-area'), id: 'wall', name: 'Wall', folderId: 'walls' },
    { ...defaultMeasurementType('measure-polylength'), id: 'run', name: 'Run' },
    { ...defaultMeasurementType('measure-count'), id: 'post', name: 'Post' },
  )
  for (const pageId of [page1, page2])
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio: 100,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        id,
      ),
    )
  const area = (pageId: string, typeId: string, x: number, y: number, w: number) =>
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        typeId,
        pageId,
        author: 'me',
        at: T0,
        geometry: { loops: [square(x, y, w)] },
      },
      id,
    ) as PdfMarkup
  const run = (pageId: string, x: number, y: number, length: number) =>
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-polylength',
        typeId: 'run',
        pageId,
        author: 'me',
        at: T0,
        geometry: {
          points: [
            { x, y },
            { x: x + length, y },
          ],
        },
      },
      id,
    ) as PdfMarkup
  const rows = { runs: [{ id: 'r1', values: {} }] }
  const seamFirst = { ...run(page1, 100, 600, 300), seamItemId: 'item', fields: rows } as PdfMarkup
  const seamSecond = { ...run(page2, 100, 600, 300), seamItemId: 'item', fields: rows } as PdfMarkup
  document.records.markups.push(
    area(page1, 'slab', 50, 50, 100),
    area(page1, 'wall', 300, 300, 400),
    area(page2, 'slab', 50, 50, 100),
    area(page2, 'wall', 300, 300, 400),
    { ...area(page1, 'slab', 600, 600, 100), fields: { phase: 'B' } } as PdfMarkup,
    run(page1, 100, 900, 700),
    run(page2, 100, 900, 700),
    seamFirst,
    seamSecond,
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        typeId: 'post',
        pageId: page1,
        author: 'me',
        at: T0,
        geometry: {
          points: [
            { x: 60, y: 60 },
            { x: 910, y: 910 },
          ],
        },
      },
      id,
    ) as PdfMarkup,
    testZone({ id: 'z1', setId: 'phase', pageId: page1, name: 'A', outline: square(0, 0, 500) }),
    testZone({ id: 'z2', setId: 'phase', pageId: page2, name: 'A', outline: square(0, 0, 500) }),
    testZone({
      id: 'z3',
      setId: 'trade',
      pageId: page1,
      name: 'Steel',
      zoneFields: { trade: 'Steel', thickness: 300 },
      outline: square(400, 400, 500),
    }),
  )
  // A tag on an edge, as an area's vertex holds it.
  const first = document.records.markups[0] as unknown as {
    geometry: { loops: { fields?: Record<string, string[]> }[][] }
  }
  first.geometry.loops[0][0].fields = { 'edge-type': ['Glazing'] }
  return deepFreeze(document)
}

const CHOICE_IDS = FIELDS.filter((field) => field.kind === 'choice').map((field) => field.id)

/** `document` as a commit leaves it: new lists and records where `edit` changed them, frozen. */
function committed(document: PdfDocument, edit: (records: PdfDocument['records']) => void) {
  const records = { ...document.records }
  edit(records)
  return deepFreeze({ ...document, records })
}

const withMarkup = (
  records: PdfDocument['records'],
  at: number,
  change: (markup: PdfMarkup) => PdfMarkup | null,
) => {
  const next = [...records.markups]
  const changed = change(next[at])
  if (changed) next[at] = changed
  else next.splice(at, 1)
  records.markups = next
}

const moved = (markup: PdfMarkup, by: number): PdfMarkup => {
  const shift = <T extends { x: number; y: number }>(point: T): T => ({
    ...point,
    x: point.x + by,
    y: point.y + by,
  })
  const geometry = (markup as { geometry: { loops?: unknown; points?: unknown } }).geometry as {
    loops?: { x: number; y: number }[][]
    points?: { x: number; y: number }[]
  }
  return {
    ...markup,
    geometry: {
      ...geometry,
      ...(geometry.loops ? { loops: geometry.loops.map((loop) => loop.map(shift)) } : {}),
      ...(geometry.points ? { points: geometry.points.map(shift) } : {}),
    },
  } as PdfMarkup
}

const idsWhere = (document: PdfDocument, test: (markup: PdfMarkup) => boolean) =>
  document.records.markups.flatMap((markup, at) => (test(markup) ? [at] : []))

const OBJECT_KINDS = new Set(['measure-area', 'measure-polylength', 'measure-count'])

/** A small repeatable generator (mulberry32). */
function randomOf(seed: number) {
  let state = seed
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below)
  }
}

/** One random edit of `document`, by name. */
function randomEdit(document: PdfDocument, random: (below: number) => number) {
  const pick = <T>(list: readonly T[]) => list[random(list.length)]
  const objects = idsWhere(document, (markup) => OBJECT_KINDS.has(markup.kind))
  const zones = idsWhere(document, (markup) => markup.kind === 'zone')
  const edits: Record<string, () => PdfDocument> = {
    'object moved': () =>
      committed(document, (records) =>
        withMarkup(records, pick(objects), (markup) => moved(markup, (random(9) - 4) * 40)),
      ),
    'object value': () =>
      committed(document, (records) =>
        withMarkup(
          records,
          pick(objects),
          (markup) =>
            ({
              ...markup,
              fields: {
                ...(markup as { fields?: object }).fields,
                [pick(['phase', 'trade', 'level'])]: pick(['A', 'B', 'Concrete', 'L2', 'Nope']),
              },
            }) as PdfMarkup,
        ),
      ),
    'object value cleared': () =>
      committed(document, (records) =>
        withMarkup(records, pick(objects), (markup) => {
          const { fields: _, ...rest } = markup as PdfMarkup & { fields?: object }
          return rest as PdfMarkup
        }),
      ),
    'zone moved': () =>
      zones.length
        ? committed(document, (records) =>
            withMarkup(records, pick(zones), (markup) => moved(markup, (random(5) - 2) * 60)),
          )
        : document,
    'zone value': () =>
      zones.length
        ? committed(document, (records) =>
            withMarkup(
              records,
              pick(zones),
              (markup) =>
                ({
                  ...markup,
                  zoneFields: {
                    [pick(['phase', 'trade'])]: pick(['A', 'C', 'Steel']),
                    thickness: 100,
                  },
                }) as PdfMarkup,
            ),
          )
        : document,
    'zone deleted': () =>
      zones.length > 1
        ? committed(document, (records) => withMarkup(records, pick(zones), () => null))
        : document,
    'zone added': () =>
      committed(document, (records) => {
        records.markups = [
          ...records.markups,
          testZone({
            id: id(),
            setId: 'phase',
            pageId: pick(document.pages).id,
            name: pick(['A', 'B']),
            outline: square(random(600), random(600), 300),
          }),
        ]
      }),
    'choice renamed': () =>
      committed(document, (records) => {
        const at = (records.fields ?? []).findIndex((field) => field.id === 'phase')
        const fields = [...(records.fields ?? [])]
        const name = `A${random(4)}`
        fields[at] = {
          ...fields[at],
          choices: fields[at].choices!.map((choice, index) =>
            index === 0 ? { ...choice, name } : choice,
          ),
        }
        records.fields = fields
      }),
    'field renamed': () =>
      committed(document, (records) => {
        const fields = [...(records.fields ?? [])]
        const at = random(fields.length)
        fields[at] = { ...fields[at], usedBy: random(2) ? ['walls'] : undefined }
        records.fields = fields
      }),
    'condition default': () =>
      committed(document, (records) => {
        const types = [...records.measurementTypes]
        const at = random(types.length)
        types[at] = {
          ...types[at],
          fieldDefaults: { trade: { kind: 'constant', value: pick(['Concrete', 'Steel']) } },
        }
        records.measurementTypes = types
      }),
    'condition opts out of zones': () =>
      committed(document, (records) => {
        const types = [...records.measurementTypes]
        const at = random(types.length)
        types[at] = { ...types[at], fieldZoneOptOut: random(2) ? ['phase'] : [] }
        records.measurementTypes = types
      }),
    'scale changed': () =>
      committed(document, (records) => {
        const calibrations = [...records.calibrations]
        const at = random(calibrations.length)
        calibrations[at] = { ...calibrations[at], ratio: pick([10, 50, 100, 200, 1000]) }
        records.calibrations = calibrations
      }),
  }
  const name = pick(Object.keys(edits))
  return { name, document: edits[name]() }
}

const thawed = (document: PdfDocument) => structuredClone(document)

function expectSameAsFresh(document: PdfDocument, step: string) {
  const fresh = thawed(document)
  expect(Object.isFrozen(fresh.records.markups), 'a fresh copy keeps nothing').toBe(false)
  for (const fieldId of [...CHOICE_IDS, 'gone'])
    expect(fieldUseInDocument(document, fieldId), `${step}: ${fieldId}`).toEqual(
      fieldUseInDocument(fresh, fieldId),
    )
  const sets = (each: PdfDocument) => categoryPanelSets(fileSheetQuery(each), each)
  expect(sets(document), `${step}: the section`).toEqual(sets(fresh))
}

beforeEach(() => {
  reads = vi.spyOn(panel, 'objectFieldNames')
})

describe('the fixture', () => {
  it('reaches what the answers can read', () => {
    const document = start()
    const use = (fieldId: string) =>
      Object.fromEntries(
        fieldUseInDocument(document, fieldId).map((each) => [
          each.name,
          [each.objects.length, each.edgeLengthMm > 0],
        ]),
      )
    // By a zone, by hand and with none; by the drawing; by a whole seam item; by edges.
    expect(Object.keys(use('phase')).sort()).toEqual(['A', 'B', 'null'])
    expect(Object.keys(use('size')).sort()).toEqual(['Large', 'Small', 'null'])
    expect(use('item-size').Short?.[0]).toBeGreaterThan(0)
    expect(use('edge-type').Glazing).toEqual([0, true])
    expect(Object.keys(use('level'))).toContain('L1')
    expect(Object.keys(use('trade'))).toContain('Steel')
  })
})

describe('over random edits', () => {
  it.each(propertySeeds(2))('every kept answer equals a fresh one (seed %i)', (seed) => {
    const random = randomOf(seed)
    let document = start()
    const history = [document]
    expectSameAsFresh(document, 'at the start')
    for (let step = 0; step < STEPS; step++) {
      // Undo and Redo give back a document of the history.
      const undo = history.length > 1 && random(6) === 0
      const edit = undo
        ? { name: 'undo', document: history[random(history.length)] }
        : randomEdit(document, random)
      document = edit.document
      if (!undo) history.push(document)
      expectSameAsFresh(document, `step ${step}, ${edit.name}`)
    }
  })

  it('a scan in slices gives the same answers as one at once', () => {
    const random = randomOf(77)
    let document = start()
    for (let step = 0; step < 25; step++) {
      document = randomEdit(document, random).document
      let slices = 0
      while (!warmFieldUseInDocument(document, CHOICE_IDS, 0)) {
        slices += 1
        expect(slices).toBeLessThan(10_000)
      }
      const beforeRead = reads.mock.calls.length
      for (const fieldId of CHOICE_IDS) fieldUseInDocument(document, fieldId)
      expect(reads.mock.calls.length, 'the scan left nothing to read').toBe(beforeRead)
      expectSameAsFresh(document, `step ${step}`)
    }
  })
})

describe('what starts an answer over', () => {
  const scanAll = (document: PdfDocument) => {
    reads.mockClear()
    for (const fieldId of CHOICE_IDS) fieldUseInDocument(document, fieldId)
    return new Set(reads.mock.calls.map(([, markup]) => markup.id))
  }
  const page2Of = (document: PdfDocument) => document.pages[1].id

  it('one object edited reads that object again', () => {
    const document = start()
    scanAll(document)
    const at = idsWhere(document, (markup) => markup.kind === 'measure-area')[0]
    const next = committed(document, (records) =>
      withMarkup(records, at, (markup) => moved(markup, 5)),
    )
    expect([...scanAll(next)]).toEqual([next.records.markups[at].id])
  })

  it('a seam-linked item edited reads its other sheet too', () => {
    const document = start()
    scanAll(document)
    const seam = idsWhere(document, (markup) => !!markup.seamItemId)
    const next = committed(document, (records) =>
      withMarkup(records, seam[0], (markup) => moved(markup, 5)),
    )
    expect([...scanAll(next)].sort()).toEqual(seam.map((at) => next.records.markups[at].id).sort())
  })

  it('a zone edited reads the objects of its page and items linked to them', () => {
    const document = start()
    scanAll(document)
    const zone = document.records.markups.findIndex(
      (markup) => markup.kind === 'zone' && markup.pageId === page2Of(document),
    )
    const next = committed(document, (records) =>
      withMarkup(records, zone, (markup) => moved(markup, 7)),
    )
    const read = scanAll(next)
    const expected = next.records.markups
      .filter(
        (markup) =>
          OBJECT_KINDS.has(markup.kind) &&
          (markup.pageId === page2Of(document) || markup.seamItemId),
      )
      .map((markup) => markup.id)
    expect([...read].sort()).toEqual(expected.sort())
  })

  it('a scale changed reads the objects of its page and items linked to them', () => {
    const document = start()
    scanAll(document)
    const next = committed(document, (records) => {
      records.calibrations = records.calibrations.map((calibration) =>
        calibration.pageId === page2Of(document) ? { ...calibration, ratio: 7 } : calibration,
      )
    })
    const read = next.records.markups.filter((markup) => scanAll(next).has(markup.id))
    expect(read.every((markup) => markup.pageId === page2Of(document) || markup.seamItemId)).toBe(
      true,
    )
  })

  it('a field or condition edited reads every object', () => {
    const document = start()
    scanAll(document)
    const objects = document.records.markups.filter((markup) => OBJECT_KINDS.has(markup.kind))
    const fields = committed(document, (records) => {
      records.fields = [...(records.fields ?? [])]
    })
    expect(scanAll(fields).size).toBe(objects.length)
    const types = committed(fields, (records) => {
      records.measurementTypes = [...records.measurementTypes]
    })
    expect(scanAll(types).size).toBe(objects.length)
  })

  it('a document that can still change keeps nothing', () => {
    const fresh = thawed(start())
    fieldUseInDocument(fresh, 'phase')
    const object = fresh.records.markups[0] as PdfMarkup & { fields?: object }
    object.fields = { phase: 'C' }
    expect(fieldUseInDocument(thawed(fresh), 'phase').some((use) => use.name === 'C')).toBe(true)
  })
})

/** Reads through `document`, noting what each answer's reader looks into. */
function traced(document: PdfDocument) {
  const top = new Set<string>()
  const lists = new Set<string>()
  /** By record id, what was read of it beyond what tells records apart. */
  const looked = new Set<string>()
  const WHICH = new Set(['id', 'kind', 'pageId', 'seamItemId', 'typeId'])
  const seen = new WeakMap<object, unknown>()
  const element = <T extends { id: string }>(record: T): T => {
    let proxy = seen.get(record) as T | undefined
    if (!proxy) {
      proxy = new Proxy(record, {
        get(target, key, receiver) {
          if (typeof key === 'string' && !WHICH.has(key)) looked.add(target.id)
          return Reflect.get(target, key, receiver)
        },
      })
      seen.set(record, proxy)
    }
    return proxy
  }
  const elements = <T extends { id: string }>(list: T[]) => list.map(element)
  const records = new Proxy(
    {
      ...document.records,
      markups: elements(document.records.markups),
      calibrations: elements(document.records.calibrations),
    },
    {
      get(target, key, receiver) {
        if (typeof key === 'string') lists.add(key)
        return Reflect.get(target, key, receiver)
      },
    },
  )
  const proxy = new Proxy(
    { ...document, records },
    {
      get(target, key, receiver) {
        if (typeof key === 'string') top.add(key)
        return Reflect.get(target, key, receiver)
      },
    },
  )
  return { proxy, top, lists, looked, reset: () => (top.clear(), lists.clear(), looked.clear()) }
}

describe('what an answer reads', () => {
  it('nothing but the record, the setup, its page and its seam item', () => {
    reads.mockRestore()
    const read = panel.objectFieldNames
    const document = thawed(start())
    const trace = traced(document)
    const zonesAndScales = (pageId: string) => [
      ...document.records.markups.filter((m) => m.kind === 'zone' && m.pageId === pageId),
      ...document.records.calibrations.filter((c) => c.pageId === pageId),
    ]
    for (const [at, markup] of document.records.markups.entries()) {
      if (!OBJECT_KINDS.has(markup.kind)) continue
      for (const fieldId of CHOICE_IDS) {
        trace.reset()
        read(trace.proxy, trace.proxy.records.markups[at], fieldId)
        expect([...trace.top].filter((key) => key !== 'records')).toEqual([])
        const mates = markup.seamItemId
          ? document.records.markups.filter((m) => m.seamItemId === markup.seamItemId)
          : [markup]
        const allowed = new Set(
          mates.flatMap((mate) => [mate.id, ...zonesAndScales(mate.pageId).map((each) => each.id)]),
        )
        for (const id of trace.looked)
          expect(allowed.has(id), `${markup.id}, ${fieldId} read ${id}`).toBe(true)
      }
    }
  })

  it('reads a seam item whole, so the key must hold it', () => {
    const document = start()
    const seam = idsWhere(document, (markup) => !!markup.seamItemId)
    const before = fieldUseInDocument(document, 'item-size')
    const named = (uses: typeof before, id: string) =>
      uses.find((use) => use.objects.some((object) => object.id === id))?.name
    const other = document.records.markups[seam[1]].id
    expect(named(before, other)).toBe('Long')
    // Its other sheet's run made long: this one's share and answer change, its record did not.
    const next = committed(document, (records) =>
      withMarkup(
        records,
        seam[0],
        (markup) =>
          ({
            ...markup,
            geometry: {
              points: [
                { x: 0, y: 600 },
                { x: 900, y: 600 },
              ],
            },
          }) as PdfMarkup,
      ),
    )
    expect(next.records.markups[seam[1]]).toBe(document.records.markups[seam[1]])
    expect(named(fieldUseInDocument(next, 'item-size'), other)).toBe('Short')
  })
})
