/**
 * The `takeoff` dialect: `length`, `area`, `volume` and `count` by condition with category filters,
 * as a guide assumption's allowance reads them; and `edgeLength` and `perimeter`.
 */
import { describe, expect, it } from 'vitest'
import {
  checkFormulaKind,
  evaluateFormula,
  FORMULA_FUNCTIONS,
  type FormulaTakeoffQuery,
  formulaDependencies,
  formulaFunctionsFor,
  formatFormula,
  isBareFormulaName,
  parseFormula,
  renameFormulaReference,
  scanFormula,
  unitFormulaSyntax,
} from './formula'

const { syntax: estimating, units } = unitFormulaSyntax()
const takeoff = { ...estimating, takeoffFunctions: true }
const WINDOW_EMBEDS =
  'length("Slab edge", EdgeType = "Glazing system", Level != "Below grade") * embedsPerLF\n  + count("Metal stair") * embedsPerStair'

const parse = (text: string) => {
  const parsed = parseFormula(text, takeoff)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.ast
}

describe('takeoff dialect: parsing', () => {
  it('lists the six functions and group under their own dialect, offered with the estimating ones', () => {
    const names = FORMULA_FUNCTIONS.filter((fn) => fn.dialect === 'takeoff').map((fn) => fn.name)
    expect(names).toEqual(['length', 'area', 'volume', 'count', 'edgeLength', 'perimeter', 'group'])
    const offered = formulaFunctionsFor('takeoff').map((fn) => fn.name)
    expect(offered).toEqual(expect.arrayContaining(['if', 'roundup', 'length', 'count']))
    expect(formulaFunctionsFor('estimating').map((fn) => fn.name)).not.toContain('length')
  })

  it('reads the plan’s window-system embeds formula', () => {
    const ast = parse(WINDOW_EMBEDS)
    expect(formatFormula(ast)).toBe(
      'length("Slab edge", EdgeType = "Glazing system", Level != "Below grade") * embedsPerLF + count("Metal stair") * embedsPerStair',
    )
  })

  it('keeps Length, Area and Count plain names without the syntax flag or when not called', () => {
    expect(parseFormula('Length * 2', estimating).ok).toBe(true)
    expect(parseFormula('Area * Thickness', takeoff).ok).toBe(true)
    expect(parseFormula('length("A")', estimating)).toMatchObject({ ok: false })
    expect(isBareFormulaName('Length', estimating)).toBe(true)
    expect(isBareFormulaName('count', takeoff)).toBe(true)
  })

  it('refuses a condition not in quotes and filters that are not comparisons of a name', () => {
    expect(parseFormula('length(SlabEdge)', takeoff)).toMatchObject({
      ok: false,
      error: expect.stringContaining('condition in quotes'),
    })
    expect(parseFormula('length()', takeoff)).toMatchObject({ ok: false })
    expect(parseFormula('count("A", 3)', takeoff)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Category = "value"'),
    })
    expect(parseFormula('count("A", "x" = "y")', takeoff)).toMatchObject({ ok: false })
    expect(parseFormula('count("A", EdgeType > 2)', takeoff)).toMatchObject({ ok: false })
  })

  it('does not count filter categories as dependencies; filter values may read names', () => {
    expect(formulaDependencies(parse(WINDOW_EMBEDS))).toEqual(['embedsPerLF', 'embedsPerStair'])
    expect(formulaDependencies(parse('count("A", [Edge type] = edgeKind)'))).toEqual(['edgeKind'])
  })

  it('checks as a number', () => {
    expect(checkFormulaKind(parse(WINDOW_EMBEDS), 'number', () => 'number')).toBeNull()
  })
})

