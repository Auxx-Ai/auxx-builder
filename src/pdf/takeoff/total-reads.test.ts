/**
 * What a takeoff total reads, through the real resolver and query: Repeat is never multiplied, a
 * field counts as Levels do, either-of counts an object once, a filter leaves out only what it
 * doesn't reach. Made-up numbers.
 */
import { describe, expect, it } from 'vitest'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { type PdfField, type PdfFieldValues, REPEAT_FIELD_ID } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { serializePdfDocument } from '../model/serialization'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { fileSheetQuery } from '../store/file-query'
import { readTotalInQuery } from './total-reads'
import type { AgentTakeoffTotalsRequest } from '../../agent/core/quantities'
import { takeoffMeasures } from './measures'

const FT = 304.8
const SF = FT * FT
let ids = 0
const nextId = () => `t-${++ids}`

const square = (side: number, x = 0) => [
  { x, y: 0 },
  { x: x + side, y: 0 },
  { x: x + side, y: side },
  { x, y: side },
]

const LEVELS: PdfField = {
  id: 'input-levels',
  name: 'Levels',
  kind: 'choice',
  order: 1,
  several: 'copies',
  choices: Array.from({ length: 9 }, (_, at) => ({ id: `l${at + 1}`, name: `L${at + 1}` })),
}
const LEVELS_TYPICAL: PdfField = {
  ...LEVELS,
  id: 'stack',
  name: 'Stack',
  choices: [{ id: 'typ', name: 'Typical', brings: { [REPEAT_FIELD_ID]: 9 } }],
}
const BARS: PdfField = { id: 'bars', name: 'Bars', kind: 'number', order: 2 }
const TAGS: PdfField = {
  id: 'tags',
  name: 'Trade',
  kind: 'choice',
  order: 3,
  several: 'tags',
  choices: [
    { id: 't1', name: 'T1' },
    { id: 't2', name: 'T2' },
    { id: 't3', name: 'T3' },
  ],
}
const STRUCTURE: PdfField = {
  id: 'structure',
  name: 'Structure',
  kind: 'choice',
  order: 4,
  usedBy: ['decks'],
  choices: [
    { id: 'found', name: 'Foundation' },
    { id: 'super', name: 'Superstructure' },
  ],
}

const FOLDERS: PdfTakeoffFolder[] = [
  { id: 'decks', name: 'Decks', parentId: null, order: 0 },
  { id: 'pt', name: 'PT decks', parentId: 'decks', order: 0 },
  { id: 'mats', name: 'Mat', parentId: null, order: 1, family: { measureTo: 'centerline' } },
]

interface Drawn {
  side?: number
  x?: number
  folderId?: string
  fields?: PdfFieldValues
  /** Tags on the first edge. */
  edge?: PdfFieldValues
}

/** Page 1 at 1:1, `fields`, the folders, and each of `objects` on a condition of its own folder. */
function job(fields: PdfField[], objects: readonly Drawn[], more?: (doc: PdfDocument) => void) {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.fields = fields
  document.records.takeoffFolders = structuredClone(FOLDERS)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('imperial'),
      },
      nextId,
    ),
  )
  for (const object of objects) {
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: {
          loops: [
            square(object.side ?? 10 * FT, object.x ?? 0).map((vertex, at) =>
              at === 0 && object.edge ? { ...vertex, fields: object.edge } : vertex,
            ),
          ],
        },
        author: 'Ann',
        at: T0,
      },
      nextId,
    ) as PdfMarkup & { typeId: string; fields?: PdfFieldValues }
    if (object.fields) markup.fields = object.fields
    document.records.markups.push(markup)
    const type = document.records.measurementTypes.find((entry) => entry.id === markup.typeId)!
    if (object.folderId) {
      // A condition of its own, so its folder is the object's alone.
      const made = nextId()
      const own = { ...structuredClone(type), id: made, name: made, folderId: object.folderId }
      document.records.measurementTypes.push(own)
      markup.typeId = own.id
    }
  }
  more?.(document)
  return document
}

type Read = AgentTakeoffTotalsRequest['reads'][number]
const read = (document: PdfDocument, measure: string, filters: Read['filters'] = []) =>
  readTotalInQuery(document, fileSheetQuery(document), { key: 'k', measure, filters })
