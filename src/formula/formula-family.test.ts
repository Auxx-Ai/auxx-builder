/**
 * DFE2 and DFE9: `size_lookup` into a family's lookup tables, and `exp`, `ln` and `log` of plain
 * numbers.
 */
import { describe, expect, it } from 'vitest'
import {
  checkFormulaKind,
  evaluateFormula,
  type EvaluateFormulaOptions,
  type FormulaSizeLookup,
  type FormulaSyntax,
  type FormulaValue,
  formatFormula,
  formulaDependencies,
  parseFormula,
  renameFormulaReference,
  scanFormula,
  unitFormulaSyntax,
} from './formula'

const parse = (text: string, syntax: FormulaSyntax = {}) => {
  const parsed = parseFormula(text, syntax)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.ast
}
const evaluate = (
  text: string,
  names: Record<string, FormulaValue> = {},
  options: EvaluateFormulaOptions = {},
) => evaluateFormula(parse(text), (name) => names[name], options)
const valueOf = (
  text: string,
  names: Record<string, FormulaValue> = {},
  options: EvaluateFormulaOptions = {},
) => {
  const result = evaluate(text, names, options)
  if (!result.ok) throw new Error(result.error)
  return result.value
}
const kindProblem = (
  text: string,
  kinds: Record<string, string> = {},
  expected: 'length' | 'number' | 'boolean' = 'number',
  columns: Record<string, string> = {},
) =>
  checkFormulaKind(parse(text), expected, (name) => kinds[name], {
    sizeLookupKind: (table, column) => columns[`${table}/${column}`],
  })

describe('exp, ln and log (DFE9)', () => {
  it('works out exponentials and logarithms of plain numbers', () => {
    expect(valueOf('exp(0)')).toBe(1)
    expect(valueOf('exp(1)')).toBeCloseTo(Math.E, 12)
    expect(valueOf('ln(exp(2.5))')).toBeCloseTo(2.5, 12)
    expect(valueOf('log(1000)')).toBeCloseTo(3, 12)
    expect(valueOf('log(Ratio) * 2', { Ratio: 100 })).toBeCloseTo(4, 12)
  })

  it('refuses values outside the domain and results that are not finite', () => {
    for (const text of ['ln(0)', 'log(-1)', 'ln(-0.5)', 'exp(1000)']) {
      expect(evaluate(text).ok, text).toBe(false)
    }
  })

  it('takes exactly one value and must be given one', () => {
    expect(parseFormula('log(10, 2)').ok).toBe(false)
    expect(parseFormula('exp()').ok).toBe(false)
  })

  it('is a word only when called, so existing names stay names', () => {
    expect(valueOf('log + exp + ln', { log: 1, exp: 2, ln: 3 })).toBe(6)
    expect(formulaDependencies(parse('log(Ratio) + ln'))).toEqual(['Ratio', 'ln'])
    const scan = scanFormula('log(x) + log')
    expect(scan[0]).toMatchObject({ kind: 'function', name: 'log' })
    expect(scan.at(-1)).toMatchObject({ kind: 'name', name: 'log' })
  })

  it('reads a length argument as a kind error and a ratio of lengths as a plain number', () => {
    const kinds = { Width: 'length', Depth: 'length', Ratio: 'number' }
    expect(kindProblem('ln(Width)', kinds)).not.toBeNull()
    expect(kindProblem('exp(Width / 2)', kinds)).not.toBeNull()
    expect(kindProblem('log(300mm)', kinds)).not.toBeNull()
    expect(kindProblem('ln(Width / Depth)', kinds)).toBeNull()
    expect(kindProblem('log(Ratio) * Width', kinds, 'length')).toBeNull()
  })

  it('refuses a quantity with a unit in the estimator’s syntax', () => {
    const { syntax, units } = unitFormulaSyntax()
    const ast = parse('ln(12lf)', syntax)
    expect(evaluateFormula(ast, () => undefined, { units }).ok).toBe(false)
    expect(
      evaluateFormula(parse('ln([Length] / 2m)', syntax), () => ({ value: 4, unit: 'lf' }), {
        units,
      }),
    ).toMatchObject({ ok: true })
  })

  it('formats back to text that reads the same', () => {
    const text = formatFormula(parse('log(A)+exp(-B)'))
    expect(formatFormula(parse(text))).toBe(text)
  })
})

