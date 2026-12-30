/**
 * The Categories section's model and Select › Same categories and All "<value>": counts per value
 * by the rule (hand, zone, default), an object across two zones under both values, (No value) per
 * set that applies to objects, page counts, edge lengths for a set used on edges, and Color by's
 * zones.
 */
import { describe, expect, it } from 'vitest'
import { setFieldValueMutation } from '../commands/fields'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import {
  categoryPanelSets,
  categoryValueLabel,
  categoryValueMarkupIds,
  colorByZones,
  type CategoryPanelSet,
  narrowedCategorySets,
  objectsOnPage,
  sameCategoryMarkupIds,
  selectionCategoryValues,
} from './category-panel'
import { type CategoryFilters, categoryFiltersNote, NO_CATEGORY_FILTERS } from './category-filters'
import { fileSheetQuery } from '../store/file-query'

const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

let n = 0
const id = () => `cp-${++n}`

const count = (document: PdfDocument, markupId: string, x: number, pageId = 'page-1') =>
  createMeasurementMarkup(
    document,
    { kind: 'measure-count', pageId, geometry: { points: [{ x, y: 50 }] }, author: 'Ann', at: T0 },
    () => markupId,
  ) as PdfMarkup

/**
 * Production (zone Podium on the left half of page 1) and Edge type (edges only, value Exterior);
 * two counts in Podium, one outside, one on page 2; a slab across the Podium zone's edge whose
 * first edge (100 mm) is tagged Exterior.
 */
function job(): PdfDocument {
  const history = markupHistory()
  const document: PdfDocument = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  )
  // takeoff-fields.md F1, F10: the sets are choice fields, Edge type a tags field on edges.
  document.records.fields = [
    {
      id: 'production',
      name: 'Production',
      kind: 'choice',
      order: 0,
      splitRows: true,
      choices: [
        { id: 'v-t', name: 'Tower' },
        { id: 'v-p', name: 'Podium' },
      ],
    },
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 1,
      several: 'tags',
      appliesTo: 'edges',
      choices: [{ id: 'v-x', name: 'Exterior' }],
    },
  ]
  const slab = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: { loops: [square(50, 100, 100, 10)] },
      author: 'Ann',
      at: T0,
    },
    () => 'slab',
  ) as PdfMarkup & { geometry: { loops: { fields?: unknown }[][] } }
  slab.geometry.loops[0][0].fields = { edge: ['Exterior'] }
  document.records.markups.push(
    testZone({
      id: 'podium',
      setId: 'production',
      name: 'Podium',
      outline: square(0, 0, 100, 297),
    }),
    count(document, 'a', 20),
    count(document, 'b', 40),
    count(document, 'out', 150),
    count(document, 'p2', 20, 'page-2'),
    slab,
  )
  return document
}

const commit = (document: PdfDocument, mutate: Parameters<typeof runPdfCommand>[1]) => {
  const history = new PdfHistory(document)
  const result = runPdfCommand(history, mutate)
  if (result.status !== 'committed') throw new Error(result.status)
  return result.document
}

describe('the Categories section (CU-1)', () => {
  it('counts objects per value, (No value) per object set, and edge lengths', () => {
    const document = job()
    const [production, edge] = categoryPanelSets(fileSheetQuery(document), document)
    expect(production.objects).toBe(true)
    expect(production.values.map((value) => [value.name, value.objects.ids])).toEqual([
      ['Tower', []],
      // The slab lies half in Podium: it counts under Podium and under (No value).
      ['Podium', ['a', 'b', 'slab']],
    ])
    expect(production.noValue?.ids).toEqual(['out', 'p2', 'slab'])
    // Page counts: page 2's count is in the document only.
    expect(objectsOnPage(production.noValue!, 'page-1')).toEqual(['out', 'slab'])
    expect(objectsOnPage(production.noValue!, null)).toEqual([])
    expect(edge.objects).toBe(false)
    expect(edge.noValue).toBeNull()
    expect(edge.values.map((value) => [value.name, value.edgeLengthMm])).toEqual([
      ['Exterior', 100],
    ])
  })

  it('a value by hand beats the zone and moves the count', () => {
    // takeoff-fields.md F5: the hand value through the field command.
    const document = commit(
      job(),
      setFieldValueMutation({ kind: 'markups', ids: ['a'] }, 'production', 'Tower'),
    )
    const [production] = categoryPanelSets(fileSheetQuery(document), document)
    expect(production.values.map((value) => value.objects.ids)).toEqual([['a'], ['b', 'slab']])
  })

  it('lists no sets for a document without choice fields', () => {
    const document = job()
    document.records.fields = []
    expect(categoryPanelSets(fileSheetQuery(document), document)).toEqual([])
  })

  it('Color by draws the set’s zones and keeps the others hidden', () => {
    const document = job()
    document.records.markups.push(
      testZone({ id: 'other', setId: 'location', name: 'East', outline: square(0, 0, 10) }),
    )
    const view = colorByZones(document.records.markups, 'production')
    expect([...(view?.shownIds ?? [])]).toEqual(['podium'])
    expect([...(view?.hiddenIds ?? [])]).toEqual(['other'])
    expect(colorByZones(document.records.markups, undefined)).toBeNull()
    expect(colorByZones(document.records.markups, 'edge')).toBeNull()
  })
})

