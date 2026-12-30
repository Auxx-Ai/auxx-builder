/**
 * Reading a Rows field (the brief's points 1 to 11 and the plan's test cases): a row as a part, the
 * local lookup, Repeat, totals in both formula engines, shares, blanks, filters, two tables,
 * cycles, other trades as data. Numbers are the plan's: a 100' band, 12" thick, 10' high, with
 * three rows.
 */
import { describe, expect, it } from 'vitest'
import { measuredQuantities, wholeMeasureValue } from '../measure/scale'
import { countItemPieces } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import {
  isFieldRowsValue,
  type PdfField,
  type PdfFieldRow,
  type PdfFieldValues,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { ROWS_QTY_VARIABLE_ID, rowsTotalFieldId } from '../model/rows-field'
import { repeatFactorOf } from './repeat'
import {
  fieldFormulaValue,
  fieldSplit,
  fieldValue,
  fieldValuesOfPart,
  fieldValueText,
  fieldOriginText,
} from './field-values'
import { fieldRowCell, mixedFieldRows, readFieldRows, rowCellShownValue } from './field-rows'
import {
  CF,
  FT,
  IN,
  OBJECT_FIELDS,
  OPENING_SIZES,
  PHASE,
  rectangleLoop,
  rowsDocument,
  SF,
  straightLine,
  takeoffObject,
  THREE_ROWS,
  zonesCutAt,
} from './field-rows-test-fixtures'
import { zonePartQuantities } from './zone-split'

const FIELD = OPENING_SIZES.id
const total = (variableId: string, fieldId = FIELD) => rowsTotalFieldId(fieldId, variableId)
const QTY = total(ROWS_QTY_VARIABLE_ID)

const BAND: PdfFieldValues = { thickness: 12 * IN, height: 10 * FT }

const docOf = (...extra: PdfField[]): PdfDocument =>
  rowsDocument([...OBJECT_FIELDS, OPENING_SIZES, PHASE, ...extra])

/** The 100' band holding the three rows. */
function band(doc: PdfDocument, values: PdfFieldValues = {}, feet = 100, y = 50): PdfMarkup {
  return takeoffObject(doc, 'measure-polylength', 'band', straightLine(feet, y), {
    ...BAND,
    [FIELD]: structuredClone([...THREE_ROWS]),
    ...values,
  })
}

const numberOf = (read: { value: unknown }) => read.value as number
const realFormulas = (doc: PdfDocument, markup: PdfMarkup) =>
  measuredQuantities(doc, markup as PdfMeasurementMarkup).quantities?.formulas ?? {}

describe('1. a row as a part (OP20)', () => {
  it('reads the row’s value, then what a choice in the row brings, then the default', () => {
    const doc = docOf()
    const wall = band(doc)
    const door = { row: { fieldId: FIELD, rowId: 'r-door' } }
    expect(fieldValue(doc, wall, 'w', door)).toMatchObject({ value: 3 * FT, origin: 'item' })
    expect(fieldValue(doc, wall, 'w-sides', door)).toMatchObject({
      value: 1,
      origin: 'item',
      broughtBy: { fieldId: 'type', choice: 'Door' },
    })
    const round = { row: { fieldId: FIELD, rowId: 'r-round' } }
    expect(fieldValue(doc, wall, 'w-sides', round)).toMatchObject({ value: 2, origin: 'default' })
    expect(fieldValue(doc, wall, 'shape', door)).toMatchObject({ value: 'Rect', origin: 'default' })
  })

  it('gives every variable of a row, and its Repeat, through fieldValuesOfPart', () => {
    const doc = docOf()
    const wall = band(doc)
    const values = fieldValuesOfPart(doc, wall, { row: { fieldId: FIELD, rowId: 'r-window' } })
    expect(values.h.value).toBe(4 * FT)
    expect(values[REPEAT_FIELD_ID].value).toBe(2)
    expect(numberOf(values.area) / SF).toBeCloseTo(16, 6)
  })

  it('a row that is gone reads nothing', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(fieldValue(doc, wall, 'w', { row: { fieldId: FIELD, rowId: 'gone' } })).toMatchObject({
      value: null,
      origin: null,
    })
  })
})

describe('2. the local lookup (OP22)', () => {
  it('a local Area hides the object’s [Area] only inside a row (test case 17)', () => {
    const doc = docOf({
      id: 'plain',
      name: 'Plain area',
      kind: 'number',
      quantity: 'area',
      order: 30,
      default: { kind: 'formula', text: '[Area]' },
    })
    const mat = takeoffObject(
      doc,
      'measure-area',
      'mat',
      { loops: [rectangleLoop(10, 10)] },
      {
        thickness: 8 * IN,
        [FIELD]: structuredClone([...THREE_ROWS]),
      },
    )
    // Outside: the object's, the drawing's 100 SF. The rows' is `[Opening sizes · Area]`.
    expect(numberOf(fieldValue(doc, mat, 'plain')) / SF).toBeCloseTo(100, 6)
    expect(numberOf(fieldValue(doc, mat, total('area'))) / SF).toBeCloseTo(98.1416, 3)
    // Inside: the row's own.
    expect(
      numberOf(fieldValue(doc, mat, 'area', { row: { fieldId: FIELD, rowId: 'r-door' } })) / SF,
    ).toBeCloseTo(21, 6)
  })

  it('a name the row holds no variable of reads the object', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(
      numberOf(fieldValue(doc, wall, 'volume', { row: { fieldId: FIELD, rowId: 'r-door' } })) / CF,
    ).toBeCloseTo(21, 6)
  })
})

