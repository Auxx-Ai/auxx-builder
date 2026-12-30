import { describe, expect, it } from 'vitest'
import {
  checkFormulaKind,
  displayValue,
  type EvaluateFormulaOptions,
  evaluateFormula,
  type FormulaQuantity,
  type FormulaSyntax,
  type FormulaUnitInfo,
  type FormulaValue,
  formatFormula,
  formatFormulaUnit,
  formulaDependencies,
  formulaFunctionsFor,
  isFormulaReservedWord,
  parseFormula,
  scanFormula,
  unitFormulaSyntax,
} from './formula'
import { orderParameters } from './order-parameters'

const params: Record<string, FormulaValue> = {
  width: 600,
  depth: 400,
  height: 900,
  angle: 30,
  count: 3,
  zero: 0,
  open: true,
  closed: false,
}
const kinds = {
  width: 'length',
  depth: 'length',
  height: 'length',
  angle: 'angle',
  count: 'number',
  zero: 'number',
  open: 'boolean',
  closed: 'boolean',
  finish: 'material',
} as const
const kindOf = (name: string) => kinds[name as keyof typeof kinds]

function run(text: string) {
  const parsed = parseFormula(text)
  if (!parsed.ok) throw new Error(`parse failed for ${text}: ${parsed.error}`)
  return evaluateFormula(parsed.ast, (name) => params[name])
}
function value(text: string) {
  const result = run(text)
  if (!result.ok) throw new Error(`evaluation failed for ${text}: ${result.error}`)
  return result.value
}
function parseError(text: string) {
  const parsed = parseFormula(text)
  return parsed.ok ? null : parsed.error
}

describe('formula operators and precedence', () => {
  it.each<[string, FormulaValue]>([
    ['1 + 2', 3],
    ['5 - 2', 3],
    ['4 * 2', 8],
    ['4 × 2', 8],
    ['8 / 2', 4],
    ['8 ÷ 2', 4],
    ['5 − 2', 3],
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['10 - 4 - 3', 3],
    ['10 - (4 - 3)', 9],
    ['24 / 4 / 2', 3],
    ['24 / (4 / 2)', 12],
    ['-3 * 2', -6],
    ['-(3 + 2)', -5],
    ['2 - -3', 5],
    ['+4', 4],
    ['--4', 4],
    ['width / 2', 300],
    ['-width / 2', -300],
    ['width - depth * 2', -200],
    ['(width - depth) * 2', 400],
    ['= width + 1', 601],
    ['1.5 * 2', 3],
    ['.5 * 4', 2],
    ['pi', Math.PI],
    ['2 * PI', 2 * Math.PI],
  ])('%s = %s', (text, expected) => expect(value(text)).toBeCloseTo(expected as number, 9))
})

describe('formula units', () => {
  it.each<[string, number]>([
    ['300', 300],
    ['300mm', 300],
    ['3m', 3000],
    ['1.5m', 1500],
    ['12"', 304.8],
    ['12in', 304.8],
    ['12″', 304.8],
    ["1'", 304.8],
    ['1ft', 304.8],
    ['1\'-6"', 457.2],
    ['1\' 6"', 457.2],
    ['1\'6"', 457.2],
    ['1ft 6in', 457.2],
    ['1\'-6 1/2"', 469.9],
    ['3/4"', 19.05],
    ['1 1/2"', 38.1],
    ['30°', 30],
    ['30deg', 30],
    ['45degrees', 45],
    ["width + 1'", 904.8],
    ['1\' - 6"', 152.4],
    ['width - 1/2"', 587.3],
    ['angle + 15°', 45],
  ])('%s → %s', (text, expected) => expect(value(text)).toBeCloseTo(expected, 9))

  it('records the literal kind', () => {
    const literal = (text: string) => {
      const parsed = parseFormula(text)
      return parsed.ok && parsed.ast.type === 'number' ? parsed.ast.unit : null
    }
    expect(literal('2')).toBe('number')
    expect(literal('2mm')).toBe('length')
    expect(literal("2'")).toBe('length')
    expect(literal('2°')).toBe('angle')
  })
})

