/**
 * A Rows field's variables on the book's side (test cases 18 and 19): the template editor's edits
 * through `editField(id, { variables })`, its formula pickers and what it refuses. Made-up values.
 */
import { describe, expect, it } from 'vitest'
import {
  rowsChoiceRenamed,
  rowsVariablePatched,
  rowsVariableRemoved,
} from '../project-records/rows-variable-edits'
import {
  bookFormulaCheck,
  bookFormulaTokens,
  bookTotalOffNotice,
  bookVariableFormulaCheck,
  bookVariableFormulaTokens,
  bookVariableHides,
  bookVariableRemovalRefusal,
} from './book-field-formula'
import { TAKEOFF_REPEAT_ID, type TakeoffTemplateField } from './contract/fields'
import { EMPTY_TAKEOFF_TEMPLATE, type TakeoffTemplate } from './contract/template'
import { editFieldFollowingRows as editField } from './template-rows-following'
import {
  bandLimitFromText,
  bandLimitsText,
  bandLimitText,
  bandLimitUnit,
  bandOverText,
  bandUpToText,
} from './band-limits'

const OPENINGS: TakeoffTemplateField = {
  id: 'openings',
  name: 'Opening sizes',
  kind: 'rows',
  default: {
    kind: 'constant',
    value: [{ id: 'r1', values: { type: 'Door', w: 900, [TAKEOFF_REPEAT_ID]: 2 } }],
  },
  variables: [
    {
      id: 'type',
      name: 'Type',
      kind: 'choice',
      choices: [{ id: 'door', name: 'Door', brings: { w: 900 } }],
    },
    { id: 'w', name: 'W', kind: 'length', showInRow: true },
    {
      id: 'area',
      name: 'Area',
      kind: 'number',
      total: true,
      default: { kind: 'formula', text: '[W] * [Thickness]' },
    },
  ],
}
const NET: TakeoffTemplateField = {
  id: 'net',
  name: 'Net',
  kind: 'number',
  default: { kind: 'formula', text: '[Opening sizes · Area | Type = Door] * 2' },
}
const THICK: TakeoffTemplateField = { id: 'thick', name: 'Thickness', kind: 'length' }
const TEMPLATE: TakeoffTemplate = { ...EMPTY_TAKEOFF_TEMPLATE, fields: [OPENINGS, NET, THICK] }

const fieldIn = (template: TakeoffTemplate, id: string) =>
  template.fields!.find((entry) => entry.id === id)!
const variableIn = (template: TakeoffTemplate, id: string) =>
  fieldIn(template, 'openings').variables!.find((entry) => entry.id === id)!

