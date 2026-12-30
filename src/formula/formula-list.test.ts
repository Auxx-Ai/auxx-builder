import { describe, expect, it } from 'vitest'
import { evaluateFormula, formulaDependencies, parseFormula, unitFormulaSyntax } from './formula'
import {
  compileFormulaList,
  type FormulaListEntry,
  formulaListProblems,
  formulaListReads,
  formulaWithValues,
} from './formula-list'

const { syntax, units } = unitFormulaSyntax()
const row = (name: string, formula: string): FormulaListEntry => ({ id: name, name, formula })

/** `text` evaluated with `list` read in place. */
function read(
  text: string,
  list: readonly FormulaListEntry[],
  values: Readonly<Record<string, number | { value: number; unit: string }>>,
) {
  const parsed = parseFormula(text, syntax)
  if (!parsed.ok) throw new Error(parsed.error)
  const ast = compileFormulaList(list, syntax).expand(parsed.ast)
  return evaluateFormula(ast, (name) => values[name], { units })
}

describe('a row is read in place', () => {
  const values = {
    Height: { value: 10, unit: 'ft' },
    Deck: { value: 8, unit: 'in' },
    Length: { value: 33.3, unit: 'lf' },
  }

  it('gives what its text written out gives, value and unit, to the last bit', () => {
    const list = [row('Net', '[Height] - [Deck] / 12'), row('Face', '[Length] * [Net]')]
    expect(read('[Face] * 1.07 / 27', list, values)).toEqual(
      read('[Length] * ([Height] - [Deck] / 12) * 1.07 / 27', [], values),
    )
  })

  it('does not reach a branch not taken: a row that divides by zero is no error there', () => {
    const list = [row('Ratio', '[Length] / [None]')]
    const zero = { ...values, None: 0 }
    expect(read('if([None] > 0, [Ratio], 7)', list, zero)).toEqual({ ok: true, value: 7 })
    expect(read('if([None] > 0, [Length] / [None], 7)', [], zero)).toEqual({ ok: true, value: 7 })
    expect(read('[Ratio]', list, zero)).toEqual(read('[Length] / [None]', [], zero))
  })

  it('still needs every name it reads, as written-out text does, branch or not', () => {
    const list = [row('Ratio', '[Length] / [Gone]')]
    const inPlace = read('if(1 > 2, [Ratio], 7)', list, values)
    expect(inPlace).toEqual(read('if(1 > 2, [Length] / [Gone], 7)', [], values))
    expect(inPlace).toEqual({ ok: false, error: 'Unknown parameter Gone' })
  })

  it('reads the rows before it only, so a list has no cycle', () => {
    const list = [row('A', '[B] + 1'), row('B', '[A] + 1'), row('C', '[C] + 1')]
    expect(read('[A]', list, { B: 5 })).toEqual({ ok: true, value: 6 })
    expect(read('[B]', list, { B: 5 })).toEqual({ ok: true, value: 7 })
    expect(read('[C]', list, { B: 5 })).toEqual({ ok: false, error: 'Unknown parameter C' })
  })

  it('takes a long chain that reads each row twice in its length, not in powers', () => {
    const list = [row('R0', '[X]')]
    for (let at = 1; at <= 200; at++) list.push(row(`R${at}`, `[R${at - 1}] + [R${at - 1}]`))
    const parsed = parseFormula('[R200]', syntax)
    if (!parsed.ok) throw new Error(parsed.error)
    const ast = compileFormulaList(list, syntax).expand(parsed.ast)
    expect(formulaDependencies(ast)).toEqual(['X'])
    expect(evaluateFormula(ast, () => 1, { units })).toEqual({ ok: true, value: 2 ** 200 })
  })

  it('leaves out a name the host holds, and a second row of a name', () => {
    const list = [row('Height', '1'), row('Net', '2'), row('net', '3')]
    const compiled = compileFormulaList(list, syntax, (key) => key === 'height')
    expect(compiled.rows.map((entry) => !!entry.node)).toEqual([false, true, false])
  })

  it('a row that does not parse has no value, and its error stays with it', () => {
    const compiled = compileFormulaList([row('Bad', '1 +')], syntax)
    expect(compiled.rows[0].node).toBeUndefined()
    expect(compiled.rows[0].error).toBeTruthy()
  })
})

describe('the list by its own rule', () => {
  const problems = (list: readonly FormulaListEntry[], taken: string[] = []) =>
    formulaListProblems(list, syntax, (key) => taken.includes(key)).map((entry) => entry.message)

  it('says what cannot stand', () => {
    expect(problems([row('A', '[B]'), row('B', '1')])).toEqual([
      'A reads [B], which comes later on the list.',
    ])
    expect(problems([row('A', '[a] + 1')])).toEqual(['A reads itself.'])
    expect(problems([row('A', '1'), row('a', '2')])).toEqual(['Two formulas are named a.'])
    expect(problems([row('Height', '1')], ['height'])).toEqual(['Height is already a variable.'])
    expect(problems([row(' ', '1')])).toEqual(['A formula needs a name.'])
    expect(problems([row('A', '1 +')])).toHaveLength(1)
    expect(problems([row('A', '[X]'), row('B', '[A]')])).toEqual([])
  })

  it('names what a row reads through the rows before it', () => {
    const list = compileFormulaList([row('A', '[X]'), row('B', '[A] * [Y]')], syntax)
    expect(formulaListReads(list, 'B')).toEqual(new Set(['x', 'y']))
    expect(formulaListReads(list, 'Nope')).toBeUndefined()
  })
})

describe('a formula with its numbers', () => {
  it('puts each value in, and leaves a name with none', () => {
    const values: Record<string, number | string> = { height: 10, 'deck thickness': 8.1234567 }
    expect(
      formulaWithValues('[Height] - [Deck thickness] / 12 + [Gone]', syntax, (name) => {
        return values[name.toLowerCase()]
      }),
    ).toBe('10 - 8.1235 / 12 + [Gone]')
    expect(formulaWithValues('if([Soil] = "A", 1, 2)', syntax, () => 'A')).toBe(
      'if("A" = "A", 1, 2)',
    )
  })
})

describe('formulaWithValues with units', () => {
  it('writes a quantity with its unit', () => {
    const read = (name: string) =>
      name === 'Height' ? { value: 10, unit: 'ft' } : { value: 8, unit: 'in' }
    expect(formulaWithValues('[Height] - [Deduct above]', {}, read)).toBe('10 ft - 8 in')
  })
})