describe('formula functions, comparisons and booleans', () => {
  it.each<[string, FormulaValue]>([
    ['min(width, depth)', 400],
    ['max(width, depth, height)', 900],
    ['min(5)', 5],
    ['max(-1, -2)', -1],
    ["min(width, 1')", 304.8],
    ['if(width > depth, 1, 2)', 1],
    ['if(width < depth, 1, 2)', 2],
    ['if(open, width, depth)', 600],
    ['if(closed, width, depth)', 400],
    ['if(count = 3, yes, no)', true],
    ['width > depth', true],
    ['width >= 600', true],
    ['width <= 599', false],
    ['width < 601', true],
    ['width = 600', true],
    ['width == 600', true],
    ['width != 600', false],
    ['width <> 600', false],
    ['width ≠ 600', false],
    ['width ≤ 600', true],
    ['width ≥ 601', false],
    ['0.1 + 0.2 = 0.3', true],
    ['open = yes', true],
    ['open != closed', true],
    ['yes', true],
    ['no', false],
    ['true', true],
    ['FALSE', false],
    ['open and closed', false],
    ['open or closed', true],
    ['not closed', true],
    ['not open or open', true],
    ['not (open or open)', false],
    ['width > 1 and depth > 1', true],
    ['closed or width > 1 and closed', false],
    ['if(zero = 0, 0, width / zero)', 0],
    ['if(open, -1, 1) * 2', -2],
  ])('%s = %s', (text, expected) => {
    const result = value(text)
    if (typeof expected === 'number') expect(result).toBeCloseTo(expected, 9)
    else expect(result).toBe(expected)
  })
})

describe('formula evaluation errors', () => {
  it.each<[string, string]>([
    ['legHeight * 2', 'Unknown parameter legHeight'],
    ['if(open, 1, missing)', 'Unknown parameter missing'],
    ['width / 0', 'Division by zero'],
    ['width / zero', 'Division by zero'],
    ['width / (depth - 400)', 'Division by zero'],
    ['open + 1', '`+` needs numbers, not yes/no values'],
    ['-open', '`-` needs numbers, not yes/no values'],
    ['open < 1', '`<` needs numbers, not yes/no values'],
    ['open = 1', "Can't compare a yes/no value with a number"],
    ['width and open', '`and` needs yes/no values, not numbers'],
    ['not width', '`not` needs yes/no values, not numbers'],
    ['if(width, 1, 2)', '`if` needs a yes/no condition'],
    ['min(open, 1)', '`min` needs numbers, not yes/no values'],
  ])('%s → %s', (text, error) => expect(run(text)).toEqual({ ok: false, error }))

  it('normalizes negative zero', () => expect(value('-0 * 5')).toBe(0))
})

describe('formula syntax errors', () => {
  it.each<[string, string]>([
    ['', 'Enter a formula'],
    ['   ', 'Enter a formula'],
    ['=', 'Enter a formula'],
    ['1 +', 'Expected a value'],
    ['width *', 'Expected a value'],
    ['-', 'Expected a value'],
    ['1 + )', 'Unexpected `)`'],
    [')', 'Unexpected `)`'],
    ['width)', 'Unexpected `)`'],
    ['()', 'Unexpected `)`'],
    ['(width + 1', 'Missing `)`'],
    ['min(width, 1', 'Missing `)`'],
    ['1 2', 'Unexpected `2`'],
    ['2x', 'Unexpected `x`'],
    ['2 mm', 'Unexpected `mm`'],
    ['width depth', 'Unexpected `depth`'],
    ['1, 2', 'Unexpected `,`'],
    ['min(1 2)', 'Unexpected `2`'],
    ['width # 2', 'Unexpected character `#`'],
    ['width ^', 'Expected a value'],
    ['sinh(30°)', 'Unknown function sinh'],
    ['min', '`min` needs parentheses: min(a, b)'],
    ['if', '`if` needs parentheses: if(condition, then, else)'],
    ['min()', '`min` needs at least one value'],
    ['if(open, 1)', '`if` needs three values: if(condition, then, else)'],
    ['if(open, 1, 2, 3)', '`if` needs three values: if(condition, then, else)'],
    ['1 < 2 < 3', "Comparisons can't be chained; join them with `and`"],
    ['open and', 'Expected a value'],
    ['and open', 'Unexpected `and`'],
    ['1 + not open', 'Unexpected `not`'],
  ])('%j → %s', (text, error) => expect(parseError(text)).toBe(error))
})

