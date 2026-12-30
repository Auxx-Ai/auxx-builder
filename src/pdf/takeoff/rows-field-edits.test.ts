/**
 * The Fields dialog's Rows pane, through what it writes and reads (test cases 18 and 19): each edit
 * is the list the pane writes, run through `editFieldMutation` on a copy as a commit would. Made-up
 * values.
 */
import { describe, expect, it } from 'vitest'
import {
  rowsBringsText,
  rowsChoiceAdded,
  rowsVariableAdded,
  rowsVariableNameRefusal,
  rowsVariablePatched,
  rowsVariableRemoved,
  rowsVariableWithKind,
} from '../../project-records/rows-variable-edits'
import type { HistoryMutation } from '../../shell/history/document-history'
import { pickerGroups } from '../../ui/formula-field/formula-field-model'
import { addFieldMutation, editFieldMutation } from '../commands/field-list'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfRowsVariable } from '../model/field'
import { REPEAT_FIELD_ID } from '../model/field'
import {
  fieldFormulaCheck,
  fieldFormulaTokens,
  rowsVariableHides,
  rowVariableFormulaCheck,
  rowVariableFormulaTokens,
} from './field-formula-tokens'
import { rowsTotalOffNotices, rowsVariableAsField, rowsVariableValueText } from './rows-field-edits'

const OBJECTS = { familyIds: [], kinds: [], target: 'objects' } as const

const OPENINGS: PdfField = {
  id: 'openings',
  name: 'Opening sizes',
  kind: 'rows',
  order: 0,
  variables: [
    {
      id: 'type',
      name: 'Type',
      kind: 'choice',
      showInRow: true,
      choices: [{ id: 'door', name: 'Door', brings: { w: 900, [REPEAT_FIELD_ID]: 2 } }],
    },
    { id: 'w', name: 'W', kind: 'length', showInRow: true },
    {
      id: 'area',
      name: 'Area',
      kind: 'number',
      quantity: 'area',
      total: true,
      readOnly: true,
      default: { kind: 'formula', text: '[W] * [W]' },
    },
  ],
}
const NET: PdfField = {
  id: 'net',
  name: 'Net',
  kind: 'number',
  quantity: 'area',
  order: 1,
  default: { kind: 'formula', text: '[Opening sizes · Area] * 2' },
}
const THICK: PdfField = { id: 'thick', name: 'Thickness', kind: 'length', order: 2 }

function sample(): PdfDocument {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.fields = structuredClone([OPENINGS, NET, THICK])
  return document
}

function apply(document: PdfDocument, mutate: HistoryMutation<PdfDocument>): PdfDocument {
  const candidate = structuredClone(document)
  mutate(candidate, document)
  return candidate
}

const field = (document: PdfDocument, id: string) =>
  document.records.fields!.find((entry) => entry.id === id)!
const variables = (document: PdfDocument) => field(document, 'openings').variables!
const write = (document: PdfDocument, next: PdfRowsVariable[]) =>
  apply(document, editFieldMutation('openings', { variables: next }))