describe('editing variables through the field', () => {
  it('case 19: a rename reaches a total’s reads and a sibling’s formula', () => {
    const next = editField('openings', {
      variables: rowsVariablePatched(OPENINGS.variables!, 'w', { name: 'Width' }),
    })(TEMPLATE)
    expect(variableIn(next, 'area').default).toEqual({
      kind: 'formula',
      text: '[Width] * [Thickness]',
    })
    const area = editField('openings', {
      variables: rowsVariablePatched(OPENINGS.variables!, 'area', { name: 'Hole' }),
    })(TEMPLATE)
    expect(fieldIn(area, 'net').default).toEqual({
      kind: 'formula',
      text: '[Opening sizes · Hole | Type = Door] * 2',
    })
  })

  it('a choice renamed follows in a filter and in rows held as a default', () => {
    const next = editField('openings', {
      variables: rowsChoiceRenamed(OPENINGS.variables!, 'type', 'door', 'Entry'),
    })(TEMPLATE)
    expect(fieldIn(next, 'net').default).toEqual({
      kind: 'formula',
      text: '[Opening sizes · Area | Type = Entry] * 2',
    })
    expect(fieldIn(next, 'openings').default).toEqual({
      kind: 'constant',
      value: [{ id: 'r1', values: { type: 'Entry', w: 900, [TAKEOFF_REPEAT_ID]: 2 } }],
    })
  })

  it('a variable gone leaves rows held with their ids and without its value', () => {
    const next = editField('openings', {
      variables: rowsVariableRemoved(OPENINGS.variables!, 'w'),
    })(TEMPLATE)
    expect(fieldIn(next, 'openings').default).toEqual({
      kind: 'constant',
      value: [{ id: 'r1', values: { type: 'Door', [TAKEOFF_REPEAT_ID]: 2 } }],
    })
  })

  it('the field renamed follows into reads of its totals', () => {
    const next = editField('openings', { name: 'Holes' })(TEMPLATE)
    expect(fieldIn(next, 'net').default).toEqual({
      kind: 'formula',
      text: '[Holes · Area | Type = Door] * 2',
    })
  })

  it('another field renamed follows in a variable’s formula, unless a variable hides the name', () => {
    const next = editField('thick', { name: 'Depth' })(TEMPLATE)
    expect(variableIn(next, 'area').default).toEqual({ kind: 'formula', text: '[W] * [Depth]' })
    const hidden: TakeoffTemplate = {
      ...TEMPLATE,
      fields: [
        {
          ...OPENINGS,
          variables: [...OPENINGS.variables!, { id: 'local', name: 'Thickness', kind: 'length' }],
        },
        NET,
        THICK,
      ],
    }
    const kept = editField('thick', { name: 'Depth' })(hidden)
    expect(variableIn(kept, 'area').default).toEqual({
      kind: 'formula',
      text: '[W] * [Thickness]',
    })
  })
})

describe('Total off and removal', () => {
  it('case 18: Total off shows the reader’s problem and says who', () => {
    const off = editField('openings', {
      variables: rowsVariablePatched(OPENINGS.variables!, 'area', { total: undefined }),
    })(TEMPLATE)
    const text = '[Opening sizes · Area] * 2'
    const fields = off.fields!
    expect(bookFormulaCheck(off, NET, fields)(text)[0]?.message).toMatch(/Total off/)
    expect(bookTotalOffNotice(off, fieldIn(off, 'openings'), variableIn(off, 'area'))).toContain(
      'Net reads [Opening sizes · Area]',
    )
    expect(bookTotalOffNotice(TEMPLATE, OPENINGS, variableIn(TEMPLATE, 'area'))).toBeNull()
  })

  it('refuses removing what a formula reads, by name in its field or by its total', () => {
    expect(bookVariableRemovalRefusal(TEMPLATE, OPENINGS, variableIn(TEMPLATE, 'w'))).toContain(
      'Opening sizes · Area',
    )
    expect(bookVariableRemovalRefusal(TEMPLATE, OPENINGS, variableIn(TEMPLATE, 'area'))).toContain(
      'Net',
    )
    // A filter reads a variable too (OP42).
    expect(bookVariableRemovalRefusal(TEMPLATE, OPENINGS, variableIn(TEMPLATE, 'type'))).toContain(
      'Net',
    )
    expect(
      bookVariableRemovalRefusal(TEMPLATE, OPENINGS, { id: 'free', name: 'Free', kind: 'number' }),
    ).toBeNull()
  })
})

