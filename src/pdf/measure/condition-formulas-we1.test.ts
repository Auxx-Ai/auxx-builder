/**
 * The condition formulas' reader on `WE-1a`'s build items: a measure the kind cannot have reads 0
 * while a required blank still blanks the row; a tag read is 1 or 0; a work item converts as
 * written. `field-values-we1.test.ts` asks the same of the field resolver and holds the two readers
 * equal.
 */
import { describe, expect, it } from 'vitest'
import {
  MEASURE_FIELD_NAMES,
  MEASURE_KEYS_OF_KIND,
  type PdfField,
  type PdfFieldValues,
} from '../model/field'
import { measureOutsideDrawnAs } from '../../project-records/formula-read-kinds'
import { applyConditionFormulas, type FormulaScope, measureOutsideKind } from './condition-formulas'
import type { RealQuantities } from './quantities'

const FIELDS: PdfField[] = [
  { id: 'net', name: 'Net height', kind: 'length', order: 0 },
  { id: 'face', name: 'Wall face', kind: 'number', quantity: 'area', order: 1 },
  { id: 'input-depth', name: 'Thickness', kind: 'length', order: 2, required: true },
  {
    id: 'work',
    name: 'Column work',
    kind: 'choice',
    several: 'tags',
    order: 3,
    choices: [
      { id: 'sack', name: 'Sack finish' },
      { id: 'fip', name: 'Form in place' },
    ],
  },
  {
    id: 'mix',
    name: 'Mix',
    kind: 'choice',
    order: 4,
    choices: [
      { id: 'm4', name: '4000 psi' },
      { id: 'm5', name: '5000 psi' },
    ],
  },
  {
    id: 'other',
    name: 'Other work',
    kind: 'choice',
    several: 'tags',
    order: 5,
    usedBy: ['walls'],
    choices: [{ id: 'x', name: 'Sack finish' }],
  },
  { id: 'form', name: 'Form area', kind: 'number', quantity: 'area', order: 6 },
  { id: 'density', name: 'Rebar density', kind: 'number', unit: 'lb/sf', order: 7 },
]

const FOLDERS = [
  { id: 'decks', parentId: null, family: { guideEntryIds: [] } },
  { id: 'walls', parentId: null, family: { guideEntryIds: [] } },
] as never

/** What formula `text` (in a field of `quantity`, `unit` and `workItem`) gives over `real`. */
function formula(
  text: string,
  options: {
    kind?: FormulaScope['type']['kind']
    real?: RealQuantities
    own?: PdfFieldValues
    fields?: PdfField[]
    target?: Partial<PdfField>
  } = {},
): number | undefined {
  const target: PdfField = {
    id: 'q',
    name: 'Q',
    kind: 'number',
    order: 99,
    default: { kind: 'formula', text },
    ...options.target,
  }
  const real = options.real ?? ({ areaMm2: 4_000_000, perimeterMm: 8000 } as RealQuantities)
  const out = applyConditionFormulas(structuredClone(real), {
    type: { kind: options.kind ?? 'measure-area', folderId: 'decks' },
    setup: { fields: [...(options.fields ?? FIELDS), target], takeoffFolders: FOLDERS },
    own: options.own ?? {
      net: 3000,
      face: 5000,
      work: ['Sack finish'],
      mix: '4000 psi',
      other: ['Sack finish'],
      form: 100,
      density: 2,
    },
  })
  return out.formulas?.Q
}