describe('3. Repeat (OP23)', () => {
  it('multiplies totals, never a row’s formula', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(numberOf(fieldValue(doc, wall, QTY))).toBe(6)
    const door = { row: { fieldId: FIELD, rowId: 'r-door' } }
    expect(numberOf(fieldValue(doc, wall, 'area', door)) / SF).toBeCloseTo(21, 6)
    expect(fieldValue(doc, wall, REPEAT_FIELD_ID, door)).toMatchObject({ value: 3, origin: 'item' })
  })

  it('test case 4: the object’s Repeat 5 then multiplies as usual (OP7)', () => {
    const doc = docOf()
    const wall = band(doc, { [REPEAT_FIELD_ID]: 5 })
    const repeat = repeatFactorOf(doc, wall)
    expect(repeat).toBe(5)
    expect((numberOf(fieldValue(doc, wall, 'row-area')) * repeat) / SF).toBeCloseTo(490.71, 2)
    expect((numberOf(fieldValue(doc, wall, 'volume-field')) * repeat) / CF).toBeCloseTo(4509.29, 2)
  })

  it('OP46: a Qty a choice brings, by value', () => {
    const fields = structuredClone(OPENING_SIZES)
    fields.variables![0].choices![0].brings = { [REPEAT_FIELD_ID]: 4 }
    const doc = rowsDocument([...OBJECT_FIELDS, fields])
    const wall = band(doc, {
      [FIELD]: [{ id: 'one', values: { type: 'Door', w: FT, h: FT } }],
    })
    expect(numberOf(fieldValue(doc, wall, QTY))).toBe(4)
    expect(
      fieldValue(doc, wall, REPEAT_FIELD_ID, { row: { fieldId: FIELD, rowId: 'one' } }),
    ).toMatchObject({ value: 4, broughtBy: { fieldId: 'type', choice: 'Door' } })
  })
})

describe('4. totals (OP12)', () => {
  it('test case 1: Qty 6, Area 98.14 SF, Buck 89.28 LF', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(numberOf(fieldValue(doc, wall, QTY))).toBe(6)
    expect(numberOf(fieldValue(doc, wall, total('area'))) / SF).toBeCloseTo(98.14, 2)
    expect(numberOf(fieldValue(doc, wall, total('buck'))) / FT).toBeCloseTo(89.28, 2)
  })

  it('test case 2: reads in a field formula: Volume 901.86 CF', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(numberOf(fieldValue(doc, wall, 'volume-field')) / CF).toBeCloseTo(901.86, 2)
  })

  it('reads through realQuantities, the two engines equal', () => {
    const doc = docOf()
    const wall = band(doc)
    const real = measuredQuantities(doc, wall as PdfMeasurementMarkup).quantities!
    expect(real.volumeMm3! / CF).toBeCloseTo(901.86, 2)
    expect(real.formulas!['Row opening area'] / SF).toBeCloseTo(98.14, 2)
    expect(real.formulas!['Row buck length'] / FT).toBeCloseTo(89.28, 2)
    expect(real.volumeMm3).toBeCloseTo(numberOf(fieldValue(doc, wall, 'volume-field')), 3)
  })

  it('reads 0 with no rows, a list of none or no value at all (OP33)', () => {
    const doc = docOf()
    const none = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), BAND)
    expect(fieldValue(doc, none, FIELD)).toMatchObject({ value: null, origin: null })
    expect(fieldValue(doc, none, total('area')).value).toBe(0)
    expect(fieldValue(doc, none, QTY).value).toBe(0)
    expect(numberOf(fieldValue(doc, none, 'volume-field')) / CF).toBeCloseTo(1000, 6)
    const empty = band(doc, { [FIELD]: [] })
    expect(fieldValue(doc, empty, FIELD)).toMatchObject({ value: [], origin: 'hand' })
    expect(fieldValue(doc, empty, total('area')).value).toBe(0)
  })

  it('reads as text and from a label by its measure id', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(fieldValueText(doc, QTY, 6)).toContain('6')
    expect(fieldOriginText(doc, fieldValue(doc, wall, QTY))).toBe('From rows')
    // A list of rows is never joined as text (`field-values.ts`, the audit of `OP-0`).
    expect(fieldValueText(doc, FIELD, fieldValue(doc, wall, FIELD).value)).toBe('3 rows')
  })

  it('a Rows field by its bare name is a problem on the formula, not a value', () => {
    const doc = docOf({
      id: 'bare',
      name: 'Bare',
      kind: 'number',
      order: 31,
      default: { kind: 'formula', text: '[Opening sizes] + 1' },
    })
    const wall = band(doc)
    const read = fieldValue(doc, wall, 'bare')
    expect(read.value).toBeNull()
    expect(read.error).toContain('holds rows')
  })

  it('test case 29: a typed Openings adds to the rows, by formula (OP34)', () => {
    const doc = docOf()
    const wall = band(doc, { openings: 10 * SF })
    expect(
      (numberOf(fieldValue(doc, wall, 'openings')) +
        numberOf(fieldValue(doc, wall, total('area')))) /
        SF,
    ).toBeCloseTo(108.14, 2)
    expect(numberOf(fieldValue(doc, wall, 'volume-field')) / CF).toBeCloseTo(891.86, 2)
    expect(fieldValue(doc, wall, 'volume-field').error).toBeUndefined()
  })
})

