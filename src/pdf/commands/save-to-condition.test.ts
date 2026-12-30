/**
 * Save to condition: what offers it, how many others it counts ("To check" item 4), the write in
 * one undo step, and the chain's action.
 */
import { describe, expect, it } from 'vitest'
import { fieldRowsOf } from '../inspector/field-rows'
import { defaultMeasurementType } from '../model/measurement-type'
import {
  OBJECT_FIELDS,
  PHASE,
  rowsDocument,
  straightLine,
  takeoffObject,
} from '../takeoff/field-rows-test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldValues } from '../model/field'
import { saveToConditionHint } from './copy-fields'
import { setFieldDefaultMutation } from './field-list'
import { setFieldValueMutation } from './fields'
import { PdfHistory, runPdfCommand } from './history'
import {
  SAVE_TO_CONDITION_REFUSED_MESSAGE,
  saveToConditionMutation,
  saveToConditionPlan,
  saveToConditionWarning,
} from './save-to-condition'

const LOCKED_FIELD: PdfField = {
  id: 'fixed',
  name: 'Fixed',
  kind: 'number',
  order: 30,
  readOnly: true,
}

/** w1, w2 hold Thickness 300; w3, w4 follow; w5 holds 500; c1 another condition; p1 a count of four. */
function setup(): PdfHistory {
  const doc = rowsDocument([...OBJECT_FIELDS, PHASE, LOCKED_FIELD])
  const object = (id: string, typeId: string, y: number, held?: PdfFieldValues) => {
    takeoffObject(doc, 'measure-polylength', typeId, straightLine(100, y), held).id = id
  }
  doc.records.measurementTypes.push({
    ...defaultMeasurementType('measure-polylength'),
    id: 'other',
    name: 'Other',
    folderId: 'walls',
  })
  object('w1', 'band', 50, { thickness: 300 })
  object('w2', 'band', 100, { thickness: 300 })
  object('w3', 'band', 150)
  object('w4', 'band', 200)
  object('w5', 'band', 250, { thickness: 500 })
  object('c1', 'other', 300, { thickness: 300 })
  takeoffObject(doc, 'measure-count', 'pier', {
    points: Array.from({ length: 4 }, (_, i) => ({ x: 10 + i * 10, y: 400 })),
  }).id = 'p1'
  return new PdfHistory(doc)
}

const objects = (...ids: string[]) => ({ kind: 'markups', ids }) as const
const items = (...pointIndexes: number[]) =>
  ({ kind: 'items', markupId: 'p1', pointIndexes }) as const
const held = (doc: PdfDocument, id: string): PdfFieldValues =>
  (doc.records.markups.find((each) => each.id === id) as { fields?: PdfFieldValues }).fields ?? {}
const defaultsOf = (doc: PdfDocument, id: string) =>
  doc.records.measurementTypes.find((each) => each.id === id)?.fieldDefaults
const committed = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) =>
  expect(runPdfCommand(history, mutation).status).toBe('committed')

describe('what offers it (CA17)', () => {
  it('names the condition, the value and how many others would change', () => {
    expect(saveToConditionPlan(setup().document, objects('w1', 'w2'), 'thickness')).toEqual({
      typeId: 'band',
      name: 'Band',
      fieldId: 'thickness',
      value: 300,
      others: 2,
      replacesFormula: false,
    })
  })

  it('is not offered on a Mixed value, or where one of the selection holds none', () => {
    const { document } = setup()
    expect(saveToConditionPlan(document, objects('w1', 'w5'), 'thickness')).toBeNull()
    expect(saveToConditionPlan(document, objects('w1', 'w3'), 'thickness')).toBeNull()
    expect(saveToConditionPlan(document, objects('w3'), 'thickness')).toBeNull()
  })

  it('is not offered across two conditions, or on a locked object', () => {
    const history = setup()
    expect(saveToConditionPlan(history.document, objects('w1', 'c1'), 'thickness')).toBeNull()
    const doc = structuredClone(history.document)
    doc.records.markups.find((each) => each.id === 'w1')!.locked = true
    expect(saveToConditionPlan(doc, objects('w1'), 'thickness')).toBeNull()
  })

  it('is not offered on a read-only field, a measure, or an edge', () => {
    const { document: doc } = setup()
    const copy = structuredClone(doc)
    Object.assign(copy.records.markups.find((each) => each.id === 'w1')!, {
      fields: { fixed: 3 },
    })
    expect(saveToConditionPlan(copy, objects('w1'), 'fixed')).toBeNull()
    expect(saveToConditionPlan(doc, objects('w1'), 'measure:length')).toBeNull()
    expect(
      saveToConditionPlan(
        doc,
        { kind: 'edges', markupId: 'w1', edges: [{ loop: 0, index: 0 }] },
        'thickness',
      ),
    ).toBeNull()
  })

  it('is not offered on a Default, which is no condition of its own', () => {
    const history = setup()
    const doc = structuredClone(history.document)
    const typeId = defaultMeasurementType('measure-polylength').id
    Object.assign(doc.records.markups.find((each) => each.id === 'w1')!, { typeId })
    expect(saveToConditionPlan(doc, objects('w1'), 'thickness')).toBeNull()
    expect(saveToConditionHint(doc, { writtenMarkupIds: ['w1'], targetsWritten: 5 })).toBeNull()
  })

  it('is not offered where a count’s own value would take over from an item’s', () => {
    const history = setup()
    committed(history, setFieldValueMutation(objects('p1'), 'thickness', 200))
    committed(history, setFieldValueMutation(items(0), 'thickness', 300))
    expect(saveToConditionPlan(history.document, items(0), 'thickness')).toBeNull()
  })
})