describe('the book’s formula editors', () => {
  const fields = TEMPLATE.fields!

  it('a variable’s offers local names first, less what they hide', () => {
    const tokens = bookVariableFormulaTokens(fields, OPENINGS, 'area')
    expect(tokens.slice(0, 2).map((token) => [token.name, token.group])).toEqual([
      ['Type', 'Opening sizes'],
      ['W', 'Opening sizes'],
    ])
    expect(tokens.filter((token) => token.name === 'Area')).toEqual([])
  })

  it('says when a local name hides an object’s (OP44)', () => {
    expect(bookVariableHides(fields, 'Area')).toContain("hides the object's [Area]")
    expect(bookVariableHides(fields, 'Thickness')).toContain('[Thickness]')
    expect(bookVariableHides(fields, 'W')).toBeNull()
  })

  it('checks a local name as the row’s', () => {
    const check = bookVariableFormulaCheck(
      TEMPLATE,
      OPENINGS,
      { id: 'area', name: 'Area', kind: 'number' },
      fields,
    )
    expect(check('[W] * [Thickness]')).toEqual([])
    expect(check('[Area]')[0]?.message).toMatch(/reads itself/)
  })

  it('groups totals under the field’s name', () => {
    const totals = bookFormulaTokens(fields, 'net').filter(
      (token) => token.group === 'Opening sizes',
    )
    expect(totals.map((token) => token.name)).toEqual([
      'Opening sizes · Qty',
      'Opening sizes · Area',
    ])
  })
})

describe('band-limits', () => {
  const BAY_HEIGHT = { kind: 'length' as const }
  const STARTER_BANDS = [1828.8000000000002, 3657.6000000000004, 6096, 9144]

  describe('band limits in words (MC14, mockup A)', () => {
    it('reads a stored length in ft or m, never as the stored number', () => {
      const feet = bandLimitUnit(BAY_HEIGHT, undefined, 'imperial')
      expect(STARTER_BANDS.map((limit) => bandLimitText(limit, feet))).toEqual([
        '6 ft',
        '12 ft',
        '20 ft',
        '30 ft',
      ])
      expect(bandLimitsText(STARTER_BANDS, feet)).toBe('Limits: 6 ft, 12 ft, 20 ft, 30 ft')
      expect(bandUpToText(STARTER_BANDS[0]!, feet)).toBe('Up to 6 ft')
      expect(bandOverText(9144, feet)).toBe('Over 30 ft')
      expect(
        bandLimitText(1828.8000000000002, bandLimitUnit(BAY_HEIGHT, undefined, 'metric')),
      ).toBe('1.829 m')
    })

    it('reads limits kept in the assemblies’ unit, or the field’s, as kept', () => {
      expect(bandLimitText(14, bandLimitUnit({ kind: 'length' }, 'ft'))).toBe('14 ft')
      expect(bandLimitText(14, bandLimitUnit({ kind: 'number', unit: 'in' }, undefined))).toBe(
        '14 in',
      )
      expect(bandLimitText(2.5, bandLimitUnit({ kind: 'number' }, undefined))).toBe('2.5')
      expect(bandLimitText(12345.6789, bandLimitUnit({ kind: 'number' }, undefined))).toBe(
        '12,345.679',
      )
      expect(
        bandLimitText(
          92_903.04 * 100,
          bandLimitUnit({ kind: 'number', quantity: 'area' }, undefined),
        ),
      ).toBe('100 sf')
    })

    it('takes a typed limit in the unit it reads in, back to the kept number', () => {
      const feet = bandLimitUnit(BAY_HEIGHT, undefined, 'imperial')
      expect(bandLimitFromText('6', feet)).toBeCloseTo(1828.8, 9)
      expect(bandLimitFromText('14 ft', feet)).toBeCloseTo(14 * 304.8, 9)
      expect(bandLimitFromText("14'", feet)).toBeCloseTo(14 * 304.8, 9)
      expect(bandLimitFromText('168 in', feet)).toBeCloseTo(14 * 304.8, 9)
      expect(bandLimitFromText('1,000', feet)).toBeCloseTo(304_800, 6)
      expect(bandLimitFromText('abc', feet)).toBeNull()
      expect(bandLimitFromText('14 bags', feet)).toBeNull()
      const kept = bandLimitUnit({ kind: 'length' }, 'ft')
      expect(bandLimitFromText('16', kept)).toBe(16)
      expect(bandLimitFromText('16 ft', kept)).toBe(16)
      // A typed value reads back as typed: no stored float noise is shown.
      expect(bandLimitText(bandLimitFromText('6', feet)!, feet)).toBe('6 ft')
    })
  })
})
