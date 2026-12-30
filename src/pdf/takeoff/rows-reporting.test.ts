/**
 * What reports read of a Rows field: its totals as measures, in a takeoff total's read with its own
 * filters, on labels and in the Markups List's fields, the warning beside hosted objects (test case
 * 12) and the 3D tile's note, through the real resolver and query. Worked by hand: 3 × 3' × 7', 2 ×
 * 4' × 4', 1 round 2': Qty 6, Area 95 + π.
 */
import { describe, expect, it } from 'vitest'
import type { AgentTakeoffTotalsRequest } from '../../agent/core/quantities'
import { checkTakeoff } from '../agent/check-tools'
import { fieldRowsLength } from '../inspector/field-rows'
import { rowsTableOfMarkups } from '../inspector/rows-table'
import { formulaFieldsOf } from '../list/custom-columns'
import { customFormulaTokens } from '../list/custom-formula-tokens'
import { labelBadgeCatalogue, markupRefText } from '../measure/label'
import type { PdfDocument } from '../model/document'
import { defaultMeasurementType } from '../model/measurement-type'
import { REPEAT_FIELD_ID, type PdfFieldValues } from '../model/field'
import { LABEL_KEYS, parseLabelKey } from '../model/label-text'
import type { PdfMarkup } from '../model/markup'
import { ROWS_QTY_VARIABLE_ID, rowsTotalFieldId } from '../model/rows-field'
import { fileSheetQuery } from '../store/file-query'
import { takeoff3dRowsNote } from '../takeoff-3d/rows-note'
import { documentFormat } from './field-values'
import {
  FT,
  IN,
  OBJECT_FIELDS,
  OPENING_SIZES,
  rectangleLoop,
  rowsDocument,
  SF,
  straightLine,
  takeoffObject,
  THREE_ROWS,
} from './field-rows-test-fixtures'
import { summedTakeoffMeasures, takeoffMeasures } from './measures'
import { rowsBesideHosted, rowsBesideHostedWords } from './rows-beside-hosted'
import { readTotalInQuery } from './total-reads'

const FIELD = OPENING_SIZES.id
const AREA = 95 * SF + Math.PI * SF
const BAND: PdfFieldValues = { thickness: 12 * IN, height: 10 * FT }

const docOf = (): PdfDocument => rowsDocument([...OBJECT_FIELDS, OPENING_SIZES])

function band(doc: PdfDocument, values: PdfFieldValues = {}, y = 50): PdfMarkup {
  return takeoffObject(doc, 'measure-polylength', 'band', straightLine(100, y), {
    ...BAND,
    [FIELD]: structuredClone([...THREE_ROWS]),
    ...values,
  })
}

const measureOf = (doc: PdfDocument, markup: PdfMarkup, name: string) => {
  const object = fileSheetQuery(doc)
    .objects({ typeIds: ['band'] })
    .find((entry) => entry.markup.id === markup.id)!
  return takeoffMeasures(doc, object).find((entry) => entry.name === name)
}

const read = (
  doc: PdfDocument,
  measure: string,
  filters: AgentTakeoffTotalsRequest['reads'][number]['filters'] = [],
) => readTotalInQuery(doc, fileSheetQuery(doc), { key: 'k', measure, filters })

describe('totals as measures (OP12)', () => {
  it('gives each total by Field · Variable, in what its variable measures', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(measureOf(doc, wall, 'Opening sizes · Qty')).toMatchObject({
      quantity: 'count',
      value: 6,
    })
    const area = measureOf(doc, wall, 'Opening sizes · Area')!
    expect(area.quantity).toBe('area')
    expect(area.value).toBeCloseTo(AREA, 3)
  })

  it('gives none for an object holding no rows, so nothing moves on it', () => {
    const doc = docOf()
    const wall = band(doc, { [FIELD]: [] })
    expect(measureOf(doc, wall, 'Opening sizes · Qty')).toBeUndefined()
  })

  it('multiplies by the object’s Repeat, as a drawn quantity is (OP7, test case 4)', () => {
    const doc = docOf()
    const wall = band(doc, { [REPEAT_FIELD_ID]: 5 })
    expect(measureOf(doc, wall, 'Opening sizes · Qty')?.value).toBeCloseTo(30, 6)
    expect(measureOf(doc, wall, 'Opening sizes · Area')?.value).toBeCloseTo(5 * AREA, 2)
  })

  it('adds up over a condition’s objects, and leaves out those with none', () => {
    const doc = docOf()
    band(doc)
    band(doc, {}, 100)
    band(doc, { [FIELD]: [] }, 150)
    const type = doc.records.measurementTypes.find((entry) => entry.id === 'band')!
    const objects = fileSheetQuery(doc).objects({ typeIds: ['band'] })
    const sums = summedTakeoffMeasures(doc, objects, type)
    expect(sums.find((entry) => entry.name === 'Opening sizes · Qty')?.value).toBe(12)
    expect(sums.find((entry) => entry.name === 'Opening sizes · Area')?.value).toBeCloseTo(
      2 * AREA,
      2,
    )
  })
})

