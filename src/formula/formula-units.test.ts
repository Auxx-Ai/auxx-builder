import { describe, expect, it } from 'vitest'
import { FIELD_FORMULA_SYNTAX } from './condition-formula'
import {
  evaluateFormula,
  formatFormulaUnit,
  formulaUnitDimension,
  parseFormula,
  unitFormulaSyntax,
} from './formula'
import {
  checkFormulaUnits,
  type FormulaReadKind,
  takeoffBaseUnit,
  takeoffQuantityUnit,
  writeFormulaUnits,
} from './formula-units'

const KINDS: Readonly<Record<string, FormulaReadKind>> = {
  Length: takeoffQuantityUnit('length'),
  Width: takeoffQuantityUnit('length'),
  Height: takeoffQuantityUnit('length'),
  Deduct: takeoffQuantityUnit('length'),
  Area: takeoffQuantityUnit('area'),
  'Object Area': takeoffQuantityUnit('area'),
  'Solid area': takeoffQuantityUnit('area'),
  Volume: takeoffQuantityUnit('volume'),
  Count: takeoffQuantityUnit('count'),
  Waste: {},
  Cover: {},
  Phase: 'unknown',
}
const kindOf = (name: string): FormulaReadKind => KINDS[name] ?? 'unknown'

const check = (text: string) => {
  const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
  if (!parsed.ok) throw new Error(parsed.error)
  return checkFormulaUnits(parsed.ast, kindOf)
}
const dimensionOf = (text: string) => {
  const result = check(text)
  if (!result.ok || result.unit === 'unknown') throw new Error(`${text}: no unit`)
  return formulaUnitDimension(result.unit, takeoffBaseUnit).dimension
}

describe('the shared engine, as it stands (step 1 of PO-4a)', () => {
  const { syntax, units } = unitFormulaSyntax(undefined, { bracketedNamesOnly: true })
  const reads: Record<string, { value: number; unit: string }> = {
    Volume: { value: 27, unit: 'cy' },
    Area: { value: 100, unit: 'sf' },
    Length: { value: 10, unit: 'lf' },
  }
  const run = (text: string) => {
    const parsed = parseFormula(text, syntax)
    if (!parsed.ok) throw new Error(parsed.error)
    return evaluateFormula(parsed.ast, (name) => reads[name], { units })
  }
  const unitOf = (result: ReturnType<typeof run>) => (result.ok ? result.unit : undefined)
  it('works Volume / Area out as a length, and SF / CY as area over volume', () => {
    const thick = run('[Volume] / [Area]')
    expect(thick).toMatchObject({ ok: true, unit: { cy: 1, sf: -1 } })
    const { dimension, factor } = formulaUnitDimension(unitOf(thick), units)
    expect(dimension).toEqual({ length: 1 })
    // 27 cy over 100 sf is 0.27 cy per sf, 0.27 × 8.2296 m.
    expect((Number(thick.ok && thick.value) * factor) / 0.0254).toBeCloseTo(87.48, 6)
    const rate = run('[Area] / [Volume]')
    expect(formatFormulaUnit(unitOf(rate))).toBe('sf/cy')
    expect(formulaUnitDimension(unitOf(rate), units).dimension).toEqual({
      length: -1,
    })
  })
  it('refuses lf + sf and a comparison across dimensions', () => {
    expect(run('[Length] + [Area]')).toMatchObject({ ok: false })
    expect(run('[Area] > 50lf')).toMatchObject({ ok: false })
    expect(run('[Area] > 50sf')).toMatchObject({ ok: true })
  })
  it('lets through what the takeoff rule refuses, so that rule is a check of its own', () => {
    // A bare number beside a unit, and the branch not taken.
    expect(run('[Area] > 50')).toMatchObject({ ok: true })
    expect(run('if([Area] > 5sf, [Area], [Length])')).toMatchObject({ ok: true })
    // The field syntax's literals carry no unit into the evaluator at all.
    const parsed = parseFormula('[Area] + 3 cy', FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) throw new Error(parsed.error)
    expect(evaluateFormula(parsed.ast, (name) => reads[name])).toMatchObject({ ok: true })
  })
})

