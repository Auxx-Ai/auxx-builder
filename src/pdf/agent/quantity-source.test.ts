/**
 * The PDF side of the estimate's quantity port (`ES-Q`): a condition's totals as the Summary sums
 * them, narrowed by zones (by zone id), pages and layers; markup parts split by a zone set with the
 * zones' property values by name; and the refusals. A 1:1 calibration keeps real values equal to
 * page millimetres.
 */
import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { serializePdfDocument } from '../model/serialization'
import { createPdfDocumentReader } from './document-reader'
import { createPdfQuantitySource } from './quantity-source'

const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

let n = 0
const id = () => `qs-${++n}`

/** A slab condition (depth 100 mm) with one 100 × 20 mm area across zones A and B of "Levels". */
function sheet(
  change?: (document: PdfDocument) => void,
  /** What the library holds, as saved JSON (an older schema's, say). */
  saved?: (json: Record<string, unknown>) => void,
) {
  const history = markupHistory()
  let slab = ''
  runPdfCommand(
    history,
    addConditionMutation(
      {
        kind: 'measure-area',
        name: 'Slab',
        folderId: null,
        values: { quantities: { depthMm: 100 } },
      },
      { onAdded: (added) => (slab = added) },
    ),
  )
  const document: PdfDocument = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  )
  // takeoff-fields.md F2, F12: the set "Levels" is a choice field, its property Clear height a
  // length field zone A gives.
  const held = document.records.fields
  document.records.fields = [
    {
      id: 's',
      name: 'Levels',
      kind: 'choice',
      order: 0,
      choices: [
        { id: 'v-a', name: 'A' },
        { id: 'v-b', name: 'B' },
      ],
      // F21: it splits rows, so the port lists it as a set a binding splits by.
      splitRows: true,
    },
    { id: 'h', name: 'Clear height', kind: 'length', order: 1 },
    // The fixed size fields a new document holds (`builtInSizeFields`).
    ...held,
  ]
  const a = testZone({
    id: 'zone-a',
    setId: 's',
    name: 'A',
    zoneFields: { s: 'A', h: 3000 },
    outline: square(0, 0, 50, 100),
  })
  const b = testZone({ id: 'zone-b', setId: 's', name: 'B', outline: square(50, 0, 50, 100) })
  const area = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      typeId: slab,
      geometry: { loops: [square(0, 10, 100, 20)] },
      author: 'Ann',
      at: T0,
    },
    () => 'area-1',
  ) as PdfMarkup
  document.records.markups.push(a, b, area)
  change?.(document)
  const reader = createPdfDocumentReader({
    library: {
      entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
      readPdf: async () => {
        const json = JSON.parse(serializePdfDocument(document)) as Record<string, unknown>
        saved?.(json)
        return json
      },
      bytes: async () => null,
    },
    openPdfs: () => null,
  })
  return { document, slab, source: createPdfQuantitySource(reader) }
}

const value = (quantities: { number: number; value: number | null }[], number: number) =>
  quantities.find((q) => q.number === number)?.value