const area = (document: PdfDocument, filters: Read['filters'] = []) => {
  const { value } = read(document, 'Area', filters)
  return value === null ? null : value / SF
}
const field = (name: string, ...values: (string | null)[]): Read['filters'][number] => ({
  kind: 'field',
  name,
  values: values.map((value) => ({ name: value })),
})
const family = (kind: 'family' | 'tab', ...values: string[]): Read['filters'][number] => ({
  kind,
  name: kind,
  values: values.map((value) => ({ name: value })),
})
const NINE = LEVELS.choices!.map((choice) => choice.name)

describe('a drawn measure: never multiplied by Repeat (PO36)', () => {
  it('9 Levels and Repeat 9 both read 900 from a 100 sf object', () => {
    expect(area(job([LEVELS], [{ fields: { 'input-levels': NINE } }]))).toBeCloseTo(900)
    expect(area(job([LEVELS], [{ fields: { [REPEAT_FIELD_ID]: 9 } }]))).toBeCloseTo(900)
    expect(area(job([LEVELS_TYPICAL], [{ fields: { stack: ['Typical'] } }]))).toBeCloseTo(900)
  })

  it('3 Levels × Repeat 3 reads 900', () => {
    const fields = { 'input-levels': NINE.slice(0, 3), [REPEAT_FIELD_ID]: 3 }
    expect(area(job([LEVELS], [{ fields }]))).toBeCloseTo(900)
  })

  it('a slab crossing a zone adds per part', () => {
    // 10 ft square, 4 ft of its width in the zone, which sets Repeat 9: 40 × 9 + 60.
    const document = job([LEVELS], [{}], (doc) => {
      const { categories: _gone, ...drawn } = testZone({
        setId: 'none',
        name: 'Zone',
        outline: square(100 * FT, -96 * FT),
      }) as PdfMarkup & { categories?: unknown }
      doc.records.markups.unshift({
        ...drawn,
        zoneFields: { [REPEAT_FIELD_ID]: 9 },
      } as unknown as PdfMarkup)
    })
    expect(area(document)).toBeCloseTo(420)
  })

  it('narrowed to one level reads that level', () => {
    const document = job([LEVELS], [{ fields: { 'input-levels': NINE } }])
    expect(area(document, [field('Levels', 'L1', 'L2')])).toBeCloseTo(200)
  })
})

describe('a field added up (PO36, a new group measure)', () => {
  it('a summed field reads 450 both ways, and the estimate’s read is unchanged', () => {
    const levels = job([LEVELS, BARS], [{ fields: { 'input-levels': NINE, bars: 50 } }])
    const repeat = job([LEVELS, BARS], [{ fields: { [REPEAT_FIELD_ID]: 9, bars: 50 } }])
    expect(read(levels, 'Bars').value).toBeCloseTo(450)
    expect(read(repeat, 'Bars').value).toBeCloseTo(450)
    expect(read(repeat, 'Bars').read).toBe('field')
    const both = { 'input-levels': NINE.slice(0, 3), [REPEAT_FIELD_ID]: 3, bars: 50 }
    expect(read(job([LEVELS, BARS], [{ fields: both }]), 'Bars').value).toBeCloseTo(450)
    // What the estimate reads stays as it was: once under Repeat, per row on Levels.
    const query = fileSheetQuery(repeat)
    const [object] = query.objects({})
    const bars = takeoffMeasures(repeat, object).find((measure) => measure.name === 'Bars')
    expect(bars?.value).toBe(50)
  })

  it('a formula field reads its value at each copy, the drawn factor once', () => {
    const per: PdfField = {
      id: 'per',
      name: 'Twice area',
      kind: 'number',
      quantity: 'area',
      order: 5,
      default: { kind: 'formula', text: '[Area] * 2' },
    }
    const once = job([LEVELS, per], [{}])
    const nine = job([LEVELS, per], [{ fields: { [REPEAT_FIELD_ID]: 9 } }])
    expect(read(once, 'Twice area').value! / SF).toBeCloseTo(200)
    expect(read(nine, 'Twice area').value! / SF).toBeCloseTo(1800)
  })

  it('reads Thickness on an upgraded file’s own Depth field (PO13)', () => {
    const depth: PdfField = { id: 'own-depth', name: 'Depth', kind: 'length', order: 6 }
    const document = job([depth], [{ fields: { 'own-depth': 200 } }])
    expect(read(document, 'Thickness').value).toBe(200)
    expect(read(document, 'Depth').value).toBe(200)
  })

  it('no object holds it: no value', () => {
    expect(read(job([BARS], [{}]), 'Bars')).toMatchObject({ value: null, read: null })
  })
})

