/**
 * Fields on an area's holes: a hole's value comes from the hole, then its condition, family and
 * field; a formula runs per hole; the totals by value go whole to the part holding the hole's
 * center and multiply as the hole measures do.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { HOLE_FIELD_TEXTS, setHoleFieldValuesMutation } from '../commands/hole-fields'
import { addFieldMutation, editFieldMutation } from '../commands/field-list'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { type PdfField, REPEAT_FIELD_ID } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { pdfDocumentErrors } from '../model/validation'
import {
  fieldFormulaRefusal,
  fieldFormulaUnitCheck,
  fieldSplit,
  fieldValue,
  fieldValuesOfPart,
  holeFieldValue,
  holeFieldValues,
} from './field-values'
import { fieldFormulaCheck, fieldFormulaTokens } from './field-formula-tokens'
import { fieldsInContext, holeFieldsOf } from './field-list'
import { summedTakeoffMeasures, takeoffMeasures } from './measures'

const FOOT = 304.8
const SF = FOOT * FOOT
let n = 0
const id = () => `hf-${++n}`

const rect = (x: number, y: number, w: number, h: number) => [
  { x: x * FOOT, y: y * FOOT },
  { x: (x + w) * FOOT, y: y * FOOT },
  { x: (x + w) * FOOT, y: (y + h) * FOOT },
  { x: x * FOOT, y: (y + h) * FOOT },
]

const SIZE_RULE = 'if([Hole area] < 25sf, "Blockout", "Opening")'

/** `Hole type`, with HF8's default. */
const HOLE_TYPE: PdfField = {
  id: 'hole-type',
  name: 'Hole type',
  kind: 'choice',
  order: 0,
  appliesTo: 'holes',
  choices: [
    { id: 'opening', name: 'Opening' },
    { id: 'blockout', name: 'Blockout' },
    { id: 'other', name: 'Other slab' },
  ],
  default: { kind: 'formula', text: SIZE_RULE },
}

const FORMED: PdfField = {
  id: 'formed',
  name: 'Formed',
  kind: 'number',
  quantity: 'area',
  order: 1,
  default: { kind: 'formula', text: '[Area] + [Hole area · Hole type: Blockout]' },
}

const POURS: PdfField = {
  id: 'pours',
  name: 'Pour',
  kind: 'choice',
  order: 2,
  choices: [
    { id: 'p1', name: 'P1' },
    { id: 'p2', name: 'P2' },
  ],
}

/**
 * A 40 × 40 ft deck at 1:1 (feet) with a 3 × 3 ft hole (9 SF) at x 5 and a 10 × 20 ft hole (200 SF) at
 * x 25; with `zones`, a Pour split at x 20 ft (P1 west, P2 east).
 */
function deck(fields: PdfField[] = [HOLE_TYPE], zones = false) {
  const history = markupHistory()
  let typeId = ''
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-area', name: 'Deck', folderId: null },
      { onAdded: (v) => (typeId = v) },
    ),
  )
  const document: PdfDocument = structuredClone(history.document)
  document.records.fields = structuredClone(fields)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  if (zones) {
    document.records.fields.push(structuredClone(POURS))
    document.records.markups.push(
      testZone({ setId: 'pours', name: 'P1', outline: rect(-1, -1, 21, 42) }),
      testZone({ setId: 'pours', name: 'P2', outline: rect(20, -1, 21, 42) }),
    )
  }
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      typeId,
      geometry: { loops: [rect(0, 0, 40, 40), rect(5, 5, 3, 3), rect(25, 10, 10, 20)] },
      author: 'Ann',
      at: T0,
    },
    id,
  )
  document.records.markups.push(markup as PdfMarkup)
  return { document, markupId: markup.id, typeId }
}

const areaOf = (document: PdfDocument, markupId: string) =>
  document.records.markups.find((m) => m.id === markupId) as PdfMeasurementMarkup

const measuresOf = (document: PdfDocument, markupId: string) =>
  Object.fromEntries(
    takeoffMeasures(document, { markup: areaOf(document, markupId) } as never).map((m) => [
      m.name,
      m.value!,
    ]),
  )

