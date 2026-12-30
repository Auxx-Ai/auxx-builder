/**
 * The resolver of takeoff fields ("Scenarios to test" 1 to 7 and 9): the one order, what a choice
 * brings, values per part through the zones, formula defaults with `[Object Area]`, refused cycles,
 * the drawing-read rule and the opt-out.
 */
import { describe, expect, it } from 'vitest'
import { testZone } from '../commands/test-fixtures'
import { DRAWN_AS_FIELD_ID } from '../model/field'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import {
  MEASURE_FIELD_IDS,
  type PdfField,
  type PdfFieldValues,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { defaultMeasurementType } from '../model/measurement-type'
import { formatMeasureLength } from '../measure/format'
import {
  conditionFieldDefault,
  fieldFormulaRefusal,
  fieldOriginText,
  fieldSplit,
  fieldValue,
  fieldValuesOfPart,
  fieldValueText,
  markupAsFieldCopy,
} from './field-values'

const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** 1:100, so 1 paper mm is 100 real mm and 1 paper mm² is 0.01 m². */
const RATIO = 100
const METRIC = defaultMeasureFormat('metric')

const FIELDS: PdfField[] = [
  {
    id: 'phase',
    name: 'Phase',
    kind: 'choice',
    order: 0,
    choices: [
      { id: 'podium', name: 'Podium' },
      { id: 'tower', name: 'Tower' },
    ],
  },
  {
    id: 'bay',
    name: 'Bay',
    kind: 'choice',
    order: 1,
    choices: [
      { id: 'high', name: 'High bay', brings: { clear: 6000 } },
      { id: 'office', name: 'Office', brings: { clear: 3000 } },
      { id: 'typical', name: 'Typical L3–L11', brings: { [REPEAT_FIELD_ID]: 9 } },
    ],
  },
  { id: 'clear', name: 'Clear height', kind: 'length', order: 2 },
  { id: 'height', name: 'Height', kind: 'length', order: 3 },
  { id: 'thickness', name: 'Thickness', kind: 'length', order: 4, drawingReads: true },
  {
    id: 'size',
    name: 'Size',
    kind: 'choice',
    order: 5,
    choices: [
      { id: 'large', name: 'Large' },
      { id: 'small', name: 'Small' },
    ],
    default: { kind: 'formula', text: 'if([Object Area] > 50000000, "Large", "Small")' },
  },
  {
    id: 'wall-area',
    name: 'Wall area',
    kind: 'number',
    quantity: 'area',
    order: 6,
    default: { kind: 'formula', text: '[Length] * [Height]' },
  },
  { id: 'depth', name: 'Depth', kind: 'length', order: 7 },
  { id: 'volume', name: 'Volume', kind: 'number', quantity: 'volume', order: 8 },
  { id: 'mix', name: 'Mix', kind: 'choice', order: 9, usedBy: ['walls'] },
]

let n = 0
const id = () => `m${++n}`

/**
 * A page at 1:100 (metric), the fields above, a family "Decks" with a Slab (area), a Deck (area),
 * a Wall (Linear) and a Column (count) condition, and a family "Walls" no condition is in.
 */
function sample(): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Sheet.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 300, heightMm: 300, rotation: 0 }],
  })
  doc.records.calibrations.push(
    createCalibration(
      {
        pageId: doc.pages[0].id,
        ratio: RATIO,
        source: { kind: 'preset', presetId: 'one' },
        format: METRIC,
      },
      id,
    ),
  )
  doc.records.fields = structuredClone(FIELDS)
  doc.records.takeoffFolders.push(
    // A family that gives something, so Used by reaches past it (TK28: one that gives nothing is
    // on Unsorted and sees every field).
    { id: 'decks', name: 'Decks', parentId: null, order: 0, family: { guideEntryIds: [] } },
    { id: 'walls', name: 'Walls', parentId: null, order: 1 },
  )
  doc.records.measurementTypes.push(
    { ...defaultMeasurementType('measure-area'), id: 'slab', name: 'Slab', folderId: 'decks' },
    { ...defaultMeasurementType('measure-area'), id: 'deck', name: 'Deck', folderId: 'decks' },
    {
      ...defaultMeasurementType('measure-polylength'),
      id: 'wall',
      name: 'Wall',
      folderId: 'decks',
    },
    {
      ...defaultMeasurementType('measure-count'),
      id: 'column',
      name: 'Column',
      folderId: 'decks',
    },
  )
  return doc
}

const typeOf = (doc: PdfDocument, typeId: string) =>
  doc.records.measurementTypes.find((type) => type.id === typeId)!

/** A zone on the page giving `zoneFields`. */
function zone(
  doc: PdfDocument,
  zoneId: string,
  outline: { x: number; y: number }[],
  zoneFields: PdfFieldValues,
): PdfZoneMarkup {
  const made = {
    ...testZone({
      id: zoneId,
      setId: 'none',
      pageId: doc.pages[0].id,
      name: zoneId,
      categories: {},
      outline,
    }),
    zoneFields,
  }
  doc.records.markups.push(made)
  return made
}

