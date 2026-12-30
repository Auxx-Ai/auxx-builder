/**
 * Writing rows and a Rows field's list edits: replace, add, paste, edit a cell as one undo step on
 * one or several objects; the object's own copy; a seam-linked item's one table; the refusals of
 * OP14; renaming; problems of formulas (test cases 16 to 19, 40).
 */
import { describe, expect, it } from 'vitest'
import {
  CF,
  FT,
  IN,
  OBJECT_FIELDS,
  OPENING_SIZES,
  PHASE,
  rowsDocument,
  SF,
  straightLine,
  takeoffObject,
  THREE_ROWS,
} from '../takeoff/field-rows-test-fixtures'
import {
  fieldFormulaCheck,
  fieldFormulaTokens,
  rowVariableFormulaCheck,
  rowVariableFormulaTokens,
  rowsVariableHides,
} from '../takeoff/field-formula-tokens'
import {
  fieldFormulaRefusal,
  fieldValue,
  rowsVariableFormulaRefusal,
} from '../takeoff/field-values'
import { fieldsInContext } from '../takeoff/field-list'
import { fieldReferenceErrors, fieldListErrors } from '../model/field-validation'
import type { PdfDocument } from '../model/document'
import {
  isFieldNames,
  type PdfField,
  type PdfFieldRow,
  type PdfRowsVariable,
  REPEAT_FIELD_ID,
} from '../model/field'
import { zoneFieldRefusal } from '../model/zone'
import { ROWS_QTY_VARIABLE_ID, rowsTotalFieldId } from '../model/rows-field'
import { pdfCommandRefusal } from '../inspector/run-command'
import {
  addFieldRowsMutation,
  editFieldRowMutation,
  moveFieldRowMutation,
  pasteFieldRowsMutation,
  removeFieldRowsMutation,
  setFieldRowsDefaultMutation,
  setFieldRowsMutation,
} from './field-rows'
import {
  addFieldMutation,
  deleteFieldMutation,
  editFieldMutation,
  fittedFieldValue,
} from './field-list'
import { setFieldValueMutation } from './fields'
import { PdfHistory, runPdfCommand } from './history'
import { keepFieldReferences } from './reconcile'
import { pasteMarkupsMutation } from '../clipboard/clipboard'
import type { HistoryMutation } from '../../shell/history/document-history'

const FIELD = OPENING_SIZES.id
const AREA = rowsTotalFieldId(FIELD, 'area')
const QTY = rowsTotalFieldId(FIELD, ROWS_QTY_VARIABLE_ID)

const BAND = { thickness: 12 * IN, height: 10 * FT }

function setup(extra: readonly PdfField[] = []): { history: PdfHistory; doc: () => PdfDocument } {
  const document = rowsDocument([...OBJECT_FIELDS, OPENING_SIZES, PHASE, ...extra])
  takeoffObject(document, 'measure-polylength', 'band', straightLine(100), {
    ...BAND,
    [FIELD]: structuredClone([...THREE_ROWS]),
  }).id = 'w1'
  takeoffObject(document, 'measure-polylength', 'band', straightLine(100, 80), BAND).id = 'w2'
  takeoffObject(document, 'measure-polylength', 'band', straightLine(60, 110), {
    thickness: 16 * IN,
    height: 10 * FT,
    [FIELD]: [{ id: 'own', values: { type: 'Door', w: 3 * FT, h: 7 * FT } }],
  }).id = 'w3'
  const history = new PdfHistory(document)
  return { history, doc: () => history.document }
}