describe('Select › Same categories and All "<value>" (CU-5)', () => {
  it('selects the objects with the same values in every set', () => {
    const document = job()
    expect(sameCategoryMarkupIds(fileSheetQuery(document), document, ['a'], 'page-1')).toEqual([
      'a',
      'b',
    ])
    // (No value) is a value too; the slab, Podium and (No value), matches neither.
    expect(sameCategoryMarkupIds(fileSheetQuery(document), document, ['out'], null)).toEqual([
      'out',
      'p2',
    ])
    expect(sameCategoryMarkupIds(fileSheetQuery(document), document, ['out'], 'page-1')).toEqual([
      'out',
    ])
    expect(sameCategoryMarkupIds(fileSheetQuery(document), document, ['podium'], null)).toEqual([])
    // Without a set that applies to objects every takeoff object has the same values.
    const none = job()
    none.records.fields = none.records.fields!.filter((field) => field.id === 'edge')
    none.records.markups = none.records.markups.filter((markup) => markup.kind !== 'zone')
    expect(sameCategoryMarkupIds(fileSheetQuery(none), none, ['a'], 'page-1')).toEqual(
      none.records.markups
        .filter((markup) => markup.pageId === 'page-1' && markup.kind.startsWith('measure-'))
        .map((markup) => markup.id),
    )
  })

  it('lists the selection’s values per set and selects all of one', () => {
    const document = job()
    expect(selectionCategoryValues(document, ['a', 'out'])).toEqual([
      { setId: 'production', setName: 'Production', name: 'Podium' },
      { setId: 'production', setName: 'Production', name: null },
    ])
    expect(selectionCategoryValues(document, ['podium'])).toEqual([])
    expect(categoryValueMarkupIds(fileSheetQuery(document), 'production', 'PODIUM', null)).toEqual([
      'a',
      'b',
      'slab',
    ])
    expect(categoryValueMarkupIds(fileSheetQuery(document), 'production', null, 'page-1')).toEqual([
      'out',
      'slab',
    ])
    expect(categoryValueLabel(null)).toBe('(No value)')
  })
})

describe('narrowedCategorySets', () => {
  const objects = (ids: string[], onPage: string[] = []) => ({
    ids,
    pages: ids.map((id) => (onPage.includes(id) ? 'here' : 'elsewhere')),
  })
  const value = (name: string, used = objects([]), edgeLengthMm: number | null = null) =>
    ({ name, color: '#000', objects: used, edgeLengthMm }) as CategoryPanelSet['values'][number]
  const entry = (
    id: string,
    name: string,
    values: CategoryPanelSet['values'],
    noValue: CategoryPanelSet['noValue'] = objects([]),
  ) =>
    ({
      set: { id, name, order: 0 },
      objects: noValue !== null,
      edges: noValue === null,
      values,
      noValue,
    }) as CategoryPanelSet
  const sets = [
    entry(
      'production',
      'Production',
      [value('Podium', objects(['a'], ['a'])), value('Tower', objects(['b']))],
      objects(['c', 'd'], ['c']),
    ),
    entry('phase', 'Phase', [value('Early'), value('Tower crane')]),
    entry('edge', 'Edge type', [value('Exposed', objects([]), 1200), value('Slab')], null),
  ]
  /** `set: value value (No value)` per set listed. */
  const listed = (
    query: string,
    filters: Partial<CategoryFilters> = {},
    sticky?: Record<string, string>,
  ) =>
    narrowedCategorySets(sets, {
      query,
      filters: { ...NO_CATEGORY_FILTERS, ...filters },
      sticky,
      pageId: 'here',
    }).map(({ entry: { set }, values, noValue }) =>
      [`${set.id}:`, ...values.map((row) => row.name), ...(noValue ? ['(No value)'] : [])].join(
        ' ',
      ),
    )

  it('lists everything with nothing asked', () => {
    expect(listed('  ')).toEqual([
      'production: Podium Tower (No value)',
      'phase: Early Tower crane (No value)',
      'edge: Exposed Slab',
    ])
  })

  it('searches value names, ignoring case; a set name brings its rows', () => {
    expect(listed('TOWER')).toEqual(['production: Tower', 'phase: Tower crane'])
    expect(listed('prod')).toEqual(['production: Podium Tower (No value)'])
    expect(listed('(no value')).toEqual(['production: (No value)', 'phase: (No value)'])
    expect(listed('nothing here')).toEqual([])
  })

  it('lists one set', () => {
    expect(listed('', { setId: 'phase' })).toEqual(['phase: Early Tower crane (No value)'])
    expect(listed('podium', { setId: 'phase' })).toEqual([])
  })

  it('Used here counts objects in the pages, and edges on All pages only', () => {
    expect(listed('', { show: 'used' })).toEqual([
      'production: Podium Tower (No value)',
      'edge: Exposed',
    ])
    expect(listed('', { show: 'used', scope: 'page' })).toEqual(['production: Podium (No value)'])
  })

  it('Unsorted leaves the (No value) rows with objects in the pages', () => {
    expect(listed('', { show: 'unsorted' })).toEqual(['production: (No value)'])
    expect(listed('prod', { show: 'unsorted', scope: 'page' })).toEqual(['production: (No value)'])
    expect(listed('phase', { show: 'unsorted' })).toEqual([])
  })

  it('keeps a sticky value in its set, but not past the Set filter', () => {
    const sticky = { phase: 'Early' }
    expect(listed('podium', {}, sticky)).toEqual(['production: Podium', 'phase: Early'])
    expect(listed('', { show: 'unsorted' }, sticky)).toEqual([
      'production: (No value)',
      'phase: Early',
    ])
    expect(listed('', { setId: 'production', show: 'unsorted' }, sticky)).toEqual([
      'production: (No value)',
    ])
  })

  it('says what is on', () => {
    expect(categoryFiltersNote({ scope: 'all', setName: undefined, show: 'all' })).toBe('')
    expect(categoryFiltersNote({ scope: 'page', setName: 'Phase', show: 'unsorted' })).toBe(
      'This page · Phase · Unsorted',
    )
  })
})