/** A takeoff object of condition `typeId`, holding `fields` by hand. */
function object<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  typeId: string,
  geometry: PdfMeasurementGeometryMap[K],
  fields?: PdfFieldValues,
): PdfMarkup {
  const made = createMeasurementMarkup(
    doc,
    { kind, typeId, pageId: doc.pages[0].id, geometry, author: 'me', at: '2026-11-03T00:00:00Z' },
    id,
  ) as PdfMarkup
  if (fields) Object.assign(made, { fields })
  doc.records.markups.push(made)
  return made
}

/** The object's hand value of `fieldId` removed (Reset at level 2). */
function resetHand(markup: PdfMarkup, fieldId: string): void {
  const held = (markup as { fields?: PdfFieldValues }).fields
  if (held) delete held[fieldId]
}

describe('fieldValue: the one order (F5)', () => {
  it('scenario 1: a zone beats the condition default, a hand value beats the zone, Reset steps down', () => {
    const doc = sample()
    typeOf(doc, 'slab').fieldDefaults = { phase: { kind: 'constant', value: 'Tower' } }
    zone(doc, 'z-podium', square(0, 0, 100), { phase: 'Podium' })
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })

    const fromZone = fieldValue(doc, slab, 'phase')
    expect(fromZone).toMatchObject({ value: 'Podium', origin: 'zone', zoneId: 'z-podium' })
    expect(fromZone.below).toEqual({ value: 'Tower', origin: 'condition' })
    expect(fieldOriginText(doc, fromZone)).toMatch(/^From zone .+ · condition says Tower$/)

    Object.assign(slab, { fields: { phase: 'Tower' } })
    const byHand = fieldValue(doc, slab, 'phase')
    expect(byHand).toMatchObject({ value: 'Tower', origin: 'hand' })
    expect(byHand.below).toEqual({ value: 'Podium', origin: 'zone' })
    expect(fieldOriginText(doc, byHand)).toBe('Set by hand · zone says Podium')

    resetHand(slab, 'phase')
    expect(fieldValue(doc, slab, 'phase')).toMatchObject({ value: 'Podium', origin: 'zone' })
  })

  it('reads what a choice brings from the list as it is now, each time it is asked', () => {
    const doc = sample()
    zone(doc, 'z-high', square(0, 0, 100), { bay: 'High bay' })
    const deck = object(doc, 'measure-area', 'deck', { loops: [square(10, 10, 20)] })
    expect(fieldValue(doc, deck, 'clear')).toMatchObject({ value: 6000, origin: 'zone' })
    const bay = doc.records.fields!.find((field) => field.id === 'bay')!
    const high = bay.choices!.find((choice) => choice.id === 'high')!
    // The brought value edited: no earlier answer stands.
    high.brings = { clear: 7000 }
    expect(fieldValue(doc, deck, 'clear')).toMatchObject({ value: 7000, origin: 'zone' })
    // No longer brought: nothing where it was.
    high.brings = {}
    expect(fieldValue(doc, deck, 'clear').origin).toBeNull()
    // A newly listed field's choice brings it, by the zone that picks it.
    doc.records.fields = [
      ...doc.records.fields!,
      {
        id: 'kind',
        name: 'Kind',
        kind: 'choice',
        order: 9,
        choices: [{ id: 'k', name: 'K', brings: { clear: 5000 } }],
      },
    ]
    zone(doc, 'z-kind', square(0, 0, 100), { kind: 'K' })
    expect(fieldValue(doc, deck, 'clear')).toMatchObject({
      value: 5000,
      broughtBy: { fieldId: 'kind', choice: 'K' },
    })
  })

  it('takes the first listed of two fields that bring a value, and several choices of one', () => {
    const doc = sample()
    const fields = doc.records.fields!
    doc.records.fields = [
      ...fields,
      {
        id: 'first',
        name: 'First',
        kind: 'choice',
        order: -2,
        choices: [
          { id: 'a', name: 'A', brings: { clear: 1000 } },
          { id: 'b', name: 'B', brings: { clear: 2000 } },
        ],
      },
    ]
    zone(doc, 'z', square(0, 0, 100), { first: 'B', bay: 'High bay' })
    const deck = object(doc, 'measure-area', 'deck', { loops: [square(10, 10, 20)] })
    expect(fieldValue(doc, deck, 'clear')).toMatchObject({
      value: 2000,
      broughtBy: { fieldId: 'first', choice: 'B' },
    })
  })

  it('scenario 2: a number a zone’s choice brings beats the condition’s, a hand value beats both', () => {
    const doc = sample()
    typeOf(doc, 'deck').fieldDefaults = { clear: { kind: 'constant', value: 3200 } }
    zone(doc, 'z-high', square(0, 0, 100), { bay: 'High bay' })
    const deck = object(
      doc,
      'measure-area',
      'deck',
      { loops: [square(10, 10, 20)] },
      {
        clear: 4000,
      },
    )

    const byHand = fieldValue(doc, deck, 'clear')
    expect(byHand).toMatchObject({ value: 4000, origin: 'hand' })
    expect(byHand.below).toEqual({ value: 6000, origin: 'zone' })

    resetHand(deck, 'clear')
    const brought = fieldValue(doc, deck, 'clear')
    expect(brought).toMatchObject({
      value: 6000,
      origin: 'zone',
      zoneId: 'z-high',
      broughtBy: { fieldId: 'bay', choice: 'High bay' },
    })
    expect(brought.below).toEqual({ value: 3200, origin: 'condition' })
    expect(fieldOriginText(doc, brought)).toBe(
      `From High bay (zone) · condition says ${formatMeasureLength(3200, METRIC)}`,
    )
  })

  it('a direct value at a level beats what a choice brings at the same level (F7)', () => {
    const doc = sample()
    zone(doc, 'z-high', square(0, 0, 100), { bay: 'High bay', clear: 5000 })
    const deck = object(doc, 'measure-area', 'deck', { loops: [square(10, 10, 20)] })
    expect(fieldValue(doc, deck, 'clear')).toMatchObject({ value: 5000, origin: 'zone' })
    expect(fieldValue(doc, deck, 'clear').broughtBy).toBeUndefined()
  })

  it('a choice brings only where it is the object’s: a hand value of it over the zone’s', () => {
    const doc = sample()
    typeOf(doc, 'deck').fieldDefaults = { clear: { kind: 'constant', value: 3200 } }
    zone(doc, 'z-high', square(0, 0, 100), { bay: 'High bay' })
    const deck = object(
      doc,
      'measure-area',
      'deck',
      { loops: [square(10, 10, 20)] },
      {
        bay: 'Office',
      },
    )
    // Office, by hand, brings 3 m by hand; High bay of the zone brings nothing to this deck.
    expect(fieldValue(doc, deck, 'clear')).toMatchObject({
      value: 3000,
      origin: 'hand',
      broughtBy: { fieldId: 'bay', choice: 'Office' },
    })
    expect(fieldValue(doc, deck, 'clear').below).toEqual({ value: 3200, origin: 'condition' })
  })

  it('the condition’s default over the family’s over the field’s own (levels 5 to 7)', () => {
    const doc = sample()
    doc.records.fields!.find((field) => field.id === 'height')!.default = {
      kind: 'constant',
      value: 2400,
    }
    const deck = object(doc, 'measure-area', 'deck', { loops: [square(10, 10, 20)] })
    expect(fieldValue(doc, deck, 'height')).toMatchObject({ value: 2400, origin: 'default' })

    doc.records.takeoffFolders[0].family = {
      fieldDefaults: { height: { kind: 'constant', value: 2700 } },
    }
    expect(fieldValue(doc, deck, 'height')).toMatchObject({ value: 2700, origin: 'family' })
    expect(fieldValue(doc, deck, 'height').below).toEqual({ value: 2400, origin: 'default' })
    expect(conditionFieldDefault(doc, 'deck', 'height')).toEqual({
      default: { kind: 'constant', value: 2700 },
      from: 'family',
    })

    typeOf(doc, 'deck').fieldDefaults = { height: { kind: 'constant', value: 3000 } }
    expect(fieldValue(doc, deck, 'height')).toMatchObject({ value: 3000, origin: 'condition' })
    expect(fieldValue(doc, deck, 'height').below).toEqual({ value: 2700, origin: 'family' })
    expect(conditionFieldDefault(doc, 'deck', 'height')?.from).toBe('condition')
    expect(conditionFieldDefault(doc, 'deck', 'phase')).toBeNull()
  })

  it('no value anywhere is "(No value)", with nothing below', () => {
    const doc = sample()
    const deck = object(doc, 'measure-area', 'deck', { loops: [square(10, 10, 20)] })
    const none = fieldValue(doc, deck, 'phase')
    expect(none).toEqual({ fieldId: 'phase', value: null, origin: null })
    expect(fieldOriginText(doc, none)).toBe('(No value)')
  })

  it('a field that does not reach the family is not used (U5), whatever is held', () => {
    const doc = sample()
    const deck = object(
      doc,
      'measure-area',
      'deck',
      { loops: [square(10, 10, 20)] },
      {
        mix: 'A',
      },
    )
    expect(fieldValue(doc, deck, 'mix')).toMatchObject({ value: null, notUsed: true })
    expect(fieldValuesOfPart(doc, deck).mix).toBeUndefined()
  })

  it('Repeat: 1 by default, what a zone’s choice brings otherwise (F18)', () => {
    const doc = sample()
    const deck = object(doc, 'measure-area', 'deck', { loops: [square(10, 10, 20)] })
    expect(fieldValue(doc, deck, REPEAT_FIELD_ID)).toMatchObject({ value: 1, origin: 'default' })
    zone(doc, 'z-typical', square(0, 0, 100), { bay: 'Typical L3–L11' })
    expect(fieldValue(doc, deck, REPEAT_FIELD_ID)).toMatchObject({
      value: 9,
      origin: 'zone',
      broughtBy: { fieldId: 'bay', choice: 'Typical L3–L11' },
    })
  })

  it('reads a zone not upgraded yet by its category of the set of the field’s id', () => {
    const doc = sample()
    doc.records.markups.push(
      testZone({
        id: 'old',
        setId: 'phase',
        pageId: doc.pages[0].id,
        name: 'Podium',
        outline: square(0, 0, 100),
      }),
    )
    const deck = object(doc, 'measure-area', 'deck', { loops: [square(10, 10, 20)] })
    expect(fieldValue(doc, deck, 'phase')).toMatchObject({ value: 'Podium', origin: 'zone' })
  })
})