describe('formulaDependencies', () => {
  it.each<[string, string[]]>([
    ['1 + 2', []],
    ['width / 2', ['width']],
    ['if(open, width, depth) + width', ['open', 'width', 'depth']],
    ['min(height, max(depth, count))', ['height', 'depth', 'count']],
    ['pi * yes', []],
  ])('%s → %j', (text, names) => {
    const parsed = parseFormula(text)
    expect(parsed.ok && formulaDependencies(parsed.ast)).toEqual(names)
  })
})

describe('checkFormulaKind', () => {
  const check = (text: string, expected: 'length' | 'angle' | 'number' | 'boolean') => {
    const parsed = parseFormula(text)
    if (!parsed.ok) throw new Error(parsed.error)
    return checkFormulaKind(parsed.ast, expected, kindOf)
  }
  it.each<[string, 'length' | 'angle' | 'number' | 'boolean', string | null]>([
    ['width / 2', 'length', null],
    ['angle * count', 'length', null],
    ['width', 'angle', null],
    ['30°', 'number', null],
    ['width > depth', 'boolean', null],
    ['open and not closed', 'boolean', null],
    ['if(open, width, 2)', 'length', null],
    ['if(open, closed, yes)', 'boolean', null],
    ['open = closed', 'boolean', null],
    ['open', 'length', 'This length needs a number, not a yes/no value'],
    ['width > 1', 'angle', 'This angle needs a number, not a yes/no value'],
    ['yes', 'number', 'This number needs a number, not a yes/no value'],
    ['width', 'boolean', 'This parameter needs a yes/no formula, not a number'],
    ['open + 1', 'length', '`+` needs numbers, not yes/no values'],
    ['width or open', 'boolean', '`or` needs yes/no values, not numbers'],
    ['open = width', 'boolean', "Can't compare a yes/no value with a number"],
    ['if(width, 1, 2)', 'number', '`if` needs a yes/no condition'],
    [
      'if(open, width, closed)',
      'length',
      '`if` gives a number in one branch and a yes/no value in the other',
    ],
    ['finish * 2', 'length', "Material parameter finish can't be used in a formula"],
    ['legHeight', 'length', 'Unknown parameter legHeight'],
  ])('%s as %s → %s', (text, expected, error) => expect(check(text, expected)).toBe(error))
})

describe('orderParameters', () => {
  const p = (id: string, name: string, formula?: string) => ({ id, name, formula })

  it('orders dependencies first and keeps input order otherwise', () => {
    expect(
      orderParameters([
        p('a', 'Area', 'Width * Depth'),
        p('w', 'Width', 'Depth * 2'),
        p('d', 'Depth'),
        p('h', 'Height', '900'),
      ]),
    ).toEqual({ ok: true, order: ['d', 'w', 'a', 'h'] })
  })
  it('matches names case-insensitively (the built-in plane formulas write width)', () => {
    expect(orderParameters([p('half', 'Half', 'width / 2'), p('width', 'Width')])).toEqual({
      ok: true,
      order: ['width', 'half'],
    })
  })
  it.each<[string, ReturnType<typeof p>[], string]>([
    ['length 1', [p('w', 'Width', 'Width + 1')], 'Width depends on itself'],
    [
      'length 2',
      [p('w', 'Width', 'Depth * 2'), p('d', 'Depth', 'Width / 2')],
      'Width depends on itself through Depth',
    ],
    [
      'length 3',
      [p('w', 'Width', 'Depth'), p('d', 'Depth', 'Height'), p('h', 'Height', 'Width')],
      'Width depends on itself through Depth, Height',
    ],
    [
      'a cycle not through the first parameter',
      [p('a', 'Area', 'Width'), p('w', 'Width', 'Depth'), p('d', 'Depth', 'Width')],
      'Width depends on itself through Depth',
    ],
    ['an unknown name', [p('w', 'Width', 'legHeight')], 'Width: Unknown parameter legHeight'],
    ['a syntax error', [p('w', 'Width', '1 +')], 'Width: Expected a value'],
  ])('refuses %s', (_label, list, error) =>
    expect(orderParameters(list)).toEqual({ ok: false, error }),
  )
})

