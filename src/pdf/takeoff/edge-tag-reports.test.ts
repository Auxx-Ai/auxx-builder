/**
 * Edge tags in the reports: the Edge length measures of a takeoff object, a zone part and a
 * condition's total, the measure names, the Summary's By edge tag rows and the Markups List's edge
 * tag rows with their CSV. The page is at 2 real mm per paper mm; the slab is 100 × 80 paper mm
 * with its bottom edge glazed and a 20 mm shaft hole whose first edge is an elevator shaft below
 * grade.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { markupsListCsv } from '../list/csv'
import { UNTAGGED_EDGES_ROW } from '../list/edge-rows'
import { markupsListRowCells, markupsListTable } from '../list/table'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfFieldValues } from '../model/field'
import type { PdfMeasureVertex } from '../model/measurement'
import {
  EDGE_LENGTH_MEASURE,
  edgeLengthMeasureName,
  UNTAGGED_EDGE_LENGTH_MEASURE,
} from './edge-lengths'
import { summedTakeoffMeasures, takeoffMeasures } from './measures'
import { restrictObjectToZones } from './quantities'
import { takeoffObjectsByConditionInDocument } from './quantities-scan'
import {
  EDGE_TAG_ROW_PREFIX,
  type SummaryQuantity,
  summaryCsv,
  summaryTable,
  UNTAGGED_EDGES_LABEL,
} from './summary'
import { fileSheetQuery } from '../store/file-query'

const GLASS: PdfFieldValues = { edge: ['Glazing system'] }
const SHAFT: PdfFieldValues = { edge: ['Elevator shaft'], grade: ['Below grade'] }
const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]
const SLAB: PdfMeasureVertex[] = [
  { x: 0, y: 0, fields: GLASS },
  { x: 100, y: 0 },
  { x: 100, y: 80 },
  { x: 0, y: 80 },
]
const HOLE: PdfMeasureVertex[] = [
  { ...square(20, 20, 20)[0], fields: SHAFT },
  ...square(20, 20, 20).slice(1),
]
// Real mm: the outline 2 × (100 + 80) × 2, the hole 4 × 20 × 2.
const TOTAL = 720 + 160
const GLAZED = 200
const SHAFT_EDGE = 40

function job(): PdfDocument {
  const document = structuredClone(markupHistory().document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 2,
        source: { kind: 'preset', presetId: 'two' },
        format: defaultMeasureFormat('metric'),
      },
      () => 'cal',
    ),
  )
  // takeoff-fields.md F10, F11: edge tags are tags fields; Level a choice field zones set.
  document.records.fields = [
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 0,
      several: 'tags',
      appliesTo: 'edges',
      choices: [
        { id: 'glass', name: 'Glazing system', color: '#1971c2' },
        { id: 'shaft', name: 'Elevator shaft', color: '#e03131' },
      ],
    },
    {
      id: 'grade',
      name: 'Grade',
      kind: 'choice',
      order: 1,
      several: 'tags',
      appliesTo: 'both',
      choices: [{ id: 'below', name: 'Below grade' }],
    },
    {
      id: 'level',
      name: 'Level',
      kind: 'choice',
      order: 2,
      choices: [
        { id: 'below', name: 'Below grade' },
        { id: 'above', name: 'Above grade' },
      ],
    },
  ]
  const slab = document.records.measurementTypes.find((type) => type.kind === 'measure-area')!
  slab.name = 'Slab'
  document.records.markups.push(
    testZone({
      id: 'below',
      setId: 'level',
      name: 'Below grade',
      outline: square(-10, -10, 60, 200),
    }),
    testZone({
      id: 'above',
      setId: 'level',
      name: 'Above grade',
      outline: square(50, -10, 100, 200),
    }),
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: { loops: [SLAB, HOLE] },
        author: 'Ann',
        at: T0,
      },
      () => 'slab',
    ) as PdfMarkup,
  )
  return document
}

const slabObject = (document: PdfDocument) => {
  const markup = document.records.markups.find((item) => item.id === 'slab') as PdfMarkup & {
    typeId: string
  }
  const object = takeoffObjectsByConditionInDocument(document)
    .get(markup.typeId)!
    .find((item) => item.markup.id === 'slab')!
  return { typeId: markup.typeId, object }
}

const measureOf = (measures: readonly { name: string; value: number | null }[], name: string) =>
  measures.find((measure) => measure.name === name)?.value

describe('edge length measures (ET10)', () => {
  it('gives an area every edge, the untagged edges and each tag as measures', () => {
    const document = job()
    const { object } = slabObject(document)
    const measures = takeoffMeasures(document, object)
    expect(measureOf(measures, EDGE_LENGTH_MEASURE)).toBeCloseTo(TOTAL)
    expect(measureOf(measures, UNTAGGED_EDGE_LENGTH_MEASURE)).toBeCloseTo(
      TOTAL - GLAZED - SHAFT_EDGE,
    )
    expect(measureOf(measures, edgeLengthMeasureName('Edge type', 'Glazing system'))).toBeCloseTo(
      GLAZED,
    )
    expect(measureOf(measures, edgeLengthMeasureName('Edge type', 'Elevator shaft'))).toBeCloseTo(
      SHAFT_EDGE,
    )
    expect(measureOf(measures, edgeLengthMeasureName('Grade', 'Below grade'))).toBeCloseTo(
      SHAFT_EDGE,
    )
    // After the quantities, before the sizes; still no Quantity 1/2/3.
    const names = measures.map((measure) => measure.name)
    expect(names.indexOf('Area')).toBeLessThan(names.indexOf(EDGE_LENGTH_MEASURE))
  })

  it('cuts a zone part’s edges by its zones and sums a condition’s objects', () => {
    const document = job()
    const { object } = slabObject(document)
    const below = restrictObjectToZones(document, object, 'level', new Set(['Below grade']))!
    const part = takeoffMeasures(document, below)
    // The glazed bottom edge from x 0 to 50 lies below grade.
    expect(measureOf(part, edgeLengthMeasureName('Edge type', 'Glazing system'))).toBeCloseTo(100)
    const type = document.records.measurementTypes.find((item) => item.id === object.markup.typeId)!
    const summed = summedTakeoffMeasures(document, [object, object], type)
    expect(measureOf(summed, EDGE_LENGTH_MEASURE)).toBeCloseTo(2 * TOTAL)
    expect(measureOf(summed, edgeLengthMeasureName('Edge type', 'Glazing system'))).toBeCloseTo(
      2 * GLAZED,
    )
  })
})

describe('the Summary by edge tag (ET9)', () => {
  it('expands a condition with tagged edges into one row per tag and the untagged edges', () => {
    const document = job()
    const { typeId } = slabObject(document)
    const setup = { ...document.records.takeoffSummary, breakdown: [] }
    const closed = summaryTable(fileSheetQuery(document), document, setup)
    const row = closed.rows.find((item) => item.conditionId === typeId)!
    expect(row.expandKey).toBe(`condition:${typeId}`)
    expect(closed.rows.some((item) => item.id.startsWith('edge-tag:'))).toBe(false)

    const table = summaryTable(fileSheetQuery(document), document, setup, {
      expanded: new Set([row.expandKey!]),
    })
    const edges = table.rows.filter((item) => item.id.startsWith('edge-tag:'))
    expect(edges.map((item) => item.label)).toEqual([
      `${EDGE_TAG_ROW_PREFIX}Edge type · Glazing system`,
      `${EDGE_TAG_ROW_PREFIX}Edge type · Elevator shaft`,
      `${EDGE_TAG_ROW_PREFIX}Grade · Below grade`,
      `${EDGE_TAG_ROW_PREFIX}${UNTAGGED_EDGES_LABEL}`,
    ])
    expect(edges.every((item) => item.markupIds.includes('slab'))).toBe(true)
    // The length in the first quantity column, and as its plain number in the CSV (mm, metric).
    const first = Object.values(edges[0].values)[0] as SummaryQuantity | undefined
    expect(first?.amount).toBeCloseTo(GLAZED)
    expect(summaryCsv(table)).toContain('Edge: Edge type · Glazing system')
  })

  it('writes no edge rows for a condition without tagged edges', () => {
    const document = job()
    for (const markup of document.records.markups)
      if (markup.kind === 'measure-area')
        markup.geometry.loops = markup.geometry.loops.map((loop) =>
          loop.map(({ fields: _tags, ...vertex }) => vertex),
        )
    const { typeId } = slabObject(document)
    const setup = { ...document.records.takeoffSummary, breakdown: [] }
    const table = summaryTable(fileSheetQuery(document), document, setup, {
      expanded: new Set([`condition:${typeId}`]),
    })
    expect(table.rows.find((item) => item.conditionId === typeId)?.expandKey).toBeUndefined()
    expect(table.rows.some((item) => item.id.startsWith('edge-tag:'))).toBe(false)
  })
})

describe('the Markups List’s edge tag rows (ET9)', () => {
  const setup = (document: PdfDocument) => ({
    ...document.records.markupsList,
    columns: [
      { id: 'subject' as const, widthPx: null },
      { id: 'length' as const, widthPx: null },
    ],
    groupBy: 'none' as const,
  })

  it('expands an area into its tags with their lengths, written in the CSV', () => {
    const document = job()
    const closed = markupsListTable(fileSheetQuery(document), document, setup(document))
    const row = closed.rows.find((item) => item.id === 'slab')!
    expect(row.expanded).toBe(false)
    const table = markupsListTable(fileSheetQuery(document), document, setup(document), {
      expandedIds: ['slab'],
    })
    const edges = table.rows.filter((item) => item.id.startsWith('slab#edge-tag-'))
    expect(edges.map((item) => markupsListRowCells(table, item)[0].text)).toEqual([
      'Edge type · Glazing system',
      'Edge type · Elevator shaft',
      'Grade · Below grade',
      UNTAGGED_EDGES_ROW,
    ])
    expect(edges[0].numbers.length).toBeCloseTo(GLAZED)
    expect(markupsListRowCells(table, edges[0])[1].text).not.toBe('')
    expect(edges.every((item) => item.parentId === 'slab' && item.kind === 'child')).toBe(true)
    // Child rows stay out of the totals.
    const total = table.rows.find((item) => item.kind === 'grand-total')
    expect(total?.numbers.length).toBeUndefined()
    const csv = markupsListCsv(table)
    expect(csv).toContain('Edge type · Glazing system')
    expect(csv).toContain(String(GLAZED))
  })

  it('writes the length after the label when no length column is shown', () => {
    const document = job()
    const table = markupsListTable(
      fileSheetQuery(document),
      document,
      { ...setup(document), columns: [{ id: 'subject', widthPx: null }] },
      { expandedIds: ['slab'] },
    )
    const edge = table.rows.find((item) => item.id.startsWith('slab#edge-tag-'))!
    expect(markupsListRowCells(table, edge)[0].text).toMatch(/^Edge type · Glazing system: \S/)
    expect(edge.numbers).toEqual({})
  })
})