describe('size_lookup (DFE2)', () => {
  /** A pipe table: OD by nominal diameter, and a material by diameter and schedule. */
  const rows: { dn: number; schedule: string; od: number; label: string }[] = [
    { dn: 25, schedule: 'A', od: 33.7, label: 'Small' },
    { dn: 50, schedule: 'A', od: 60.3, label: 'Medium' },
    { dn: 50, schedule: 'B', od: 61, label: 'Medium B' },
  ]
  const asked: { table: string; column: string; keys: readonly FormulaValue[] }[] = []
  const sizeLookup: FormulaSizeLookup = (table, column, keys) => {
    asked.push({ table, column, keys })
    if (table !== 'Pipe sizes' && table !== 'Pipes') return { error: `No table ${table}` }
    const row = rows.find(
      (entry) => entry.dn === keys[0] && (keys[1] === undefined || entry.schedule === keys[1]),
    )
    if (!row) return undefined
    if (column === 'OD') return row.od
    if (column === 'Label') return row.label
    return { error: `No column ${column}` }
  }
  const options = { sizeLookup }

  it('reads the column of the row the keys match, in Revit’s argument order', () => {
    asked.length = 0
    expect(valueOf('size_lookup([Pipe sizes], "OD", 0, DN)', { DN: 50 }, options)).toBe(60.3)
    expect(asked.at(-1)).toEqual({ table: 'Pipe sizes', column: 'OD', keys: [50] })
    expect(valueOf('size_lookup(Pipes, OD, 0, 50, "B")', {}, options)).toBe(61)
    expect(asked.at(-1)).toEqual({ table: 'Pipes', column: 'OD', keys: [50, 'B'] })
  })

  it('accepts the table and column bare, bracketed or quoted', () => {
    for (const text of [
      'size_lookup(Pipes, "OD", 0, 25)',
      'size_lookup([Pipes], [OD], 0, 25)',
      'size_lookup("Pipes", "OD", 0, 25)',
    ])
      expect(valueOf(text, {}, options), text).toBe(33.7)
  })

  it('gives the default when no row matches', () => {
    expect(valueOf('size_lookup(Pipes, "OD", 20mm, 999)', {}, options)).toBe(20)
    expect(valueOf('size_lookup(Pipes, "OD", Fallback * 2, 999)', { Fallback: 5 }, options)).toBe(
      10,
    )
  })

  it('reports the host’s refusal of a missing table or column', () => {
    expect(evaluate('size_lookup(Nope, "OD", 0, 25)', {}, options).ok).toBe(false)
    expect(evaluate('size_lookup(Pipes, "Weight", 0, 25)', {}, options).ok).toBe(false)
  })

  it('is a formula error where no lookup tables are available', () => {
    expect(evaluate('size_lookup(Pipes, "OD", 0, 25)').ok).toBe(false)
    expect(parseFormula('size_lookup(Pipes, "OD", 0, 25)').ok).toBe(true)
  })

  it('keeps the kind the host returns, and refuses a default of another kind', () => {
    expect(valueOf('size_lookup(Pipes, "Label", "None", 25)', {}, options)).toBe('Small')
    expect(evaluate('size_lookup(Pipes, "Label", 0, 25)', {}, options).ok).toBe(false)
    expect(evaluate('size_lookup(Pipes, "OD", "None", 25)', {}, options).ok).toBe(false)
  })

  it('keeps a quantity’s unit and refuses a default of another dimension', () => {
    const { syntax, units } = unitFormulaSyntax()
    const quantity: FormulaSizeLookup = () => ({ value: 2, unit: 'lf' })
    const result = evaluateFormula(parse('size_lookup(T, "L", 0, 1)', syntax), () => undefined, {
      units,
      sizeLookup: quantity,
    })
    expect(result).toMatchObject({ ok: true, value: 2, unit: { lf: 1 } })
    const other = evaluateFormula(parse('size_lookup(T, "L", 1sf, 1)', syntax), () => undefined, {
      units,
      sizeLookup: quantity,
    })
    expect(other.ok).toBe(false)
  })

  it('depends on the keys’ names, not on the table’s or the column’s', () => {
    expect(
      formulaDependencies(parse('size_lookup(Sizes, Width, Default_od, DN, [Pipe schedule])')),
    ).toEqual(['Default_od', 'DN', 'Pipe schedule'])
  })

  it('needs a table, a column, a default and at least one key', () => {
    for (const text of [
      'size_lookup(Pipes, "OD", 0)',
      'size_lookup(Pipes)',
      'size_lookup(1 + 2, "OD", 0, 25)',
      'size_lookup(Pipes, A * 2, 0, 25)',
    ])
      expect(parseFormula(text).ok, text).toBe(false)
  })

  it('reads quoted text in its own arguments in every syntax, and inches still read', () => {
    expect(valueOf('size_lookup(Pipes, "OD", 0, 25) + 1"', {}, options)).toBeCloseTo(33.7 + 25.4)
    expect(parseFormula('"OD"').ok).toBe(false)
  })

  it('works in the PDF app’s bracketed syntax with decimal commas', () => {
    const syntax: FormulaSyntax = { bracketedNamesOnly: true, decimalComma: true }
    const ast = parse('size_lookup([Pipes], "OD", 0, [DN]) * 1,5', syntax)
    const result = evaluateFormula(ast, (name) => (name === 'DN' ? 25 : undefined), options)
    expect(result).toMatchObject({ ok: true })
    expect((result as { value: number }).value).toBeCloseTo(33.7 * 1.5, 9)
  })

  it('is a word only when called', () => {
    expect(valueOf('size_lookup + 1', { size_lookup: 2 })).toBe(3)
  })

  it('formats back to text that parses to the same', () => {
    const text = formatFormula(parse('size_lookup( [Pipe sizes] ,OD,0,DN)'))
    expect(formatFormula(parse(text))).toBe(text)
    expect(valueOf(text, { DN: 50 }, options)).toBe(60.3)
  })

  it('scans the table as a table and leaves it and the column alone in renames', () => {
    const text = 'size_lookup(Width, Width, 0, Width)'
    const kinds = scanFormula(text)
      .filter((token) => token.raw === 'Width')
      .map((token) => token.kind)
    expect(kinds).toEqual(['table', 'text', 'name'])
    expect(renameFormulaReference(text, {}, 'Width', 'W')).toBe('size_lookup(Width, Width, 0, W)')
    expect(scanFormula('size_lookup("T", "C", 0, 1)', { text: true })[2]).toMatchObject({
      kind: 'table',
      name: 'T',
    })
  })

  describe('kind check', () => {
    const columns = { 'Pipes/OD': 'length', 'Pipes/Label': 'text' }
    it('takes the column’s kind when the host knows it', () => {
      expect(
        kindProblem('size_lookup(Pipes, "OD", 0, DN)', { DN: 'number' }, 'length', columns),
      ).toBeNull()
      expect(
        kindProblem('size_lookup(Pipes, "Label", "x", DN)', { DN: 'number' }, 'length', columns),
      ).not.toBeNull()
    })

    it('refuses a default whose kind disagrees with the column', () => {
      expect(
        kindProblem('size_lookup(Pipes, "Label", 0, DN)', { DN: 'number' }, 'number', columns),
      ).not.toBeNull()
    })

    it('takes the default’s kind when the column is unknown', () => {
      expect(kindProblem('size_lookup(T, "C", yes, 1)', {}, 'boolean')).toBeNull()
      expect(kindProblem('size_lookup(T, "C", yes, 1)', {}, 'number')).not.toBeNull()
    })

    it('reports an unknown key name, but not the table or column', () => {
      expect(kindProblem('size_lookup(T, C, 0, Missing)')).not.toBeNull()
      expect(kindProblem('size_lookup(T, C, 0, 1)')).toBeNull()
    })

    it('counts a length column as a length inside ln', () => {
      expect(
        kindProblem('ln(size_lookup(Pipes, "OD", 0, 1))', {}, 'number', columns),
      ).not.toBeNull()
    })
  })
})