describe('formatFormula', () => {
  it.each<[string, string]>([
    ['width/2', 'width / 2'],
    ['= width÷2', 'width / 2'],
    ['a×b', 'a * b'],
    ['(a + b) * c', '(a + b) * c'],
    ['((a)) + (b * c)', 'a + b * c'],
    ['a - (b - c)', 'a - (b - c)'],
    ['a + (b + c)', 'a + (b + c)'],
    ['(a - b) - c', 'a - b - c'],
    ['a / (b * c)', 'a / (b * c)'],
    ['-(a + b)', '-(a + b)'],
    ['-a * b', '-a * b'],
    ['- -a', '--a'],
    ['+a', 'a'],
    ['1\' 6"', '1\'-6"'],
    ['1ft6in', '1\'-6"'],
    ['12in', '12"'],
    ['2ft', "2'"],
    ['1.50mm', '1.5mm'],
    ['30deg', '30°'],
    ['3/4"', '3/4"'],
    ['1  1/2"', '1 1/2"'],
    ['.5', '0.5'],
    ['PI', 'pi'],
    ['TRUE and False', 'yes and no'],
    ['a == b', 'a = b'],
    ['a <> b', 'a != b'],
    ['a ≤ b', 'a <= b'],
    ['NOT a OR b', 'not a or b'],
    ['not (a or b)', 'not (a or b)'],
    ['(a or b) and c', '(a or b) and c'],
    ['(a < b) = c', '(a < b) = c'],
    ['MIN(a,b)', 'min(a, b)'],
    ['If(a>b,1,2)', 'if(a > b, 1, 2)'],
  ])('%s → %s', (text, expected) => {
    const parsed = parseFormula(text)
    expect(parsed.ok && formatFormula(parsed.ast)).toBe(expected)
  })

  it.each([
    'width / 2 - depth * (height + 1) / -3',
    'if(width > 1\'-6" and not open, max(width, depth, 3/4"), min(1, 2m))',
    'a - (b - c) - (d + e) / (f * g)',
    'not not (a = b) or c <= 30° and pi * 2 > -width',
    '(a < b) != (c >= d)',
    '-(-(a))',
    '1 1/2" + 2\' + 3ft 4 1/4in',
  ])('round-trips %s', (text) => {
    const first = parseFormula(text)
    if (!first.ok) throw new Error(first.error)
    expect(parseFormula(formatFormula(first.ast))).toEqual(first)
  })
})

describe('displayValue and reserved words', () => {
  it.each<[FormulaValue, 'length' | 'angle' | 'number' | 'boolean', 'metric' | 'imperial', string]>(
    [
      [600, 'length', 'metric', '600 mm'],
      [457.2, 'length', 'imperial', '1 ft 6 in'],
      [30, 'angle', 'metric', '30°'],
      [1 / 3, 'number', 'metric', '0.333333'],
      [true, 'boolean', 'metric', 'yes'],
      [false, 'boolean', 'imperial', 'no'],
    ],
  )('%s as %s (%s) → %s', (input, kind, units, expected) =>
    expect(displayValue(input, kind, units)).toBe(expected),
  )
  it('takes display preferences', () =>
    expect(displayValue(12.7, 'length', { displayUnits: 'imperial', imperialDenominator: 2 })).toBe(
      '0 ft 0 1/2 in',
    ))
  it('shows a length in decimal feet and metres with the decimal places of the design', () => {
    expect(displayValue(3810, 'length', { displayUnits: 'feet', decimalPlaces: 2 })).toBe(
      '12.50 ft',
    )
    expect(displayValue(3810, 'length', { displayUnits: 'meters', decimalPlaces: 3 })).toBe(
      '3.810 m',
    )
    expect(displayValue(3810, 'length', 'feet')).toBe('12.500 ft')
    expect(displayValue(3810, 'length', 'meters')).toBe('3.810 m')
  })
  it('reserves keywords case-insensitively', () => {
    expect(isFormulaReservedWord('If')).toBe(true)
    expect(isFormulaReservedWord('width')).toBe(false)
  })
})

