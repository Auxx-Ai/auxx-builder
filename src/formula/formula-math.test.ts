/**
 * FI1 and FI4: trigonometry and roots in formulas, and a name read with a member (`[Stud].widthMm`,
 * a profile parameter's row size).
 */
import { describe, expect, it } from 'vitest'
import {
  checkFormulaKind,
  evaluateFormula,
  type FormulaMembers,
  type FormulaValue,
  formatFormula,
  formulaDependencies,
  isFormulaReservedWord,
  parseFormula,
  renameFormulaReference,
  scanFormula,
  unitFormulaSyntax,
} from './formula'

type Read = FormulaValue | FormulaMembers
const evaluate = (text: string, names: Record<string, Read> = {}) => {
  const parsed = parseFormula(text)
  if (!parsed.ok) throw new Error(parsed.error)
  return evaluateFormula(parsed.ast, (name) => names[name])
}
const valueOf = (text: string, names: Record<string, Read> = {}) => {
  const result = evaluate(text, names)
  if (!result.ok) throw new Error(result.error)
  return result.value as number
}

describe('trigonometry and roots (FI1)', () => {
  it('reads angles in degrees, as angle literals and angle parameters hold them', () => {
    expect(valueOf('sin(30°)')).toBeCloseTo(0.5, 12)
    expect(valueOf('cos(Pitch)', { Pitch: 60 })).toBeCloseTo(0.5, 12)
    expect(valueOf('tan(45)')).toBeCloseTo(1, 12)
    // A hex head's width across corners from its width across flats.
    expect(valueOf('AF / cos(30°)', { AF: 19.05 })).toBeCloseTo(19.05 / Math.cos(Math.PI / 6), 9)
  })

  it('is exact at quarter turns', () => {
    expect(valueOf('cos(90°)')).toBe(0)
    expect(valueOf('sin(180°)')).toBe(0)
    expect(valueOf('sin(-90°)')).toBe(-1)
    expect(valueOf('tan(180°)')).toBe(0)
  })

  it('gives inverse functions in degrees', () => {
    expect(valueOf('asin(0.5)')).toBeCloseTo(30, 9)
    expect(valueOf('acos(0)')).toBeCloseTo(90, 9)
    expect(valueOf('atan(1)')).toBeCloseTo(45, 9)
    expect(valueOf('atan2(Rise, Run)', { Rise: 100, Run: -100 })).toBeCloseTo(135, 9)
    // Round trip through degrees.
    expect(valueOf('asin(sin(Angle))', { Angle: 20 })).toBeCloseTo(20, 9)
  })

  it('takes roots and absolute values', () => {
    expect(valueOf('sqrt(Width * Width + Depth * Depth)', { Width: 300, Depth: 400 })).toBe(500)
    expect(valueOf('abs(Offset)', { Offset: -12.5 })).toBe(12.5)
  })

  it('refuses values outside a function’s domain as formula errors', () => {
    for (const text of ['sqrt(-1)', 'asin(2)', 'acos(-1.5)', 'tan(90°)', 'atan2(0, 0)']) {
      const result = evaluate(text)
      expect(result.ok, text).toBe(false)
    }
    // Floating-point noise at a domain edge is not a refusal.
    expect(valueOf('acos(Ratio)', { Ratio: 1 + 1e-13 })).toBeCloseTo(0, 9)
  })

  it('needs parentheses and the right number of values', () => {
    expect(parseFormula('sin').ok).toBe(false)
    expect(parseFormula('sqrt(1, 2)').ok).toBe(false)
    expect(parseFormula('atan2(1)').ok).toBe(false)
    const upper = parseFormula('ATAN2(a,b)')
    expect(upper.ok && formatFormula(upper.ast)).toBe('atan2(a, b)')
  })

  it('makes the function names reserved words', () => {
    for (const word of ['sin', 'Cos', 'TAN', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'abs'])
      expect(isFormulaReservedWord(word), word).toBe(true)
  })

  it('carries units through roots in unit formulas and refuses a unit inside sin', () => {
    const { syntax, units } = unitFormulaSyntax()
    const root = parseFormula('sqrt([Run] * [Rise])', syntax)
    if (!root.ok) throw new Error(root.error)
    const result = evaluateFormula(root.ast, () => ({ value: 4, unit: 'ft' }), { units })
    expect(result.ok && result).toMatchObject({ value: 4, unit: { ft: 1 } })
    // A unit whose powers do not halve has no root to give.
    const area = parseFormula('sqrt([Area])', syntax)
    if (!area.ok) throw new Error(area.error)
    expect(evaluateFormula(area.ast, () => ({ value: 16, unit: 'sf' }), { units }).ok).toBe(false)
    const sine = parseFormula('sin([Area])', syntax)
    if (!sine.ok) throw new Error(sine.error)
    expect(evaluateFormula(sine.ast, () => ({ value: 1, unit: 'sf' }), { units }).ok).toBe(false)
  })
})

describe('a name read with a member (FI4)', () => {
  const stud: FormulaMembers = { members: { widthMm: 38, heightMm: 89 }, what: 'profile' }

  it('parses a member after a bracketed or bare name; the name is the dependency', () => {
    const bracketed = parseFormula('[Wall stud].heightMm / 2')
    const bare = parseFormula('Stud.widthMm + 1')
    if (!bracketed.ok || !bare.ok) throw new Error('refused')
    expect(formulaDependencies(bracketed.ast)).toEqual(['Wall stud'])
    expect(formulaDependencies(bare.ast)).toEqual(['Stud'])
    expect(formatFormula(bracketed.ast)).toBe('[Wall stud].heightMm / 2')
  })

  it('reads the member, matched exactly or without regard to case', () => {
    expect(valueOf('[Stud].heightMm - Stud.widthMm', { Stud: stud })).toBe(51)
    expect(valueOf('[Stud].WIDTHMM', { Stud: stud })).toBe(38)
  })

  it('refuses an unknown member, a value read without one and a member of a plain value', () => {
    expect(evaluate('[Stud].d', { Stud: stud }).ok).toBe(false)
    expect(evaluate('[Stud] * 2', { Stud: stud }).ok).toBe(false)
    expect(evaluate('Width.d', { Width: 600 }).ok).toBe(false)
  })

  it('checks kinds: a profile parameter only through a member, other names never with one', () => {
    const kinds = (name: string) => ({ Stud: 'profile', Width: 'length' })[name]
    const check = (text: string) => {
      const parsed = parseFormula(text)
      if (!parsed.ok) throw new Error(parsed.error)
      return checkFormulaKind(parsed.ast, 'length', kinds)
    }
    expect(check('[Stud].widthMm * 2')).toBeNull()
    expect(check('[Stud] * 2')).not.toBeNull()
    expect(check('Width.widthMm')).not.toBeNull()
  })

  it('scans the member apart from the name, so renaming the name keeps it', () => {
    const tokens = scanFormula('[Stud].widthMm')
    expect(tokens.map((token) => token.kind)).toEqual(['name', 'member'])
    expect(renameFormulaReference('[Stud].widthMm + Stud.heightMm', {}, 'Stud', 'Wall stud')).toBe(
      '[Wall stud].widthMm + [Wall stud].heightMm',
    )
  })

  it('leaves a dot before digits and dotted-name syntaxes as they were', () => {
    expect(parseFormula('[A].5').ok).toBe(false)
    const dotted = parseFormula('order.qty * 2', { dottedNames: true })
    if (!dotted.ok) throw new Error(dotted.error)
    expect(formulaDependencies(dotted.ast)).toEqual(['order.qty'])
  })
})
