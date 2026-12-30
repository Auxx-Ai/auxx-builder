import { describe, expect, it } from 'vitest'
import { unitFormulaSyntax } from '../../formula/formula'
import {
  bareNameIsReference,
  type FormulaToken,
  formulaSegments,
  pickerGroups,
  pickerItems,
  referencesUsed,
  resolveReference,
  segmentsText,
  tableIndex,
  tokenIndex,
} from './formula-field-model'
import { docFromText, layoutOf, offsetAt, positionAt, textOfDoc } from './formula-schema'

const { syntax } = unitFormulaSyntax()
const tokens: FormulaToken[] = [
  { kind: 'variable', id: 'd', name: 'Depth', group: 'Variables', unit: 'lf' },
  { kind: 'variable', id: 'h', name: 'Clear height', group: 'Variables', unit: 'lf' },
  { kind: 'global', id: 'w', name: 'Waste', group: 'Globals' },
  { kind: 'spec', id: 's', name: 'Finish', group: 'Specifications', aliases: ['Finish.value'] },
  { kind: 'formula', id: 'f', name: 'Wall area', group: 'Library formulas' },
  { kind: 'table', id: 't', name: 'Rebar', group: 'Lookup tables' },
]
const known = bareNameIsReference(tokens)

describe('formula text ↔ segments', () => {
  it('round-trips formula text through segments and doc', () => {
    for (const text of [
      'Depth * 2',
      '2 * [Clear height] + Depth / Waste',
      '[ Depth ] + Other',
      'lookup("Rebar", Finish.value)',
      'select(Finish, "a[b]", 1, "{c}", 2, [Depth])',
      '"[not a name" + Depth',
      'Depth + (',
      '=  Depth   +   1  ',
      '12xy + [Depth',
      '',
    ]) {
      const segments = formulaSegments(text, syntax, known)
      expect(segmentsText(segments), text).toBe(text)
      expect(textOfDoc(docFromText(text, syntax, known)), text).toBe(text)
    }
  })

  it('makes badges of bracketed names, tables and known bare names only', () => {
    const refs = formulaSegments(
      'Depth + Other + [Unknown] + lookup("Rebar", 1) + "Depth" + [Clear height]',
      syntax,
      known,
    ).flatMap((segment) => (segment.kind === 'ref' ? [[segment.ref, segment.raw]] : []))
    expect(refs).toEqual([
      ['name', 'Depth'],
      ['name', '[Unknown]'],
      ['table', '"Rebar"'],
      ['name', '[Clear height]'],
    ])
  })

  it('keeps how a name was written (UI11)', () => {
    const [bare, , bracketed] = formulaSegments('Depth + [Depth]', syntax, known)
    expect(bare).toMatchObject({ kind: 'ref', name: 'Depth', bracketed: false, raw: 'Depth' })
    expect(bracketed).toMatchObject({ name: 'Depth', bracketed: true, raw: '[Depth]' })
  })

  it('without tokens, every name is a badge', () => {
    const all = bareNameIsReference(undefined)
    expect(formulaSegments('A + B', syntax, all).filter((s) => s.kind === 'ref')).toHaveLength(2)
  })
})

describe('document layout', () => {
  it('maps text offsets to positions across badges', () => {
    const doc = docFromText('[Clear height] * 2', syntax, known)
    const layout = layoutOf(doc)
    expect(layout.text).toBe('[Clear height] * 2')
    // The badge is one position (1–2); the text after it starts at 2.
    expect(positionAt(layout, 0)).toBe(1)
    expect(positionAt(layout, 14)).toBe(2)
    expect(positionAt(layout, 5, -1)).toBe(1)
    expect(positionAt(layout, 5, 1)).toBe(2)
    expect(positionAt(layout, 18)).toBe(6)
    expect(offsetAt(layout, 2)).toBe(14)
    expect(offsetAt(layout, 6)).toBe(18)
  })
})

describe('tokens', () => {
  it('resolves names, aliases and tables without regard to case', () => {
    const names = tokenIndex(tokens)
    const tables = tableIndex(tokens)
    expect(resolveReference({ ref: 'name', name: 'depth' }, names, tables)?.id).toBe('d')
    expect(resolveReference({ ref: 'name', name: 'finish.VALUE' }, names, tables)?.id).toBe('s')
    expect(resolveReference({ ref: 'table', name: 'rebar' }, names, tables)?.id).toBe('t')
    expect(resolveReference({ ref: 'name', name: 'Rebar' }, names, tables)).toBeUndefined()
  })

  it('lists the references used once each, in order', () => {
    expect(
      referencesUsed('Depth * [depth] + lookup("Rebar", Finish) + Depth', syntax).map(
        (reference) => `${reference.ref}:${reference.name}`,
      ),
    ).toEqual(['name:Depth', 'table:Rebar', 'name:Finish'])
  })
})

describe('picker', () => {
  it('groups by source with the functions last', () => {
    const groups = pickerGroups(tokens, '', { functions: 'estimating' })
    expect(groups.map((group) => group.heading)).toEqual([
      'Variables',
      'Globals',
      'Specifications',
      'Library formulas',
      'Lookup tables',
      'Functions',
    ])
  })

  it('filters by the query, names that start with it first, and offers Create', () => {
    const groups = pickerGroups(tokens, 'h', { functions: false, canCreate: true })
    expect(
      pickerItems(groups).map((item) =>
        item.kind === 'token' ? item.token.name : item.kind === 'create' ? `+${item.name}` : '',
      ),
    ).toEqual(['Depth', 'Clear height', 'Finish', '+h'])
    const exact = pickerGroups(tokens, 'depth', { functions: false, canCreate: true })
    expect(exact.map((group) => group.heading)).toEqual(['Variables'])
  })

  it('finds functions by name and description', () => {
    const items = pickerItems(pickerGroups([], 'round', { functions: 'estimating' }))
    const signatures = items.map((item) => (item.kind === 'function' ? item.fn.signature : ''))
    // Name matches come first, then functions whose descriptions say "Rounds".
    expect(signatures[0]).toBe('round(x)')
    expect(signatures).toContain('roundup(x, step?)')
    expect(signatures).toContain('floor(x)')
    expect(signatures.indexOf('roundup(x, step?)')).toBeLessThan(signatures.indexOf('floor(x)'))
    expect(signatures.indexOf('roundup(x, step?)')).toBeLessThan(signatures.indexOf('ceil(x)'))
  })
})