describe('5. a part’s share (OP11, OP36)', () => {
  it('test case 5: a band 60’ and 40’ in two zones; the parts add up to the object', () => {
    const doc = docOf()
    zonesCutAt(doc, 60)
    const wall = band(doc)
    const parts = fieldSplit(doc, wall, ['phase'])
    expect(parts).toHaveLength(2)
    const byZone = (name: string) => parts.find((part) => part.values.phase.value === name)!
    const a = byZone('A')
    const b = byZone('B')
    const read = (part: typeof a, id: string) => numberOf(fieldValue(doc, wall, id, part.part))
    expect(read(a, total('area')) / SF).toBeCloseTo(58.88, 2)
    expect(read(b, total('area')) / SF).toBeCloseTo(39.26, 2)
    expect(read(a, QTY)).toBeCloseTo(3.6, 6)
    expect(read(b, QTY)).toBeCloseTo(2.4, 6)
    expect((read(a, total('area')) + read(b, total('area'))) / SF).toBeCloseTo(98.1416, 3)
    // The same through the quantities a part is priced from.
    const realA = zonePartQuantities(doc, wall as never, { paper: a.paper })!
    expect(realA.formulas!['Row opening area'] / SF).toBeCloseTo(58.88, 2)
    expect(realA.volumeMm3! / CF).toBeCloseTo(600 - 58.8849, 2)
  })

  it('by area on an area, by count on a count', () => {
    const doc = docOf()
    zonesCutAt(doc, 6)
    const mat = takeoffObject(
      doc,
      'measure-area',
      'mat',
      { loops: [rectangleLoop(10, 10)] },
      {
        thickness: 8 * IN,
        [FIELD]: structuredClone([...THREE_ROWS]),
      },
    )
    const shares = fieldSplit(doc, mat, ['phase']).map((part) =>
      numberOf(fieldValue(doc, mat, QTY, part.part)),
    )
    expect(shares.reduce((sum, each) => sum + each, 0)).toBeCloseTo(6, 6)
    expect(Math.max(...shares)).toBeCloseTo(3.6, 3)

    const piers = takeoffObject(
      doc,
      'measure-count',
      'pier',
      {
        points: [
          { x: 10, y: 50 },
          { x: 20, y: 50 },
          { x: 30, y: 50 },
        ],
      } as never,
      { [FIELD]: [{ id: 'one', values: { [REPEAT_FIELD_ID]: 6, w: FT, h: FT } }] },
    )
    expect(numberOf(fieldValue(doc, piers, QTY, { pointIndex: 0 }))).toBeCloseTo(2, 6)
  })

  it('test case 30: a seam-linked Linear of 60’ and 40’ holds one table, each piece its share', () => {
    const doc = docOf()
    const first = band(doc, {}, 60, 50)
    const second = band(doc, {}, 40, 80)
    first.seamItemId = 'item'
    second.seamItemId = 'item'
    expect(numberOf(fieldValue(doc, first, total('area'))) / SF).toBeCloseTo(58.88, 2)
    expect(numberOf(fieldValue(doc, second, total('area'))) / SF).toBeCloseTo(39.26, 2)
    expect(realFormulas(doc, first)['Row opening area'] / SF).toBeCloseTo(58.88, 2)
    expect(realFormulas(doc, second)['Row opening area'] / SF).toBeCloseTo(39.26, 2)
    expect(numberOf(fieldValue(doc, first, QTY))).toBeCloseTo(3.6, 6)
  })
})

describe('6. what an assembly reads (OP34)', () => {
  it('the two read-only fields read as any field does, in both engines', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(numberOf(fieldValue(doc, wall, 'row-area')) / SF).toBeCloseTo(98.14, 2)
    expect(numberOf(fieldValue(doc, wall, 'row-buck')) / FT).toBeCloseTo(89.28, 2)
    expect(realFormulas(doc, wall)['Row buck length'] / FT).toBeCloseTo(89.28, 2)
  })
})

describe('7. a blank in a row reads 0 (OP40)', () => {
  it('test case 32: the Round row with H blank', () => {
    const doc = docOf()
    const wall = band(doc)
    const round = { row: { fieldId: FIELD, rowId: 'r-round' } }
    expect(numberOf(fieldValue(doc, wall, 'area', round)) / SF).toBeCloseTo(Math.PI, 6)
    expect(fieldValue(doc, wall, 'h', round).value).toBeNull()
  })

  it('test case 33: a Door row with H blank: Area 0, Buck 3 LF, the Volume stays a number', () => {
    const doc = docOf()
    const wall = band(doc, {
      [FIELD]: [{ id: 'one', values: { type: 'Door', w: 3 * FT } }],
    })
    const part = { row: { fieldId: FIELD, rowId: 'one' } }
    const area = fieldValue(doc, wall, 'area', part)
    expect(area.value).toBe(0)
    expect(area.error).toBeUndefined()
    expect(numberOf(fieldValue(doc, wall, 'buck', part)) / FT).toBeCloseTo(3, 6)
    expect(numberOf(fieldValue(doc, wall, 'volume-field')) / CF).toBeCloseTo(1000, 6)
    expect(realFormulas(doc, wall)['Row buck length'] / FT).toBeCloseTo(3, 6)
  })

  it('a row with nothing in it counts for nothing, and a blank choice reads as no choice', () => {
    const doc = docOf()
    const wall = band(doc, { [FIELD]: [{ id: 'empty', values: {} }] })
    expect(fieldValue(doc, wall, QTY).value).toBe(1)
    expect(fieldValue(doc, wall, total('area')).value).toBe(0)
    expect(fieldValue(doc, wall, total('buck')).value).toBe(0)
  })

  it('a blank read from the object stays blank (WB77), with ordinary fields unchanged', () => {
    const doc = docOf()
    const wall = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), {
      height: 10 * FT,
      [FIELD]: structuredClone([...THREE_ROWS]),
    })
    const part = { row: { fieldId: FIELD, rowId: 'r-door' } }
    expect(fieldValue(doc, wall, 'volume', part).value).toBeNull()
    expect(fieldValue(doc, wall, total('volume')).value).toBeNull()
    expect(fieldValue(doc, wall, total('volume')).error).toBeUndefined()
    // Area reads no object name, so it still adds up.
    expect(numberOf(fieldValue(doc, wall, total('area'))) / SF).toBeCloseTo(98.14, 2)
    // An ordinary field's formula with a blank in it stays without a value.
    expect(fieldValue(doc, wall, 'volume-field').value).toBeNull()
  })
})