describe('[Drawn as] (F48)', () => {
  it('reads what the part’s condition is drawn as, in a formula default too', () => {
    const doc = sample()
    typeOf(doc, 'slab').fieldDefaults = {
      clear: { kind: 'formula', text: 'select([Drawn as], "area", 5, "linear", 7, 0)' },
    }
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })
    expect(fieldValue(doc, slab, DRAWN_AS_FIELD_ID)).toMatchObject({
      value: 'area',
      origin: 'drawing',
    })
    expect(fieldValue(doc, slab, 'clear')).toMatchObject({ value: 5, origin: 'condition' })
    expect(fieldFormulaRefusal(doc, 'clear', 'select([Drawn as], "area", 1, 2)')).toBeNull()
    expect(fieldFormulaRefusal(doc, DRAWN_AS_FIELD_ID, '1')).toMatch(/read from the drawing/)
  })
})

describe('fields the drawing reads and opt-outs (F8, F9)', () => {
  it('scenario 5: a zone never sets a field the drawing reads, nor splits by it', () => {
    const doc = sample()
    typeOf(doc, 'wall').fieldDefaults = { thickness: { kind: 'constant', value: 200 } }
    zone(doc, 'z-thick', square(0, 0, 50, 100), { thickness: 400 })
    const wall = object(doc, 'measure-polylength', 'wall', {
      points: [
        { x: 25, y: 50 },
        { x: 75, y: 50 },
      ],
    })
    expect(fieldValue(doc, wall, 'thickness')).toMatchObject({ value: 200, origin: 'condition' })
    expect(fieldSplit(doc, wall, ['thickness'])).toHaveLength(1)
  })

  it('a condition or family that opts out of a field takes its default whole (F9)', () => {
    const doc = sample()
    typeOf(doc, 'slab').fieldDefaults = { phase: { kind: 'constant', value: 'Tower' } }
    zone(doc, 'z-podium', square(0, 0, 100), { phase: 'Podium' })
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] })
    typeOf(doc, 'slab').fieldZoneOptOut = ['phase']
    expect(fieldValue(doc, slab, 'phase')).toMatchObject({ value: 'Tower', origin: 'condition' })

    delete typeOf(doc, 'slab').fieldZoneOptOut
    doc.records.takeoffFolders[0].family = { fieldZoneOptOut: ['phase'] }
    expect(fieldValue(doc, slab, 'phase')).toMatchObject({ value: 'Tower', origin: 'condition' })

    // A value by hand still wins.
    Object.assign(slab, { fields: { phase: 'Podium' } })
    expect(fieldValue(doc, slab, 'phase')).toMatchObject({ value: 'Podium', origin: 'hand' })
  })
})