describe('a takeoff total’s read (OP12, OP42)', () => {
  it('adds a total up over the objects', () => {
    const doc = docOf()
    band(doc)
    band(doc, {}, 100)
    expect(read(doc, 'Opening sizes · Qty')).toMatchObject({ value: 12, read: 'field' })
    expect(read(doc, 'Opening sizes · Area').value).toBeCloseTo(2 * AREA, 2)
  })

  it('counts the object’s Repeat once', () => {
    const doc = docOf()
    band(doc, { [REPEAT_FIELD_ID]: 5 })
    expect(read(doc, 'Opening sizes · Area').value).toBeCloseTo(5 * AREA, 2)
  })

  it('takes a filter by the row’s own choice, either of several (test cases 34, 35)', () => {
    const doc = docOf()
    band(doc)
    const type = (...names: string[]) => [
      {
        kind: 'field' as const,
        name: 'Type',
        values: names.map((name) => ({ name })),
      },
    ]
    expect(read(doc, 'Opening sizes · Area', type('Door')).value).toBeCloseTo(63 * SF, 3)
    expect(read(doc, 'Opening sizes · Qty', type('Door')).value).toBe(3)
    expect(read(doc, 'Opening sizes · Qty', type('Door', 'Window')).value).toBe(5)
  })

  it('narrows by a Family as any read does', () => {
    const doc = docOf()
    band(doc)
    const family = (name: string) => [
      { kind: 'family' as const, name: 'Family', values: [{ name }] },
    ]
    expect(read(doc, 'Opening sizes · Qty', family('Walls')).value).toBe(6)
    expect(read(doc, 'Opening sizes · Qty', family('Nowhere')).value).toBeNull()
  })

  it('reads nothing for a variable with Total off, and for one that is gone', () => {
    const doc = docOf()
    band(doc)
    expect(read(doc, 'Opening sizes · W').value).toBeNull()
    expect(read(doc, 'Opening sizes · Nothing').value).toBeNull()
  })
})

describe('labels (OP19)', () => {
  const text = (doc: PdfDocument, wall: PdfMarkup, key: string) =>
    markupRefText(doc, wall, parseLabelKey(key))

  it('writes [Opening sizes · Qty] as a person types it, and by its other keys', () => {
    const doc = docOf()
    const wall = band(doc)
    expect(text(doc, wall, 'Opening sizes · Qty')).toMatch(/^6(\.0+)?$/)
    expect(text(doc, wall, 'list:Opening sizes · Qty')).toMatch(/^6(\.0+)?$/)
    expect(
      text(doc, wall, LABEL_KEYS.field(rowsTotalFieldId(FIELD, ROWS_QTY_VARIABLE_ID))),
    ).toMatch(/^6(\.0+)?$/)
  })

  it('reads the key as valid, and a total in its units', () => {
    expect(parseLabelKey('Opening sizes · Qty').kind).toBe('list')
    const doc = docOf()
    expect(text(doc, band(doc), 'Opening sizes · Area')).toContain('98')
  })

  it('draws nothing for a filtered total, whose number it could not say', () => {
    const doc = docOf()
    expect(text(doc, band(doc), 'Opening sizes · Qty | Type = Door')).toBeNull()
  })

  it('draws nothing for a name that is no Rows field’s', () => {
    const doc = docOf()
    expect(text(doc, band(doc), 'Nothing · Qty')).toBeNull()
  })

  it('offers the totals in the Label field’s picker, and not the list of rows', () => {
    const doc = docOf()
    const type = doc.records.measurementTypes.find((entry) => entry.id === 'band')!
    const names = labelBadgeCatalogue(doc, 'measure-polylength', { type }).map((b) => b.name)
    expect(names).toContain('Opening sizes · Qty')
    expect(names).toContain('Opening sizes · Area')
    expect(names).not.toContain('Opening sizes')
  })
})

describe('the Markups List’s formulas', () => {
  it('reads a total by name, and offers no Rows field by its bare name', () => {
    const doc = docOf()
    const fields = formulaFieldsOf(doc.records)
    expect(fields.map((field) => field.name)).toContain('Opening sizes · Area')
    const tokens = customFormulaTokens({ id: 'c' }, [], fields).map((token) => token.name)
    expect(tokens).toContain('Opening sizes · Area')
    expect(tokens).not.toContain('Opening sizes')
  })
})

