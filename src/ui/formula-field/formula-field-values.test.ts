import { describe, expect, it } from 'vitest'
import { FIELD_FORMULA_SYNTAX } from '../../formula/condition-formula'
import {
  type FormulaToken,
  pickerItems,
  resolveReference,
  type ResolveReference,
  tableIndex,
  tokenIndex,
  valueInsertText,
  valueLiteralAt,
  valuePickerGroups,
  valueTokenBefore,
} from './formula-field-model'

const syntax = FIELD_FORMULA_SYNTAX
const fire: FormulaToken = {
  kind: 'field',
  id: 'fire',
  name: 'Fire rating',
  group: 'Fields',
  values: [
    { value: '1 hr', count: 4, quoted: true },
    { value: '2 hr', count: 12, quoted: true },
    { value: '', label: 'No value', count: 3, quoted: true },
  ],
}
const height: FormulaToken = {
  kind: 'field',
  id: 'h',
  name: 'Height',
  group: 'Fields',
  values: [{ value: '3000', label: '3000 mm' }],
}
const mark: FormulaToken = { kind: 'field', id: 'm', name: 'Mark', group: 'Fields' }
const tokens = [fire, height, mark]
const names = tokenIndex(tokens)
const resolve: ResolveReference = (reference) =>
  resolveReference(reference, names, tableIndex(tokens))

describe('the value position before the caret', () => {
  it('offers the values of its name after a comparison operator', () => {
    const cases: readonly [string, FormulaToken][] = [
      ['[Fire rating] =', fire],
      ['[Fire rating] = ', fire],
      ['[Fire rating]!=', fire],
      ['[Mark] = "a" or [Fire rating] >=', fire],
      ['[Height] <= ', height],
      ['[Height] <', height],
    ]
    for (const [before, token] of cases) {
      expect(valueTokenBefore(before, syntax, resolve), before).toBe(token)
    }
  })

  it('offers no values outside a comparison against a valued field', () => {
    for (const before of [
      '[Mark] = ',
      '[Fire rating] + ',
      '[Fire rating] = "1 hr"',
      '[Fire rating] = "',
      '[Fire rating]',
      '[Unknown] = ',
      '2 = ',
      '',
    ]) {
      expect(valueTokenBefore(before, syntax, resolve), before).toBeUndefined()
    }
  })
})

describe('the value literal under a click or the caret', () => {
  const text = '[Fire rating] = "1 hr" or [Height] >= 3000 or [Mark] = "x"'
  const quoted = text.indexOf('"1 hr"')
  const number = text.indexOf('3000')

  it('finds a quoted value after a comparison on a name with values, edges included', () => {
    for (const offset of [quoted, quoted + 3, quoted + 6])
      expect(valueLiteralAt(text, offset, syntax, resolve)).toEqual({
        token: fire,
        from: quoted,
        to: quoted + 6,
        value: '1 hr',
      })
  })

  it('finds a value written as it is', () => {
    expect(valueLiteralAt(text, number + 2, syntax, resolve)).toMatchObject({
      token: height,
      from: number,
      to: number + 4,
      value: '3000',
    })
  })

  it('takes the literal at an edge it shares with the comparison', () => {
    expect(valueLiteralAt('[Height]=3000', 9, syntax, resolve)?.from).toBe(9)
  })

  it('reads an unclosed value as typed so far', () => {
    expect(valueLiteralAt('[Fire rating] = "2 h', 19, syntax, resolve)?.value).toBe('2 h')
  })

  it('counts only offsets strictly inside when asked (Enter after a value commits)', () => {
    expect(valueLiteralAt(text, quoted + 6, syntax, resolve, { inside: true })).toBeNull()
    expect(valueLiteralAt(text, quoted + 3, syntax, resolve, { inside: true })?.token).toBe(fire)
  })

  it('ignores names without values, other places and a name before the comparison', () => {
    expect(valueLiteralAt(text, text.lastIndexOf('"x"') + 1, syntax, resolve)).toBeNull()
    expect(valueLiteralAt(text, text.indexOf(' or ') + 2, syntax, resolve)).toBeNull()
    expect(valueLiteralAt(text, 3, syntax, resolve)).toBeNull()
    expect(valueLiteralAt('"1 hr" = [Fire rating]', 2, syntax, resolve)).toBeNull()
  })
})

describe('the value groups', () => {
  it('lists the values under the name with every count, in order', () => {
    const groups = valuePickerGroups(fire, '')
    expect(groups).toHaveLength(1)
    expect(groups[0].heading).toContain('Fire rating')
    const items = pickerItems(groups)
    expect(items.map((item) => item.kind === 'value' && item.item.value)).toEqual(
      fire.values!.map((value) => value.value),
    )
    expect(items.some((item) => item.kind === 'value' && item.checked)).toBe(false)
  })

  it('filters by the query without its quotes, by label or value', () => {
    const values = (query: string) =>
      pickerItems(valuePickerGroups(fire, query)).map(
        (item) => item.kind === 'value' && item.item.value,
      )
    expect(values('"2')).toEqual(['2 hr'])
    expect(values('no val')).toEqual([''])
    expect(values(' hr" ')).toEqual(['1 hr', '2 hr'])
    expect(values('"9')).toEqual([])
  })

  it('checks the value written now', () => {
    const checked = pickerItems(valuePickerGroups(fire, '', '2 hr')).filter(
      (item) => item.kind === 'value' && item.checked,
    )
    expect(checked).toHaveLength(1)
    expect(checked[0].kind === 'value' && checked[0].item.value).toBe('2 hr')
  })
})

describe('the inserted value', () => {
  const [oneHour] = fire.values!
  const [metres] = height.values!

  it('quotes text and writes numbers as they are, a space after', () => {
    expect(valueInsertText(oneHour, '[Fire rating] = ')).toBe('"1 hr" ')
    expect(valueInsertText(metres, '[Height] > ')).toBe('3000 ')
  })

  it('adds a space after a comparison written without one', () => {
    expect(valueInsertText(oneHour, '[Fire rating] =')).toBe(' "1 hr" ')
  })

  it('swaps a literal for the value alone', () => {
    expect(valueInsertText(oneHour, '[Fire rating] = ', true)).toBe('"1 hr"')
  })
})
