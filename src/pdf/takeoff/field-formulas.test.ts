/**
 * Read-only fields, formulas on zones and in what a choice brings, the chain and the marks: the
 * resolver, the commands and the formula field's helper.
 */
import { describe, expect, it } from 'vitest'
import { parseFormula } from '../../formula/formula'
import { FIELD_FORMULA_SYNTAX } from '../../formula/condition-formula'
import { evaluateFormula } from '../../formula/formula'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  editFieldMutation,
  readOnlyClearCount,
  setFieldReadOnlyMutation,
} from '../commands/field-list'
import { setFieldValueMutation } from '../commands/fields'
import { testZone } from '../commands/test-fixtures'
import { setZoneFieldMutation } from '../commands/zones'
import {
  defaultMeasureFormat,
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
} from '../model/factory'
import type { PdfDocument } from '../model/document'
import {
  fieldFormulaBlock,
  fieldReadOnlyMessage,
  type PdfField,
  type PdfFieldPlaceValues,
  type PdfFieldResolved,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { defaultMeasurementType } from '../model/measurement-type'
import { markupFieldTexts } from '../list/entries'
import { fieldFormulaCheck, fieldFormulaTokens } from './field-formula-tokens'
import {
  fieldChoiceResultRefusal,
  fieldFormulaRefusal,
  fieldMarkupShownUnit,
  fieldResolvedText,
  fieldShownUnit,
  fieldSourceMark,
  fieldValue,
  fieldValueChain,
  fieldValueText,
  mixedSourceMark,
} from './field-values'

const FIELDS: PdfField[] = [
  {
    id: 'bay',
    name: 'Bay',
    kind: 'choice',
    order: 0,
    choices: [
      {
        id: 'high',
        name: 'High bay',
        brings: { height: { kind: 'formula', text: '[Clear height] - 300' } },
      },
      { id: 'low', name: 'Low bay' },
    ],
  },
  { id: 'clear', name: 'Clear height', kind: 'length', order: 1 },
  { id: 'height', name: 'Height', kind: 'length', order: 2 },
  { id: 'waste', name: 'Waste', kind: 'number', order: 3, default: { kind: 'constant', value: 5 } },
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
  },
]

let n = 0
const id = () => `m${++n}`

const square = (x: number, y: number, size: number) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
]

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
        ratio: 100,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  )
  doc.records.fields = structuredClone(FIELDS)
  doc.records.measurementTypes.push({
    ...defaultMeasurementType('measure-area'),
    id: 'slab',
    name: 'Slab',
  })
  return doc
}

const typeOf = (doc: PdfDocument) =>
  doc.records.measurementTypes.find((type) => type.id === 'slab')!
const fieldIn = (doc: PdfDocument, fieldId: string) =>
  doc.records.fields!.find((field) => field.id === fieldId)!

function addZone(
  doc: PdfDocument,
  zoneId: string,
  outline: { x: number; y: number }[],
  zoneFields: PdfFieldPlaceValues,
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
  } as PdfZoneMarkup
  doc.records.markups.push(made)
  return made
}

function addSlab(doc: PdfDocument, fields?: Record<string, number | string>): PdfMarkup {
  const made = createMeasurementMarkup(
    doc,
    {
      kind: 'measure-area',
      typeId: 'slab',
      pageId: doc.pages[0].id,
      geometry: { loops: [square(10, 10, 20)] },
      author: 'me',
      at: '2026-11-03T00:00:00Z',
    },
    id,
  ) as PdfMarkup
  if (fields) Object.assign(made, { fields })
  doc.records.markups.push(made)
  return made
}

function apply(document: PdfDocument, mutate: HistoryMutation<PdfDocument>): PdfDocument {
  const candidate = structuredClone(document)
  mutate(candidate, document)
  return candidate
}