describe('adding and removing a variable', () => {
  it('a Rows field starts with none, and New variable writes one edit of its list', () => {
    const empty = apply(
      sample(),
      addFieldMutation({ name: 'Rows 1', kind: 'rows', variables: [] }, { onAdded: () => {} }),
    )
    const added = empty.records.fields!.find((entry) => entry.name === 'Rows 1')!
    expect(added.variables).toEqual([])
    const next = apply(
      empty,
      editFieldMutation(added.id, { variables: rowsVariableAdded(added.variables!, 'v1') }),
    )
    expect(next.records.fields!.find((entry) => entry.id === added.id)!.variables).toEqual([
      { id: 'v1', name: 'Variable 1', kind: 'number', showInRow: true },
    ])
  })

  it('removes a variable with what choices bring of it, unless a formula reads it (F4)', () => {
    const document = sample()
    // Area's formula and Net both read through it, so W is held while Area reads it.
    expect(() => write(document, rowsVariableRemoved(variables(document), 'w'))).toThrow(/W/)
    expect(() => write(document, rowsVariableRemoved(variables(document), 'area'))).toThrow(/Net/)
    const freed = write(
      document,
      rowsVariablePatched(variables(document), 'area', { default: undefined }),
    )
    const next = write(freed, rowsVariableRemoved(variables(freed), 'w'))
    expect(variables(next).map((entry) => entry.id)).toEqual(['type', 'area'])
    expect(variables(next)[0]!.choices![0]!.brings).toEqual({ [REPEAT_FIELD_ID]: 2 })
  })

  it('a new kind of variable saves with no brings of the old one left to refuse', () => {
    const document = sample()
    const next = write(document, rowsVariableWithKind(variables(document), 'w', 'number'))
    expect(variables(next).find((entry) => entry.id === 'w')!.kind).toBe('number')
    expect(variables(next)[0]!.choices![0]!.brings?.w).toBeUndefined()
  })

  it('a new choice saves on a choice variable', () => {
    const document = sample()
    const next = write(document, rowsChoiceAdded(variables(document), 'type', 'c2'))
    expect(variables(next)[0]!.choices!.map((choice) => choice.name)).toEqual(['Door', 'Choice 1'])
  })
})