describe('count items (F17)', () => {
  it('scenario 4: one column holds its own Height, which wins over the count’s', () => {
    const doc = sample()
    const columns = object(
      doc,
      'measure-count',
      'column',
      {
        points: [
          { x: 10, y: 10 },
          { x: 20, y: 10 },
        ],
        itemGroupIds: ['g1', ''],
        itemGroups: [{ id: 'g1', fields: { height: 2500 } }],
      },
      { height: 3000 },
    )
    const item = fieldValue(doc, columns, 'height', { pointIndex: 0 })
    expect(item).toMatchObject({ value: 2500, origin: 'item' })
    expect(item.below).toEqual({ value: 3000, origin: 'hand' })
    expect(fieldOriginText(doc, item)).toContain('Item value')
    expect(fieldValue(doc, columns, 'height', { pointIndex: 1 })).toMatchObject({
      value: 3000,
      origin: 'hand',
    })
    // Split by Height: the two columns are two parts of one count each.
    const parts = fieldSplit(doc, columns, ['height'])
    expect(parts.map((part) => [part.values.height.value, part.share, part.paper.count])).toEqual([
      [2500, 0.5, 1],
      [3000, 0.5, 1],
    ])
  })

  it('an item never holds a field the drawing reads', () => {
    const doc = sample()
    typeOf(doc, 'column').fieldDefaults = { thickness: { kind: 'constant', value: 300 } }
    const columns = object(doc, 'measure-count', 'column', {
      points: [{ x: 10, y: 10 }],
      itemGroupIds: ['g1'],
      itemGroups: [{ id: 'g1', fields: { thickness: 500 } }],
    })
    expect(fieldValue(doc, columns, 'thickness', { pointIndex: 0 })).toMatchObject({
      value: 300,
      origin: 'condition',
    })
  })
})