const run = (history: PdfHistory, mutation: HistoryMutation<PdfDocument>) => {
  const result = runPdfCommand(history, mutation)
  expect(result.status).toBe('committed')
  return result
}
const refused = (history: PdfHistory, mutation: HistoryMutation<PdfDocument>) => {
  const result = runPdfCommand(history, mutation)
  expect(result.status).not.toBe('committed')
  return pdfCommandRefusal(result)
}
const markup = (doc: PdfDocument, id: string) => doc.records.markups.find((each) => each.id === id)!
const number = (read: { value: unknown }) => read.value as number
const rowsOf = (doc: PdfDocument, id: string) =>
  (markup(doc, id) as { fields?: Record<string, PdfFieldRow[]> }).fields?.[FIELD]

describe('writing rows, one undo step', () => {
  it('test case 21: pasted on an empty 12" wall: Area 98.14 SF, Volume 901.86 CF', () => {
    const { history, doc } = setup()
    run(history, pasteFieldRowsMutation(['w2'], FIELD, THREE_ROWS, 'replace'))
    expect(number(fieldValue(doc(), markup(doc(), 'w2'), AREA)) / SF).toBeCloseTo(98.14, 2)
    expect(number(fieldValue(doc(), markup(doc(), 'w2'), 'volume-field')) / CF).toBeCloseTo(
      901.86,
      2,
    )
    // Its own ids.
    expect(rowsOf(doc(), 'w2')!.map((row) => row.id)).not.toContain('r-door')
  })

  it('test case 22: Add to rows on a 16" wall of 60’: Qty 7, Area 119.14, Volume 641.14; Undo', () => {
    const { history, doc } = setup()
    run(history, pasteFieldRowsMutation(['w3'], FIELD, THREE_ROWS, 'add'))
    const w3 = () => markup(doc(), 'w3')
    expect(fieldValue(doc(), w3(), QTY).value).toBe(7)
    expect(number(fieldValue(doc(), w3(), AREA)) / SF).toBeCloseTo(119.14, 2)
    expect(number(fieldValue(doc(), w3(), 'volume-field')) / CF).toBeCloseTo(641.14, 2)
    history.undo()
    expect(rowsOf(doc(), 'w3')).toHaveLength(1)
  })

  it('test case 23: reaches every selected object in one undo step', () => {
    const { history, doc } = setup()
    run(history, pasteFieldRowsMutation(['w1', 'w2', 'w3'], FIELD, THREE_ROWS, 'replace'))
    for (const id of ['w1', 'w2', 'w3']) expect(rowsOf(doc(), id)).toHaveLength(3)
    history.undo()
    expect(rowsOf(doc(), 'w2')).toBeUndefined()
    expect(rowsOf(doc(), 'w3')).toHaveLength(1)
  })

  it('replaces, says "no rows" and resets (OP33)', () => {
    const { history, doc } = setup()
    run(history, setFieldRowsMutation(['w1'], FIELD, []))
    expect(rowsOf(doc(), 'w1')).toEqual([])
    run(history, setFieldRowsMutation(['w1'], FIELD, null))
    expect(rowsOf(doc(), 'w1')).toBeUndefined()
  })

  it('adds, edits a cell, clears it back to what a choice brings, removes and moves', () => {
    const { history, doc } = setup()
    run(
      history,
      addFieldRowsMutation(['w1'], FIELD, [{ id: 'new', values: {} }], { newId: () => 'n1' }),
    )
    expect(rowsOf(doc(), 'w1')!.map((row) => row.id)).toEqual([
      'r-door',
      'r-window',
      'r-round',
      'n1',
    ])
    run(history, editFieldRowMutation(['w1'], FIELD, 'r-door', { 'w-sides': 2 }))
    expect(
      number(fieldValue(doc(), markup(doc(), 'w1'), rowsTotalFieldId(FIELD, 'buck'))) / FT,
    ).toBeCloseTo(98.28, 2)
    run(history, editFieldRowMutation(['w1'], FIELD, 'r-door', { 'w-sides': null }))
    expect(
      number(fieldValue(doc(), markup(doc(), 'w1'), rowsTotalFieldId(FIELD, 'buck'))) / FT,
    ).toBeCloseTo(89.28, 2)
    run(history, moveFieldRowMutation(['w1'], FIELD, 'n1', 0))
    expect(rowsOf(doc(), 'w1')![0].id).toBe('n1')
    run(history, removeFieldRowsMutation(['w1'], FIELD, ['n1']))
    expect(rowsOf(doc(), 'w1')).toHaveLength(3)
  })

  it('test case 27: editing a row it inherits makes the object’s own copy', () => {
    const { history, doc } = setup()
    run(
      history,
      setFieldRowsDefaultMutation({ typeId: 'band' }, FIELD, [
        { id: 'd', values: { w: 3 * FT, h: 7 * FT } },
      ]),
    )
    expect(fieldValue(doc(), markup(doc(), 'w2'), FIELD).origin).toBe('condition')
    run(history, editFieldRowMutation(['w2'], FIELD, 'd', { w: 4 * FT }))
    expect(fieldValue(doc(), markup(doc(), 'w2'), FIELD).origin).toBe('hand')
    expect(rowsOf(doc(), 'w2')).toEqual([{ id: 'd', values: { w: 4 * FT, h: 7 * FT } }])
    const type = doc().records.measurementTypes.find((entry) => entry.id === 'band')!
    expect(type.fieldDefaults?.[FIELD]).toEqual({
      kind: 'constant',
      value: [{ id: 'd', values: { w: 3 * FT, h: 7 * FT } }],
    })
  })

  it('takes a Qty of a whole number of 1 or more, and no value of a read-only variable', () => {
    const { history } = setup()
    refused(
      history,
      setFieldRowsMutation(['w1'], FIELD, [{ id: 'x', values: { [REPEAT_FIELD_ID]: 0 } }]),
    )
    refused(
      history,
      setFieldRowsMutation(['w1'], FIELD, [{ id: 'x', values: { [REPEAT_FIELD_ID]: 1.5 } }]),
    )
    refused(history, setFieldRowsMutation(['w1'], FIELD, [{ id: 'x', values: { area: 5 } }]))
    refused(history, setFieldRowsMutation(['w1'], FIELD, [{ id: 'x', values: { type: 'Hatch' } }]))
    refused(history, setFieldRowsMutation(['w1'], FIELD, [{ id: 'x', values: { unknown: 1 } }]))
  })

  it('spells a choice as its variable does', () => {
    const { history, doc } = setup()
    run(history, setFieldRowsMutation(['w1'], FIELD, [{ id: 'x', values: { type: 'door' } }]))
    expect(rowsOf(doc(), 'w1')![0].values.type).toBe('Door')
  })

  it('refuses a family the field does not reach, with the reason (OP31)', () => {
    const fields = structuredClone(OPENING_SIZES)
    fields.usedBy = ['elsewhere']
    const document = rowsDocument([fields])
    document.records.takeoffFolders.push({
      id: 'elsewhere',
      name: 'Elsewhere',
      parentId: null,
      order: 1,
      family: { scheduleKinds: ['deck'] },
    })
    takeoffObject(document, 'measure-polylength', 'band', straightLine(100)).id = 'w'
    const history = new PdfHistory(document)
    expect(refused(history, pasteFieldRowsMutation(['w'], FIELD, THREE_ROWS, 'replace'))).toContain(
      'not used',
    )
  })
})

