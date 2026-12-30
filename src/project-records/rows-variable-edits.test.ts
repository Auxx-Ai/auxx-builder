/**
 * The edits of a Rows field's variables, shared by the Fields dialog and the template editor.
 * Made-up values.
 */
import { describe, expect, it } from 'vitest'
import { ROWS_QTY_VARIABLE_ID } from './rows-names'
import {
  newRowsVariableName,
  type RowsEditVariable,
  rowsBringsText,
  rowsChoiceAdded,
  rowsChoiceMoved,
  rowsChoiceRemoved,
  rowsChoiceRenamed,
  rowsHeldFollowing,
  rowsTotalOffNotice,
  rowsVariableAdded,
  rowsVariableHidesMessage,
  rowsVariableMoved,
  rowsVariableNameRefusal,
  rowsVariablePatched,
  rowsVariableRemoved,
  rowsVariableSummary,
  rowsVariableUnitPatch,
  rowsVariableUnitText,
  rowsVariableWithKind,
  rowsVariableWithReadOnly,
  formulaReadsRowsTotal,
  withRowsReadsRenamed,
} from './rows-variable-edits'

const LIST: RowsEditVariable[] = [
  {
    id: 'type',
    name: 'Type',
    kind: 'choice',
    showInRow: true,
    default: { kind: 'constant', value: 'Door' },
    choices: [
      { id: 'door', name: 'Door', brings: { w: 900, [ROWS_QTY_VARIABLE_ID]: 2, style: 'Plain' } },
      { id: 'window', name: 'Window' },
    ],
  },
  { id: 'w', name: 'W', kind: 'length', showInRow: true },
  {
    id: 'area',
    name: 'Area',
    kind: 'number',
    quantity: 'area',
    total: true,
    readOnly: true,
    default: { kind: 'formula', text: '[W] * 2' },
  },
  {
    id: 'style',
    name: 'Style',
    kind: 'choice',
    choices: [{ id: 'plain', name: 'Plain' }],
  },
]

const text = (_variable: RowsEditVariable, value: unknown) => String(value)