describe('a hole’s value (HF7, HF9)', () => {
  it('runs a formula default once per hole, and has no value on the object', () => {
    const { document, markupId } = deck()
    expect(pdfDocumentErrors(document)).toEqual([])
    const markup = areaOf(document, markupId)
    expect(holeFieldValue(document, markup, 1, HOLE_TYPE.id)).toMatchObject({
      value: 'Blockout',
      origin: 'default',
      formula: SIZE_RULE,
    })
    expect(holeFieldValue(document, markup, 2, HOLE_TYPE.id).value).toBe('Opening')
    expect(fieldValue(document, markup, HOLE_TYPE.id).notUsed).toBe(true)
    expect(fieldValuesOfPart(document, markup)[HOLE_TYPE.id]).toBeUndefined()
    expect(holeFieldValues(document, markup, 1)[HOLE_TYPE.id].value).toBe('Blockout')
    expect(holeFieldsOf(document, markup).map((field) => field.id)).toEqual([HOLE_TYPE.id])
  })

  it('reads the hole first, then the condition, the family and the field', () => {
    const { document, markupId, typeId } = deck()
    const type = document.records.measurementTypes.find((entry) => entry.id === typeId)!
    type.fieldDefaults = { [HOLE_TYPE.id]: { kind: 'constant', value: 'Other slab' } }
    let markup = areaOf(document, markupId)
    expect(holeFieldValue(document, markup, 1, HOLE_TYPE.id)).toMatchObject({
      value: 'Other slab',
      origin: 'condition',
    })
    const history = new PdfHistory(document)
    runPdfCommand(
      history,
      setHoleFieldValuesMutation({ markupId, loops: [1] }, { [HOLE_TYPE.id]: 'Opening' }),
    )
    markup = areaOf(history.document, markupId)
    expect(holeFieldValue(history.document, markup, 1, HOLE_TYPE.id)).toMatchObject({
      value: 'Opening',
      origin: 'item',
      below: { value: 'Other slab', origin: 'condition' },
    })
    expect(holeFieldValue(history.document, markup, 2, HOLE_TYPE.id).value).toBe('Other slab')
  })

  it('takes nothing from an object’s value, a zone or a view', () => {
    const { document, markupId } = deck([{ ...HOLE_TYPE, default: undefined }], true)
    const markup = areaOf(document, markupId)
    expect(holeFieldValue(document, markup, 1, HOLE_TYPE.id).value).toBeNull()
    expect(
      fieldsInContext(document, { familyIds: [], kinds: [], target: 'zone' }),
    ).not.toContainEqual(expect.objectContaining({ id: HOLE_TYPE.id }))
    expect(
      fieldsInContext(document, { familyIds: [], kinds: ['measure-area'], target: 'objects' }),
    ).not.toContainEqual(expect.objectContaining({ id: HOLE_TYPE.id }))
    expect(
      fieldsInContext(document, { familyIds: [], kinds: ['measure-area'], target: 'edges' }),
    ).not.toContainEqual(expect.objectContaining({ id: HOLE_TYPE.id }))
    expect(
      fieldsInContext(document, { familyIds: [], kinds: ['measure-area'], target: 'holes' }).map(
        (field) => field.id,
      ),
    ).toEqual([HOLE_TYPE.id])
  })

  it('reads blank with no scale, since no scale means no hole area', () => {
    const { document, markupId } = deck()
    document.records.calibrations = []
    const markup = areaOf(document, markupId)
    expect(holeFieldValue(document, markup, 1, HOLE_TYPE.id).value).toBeNull()
  })

  it('reads the object for any other name', () => {
    const big: PdfField = {
      ...HOLE_TYPE,
      default: { kind: 'formula', text: 'if([Area] > 1000sf, "Opening", "Blockout")' },
    }
    const { document, markupId } = deck([big])
    expect(holeFieldValue(document, areaOf(document, markupId), 1, big.id).value).toBe('Opening')
  })
})

