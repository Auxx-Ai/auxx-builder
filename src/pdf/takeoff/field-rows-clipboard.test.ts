/**
 * Copying a table: text both ways, by columns' names; which rows a paste takes; test case 25.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { DisplayPreferences } from '../../units/display'
import { rowsVariablesOf } from '../model/rows-field'
import { REPEAT_FIELD_ID, type PdfField, type PdfFieldRow } from '../model/field'
import { readFieldRows } from './field-rows'
import {
  fieldRowsText,
  type HeldFieldRows,
  heldFieldRows,
  holdFieldRows,
  NO_ROWS_ON_CLIPBOARD,
  notARowsTableMessage,
  parseFieldRowsText,
  rowsPastedText,
  rowsPasteQuestion,
  rowsPasteSource,
  subscribeHeldFieldRows,
} from './field-rows-clipboard'
import {
  FT,
  IN,
  OBJECT_FIELDS,
  OPENING_SIZES,
  rowsDocument,
  straightLine,
  takeoffObject,
  THREE_ROWS,
} from './field-rows-test-fixtures'

const LENGTH: DisplayPreferences = { displayUnits: 'imperial', imperialDenominator: 16 }
const FIELD = OPENING_SIZES.id

/** Values with their lengths to a thousandth of a millimetre: text holds no more. */
const near = (values: Readonly<Record<string, unknown>> | false | undefined) =>
  values &&
  Object.fromEntries(
    Object.entries(values).map(([id, value]) => [
      id,
      typeof value === 'number' ? Number(value.toFixed(3)) : value,
    ]),
  )

const counter = () => {
  let n = 0
  return () => `new-${++n}`
}

/** The text of the plan's three rows, as Copy makes it. */
function textOfThreeRows(): string {
  const doc = rowsDocument([...OBJECT_FIELDS, OPENING_SIZES])
  const wall = takeoffObject(doc, 'measure-polylength', 'band', straightLine(100), {
    thickness: 12 * IN,
    height: 10 * FT,
    [FIELD]: structuredClone([...THREE_ROWS]),
  })
  const read = readFieldRows(doc, wall, FIELD)!
  return fieldRowsText(
    OPENING_SIZES,
    read.rows.map(({ row, qty, cells }) => ({
      row,
      qty,
      cells: Object.fromEntries(
        Object.entries(cells).map(([id, cell]) => [
          id,
          { value: cell.value, ...(cell.formula !== undefined ? { formula: true } : {}) },
        ]),
      ),
    })),
    LENGTH,
  )
}

describe('the text of a table (OP31)', () => {
  it('has a line of names, then Qty and each variable that takes a value', () => {
    const lines = textOfThreeRows().split('\n')
    expect(lines[0].split('\t')).toEqual([
      'Qty',
      'Type',
      'Shape',
      'W',
      'H',
      'W sides',
      'H sides',
      'Note',
    ])
    // Read-only variables are formulas, and stay out.
    expect(lines[0]).not.toContain('Area')
    const door = lines[1].split('\t')
    expect(door.slice(0, 3)).toEqual(['3', 'Door', 'Rect'])
    // What the Type brings goes out, as the row reads.
    expect(door.slice(5, 7)).toEqual(['1', '2'])
    expect(lines).toHaveLength(4)
  })

  it('test case 25: to a spreadsheet and back holds the same rows, by column name', () => {
    const parsed = parseFieldRowsText(OPENING_SIZES, textOfThreeRows(), LENGTH, counter())!
    expect(parsed.ignored).toEqual([])
    expect(parsed.skipped).toBe(0)
    expect(parsed.rows.map((row) => near(row.values))).toEqual(
      THREE_ROWS.map((row) => near(row.values)),
    )
    // Each a new row.
    expect(parsed.rows.map((row) => row.id)).toEqual(['new-1', 'new-2', 'new-3'])
  })

  it('matches columns in any order and case, and names what it leaves out', () => {
    const text = ['h\tMark\tw\tqty\tAREA', `7'-0"\tD-101\t3'-0"\t2\t21`].join('\r\n')
    const parsed = parseFieldRowsText(OPENING_SIZES, text, LENGTH, counter())!
    expect(near(parsed.rows[0].values)).toEqual(
      near({ h: 7 * FT, w: 3 * FT, [REPEAT_FIELD_ID]: 2 }),
    )
    expect(parsed.matched).toEqual(['h', 'w', 'qty'])
    // A read-only column takes no value.
    expect(parsed.ignored).toEqual(['Mark', 'AREA'])
  })

  it('reads a spreadsheet’s quoted cell', () => {
    const text = ['W\tH', `"3'-0"""\t"7'-0"""`].join('\n')
    const parsed = parseFieldRowsText(OPENING_SIZES, text, LENGTH, counter())!
    expect(near(parsed.rows[0].values)).toEqual(near({ w: 3 * FT, h: 7 * FT }))
  })

  it('counts a cell that does not fit, and keeps the rest of its row', () => {
    const text = ['Qty\tW\tType', `two\twide\tDoor`, `1.5\t3'\tGarage`].join('\n')
    const parsed = parseFieldRowsText(OPENING_SIZES, text, LENGTH, counter())!
    expect(parsed.skipped).toBe(4)
    expect(parsed.rows[0].values).toEqual({ type: 'Door' })
    expect(near(parsed.rows[1].values)).toEqual(near({ w: 3 * FT }))
  })

  it('a value equal to what the row reads anyway is not typed; another stays', () => {
    const text = ['Type\tW sides\tH sides', 'Door\t1\t3'].join('\n')
    const parsed = parseFieldRowsText(OPENING_SIZES, text, LENGTH, counter())!
    expect(parsed.rows[0].values).toEqual({ type: 'Door', 'h-sides': 3 })
  })

  it('is no table with one line or no known column', () => {
    expect(parseFieldRowsText(OPENING_SIZES, 'Qty\tW', LENGTH, counter())).toBeNull()
    expect(parseFieldRowsText(OPENING_SIZES, 'a\tb\n1\t2', LENGTH, counter())).toBeNull()
    expect(parseFieldRowsText(OPENING_SIZES, 'hello there', LENGTH, counter())).toBeNull()
  })

  it('a cell cannot break its line', () => {
    const field: PdfField = {
      ...OPENING_SIZES,
      variables: [{ id: 'v', name: 'V', kind: 'choice', choices: [{ id: 'a', name: 'a\tb' }] }],
    }
    const row: PdfFieldRow = { id: 'r', values: { v: 'a\tb' } }
    const text = fieldRowsText(field, [{ row, qty: 1, cells: { v: { value: 'a\tb' } } }], LENGTH)
    expect(text.split('\n')[1]).toBe('1\ta b')
  })
})