describe('a seam-linked item holds one table (OP36)', () => {
  it('a write on any piece goes to all, once, in one undo step', () => {
    const { history, doc } = setup()
    const link: HistoryMutation<PdfDocument> = (candidate) => {
      markup(candidate, 'w2').seamItemId = 'item'
      markup(candidate, 'w3').seamItemId = 'item'
    }
    run(history, link)
    run(
      history,
      addFieldRowsMutation(['w2', 'w3'], FIELD, [{ id: 'x', values: { w: FT, h: FT } }], {
        newId: () => 'one',
      }),
    )
    expect(rowsOf(doc(), 'w2')).toEqual(rowsOf(doc(), 'w3'))
    expect(rowsOf(doc(), 'w2')!.filter((row) => row.id === 'one')).toHaveLength(1)
    history.undo()
    expect(rowsOf(doc(), 'w2')).toBeUndefined()
    run(history, setFieldRowsMutation(['w2'], FIELD, null))
    expect(rowsOf(doc(), 'w3')).toBeUndefined()
  })

  it('a locked piece refuses it', () => {
    const { history } = setup()
    run(history, (candidate) => {
      markup(candidate, 'w2').seamItemId = 'item'
      markup(candidate, 'w3').seamItemId = 'item'
      markup(candidate, 'w3').locked = true
    })
    refused(history, setFieldRowsMutation(['w2'], FIELD, []))
  })
})