describe('takeoff dialect: scanning', () => {
  it('scans the condition and the categories as their own kinds', () => {
    const tokens = scanFormula(WINDOW_EMBEDS, takeoff)
    const of = (kind: string) =>
      tokens.filter((token) => token.kind === kind).map((token) => token.name)
    expect(of('condition')).toEqual(['Slab edge', 'Metal stair'])
    expect(of('category')).toEqual(['EdgeType', 'Level'])
    expect(of('name')).toEqual(['embedsPerLF', 'embedsPerStair'])
    expect(of('function')).toEqual(['length', 'count'])
  })

  it('scans bracketed categories and leaves them out of renames', () => {
    const text = 'count("A", [Edge type] = "Interior") * [Edge type]'
    const tokens = scanFormula(text, takeoff)
    expect(tokens[4]).toMatchObject({ kind: 'category', name: 'Edge type', bracketed: true })
    expect(renameFormulaReference(text, takeoff, 'Edge type', 'Kind')).toBe(
      'count("A", [Edge type] = "Interior") * [Kind]',
    )
  })

  it('scans as before without the flag (quoted text, names)', () => {
    const kinds = scanFormula('length("A", B = "c")', estimating).map((token) => token.kind)
    expect(kinds).toEqual([
      'function',
      'operator',
      'text',
      'operator',
      'name',
      'operator',
      'text',
      'operator',
    ])
  })

  it('reads a formula being typed leniently', () => {
    const tokens = scanFormula('length("Slab edge", Edge', takeoff)
    expect(tokens.map((token) => token.kind)).toEqual([
      'function',
      'operator',
      'condition',
      'operator',
      'name',
    ])
  })
})

describe('takeoff dialect: evaluation', () => {
  const quantities: Record<string, number> = {
    'length|Slab edge|EdgeType=Glazing system;Level!=Below grade': 120,
    'count|Metal stair|': 3,
  }
  const asked: FormulaTakeoffQuery[] = []
  const host = (query: FormulaTakeoffQuery) => {
    asked.push(query)
    const key = `${query.measure}|${query.condition}|${query.filters
      .map((filter) => `${filter.category}${filter.op}${filter.value}`)
      .join(';')}`
    const value = quantities[key]
    if (value === undefined) return { refusal: `No condition "${query.condition}".` }
    return query.measure === 'count' ? value : { value, unit: 'lf' }
  }
  const inputs: Record<string, number> = { embedsPerLF: 0.25, embedsPerStair: 4 }

  it('asks the host for each call and combines the answers', () => {
    asked.length = 0
    const result = evaluateFormula(parse(WINDOW_EMBEDS), (name) => inputs[name], {
      units,
      takeoff: host,
    })
    expect(result).toMatchObject({ ok: true, value: 120 * 0.25 + 3 * 4 })
    expect(asked[0]).toEqual({
      measure: 'length',
      condition: 'Slab edge',
      filters: [
        { category: 'EdgeType', op: '=', value: 'Glazing system' },
        { category: 'Level', op: '!=', value: 'Below grade' },
      ],
    })
  })

  it('keeps units: a length times an input per LF', () => {
    const result = evaluateFormula(
      parse('length("Slab edge", EdgeType = "Glazing system", Level != "Below grade")'),
      () => undefined,
      { units, takeoff: host },
    )
    expect(result).toEqual({ ok: true, value: 120, unit: { lf: 1 } })
  })

  it('reports a host refusal and a missing takeoff', () => {
    expect(
      evaluateFormula(parse('count("Nothing")'), () => undefined, { units, takeoff: host }),
    ).toEqual({ ok: false, error: 'No condition "Nothing".' })
    expect(evaluateFormula(parse('count("Metal stair")'), () => undefined, {})).toMatchObject({
      ok: false,
      error: expect.stringContaining('needs a takeoff'),
    })
  })

  it('evaluates filter values from names', () => {
    asked.length = 0
    evaluateFormula(parse('count("Metal stair", Kind = which)'), () => 'Steel', {
      takeoff: () => 1,
    })
    expect(
      evaluateFormula(parse('count("A", Kind = which)'), () => 'Steel', {
        takeoff: (query) => (query.filters[0].value === 'Steel' ? 2 : 0),
      }),
    ).toEqual({ ok: true, value: 2 })
  })
})