describe('PDF quantity source (ES-Q)', () => {
  it('lends a template’s ids on sets and places, so a Source by reference reads (`WB-T3`)', async () => {
    const { document, source } = sheet(({ records }) => {
      const [set, height] = records.fields!
      set.templateLink = { bookId: 'book', templateId: 'tpl-set' }
      height.templateLink = { bookId: 'book', templateId: 'tpl-height' }
      set.choices![0].templateId = 'tpl-a'
    })
    const conditions = await source.conditions!(null, { documentId: document.documentId })
    if ('refusal' in conditions) throw new Error(conditions.refusal)
    // takeoff-fields.md F2, M3: a set's property is a field of its own, with its book link.
    expect(conditions.zoneSets[0]).toMatchObject({ templateId: 'tpl-set', properties: [] })
    expect(conditions.fields?.find((field) => field.id === 'h')).toMatchObject({
      name: 'Clear height',
      templateId: 'tpl-height',
    })
    expect(conditions.zoneSets[0].values?.find((value) => value.name === 'A')?.templateId).toBe(
      'tpl-a',
    )
    const parts = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: ['area-1'],
      zoneSetIds: ['s'],
    })
    if ('refusal' in parts) throw new Error(parts.refusal)
    const inA = parts.parts.find((part) => part.zones[0]?.name === 'A')!
    expect(inA.places?.[0]).toMatchObject({ templateId: 'tpl-set', valueTemplateId: 'tpl-a' })
    expect(inA.fields?.find((field) => field.fieldId === 'h')).toMatchObject({
      templateId: 'tpl-height',
      value: 3000,
      origin: 'zone',
    })
  })

  it('totals a condition, narrowed by a zone id, by pages and by layers', async () => {
    const { document, slab, source } = sheet()
    const whole = await source.condition!(null, {
      documentId: document.documentId,
      conditionId: slab,
    })
    if ('refusal' in whole) throw new Error(whole.refusal)
    expect(whole).toMatchObject({
      documentId: document.documentId,
      revisionId: document.revisionId,
      conditionId: slab,
      name: 'Slab',
      kind: 'area',
      objectCount: 1,
      markupIds: ['area-1'],
    })
    expect(value(whole.quantities, 1)).toBeCloseTo(2000, 6)
    expect(whole.quantities.find((q) => q.number === 1)?.quantity).toBe('area')
    const inA = await source.condition!(null, {
      documentId: document.documentId,
      conditionId: slab,
      narrow: { zones: [{ setId: 's', zoneId: 'zone-a' }] },
    })
    if ('refusal' in inA) throw new Error(inA.refusal)
    expect(value(inA.quantities, 1)).toBeCloseTo(1000, 6)
    const onPage2 = await source.condition!(null, {
      documentId: document.documentId,
      conditionId: slab,
      narrow: { pages: ['page-2'] },
    })
    expect(onPage2).toMatchObject({ objectCount: 0 })
    const otherLayer = await source.condition!(null, {
      documentId: document.documentId,
      conditionId: slab,
      narrow: { layers: ['nope'] },
    })
    expect(otherLayer).toMatchObject({ objectCount: 0 })
  })

  it('lists zone outlines in page mm only when asked (VT-8)', async () => {
    const { document, source } = sheet()
    const plain = await source.conditions!(null, { documentId: document.documentId })
    if ('refusal' in plain) throw new Error(plain.refusal)
    expect(plain.zoneSets[0].zones).toBeUndefined()
    const answer = await source.conditions!(null, {
      documentId: document.documentId,
      withZones: true,
    })
    if ('refusal' in answer) throw new Error(answer.refusal)
    const zones = answer.zoneSets[0].zones!
    expect(zones.map((zone) => [zone.id, zone.name, zone.pageId])).toEqual([
      ['zone-a', 'A', 'page-1'],
      ['zone-b', 'B', 'page-1'],
    ])
    expect(zones[1].color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(zones[1].loops).toEqual([square(50, 0, 50, 100)])
  })

  it('lists what a choice brings as its set’s properties, read by a place by name (F7, `WB-T7`)', async () => {
    const { document, source } = sheet(({ records }) => {
      records.fields![0].choices![1].brings = { h: 4500 }
    })
    const conditions = await source.conditions!(null, { documentId: document.documentId })
    if ('refusal' in conditions) throw new Error(conditions.refusal)
    expect(conditions.zoneSets[0].properties).toEqual([{ name: 'Clear height', kind: 'length' }])
    expect(conditions.zoneSets[0].values?.map((each) => each.properties)).toEqual([
      {},
      { 'Clear height': 4500 },
    ])
    const result = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: ['area-1'],
      zoneSetIds: ['s'],
    })
    if ('refusal' in result) throw new Error(result.refusal)
    const [a, b] = result.parts
    // Zone A holds its own Clear height; B's comes from what its value brings.
    expect(a.zones[0].values).toEqual({ 'Clear height': 3000 })
    expect(b.zones[0].values).toEqual({ 'Clear height': 4500 })
    expect(b.places?.[0].properties).toEqual({ 'Clear height': 4500 })
    expect(b.measures?.find((measure) => measure.name === 'Clear height')).toMatchObject({
      value: 4500,
    })
  })

  it('splits a markup on several levels into a part per level, and no other into a Levels zone (WB59)', async () => {
    const { document, source } = sheet(({ records }) => {
      records.fields!.push({
        id: 'input-levels',
        name: 'Floor',
        kind: 'choice',
        order: 2,
        several: 'copies',
        splitRows: true,
        choices: [
          { id: 'l1', name: 'L1' },
          { id: 'l2', name: 'L2' },
        ],
      })
    })
    const whole = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: ['area-1'],
    })
    if ('refusal' in whole) throw new Error(whole.refusal)
    expect(whole.parts.map((part) => part.zones)).toEqual([[]])
    const area = document.records.markups.find((markup) => markup.id === 'area-1')!
    ;(area as { fields?: Record<string, unknown> }).fields = { 'input-levels': ['L1', 'L2'] }
    const levels = await createPdfQuantitySource(
      createPdfDocumentReader({
        library: {
          entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
          readPdf: async () => JSON.parse(serializePdfDocument(document)),
          bytes: async () => null,
        },
        openPdfs: () => null,
      }),
    ).markupParts!(null, { documentId: document.documentId, markupIds: ['area-1'] })
    if ('refusal' in levels) throw new Error(levels.refusal)
    expect(levels.parts.map((part) => part.zones.map((zone) => [zone.name, zone.zoneId]))).toEqual([
      [['L1', 'level:l1']],
      [['L2', expect.stringContaining('l2')]],
    ])
  })

  it('splits markups by a choice field with the zones’ field values', async () => {
    const { document, slab, source } = sheet()
    const result = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: ['area-1', 'zone-a', 'missing'],
      zoneSetIds: ['s'],
    })
    if ('refusal' in result) throw new Error(result.refusal)
    expect(result.missing).toEqual(['zone-a', 'missing'])
    expect(result.parts.map((part) => part.zones[0].name)).toEqual(['A', 'B'])
    const [a, b] = result.parts
    expect(a).toMatchObject({ markupId: 'area-1', conditionId: slab, pageId: 'page-1' })
    expect(a.zones[0]).toEqual({
      setId: 's',
      zoneId: 'zone-a',
      name: 'A',
      origin: 'zone',
      values: {},
    })
    // takeoff-fields.md F12: the zone's other values are the part's fields.
    expect(a.fields?.find((field) => field.fieldId === 'h')).toMatchObject({
      name: 'Clear height',
      value: 3000,
      origin: 'zone',
    })
    expect(b.fields?.find((field) => field.fieldId === 'h')?.value ?? null).toBeNull()
    expect(a.categories).toEqual([{ setId: 's', setName: 'Levels', value: 'A', origin: 'zone' }])
    expect(b.zones[0]).toMatchObject({ zoneId: 'zone-b', values: {} })
    expect(value(a.quantities, 1)).toBeCloseTo(1000, 6)
    expect(value(b.quantities, 3)).toBeCloseTo(1000 * 100, 3)
    const whole = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: ['area-1'],
    })
    expect('parts' in whole && whole.parts).toMatchObject([{ zones: [] }])
    // Each part says which markup it is as lists show it: page, condition, place.
    const label = document.pages.find((page) => page.id === 'page-1')!.label
    expect('parts' in whole && whole.parts[0].label).toBe(`${label} · Slab 1`)
  })

  it('refuses an unknown condition, zone or zone set and an unnamed PDF', async () => {
    const { document, slab, source } = sheet()
    const documentId = document.documentId
    expect(await source.condition!(null, { documentId, conditionId: 'nope' })).toHaveProperty(
      'refusal',
    )
    expect(
      await source.condition!(null, {
        documentId,
        conditionId: slab,
        narrow: { zones: [{ setId: 'other', zoneId: 'zone-a' }] },
      }),
    ).toHaveProperty('refusal')
    expect(
      await source.markupParts!(null, { documentId, markupIds: ['area-1'], zoneSetIds: ['x'] }),
    ).toHaveProperty('refusal')
    expect(await source.condition!(null, { conditionId: slab })).toHaveProperty('refusal')
  })

  it('gives every measure of a part and a total (ES-3), sizes and zone properties included', async () => {
    const { document, slab, source } = sheet()
    const parts = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: ['area-1'],
      zoneSetIds: ['s'],
    })
    if ('refusal' in parts) throw new Error(parts.refusal)
    const measures = (index: number) =>
      Object.fromEntries((parts.parts[index].measures ?? []).map((m) => [m.name, m]))
    const a = measures(0)
    expect(a.Area.value).toBeCloseTo(1000, 6)
    expect(a.Area.quantity).toBe('area')
    // The part's own edges only: the zone boundary that cuts it is not an edge of the slab.
    expect(a.Perimeter.value).toBeCloseTo(120, 6)
    expect(a.Volume).toMatchObject({ quantity: 'volume' })
    expect(a.Volume.value).toBeCloseTo(100_000, 3)
    expect(a.Thickness).toEqual({ name: 'Thickness', quantity: 'length', value: 100 })
    expect(a['Clear height']).toEqual({
      name: 'Clear height',
      quantity: 'length',
      value: 3000,
    })
    expect(measures(1)['Clear height']).toBeUndefined()
    const total = await source.condition!(null, {
      documentId: document.documentId,
      conditionId: slab,
    })
    if ('refusal' in total) throw new Error(total.refusal)
    const byName = Object.fromEntries((total.measures ?? []).map((m) => [m.name, m.value]))
    expect(byName.Area).toBeCloseTo(2000, 6)
    expect(byName.Thickness).toBe(100)
  })

  it('lists the conditions with their objects and the zone sets, and no pricing (`WE-5d`)', async () => {
    const { document, slab, source } = sheet()
    const listed = await source.conditions!(null, { documentId: document.documentId })
    if ('refusal' in listed) throw new Error(listed.refusal)
    const listedSlab = listed.conditions.find((c) => c.id === slab)
    expect(listedSlab).toMatchObject({
      name: 'Slab',
      kind: 'area',
      folders: [],
      markupIds: ['area-1'],
    })
    expect(listedSlab).not.toHaveProperty('pricing')
    expect(listed.zoneSets).toEqual([
      {
        id: 's',
        name: 'Levels',
        properties: [],
        values: [
          { name: 'A', color: '#2f9e44', properties: {} },
          // Its zone has no color of its own (D3): the set's palette in turn.
          { name: 'B', color: '#1971c2', properties: {} },
        ],
      },
    ])
  })
})