describe('refusals (HF2, HF4, HF9)', () => {
  it('refuses a number field on holes, and copies', () => {
    const { document } = deck()
    const history = new PdfHistory(document)
    expect(
      runPdfCommand(
        history,
        addFieldMutation({ name: 'Hole depth', kind: 'number', appliesTo: 'holes' }),
      ).status,
    ).toBe('rejected')
    expect(
      runPdfCommand(history, editFieldMutation(HOLE_TYPE.id, { several: 'copies' })).status,
    ).toBe('rejected')
    const numbered = structuredClone(document)
    numbered.records.fields = [
      { id: 'hole-depth', name: 'Hole depth', kind: 'number', order: 0, appliesTo: 'holes' },
    ]
    expect(pdfDocumentErrors(numbered).join(' ')).toMatch(/applies to holes/)
  })

  it('refuses a hole formula reading a total by value', () => {
    const { document } = deck()
    for (const read of ['Hole area · Hole type: Blockout', 'Untagged hole count'])
      expect(
        fieldFormulaRefusal(document, HOLE_TYPE.id, `if([${read}] > 0, "Opening", "Blockout")`),
      ).toMatch(/per hole/)
  })

  it('refuses a cycle through a total and a field the hole reads', () => {
    const size: PdfField = {
      id: 'size',
      name: 'Size',
      kind: 'number',
      quantity: 'area',
      order: 3,
      default: { kind: 'formula', text: '[Hole area · Hole type: Blockout]' },
    }
    const type: PdfField = {
      ...HOLE_TYPE,
      default: { kind: 'formula', text: 'if([Size] > 0sf, "Blockout", "Opening")' },
    }
    const { document, markupId } = deck([type, size])
    expect(
      fieldFormulaRefusal(document, type.id, 'if([Size] > 0sf, "Blockout", "Opening")'),
    ).toMatch(/reads/)
    // Saved anyway: an error naming the fields, not a loop.
    const resolved = fieldValue(document, areaOf(document, markupId), size.id)
    expect(resolved.value).toBeNull()
    expect(resolved.error).toBeTruthy()
  })

  it('refuses a locked area, the outer loop and a value that is none of its choices', () => {
    const { document, markupId } = deck()
    const history = new PdfHistory(document)
    const write = (loops: number[], value: string) =>
      runPdfCommand(
        history,
        setHoleFieldValuesMutation({ markupId, loops }, { [HOLE_TYPE.id]: value }),
      )
    expect(write([0], 'Opening').status).toBe('rejected')
    expect(write([], 'Opening').status).toBe('rejected')
    expect(write([1], 'Nope').status).toBe('rejected')
    expect(HOLE_FIELD_TEXTS.notHole(0)).toMatch(/Loop 1/)
    const locked = structuredClone(document)
    ;(locked.records.markups.find((m) => m.id === markupId) as PdfMarkup).locked = true
    expect(
      runPdfCommand(
        new PdfHistory(locked),
        setHoleFieldValuesMutation({ markupId, loops: [1] }, { [HOLE_TYPE.id]: 'Opening' }),
      ).status,
    ).toBe('rejected')
  })
})

describe('the write (HF15)', () => {
  it('is one undo step, and null goes back to the inherited value', () => {
    const { document, markupId } = deck()
    const history = new PdfHistory(document)
    runPdfCommand(
      history,
      setHoleFieldValuesMutation({ markupId, loops: [1, 2] }, { [HOLE_TYPE.id]: 'Other slab' }),
    )
    const geometryOf = () => {
      const markup = areaOf(history.document, markupId)
      return markup.kind === 'measure-area' ? markup.geometry : null
    }
    expect(geometryOf()?.holeFields).toEqual([
      null,
      { [HOLE_TYPE.id]: 'Other slab' },
      { [HOLE_TYPE.id]: 'Other slab' },
    ])
    expect(pdfDocumentErrors(history.document)).toEqual([])
    runPdfCommand(
      history,
      setHoleFieldValuesMutation({ markupId, loops: [1, 2] }, { [HOLE_TYPE.id]: null }),
    )
    expect(geometryOf() && 'holeFields' in geometryOf()!).toBe(false)
    history.undo()
    expect(geometryOf()?.holeFields?.[1]).toEqual({ [HOLE_TYPE.id]: 'Other slab' })
  })

  it('renaming a choice renames what the holes hold', () => {
    const { document, markupId } = deck()
    const history = new PdfHistory(document)
    runPdfCommand(
      history,
      setHoleFieldValuesMutation({ markupId, loops: [1] }, { [HOLE_TYPE.id]: 'Opening' }),
    )
    runPdfCommand(
      history,
      editFieldMutation(HOLE_TYPE.id, {
        choices: HOLE_TYPE.choices!.map((choice) =>
          choice.name === 'Opening' ? { ...choice, name: 'Through' } : choice,
        ),
        default: undefined,
      }),
    )
    const markup = areaOf(history.document, markupId)
    expect(markup.kind === 'measure-area' && markup.geometry.holeFields?.[1]).toEqual({
      [HOLE_TYPE.id]: 'Through',
    })
  })
})

