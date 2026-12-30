/**
 * A formula reads what the port measures for the binding, `[First level count]` (WB45, WB53) and
 * `[Edge length · F: C]` (ET10), in both readers alike: the field resolver's cell (`fieldValue`)
 * and the condition formulas' measure (`measuredQuantities`, the row's), 0 where the kind cannot
 * have it, and what the port's measure of the name gives once the row's factor multiplies it.
 */
import { describe, expect, it } from 'vitest'
import { builtInReadKind, measureOutsideDrawnAs } from '../../project-records/formula-read-kinds'
import { applyConditionFormulas, measureOutsideKind } from '../measure/condition-formulas'
import { measuredQuantities } from '../measure/scale'
import type { RealQuantities } from '../measure/quantities'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import { markupAsFieldCopy } from '../model/field-copy'
import type { PdfField, PdfFieldValues } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { defaultMeasurementType } from '../model/measurement-type'
import { fieldFormulaRefusal, fieldValue } from './field-values'
import { takeoffFormulaMeasures, takeoffMeasures } from './measures'
import { splitObjectByField } from './quantities'

const TEMPLATE = '[Edge length · Edge type: Wall template]'

const FIELDS: PdfField[] = [
  {
    id: 'edge',
    name: 'Edge type',
    kind: 'choice',
    several: 'tags',
    appliesTo: 'edges',
    order: 0,
    choices: [
      { id: 'tpl', name: 'Wall template' },
      { id: 'gl', name: 'Glazing' },
    ],
  },
  {
    id: 'input-levels',
    name: 'Levels',
    kind: 'choice',
    several: 'copies',
    order: 1,
    choices: [
      { id: 'l1', name: 'L1' },
      { id: 'l2', name: 'L2' },
      { id: 'l3', name: 'L3' },
    ],
  },
  {
    id: 'q-first',
    name: 'Column templates',
    kind: 'number',
    quantity: 'count',
    order: 10,
    workItem: {},
    default: { kind: 'formula', text: '[First level count]' },
  },
  {
    id: 'q-template',
    name: 'Wall templates',
    kind: 'number',
    quantity: 'length',
    order: 11,
    workItem: {},
    default: { kind: 'formula', text: TEMPLATE },
  },
]

let n = 0
const id = () => `m${++n}`

/** A page at 1:100 with an area, a Linear and a count condition. */
function sample(): PdfDocument {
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
  doc.records.fields = structuredClone(FIELDS)
  doc.records.measurementTypes.push(
    { ...defaultMeasurementType('measure-area'), id: 'slab', name: 'Slab' },
    { ...defaultMeasurementType('measure-polylength'), id: 'wall', name: 'Wall' },
    { ...defaultMeasurementType('measure-count'), id: 'column', name: 'Column' },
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
    { kind, typeId, pageId: doc.pages[0].id, geometry, author: 'me', at: '2026-11-10T00:00:00Z' },
    id,
  ) as PdfMarkup
  if (fields) Object.assign(made, { fields })
  doc.records.markups.push(made)
  return made
}

const tagged = { fields: { edge: ['Wall template'] } }