describe('values per part (F6)', () => {
  it('scenario 3: a wall across High bay and Office is two parts, Wall area per part', () => {
    const doc = sample()
    zone(doc, 'z-high', square(0, 0, 50, 100), { height: 6000 })
    zone(doc, 'z-office', square(50, 0, 50, 100), { height: 3000 })
    // 50 paper mm, 25 in each zone: 2.5 m real in each.
    const wall = object(doc, 'measure-polylength', 'wall', {
      points: [
        { x: 25, y: 50 },
        { x: 75, y: 50 },
      ],
    })
    const byHeight = fieldSplit(doc, wall, ['height'])
    expect(byHeight.map((part) => part.values.height.value).sort()).toEqual([3000, 6000])
    for (const part of byHeight) expect(part.share).toBeCloseTo(0.5, 6)

    const byArea = fieldSplit(doc, wall, ['wall-area'])
    const areas = byArea
      .map((part) => part.values['wall-area'].value as number)
      .sort((a, b) => a - b)
    expect(areas[0]).toBeCloseTo(2500 * 3000, 3)
    expect(areas[1]).toBeCloseTo(2500 * 6000, 3)
    // A part asked again reads its own [Length].
    const high = byArea.find((part) => part.part.zoneIds?.includes('z-high'))!
    expect(fieldValue(doc, wall, MEASURE_FIELD_IDS.length, high.part).value).toBeCloseTo(2500, 3)
    expect(fieldValue(doc, wall, MEASURE_FIELD_IDS.objectLength, high.part).value).toBeCloseTo(
      5000,
      3,
    )
  })

  it('overlapping zones of a number field: a part reads the smallest zone holding it', () => {
    const doc = sample()
    // The large zone first in the document, the small one inside it.
    zone(doc, 'z-large', square(0, 0, 100), { height: 6000 })
    zone(doc, 'z-small', square(50, 0, 50, 100), { height: 3000 })
    // 50 paper mm in the small zone only (also in the large), 25 in the large zone only.
    const wall = object(doc, 'measure-polylength', 'wall', {
      points: [
        { x: 25, y: 50 },
        { x: 100, y: 50 },
      ],
    })
    const parts = fieldSplit(doc, wall, ['height'])
    const share = (height: number) =>
      parts
        .filter((part) => part.values.height.value === height)
        .reduce((sum, part) => sum + part.share, 0)
    expect(share(3000)).toBeCloseTo(2 / 3, 6)
    expect(share(6000)).toBeCloseTo(1 / 3, 6)
    // A whole object reads at its middle (x 62.5): inside both, so the small zone's.
    expect(fieldValue(doc, wall, 'height')).toMatchObject({ value: 3000, zoneId: 'z-small' })
  })

  it('a part named by its zones alone is clipped to those zones', () => {
    const doc = sample()
    zone(doc, 'z-high', square(0, 0, 50, 100), { height: 6000 })
    zone(doc, 'z-office', square(50, 0, 50, 100), { height: 3000 })
    const wall = object(doc, 'measure-polylength', 'wall', {
      points: [
        { x: 0, y: 50 },
        { x: 75, y: 50 },
      ],
    })
    const office = fieldValue(doc, wall, 'wall-area', { zoneIds: ['z-office'] })
    expect(office.value as number).toBeCloseTo(2500 * 3000, 3)
  })

  it('splits by what a zone’s choice brings, and by Repeat', () => {
    const doc = sample()
    zone(doc, 'z-high', square(0, 0, 50, 100), { bay: 'High bay' })
    zone(doc, 'z-typical', square(50, 0, 50, 100), { bay: 'Typical L3–L11' })
    const deck = object(doc, 'measure-area', 'deck', { loops: [square(0, 10, 100, 80)] })
    const parts = fieldSplit(doc, deck, ['clear'])
    expect(parts).toHaveLength(2)
    const values = parts.map((part) => [
      part.values.clear.value,
      fieldValue(doc, deck, REPEAT_FIELD_ID, part.part).value,
    ])
    expect(values).toContainEqual([6000, 1])
    expect(values).toContainEqual([null, 9])
  })

  it('a value by hand is the whole object’s: one part', () => {
    const doc = sample()
    zone(doc, 'z-podium', square(0, 0, 50, 100), { phase: 'Podium' })
    zone(doc, 'z-tower', square(50, 0, 50, 100), { phase: 'Tower' })
    const slab = object(
      doc,
      'measure-area',
      'slab',
      { loops: [square(0, 10, 100, 80)] },
      {
        phase: 'Tower',
      },
    )
    const parts = fieldSplit(doc, slab, ['phase'])
    expect(parts).toHaveLength(1)
    expect(parts[0].share).toBeCloseTo(1, 9)
    expect(parts[0].values.phase).toMatchObject({ value: 'Tower', origin: 'hand' })
  })

  it('a part reads every zone that holds it, not only those of the fields split by', () => {
    const doc = sample()
    typeOf(doc, 'slab').fieldDefaults = { phase: { kind: 'constant', value: 'Tower' } }
    // A Phase zone over the whole slab, split by Height zones.
    zone(doc, 'z-podium', square(0, 0, 200, 100), { phase: 'Podium' })
    zone(doc, 'z-high', square(0, 0, 50, 100), { height: 6000 })
    zone(doc, 'z-office', square(50, 0, 50, 100), { height: 3000 })
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(0, 10, 100, 80)] })
    const parts = fieldSplit(doc, slab, ['height'])
    expect(parts).toHaveLength(2)
    for (const part of parts) {
      expect(part.part.zoneIds).toContain('z-podium')
      expect(fieldValue(doc, slab, 'phase', part.part)).toMatchObject({
        value: 'Podium',
        origin: 'zone',
        zoneId: 'z-podium',
      })
      // Its [Area] is still its own half.
      expect(fieldValue(doc, slab, MEASURE_FIELD_IDS.area, part.part).value).toBeCloseTo(
        4000 * 10_000,
        0,
      )
    }
  })

  it('a part split evenly across two zones of another field reads neither', () => {
    const doc = sample()
    typeOf(doc, 'slab').fieldDefaults = { phase: { kind: 'constant', value: 'Tower' } }
    zone(doc, 'z-podium', square(0, 0, 50, 100), { phase: 'Podium' })
    zone(doc, 'z-tower', square(50, 0, 50, 100), { phase: 'Tower' })
    zone(doc, 'z-high', square(0, 0, 100, 100), { height: 6000 })
    // 70 % in Podium: the Podium zone holds most of it.
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(15, 10, 50, 80)] })
    const [part] = fieldSplit(doc, slab, ['height'])
    expect(part.part.zoneIds).toEqual(['z-high', 'z-podium'])
    expect(fieldValue(doc, slab, 'phase', part.part).zoneId).toBe('z-podium')
  })

  it('each part has one Repeat factor, the parts of one value apart', () => {
    const doc = sample()
    zone(doc, 'z-pour', square(0, 0, 100, 100), { phase: 'Podium' })
    zone(doc, 'z-typical', square(0, 0, 25, 100), { bay: 'Typical L3–L11' })
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(0, 10, 100, 80)] })
    const parts = fieldSplit(doc, slab, ['phase'])
    expect(parts).toHaveLength(2)
    const byRepeat = parts
      .map((part) => [fieldValue(doc, slab, REPEAT_FIELD_ID, part.part).value, part.share])
      .sort((a, b) => (a[0] as number) - (b[0] as number))
    expect(byRepeat[0][0]).toBe(1)
    expect(byRepeat[0][1]).toBeCloseTo(0.75, 6)
    expect(byRepeat[1][0]).toBe(9)
    expect(byRepeat[1][1]).toBeCloseTo(0.25, 6)
    for (const part of parts) expect(part.values.phase.value).toBe('Podium')
  })

  it('no fields: one part, the whole object', () => {
    const doc = sample()
    zone(doc, 'z-podium', square(0, 0, 50, 100), { phase: 'Podium' })
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(0, 10, 100, 80)] })
    const parts = fieldSplit(doc, slab, [])
    expect(parts).toHaveLength(1)
    expect(parts[0].share).toBe(1)
    expect(parts[0].values).toEqual({})
  })
})