describe('the port answers no pricing (WE8, WE23; `WE-5d`)', () => {
  /** Slab in an Extras-marked family; an empty family beside it; a folder holding no family. */
  const families = (document: PdfDocument) => {
    document.records.takeoffFolders = [
      { id: 'decks', name: 'Decks', parentId: null, order: 0, family: { extra: true } },
      { id: 'empty', name: 'Empty', parentId: null, order: 1, family: { fieldDefaults: {} } },
      { id: 'plain', name: 'Plain', parentId: null, order: 2 },
    ]
    const slab = document.records.measurementTypes.find((type) => type.name === 'Slab')!
    slab.folderId = 'decks'
  }

  it('gives a condition its nearest family, its tab and extra from the mark, and every family a tab', async () => {
    const { document, slab, source } = sheet(families)
    const listed = await source.conditions!(null, { documentId: document.documentId })
    if ('refusal' in listed) throw new Error(listed.refusal)
    const listedSlab = listed.conditions.find((c) => c.id === slab)
    expect(listedSlab).toMatchObject({
      family: { id: 'decks', name: 'Decks' },
      topFamily: { id: 'decks', name: 'Decks' },
      extra: true,
    })
    expect(listedSlab).not.toHaveProperty('pricing')
    expect(listed.folders?.map(({ id, family }) => [id, family])).toEqual([
      ['decks', true],
      ['empty', true],
      ['plain', undefined],
    ])
    expect(listed.folders?.some((folder) => 'notPriced' in folder)).toBe(false)
  })
})