describe('the measures (HF10, HF11)', () => {
  it('gives the plain measures and those by value, 0 where no hole holds a value', () => {
    const { document, markupId } = deck()
    const measures = measuresOf(document, markupId)
    expect(measures['Hole count']).toBe(2)
    expect(measures['Hole area'] / SF).toBeCloseTo(209, 6)
    expect(measures['Hole perimeter'] / FOOT).toBeCloseTo(72, 6)
    expect(measures['Hole count · Hole type: Blockout']).toBe(1)
    expect(measures['Hole area · Hole type: Blockout'] / SF).toBeCloseTo(9, 6)
    expect(measures['Hole perimeter · Hole type: Blockout'] / FOOT).toBeCloseTo(12, 6)
    expect(measures['Hole area · Hole type: Opening'] / SF).toBeCloseTo(200, 6)
    expect(measures['Hole count · Hole type: Other slab']).toBe(0)
    expect(measures['Untagged hole count']).toBe(0)
    // Geometry: Area stays net of every hole, whatever each holds.
    expect(measures.Area / SF).toBeCloseTo(1391, 6)
  })

  it('counts a hole with no value as untagged', () => {
    const { document, markupId } = deck([{ ...HOLE_TYPE, default: undefined }])
    const measures = measuresOf(document, markupId)
    expect(measures['Untagged hole count']).toBe(2)
    expect(measures['Untagged hole area'] / SF).toBeCloseTo(209, 6)
    expect(measures['Hole count · Hole type: Blockout']).toBe(0)
  })

  it('counts a hole holding two tags in both', () => {
    const tags: PdfField = { ...HOLE_TYPE, several: 'tags', default: undefined }
    const { document, markupId } = deck([tags])
    const history = new PdfHistory(document)
    runPdfCommand(
      history,
      setHoleFieldValuesMutation({ markupId, loops: [1] }, { [tags.id]: ['Opening', 'Blockout'] }),
    )
    const measures = measuresOf(history.document, markupId)
    expect(measures['Hole count · Hole type: Opening']).toBe(1)
    expect(measures['Hole count · Hole type: Blockout']).toBe(1)
    expect(measures['Untagged hole count']).toBe(1)
  })

  it('reads as the old kinds did: a formula, its unit and the condition’s figure', () => {
    const { document, markupId } = deck([HOLE_TYPE, FORMED])
    const markup = areaOf(document, markupId)
    expect(fieldValue(document, markup, FORMED.id).value as number).toBeCloseTo(1400 * SF, 3)
    // The condition's own evaluator reads the same.
    const q = measureValue(document, markup).quantities!
    expect(q.formulas?.Formed).toBeCloseTo(1400 * SF, 3)
    const units = fieldFormulaUnitCheck(document, '[Area] + [Hole area · Hole type: Blockout]')
    expect(units?.ok).toBe(true)
    expect(fieldFormulaRefusal(document, HOLE_TYPE.id, SIZE_RULE)).toBeNull()
  })

  it('takes a hole whole to the part holding its center', () => {
    const { document, markupId } = deck([HOLE_TYPE, FORMED], true)
    const markup = areaOf(document, markupId)
    const parts = fieldSplit(document, markup, ['pours'])
    const west = parts.find((part) => part.values.pours.value === 'P1')!
    const east = parts.find((part) => part.values.pours.value === 'P2')!
    const read = (part: typeof west, id: string) =>
      fieldValue(document, markup, id, part.part).value as number
    const blockouts = 'measure:hole-area:hole-type:blockout'
    expect(read(west, blockouts) / SF).toBeCloseTo(9, 6)
    expect(read(east, blockouts)).toBe(0)
    expect(read(west, 'measure:hole-count:hole-type:opening')).toBe(0)
    expect(read(east, 'measure:hole-count:hole-type:opening')).toBe(1)
    expect(read(west, FORMED.id) + read(east, FORMED.id)).toBeCloseTo(1400 * SF, 3)
  })

  it('multiplies by Repeat as the other hole measures do, and adds over objects', () => {
    const { document, markupId, typeId } = deck()
    const markup = areaOf(document, markupId)
    ;(markup as { fields?: Record<string, number> }).fields = { [REPEAT_FIELD_ID]: 3 }
    const measures = measuresOf(document, markupId)
    expect(measures['Hole count']).toBe(6)
    expect(measures['Hole count · Hole type: Blockout']).toBe(3)
    expect(measures['Hole area · Hole type: Opening'] / SF).toBeCloseTo(600, 6)
    expect(
      measures['Hole area · Hole type: Opening'] + measures['Hole area · Hole type: Blockout'],
    ).toBeCloseTo(measures['Hole area'], 3)
    const type = document.records.measurementTypes.find((entry) => entry.id === typeId)!
    const summed = summedTakeoffMeasures(document, [{ markup }, { markup }] as never, type)
    expect(summed.find((m) => m.name === 'Hole count · Hole type: Blockout')?.value).toBe(6)
  })

  it('renames its reads with its choice and with its field', () => {
    const { document } = deck([HOLE_TYPE, FORMED])
    const history = new PdfHistory(document)
    const formula = () =>
      history.document.records.fields?.find((field) => field.id === FORMED.id)?.default
    runPdfCommand(
      history,
      editFieldMutation(HOLE_TYPE.id, {
        choices: HOLE_TYPE.choices!.map((choice) =>
          choice.name === 'Blockout' ? { ...choice, name: 'Pocket' } : choice,
        ),
        default: undefined,
      }),
    )
    expect(formula()).toEqual({ kind: 'formula', text: '[Area] + [Hole area · Hole type: Pocket]' })
    runPdfCommand(history, editFieldMutation(HOLE_TYPE.id, { name: 'Void kind' }))
    expect(formula()).toEqual({ kind: 'formula', text: '[Area] + [Hole area · Void kind: Pocket]' })
  })

  it('renames an edge length’s read by tag as well', () => {
    const edge: PdfField = {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      several: 'tags',
      appliesTo: 'edges',
      order: 0,
      choices: [{ id: 'glazing', name: 'Glazing' }],
    }
    const reader: PdfField = {
      id: 'run',
      name: 'Run',
      kind: 'length',
      order: 1,
      default: { kind: 'formula', text: '[Edge type · Glazing length]' },
    }
    const { document } = deck([edge, reader])
    const history = new PdfHistory(document)
    runPdfCommand(
      history,
      editFieldMutation(edge.id, { choices: [{ id: 'glazing', name: 'Curtain wall' }] }),
    )
    expect(
      history.document.records.fields?.find((field) => field.id === reader.id)?.default,
    ).toEqual({ kind: 'formula', text: '[Edge type · Curtain wall length]' })
  })
})

describe('a hole formula’s names (HF9)', () => {
  it('offers the object’s names and other holes fields, and no total by value', () => {
    const { document } = deck([
      HOLE_TYPE,
      { ...HOLE_TYPE, id: 'other', name: 'Other', order: 3 },
      FORMED,
    ])
    const names = fieldFormulaTokens(
      document,
      { familyIds: [], kinds: ['measure-area'], target: 'holes' },
      'hole-type',
    ).map((token) => token.name)
    expect(names).toContain('Hole area')
    expect(names).toContain('Formed')
    expect(names).toContain('Other')
    expect(names).not.toContain('Hole type')
    expect(names).not.toContain('Hole area · Hole type: Blockout')
  })

  it('does not warn of an object’s name in a hole’s formula', () => {
    const { document } = deck([HOLE_TYPE, FORMED])
    const check = fieldFormulaCheck(
      document,
      { familyIds: [], kinds: [], target: 'holes' },
      'hole-type',
    )
    expect(check('if([Formed] > 1sf, "Opening", "Blockout")').map((p) => p.message)).not.toContain(
      'This family or kind has no [Formed].',
    )
  })
})