describe('Read-only (F23)', () => {
  it('skips hand, zone and brought values; the defaults count', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), { height: 6000, bay: 'High bay', clear: 4000 })
    const slab = addSlab(doc, { height: 2000 })
    expect(fieldValue(doc, slab, 'height')).toMatchObject({ value: 2000, origin: 'hand' })
    fieldIn(doc, 'height').readOnly = true
    typeOf(doc).fieldDefaults = { height: { kind: 'constant', value: 3100 } }
    expect(fieldValue(doc, slab, 'height')).toMatchObject({ value: 3100, origin: 'condition' })
  })

  it('refuses value writes with the reason, and Reset still clears', () => {
    const doc = sample()
    const slab = addSlab(doc, { waste: 7 })
    addZone(doc, 'z', square(200, 200, 50), { clear: 4000 })
    fieldIn(doc, 'waste').readOnly = true
    const target = { kind: 'markups', ids: [slab.id] } as const
    expect(() => apply(doc, setFieldValueMutation(target, 'waste', 9))).toThrow(
      fieldReadOnlyMessage('Waste'),
    )
    expect(() => apply(doc, setZoneFieldMutation(['z'], 'waste', 9))).toThrow(
      fieldReadOnlyMessage('Waste'),
    )
    expect(() => apply(doc, setFieldValueMutation(target, 'waste', null))).not.toThrow()
  })

  it('turning on clears every value but defaults in one step, and says how many', () => {
    const doc = sample()
    const slab = addSlab(doc, { clear: 4000 })
    addZone(doc, 'z', square(200, 200, 50), { clear: 5000, waste: 2 })
    addZone(doc, 'only', square(100, 100, 50), { clear: 5000 })
    fieldIn(doc, 'bay').choices![1].brings = { clear: 1000 }
    typeOf(doc).fieldDefaults = { clear: { kind: 'constant', value: 3000 } }
    expect(readOnlyClearCount(doc, 'clear')).toBe(4)
    const after = apply(doc, setFieldReadOnlyMutation('clear', true))
    expect(fieldIn(after, 'clear').readOnly).toBe(true)
    const object = after.records.markups.find((markup) => markup.id === slab.id)!
    expect('fields' in object ? object.fields : undefined).toBeUndefined()
    const zones = after.records.markups.filter(
      (markup) => markup.kind === 'zone',
    ) as PdfZoneMarkup[]
    // A zone left setting nothing goes with it (F12).
    expect(zones.map((zone) => zone.id)).toEqual(['z'])
    expect(zones[0].zoneFields).toEqual({ waste: 2 })
    expect(fieldIn(after, 'bay').choices![1].brings).toBeUndefined()
    expect(typeOf(after).fieldDefaults?.clear).toEqual({ kind: 'constant', value: 3000 })
  })

  it('a book field cannot turn it off; a project field can', () => {
    const doc = sample()
    fieldIn(doc, 'waste').readOnly = true
    expect(
      fieldIn(apply(doc, setFieldReadOnlyMutation('waste', false)), 'waste').readOnly,
    ).toBeUndefined()
    fieldIn(doc, 'waste').templateLink = {
      bookId: 'b',
      templateId: 't',
    } as PdfField['templateLink']
    expect(() => apply(doc, setFieldReadOnlyMutation('waste', false))).toThrow(/cost book/)
    expect(() => apply(doc, editFieldMutation('waste', { readOnly: undefined }))).toThrow(
      /cost book/,
    )
  })
})