describe('rows beside hosted objects (OP17, test case 12)', () => {
  function hosted(doc: PdfDocument) {
    doc.records.measurementTypes.push({
      ...defaultMeasurementType('measure-area'),
      id: 'cutouts',
      name: 'Cutouts',
      folderId: 'walls',
      hostConditionId: 'band',
    })
    return takeoffObject(doc, 'measure-area', 'cutouts', { loops: [rectangleLoop(3, 7)] })
  }

  it('says so, with the data’s names, for the objects holding rows', () => {
    const doc = docOf()
    const wall = band(doc)
    const without = band(doc, { [FIELD]: [] }, 100)
    hosted(doc)
    const found = rowsBesideHosted(doc, doc.records.markups)
    expect(found).toHaveLength(1)
    expect(found[0].markupIds).toEqual([wall.id])
    expect(found[0].markupIds).not.toContain(without.id)
    const words = rowsBesideHostedWords(found[0])
    expect(words).toContain('Cutouts belongs to Band')
    expect(words).toContain('Opening sizes')
    expect(words).toContain('counts twice')
  })

  it('says nothing with no rows, and nothing for a hosted condition with nothing drawn', () => {
    const none = docOf()
    band(none, { [FIELD]: [] })
    hosted(none)
    expect(rowsBesideHosted(none, none.records.markups)).toEqual([])
    const idle = docOf()
    band(idle)
    idle.records.measurementTypes.push({
      ...defaultMeasurementType('measure-area'),
      id: 'cutouts',
      name: 'Cutouts',
      folderId: 'walls',
      hostConditionId: 'band',
    })
    expect(rowsBesideHosted(idle, idle.records.markups)).toEqual([])
  })

  it('shows on the table, a warning and never a refusal', () => {
    const doc = docOf()
    const wall = band(doc)
    hosted(doc)
    const field = doc.records.fields!.find((entry) => entry.id === FIELD)!
    const table = rowsTableOfMarkups(
      doc,
      [wall],
      field,
      fieldRowsLength(doc, { target: { kind: 'markups', ids: [wall.id] } }),
      documentFormat(doc),
    )!
    expect(table.warning).toContain('counts twice')
    expect(table.locked).toBe(false)
    expect(table.rows).toHaveLength(3)
  })

  it('is a finding of check_takeoff', () => {
    const doc = docOf()
    const wall = band(doc)
    hosted(doc)
    const { findings } = checkTakeoff(fileSheetQuery(doc), doc, null, {
      rules: ['rows-beside-hosted'],
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({
      rule: 'rows-beside-hosted',
      severity: 'warning',
      ids: [wall.id],
      conditionId: 'band',
      fieldId: FIELD,
    })
  })
})

describe('the 3D tile’s note (the plan’s Limits)', () => {
  it('says once that a solid stays whole while its Volume is net of rows', () => {
    const doc = docOf()
    const note = takeoff3dRowsNote(doc, [band(doc), band(doc, {}, 100)])!
    expect(note.short).toBe('Rows not drawn')
    expect(note.title).toContain('Opening sizes')
    expect(note.title).toContain('Volume')
  })

  it('reaches the rows through a field Volume reads', () => {
    const doc = rowsDocument([
      OPENING_SIZES,
      { id: 'thickness', name: 'Thickness', kind: 'length', order: 0 },
      {
        id: 'less',
        name: 'Less',
        kind: 'number',
        quantity: 'volume',
        order: 1,
        default: { kind: 'formula', text: '[Opening sizes · Volume]' },
      },
      {
        id: 'volume-field',
        name: 'Volume',
        kind: 'number',
        quantity: 'volume',
        order: 2,
        default: { kind: 'formula', text: '[Length] * [Thickness] - [Less]' },
      },
    ])
    expect(takeoff3dRowsNote(doc, [band(doc)])).not.toBeNull()
  })

  it('says nothing with no rows, or a Volume that does not read them', () => {
    const none = docOf()
    expect(takeoff3dRowsNote(none, [band(none, { [FIELD]: [] })])).toBeNull()
    const gross = rowsDocument([
      OPENING_SIZES,
      {
        id: 'volume-field',
        name: 'Volume',
        kind: 'number',
        quantity: 'volume',
        order: 2,
        default: { kind: 'formula', text: '[Length] * 1 m²' },
      },
    ])
    expect(takeoff3dRowsNote(gross, [band(gross)])).toBeNull()
  })
})