describe('8. quantity and filters (OP41, OP42)', () => {
  const countFields = (text: string): PdfField[] => [
    {
      id: 'filtered',
      name: 'Filtered',
      kind: 'number',
      order: 40,
      default: { kind: 'formula', text },
    },
  ]

  it('test case 34: [Field · Qty] with and without | Type = Door: 6 and 3', () => {
    const doc = docOf(...countFields('[Opening sizes · Qty | Type = Door]'))
    const wall = band(doc)
    expect(fieldValue(doc, wall, QTY).value).toBe(6)
    expect(fieldValue(doc, wall, 'filtered').value).toBe(3)
    expect(realFormulas(doc, wall).Filtered).toBe(3)
  })

  it('test case 35: a filter reads the row’s Type, never the object’s', () => {
    const doc = docOf(
      {
        id: 'object-type',
        name: 'Type',
        kind: 'choice',
        order: 41,
        choices: [{ id: 'w', name: 'Window' }],
      },
      ...countFields('[Opening sizes · Area | Type = Door]'),
    )
    const wall = band(doc, { 'object-type': 'Window' })
    expect(numberOf(fieldValue(doc, wall, 'filtered')) / SF).toBeCloseTo(63, 6)
    expect(realFormulas(doc, wall).Filtered / SF).toBeCloseTo(63, 6)
  })

  it('reads either of several values and (No value), the Totals’ syntax', () => {
    const doc = docOf(...countFields('[Opening sizes · Qty | Type = Door, Window]'))
    const wall = band(doc)
    expect(fieldValue(doc, wall, 'filtered').value).toBe(5)
    const blank = docOf(...countFields('[Opening sizes · Qty | Type = (No value)]'))
    expect(fieldValue(blank, band(blank), 'filtered').value).toBe(1)
  })

  it('a filter on no variable of the field, or on no choice, is a problem', () => {
    const doc = docOf(...countFields('[Opening sizes · Area | Family = Walls]'))
    const read = fieldValue(doc, band(doc), 'filtered')
    expect(read.value).toBeNull()
    expect(read.error).toContain('no variable Family')
    const on = docOf(...countFields('[Opening sizes · Area | W = 3]'))
    expect(fieldValue(on, band(on), 'filtered').error).toContain('reads a choice')
  })

  it('a filtered total takes a part’s share, as the whole one does', () => {
    const doc = docOf(...countFields('[Opening sizes · Qty | Type = Door]'))
    zonesCutAt(doc, 60)
    const wall = band(doc)
    const [a, b] = fieldSplit(doc, wall, ['phase'])
    const sum =
      numberOf(fieldValue(doc, wall, 'filtered', a.part)) +
      numberOf(fieldValue(doc, wall, 'filtered', b.part))
    expect(sum).toBeCloseTo(3, 6)
  })
})

describe('9. a share where values differ', () => {
  /** A Linear of 60' at 12" and 40' at 16" by its segments' values. */
  function segmented(doc: PdfDocument) {
    const at = (60 * FT) / 100
    const end = (100 * FT) / 100
    return takeoffObject(
      doc,
      'measure-polylength',
      'band',
      {
        points: [
          { x: 0, y: 50, segment: { id: 'a', fields: { thickness: 12 * IN } } },
          { x: at, y: 50, segment: { id: 'b', fields: { thickness: 16 * IN } } },
          { x: end, y: 50 },
        ],
      },
      { height: 10 * FT, [FIELD]: structuredClone([...THREE_ROWS]) },
    )
  }

  it('test case 36: each piece reads its own Thickness: Volume 58.88 and 52.34 CF', () => {
    const doc = docOf()
    const line = segmented(doc)
    const parts = fieldSplit(doc, line, [])
    expect(parts).toHaveLength(2)
    const read = (id: string) =>
      parts.map(
        (part) => numberOf(fieldValue(doc, line, id, part.part)) / (id === total('area') ? SF : CF),
      )
    const [areaA, areaB] = read(total('area'))
    const [volumeA, volumeB] = read(total('volume'))
    expect(areaA).toBeCloseTo(58.88, 2)
    expect(areaB).toBeCloseTo(39.26, 2)
    expect(volumeA).toBeCloseTo(58.88, 2)
    expect(volumeB).toBeCloseTo(52.34, 2)
  })

  it('the quantities of each piece say the same', () => {
    const doc = docOf()
    const line = segmented(doc)
    const [a, b] = countItemPieces(line)
    expect(realFormulas(doc, a)['Row opening area'] / SF).toBeCloseTo(58.88, 2)
    expect(realFormulas(doc, b)['Row opening area'] / SF).toBeCloseTo(39.26, 2)
    const volume = (piece: PdfMarkup) =>
      measuredQuantities(doc, piece as PdfMeasurementMarkup).quantities!.volumeMm3!
    // Each piece's own: length × thickness × height less its share of the rows at its own thickness.
    expect(volume(a) / CF).toBeCloseTo(600 - 58.885, 2)
    expect(volume(b) / CF).toBeCloseTo((40 * 16 * 10) / 12 - 52.342, 2)
    const whole = wholeMeasureValue(doc, line as PdfMeasurementMarkup)
    expect(whole.quantities!.volumeMm3!).toBeCloseTo(volume(a) + volume(b), 3)
  })
})