describe('the refusals of the origin chain (OP14)', () => {
  it('test case 13: a zone value is refused as read-only refuses, and no picker offers it', () => {
    const { doc } = setup()
    expect(zoneFieldRefusal(OPENING_SIZES, [])).toContain('zone')
    const zoneList = fieldsInContext(doc(), { familyIds: [], kinds: [], target: 'zone' })
    expect(zoneList.some((field) => field.id === FIELD)).toBe(false)
  })

  it('refuses a count’s items, a segment and an edge', () => {
    const document = rowsDocument([...OBJECT_FIELDS, OPENING_SIZES])
    takeoffObject(document, 'measure-count', 'pier', { points: [{ x: 1, y: 1 }] } as never).id = 'p'
    takeoffObject(document, 'measure-polylength', 'band', straightLine(100)).id = 'w'
    const history = new PdfHistory(document)
    refused(
      history,
      setFieldValueMutation({ kind: 'items', markupId: 'p', pointIndexes: [0] }, FIELD, []),
    )
    refused(
      history,
      setFieldValueMutation({ kind: 'segments', markupId: 'w', segmentIndexes: [0] }, FIELD, []),
    )
    refused(
      history,
      setFieldValueMutation(
        { kind: 'edges', markupId: 'w', edges: [{ loop: 0, index: 0 }] },
        FIELD,
        [],
      ),
    )
  })

  it('validation refuses rows in a zone, on a count’s item group and on an edge', () => {
    const rows = [{ id: 'r', values: {} }]
    const records = (markup: object) => ({ fields: [OPENING_SIZES], markups: [markup] })
    expect(
      fieldReferenceErrors(
        records({ id: 'z', kind: 'zone', zoneFields: { [FIELD]: rows } }),
      ).join(),
    ).toContain('rows come from')
    expect(
      fieldReferenceErrors(
        records({
          id: 'c',
          kind: 'measure-count',
          geometry: { itemGroups: [{ id: 'g', fields: { [FIELD]: rows } }] },
        }),
      ).join(),
    ).toContain('rows come from')
    expect(
      fieldReferenceErrors(
        records({
          id: 'l',
          kind: 'measure-polylength',
          geometry: { points: [{ x: 0, y: 0, fields: { [FIELD]: rows } }] },
        }),
      ).join(),
    ).toContain('rows come from')
    expect(
      fieldReferenceErrors(
        records({ id: 'l', kind: 'measure-polylength', geometry: {}, fields: { [FIELD]: rows } }),
      ),
    ).toEqual([])
  })
})

