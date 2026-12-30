/**
 * The field resolver on `WE-1a`'s build items, the same cases as `condition-formulas-we1.test.ts`,
 * and one test holding the two readers equal over a set of parts: what the workbook's cell shows
 * (`fieldValue`) is what the row's measure holds (`measuredQuantities`, `applyConditionFormulas`).
 */
import { describe, expect, it } from 'vitest'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfField, PdfFieldValues } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { defaultMeasurementType } from '../model/measurement-type'
import { measuredQuantities } from '../measure/scale'
import { fieldFormulaUnitCheck, fieldValue, isTagReadName } from './field-values'
import { fieldFormulaCheck, fieldFormulaTokens } from './field-formula-tokens'

const square = (x: number, y: number, w: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + w },
  { x, y: y + w },
]

/** The formula fields, one per case: `[Q…]`. */
const CASES: Readonly<Record<string, string>> = {
  face: '[Length] * [Net height] + [Wall face]',
  required: '[Length] * [Thickness] + [Wall face]',
  count: '[Count]',
  size: '[Section width]',
  sack: '[Column work: Sack finish]',
  fip: '[Column work: Form in place]',
  mix: '[Mix: 4000 psi]',
  other: '[Other work: Sack finish]',
  scaled: '[Form area] * (1 - [Column work: Form in place])',
}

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
  { id: 'cast', name: 'Cast thickness', kind: 'length', order: 8 },
  ...Object.entries(CASES).map(
    ([id, text], at): PdfField => ({
      id: `q-${id}`,
      name: `Q ${id}`,
      kind: 'number',
      order: 20 + at,
      default: { kind: 'formula', text },
    }),
  ),
  {
    id: 'q-cy',
    name: 'Concrete CY',
    kind: 'number',
    unit: 'CY',
    order: 40,
    workItem: {},
    default: { kind: 'formula', text: '[Area] * [Cast thickness]' },
  },
  {
    id: 'q-lb',
    name: 'Rebar LB',
    kind: 'number',
    unit: 'LB',
    order: 41,
    workItem: {},
    default: { kind: 'formula', text: '[Area] * [Rebar density]' },
  },
  {
    id: 'q-plain',
    name: 'Plain CY',
    kind: 'number',
    unit: 'CY',
    order: 42,
    default: { kind: 'formula', text: '[Area] * [Cast thickness]' },
  },
]

let n = 0
const id = () => `m${++n}`

/** A page at 1:100, the fields above, a family Decks with an area, a Linear and a count condition. */
function sample(fields: PdfField[] = FIELDS): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Sheet.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 300, heightMm: 300, rotation: 0 }],
  })
  doc.records.calibrations.push(
    createCalibration(
      {
        pageId: doc.pages[0].id,
        ratio: 100,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  )
  doc.records.fields = structuredClone(fields)
  doc.records.takeoffFolders.push(
    { id: 'decks', name: 'Decks', parentId: null, order: 0, family: { guideEntryIds: [] } },
    { id: 'walls', name: 'Walls', parentId: null, order: 1, family: { guideEntryIds: [] } },
  )
  doc.records.measurementTypes.push(
    { ...defaultMeasurementType('measure-area'), id: 'slab', name: 'Slab', folderId: 'decks' },
    {
      ...defaultMeasurementType('measure-polylength'),
      id: 'line',
      name: 'Line',
      folderId: 'decks',
    },
    {
      ...defaultMeasurementType('measure-count'),
      id: 'column',
      name: 'Column',
      folderId: 'decks',
    },
  )
  return doc
}

function object<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  typeId: string,
  geometry: PdfMeasurementGeometryMap[K],
  fields?: PdfFieldValues,
): PdfMarkup {
  const made = createMeasurementMarkup(
    doc,
    { kind, typeId, pageId: doc.pages[0].id, geometry, author: 'me', at: '2026-11-09T00:00:00Z' },
    id,
  ) as PdfMarkup
  if (fields) Object.assign(made, { fields })
  doc.records.markups.push(made)
  return made
}

const HELD: PdfFieldValues = {
  net: 3000,
  face: 5000,
  work: ['Sack finish'],
  mix: '4000 psi',
  other: ['Sack finish'],
  form: 100,
  density: 2,
  cast: 200,
}

/** An area of 2 m × 2 m, a Linear of 5 m and a symbol count of three, each holding `held`. */
function parts(doc: PdfDocument, held: PdfFieldValues = HELD) {
  return {
    area: object(doc, 'measure-area', 'slab', { loops: [square(10, 10, 20)] }, held),
    line: object(
      doc,
      'measure-polylength',
      'line',
      {
        points: [
          { x: 10, y: 50 },
          { x: 60, y: 50 },
        ],
      },
      held,
    ),
    count: object(
      doc,
      'measure-count',
      'column',
      {
        points: [
          { x: 10, y: 80 },
          { x: 20, y: 80 },
          { x: 30, y: 80 },
        ],
      },
      held,
    ),
  }
}

const cell = (doc: PdfDocument, markup: PdfMarkup, fieldId: string) =>
  fieldValue(doc, markup, fieldId).value