describe('floor, ceil and round', () => {
  it.each<[string, number]>([
    ['floor(2.7)', 2],
    ['floor(-2.2)', -3],
    ['ceil(2.2)', 3],
    ['ceil(-2.7)', -2],
    ['round(2.4)', 2],
    ['round(2.5)', 3],
    ['round(-2.5)', -3],
    ['round(-2.4)', -2],
    ['round(0.5)', 1],
    ['floor(width / 250) + 1', 3],
    ['ceil(width / 250)', 3],
    ['floor(width / 2)', 300],
    ["floor(10' / 1')", 10],
    ['floor(0.3 / 0.1)', 3],
    ['ceil(0.1 + 0.2 - 0.3)', 0],
    ['floor(angle / 7)', 4],
    ['FLOOR(min(width, depth) / 300)', 1],
    ['if(open, round(count / 2), 0)', 2],
  ])('%s = %s', (text, expected) => expect(value(text)).toBe(expected))

  it('normalizes negative zero', () => expect(value('ceil(-0.4)')).toBe(0))

  it.each<[string, string]>([
    ['floor(open)', '`floor` needs a number, not a yes/no value'],
    ['ceil(width > 1)', '`ceil` needs a number, not a yes/no value'],
    ['round(yes)', '`round` needs a number, not a yes/no value'],
  ])('%s → %s', (text, error) => expect(run(text)).toEqual({ ok: false, error }))

  it.each<[string, string]>([
    ['floor', '`floor` needs parentheses: floor(x)'],
    ['ceil + 1', '`ceil` needs parentheses: ceil(x)'],
    ['floor()', '`floor` needs one value: floor(x)'],
    ['round(1, 2)', '`round` needs one value: round(x)'],
    ['ceil(1', 'Missing `)`'],
  ])('%j → %s', (text, error) => expect(parseError(text)).toBe(error))

  it.each<[string, 'length' | 'angle' | 'number' | 'boolean', string | null]>([
    ['floor(width / 2)', 'length', null],
    ['round(angle)', 'angle', null],
    ['ceil(width / depth)', 'number', null],
    ['floor(width) > 1', 'boolean', null],
    ['floor(open)', 'number', '`floor` needs a number, not a yes/no value'],
    ['round(width > 1)', 'length', '`round` needs a number, not a yes/no value'],
    ['ceil(width)', 'boolean', 'This parameter needs a yes/no formula, not a number'],
  ])('%s as %s → %s', (text, expected, error) => {
    const parsed = parseFormula(text)
    if (!parsed.ok) throw new Error(parsed.error)
    expect(checkFormulaKind(parsed.ast, expected, kindOf)).toBe(error)
  })

  it('reads its argument as a dependency', () => {
    const parsed = parseFormula('floor(width / depth) + count')
    expect(parsed.ok && formulaDependencies(parsed.ast)).toEqual(['width', 'depth', 'count'])
  })

  it.each<[string, string]>([
    ['FLOOR(a/b)+1', 'floor(a / b) + 1'],
    ['Ceil( a )', 'ceil(a)'],
    ['ROUND(-a)', 'round(-a)'],
  ])('formats %s → %s', (text, expected) => {
    const parsed = parseFormula(text)
    expect(parsed.ok && formatFormula(parsed.ast)).toBe(expected)
    if (parsed.ok) expect(parseFormula(formatFormula(parsed.ast))).toEqual(parsed)
  })

  it('reserves the three words case-insensitively', () => {
    for (const word of ['floor', 'ceil', 'round', 'Floor', 'CEIL', 'Round'])
      expect(isFormulaReservedWord(word)).toBe(true)
    expect(isFormulaReservedWord('floors')).toBe(false)
  })
})

describe('bracketed names and other syntaxes (ZR-2)', () => {
  const lookup = (values: Record<string, FormulaValue>) => (name: string) => values[name]

  it('reads a bracketed name with spaces beside bare names', () => {
    const parsed = parseFormula("[Clear height] * [ Wall Area ] + width >= 10'")
    if (!parsed.ok) throw new Error(parsed.error)
    expect(formulaDependencies(parsed.ast)).toEqual(['Clear height', 'Wall Area', 'width'])
    expect(formatFormula(parsed.ast)).toBe("[Clear height] * [Wall Area] + width >= 10'")
    expect(parseFormula(formatFormula(parsed.ast))).toEqual(parsed)
    const value = evaluateFormula(
      parsed.ast,
      lookup({ 'Clear height': 2, 'Wall Area': 1000, width: 1048 }),
    )
    expect(value).toEqual({ ok: true, value: true })
    const keyword = parseFormula('[if] + [My_name]')
    expect(keyword.ok && formatFormula(keyword.ast)).toBe('[if] + My_name')
  })

  it('refuses an empty or unclosed bracket', () => {
    expect(parseFormula('[ ]')).toEqual({
      ok: false,
      error: 'A name in brackets is empty',
      from: 0,
      to: 3,
    })
    expect(parseFormula('[Length * 2')).toEqual({
      ok: false,
      error: 'Missing `]`',
      from: 0,
      to: 11,
    })
  })

  it('takes names only in brackets, decimal commas and exponents when asked', () => {
    const bluebeam = { bracketedNamesOnly: true, decimalComma: true, exponent: true }
    expect(parseFormula('Length * 2', bluebeam)).toEqual({
      ok: false,
      error: 'Names go in brackets: [Length]',
      from: 0,
      to: 6,
    })
    const value = (text: string) => {
      const parsed = parseFormula(text, bluebeam)
      if (!parsed.ok) throw new Error(parsed.error)
      return evaluateFormula(parsed.ast, lookup({ A: 4 }))
    }
    expect(value('[A] - 1,5')).toEqual({ ok: true, value: 2.5 })
    expect(value('1e3 + 2.5E-1')).toEqual({ ok: true, value: 1000.25 })
    // Inside a call a comma separates.
    expect(value('max(1,5) + if([A] > 3,1,2)')).toEqual({ ok: true, value: 6 })
    expect(value('max((1,5), 1)')).toEqual({ ok: true, value: 1.5 })
    expect(parseFormula('1,5').ok).toBe(false)
  })
})