describe('validation of a Rows field (OP21, OP41)', () => {
  const variables = (...list: PdfRowsVariable[]): PdfField[] => [
    { id: 'r', name: 'Rows', kind: 'rows', order: 0, variables: list },
  ]
  const number = (id: string, name: string): PdfRowsVariable => ({ id, name, kind: 'number' })

  it('accepts the plan’s setup', () => {
    expect(fieldListErrors([OPENING_SIZES])).toEqual([])
  })

  it('takes W and Area, unique within the field only; refuses Qty', () => {
    expect(fieldListErrors(variables(number('a', 'Area')))).toEqual([])
    expect(fieldListErrors(variables(number('a', 'Area'), number('b', 'area'))).join()).toContain(
      'already has',
    )
    expect(fieldListErrors(variables(number('a', 'qty'))).join()).toContain('quantity')
    expect(fieldListErrors(variables(number('a', 'a · b'))).join()).toContain('cannot hold')
  })

  it('refuses variables on another kind, a formula on rows, a brings of the unknown', () => {
    expect(
      fieldListErrors([{ id: 'n', name: 'N', kind: 'number', order: 0, variables: [] }]).join(),
    ).toContain('no variables')
    expect(
      fieldListErrors([
        { id: 'r', name: 'R', kind: 'rows', order: 0, default: { kind: 'formula', text: '1' } },
      ]).join(),
    ).toContain('takes no formula')
    expect(
      fieldListErrors(
        variables({
          id: 'c',
          name: 'C',
          kind: 'choice',
          choices: [{ id: 'x', name: 'X', brings: { nope: 1 } }],
        }),
      ).join(),
    ).toContain('unknown variable')
    expect(
      fieldListErrors(
        variables({
          id: 'c',
          name: 'C',
          kind: 'choice',
          choices: [
            { id: 'x', name: 'X', brings: { [REPEAT_FIELD_ID]: { kind: 'formula', text: '1' } } },
          ],
        }),
      ).join(),
    ).toContain('Repeat takes values only')
  })

  it('checks a default’s rows and a row’s values against the variables', () => {
    const list = variables(number('a', 'A'))
    expect(
      fieldListErrors([
        { ...list[0], default: { kind: 'constant', value: [{ id: 'r', values: { a: 'text' } }] } },
      ]).join(),
    ).toContain('A needs a number')
    const records = {
      fields: list,
      markups: [
        {
          id: 'm',
          kind: 'measure-area',
          geometry: {},
          fields: { r: [{ id: 'x', values: { b: 1 } }] },
        },
      ],
    }
    expect(fieldReferenceErrors(records).join()).toContain('unknown variable')
  })

  it('a list of rows is no list of choice names, so nothing joins it', () => {
    expect(isFieldNames([{ id: 'r', values: {} }])).toBe(false)
    expect(isFieldNames(['L1'])).toBe(true)
    expect(
      fittedFieldValue({ kind: 'choice', choices: [] }, [{ id: 'r', values: {} }]),
    ).toBeUndefined()
  })
})