describe('copies (F11)', () => {
  const LEVELS: PdfField = {
    id: 'input-levels',
    name: 'Levels',
    kind: 'choice',
    order: 10,
    several: 'copies',
    choices: [
      { id: 'l3', name: 'L3', brings: { height: 3000 } },
      { id: 'l4', name: 'L4', brings: { height: 4000 } },
    ],
  }

  it('a copy reads what its own level brings, whatever level gives Levels', () => {
    const doc = sample()
    doc.records.fields!.push(structuredClone(LEVELS))
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(0, 10, 100, 80)] })
    // Levels from the condition, from an item group or a formula alike: not held by hand.
    typeOf(doc, 'slab').fieldDefaults = {
      'input-levels': { kind: 'constant', value: ['L3', 'L4'] },
    }
    expect(fieldValue(doc, slab, 'height')).toMatchObject({ value: 3000, origin: 'condition' })
    const l4 = markupAsFieldCopy(slab, { 'input-levels': 'L4' })
    expect(fieldValue(doc, l4, 'input-levels').value).toEqual(['L4'])
    expect(fieldValue(doc, l4, 'height')).toMatchObject({
      value: 4000,
      origin: 'condition',
      broughtBy: { fieldId: 'input-levels', choice: 'L4' },
    })
    // By hand, as before.
    Object.assign(slab, { fields: { 'input-levels': ['L3', 'L4'] } })
    const handL4 = markupAsFieldCopy(slab, { 'input-levels': 'L4' })
    expect(fieldValue(doc, handL4, 'height')).toMatchObject({ value: 4000, origin: 'hand' })
    // A copy names nothing else: another field's value is as it is.
    expect(fieldValue(doc, handL4, 'phase').value).toBeNull()
  })
})

