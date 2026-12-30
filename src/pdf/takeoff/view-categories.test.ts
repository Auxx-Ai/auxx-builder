/**
 * Category sets by view: a Level set made from the views gives each takeoff object the level of the
 * view it is drawn in (origin `view`), a count's each point its own, with no zone; a zone and a
 * value by hand override; the condition's default comes after the view; the Summary and the totals
 * split and filter by it; a re-run replaces the views and keeps the values' records; the areas'
 * zones are added, updated and skipped where they would overlap; one undo step for all of it.
 */
import { describe, expect, it } from 'vitest'
import { setFieldValueMutation } from '../commands/fields'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { editConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import {
  type AreaZoneReport,
  areaZonesMutation,
  takeoffCategoriesMutation,
  takeoffCategoriesText,
  viewCategoriesMutation,
  type ViewCategoryInput,
} from '../commands/view-categories'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { pdfDocumentErrors } from '../model/validation'
import { VIEW_TAG_SET_NAMES, viewCategoryAt, zoneMarkups } from '../model/zone'
import { fieldOriginText, fieldSplit } from './field-values'
import { conditionTotalsInDocument } from './quantities-scan'

const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** Page 1 holds two views: LEVEL 4 on the left half, LEVEL 5 on the right; page 2 is the roof. */
const LEVELS: ViewCategoryInput = {
  tag: 'level',
  setName: 'Level',
  values: ['ROOF', 'LEVEL 5', 'LEVEL 4'],
  views: [
    { pageId: 'page-1', box: { minX: 0, minY: 0, maxX: 105, maxY: 297 }, name: 'LEVEL 4' },
    { pageId: 'page-1', box: { minX: 105, minY: 0, maxX: 210, maxY: 297 }, name: 'LEVEL 5' },
    { pageId: 'page-2', name: 'ROOF' },
  ],
}

let n = 0
const id = () => `lv-${++n}`

function job(): { history: PdfHistory; columns: string; slab: string } {
  const history = markupHistory()
  const document: PdfDocument = structuredClone(history.document)
  const columns = document.records.measurementTypes.find((type) => type.kind === 'measure-count')!
  const slab = document.records.measurementTypes.find((type) => type.kind === 'measure-area')!
  const add = (markup: unknown) => document.records.markups.push(markup as PdfMarkup)
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        geometry: {
          points: [
            { x: 50, y: 50 },
            { x: 150, y: 50 },
          ],
        },
        author: 'Ann',
        at: T0,
      },
      () => 'cols',
    ),
  )
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: { loops: [square(120, 100, 40)] },
        author: 'Ann',
        at: T0,
      },
      () => 'deck',
    ),
  )
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-2',
        geometry: { loops: [square(10, 10, 20)] },
        author: 'Ann',
        at: T0,
      },
      () => 'roof',
    ),
  )
  return { history: new PdfHistory(document), columns: columns.id, slab: slab.id }
}

const run = (history: PdfHistory, mutate: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutate)
  if (result.status !== 'committed')
    throw new Error(`${result.status}: ${'errors' in result ? result.errors.join(' ') : ''}`)
  return result.document
}
const markupOf = (document: PdfDocument, markupId: string) =>
  document.records.markups.find((markup) => markup.id === markupId)!
const levelSet = (document: PdfDocument) =>
  (document.records.fields ?? []).find((field) => field.byView?.tag === 'level')!
/** The object's parts by the Level field: value and origin. */
const parts = (document: PdfDocument, markupId: string, fieldId = levelSet(document).id) =>
  fieldSplit(document, markupOf(document, markupId), [fieldId]).map((part) => [
    part.values[fieldId].value,
    part.values[fieldId].origin,
  ])