describe('10. loops and two tables', () => {
  const second: PdfField = {
    id: 'cutouts',
    name: 'Cutouts',
    kind: 'rows',
    order: 11,
    variables: [
      { id: 'c-w', name: 'W', kind: 'length', showInRow: true },
      {
        id: 'c-area',
        name: 'Area',
        kind: 'number',
        quantity: 'area',
        readOnly: true,
        total: true,
        default: { kind: 'formula', text: '[W] * [W]' },
      },
    ],
  }

  it('test case 39: each total reads alone, and a row reads its own field’s variables', () => {
    const doc = docOf(second)
    const wall = band(doc, {
      cutouts: [{ id: 'c', values: { 'c-w': 2 * FT, [REPEAT_FIELD_ID]: 2 } }],
    })
    expect(numberOf(fieldValue(doc, wall, total('area'))) / SF).toBeCloseTo(98.1416, 3)
    expect(numberOf(fieldValue(doc, wall, total('c-area', 'cutouts'))) / SF).toBeCloseTo(8, 6)
    expect(
      numberOf(fieldValue(doc, wall, 'c-area', { row: { fieldId: 'cutouts', rowId: 'c' } })) / SF,
    ).toBeCloseTo(4, 6)
  })

  it('test case 40: a variable reading a field that reads its total is a named cycle, no hang', () => {
    const looped = structuredClone(OPENING_SIZES)
    looped.variables!.find((entry) => entry.id === 'volume')!.default = {
      kind: 'formula',
      text: '[Area] * [Depth round]',
    }
    const fields: PdfField[] = [
      ...OBJECT_FIELDS.filter((field) => field.id !== 'volume-field'),
      looped,
      {
        id: 'depth-round',
        name: 'Depth round',
        kind: 'number',
        order: 50,
        default: { kind: 'formula', text: '[Opening sizes · Volume] + 1' },
      },
    ]
    const doc = rowsDocument(fields)
    const wall = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), {
      ...BAND,
      [FIELD]: structuredClone([...THREE_ROWS]),
    })
    const field = fieldValue(doc, wall, 'depth-round')
    expect(field.value).toBeNull()
    expect(field.error).toContain('Depth round')
    expect(field.error).toContain('Opening sizes · Volume')
    const row = fieldValue(doc, wall, 'volume', { row: { fieldId: FIELD, rowId: 'r-door' } })
    expect(row.value).toBeNull()
    expect(row.error).toContain('Opening sizes · Volume')
    expect(fieldValue(doc, wall, total('volume')).error).toBeTruthy()
    // The other engine reads nothing there, and stops.
    expect(realFormulas(doc, wall)['Depth round']).toBeUndefined()
  })
})