describe('formula defaults (F4)', () => {
  it('scenario 6: Size by [Object Area] is Large on both halves of an 80 m² slab', () => {
    const doc = sample()
    zone(doc, 'z-podium', square(0, 0, 50, 100), { phase: 'Podium' })
    zone(doc, 'z-tower', square(50, 0, 50, 100), { phase: 'Tower' })
    // 100 × 80 paper mm at 1:100: 10 m × 8 m.
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(0, 10, 100, 80)] })
    const parts = fieldSplit(doc, slab, ['phase', 'size'])
    expect(parts).toHaveLength(2)
    for (const part of parts) {
      expect(part.share).toBeCloseTo(0.5, 6)
      expect(part.values.size).toMatchObject({ value: 'Large', origin: 'default' })
      expect(part.values.size.formula).toContain('[Object Area]')
      expect(fieldValue(doc, slab, MEASURE_FIELD_IDS.area, part.part).value).toBeCloseTo(40e6, 0)
    }
    expect(parts.map((part) => part.values.phase.value).sort()).toEqual(['Podium', 'Tower'])
    // A 40 m² slab is Small.
    const small = object(doc, 'measure-area', 'slab', { loops: [square(0, 10, 50, 80)] })
    expect(fieldValue(doc, small, 'size').value).toBe('Small')
  })

  it('a hand value overrides a formula default; Reset goes back to the formula', () => {
    const doc = sample()
    const slab = object(
      doc,
      'measure-area',
      'slab',
      { loops: [square(0, 10, 100, 80)] },
      {
        size: 'Small',
      },
    )
    const byHand = fieldValue(doc, slab, 'size')
    expect(byHand).toMatchObject({ value: 'Small', origin: 'hand' })
    expect(byHand.below).toEqual({ value: 'Large', origin: 'default' })
    resetHand(slab, 'size')
    expect(fieldValue(doc, slab, 'size')).toMatchObject({
      value: 'Large',
      origin: 'default',
      formula: 'if([Object Area] > 50000000, "Large", "Small")',
    })
  })

  it('a formula reading a field without a value has none, and no error', () => {
    const doc = sample()
    const wall = object(doc, 'measure-polylength', 'wall', {
      points: [
        { x: 0, y: 50 },
        { x: 50, y: 50 },
      ],
    })
    const area = fieldValue(doc, wall, 'wall-area')
    expect(area).toMatchObject({ value: null, origin: 'default' })
    expect(area.error).toBeUndefined()
  })

  it('scenario 7: a cycle is refused, naming both fields', () => {
    const doc = sample()
    typeOf(doc, 'slab').fieldDefaults = {
      volume: { kind: 'formula', text: '[Area] * [Depth]' },
      depth: { kind: 'formula', text: '[Volume] / [Area]' },
    }
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(0, 10, 100, 80)] })
    const volume = fieldValue(doc, slab, 'volume')
    expect(volume.value).toBeNull()
    expect(volume.error).toMatch(/^Volume\b.*\bDepth\b.*\bVolume\b/)
    const all = fieldValuesOfPart(doc, slab)
    expect(all.volume.error).toContain('Depth')
    expect(all.depth.error).toContain('Volume')

    expect(fieldFormulaRefusal(doc, 'depth', '[Volume] / [Area]', 'slab')).toBe(
      'Depth reads Volume, which reads Depth.',
    )
    expect(fieldFormulaRefusal(doc, 'depth', '[Volume]', 'slab')).toBe(
      'Depth reads Volume, which reads Depth.',
    )
    expect(fieldFormulaRefusal(doc, 'depth', '[Depth] * 2')).toBe('Depth reads itself.')
    expect(fieldFormulaRefusal(doc, 'depth', '[Area] / 1000')).toBeNull()
    expect(fieldFormulaRefusal(doc, 'depth', '[Nope] * 2')).toMatch(/^Depth\b.*\[Nope\]/)
    expect(fieldFormulaRefusal(doc, 'depth', '"Large"')).toBe('Depth needs a number, not text.')
    expect(fieldFormulaRefusal(doc, MEASURE_FIELD_IDS.area, '1')).toBe(
      'Area is read from the drawing.',
    )
  })

  it('a hand value breaks a cycle: the other field reads it', () => {
    const doc = sample()
    typeOf(doc, 'slab').fieldDefaults = {
      volume: { kind: 'formula', text: '[Area] * [Depth]' },
      depth: { kind: 'formula', text: '[Volume] / [Area]' },
    }
    const slab = object(
      doc,
      'measure-area',
      'slab',
      { loops: [square(0, 10, 100, 80)] },
      {
        depth: 200,
      },
    )
    expect(fieldValue(doc, slab, 'volume').value as number).toBeCloseTo(80e6 * 200, 0)
  })
})