/** A 2 m square with its first edge (2 m) a wall template; a 5 m Linear, its first segment (3 m) one. */
function parts(doc: PdfDocument, held?: PdfFieldValues) {
  return {
    area: object(
      doc,
      'measure-area',
      'slab',
      {
        loops: [
          [
            { x: 10, y: 10, ...tagged },
            { x: 30, y: 10 },
            { x: 30, y: 30 },
            { x: 10, y: 30 },
          ],
        ],
      },
      held,
    ),
    line: object(
      doc,
      'measure-polylength',
      'wall',
      {
        points: [
          { x: 10, y: 50, ...tagged },
          { x: 40, y: 50 },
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
const measure = (doc: PdfDocument, markup: PdfMarkup, name: string) =>
  measuredQuantities(doc, markup as PdfMeasurementMarkup).quantities?.formulas?.[name]

describe('[First level count] (WB45, WB53)', () => {
  it('reads a count’s Count, 0 on a kind that has none, in both readers', () => {
    const doc = sample()
    const { area, line, count } = parts(doc)
    expect(cell(doc, count, 'q-first')).toBe(3)
    expect(measure(doc, count, 'Column templates')).toBe(3)
    for (const other of [area, line]) {
      expect(cell(doc, other, 'q-first')).toBe(0)
      expect(measure(doc, other, 'Column templates')).toBe(0)
    }
  })

  it('reads its first level only: a copy of another level 0, the whole object the port’s measure', () => {
    const doc = sample()
    const { count } = parts(doc, { 'input-levels': ['L1', 'L2', 'L3'] })
    const levels = (name: string) => markupAsFieldCopy(count, { 'input-levels': name })
    expect(cell(doc, levels('L1'), 'q-first')).toBe(3)
    expect(cell(doc, levels('L2'), 'q-first')).toBe(0)
    expect(cell(doc, levels('L3'), 'q-first')).toBe(0)
    // The whole object: its row's factor counts every level (×3), the port's measure the first.
    const object = { markup: count } as never
    const port = takeoffMeasures(doc, object).find((each) => each.name === 'First level count')
    const row = takeoffFormulaMeasures(doc, object).find((each) => each.name === 'Column templates')
    expect(port?.value).toBe(3)
    expect(row?.value).toBeCloseTo(3, 9)
    expect(cell(doc, count, 'q-first')).toBeCloseTo(1, 9)
  })
})

describe('[Edge length · F: C] (ET10)', () => {
  it('reads the tagged edges as the port names them, 0 on a count, in both readers', () => {
    const doc = sample()
    const { area, line, count } = parts(doc)
    // 1:100 on paper: the square's first edge is 2 m, the Linear's first segment 3 m.
    expect(cell(doc, area, 'q-template')).toBeCloseTo(2000, 6)
    expect(measure(doc, area, 'Wall templates')).toBeCloseTo(2000, 6)
    expect(cell(doc, line, 'q-template')).toBeCloseTo(3000, 6)
    expect(measure(doc, line, 'Wall templates')).toBeCloseTo(3000, 6)
    expect(cell(doc, count, 'q-template')).toBe(0)
    expect(measure(doc, count, 'Wall templates')).toBe(0)
    // As the port measures it for the binding.
    const port = takeoffMeasures(doc, { markup: line } as never).find(
      (each) => each.name === 'Edge length · Edge type: Wall template',
    )
    expect(port?.value).toBeCloseTo(3000, 6)
  })

  it('counts a wall template on the first level only', () => {
    const doc = sample()
    const { line } = parts(doc, { 'input-levels': ['L1', 'L2'] })
    const levels = (name: string) => markupAsFieldCopy(line, { 'input-levels': name })
    expect(cell(doc, levels('L1'), 'q-template')).toBeCloseTo(3000, 6)
    expect(cell(doc, levels('L2'), 'q-template')).toBe(0)
    const object = { markup: line } as never
    const port = takeoffMeasures(doc, object).find(
      (each) => each.name === 'Edge length · Edge type: Wall template',
    )
    const row = takeoffFormulaMeasures(doc, object).find((each) => each.name === 'Wall templates')
    expect(port?.value).toBeCloseTo(3000, 6)
    expect(row?.value).toBeCloseTo(3000, 6)
  })

  it('gives a row per level what the port gives it: the first level’s, none on the others', () => {
    const doc = sample()
    const held = { 'input-levels': ['L1', 'L2', 'L3'] }
    const { line, count } = parts(doc, held)
    for (const [markup, measureName, rowName, first] of [
      [line, 'Edge length · Edge type: Wall template', 'Wall templates', 3000],
      [count, 'First level count', 'Column templates', 3],
    ] as const) {
      const rows = splitObjectByField(doc, { markup } as never, 'input-levels')
      expect(rows.map((row) => row.name)).toEqual(['L1', 'L2', 'L3'])
      const values = rows.map((row) => [
        takeoffMeasures(doc, row.object).find((each) => each.name === measureName)?.value ?? 0,
        takeoffFormulaMeasures(doc, row.object).find((each) => each.name === rowName)?.value ?? 0,
      ])
      for (const [port, formula] of values) expect(formula).toBeCloseTo(port, 9)
      expect(values.map(([port]) => port)).toEqual(
        [first, 0, 0].map((value) => expect.closeTo(value, 6)),
      )
    }
  })

  it('reads a choice that is gone as no field', () => {
    const doc = sample()
    expect(
      fieldFormulaRefusal(doc, 'q-template', '[Edge length · Edge type: Glazing] + [Length]'),
    ).toBeNull()
    expect(fieldFormulaRefusal(doc, 'q-first', '[First level count] + 1')).toBeNull()
    expect(fieldFormulaRefusal(doc, 'q-template', '[Edge length · Edge type: Gone]')).toMatch(
      /no field/,
    )
  })
})

describe('the rule both readers and the book share', () => {
  it('reads 0 where the kind cannot have it, and knows the kinds of the reads', () => {
    for (const [kind, drawnAs] of [
      ['measure-area', 'area'],
      ['measure-perimeter', 'perimeter'],
      ['measure-polylength', 'linear'],
      ['measure-count', 'count'],
    ] as const) {
      expect(measureOutsideKind('First level count', kind)).toBe(kind !== 'measure-count')
      expect(measureOutsideDrawnAs('First level count', drawnAs)).toBe(kind !== 'measure-count')
      expect(measureOutsideKind('Edge length · Edge type: Wall template', kind)).toBe(
        kind === 'measure-count',
      )
      expect(measureOutsideDrawnAs('Edge length · Edge type: Wall template', drawnAs)).toBe(
        kind === 'measure-count',
      )
    }
    expect(measureOutsideKind('First level count', 'text')).toBe(false)
    expect(builtInReadKind('First level count')).toBeDefined()
  })

  it('reads blank with no edges given, and 0 on a hosted object’s no length', () => {
    const read = (scope: Partial<Parameters<typeof applyConditionFormulas>[1]>) =>
      applyConditionFormulas({ lengthMm: 5000 } as RealQuantities, {
        type: { kind: 'measure-polylength' },
        setup: { fields: FIELDS },
        ...scope,
      }).formulas?.['Wall templates']
    expect(read({})).toBeUndefined()
    expect(read({ edgeLengthByTag: () => 0 })).toBe(0)
    expect(read({ edgeLengthByTag: () => 1200, firstLevelShare: () => 0.5 })).toBe(600)
  })
})