describe('which rows a paste takes (OP28, OP31)', () => {
  const rows: readonly PdfFieldRow[] = [{ id: 'one', values: { w: 3 * FT, h: 7 * FT } }]
  const held = (over: Partial<HeldFieldRows> = {}): HeldFieldRows => ({
    fieldId: FIELD,
    fieldName: OPENING_SIZES.name,
    from: 'Band',
    rows,
    text: 'W\tH\n3\'-0"\t7\'-0"',
    ...over,
  })
  const source = (
    input: { held: HeldFieldRows | null; text: string | null; fallBackToHeld?: boolean },
    field: PdfField = OPENING_SIZES,
  ) => rowsPasteSource({ field, length: LENGTH, newId: counter(), ...input })

  it('takes the held rows exactly with its own text, no text or an unread clipboard', () => {
    for (const text of [held().text, '', null]) {
      const taken = source({ held: held(), text })
      expect(taken.ok && taken.rows.map((row) => row.values)).toEqual([rows[0].values])
      expect(taken.ok && taken.from).toBe('Band')
    }
  })

  it('takes nothing with nothing held and no text', () => {
    expect(source({ held: null, text: null })).toEqual({
      ok: false,
      reason: NO_ROWS_ON_CLIPBOARD,
    })
  })

  it('the newest copy wins: a table copied since is read by its names', () => {
    const taken = source({ held: held(), text: "W\tQty\n4'\t2" })
    expect(near(taken.ok && taken.rows[0].values)).toEqual(
      near({ w: 4 * FT, [REPEAT_FIELD_ID]: 2 }),
    )
    expect(taken.ok && taken.from).toBeNull()
  })

  it('other text takes nothing by key, and falls back to the held rows by button', () => {
    expect(source({ held: held(), text: 'hello' }).ok).toBe(false)
    expect(source({ held: held(), text: 'hello', fallBackToHeld: true }).ok).toBe(true)
  })

  it('says why a table with no known column takes nothing', () => {
    expect(source({ held: null, text: 'a\tb\n1\t2' })).toEqual({
      ok: false,
      reason: notARowsTableMessage(OPENING_SIZES.name),
    })
  })

  it('rows of another field go by their columns’ names, and are refused with none', () => {
    const cutouts: PdfField = {
      ...OPENING_SIZES,
      id: 'cutouts',
      name: 'Cutouts',
      variables: rowsVariablesOf(OPENING_SIZES).filter((variable) => variable.id === 'w'),
    }
    const taken = source({ held: held(), text: null }, cutouts)
    expect(near(taken.ok && taken.rows[0].values)).toEqual(near({ w: 3 * FT }))
    const other: PdfField = {
      ...cutouts,
      variables: [{ id: 'x', name: 'Depth', kind: 'length' }],
    }
    expect(source({ held: held(), text: null }, other)).toEqual({
      ok: false,
      reason: notARowsTableMessage('Cutouts'),
    })
  })

  it('tells what it did and asks in the field’s words', () => {
    expect(rowsPastedText('replace', 3, 1)).toBe('Pasted 3 rows.')
    expect(rowsPastedText('add', 1, 2, ['Left out: Mark.'])).toBe(
      'Added 1 row on 2 objects. Left out: Mark.',
    )
    expect(rowsPasteQuestion({ held: held(), fieldName: 'Any', targets: 2, holding: 1 })).toBe(
      `1 row of ${OPENING_SIZES.name} from Band, onto 2 objects; 1 already holds rows`,
    )
  })
})

describe('the held copy', () => {
  afterEach(() => holdFieldRows(null))

  it('is its own copy, and tells its readers', () => {
    const rows: PdfFieldRow[] = [{ id: 'r', values: { w: 1 } }]
    let told = 0
    const stop = subscribeHeldFieldRows(() => {
      told += 1
    })
    holdFieldRows({ fieldId: 'f', fieldName: 'F', from: 'x', rows, text: 't' })
    rows[0].values.w = 2
    expect(heldFieldRows()?.rows[0].values.w).toBe(1)
    expect(told).toBe(1)
    stop()
    holdFieldRows(null)
    expect(told).toBe(1)
  })
})