describe('a measure the kind cannot have (WE-1)', () => {
  it('reads 0, while a required blank still blanks the row', () => {
    const doc = sample()
    const { area, line } = parts(doc)
    expect(cell(doc, area, 'q-face')).toBe(5000)
    expect(cell(doc, area, 'q-required')).toBeNull()
    expect(cell(doc, area, 'q-count')).toBe(0)
    expect(cell(doc, line, 'q-count')).toBe(0)
  })

  it('leaves a Symbol count’s size blank', () => {
    const doc = sample()
    const { count } = parts(doc)
    expect(cell(doc, count, 'q-size')).toBeNull()
    expect(cell(doc, count, 'q-count')).toBe(3)
  })
})

describe('a tag read (WE28)', () => {
  it('reads 1 or 0 on a tags field and a single choice, 0 where the field does not reach', () => {
    const doc = sample()
    const { area } = parts(doc)
    expect(cell(doc, area, 'q-sack')).toBe(1)
    expect(cell(doc, area, 'q-fip')).toBe(0)
    expect(cell(doc, area, 'q-mix')).toBe(1)
    expect(cell(doc, area, 'q-other')).toBe(0)
    expect(cell(doc, area, 'q-scaled')).toBe(100)
    const bare = parts(doc, { form: 100 }).area
    expect(cell(doc, bare, 'q-sack')).toBe(0)
    expect(isTagReadName(doc, 'column work: SACK finish')).toBe(true)
    expect(isTagReadName(doc, 'Column work: Gone')).toBe(false)
  })

  it('gives way to a field named with the colon', () => {
    const colon: PdfField = {
      id: 'colon',
      name: 'Column work: Sack finish',
      kind: 'number',
      order: 9,
    }
    const doc = sample([...FIELDS, colon])
    const { area } = parts(doc, { ...HELD, colon: 7 })
    expect(cell(doc, area, 'q-sack')).toBe(7)
    expect(isTagReadName(doc, 'Column work: Sack finish')).toBe(false)
  })
})

describe('a work item converts as written (WE29)', () => {
  it('gives cubic yards and pounds, a field without workItem as it was', () => {
    const doc = sample()
    const { area } = parts(doc)
    expect(cell(doc, area, 'q-cy')).toBeCloseTo(0.8 / 0.764_554_857_984, 12)
    expect(cell(doc, area, 'q-lb')).toBeCloseTo((2 * 4) / 0.092_903_04, 9)
    expect(cell(doc, area, 'q-plain')).toBe(800_000_000)
  })

  it('checks a work item’s formula in its mode, and a plain one as PO32 has it', () => {
    const doc = sample()
    expect(
      fieldFormulaUnitCheck(doc, '[Area] * [Cast thickness]', undefined, 'q-cy'),
    ).toMatchObject({ ok: true })
    expect(fieldFormulaUnitCheck(doc, '[Area]', undefined, 'q-cy')).toMatchObject({
      ok: false,
      error: 'This gives an area, and the unit is CY. Change the unit to SF, or the formula.',
    })
    expect(fieldFormulaUnitCheck(doc, '[Area]', undefined, 'q-plain')).toMatchObject({ ok: true })
  })
})

describe('the two readers', () => {
  it('read alike on every part', () => {
    const doc = sample()
    const all = parts(doc)
    const bare = parts(doc, { form: 100 })
    const formulaFields = (doc.records.fields ?? []).filter((field) => field.id.startsWith('q-'))
    for (const [label, markup] of [
      ...Object.entries(all),
      ...Object.entries(bare).map(([key, each]) => [`${key}, nothing held`, each] as const),
    ]) {
      const measured = measuredQuantities(doc, markup as PdfMeasurementMarkup).quantities
      for (const field of formulaFields) {
        const shown = cell(doc, markup, field.id)
        const held = measured?.formulas?.[field.name]
        expect(held ?? null, `${field.name} on ${label}`).toBe(shown)
      }
    }
  })
})

describe('the formula box (item 4)', () => {
  it('offers the tags first, 1 or 0, and accepts them', () => {
    const doc = sample()
    const context = { familyIds: ['decks'], kinds: ['measure-area'], target: 'objects' as const }
    const tokens = fieldFormulaTokens(doc, context, 'q-face')
    expect(tokens.slice(0, 2)).toMatchObject([
      { name: 'Column work: Sack finish', group: 'Tags', unit: '1 or 0' },
      { name: 'Column work: Form in place', group: 'Tags', unit: '1 or 0' },
    ])
    const check = fieldFormulaCheck(doc, context, 'q-face')
    expect(check('[Wall face] * [Column work: Sack finish]')).toEqual([])
    expect(check('[Other work: Sack finish]')).toMatchObject([{ level: 'warning' }])
  })

  it('says a measure reads 0 where it does not apply, and names a near miss', () => {
    const doc = sample()
    const context = { familyIds: ['decks'], kinds: ['measure-area'], target: 'objects' as const }
    const check = fieldFormulaCheck(doc, context, 'q-face')
    expect(check('[Length] * [Net height] + [Wall face]')).toEqual([
      expect.objectContaining({
        level: 'warning',
        message:
          'Reads 0 where it does not apply: a row drawn as an area has no Length. A required size left blank still leaves the row blank.',
      }),
    ])
    expect(check('[Net heigth] * 2')[0].message).toBe(
      'No field or measure named Net heigth here. Did you mean Net height?',
    )
    expect(check('[Zzzz] * 2')[0].message).toBe('No field or measure named Zzzz here.')
  })
})