describe('formulas and their pickers (test cases 16 to 18, 40)', () => {
  it('test case 16: [W] in a family formula is a problem', () => {
    const { doc } = setup()
    const refusal = fieldFormulaRefusal(doc(), 'height', '[W] * 2')
    expect(refusal).toContain('[W] is a variable of Opening sizes')
    const check = fieldFormulaCheck(
      doc(),
      { familyIds: [], kinds: [], target: 'objects' },
      'height',
    )
    expect(
      check('[W] * 2')
        .map((problem) => problem.message)
        .join(),
    ).toContain('means nothing outside')
  })

  it('test case 17: [Area] is the object’s, [Opening sizes · Area] the rows’', () => {
    const { doc } = setup()
    expect(fieldFormulaRefusal(doc(), 'openings', '[Area]')).toBeNull()
    expect(fieldFormulaRefusal(doc(), 'openings', '[Opening sizes · Area]')).toBeNull()
  })

  it('test case 18: Total off is a problem, not 0, in the check and when read', () => {
    const { history, doc } = setup()
    run(
      history,
      addFieldMutation({
        id: 'reads',
        name: 'Reads',
        kind: 'number',
        quantity: 'area',
        default: { kind: 'formula', text: '[Opening sizes · Area]' },
      }),
    )
    const variables = doc().records.fields!.find((field) => field.id === FIELD)!.variables!
    run(
      history,
      editFieldMutation(FIELD, {
        variables: variables.map((variable) =>
          variable.id === 'area' ? { ...variable, total: undefined } : variable,
        ) as PdfRowsVariable[],
      }),
    )
    const read = fieldValue(doc(), markup(doc(), 'w1'), 'reads')
    expect(read.value).toBeNull()
    expect(read.error).toContain('Total off')
    expect(fieldFormulaRefusal(doc(), 'openings', '[Opening sizes · Area]')).toContain('Total off')
    // A variable without Total is no total at all (`Note`).
    expect(fieldFormulaRefusal(doc(), 'openings', '[Opening sizes · Note]')).toContain('Total off')
    expect(fieldFormulaRefusal(doc(), 'openings', '[Opening sizes · Nothing]')).toContain(
      'no variable',
    )
  })

  it('the bare field is a problem; [Field · Qty] always reads (OP41)', () => {
    const { doc } = setup()
    expect(fieldFormulaRefusal(doc(), 'openings', '[Opening sizes]')).toContain('holds rows')
    expect(fieldFormulaRefusal(doc(), 'phase', '[Opening sizes · Qty]')).toBeNull()
  })

  it('a filter names variables of the field only (OP42)', () => {
    const { doc } = setup()
    expect(
      fieldFormulaRefusal(doc(), 'openings', '[Opening sizes · Area | Type = Door]'),
    ).toBeNull()
    expect(fieldFormulaRefusal(doc(), 'openings', '[Opening sizes · Area | Phase = A]')).toContain(
      'no variable Phase',
    )
  })

  it('offers the totals grouped under the field, and no bare field, no variable by its own', () => {
    const { doc } = setup()
    const tokens = fieldFormulaTokens(doc(), { familyIds: [], kinds: [], target: 'objects' })
    const names = tokens.map((token) => token.name)
    expect(names).toContain('Opening sizes · Area')
    expect(names).toContain('Opening sizes · Qty')
    expect(names).not.toContain('Opening sizes · Note')
    expect(names).not.toContain('Opening sizes')
    expect(names).not.toContain('W')
    expect(tokens.find((token) => token.name === 'Opening sizes · Qty')?.group).toBe(
      'Opening sizes',
    )
  })

  it('a row’s picker has its variables first, what they hide gone, and says what is hidden', () => {
    const { doc } = setup()
    const context = { familyIds: [], kinds: [], target: 'objects' as const, measures: true }
    const tokens = rowVariableFormulaTokens(doc(), context, FIELD, 'buck')
    expect(tokens[0].group).toBe('Opening sizes')
    const names = tokens.map((token) => token.name)
    expect(names).toContain('W')
    expect(names).not.toContain('Buck')
    expect(tokens.filter((token) => token.name === 'Area')).toHaveLength(1)
    expect(tokens.find((token) => token.name === 'Area')?.id).toBe('area')
    expect(rowsVariableHides(doc(), context, 'Area')).toContain('hides')
    expect(rowsVariableHides(doc(), context, 'W')).toBeNull()
  })

  it('checks a variable’s formula: a local name reads, nothing is a problem, a loop is named', () => {
    const { doc } = setup()
    const check = rowVariableFormulaCheck(doc(), FIELD, 'note')
    expect(check('[W] * 2')).toEqual([])
    expect(check('[Thickness]')).toEqual([])
    expect(check('[Nothing]')[0].message).toContain('no field')
    expect(rowsVariableFormulaRefusal(doc(), FIELD, 'buck', '[Buck] + 1')).toContain('reads itself')
    // Area reads W; a W reading Area closes the loop through variables.
    expect(rowsVariableFormulaRefusal(doc(), FIELD, 'w', '[Area]')).toContain('itself')
  })

  it('test case 40: closing a loop through a field and a total is refused, naming both', () => {
    const { doc } = setup()
    // Thickness, read by the Volume variable, may not read that variable's total.
    expect(fieldFormulaRefusal(doc(), 'thickness', '[Opening sizes · Volume] + 1 ft')).toMatch(
      /Thickness reads Opening sizes · Volume, which reads Thickness/,
    )
  })
})