describe('a variable added, named and moved', () => {
  it('takes the first free name and a cell in the row', () => {
    expect(newRowsVariableName([{ name: 'variable 1' }])).toBe('Variable 2')
    expect(rowsVariableAdded(LIST, 'new').at(-1)).toEqual({
      id: 'new',
      name: 'Variable 1',
      kind: 'number',
      showInRow: true,
    })
  })

  it('refuses Qty in any case, a taken name, a blank and what a bracket would break (OP41, OP21)', () => {
    const field = { name: 'Sizes', variables: LIST }
    expect(rowsVariableNameRefusal(field, ' qty ')).toMatch(/row's quantity/)
    expect(rowsVariableNameRefusal(field, 'area')).toMatch(/already has/)
    expect(rowsVariableNameRefusal(field, 'area', 'area')).toBeNull()
    expect(rowsVariableNameRefusal(field, '  ')).toMatch(/needs a name/)
    expect(rowsVariableNameRefusal(field, 'A · B')).toMatch(/cannot hold/)
    expect(rowsVariableNameRefusal(field, 'Height')).toBeNull()
  })

  it('moves within the list, held at its ends', () => {
    expect(rowsVariableMoved(LIST, 'w', 0).map((entry) => entry.id)[0]).toBe('w')
    expect(
      rowsVariableMoved(LIST, 'w', 99)
        .map((entry) => entry.id)
        .at(-1),
    ).toBe('w')
  })

  it('takes a key given as undefined off the saved shape', () => {
    const next = rowsVariablePatched(LIST, 'w', { showInRow: undefined })
    expect('showInRow' in next[1]!).toBe(false)
  })
})

describe('what else an edit takes', () => {
  it('a removed variable takes what choices bring of it', () => {
    const next = rowsVariableRemoved(LIST, 'w')
    expect(next.map((entry) => entry.id)).toEqual(['type', 'area', 'style'])
    expect(next[0]!.choices![0]!.brings).toEqual({ [ROWS_QTY_VARIABLE_ID]: 2, style: 'Plain' })
  })

  it('a new kind drops what no longer fits; a formula and the Total stay from number to length', () => {
    const asLength = rowsVariableWithKind(LIST, 'area', 'length').find((v) => v.id === 'area')!
    expect(asLength).toMatchObject({ kind: 'length', total: true })
    expect(asLength.default).toEqual({ kind: 'formula', text: '[W] * 2' })
    expect(asLength.quantity).toBeUndefined()

    const asChoice = rowsVariableWithKind(LIST, 'area', 'choice').find((v) => v.id === 'area')!
    expect(asChoice).toMatchObject({ kind: 'choice', choices: [] })
    expect(asChoice.total).toBeUndefined()
    expect(asChoice.default).toBeUndefined()

    const broughtGone = rowsVariableWithKind(LIST, 'w', 'boolean')
    expect(broughtGone[0]!.choices![0]!.brings?.w).toBeUndefined()
  })

  it('a same kind changes nothing', () => {
    expect(rowsVariableWithKind(LIST, 'w', 'length')).toEqual(LIST)
  })

  it('Read-only on takes what choices bring of it, off gives nothing back (F23)', () => {
    const on = rowsVariableWithReadOnly(LIST, 'w', true)
    expect(on[1]!.readOnly).toBe(true)
    expect(on[0]!.choices![0]!.brings?.w).toBeUndefined()
    expect('readOnly' in rowsVariableWithReadOnly(on, 'w', false)[1]!).toBe(false)
  })
})

describe('a variable’s choices', () => {
  it('a rename follows into its default and into what brings it', () => {
    const renamed = rowsChoiceRenamed(LIST, 'type', 'door', ' Entry ')
    expect(renamed[0]!.choices![0]!.name).toBe('Entry')
    expect(renamed[0]!.default).toEqual({ kind: 'constant', value: 'Entry' })
    const style = rowsChoiceRenamed(LIST, 'style', 'plain', 'Fancy')
    expect(style[0]!.choices![0]!.brings?.style).toBe('Fancy')
  })

  it('a removal clears its default and what brings it', () => {
    const gone = rowsChoiceRemoved(LIST, 'type', 'door')
    expect(gone[0]!.choices!.map((choice) => choice.id)).toEqual(['window'])
    expect(gone[0]!.default).toBeUndefined()
    const style = rowsChoiceRemoved(LIST, 'style', 'plain')
    expect(style[0]!.choices![0]!.brings?.style).toBeUndefined()
  })

  it('adds last under a free name, and moves', () => {
    const added = rowsChoiceAdded(LIST, 'type', 'new')[0]!.choices!
    expect(added.at(-1)).toEqual({ id: 'new', name: 'Choice 1' })
    const moved = rowsChoiceMoved(LIST, 'type', 'window', 0)[0]!.choices!
    expect(moved[0]!.id).toBe('window')
  })
})

describe('words', () => {
  it('Brings reads Qty first, by the field’s own names', () => {
    expect(rowsBringsText(LIST, LIST[0]!.choices![0]!.brings, text)).toBe(
      'Qty ×2 · W 900 · Style Plain',
    )
    expect(rowsBringsText(LIST, { area: { kind: 'formula', text: '[W]' } }, text)).toBe(
      'Area = [W]',
    )
    expect(rowsBringsText(LIST, undefined, text)).toBe('')
  })

  it('the table’s last column: a formula, the choices, a constant, or nothing', () => {
    expect(rowsVariableSummary(LIST[2]!, text)).toBe('= [W] * 2')
    expect(rowsVariableSummary(LIST[0]!, text)).toBe('Door, Window (default Door)')
    expect(rowsVariableSummary(LIST[3]!, text)).toBe('Plain')
    expect(rowsVariableSummary(LIST[1]!, text)).toBe('')
    expect(
      rowsVariableSummary(
        { id: 'n', name: 'N', kind: 'number', default: { kind: 'constant', value: 2 } },
        text,
      ),
    ).toBe('2')
  })

  it('a typed unit is measured by its word, else a label', () => {
    expect(rowsVariableUnitPatch('Area')).toEqual({ quantity: 'area', unit: undefined })
    expect(rowsVariableUnitPatch(' lb ')).toEqual({ quantity: undefined, unit: 'lb' })
    expect(rowsVariableUnitPatch('')).toEqual({ quantity: undefined, unit: undefined })
    expect(rowsVariableUnitText({ quantity: 'volume' })).toBe('Volume')
    expect(rowsVariableUnitText({ unit: 'lb' })).toBe('lb')
    expect(rowsVariableUnitText({})).toBe('')
  })

  it('says what a name hides', () => {
    expect(rowsVariableHidesMessage(' Area ')).toContain("hides the object's [Area]")
  })
})

describe('what reads a variable (test cases 18 and 19)', () => {
  const before = { name: 'Sizes', variables: LIST }
  const after = {
    name: 'Holes',
    variables: rowsChoiceRenamed(
      rowsVariablePatched(LIST, 'area', { name: 'Net' }),
      'type',
      'door',
      'Entry',
    ),
  }

  it('a total, its filter and a filter’s value follow; what reads another field stays', () => {
    expect(withRowsReadsRenamed('[Sizes · Area | Type = Door] + [Other]', before, after)).toBe(
      '[Holes · Net | Type = Entry] + [Other]',
    )
    expect(withRowsReadsRenamed('[Other · Area]', before, after)).toBe('[Other · Area]')
  })

  it('knows a formula reads a total, filtered or not, and not the bare name', () => {
    const field = { name: 'Sizes' }
    const area = { name: 'Area' }
    expect(formulaReadsRowsTotal('[Sizes · Area] * 2', field, area)).toBe(true)
    expect(formulaReadsRowsTotal('[Sizes · Area | Type = Door]', field, area)).toBe(true)
    expect(formulaReadsRowsTotal('[Area] * 2', field, area)).toBe(false)
    expect(formulaReadsRowsTotal('[Sizes · Qty]', field, area)).toBe(false)
  })

  it('says who is left reading a total turned off', () => {
    const off = { name: 'Area' }
    expect(rowsTotalOffNotice({ name: 'Sizes' }, off, ['Volume'])).toContain(
      'Volume reads [Sizes · Area]',
    )
    expect(rowsTotalOffNotice({ name: 'Sizes' }, off, [])).toBeNull()
    expect(rowsTotalOffNotice({ name: 'Sizes' }, { ...off, total: true }, ['Volume'])).toBeNull()
  })

  it('rows held keep their ids, follow a renamed choice and lose what no longer fits', () => {
    const held = [
      {
        id: 'r1',
        values: { type: 'Door', w: 900, gone: 1, area: 'text', [ROWS_QTY_VARIABLE_ID]: 3 },
      },
    ]
    expect(rowsHeldFollowing(LIST, after.variables, held)).toEqual([
      { id: 'r1', values: { type: 'Entry', w: 900, [ROWS_QTY_VARIABLE_ID]: 3 } },
    ])
  })
})