describe('11. other trades, as data only (OP2)', () => {
  it('test case 37: CMU: Deducted 95 SF, net wall 905 SF, Lintel 23.67 LF', () => {
    const cmu: PdfField = {
      id: 'cmu',
      name: 'CMU openings',
      kind: 'rows',
      order: 10,
      variables: [
        { id: 'w', name: 'W', kind: 'length', showInRow: true },
        { id: 'h', name: 'H', kind: 'length', showInRow: true },
        {
          id: 'deducted',
          name: 'Deducted',
          kind: 'number',
          quantity: 'area',
          readOnly: true,
          total: true,
          default: { kind: 'formula', text: 'if([W] * [H] > 4 sf, [W] * [H], 0)' },
        },
        {
          id: 'lintel',
          name: 'Lintel',
          kind: 'number',
          quantity: 'length',
          readOnly: true,
          total: true,
          default: { kind: 'formula', text: 'if([W] * [H] > 4 sf, [W] + 2 * [Bearing], 0)' },
        },
      ],
    }
    const doc = rowsDocument([
      { id: 'height', name: 'Height', kind: 'length', order: 0 },
      { id: 'bearing', name: 'Bearing', kind: 'length', order: 1 },
      {
        id: 'net',
        name: 'Net wall',
        kind: 'number',
        quantity: 'area',
        order: 2,
        default: { kind: 'formula', text: '[Length] * [Height] - [CMU openings · Deducted]' },
      },
      cmu,
    ])
    const wall = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), {
      height: 10 * FT,
      bearing: 8 * IN,
      cmu: [
        { id: 'a', values: { [REPEAT_FIELD_ID]: 3, w: 3 * FT, h: 7 * FT } },
        { id: 'b', values: { [REPEAT_FIELD_ID]: 2, w: 4 * FT, h: 4 * FT } },
        { id: 'c', values: { [REPEAT_FIELD_ID]: 5, w: 1.5 * FT, h: 1.5 * FT } },
      ],
    })
    expect(numberOf(fieldValue(doc, wall, rowsTotalFieldId('cmu', 'deducted'))) / SF).toBeCloseTo(
      95,
      6,
    )
    expect(numberOf(fieldValue(doc, wall, 'net')) / SF).toBeCloseTo(905, 6)
    expect(numberOf(fieldValue(doc, wall, rowsTotalFieldId('cmu', 'lintel'))) / FT).toBeCloseTo(
      23.67,
      2,
    )
    expect(realFormulas(doc, wall)['Net wall'] / SF).toBeCloseTo(905, 6)
  })

  it('test case 38: a bar list: 417.20 and 404.81 lb, 822.01 lb, by share at 60’ and 40’', () => {
    const bars: PdfField = {
      id: 'bars',
      name: 'Bar list',
      kind: 'rows',
      order: 10,
      variables: [
        {
          id: 'size',
          name: 'Size',
          kind: 'choice',
          showInRow: true,
          choices: [
            { id: 'n5', name: '#5', brings: { 'unit-weight': 1.043 } },
            { id: 'n4', name: '#4', brings: { 'unit-weight': 0.668 } },
          ],
        },
        { id: 'unit-weight', name: 'Unit weight', kind: 'number', unit: 'lb/ft' },
        { id: 'spacing', name: 'Spacing', kind: 'length', showInRow: true },
        {
          id: 'bar-length',
          name: 'Bar length',
          kind: 'length',
          showInRow: true,
          default: { kind: 'formula', text: '[Length]' },
        },
        {
          id: 'bar-count',
          name: 'Bars',
          kind: 'number',
          readOnly: true,
          default: { kind: 'formula', text: 'if([Spacing] > 0, [Length] / [Spacing] + 1, 1)' },
        },
        {
          id: 'weight',
          name: 'Weight',
          kind: 'number',
          unit: 'lb',
          readOnly: true,
          total: true,
          default: {
            kind: 'formula',
            text: '[Bars] * [Bar length] / 304.8 * [Unit weight]',
          },
        },
      ],
    }
    const doc = rowsDocument([bars, PHASE])
    const footing = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), {
      bars: [
        { id: 'five', values: { [REPEAT_FIELD_ID]: 4, size: '#5' } },
        { id: 'four', values: { size: '#4', spacing: FT, 'bar-length': 6 * FT } },
      ],
    })
    const part = (rowId: string) => ({ row: { fieldId: 'bars', rowId } })
    expect(numberOf(fieldValue(doc, footing, 'bar-count', part('five')))).toBeCloseTo(1, 6)
    expect(numberOf(fieldValue(doc, footing, 'bar-count', part('four')))).toBeCloseTo(101, 6)
    expect(numberOf(fieldValue(doc, footing, 'weight', part('five'))) * 4).toBeCloseTo(417.2, 2)
    expect(numberOf(fieldValue(doc, footing, 'weight', part('four')))).toBeCloseTo(404.808, 3)
    const weight = rowsTotalFieldId('bars', 'weight')
    expect(numberOf(fieldValue(doc, footing, weight))).toBeCloseTo(822.008, 3)
    expect(fieldValueText(doc, weight, 822)).toBe('822 lb')

    zonesCutAt(doc, 60)
    const shares = fieldSplit(doc, footing, ['phase']).map((entry) =>
      numberOf(fieldValue(doc, footing, weight, entry.part)),
    )
    // A row's [Length] is the whole object's in either part, so 101 bars stay 101 (OP11).
    expect(Math.max(...shares)).toBeCloseTo(493.2048, 3)
    expect(Math.min(...shares)).toBeCloseTo(328.8032, 3)
  })

  it('test case 7: a company’s Arch with a typed area and perimeter', () => {
    const company = structuredClone(OPENING_SIZES)
    company
      .variables!.find((entry) => entry.id === 'shape')!
      .choices!.push({ id: 'arch', name: 'Arch' })
    company.variables!.push(
      { id: 'typed-area', name: 'Typed area', kind: 'number', quantity: 'area', showInRow: true },
      { id: 'typed-perim', name: 'Typed perimeter', kind: 'length', showInRow: true },
    )
    const area = company.variables!.find((entry) => entry.id === 'area')!
    area.default = {
      kind: 'formula',
      text: 'if([Shape] = "Arch", [Typed area], if([Shape] = "Round", pi * [W] * [W] / 4, [W] * [H]))',
    }
    company.variables!.find((entry) => entry.id === 'buck')!.default = {
      kind: 'formula',
      text: 'if([Shape] = "Arch", [Typed perimeter], [W sides] * [W] + [H sides] * [H])',
    }
    const doc = rowsDocument([...OBJECT_FIELDS, company])
    const wall = band(doc, {
      [FIELD]: [
        {
          id: 'arch',
          values: {
            [REPEAT_FIELD_ID]: 2,
            shape: 'Arch',
            'typed-area': 20 * SF,
            'typed-perim': 18 * FT,
          },
        },
      ],
    })
    expect(numberOf(fieldValue(doc, wall, total('area'))) / SF).toBeCloseTo(40, 6)
    expect(numberOf(fieldValue(doc, wall, total('buck'))) / FT).toBeCloseTo(36, 6)
  })

  it('test case 6: an 8" slab, 12 round × 2’-0"', () => {
    const doc = docOf()
    const slab = takeoffObject(
      doc,
      'measure-area',
      'mat',
      { loops: [rectangleLoop(50, 50)] },
      {
        thickness: 8 * IN,
        [FIELD]: [{ id: 'r', values: { [REPEAT_FIELD_ID]: 12, shape: 'Round', w: 2 * FT } }],
      },
    )
    expect(numberOf(fieldValue(doc, slab, total('area'))) / SF).toBeCloseTo(37.7, 2)
    expect(numberOf(fieldValue(doc, slab, total('volume'))) / CF).toBeCloseTo(25.13, 2)
    expect(numberOf(fieldValue(doc, slab, total('buck'))) / FT).toBeCloseTo(75.4, 2)
  })

  it('test case 20: Flooring: 1,112 SF and Trim 108 LF, with no term of its own', () => {
    const cutouts: PdfField = {
      id: 'cutouts',
      name: 'Cutouts',
      kind: 'rows',
      order: 0,
      variables: [
        { id: 'w', name: 'W', kind: 'length', showInRow: true },
        { id: 'l', name: 'L', kind: 'length', showInRow: true },
        {
          id: 'area',
          name: 'Area',
          kind: 'number',
          quantity: 'area',
          total: true,
          readOnly: true,
          default: { kind: 'formula', text: '[W] * [L]' },
        },
        {
          id: 'trim',
          name: 'Trim',
          kind: 'number',
          quantity: 'length',
          total: true,
          readOnly: true,
          default: { kind: 'formula', text: '2 * [W] + 2 * [L]' },
        },
      ],
    }
    const doc = rowsDocument([
      cutouts,
      {
        id: 'floor',
        name: 'Floor',
        kind: 'number',
        quantity: 'area',
        order: 1,
        default: { kind: 'formula', text: '[Area] - [Cutouts · Area]' },
      },
    ])
    const room = takeoffObject(
      doc,
      'measure-area',
      'mat',
      { loops: [rectangleLoop(40, 30)] },
      {
        cutouts: [
          { id: 'a', values: { [REPEAT_FIELD_ID]: 10, w: 2 * FT, l: 2 * FT } },
          { id: 'b', values: { w: 8 * FT, l: 6 * FT } },
        ],
      },
    )
    expect(numberOf(fieldValue(doc, room, 'floor')) / SF).toBeCloseTo(1112, 6)
    expect(numberOf(fieldValue(doc, room, rowsTotalFieldId('cutouts', 'trim'))) / FT).toBeCloseTo(
      108,
      6,
    )
  })
})

