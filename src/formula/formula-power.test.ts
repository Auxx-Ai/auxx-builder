/**
 * RFD13: the power operator `^` that Revit family formulas use.
 */
import { describe, expect, it } from 'vitest'
import { ESTIMATING_UNITS } from '../units/estimating'
import {
  checkFormulaKind,
  evaluateFormula,
  type FormulaQuantity,
  type FormulaSyntax,
  type FormulaValue,
  formatFormula,
  formulaDependencies,
  parseFormula,
  scanFormula,
  unitFormulaSyntax,
} from './formula'

type Read = FormulaValue | FormulaQuantity
const parse = (text: string, syntax: FormulaSyntax = {}) => {
  const parsed = parseFormula(text, syntax)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.ast
}
const run = (text: string, names: Record<string, Read> = {}) =>
  evaluateFormula(parse(text), (name) => names[name])
const valueOf = (text: string, names: Record<string, Read> = {}) => {
  const result = run(text, names)
  if (!result.ok) throw new Error(result.error)
  return result.value as number
}
const KINDS: Record<string, string> = { a: 'length', b: 'length', n: 'number', flag: 'boolean' }
const kindError = (text: string, expected: 'length' | 'number' = 'number') =>
  checkFormulaKind(parse(text), expected, (name) => KINDS[name])

describe('the power operator', () => {
  it('binds tighter than * and /, right-associative, looser than nothing but values', () => {
    expect(valueOf('2 ^ 3')).toBe(8)
    expect(valueOf('2 * 3 ^ 2')).toBe(18)
    expect(valueOf('36 / 3^2')).toBe(4)
    expect(valueOf('2^3^2')).toBe(512)
    expect(valueOf('(2^3)^2')).toBe(64)
    expect(valueOf('1 + 2^2')).toBe(5)
  })

  it('applies unary minus after the power, and the exponent may carry a sign', () => {
    expect(valueOf('-2^2')).toBe(-4)
    expect(valueOf('(-2)^2')).toBe(4)
    expect(valueOf('2^-1')).toBe(0.5)
    expect(valueOf('-n^2', { n: 3 })).toBe(-9)
  })

  it('reads a length squared under sqrt exactly as a * a', () => {
    const names = { a: 3, b: 4 }
    expect(valueOf('sqrt(a^2 + b^2)', names)).toBe(valueOf('sqrt(a*a + b*b)', names))
    expect(valueOf('sqrt(a^2 + b^2)', names)).toBe(5)
    expect(kindError('sqrt(a^2 + b^2)', 'length')).toBe(kindError('sqrt(a*a + b*b)', 'length'))
    expect(kindError('sqrt(a^2 + b^2)', 'length')).toBeNull()
    expect(kindError('300mm ^ 2')).toBeNull()
    expect(kindError('a ^ -2')).toBeNull()
  })

  it('refuses a length exponent, a non-whole power of a length and yes/no operands', () => {
    expect(kindError('2 ^ a')).toMatch(/\^/)
    expect(kindError('n ^ 300mm')).toMatch(/\^/)
    expect(kindError('a ^ 0.5')).toMatch(/\^/)
    expect(kindError('a ^ n')).toMatch(/\^/)
    expect(kindError('flag ^ 2')).toMatch(/\^/)
    expect(kindError('n ^ 0.5')).toBeNull()
    expect(run('yes ^ 2').ok).toBe(false)
  })

  it('is a formula error when the result is no finite number', () => {
    expect(run('(-8)^(1/3)').ok).toBe(false)
    expect(run('10^400').ok).toBe(false)
    expect(run('0^-1').ok).toBe(false)
    expect(run('sqrt(-1)').ok).toBe(false)
  })

  it('formats canonically with minimal parentheses, and the text reads back the same', () => {
    const cases: [string, string][] = [
      ['a^2', 'a ^ 2'],
      ['2^3^2', '2 ^ 3 ^ 2'],
      ['(2^3)^2', '(2 ^ 3) ^ 2'],
      ['-2^2', '-2 ^ 2'],
      ['(-2)^2', '(-2) ^ 2'],
      ['2^(-1)', '2 ^ -1'],
      ['(a*b)^2', '(a * b) ^ 2'],
      ['a*(b^2)', 'a * b ^ 2'],
      ['2^(1+n)', '2 ^ (1 + n)'],
    ]
    for (const [text, canonical] of cases) {
      const formatted = formatFormula(parse(text))
      expect(formatted).toBe(canonical)
      expect(parse(formatted)).toEqual(parse(text))
    }
  })

  it('reads both sides as dependencies and scans `^` as an operator', () => {
    expect(formulaDependencies(parse('Base ^ Exp'))).toEqual(['Base', 'Exp'])
    const tokens = scanFormula('a^2')
    expect(tokens.find((token) => token.raw === '^')?.kind).toBe('operator')
  })

  it('is core syntax in every dialect', () => {
    expect(parseFormula('[Width] ^ 2', { bracketedNamesOnly: true, decimalComma: true }).ok).toBe(
      true,
    )
    expect(parseFormula('Width ^ 2 > 4', { conditionalOperator: true }).ok).toBe(true)
  })

  it('raises a unit like repeated multiplication, and refuses a unit that cannot be raised', () => {
    const { syntax, units } = unitFormulaSyntax([...ESTIMATING_UNITS])
    const scope: Record<string, Read> = { W: { value: 12, unit: 'in' } }
    const unitRun = (text: string) =>
      evaluateFormula(parse(text, syntax), (name) => scope[name], { units })
    expect(unitRun('[W] ^ 2')).toEqual(unitRun('[W] * [W]'))
    expect(unitRun('[W] ^ 0.5').ok).toBe(false)
    expect(unitRun('2 ^ [W]').ok).toBe(false)
  })
})