describe('Formulas on zones and in what a choice brings (F24, F25)', () => {
  it('a zone formula runs per part and is the zone level', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), {
      clear: 4000,
      height: { kind: 'formula', text: '[Clear height] - 300' },
    })
    const slab = addSlab(doc)
    expect(fieldValue(doc, slab, 'height')).toMatchObject({
      value: 3700,
      origin: 'zone',
      zoneId: 'z',
      formula: '[Clear height] - 300',
    })
  })

  it('what a choice brings runs as a formula at the choice level', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), { bay: 'High bay', clear: 4000 })
    expect(fieldValue(doc, addSlab(doc), 'height')).toMatchObject({
      value: 3700,
      origin: 'zone',
      broughtBy: { fieldId: 'bay', choice: 'High bay' },
    })
  })

  it('a cycle across levels is an error naming the fields', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), { height: { kind: 'formula', text: '[Clear height]' } })
    typeOf(doc).fieldDefaults = { clear: { kind: 'formula', text: '[Height]' } }
    const resolved = fieldValue(doc, addSlab(doc), 'height')
    expect(resolved.value).toBeNull()
    expect(resolved.error).toMatch(/Height/)
    expect(resolved.error).toMatch(/Clear height/)
  })

  it('a formula naming its own field is refused at every level', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), { height: { kind: 'formula', text: '[Height] - 300' } })
    const slab = addSlab(doc)
    expect(fieldValue(doc, slab, 'height').error).toBe('Height reads itself.')
    expect(() =>
      apply(doc, setZoneFieldMutation(['z'], 'clear', { kind: 'formula', text: '[Clear height]' })),
    ).toThrow('Clear height reads itself.')
    expect(fieldFormulaRefusal(doc, 'height', '[Height] + 1')).toBe('Height reads itself.')
  })

  it('Repeat and fields the drawing reads never run one', () => {
    expect(fieldFormulaBlock(REPEAT_FIELD)).toMatch(/values only/)
    const doc = sample()
    expect(fieldFormulaBlock(fieldIn(doc, 'thickness'))).toMatch(/Drawing reads it is on/)
    expect(fieldFormulaBlock(fieldIn(doc, 'height'))).toBeNull()
    typeOf(doc).fieldDefaults = {
      thickness: { kind: 'formula', text: '100' },
      [REPEAT_FIELD_ID]: { kind: 'formula', text: '2' },
    }
    const slab = addSlab(doc)
    expect(fieldValue(doc, slab, 'thickness')).toMatchObject({ value: null })
    expect(fieldValue(doc, slab, 'thickness').error).toMatch(/Drawing reads it is on/)
    expect(fieldValue(doc, slab, REPEAT_FIELD_ID).value).toBeNull()
  })

  it('a choice result outside its choices is an error and creates none', () => {
    const doc = sample()
    typeOf(doc).fieldDefaults = { size: { kind: 'formula', text: '"Huge"' } }
    const resolved = fieldValue(doc, addSlab(doc), 'size')
    expect(resolved.value).toBeNull()
    expect(resolved.error).toBe('"Huge" is not a choice of Size.')
    expect(fieldIn(doc, 'size').choices).toHaveLength(2)
    expect(fieldChoiceResultRefusal(fieldIn(doc, 'size'), 'large')).toBeNull()
    expect(fieldFormulaRefusal(doc, 'size', '[Area] > 1 ? "Large" : "Huge"')).toMatch(/Huge/)
  })

  it('a rename rewrites formulas at every level', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), {
      height: { kind: 'formula', text: '[Clear height] - 300' },
    })
    typeOf(doc).fieldDefaults = { height: { kind: 'formula', text: '[Clear height] * 2' } }
    const after = apply(doc, editFieldMutation('clear', { name: 'Headroom' }))
    const zone = after.records.markups.find((markup) => markup.id === 'z') as PdfZoneMarkup
    expect(zone.zoneFields.height).toEqual({ kind: 'formula', text: '[Headroom] - 300' })
    expect(fieldIn(after, 'bay').choices![0].brings?.height).toEqual({
      kind: 'formula',
      text: '[Headroom] - 300',
    })
    expect(typeOf(after).fieldDefaults?.height).toEqual({ kind: 'formula', text: '[Headroom] * 2' })
  })

  it('reads the ternary with an area literal', () => {
    const text = '[Object Area] > 50 m² ? "Large" : "Small"'
    const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) throw new Error(parsed.error)
    const run = (area: number) => evaluateFormula(parsed.ast, () => area)
    expect(run(80e6)).toMatchObject({ ok: true, value: 'Large' })
    expect(run(40e6)).toMatchObject({ ok: true, value: 'Small' })
    expect(parseFormula('1 ? 2', FIELD_FORMULA_SYNTAX).ok).toBe(false)
    expect(parseFormula('1 ? 2 : 3').ok).toBe(false)
  })
})

describe('The chain (F27)', () => {
  it('lists every level, the one used marked, formulas filled in', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), { clear: 4000, height: 6000 })
    typeOf(doc).fieldDefaults = { height: { kind: 'formula', text: '[Clear height] - 300' } }
    const slab = addSlab(doc, { height: 2000 })
    const chain = fieldValueChain(doc, slab, 'height')
    expect(chain.name).toBe('Height')
    expect(chain.levels.map((entry) => entry.origin)).toEqual([
      'item',
      'hand',
      'zone',
      'view',
      'condition',
      'family',
      'default',
    ])
    expect(chain.levels.filter((entry) => entry.used).map((entry) => entry.origin)).toEqual([
      'hand',
    ])
    const zone = chain.levels.find((entry) => entry.origin === 'zone')!
    expect(zone).toMatchObject({ given: true, value: 6000, zoneId: 'z', used: false })
    expect(zone.zoneName).toBeTruthy()
    const condition = chain.levels.find((entry) => entry.origin === 'condition')!
    expect(condition.value).toBe(3700)
    expect(condition.formula).toBe('[Clear height] - 300')
    expect(condition.filled).not.toContain('[')
    expect(chain.levels.find((entry) => entry.origin === 'family')!.given).toBe(false)
  })

  it('lists a level’s direct value and then what a choice brings there', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), { bay: 'High bay', clear: 4000, height: 6000 })
    const chain = fieldValueChain(doc, addSlab(doc), 'height')
    const zone = chain.levels.filter((entry) => entry.origin === 'zone')
    expect(zone.map((entry) => entry.value)).toEqual([6000, 3700])
    expect(zone.map((entry) => entry.used)).toEqual([true, false])
    expect(zone[1].broughtBy).toEqual({ fieldId: 'bay', choice: 'High bay' })
  })

  it('gives the parts of a value zones split', () => {
    const doc = sample()
    const strip = (x0: number, x1: number) => [
      { x: x0, y: 0 },
      { x: x1, y: 0 },
      { x: x1, y: 100 },
      { x: x0, y: 100 },
    ]
    addZone(doc, 'a', strip(0, 20), { height: 6000 })
    addZone(doc, 'b', strip(20, 120), { height: 3000 })
    const chain = fieldValueChain(doc, addSlab(doc), 'height')
    expect(chain.parts?.map((part) => part.resolved.value).sort()).toEqual([3000, 6000])
    expect(chain.parts?.every((part) => !!part.zoneName)).toBe(true)
  })
})