describe('takeoff dialect: edgeLength and perimeter (pdf-edge-tags.md, ET11)', () => {
  it('reads edgeLength in any case, writes it as named and asks the host for it', () => {
    const ast = parse('EDGELENGTH("Slab", EdgeType = "Elevator shaft") + perimeter("Slab")')
    expect(formatFormula(ast)).toBe(
      'edgeLength("Slab", EdgeType = "Elevator shaft") + perimeter("Slab")',
    )
    const asked: FormulaTakeoffQuery[] = []
    const result = evaluateFormula(ast, () => undefined, {
      units,
      takeoff: (query) => {
        asked.push(query)
        return { value: query.measure === 'edgeLength' ? 40 : 200, units: { lf: 1 } }
      },
    })
    expect(result).toEqual({ ok: true, value: 240, unit: { lf: 1 } })
    expect(asked.map((query) => query.measure)).toEqual(['edgeLength', 'perimeter'])
    expect(asked[0].filters).toEqual([{ category: 'EdgeType', op: '=', value: 'Elevator shaft' }])
  })

  it('keeps Perimeter a plain name when not called, and scans edgeLength as a takeoff call', () => {
    expect(isBareFormulaName('Perimeter', takeoff)).toBe(true)
    expect(parseFormula('Perimeter * 2', takeoff).ok).toBe(true)
    expect(parseFormula('edgeLength(Slab)', takeoff)).toMatchObject({
      ok: false,
      error: expect.stringContaining('condition in quotes'),
    })
    const tokens = scanFormula('edgeLength("Slab", EdgeType = "Glazing")', takeoff)
    expect(tokens.some((token) => token.kind === 'category' && token.name === 'EdgeType')).toBe(
      true,
    )
  })
})

describe('takeoff dialect: group (agent-one-path.md, RY3)', () => {
  it('reads group("…") as the first argument and asks the host for the group', () => {
    const asked: FormulaTakeoffQuery[] = []
    const ast = parse(
      'perimeter(group("Slabs on grade"), Level != "Below grade") * 2 + count("Metal stair")',
    )
    expect(formatFormula(ast)).toBe(
      'perimeter(group("Slabs on grade"), Level != "Below grade") * 2 + count("Metal stair")',
    )
    expect(formulaDependencies(ast)).toEqual([])
    const result = evaluateFormula(ast, () => undefined, {
      units,
      takeoff: (query) => {
        asked.push(query)
        return query.measure === 'count' ? 3 : { value: 100, unit: 'lf' }
      },
    })
    expect(result).toMatchObject({ ok: true, value: 203 })
    expect(asked[0]).toEqual({
      measure: 'perimeter',
      condition: 'Slabs on grade',
      group: true,
      filters: [{ category: 'Level', op: '!=', value: 'Below grade' }],
    })
    // A name keeps working, without `group`.
    expect(asked[1]).toEqual({ measure: 'count', condition: 'Metal stair', filters: [] })
  })

  it('refuses group elsewhere, without quotes or without the takeoff syntax', () => {
    expect(parseFormula('group("Decks") * 2', takeoff)).toMatchObject({
      ok: false,
      error: expect.stringContaining('only as the first argument'),
    })
    expect(parseFormula('area("Slab", Level = group("x"))', takeoff)).toMatchObject({
      ok: false,
      error: expect.stringContaining('only as the first argument'),
    })
    expect(parseFormula('area(group(Decks))', takeoff)).toMatchObject({
      ok: false,
      error: expect.stringContaining('in quotes'),
    })
    expect(parseFormula('area(group("Decks", "x"))', takeoff).ok).toBe(false)
    expect(parseFormula('group("Decks")', estimating)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Unknown function'),
    })
  })

  it('scans group as a function and its name as text, filters as categories', () => {
    const tokens = scanFormula('area(group("Suspended decks"), Level = "L2")', takeoff)
    expect(tokens.find((token) => token.raw === 'group')).toMatchObject({ kind: 'function' })
    expect(tokens.find((token) => token.raw === '"Suspended decks"')).toMatchObject({
      kind: 'text',
    })
    expect(tokens.find((token) => token.raw === 'Level')).toMatchObject({ kind: 'category' })
  })
})