describe('a measure the kind cannot have (WE-1)', () => {
  it('reads 0, so a wall drawn as an area reads its face', () => {
    expect(formula('[Length] * [Net height] + [Wall face]')).toBe(5000)
    expect(formula('[Count]')).toBe(0)
    expect(formula('[Object Length] + 1')).toBe(1)
  })

  it('leaves a required size left blank blanking the formula (WB77)', () => {
    expect(formula('[Length] * [Thickness] + [Wall face]')).toBeUndefined()
  })

  it('leaves a measure the kind has but the drawing left blank blank', () => {
    // A Symbol count has its size's measures, reading blank.
    expect(
      formula('[Section width]', { kind: 'measure-count', real: { count: 3 } }),
    ).toBeUndefined()
    expect(formula('[Count]', { kind: 'measure-count', real: { count: 3 } })).toBe(3)
    // An area's own measure the drawing did not give stays blank as it was.
    expect(formula('[Bottom area]')).toBeUndefined()
  })

  it('leaves a field of a measure’s name to read as a field', () => {
    const own: PdfField = { id: 'sw', name: 'Section width', kind: 'length', order: 8 }
    expect(formula('[Section width] + 1', { fields: [...FIELDS, own] })).toBeUndefined()
  })

  it('is one rule, the book’s copy too', () => {
    const kinds = Object.keys(MEASURE_KEYS_OF_KIND)
    const book = {
      'measure-area': 'area',
      'measure-perimeter': 'perimeter',
      'measure-polylength': 'linear',
      'measure-count': 'count',
    } as Record<string, string>
    for (const name of [...Object.values(MEASURE_FIELD_NAMES), 'Width', 'Thickness', 'Plan area'])
      for (const kind of kinds) {
        expect(measureOutsideDrawnAs(name, kind), `${name} on ${kind}`).toBe(
          measureOutsideKind(name, kind),
        )
        expect(measureOutsideDrawnAs(name, book[kind]), `${name} on ${book[kind]}`).toBe(
          measureOutsideKind(name, kind),
        )
      }
    expect(measureOutsideKind('length', 'measure-area')).toBe(true)
    expect(measureOutsideKind('Length', 'zone')).toBe(false)
    expect(measureOutsideKind('Length', undefined)).toBe(false)
  })
})

describe('a tag read (WE28)', () => {
  it('reads 1 or 0 on a tags field and on a single choice', () => {
    expect(formula('[Column work: Sack finish]')).toBe(1)
    expect(formula('[Column work: Form in place]')).toBe(0)
    expect(formula('[Mix: 4000 psi]')).toBe(1)
    expect(formula('[Mix: 5000 psi]')).toBe(0)
    expect(formula('[Column work: Sack finish]', { own: {} })).toBe(0)
  })

  it('reads 0 for a field that does not reach the family (U5)', () => {
    expect(formula('[Other work: Sack finish]')).toBe(0)
  })

  it('gives way to a field named with the colon', () => {
    const named: PdfField = {
      id: 'colon',
      name: 'Column work: Sack finish',
      kind: 'number',
      order: 9,
    }
    expect(
      formula('[Column work: Sack finish]', {
        fields: [...FIELDS, named],
        own: { work: ['Sack finish'], colon: 7 },
      }),
    ).toBe(7)
  })

  it('scales a figure', () => {
    expect(formula('[Form area] * (1 - [Column work: Form in place])')).toBe(100)
    expect(
      formula('[Form area] * (1 - [Column work: Form in place])', {
        own: { form: 100, work: ['Form in place'] },
      }),
    ).toBe(0)
  })
})

describe('a work item converts as written (WE29)', () => {
  const thick = { ...FIELDS[2], required: undefined } as PdfField
  const fields = [...FIELDS.filter((field) => field.id !== 'input-depth'), thick]

  it('gives cubic yards and pounds', () => {
    const own = { 'input-depth': 200, density: 2 }
    // 4 m² × 0.2 m = 0.8 m³.
    expect(
      formula('[Area] * [Thickness]', {
        fields,
        own,
        target: { unit: 'CY', workItem: {} },
      }),
    ).toBeCloseTo(0.8 / 0.764_554_857_984, 12)
    // 4 m² = 43.06 sf, at 2 lb/sf.
    expect(
      formula('[Area] * [Rebar density]', { fields, own, target: { unit: 'LB', workItem: {} } }),
    ).toBeCloseTo((2 * 4) / 0.092_903_04, 9)
  })

  it('leaves a field without workItem as it was', () => {
    expect(
      formula('[Area] * [Thickness]', {
        fields,
        own: { 'input-depth': 200 },
        target: { unit: 'CY' },
      }),
    ).toBe(800_000_000)
  })
})