describe('renaming (test case 19)', () => {
  const editVariables = (doc: PdfDocument, edit: (variable: PdfRowsVariable) => PdfRowsVariable) =>
    editFieldMutation(FIELD, {
      variables: doc.records.fields!.find((field) => field.id === FIELD)!.variables!.map(edit),
    })

  it('row values, brings and formulas that read a variable follow', () => {
    const { history, doc } = setup([
      {
        id: 'reads',
        name: 'Reads',
        kind: 'number',
        quantity: 'area',
        order: 40,
        default: {
          kind: 'formula',
          text: '[Opening sizes · W sides | Type = Door] + [Opening sizes · Area]',
        },
      },
    ])
    // A total to read `W sides` through.
    run(
      history,
      editVariables(doc(), (variable) =>
        variable.id === 'w-sides' ? { ...variable, total: true } : variable,
      ),
    )
    run(
      history,
      editVariables(doc(), (variable) =>
        variable.id === 'w'
          ? { ...variable, name: 'Width' }
          : variable.id === 'w-sides'
            ? { ...variable, name: 'Width sides' }
            : variable,
      ),
    )
    const field = doc().records.fields!.find((entry) => entry.id === FIELD)!
    const variable = (id: string) => field.variables!.find((entry) => entry.id === id)!
    expect(variable('area').default).toEqual({
      kind: 'formula',
      text: 'if([Shape] = "Round", pi * [Width] * [Width] / 4, [Width] * [H])',
    })
    expect(variable('buck').default).toEqual({
      kind: 'formula',
      text: 'if([Shape] = "Round", pi * [Width], [Width sides] * [Width] + [H sides] * [H])',
    })
    // Values and what a choice brings hold ids: they stay and still read.
    expect(rowsOf(doc(), 'w1')![0].values.w).toBe(3 * FT)
    expect(variable('type').choices![0].brings).toEqual({ 'w-sides': 1, 'h-sides': 2 })
    const reads = doc().records.fields!.find((entry) => entry.id === 'reads')!
    expect(reads.default).toEqual({
      kind: 'formula',
      text: '[Opening sizes · Width sides | Type = Door] + [Opening sizes · Area]',
    })
    expect(number(fieldValue(doc(), markup(doc(), 'w1'), AREA)) / SF).toBeCloseTo(98.14, 2)
  })

  it('renaming the variable of a filter, a choice in it and the field follow', () => {
    const { history, doc } = setup([
      {
        id: 'reads',
        name: 'Reads',
        kind: 'number',
        order: 40,
        default: { kind: 'formula', text: '[Opening sizes · Qty | Type = Door]' },
      },
    ])
    run(
      history,
      editVariables(doc(), (variable) =>
        variable.id === 'type'
          ? {
              ...variable,
              name: 'Kind',
              choices: variable.choices!.map((choice) =>
                choice.id === 'door' ? { ...choice, name: 'Doorway' } : choice,
              ),
            }
          : variable,
      ),
    )
    const reads = () => doc().records.fields!.find((entry) => entry.id === 'reads')!.default
    expect(reads()).toEqual({ kind: 'formula', text: '[Opening sizes · Qty | Kind = Doorway]' })
    expect(rowsOf(doc(), 'w1')![0].values.type).toBe('Doorway')
    expect(fieldValue(doc(), markup(doc(), 'w1'), 'reads').value).toBe(3)
    run(history, editFieldMutation(FIELD, { name: 'Holes' }))
    expect(reads()).toEqual({ kind: 'formula', text: '[Holes · Qty | Kind = Doorway]' })
    expect(fieldValue(doc(), markup(doc(), 'w1'), 'reads').value).toBe(3)
    expect(fieldValue(doc(), markup(doc(), 'w1'), 'row-area').error).toBeUndefined()
  })

  it('a renamed object field follows in a row’s formula, unless a variable hides the name', () => {
    const { history, doc } = setup()
    run(history, editFieldMutation('thickness', { name: 'Wall width' }))
    const field = doc().records.fields!.find((entry) => entry.id === FIELD)!
    expect(field.variables!.find((entry) => entry.id === 'volume')!.default).toEqual({
      kind: 'formula',
      text: '[Area] * [Wall width]',
    })
  })

  it('a variable or field a formula reads is refused its deletion, naming the formula', () => {
    const { history, doc } = setup()
    const without = doc()
      .records.fields!.find((field) => field.id === FIELD)!
      .variables!.filter((each) => each.id !== 'area')
    expect(refused(history, editFieldMutation(FIELD, { variables: without }))).toContain(
      'Row opening area',
    )
    expect(refused(history, deleteFieldMutation(FIELD))).toContain('Row opening area')
  })
})