describe('filters', () => {
  it('either-of on a tags field counts an object once', () => {
    const both = job([TAGS], [{ fields: { tags: ['T1', 'T2'] } }, { fields: { tags: ['T3'] } }])
    expect(area(both, [field('Trade', 'T1', 'T2')])).toBeCloseTo(100)
    expect(area(both, [field('Trade', 'T1')])).toBeCloseTo(100)
    expect(area(both)).toBeCloseTo(200)
    // A count-only and a field read of the same filter, once too.
    expect(read(both, 'Area', [field('Trade', 'T1', 'T2')]).objectCount).toBe(1)
  })

  it('a Structure filter leaves out an object its field does not reach; no filter counts it', () => {
    const document = job(
      [STRUCTURE],
      [
        { folderId: 'pt', fields: { structure: 'Foundation' } },
        { folderId: 'mats', fields: { structure: 'Foundation' } },
      ],
    )
    // The mat's family is outside Used by: its value counts for nothing, so it is in no value's total
    // and not in "(No value)" either. Unfiltered, and by its own tab, it counts.
    expect(area(document, [field('Structure', 'Foundation')])).toBeCloseTo(100)
    expect(area(document, [field('Structure', null)])).toBeNull()
    expect(area(document)).toBeCloseTo(200)
    expect(area(document, [family('tab', 'Mat')])).toBeCloseTo(100)
  })

  it('Family reads below a folder, Tab only a top-level one', () => {
    const document = job([], [{ folderId: 'pt' }, { folderId: 'decks' }, { folderId: 'mats' }])
    expect(area(document, [family('family', 'PT decks')])).toBeCloseTo(100)
    expect(area(document, [family('family', 'Decks')])).toBeCloseTo(200)
    expect(area(document, [family('tab', 'Decks')])).toBeCloseTo(200)
    expect(area(document, [family('tab', 'PT decks')])).toBeNull()
    expect(area(document, [family('family', 'PT decks', 'Mat')])).toBeCloseTo(200)
    expect(area(document, [family('tab', 'Decks'), family('family', 'Mat')])).toBeNull()
    expect(area(document, [family('family', 'No such family')])).toBeNull()
  })

  it('a badge holds its family and value through a rename', () => {
    const document = job([STRUCTURE], [{ folderId: 'pt', fields: { structure: 'Foundation' } }])
    const renamed: Read['filters'] = [
      { kind: 'family', name: 'Family', values: [{ name: 'Old name', id: 'pt' }] },
      {
        kind: 'field',
        name: 'Old field',
        fieldId: 'structure',
        values: [{ name: 'Old value', id: 'found' }],
      },
    ]
    expect(area(document, renamed)).toBeCloseTo(100)
  })

  it('a field no list holds reads nothing and says so', () => {
    expect(read(job([], [{}]), 'Area', [field('Gone', 'x')])).toMatchObject({
      value: null,
      missing: 'Gone',
    })
  })
})

describe('a Wall template edge (WB53)', () => {
  const EDGE: PdfField = {
    id: 'edge',
    name: 'Edge type',
    kind: 'choice',
    order: 7,
    several: 'tags',
    appliesTo: 'edges',
    choices: [{ id: 'wt', name: 'Wall template' }],
  }
  const TAG = 'Edge length · Edge type: Wall template'
  const lengths = (document: PdfDocument) => ({
    tag: read(document, TAG).value! / FT,
    all: read(document, 'Edge length').value! / FT,
  })
  it('stays first-level on Levels, while the edge length itself counts every level', () => {
    const edge = { edge: ['Wall template'] }
    expect(lengths(job([LEVELS, EDGE], [{ edge }]))).toMatchObject({ tag: 10, all: 40 })
    // One wall's template: drawn on 9 Levels, it reads the first row only, by design.
    const nine = lengths(job([LEVELS, EDGE], [{ edge, fields: { 'input-levels': NINE } }]))
    expect(nine.tag).toBeCloseTo(10)
    expect(nine.all).toBeCloseTo(360)
    // Repeat is one wall nine times: the template counts them.
    const repeat = lengths(job([LEVELS, EDGE], [{ edge, fields: { [REPEAT_FIELD_ID]: 9 } }]))
    expect(repeat.tag).toBeCloseTo(90)
    expect(repeat.all).toBeCloseTo(360)
  })
})