describe('a preset Volume over the fixed fields (F61)', () => {
  const slabOf = (doc: PdfDocument, text = '[Area] * [Depth]') => {
    doc.records.fields!.push({ id: 'formula-volume', name: 'Volume', kind: 'number', order: 90 })
    typeOf(doc, 'slab').fieldDefaults = {
      'input-depth': { kind: 'constant', value: 300 },
      'formula-volume': { kind: 'formula', text },
    }
    // 100 × 100 paper mm at 1:100: 100 m².
    return object(doc, 'measure-area', 'slab', { loops: [square(0, 0, 100, 100)] })
  }

  it('reads the fixed field though it goes by another name', () => {
    const doc = sample()
    doc.records.fields!.push({ id: 'input-depth', name: 'Thickness', kind: 'length', order: 80 })
    const slab = slabOf(doc)
    expect(fieldValue(doc, slab, 'formula-volume').value).toBeCloseTo(100e6 * 300, 0)
    expect(fieldValue(doc, slab, 'formula-volume').error).toBeUndefined()
  })

  it('reads it over a field that merely has the name; another formula reads that field', () => {
    const withOwnDepth = () => {
      const doc = sample()
      doc.records.fields!.push({ id: 'input-depth', name: 'Thickness', kind: 'length', order: 80 })
      doc.records.fields!.find((field) => field.id === 'depth')!.default = {
        kind: 'constant',
        value: 900,
      }
      return doc
    }
    const doc = withOwnDepth()
    expect(fieldValue(doc, slabOf(doc), 'formula-volume').value).toBeCloseTo(100e6 * 300, 0)
    const other = withOwnDepth()
    const custom = slabOf(other, '[Depth] * [Area]')
    expect(fieldValue(other, custom, 'formula-volume').value).toBeCloseTo(100e6 * 900, 0)
  })

  it('still reads blank on a blank size, in no error', () => {
    const doc = sample()
    doc.records.fields!.push({ id: 'input-depth', name: 'Thickness', kind: 'length', order: 80 })
    const slab = slabOf(doc)
    delete typeOf(doc, 'slab').fieldDefaults!['input-depth']
    expect(fieldValue(doc, slab, 'formula-volume')).toMatchObject({ value: null })
    expect(fieldValue(doc, slab, 'formula-volume').error).toBeUndefined()
  })

  it('a Width Used by another family leaves the name to the field a band would read', () => {
    const doc = sample()
    doc.records.fields!.push(
      { id: 'width', name: 'Width', kind: 'length', order: 70, required: true, usedBy: ['walls'] },
      { id: 'input-depth', name: 'Thickness', kind: 'length', order: 71 },
      { id: 'run-volume', name: 'Run volume', kind: 'number', order: 72 },
    )
    Object.assign(typeOf(doc, 'wall'), {
      drawFrom: { band: 'input-depth' },
      fieldDefaults: {
        'input-depth': { kind: 'constant', value: 200 },
        'run-volume': { kind: 'formula', text: '[Length] * [Width]' },
      },
    })
    // 100 paper mm at 1:100: 10 m.
    const wall = object(doc, 'measure-polylength', 'wall', {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    })
    expect(fieldValue(doc, wall, 'run-volume').value).toBeCloseTo(10_000 * 200, 0)
  })

  it('a name of no field and no size stays an error', () => {
    const doc = sample()
    doc.records.fields!.push({ id: 'input-depth', name: 'Thickness', kind: 'length', order: 80 })
    const slab = slabOf(doc, '[Area] * [Nothing]')
    expect(fieldValue(doc, slab, 'formula-volume').error).toContain('[Nothing]')
  })
})

describe('measures and every value of a part (F3)', () => {
  it('gives every reaching field, Repeat and the measures of the kind', () => {
    const doc = sample()
    const slab = object(doc, 'measure-area', 'slab', { loops: [square(0, 10, 100, 80)] })
    const all = fieldValuesOfPart(doc, slab)
    expect(Object.keys(all)).toEqual(
      expect.arrayContaining([
        'phase',
        'size',
        REPEAT_FIELD_ID,
        MEASURE_FIELD_IDS.area,
        MEASURE_FIELD_IDS.objectArea,
      ]),
    )
    expect(all[MEASURE_FIELD_IDS.area]).toMatchObject({ origin: 'drawing' })
    expect(all[MEASURE_FIELD_IDS.area].value as number).toBeCloseTo(80e6, 0)
    expect(fieldOriginText(doc, all[MEASURE_FIELD_IDS.area])).toBe('(drawing)')
    expect(all[REPEAT_FIELD_ID].value).toBe(1)
  })
})

describe('texts', () => {
  it('writes values by their field', () => {
    const doc = sample()
    expect(fieldValueText(doc, 'phase', 'Podium')).toBe('Podium')
    expect(fieldValueText(doc, 'phase', null)).toBe('(No value)')
    expect(fieldValueText(doc, 'phase', ['L3', 'L4'])).toBe('L3, L4')
    expect(fieldValueText(doc, 'flag', true)).toBe('Yes')
    expect(fieldValueText(doc, 'clear', 6000)).toBe(formatMeasureLength(6000, METRIC))
    expect(fieldValueText(doc, REPEAT_FIELD_ID, 9)).toBe('9')
  })

  it('names the level and the value below (scenario 9)', () => {
    const doc = sample()
    expect(
      fieldOriginText(doc, {
        fieldId: 'phase',
        value: 'Tower',
        origin: 'condition',
        below: { value: 'Podium', origin: 'family' },
      }),
    ).toBe('Condition default · family says Podium')
    expect(
      fieldOriginText(doc, {
        fieldId: 'size',
        value: 'Large',
        origin: 'family',
        formula: '[Object Area] > 1',
      }),
    ).toBe('Family default (formula)')
    expect(fieldOriginText(doc, { fieldId: 'mix', value: null, origin: null, notUsed: true })).toBe(
      'Not used by this family',
    )
  })
})