describe('estimating functions and units (ES-0)', () => {
  const units: Record<string, FormulaUnitInfo> = {
    lf: { dimension: { length: 1 }, toBase: 0.3048 },
    in: { dimension: { length: 1 }, toBase: 0.0254 },
    sf: { dimension: { length: 2 }, toBase: 0.09290304 },
    cy: { dimension: { length: 3 }, toBase: 0.764554857984 },
    ea: { dimension: {} },
  }
  const syntax: FormulaSyntax = {
    text: true,
    units: (code) => (units[code.toLowerCase()] ? code.toLowerCase() : undefined),
  }
  const scope: Record<string, FormulaValue | FormulaQuantity> = {
    Length: { value: 10, unit: 'lf' },
    Area: { value: 810, unit: 'sf' },
    Thickness: { value: 8, unit: 'in' },
    System: 'flying',
    select: 7,
  }
  const evaluate = (text: string, options: EvaluateFormulaOptions = {}) => {
    const parsed = parseFormula(text, syntax)
    if (!parsed.ok) throw new Error(`parse failed for ${text}: ${parsed.error}`)
    return evaluateFormula(parsed.ast, (name) => scope[name], {
      units: (code) => units[code],
      ...options,
    })
  }

  it('rounds up to whole numbers and to steps', () => {
    expect(value('roundup(2.1)')).toBe(3)
    expect(value('roundup(0.3 / 0.1)')).toBe(3)
    expect(value('roundup(7, 4)')).toBe(8)
    expect(value('roundup(8, 4)')).toBe(8)
    expect(parseError('roundup(1, 2, 3)')).toMatch(/one or two values/)
  })

  it('rounds down to whole numbers and to steps (Revit schedule formulas, RSC7)', () => {
    expect(value('rounddown(2.9)')).toBe(2)
    expect(value('rounddown(-2.1)')).toBe(-3)
    expect(value('rounddown(0.3 / 0.1)')).toBe(3)
    expect(value('rounddown(7, 4)')).toBe(4)
    expect(value('rounddown(8, 4)')).toBe(8)
    expect(run('rounddown(8, 0)').ok).toBe(false)
    expect(parseError('rounddown(1, 2, 3)')).toMatch(/one or two values/)
  })

  it('selects by key and bands by upper limits', () => {
    expect(value('select(2, 1, 10, 2, 20, 0)')).toBe(20)
    expect(value('select(5, 1, 10, 2, 20, 0)')).toBe(0)
    expect(run('select(5, 1, 10)')).toEqual({ ok: false, error: '`select` has no case for 5' })
    expect(value('band(10, 10, 1, 16, 2, 3)')).toBe(1)
    expect(value('band(12, 10, 1, 16, 2, 3)')).toBe(2)
    expect(value('band(20, 10, 1, 16, 2, 3)')).toBe(3)
    expect(run('band(20, 10, 1, 16, 2)')).toEqual({ ok: false, error: '`band` has no band for 20' })
    expect(parseError('select(1, 2)')).toMatch(/needs a key, a case and a value/)
  })

  it('keeps the estimating words as names unless called', () => {
    expect(evaluate('select + 1')).toEqual({ ok: true, value: 8 })
    expect(isFormulaReservedWord('select')).toBe(false)
  })

  it('reads text only where the syntax allows it, comparing without regard to case', () => {
    expect(parseError('"flying"')).toBe('Unexpected character `"`')
    expect(evaluate('select(System, "FLYING", 1, "handset", 2)')).toEqual({ ok: true, value: 1 })
    expect(evaluate('if(System = "handset", 1, 2)')).toEqual({ ok: true, value: 2 })
    expect(evaluate('System + 1')).toEqual({ ok: false, error: '`+` needs numbers, not text' })
    const parsed = parseFormula('select([System], "flying", 12IN, 6in)', syntax)
    expect(parsed.ok && formatFormula(parsed.ast)).toBe('select(System, "flying", 12in, 6in)')
  })

  it('looks values up in the host’s tables', () => {
    const lookupTable: EvaluateFormulaOptions['lookup'] = (table, keys) =>
      table === 'Form sets' && keys[0] === 3 ? { value: 2, unit: 'ea' } : undefined
    expect(evaluate('lookup("Form sets", 3) * 2', { lookup: lookupTable })).toEqual({
      ok: true,
      value: 4,
      unit: { ea: 1 },
    })
    expect(evaluate('lookup("Form sets", 5)', { lookup: lookupTable })).toEqual({
      ok: false,
      error: '`lookup` finds no row 5 in Form sets',
    })
  })

  it('tracks units through `*` and `/`, and `convert` asks for one partway', () => {
    // `*` and `/` take the numbers as they are and combine the units.
    expect(evaluate('Area * Thickness / 12 / 27')).toEqual({
      ok: true,
      value: 20,
      unit: { sf: 1, in: 1 },
    })
    const converted = evaluate('convert(Area * Thickness, "cy")')
    expect(converted.ok && converted.value).toBeCloseTo(20, 12)
    expect(converted.ok && converted.unit).toEqual({ cy: 1 })
    // A sum converts the right side and keeps the left unit, as `convert` would (AFU1).
    expect(evaluate('Length + 6in')).toEqual({ ok: true, value: 10.5, unit: { lf: 1 } })
    expect(evaluate('Length + convert(6in, "lf")')).toEqual({
      ok: true,
      value: 10.5,
      unit: { lf: 1 },
    })
    expect(evaluate('Length > 9in')).toEqual({ ok: true, value: true })
    expect(evaluate('Length + 2')).toEqual({ ok: true, value: 12, unit: { lf: 1 } })
    expect(evaluate('Length + Area')).toEqual({
      ok: false,
      error: '`+` needs values of one dimension, not lf and sf',
    })
    expect(evaluate('convert(Length, "sf")')).toEqual({
      ok: false,
      error: "Can't convert lf to sf",
    })
    expect(parseError('12xy')).toBe('Unexpected `xy`')
    expect(parseFormula('12xy', syntax)).toEqual({
      ok: false,
      error: 'Unknown unit xy',
      from: 0,
      to: 4,
    })
    expect(formatFormulaUnit({ sf: 1, in: 1 })).toBe('sf·in')
    expect(formatFormulaUnit({ sf: 1, hr: -1 })).toBe('sf/hr')
  })

  it('reads the shared estimating units by default', () => {
    const { syntax: shared, units: registry } = unitFormulaSyntax()
    const parsed = parseFormula('convert(27CF * 0 + 810SF * 1M / 1M, "m2") + 0', shared)
    expect(parsed).toEqual({ ok: false, error: 'Unknown unit CF', from: 8, to: 12 })
    const area = parseFormula('convert(1000SF, "m2")', shared)
    if (!area.ok) throw new Error(area.error)
    const result = evaluateFormula(area.ast, () => undefined, { units: registry })
    expect(result.ok && result.value).toBeCloseTo(92.90304, 9)
    // Without a registry the evaluator still knows the built-in units.
    expect(evaluateFormula(area.ast, () => undefined)).toEqual(result)
  })

  it('checks the kinds of the new functions', () => {
    const kindsOf = (name: string) => (name === 'System' ? 'text' : 'number')
    const check = (text: string) => {
      const parsed = parseFormula(text, syntax)
      if (!parsed.ok) throw new Error(parsed.error)
      return checkFormulaKind(parsed.ast, 'number', kindsOf)
    }
    expect(check('select(System, "flying", 1, 2)')).toBeNull()
    expect(check('select(System, "flying", 1, "x")')).toBe(
      '`select` gives a number in one branch and text in another',
    )
    expect(check('band(Count, 10, 1, 2)')).toBeNull()
    expect(check('System')).toBe('This number needs a number, not text')
  })
})