describe('copying an object carries its rows', () => {
  const copyOf = (doc: PdfDocument, id: string) => {
    const copy = structuredClone(markup(doc, id))
    copy.id = 'copy'
    return copy
  }

  it('onto this document: the rows go with it and read the copy’s own', () => {
    const { history, doc } = setup()
    const copy = copyOf(doc(), 'w1')
    Object.assign(copy, { fields: { ...(copy as { fields: object }).fields, thickness: 16 * IN } })
    run(history, pasteMarkupsMutation([copy], { measurementTypes: [], fields: [OPENING_SIZES] }))
    expect(rowsOf(doc(), 'copy')).toEqual(THREE_ROWS)
    expect(number(fieldValue(doc(), markup(doc(), 'copy'), AREA)) / SF).toBeCloseTo(98.14, 2)
    expect(
      number(fieldValue(doc(), markup(doc(), 'copy'), rowsTotalFieldId(FIELD, 'volume'))) / CF,
    ).toBeCloseTo((98.1416 * 16) / 12, 2)
  })

  it('onto a document whose field of the name has other ids: by the variables’ names', () => {
    const { doc } = setup()
    const copy = copyOf(doc(), 'w1')
    const theirs: PdfField = {
      id: 'their-rows',
      name: OPENING_SIZES.name,
      kind: 'rows',
      order: 0,
      variables: [
        { id: 'their-w', name: 'W', kind: 'length' },
        { id: 'their-h', name: 'H', kind: 'length' },
      ],
    }
    const target = rowsDocument([theirs])
    copy.pageId = target.pages[0].id
    const history = new PdfHistory(target)
    Object.assign(copy, {
      fields: { [FIELD]: (copy as { fields: Record<string, unknown> }).fields[FIELD] },
    })
    run(history, pasteMarkupsMutation([copy], { measurementTypes: [], fields: [OPENING_SIZES] }))
    const fields = (markup(history.document, 'copy') as { fields: Record<string, PdfFieldRow[]> })
      .fields
    expect(fields['their-rows'][0]).toEqual({
      id: 'r-door',
      values: { [REPEAT_FIELD_ID]: 3, 'their-w': 3 * FT, 'their-h': 7 * FT },
    })
  })
})

describe('a paste keeps to what the target holds', () => {
  it('rows of a gone variable lose that value, and the row stays; rows on an item go', () => {
    const document = rowsDocument([...OBJECT_FIELDS, OPENING_SIZES])
    takeoffObject(document, 'measure-polylength', 'band', straightLine(100), {
      [FIELD]: [{ id: 'r', values: { w: FT, gone: 1, [REPEAT_FIELD_ID]: 2 } }],
    }).id = 'w'
    keepFieldReferences(document)
    expect(rowsOf(document, 'w')).toEqual([{ id: 'r', values: { w: FT, [REPEAT_FIELD_ID]: 2 } }])
  })
})