describe('reading a table: cells, origin, display (OP24, OP43)', () => {
  it('test case 41: a shown column with Total on reads value × Qty; a formula, the row’s own', () => {
    const doc = docOf()
    const wall = band(doc)
    const read = readFieldRows(doc, wall, FIELD)!
    const cell = fieldRowCell(read, 'r-door', 'area')!
    expect((cell.shown as number) / SF).toBeCloseTo(63, 6)
    expect((cell.value as number) / SF).toBeCloseTo(21, 6)
    // Total off: the row's own value.
    expect(fieldRowCell(read, 'r-door', 'w')!.shown).toBe(3 * FT)
    expect(rowCellShownValue({ kind: 'number', total: true }, 21, 3)).toBe(63)
    expect(rowCellShownValue({ kind: 'number' }, 21, 3)).toBe(21)
    expect(rowCellShownValue({ kind: 'choice', total: true }, 'Door', 3)).toBe('Door')
  })

  it('says typed, brought and default, muted and overtyped (test cases 3 and 8)', () => {
    const doc = docOf()
    const wall = band(doc, {
      [FIELD]: [
        { id: 'over', values: { type: 'Door', w: 3 * FT, h: 7 * FT, 'w-sides': 2 } },
        { id: 'd1', values: { type: 'D1', w: 5 * FT } },
      ],
    })
    const read = readFieldRows(doc, wall, FIELD)!
    const over = fieldRowCell(read, 'over', 'w-sides')!
    expect(over).toMatchObject({ value: 2, origin: 'typed', muted: false, overtyped: true })
    expect(over.below).toEqual({ value: 1, origin: 'brought' })
    expect(fieldRowCell(read, 'over', 'h-sides')).toMatchObject({
      value: 2,
      origin: 'brought',
      muted: true,
      overtyped: false,
      broughtBy: { variableId: 'type', choice: 'Door' },
    })
    expect(fieldRowCell(read, 'over', 'shape')).toMatchObject({
      value: 'Rect',
      origin: 'default',
      muted: true,
    })
    // Test case 8: typed W wins; H and the sides stay D1's.
    expect(fieldRowCell(read, 'd1', 'w')).toMatchObject({ value: 5 * FT, overtyped: true })
    expect(fieldRowCell(read, 'd1', 'w')!.below).toEqual({ value: 3 * FT, origin: 'brought' })
    expect(fieldRowCell(read, 'd1', 'h')).toMatchObject({ value: 7 * FT, origin: 'brought' })
    expect(fieldRowCell(read, 'd1', 'w-sides')).toMatchObject({ value: 1, origin: 'brought' })
  })

  it('test case 3: W sides overtyped to 2: Buck 98.28 LF; cleared, back to 89.28', () => {
    const doc = docOf()
    const rows = structuredClone([...THREE_ROWS]) as PdfFieldRow[]
    rows[0].values['w-sides'] = 2
    const over = band(doc, { [FIELD]: rows })
    expect(numberOf(fieldValue(doc, over, total('buck'))) / FT).toBeCloseTo(98.28, 2)
    delete rows[0].values['w-sides']
    const cleared = band(doc, { [FIELD]: rows })
    expect(numberOf(fieldValue(doc, cleared, total('buck'))) / FT).toBeCloseTo(89.28, 2)
  })

  it('gives the table’s totals, the part’s, Qty first', () => {
    const doc = docOf()
    zonesCutAt(doc, 60)
    const wall = band(doc)
    const [part] = fieldSplit(doc, wall, ['phase'])
    const read = readFieldRows(doc, wall, FIELD, part.part)!
    expect(read.totals.map((entry) => entry.name)).toEqual([
      'Opening sizes · Qty',
      'Opening sizes · Area',
      'Opening sizes · Buck',
      'Opening sizes · Volume',
    ])
    expect(read.totals[0].value).toBeCloseTo(part.share * 6, 6)
  })

  it('a formula reads in a row through fieldFormulaValue', () => {
    const doc = docOf()
    const wall = band(doc)
    const held = fieldFormulaValue(doc, wall, 'note', '[W] * 2', {
      row: { fieldId: FIELD, rowId: 'r-door' },
    })
    expect(held.value).toBeCloseTo(6 * FT, 6)
  })

  it('reads a selection as one table or Mixed', () => {
    const doc = docOf()
    const one = band(doc)
    const two = band(doc)
    const three = band(doc, { [FIELD]: [] })
    expect(mixedFieldRows(doc, [one, two], FIELD)).toMatchObject({ mixed: false })
    expect(mixedFieldRows(doc, [one, three], FIELD)).toEqual({ mixed: true })
  })
})