describe('form calculation syntax (PDF forms, FA26)', () => {
  const form = { dottedNames: true, formFunctions: true }
  const value = (text: string, values: Record<string, number> = {}) => {
    const parsed = parseFormula(text, form)
    if (!parsed.ok) throw new Error(parsed.error)
    const result = evaluateFormula(parsed.ast, (name) => values[name])
    return result.ok ? result.value : result.error
  }

  it('reads dotted names only with the option', () => {
    expect(value('order.qty * 2', { 'order.qty': 3 })).toBe(6)
    // Without it, `.qty` reads a member of `order` (FI4), never a name `order.qty`.
    const plain = parseFormula('order.qty')
    expect(plain.ok && formulaDependencies(plain.ast)).toEqual(['order'])
  })

  it('evaluates sum, product, average, abs and round to digits', () => {
    expect(value('sum(a, b, 1)', { a: 2, b: 3 })).toBe(6)
    expect(value('product(a, b)', { a: 2, b: 3 })).toBe(6)
    expect(value('average(a, b)', { a: 2, b: 3 })).toBe(2.5)
    expect(value('abs(a - b)', { a: 2, b: 3 })).toBe(1)
    expect(value('round(2.345, 2)')).toBe(2.35)
    expect(value('round(-2.5)')).toBe(-3)
  })

  it('keeps the functions out of other grammars, and a bare name stays a name', () => {
    expect(parseFormula('sum(a, b)').ok).toBe(false)
    expect(parseFormula('round(a, 2)').ok).toBe(false)
    expect(value('sum + 1', { sum: 1 })).toBe(2)
    expect(parseFormula('abs(a, b)', form).ok).toBe(false)
    expect(parseFormula('round(a, 1, 2)', form).ok).toBe(false)
  })
})