describe('a refused name', () => {
  it('Qty is refused by the pane’s check and by the command (OP41)', () => {
    const document = sample()
    const own = field(document, 'openings')
    expect(rowsVariableNameRefusal(own, 'Qty', 'w')).toMatch(/row's quantity/)
    expect(() =>
      write(document, rowsVariablePatched(variables(document), 'w', { name: 'qty' })),
    ).toThrow(/row's quantity/)
  })

  it('a name of another variable is refused, one of the object is allowed (OP21)', () => {
    const document = sample()
    const own = field(document, 'openings')
    expect(rowsVariableNameRefusal(own, 'area', 'w')).toMatch(/already has/)
    expect(rowsVariableNameRefusal(own, 'Thickness', 'w')).toBeNull()
  })
})

describe('Total off and a rename (test cases 18 and 19)', () => {
  it('case 18: Total off on what a formula reads shows that formula’s problem, and says who', () => {
    const document = sample()
    const check = (doc: PdfDocument) => fieldFormulaCheck(doc, OBJECTS, 'net')
    const text = '[Opening sizes · Area] * 2'
    expect(check(document)(text).filter((p) => p.level !== 'warning')).toEqual([])
    expect(rowsTotalOffNotices(document, field(document, 'openings')).size).toBe(0)

    const off = write(
      document,
      rowsVariablePatched(variables(document), 'area', { total: undefined }),
    )
    expect(variables(off).find((entry) => entry.id === 'area')!.total).toBeUndefined()
    expect(check(off)(text).map((p) => p.message)).toEqual(
      expect.arrayContaining([expect.stringContaining('has Total off')]),
    )
    const notice = rowsTotalOffNotices(off, field(off, 'openings')).get('area')
    expect(notice).toContain('Net reads [Opening sizes · Area]')
  })

  it('case 19: a rename reaches a total, a sibling’s formula and a row’s values by id', () => {
    const document = sample()
    document.records.markups.push({
      id: 'object',
      kind: 'measure-area',
      typeId: 'none',
      fields: { openings: [{ id: 'r1', values: { w: 1000, [REPEAT_FIELD_ID]: 3 } }] },
      geometry: { loops: [] },
    } as never)
    const area = write(
      document,
      rowsVariablePatched(variables(document), 'area', { name: 'Hole area' }),
    )
    expect(field(area, 'net').default).toEqual({
      kind: 'formula',
      text: '[Opening sizes · Hole area] * 2',
    })

    const width = write(area, rowsVariablePatched(variables(area), 'w', { name: 'Width' }))
    expect(variables(width).find((entry) => entry.id === 'area')!.default).toEqual({
      kind: 'formula',
      text: '[Width] * [Width]',
    })
    // Row values and what choices bring hold ids, so they stand.
    expect(variables(width)[0]!.choices![0]!.brings).toEqual({ w: 900, [REPEAT_FIELD_ID]: 2 })
    const object = width.records.markups.find((markup) => markup.id === 'object') as never as {
      fields: { openings: { id: string; values: Record<string, number> }[] }
    }
    expect(object.fields.openings[0]).toEqual({
      id: 'r1',
      values: { w: 1000, [REPEAT_FIELD_ID]: 3 },
    })
  })

  it('renaming the field itself follows into what reads its totals', () => {
    const document = sample()
    const next = apply(document, editFieldMutation('openings', { name: 'Holes' }))
    expect(field(next, 'net').default).toEqual({ kind: 'formula', text: '[Holes · Area] * 2' })
  })
})

describe('the formula editors', () => {
  it('a variable’s offers its field’s names first, then the object’s, less what they hide', () => {
    const document = sample()
    const tokens = rowVariableFormulaTokens(document, OBJECTS, 'openings', 'area')
    expect(tokens.slice(0, 2).map((token) => [token.name, token.group])).toEqual([
      ['Type', 'Opening sizes'],
      ['W', 'Opening sizes'],
    ])
    expect(tokens.some((token) => token.name === 'Thickness')).toBe(true)
    // The object's measure of that name is hidden by the local Area (OP44).
    expect(tokens.filter((token) => token.name === 'Area')).toEqual([])
  })

  it('says when a local name hides an object’s, and not otherwise (OP44)', () => {
    const document = sample()
    expect(rowsVariableHides(document, OBJECTS, 'Area')).toContain("hides the object's [Area]")
    expect(rowsVariableHides(document, OBJECTS, 'Thickness')).toContain('[Thickness]')
    expect(rowsVariableHides(document, OBJECTS, 'W')).toBeNull()
  })

  it('checks a local name as the row’s, and a variable reading itself', () => {
    const document = sample()
    const check = rowVariableFormulaCheck(document, 'openings', 'area')
    expect(check('[W] * [Thickness]')).toEqual([])
    expect(check('[Area] * 2')[0]?.message).toMatch(/Area/)
    expect(check('[Nothing]')[0]?.message).toMatch(/no field/)
  })

  it('the object’s picker groups totals under the field’s name, Qty first (OP12, OP41)', () => {
    const document = sample()
    const tokens = fieldFormulaTokens(document, OBJECTS, 'net')
    const totals = tokens.filter((token) => token.group === 'Opening sizes')
    expect(totals.map((token) => token.name)).toEqual([
      'Opening sizes · Qty',
      'Opening sizes · Area',
    ])
    expect(tokens.some((token) => token.name === 'Opening sizes')).toBe(false)
    const headings = pickerGroups(tokens, '', { functions: false }).map((group) => group.heading)
    expect(headings).toContain('Opening sizes')
  })
})

describe('words of a variable', () => {
  it('a constant reads in its kind; Brings reads through them', () => {
    const format = { units: 'imperial' } as never
    expect(rowsVariableValueText({ kind: 'boolean' }, true, format)).toBe('Yes')
    expect(rowsVariableValueText({ kind: 'choice' }, 'Door', format)).toBe('Door')
    expect(rowsVariableValueText({ kind: 'number', unit: 'lb' }, 2, format)).toBe('2 lb')
    expect(rowsVariableValueText({ kind: 'number' }, 2, format)).toBe('2')
    const list = OPENINGS.variables!
    expect(
      rowsBringsText(list, { [REPEAT_FIELD_ID]: 2 }, (target, value) =>
        rowsVariableValueText(target, value, format),
      ),
    ).toBe('Qty ×2')
  })

  it('a variable reads as a field for the shared rows', () => {
    const asField = rowsVariableAsField(OPENINGS.variables![1]!)
    expect(asField).toMatchObject({ id: 'w', name: 'W', kind: 'length', order: 0 })
  })
})