describe('the origin chain (OP14, OP33)', () => {
  it('test case 9: the object’s rows replace the condition’s whole set', () => {
    const doc = docOf()
    const band = doc.records.measurementTypes.find((type) => type.id === 'band')!
    band.fieldDefaults = {
      [FIELD]: { kind: 'constant', value: [{ id: 'd', values: { w: 3 * FT, h: 7 * FT } }] },
    }
    const wall = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), {
      ...BAND,
      [FIELD]: [{ id: 'own', values: { w: FT, h: FT } }],
    })
    expect(numberOf(fieldValue(doc, wall, total('area'))) / SF).toBeCloseTo(1, 6)
    expect(fieldValue(doc, wall, QTY).value).toBe(1)
  })

  it('test case 26: a condition’s default row, on an object with none of its own', () => {
    const doc = docOf()
    const type = doc.records.measurementTypes.find((entry) => entry.id === 'band')!
    type.fieldDefaults = {
      [FIELD]: { kind: 'constant', value: [{ id: 'd', values: { w: 3 * FT, h: 7 * FT } }] },
    }
    const wall = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), BAND)
    expect(numberOf(fieldValue(doc, wall, total('area'))) / SF).toBeCloseTo(21, 6)
    expect(numberOf(fieldValue(doc, wall, total('buck'))) / FT).toBeCloseTo(20, 6)
    expect(numberOf(fieldValue(doc, wall, 'volume-field')) / CF).toBeCloseTo(979, 6)
    const read = readFieldRows(doc, wall, FIELD)!
    expect(read).toMatchObject({ origin: 'condition', inherited: true })
    // The other engine reads the same inheritance.
    expect(realFormulas(doc, wall)['Row opening area'] / SF).toBeCloseTo(21, 6)
  })

  it('object, condition, family, field, each below the next; an empty list is its own', () => {
    const doc = docOf()
    const field = doc.records.fields!.find((entry) => entry.id === FIELD)!
    const row = (id: string): PdfFieldRow[] => [{ id, values: { w: FT, h: FT } }]
    field.default = { kind: 'constant', value: row('from-field') }
    const wall = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), BAND)
    const held = () => fieldValue(doc, wall, FIELD)
    expect(held()).toMatchObject({ origin: 'default' })
    doc.records.takeoffFolders[0].family = {
      fieldDefaults: { [FIELD]: { kind: 'constant', value: row('from-family') } },
    }
    expect(held()).toMatchObject({ origin: 'family' })
    const type = doc.records.measurementTypes.find((entry) => entry.id === 'band')!
    type.fieldDefaults = { [FIELD]: { kind: 'constant', value: [] } }
    expect(held()).toMatchObject({ origin: 'condition', value: [] })
    expect(fieldValue(doc, wall, QTY).value).toBe(0)
    Object.assign(wall, { fields: { ...BAND, [FIELD]: row('own') } })
    expect(held()).toMatchObject({ origin: 'hand' })
    expect(isFieldRowsValue(held().value)).toBe(true)
  })

  it('never reads rows from a zone, a count’s item, an edge or a segment', () => {
    const doc = docOf()
    const rows = [{ id: 'z', values: { w: FT, h: FT } }]
    const pier = takeoffObject(doc, 'measure-count', 'pier', {
      points: [{ x: 10, y: 50 }],
      itemGroupIds: ['g'],
      itemGroups: [{ id: 'g', fields: { [FIELD]: rows } }],
    } as never)
    expect(fieldValue(doc, pier, FIELD, { pointIndex: 0 }).origin).toBeNull()
    const wall = takeoffObject(doc, 'measure-polylength', 'band', {
      points: [
        { x: 0, y: 50, fields: { [FIELD]: rows } },
        { x: 100, y: 50 },
      ],
    })
    expect(fieldValue(doc, wall, FIELD, { edge: { chain: 0, segment: 0 } }).origin).toBeNull()
  })
})