describe('through the real port', () => {
  it('answers per read with no rows', async () => {
    const document = job([LEVELS], [{ fields: { 'input-levels': NINE } }])
    const port = createPdfQuantitySource(
      createPdfDocumentReader({
        library: {
          entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
          readPdf: async () => JSON.parse(serializePdfDocument(document)),
          bytes: async () => null,
        },
        openPdfs: () => null,
      }),
    )
    const answer = await port.takeoffTotals!(null, {
      documentId: document.documentId,
      reads: [
        { key: 'a', measure: 'Area', filters: [] },
        { key: 'b', measure: 'No such', filters: [] },
      ],
    })
    if ('refusal' in answer) throw new Error(answer.refusal)
    expect(answer.reads[0].value! / SF).toBeCloseTo(900)
    expect(answer.reads[1].value).toBeNull()
    expect(answer.partial).toBeUndefined()
  })

  it('reads what `categoryTotals` cannot: an object the set does not reach still counts', async () => {
    const document = job(
      [STRUCTURE],
      [{ folderId: 'pt', fields: { structure: 'Foundation' } }, { folderId: 'mats' }],
    )
    const port = createPdfQuantitySource(
      createPdfDocumentReader({
        library: {
          entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
          readPdf: async () => JSON.parse(serializePdfDocument(document)),
          bytes: async () => null,
        },
        openPdfs: () => null,
      }),
    )
    const answer = await port.categoryTotals!(null, {
      documentId: document.documentId,
      setId: 'structure',
    })
    if ('refusal' in answer) throw new Error(answer.refusal)
    const grouped = answer.rows.flatMap((row) => row.measures).filter((m) => m.name === 'Area')
    // Grouped by the set, the mat is gone; the total without that filter holds it.
    expect(grouped.reduce((sum, measure) => sum + (measure.value ?? 0), 0) / SF).toBeCloseTo(100)
    expect(area(document)).toBeCloseTo(200)
  })
})

describe('a deck’s field Formed area (takeoff-hole-fields.md, HF12)', () => {
  const HOLE_TYPE: PdfField = {
    id: 'hole-type',
    name: 'Hole type',
    kind: 'choice',
    order: 5,
    appliesTo: 'holes',
    default: { kind: 'formula', text: 'if([Hole area] < 25sf, "Blockout", "Opening")' },
    choices: [
      { id: 'opening', name: 'Opening' },
      { id: 'blockout', name: 'Blockout' },
    ],
  }
  const FORMED: PdfField = {
    id: 'formed',
    name: 'Formed area',
    kind: 'number',
    quantity: 'area',
    order: 6,
  }
  const hole = (x: number, y: number, side: number) => [
    { x: x * FT, y: y * FT },
    { x: (x + side) * FT, y: y * FT },
    { x: (x + side) * FT, y: (y + side) * FT },
    { x: x * FT, y: (y + side) * FT },
  ]

  it('reads as a total: Area, plus the holes the default calls blockouts', () => {
    const document = job([HOLE_TYPE, FORMED], [{ side: 20 * FT, folderId: 'pt' }], (doc) => {
      const markup = doc.records.markups.at(-1) as PdfMarkup & {
        typeId: string
        geometry: { loops: { x: number; y: number }[][] }
      }
      // 9 SF is a blockout and 36 SF an opening.
      markup.geometry.loops.push(hole(1, 1, 3), hole(5, 5, 6))
      const type = doc.records.measurementTypes.find((entry) => entry.id === markup.typeId)!
      type.fieldDefaults = {
        ...type.fieldDefaults,
        [FORMED.id]: { kind: 'formula', text: '[Area] + [Hole area · Hole type: Blockout]' },
      }
    })
    expect(area(document)).toBeCloseTo(400 - 9 - 36, 6)
    expect((read(document, 'Formed area').value ?? 0) / SF).toBeCloseTo(400 - 36, 6)
  })
})