describe('filter text functions (view-filters.md VF7)', () => {
  const filter: FormulaSyntax = { bracketedNamesOnly: true, text: true, filterFunctions: true }
  const texts: Record<string, FormulaValue> = { Mark: 'W-12a', Width: 600 }
  const evaluate = (text: string) => {
    const parsed = parseFormula(text, filter)
    if (!parsed.ok) throw new Error(`parse failed for ${text}: ${parsed.error}`)
    return evaluateFormula(parsed.ast, (name) => texts[name])
  }

  it('tests text without regard to case', () => {
    expect(evaluate('contains([Mark], "12A")')).toEqual({ ok: true, value: true })
    expect(evaluate('contains([Mark], "13")')).toEqual({ ok: true, value: false })
    expect(evaluate('beginswith([Mark], "w-")')).toEqual({ ok: true, value: true })
    expect(evaluate('beginswith([Mark], "12")')).toEqual({ ok: true, value: false })
    expect(evaluate('endswith([Mark], "A")')).toEqual({ ok: true, value: true })
    expect(evaluate('not endswith([Mark], "W")')).toEqual({ ok: true, value: true })
  })

  it('needs text and two values', () => {
    expect(evaluate('contains([Width], "6")').ok).toBe(false)
    const parsed = parseFormula('contains([Mark])', filter)
    expect(parsed.ok).toBe(false)
  })

  it('are functions only with the flag', () => {
    expect(parseFormula('contains([Mark], "a")', { text: true }).ok).toBe(false)
    expect(parseFormula('contains + 1').ok).toBe(true)
    expect(scanFormula('contains([Mark], "a")', filter)[0]).toMatchObject({
      kind: 'function',
      name: 'contains',
    })
  })

  it('kind-checks as yes/no over text', () => {
    const parsed = parseFormula('contains([Mark], "a")', filter)
    if (!parsed.ok) throw new Error(parsed.error)
    expect(checkFormulaKind(parsed.ast, 'boolean', () => 'text')).toBeNull()
    expect(checkFormulaKind(parsed.ast, 'boolean', () => 'length')).not.toBeNull()
  })

  it('are listed for the filter dialect only', () => {
    const offered = formulaFunctionsFor('filter')
    for (const name of ['contains', 'beginswith', 'endswith'] as const) {
      const entry = offered.find((fn) => fn.name === name)
      expect(entry?.signature).toContain(name)
      expect(entry?.example).toContain(name)
      expect(formulaFunctionsFor('estimating').some((fn) => fn.name === name)).toBe(false)
    }
    expect(offered.some((fn) => fn.name === 'if')).toBe(true)
  })
})