describe('how many others (To check 4)', () => {
  it('counts neither those holding their own nor those already reading the value', () => {
    const history = setup()
    committed(
      history,
      setFieldDefaultMutation({ typeId: 'band' }, 'thickness', {
        kind: 'constant',
        value: 300,
      }),
    )
    expect(saveToConditionPlan(history.document, objects('w1'), 'thickness')?.others).toBe(0)
    committed(
      history,
      setFieldDefaultMutation({ typeId: 'band' }, 'thickness', {
        kind: 'constant',
        value: 100,
      }),
    )
    // w2 holds, w5 holds; w3 and w4 follow the old default.
    expect(saveToConditionPlan(history.document, objects('w1'), 'thickness')?.others).toBe(2)
  })

  it('counts a count’s other items, but not those holding their own', () => {
    const history = setup()
    committed(history, setFieldValueMutation(items(0, 1), 'thickness', 300))
    committed(history, setFieldValueMutation(items(2), 'thickness', 500))
    const plan = saveToConditionPlan(history.document, items(0, 1), 'thickness')
    expect(plan).toMatchObject({ typeId: 'pier', value: 300, others: 1 })
  })

  it('says how many, in this PDF; with nothing to warn of it says nothing', () => {
    const plan = { name: 'Band', others: 3, replacesFormula: false }
    expect(saveToConditionWarning(plan)).toBe('3 other items of Band in this PDF will change.')
    expect(saveToConditionWarning({ ...plan, others: 1 })).toBe(
      '1 other item of Band in this PDF will change.',
    )
    expect(saveToConditionWarning({ ...plan, others: 0 })).toBeNull()
    expect(saveToConditionWarning({ ...plan, others: 0, replacesFormula: true })).toBe(
      'This replaces the formula on Band.',
    )
  })
})

describe('the write', () => {
  it('sets the default and clears the selection in one undo step', () => {
    const history = setup()
    const before = history.document
    committed(history, saveToConditionMutation(objects('w1', 'w2'), ['thickness']))
    expect(defaultsOf(history.document, 'band')?.thickness).toEqual({
      kind: 'constant',
      value: 300,
    })
    expect(held(history.document, 'w1').thickness).toBeUndefined()
    expect(held(history.document, 'w2').thickness).toBeUndefined()
    // What holds its own stays.
    expect(held(history.document, 'w5').thickness).toBe(500)
    history.undo()
    expect(history.document.records).toEqual(before.records)
  })

  it('clears a count’s items, not the count', () => {
    const history = setup()
    committed(history, setFieldValueMutation(items(0, 1), 'thickness', 300))
    committed(history, saveToConditionMutation(items(0, 1), ['thickness']))
    expect(defaultsOf(history.document, 'pier')?.thickness).toEqual({
      kind: 'constant',
      value: 300,
    })
    expect(saveToConditionPlan(history.document, items(0, 1), 'thickness')).toBeNull()
  })

  it('takes several fields, leaving those not offered, and refuses when none is', () => {
    const history = setup()
    committed(history, setFieldValueMutation(objects('w1'), 'phase', 'A'))
    committed(history, saveToConditionMutation(objects('w1'), ['phase', 'height', 'thickness']))
    expect(Object.keys(defaultsOf(history.document, 'band') ?? {}).sort()).toEqual([
      'phase',
      'thickness',
    ])
    expect(held(history.document, 'w1')).toEqual({})
    const refused = runPdfCommand(history, saveToConditionMutation(objects('w1'), ['height']))
    expect(refused).toEqual({ status: 'rejected', errors: [SAVE_TO_CONDITION_REFUSED_MESSAGE] })
  })
})

describe('the chain’s action', () => {
  const chainOf = (doc: PdfDocument, id: string, saveToCondition?: () => void) => {
    const rows = fieldRowsOf(doc, objects(id))!
    const row = rows.rows.find((each) => each.field.id === 'thickness')!
    return rows.chain(row, saveToCondition ? { saveToCondition } : {})
  }

  it('stands beside Reset where offered, with what it says first', () => {
    const { document } = setup()
    const run = () => {}
    expect(chainOf(document, 'w1', run).action).toEqual({
      label: 'Save to condition',
      confirmLabel: 'Save',
      warning: '2 other items of Band in this PDF will change.',
      onRun: run,
    })
  })

  it('is absent with no action given, or nothing held', () => {
    const { document } = setup()
    expect(chainOf(document, 'w1').action).toBeUndefined()
    expect(chainOf(document, 'w3', () => {}).action).toBeUndefined()
  })
})