describe('The marks (F26, F29, F32)', () => {
  const resolved = (over: Partial<PdfFieldResolved>): PdfFieldResolved => ({
    fieldId: 'f',
    value: 1,
    origin: 'default',
    ...over,
  })

  it('shows one mark: lock, dot, place, ƒ; none for a plain default', () => {
    expect(fieldSourceMark(resolved({ origin: 'hand' }), { readOnly: true })).toBe('lock')
    expect(fieldSourceMark(resolved({ origin: 'hand' }), {})).toBe('hand')
    expect(fieldSourceMark(resolved({ origin: 'item' }), {})).toBe('hand')
    expect(fieldSourceMark(resolved({ origin: 'view' }), {})).toBe('place')
    // A zone's own formula is the zone's; a default's formula reading a zone's value is ƒ.
    expect(fieldSourceMark(resolved({ origin: 'zone', formula: '[A]' }), {})).toBe('place')
    expect(fieldSourceMark(resolved({ origin: 'condition', formula: '[A]' }), {})).toBe('formula')
    expect(fieldSourceMark(resolved({ origin: 'drawing' }), {})).toBe('drawing')
    expect(fieldSourceMark(resolved({ origin: 'family' }), {})).toBeNull()
    expect(fieldSourceMark(resolved({ notUsed: true }), {})).toBeNull()
  })

  it('a selection sharing a source shows it, even with differing values; else a count', () => {
    const hand = [resolved({ origin: 'hand', value: 1 }), resolved({ origin: 'hand', value: 2 })]
    expect(mixedSourceMark(hand, {})).toBe('hand')
    expect(mixedSourceMark([], {})).toBeNull()
    expect(
      mixedSourceMark(
        [
          resolved({ origin: 'hand' }),
          resolved({ origin: 'zone' }),
          resolved({ origin: 'default' }),
        ],
        {},
      ),
    ).toEqual({ count: 3 })
  })
})