describe('component-type shape and text operations (FTF1–FTF3)', () => {
  const familySyntax: FormulaSyntax = { text: true, filterFunctions: true }
  const parseFamily = (text: string) => parse(text, familySyntax)
  const check = (
    text: string,
    kinds: Record<string, string>,
    expected: 'length' | 'number' | 'boolean' | 'text' | 'component-type',
  ) => checkFormulaKind(parseFamily(text), expected, (name) => kinds[name])
  const evalFamily = (text: string, names: Record<string, FormulaValue> = {}) =>
    evaluateFormula(parseFamily(text), (name) => names[name])

  const kinds: Record<string, string> = {
    'LVL Type': 'component-type',
    "4'": 'component-type',
    "6'": 'component-type',
    '12"': 'component-type',
    'LVL Text': 'text',
    Prefix: 'text',
    Mark: 'text',
    Length: 'length',
    Flat: 'boolean',
  }

  it('supports component-type in =, !=, if, select, and direct reads', () => {
    expect(check('[LVL Type]', kinds, 'component-type')).toBeNull()
    expect(check("[LVL Type] = [4']", kinds, 'boolean')).toBeNull()
    expect(check("[LVL Type] != [6']", kinds, 'boolean')).toBeNull()
    expect(check("if([LVL Type] = [4'], 2', 3')", kinds, 'length')).toBeNull()
    expect(check('if([LVL Type] = [4\'], "4\'LVL", "6\'LVL")', kinds, 'text')).toBeNull()
    expect(check("if(Length > 6', [6'], [4'])", kinds, 'component-type')).toBeNull()
    expect(check("select([LVL Type], [4'], 2', [6'], 3', 0')", kinds, 'length')).toBeNull()
    expect(check("select([LVL Type], [4'], [6'], [4'])", kinds, 'component-type')).toBeNull()
  })

  it('refuses comparing or mixing component-type with text, numeric, or boolean', () => {
    expect(check('[LVL Type] = "LVL 4\'"', kinds, 'boolean')).toMatch(/family type.*text/i)
    expect(check('[LVL Type] = [LVL Text]', kinds, 'boolean')).toMatch(/family type.*text/i)
    expect(check('[LVL Type] = Flat', kinds, 'boolean')).toMatch(/family type.*yes\/no/i)
    expect(check('[LVL Type]', kinds, 'text')).toMatch(/needs text.*family type/i)
    expect(check('[LVL Text]', kinds, 'component-type')).toMatch(/needs a family type.*text/i)
    expect(check('Length', kinds, 'component-type')).toMatch(/needs a family type.*number/i)
    expect(check('[LVL Type]', kinds, 'boolean')).toMatch(/yes\/no.*family type/i)
    expect(check("[LVL Type] + [4']", kinds, 'component-type')).toMatch(/family types/i)
    expect(check('not [LVL Type]', kinds, 'boolean')).toMatch(/family types/i)
    expect(check('if(Flat, [4\'], "4\'")', kinds, 'component-type')).toMatch(/family type.*text/i)
    expect(check('select([LVL Type], "4\'", 1, 0)', kinds, 'number')).toMatch(/family type.*text/i)
  })

  it('gives the bracket hint when comparing a component-type with a length or number', () => {
    const hint =
      "Can't compare a family type with a number — wrap parameter names like `[4']` in brackets"
    expect(check("[LVL Type] = 4'", kinds, 'boolean')).toBe(hint)
    expect(check("4' != [LVL Type]", kinds, 'boolean')).toBe(hint)
    expect(check("select([LVL Type], 4', 1, 0)", kinds, 'number')).toBe(hint)
  })

  it('concatenates text with + and refuses mixing text with numeric or component-type', () => {
    expect(check('Prefix + " - " + Mark', kinds, 'text')).toBeNull()
    expect(check('Prefix + Length', kinds, 'text')).not.toBeNull()
    expect(check('Length + Prefix', kinds, 'text')).not.toBeNull()
    expect(check('Prefix + [LVL Type]', kinds, 'text')).not.toBeNull()
    expect(evalFamily('Prefix + " - " + Mark', { Prefix: 'B', Mark: '101' })).toEqual({
      ok: true,
      value: 'B - 101',
    })
    expect(evalFamily('Prefix + 1', { Prefix: 'B' }).ok).toBe(false)
    expect(evalFamily('1 + Prefix', { Prefix: 'B' }).ok).toBe(false)
  })

  it('supports contains, beginswith, and endswith on text and refuses non-text', () => {
    expect(check('contains([LVL Text], "LVL")', kinds, 'boolean')).toBeNull()
    expect(check('beginswith([LVL Text], "4\'")', kinds, 'boolean')).toBeNull()
    expect(check('endswith([LVL Text], "LVL")', kinds, 'boolean')).toBeNull()
    expect(check('contains([LVL Type], "LVL")', kinds, 'boolean')).toMatch(/text.*family type/i)
    expect(evalFamily('contains([LVL Text], "lvl")', { 'LVL Text': "4' LVL" })).toEqual({
      ok: true,
      value: true,
    })
    expect(evalFamily('beginswith([LVL Text], "4\'")', { 'LVL Text': "4' LVL" })).toEqual({
      ok: true,
      value: true,
    })
    expect(evalFamily('endswith([LVL Text], "slab")', { 'LVL Text': "4' LVL" })).toEqual({
      ok: true,
      value: false,
    })
  })

  it('handles spreadsheet "" escaping and bracketed inch/foot parameter names', () => {
    expect(evalFamily('"10"" Slab"')).toEqual({ ok: true, value: '10" Slab' })
    expect(evalFamily('"4\' LVL"')).toEqual({ ok: true, value: "4' LVL" })
    expect(
      evalFamily('if([LVL Type] = [4\'], "4\' LVL", if([LVL Type] = [12"], "12"" LVL", ""))', {
        'LVL Type': 'type-12',
        "4'": 'type-4',
        '12"': 'type-12',
      }),
    ).toEqual({ ok: true, value: '12" LVL' })
    expect(formulaDependencies(parseFamily("if([LVL Type] = [4'], [12\"], [4'])"))).toEqual([
      'LVL Type',
      "4'",
      '12"',
    ])
  })
})