describe('checkFormulaUnits (PO32, PO35)', () => {
  it('works the kind out from the formula', () => {
    expect(dimensionOf('[Volume] / [Area]')).toEqual({ length: 1 })
    expect(dimensionOf('[Area] / [Volume]')).toEqual({ length: -1 })
    expect(dimensionOf('[Solid area] * [Height]')).toEqual({ length: 3 })
    expect(dimensionOf('[Area] / 1 ft²')).toEqual({})
    expect(dimensionOf('[Count] * [Length]')).toEqual({ length: 1 })
  })
  it('refuses two kinds, as typed, in any branch', () => {
    expect(check('[Volume] + [Area]')).toMatchObject({
      ok: false,
      error: "Can't add a volume and an area.",
    })
    expect(check('[Area] > [Length]')).toMatchObject({
      ok: false,
      error: "Can't compare an area with a length.",
    })
    expect(check('if([Count] > 1, [Area], [Length])').ok).toBe(false)
    expect(check('[Area] + [Count]')).toMatchObject({ error: "Can't add an area and a count." })
    expect(check('[Width] + [Cover]')).toMatchObject({
      error: "Can't add a length and a plain number.",
    })
  })
  it('lets a bare number only scale', () => {
    for (const passes of [
      '[Width] / 2',
      '2 * [Width] * 12',
      '[Area] > 50 sf',
      '[Width] + 100mm',
      '[Width] > 10 lf',
      '[Length] + 8 in',
      '[Count] > 5',
      '[Count] + 1',
      '[Cover] + 1',
      '[Width] > 0',
    ])
      expect(check(passes).ok, passes).toBe(true)
    expect(check('[Area] > 50')).toMatchObject({
      ok: false,
      error: '50 needs a unit to compare with an area, such as 50 sf.',
    })
    expect(check('[Width] + 100')).toMatchObject({
      ok: false,
      error: '100 needs a unit to add to a length, such as 100 lf.',
    })
    expect(check('[Width] + 1 sf').ok).toBe(false)
  })
  it('passes every preset as it is written', () => {
    for (const preset of [
      '[Solid area] * [Height]',
      '[Length] * max(0, [Height] - [Deduct])',
      '[Solid area] * max(0, [Height] - [Deduct])',
      '[Count] * max(0, [Width] - [Length]) * max(0, [Height] - [Deduct])',
      '[Area] * (1 + [Waste] / 100)',
      'ceil([Count] * (1 + [Waste] / 100) - 0.000000001)',
    ])
      expect(check(preset).ok, preset).toBe(true)
  })
  it('refuses nothing it cannot tell', () => {
    for (const text of [
      '[Phase] + 1',
      'if([Phase] = "A", "B", "C")',
      '[Nothing] + [Area]',
      'convert([Area], "sf") + 1',
    ])
      expect(check(text)).toMatchObject({ ok: true, unit: 'unknown' })
  })
})

describe('writeFormulaUnits (PO35)', () => {
  const write = (text: string) => writeFormulaUnits(text, kindOf)
  it('writes the unit it was read in', () => {
    expect(write('[Width] + 100')).toEqual({ status: 'written', text: '[Width] + 100mm' })
    expect(write('[Object Area] > 50000000')).toEqual({
      status: 'written',
      text: '[Object Area] > 50000000 mm²',
    })
    expect(write('[Volume] < 2.5')).toEqual({ status: 'written', text: '[Volume] < 2.5 mm³' })
    expect(write('if([Object Area] > 50000000, "Large", "Small")').text).toBe(
      'if([Object Area] > 50000000 mm², "Large", "Small")',
    )
    expect(write('[Object Area] > 50000000 ? "Large" : "Small"').text).toBe(
      '[Object Area] > 50000000 mm² ? "Large" : "Small"',
    )
    expect(write('[Width] + 2 * 50').text).toBe('[Width] + 2mm * 50')
    expect(write('min([Width], 100) - 3 + -4').text).toBe('min([Width], 100mm) - 3mm + -4mm')
    expect(write('[Volume] / [Area] > 6').text).toBe('[Volume] / [Area] > 6mm')
  })
  it('keeps every value exact', () => {
    const reads = (name: string) =>
      ({ Width: 1234.5, 'Object Area': 6e7, Volume: 1e9, Area: 1e6 })[name]
    for (const text of [
      '[Width] + 100',
      '[Width] + 0.1',
      '[Width] - 12.345678',
      'if([Object Area] > 50000000, 3 * [Width], 2 * [Width] + .5)',
      '[Volume] + 0.3',
      '[Area] + 1234.5678',
    ]) {
      const before = parseFormula(text, FIELD_FORMULA_SYNTAX)
      const after = parseFormula(write(text).text, FIELD_FORMULA_SYNTAX)
      if (!before.ok || !after.ok) throw new Error(text)
      expect(write(text).status, text).toBe('written')
      expect(evaluateFormula(after.ast, reads)).toEqual(evaluateFormula(before.ast, reads))
    }
  })
  it('leaves alone what needs nothing, and what no reader can parse', () => {
    for (const same of ['[Width] / 2', '[Area] > 50 sf', '[Count] > 1', '[Width] +', '[Width] > 0'])
      expect(write(same)).toEqual({ status: 'same', text: same })
  })
  it('keeps what it cannot write, with the rule that stops it', () => {
    expect(write('[Volume] + [Area]')).toMatchObject({ status: 'kept', text: '[Volume] + [Area]' })
    expect(write('[Width] + [Cover]')).toMatchObject({ status: 'kept', text: '[Width] + [Cover]' })
    // No literal holds a rate.
    expect(write('[Area] / [Volume] > 2')).toMatchObject({ status: 'kept' })
    // All or nothing: the 100 stays bare where the rest cannot be written.
    expect(write('[Volume] + [Area] + 100').text).toBe('[Volume] + [Area] + 100')
  })
})

describe('the power operator (RFD13)', () => {
  it('raises a unit as repeated multiplication does', () => {
    expect(check('[Width] ^ 2')).toEqual(check('[Width] * [Width]'))
    expect(dimensionOf('[Width] ^ 3')).toEqual(dimensionOf('[Volume]'))
    expect(dimensionOf('[Area] ^ -1 * [Volume]')).toEqual(dimensionOf('[Length]'))
    expect(check('[Waste] ^ 0.5')).toMatchObject({ ok: true, unit: {} })
  })

  it('refuses a unit exponent and a power of a unit that is not a whole literal', () => {
    expect(check('2 ^ [Length]').ok).toBe(false)
    expect(check('[Length] ^ 0.5').ok).toBe(false)
    expect(check('[Length] ^ [Waste]').ok).toBe(false)
  })
})