describe('a Level category set by view (LG-8)', () => {
  it('gives each object the level of the view it is drawn in, with no zone', () => {
    const { history } = job()
    const document = run(history, viewCategoriesMutation([LEVELS], { newId: id }))
    expect(pdfDocumentErrors(document)).toEqual([])
    const set = levelSet(document)
    expect(set.name).toBe('Levels')
    expect(set.choices?.map((value) => value.name)).toEqual(['ROOF', 'LEVEL 5', 'LEVEL 4'])
    expect(parts(document, 'deck')).toEqual([['LEVEL 5', 'view']])
    expect(parts(document, 'roof')).toEqual([['ROOF', 'view']])
    // A count's each point takes its own view's level.
    expect(parts(document, 'cols')).toEqual([
      ['LEVEL 4', 'view'],
      ['LEVEL 5', 'view'],
    ])
    expect(fieldOriginText(document, { fieldId: set.id, value: 'LEVEL 5', origin: 'view' })).toBe(
      'From view',
    )
    // The smallest box holding a point wins over the whole page.
    expect(
      viewCategoryAt(
        { byView: { tag: 'level', views: [{ pageId: 'p', name: 'A' }, ...LEVELS.views] } },
        'page-1',
        { x: 10, y: 10 },
      ),
    ).toBe('LEVEL 4')
  })

  it('is overridden by a zone and by hand, and comes before the condition default', () => {
    const { history, slab } = job()
    run(history, viewCategoriesMutation([LEVELS], { newId: id }))
    const setId = levelSet(history.document).id
    run(
      history,
      editConditionMutation(slab, {
        values: { fieldDefaults: { [setId]: { kind: 'constant', value: 'ROOF' } } },
      }),
    )
    expect(parts(history.document, 'deck')).toEqual([['LEVEL 5', 'view']])
    // A zone of LEVEL 4 drawn over half the deck takes that half.
    const zoned = structuredClone(history.document)
    zoned.records.markups.unshift(
      testZone({ id: 'z', setId, name: 'LEVEL 4', outline: square(140, 0, 70, 297) }) as PdfMarkup,
    )
    expect(parts(zoned, 'deck')).toEqual([
      ['LEVEL 4', 'zone'],
      ['LEVEL 5', 'view'],
    ])
    const hand = run(
      history,
      setFieldValueMutation({ kind: 'markups', ids: ['deck'] }, setId, 'ROOF'),
    )
    expect(parts(hand, 'deck')).toEqual([[['ROOF'], 'hand']])
    // The roof, with no hand value, keeps the view's value.
    expect(parts(hand, 'roof')).toEqual([['ROOF', 'view']])
  })

  it('splits and filters the totals, and a re-run replaces the views', () => {
    const { history, slab, columns } = job()
    run(history, viewCategoriesMutation([LEVELS], { newId: id }))
    const setId = levelSet(history.document).id
    const totals = (name: string, conditionId = slab) =>
      conditionTotalsInDocument(history.document, conditionId, { zone: { fieldId: setId, name } })
        ?.objectCount
    expect(totals('LEVEL 5')).toBe(1)
    expect(totals('ROOF')).toBe(1)
    expect(totals('LEVEL 4')).toBe(0)
    expect(totals('LEVEL 4', columns)).toBe(1)
    // A re-read: page 1 is all LEVEL 6 now; the records stay, the new value is added.
    const records = levelSet(history.document).choices!.map((value) => value.id)
    run(
      history,
      viewCategoriesMutation(
        [
          {
            ...LEVELS,
            values: ['LEVEL 6', ...LEVELS.values],
            views: [{ pageId: 'page-1', name: 'LEVEL 6' }],
          },
        ],
        { newId: id },
      ),
    )
    const set = levelSet(history.document)
    expect(set.id).toBe(setId)
    // Choices keep their ids, in the plan's order (WB53: lowest first where the plan is).
    expect(set.choices!.map((value) => value.id).slice(1)).toEqual(records)
    expect(set.choices!.map((value) => value.name)).toEqual([
      'LEVEL 6',
      'ROOF',
      'LEVEL 5',
      'LEVEL 4',
    ])
    expect(parts(history.document, 'deck')).toEqual([['LEVEL 6', 'view']])
    expect(parts(history.document, 'roof')).toEqual([[null, null]])
  })
})

describe('areas as zones (LG-8)', () => {
  const core = (pageId: string, x: number) => ({
    pageId,
    name: 'Core',
    loops: [square(x, 5, 30)],
    where: `${pageId} plan`,
  })

  it('adds, updates and skips the zones that would overlap, in one undo step with the sets', () => {
    const { history } = job()
    let text = ''
    run(
      history,
      takeoffCategoriesMutation(
        {
          categories: [LEVELS],
          areas: [core('page-1', 20), core('page-2', 10)],
          areasSetName: 'Areas',
        },
        {
          newId: id,
          author: 'Ann',
          onDone: (report) => (text = takeoffCategoriesText(report, VIEW_TAG_SET_NAMES)),
        },
      ),
    )
    expect(text).toBe('Takeoff categories: Levels by view on 3 views; areas: 2 zones added.')
    const areas = (history.document.records.fields ?? []).find((field) => field.name === 'Areas')!
    const zones = () =>
      zoneMarkups(history.document.records.markups).filter((z) => z.zoneFields[areas.id])
    expect(zones().map((zone) => [zone.pageId, zone.zoneFields[areas.id]])).toEqual([
      ['page-2', 'Core'],
      ['page-1', 'Core'],
    ])
    // The roof's area lies in the zone: its Areas value is Core.
    expect(parts(history.document, 'roof', areas.id)).toEqual([['Core', 'zone']])
    history.undo()
    expect(history.document.records.fields?.some((field) => field.name === 'Areas')).toBeFalsy()
    history.redo()
    // Again with the area moved: the zone takes the new outline; a Shaft over it is skipped.
    let report: AreaZoneReport | null = null
    run(
      history,
      areaZonesMutation('Areas', [core('page-1', 60), { ...core('page-1', 70), name: 'Shaft' }], {
        newId: id,
        onDone: (done) => (report = done),
      }),
    )
    expect(report).toMatchObject({ added: 0, updated: 1, skipped: [{ name: 'Shaft' }] })
    expect(zones().find((zone) => zone.pageId === 'page-1')!.geometry.loops[0][0]).toEqual({
      x: 60,
      y: 5,
    })
  })

  it('refuses when there is nothing to make', () => {
    const { history } = job()
    const result = runPdfCommand(
      history,
      takeoffCategoriesMutation({ categories: [], areas: [], areasSetName: 'Areas' }),
    )
    expect(result.status).not.toBe('committed')
  })
})