describe('fieldFormulaTokens and its check', () => {
  const context = { familyIds: [], kinds: ['measure-area'], target: 'objects' } as const

  it('offers the fields and the kind’s measures, never the field itself', () => {
    const names = fieldFormulaTokens(sample(), context, 'height').map((token) => token.name)
    expect(names).toContain('Clear height')
    expect(names).toContain('Area')
    expect(names).not.toContain('Height')
    expect(names).not.toContain('Length')
  })

  it('a zone’s formula reads measures too', () => {
    const names = fieldFormulaTokens(
      sample(),
      { familyIds: [], kinds: [], target: 'zone' },
      'height',
    )
    expect(names.map((token) => token.name)).toContain('Area')
  })

  it('errors on itself, a name that is nothing and a cycle; warns on what the kind lacks', () => {
    const doc = sample()
    typeOf(doc).fieldDefaults = { clear: { kind: 'formula', text: '[Height]' } }
    const check = fieldFormulaCheck(doc, context, 'height', { typeId: 'slab' })
    expect(check('[Height] + 1')[0].message).toBe('Height reads itself.')
    expect(check('[Nope]')[0].message).toMatch(/No field or measure named Nope/)
    expect(check('[Clear height]')[0].message).toMatch(/Height reads Clear height/)
    expect(check('[Length]')[0].level).toBe('warning')
    expect(check('[Waste] * 2')).toEqual([])
  })

  it('warns when a measured result does not fit the field’s unit (F25)', () => {
    const doc = sample()
    const warnings = (fieldId: string, text: string) =>
      fieldFormulaCheck(doc, context, fieldId)(text).map((problem) => problem.level)
    // Waste has no unit, so it reads as what its formula works out to (PO33).
    expect(warnings('waste', '[Area] * 2')).toEqual([])
    expect(warnings('waste', '[Area] * 2 + 40 sf')).toEqual([])
    expect(warnings('waste', '[Clear height] > 300mm ? [Area] : 1 sf')).toEqual([])
    expect(warnings('height', '[Area]')).toEqual(['warning'])
    // These fit: a plain number, a ratio, millimetres added to a length, an area over an area.
    expect(warnings('waste', '[Area] / 1 ft²')).toEqual([])
    expect(warnings('height', '[Clear height] - 300mm')).toEqual([])
    expect(warnings('height', '[Area] / [Clear height]')).toEqual([])
    expect(warnings('size', '[Area] > 1 sf ? "Large" : "Small"')).toEqual([])
  })

  it('works out what a number with no unit reads as from its formula (PO33)', () => {
    const doc = sample()
    const fieldOf = (id: string) => doc.records.fields.find((field) => field.id === id)!
    expect(fieldShownUnit(doc, fieldOf('waste'), '[Area] * 2')).toEqual({ kind: 'area' })
    expect(fieldShownUnit(doc, fieldOf('waste'), '[Area] / 1 ft²')).toBeNull()
    expect(fieldShownUnit(doc, fieldOf('waste'))).toBeNull()
    // A label stays a label.
    expect(fieldShownUnit(doc, { ...fieldOf('waste'), unit: 'lb' }, '[Area] * 2')).toBeNull()
  })

  it('reads an object’s value of a No unit field as its formula’s result, typed over too (PO33)', () => {
    const doc = sample()
    fieldIn(doc, 'waste').default = { kind: 'formula', text: '[Area] * 2' }
    const markup = { id: 'a', kind: 'measure-area', typeId: 'slab' } as unknown as PdfMarkup
    const area = fieldResolvedText(doc, markup, 'waste', { value: 2e6 })
    expect(area).toBe(fieldValueText(doc, 'waste', 2e6, { kind: 'area' }))
    expect(area).not.toContain('2000000')
    // A condition's own default comes before the field's.
    typeOf(doc).fieldDefaults = { waste: { kind: 'constant', value: 5 } }
    expect(fieldResolvedText(doc, markup, 'waste', { value: 5 })).toBe('5')
    // The formula the value reads wins over what is followed.
    expect(fieldMarkupShownUnit(doc, markup, 'waste', '[Area] * 2')).toEqual({ kind: 'area' })
    expect(fieldMarkupShownUnit(doc, markup, 'nope')).toBeNull()
  })

  it('names a No unit field in the Markups List as its formula reads, not in mm²', () => {
    const doc = sample()
    fieldIn(doc, 'waste').default = { kind: 'formula', text: '[Area] * 2' }
    const slab = addSlab(doc)
    const held = fieldValue(doc, slab, 'waste').value as number
    expect(markupFieldTexts(doc, slab, 'waste')).toEqual([
      fieldValueText(doc, 'waste', held, { kind: 'area' }),
    ])
    expect(markupFieldTexts(doc, slab, 'waste')[0]).toMatch(/m²$/)
  })

  it('refuses two kinds and a bare number beside a quantity as typed (PO32, PO35)', () => {
    const doc = sample()
    const check = fieldFormulaCheck(doc, context, 'waste')
    expect(check('[Clear height] + [Area]')).toEqual([
      expect.objectContaining({ message: "Can't add a length and an area." }),
    ])
    expect(check('[Clear height] - 300')[0].message).toBe(
      '300 needs a unit to add to a length, such as 300 lf.',
    )
    expect(fieldFormulaCheck(doc, context)('[Area] > 50')[0].message).toMatch(/needs a unit/)
    expect(fieldFormulaRefusal(doc, 'height', '[Clear height] + [Area]')).toMatch(/Can't add/)
    expect(fieldFormulaRefusal(doc, 'height', '[Clear height] / 2')).toBeNull()
  })

  it('keeps reading a saved formula the rule refuses, and lets its text stand', () => {
    const doc = sample()
    typeOf(doc).fieldDefaults = { height: { kind: 'formula', text: '[Clear height] + 25' } }
    const saved = '[Clear height] + 25'
    expect(fieldFormulaRefusal(doc, 'height', saved)).toMatch(/needs a unit/)
    expect(fieldFormulaRefusal(doc, 'height', saved, undefined, { saved })).toBeNull()
    expect(fieldFormulaRefusal(doc, 'height', '[Clear height] + 26', undefined, { saved })).toMatch(
      /needs a unit/,
    )
    expect(fieldFormulaCheck(doc, context, 'height')(saved)[0].message).toMatch(/needs a unit/)
  })
})
