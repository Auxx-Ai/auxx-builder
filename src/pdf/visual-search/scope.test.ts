/**
 * Scope from the drawing index: hits placed in their views, Not counted with the reason, the title
 * block, a page not indexed counting everywhere, the enlarged-plan note with the Review band, and
 * the level filter.
 */
import { describe, expect, it } from 'vitest'
import type { IndexedSheet, IndexedView } from '../drawing-index/index-view'
import type { VisualHit, VisualPageResult } from './model'
import {
  classifyPageResult,
  excludedReasonOf,
  isEnlargedPlanTitle,
  placeHit,
  planTwins,
  viewAt,
} from './scope'

const view = (
  id: string,
  kind: IndexedView['kind'],
  title: string,
  box: [number, number, number, number],
  level: string | null = null,
): IndexedView => ({
  entryId: id,
  id,
  number: null,
  title,
  kind,
  level,
  scale: null,
  boxMm: { minX: box[0], minY: box[1], maxX: box[2], maxY: box[3] },
  confidence: 'high',
})

const sheet = (
  pageId: string,
  views: IndexedView[] | null,
  sheetNumber = 'E-101',
): IndexedSheet => ({
  entryId: `${pageId}-sheet`,
  pageId,
  pageNumber: 1,
  sourceIndex: 0,
  sheetNumber,
  title: null,
  discipline: 'electrical',
  scale: null,
  confidence: 'high',
  titleBlockMm: { minX: 800, minY: 0, maxX: 900, maxY: 600 },
  views,
})

const hit = (x: number, y: number, band: VisualHit['band'] = 'exact'): VisualHit => ({
  id: `d:0:${x}:${y}`,
  documentId: 'd',
  pageIndex: 0,
  pageId: 'p1',
  pose: { x, y, rotation: 0, mirrored: false, scale: 1 },
  score: 0.99,
  band,
  source: 'coverage',
  outlineMm: [],
})

const counted = ['plan', 'rcp'] as const
const E101 = sheet('p1', [
  view('v1', 'plan', 'LEVEL 1 POWER PLAN', [0, 0, 500, 600], 'LEVEL 1'),
  view('v2', 'legend', 'SYMBOL LEGEND', [500, 300, 800, 600]),
  view('v3', 'detail', 'DETAIL 4', [500, 0, 800, 300]),
  view('v4', 'rcp', 'LEVEL 1 RCP', [100, 100, 200, 200], 'LEVEL 1'),
])

describe('placing hits in views', () => {
  it('finds the smallest view holding a point', () => {
    expect(viewAt(E101, 50, 50)?.id).toBe('v1')
    expect(viewAt(E101, 150, 150)?.id).toBe('v4')
    expect(viewAt(E101, 850, 50)).toBeNull()
    expect(viewAt(null, 1, 1)).toBeNull()
  })

  it('counts plans and RCPs, and lists legends, details and the title block as Not counted', () => {
    const context = { options: { countedViewKinds: [...counted] }, sheet: E101, twins: new Map() }
    expect(placeHit(hit(50, 50), context)).toMatchObject({
      view: { kind: 'plan', level: 'LEVEL 1' },
    })
    expect(placeHit(hit(50, 50), context)?.excluded).toBeUndefined()
    expect(placeHit(hit(150, 150), context)?.excluded).toBeUndefined()
    expect(placeHit(hit(600, 400), context)?.excluded).toBe('legend')
    expect(placeHit(hit(600, 100), context)?.excluded).toBe('detail')
    expect(placeHit(hit(850, 100), context)?.excluded).toBe('title-block')
  })

  it('adds elevations with the switch, and counts everywhere on a page not indexed', () => {
    const elevations = sheet('p1', [view('e', 'elevation', 'NORTH ELEVATION', [0, 0, 500, 600])])
    const off = { options: { countedViewKinds: [...counted] }, sheet: elevations, twins: new Map() }
    expect(placeHit(hit(10, 10), off)?.excluded).toBe('elevation')
    const on = {
      options: { countedViewKinds: [...counted, 'elevation' as const] },
      sheet: elevations,
      twins: new Map(),
    }
    expect(placeHit(hit(10, 10), on)?.excluded).toBeUndefined()
    const none = { options: { countedViewKinds: [...counted] }, sheet: null, twins: new Map() }
    expect(placeHit(hit(10, 10), none)).toMatchObject({ band: 'exact' })
    expect(placeHit(hit(10, 10), none)?.excluded).toBeUndefined()
  })

  it('keeps only the levels asked for', () => {
    const context = {
      options: { countedViewKinds: [...counted], levels: ['level 1'] },
      sheet: E101,
      twins: new Map(),
    }
    expect(placeHit(hit(50, 50), context)).not.toBeNull()
    // A legend has no level: left out by the filter.
    expect(placeHit(hit(600, 400), context)).toBeNull()
    const other = { ...context, options: { ...context.options, levels: ['LEVEL 2'] } }
    expect(placeHit(hit(50, 50), other)).toBeNull()
  })
})

describe('enlarged plans', () => {
  it('reads enlarged and part plan titles', () => {
    expect(isEnlargedPlanTitle('ENLARGED TOILET ROOM PLAN')).toBe(true)
    expect(isEnlargedPlanTitle('PART PLAN - AREA B')).toBe(true)
    expect(isEnlargedPlanTitle('LEVEL 1 POWER PLAN')).toBe(false)
    expect(isEnlargedPlanTitle(null)).toBe(false)
  })

  it('notes an enlarged plan another plan of its level shows, its hits to Review', () => {
    const enlarged = sheet(
      'p2',
      [view('x1', 'plan', 'ENLARGED TOILET PLAN', [0, 0, 400, 400], 'Level 1')],
      'E-501',
    )
    const twins = planTwins([
      { documentId: 'd', pageId: 'p1', sheet: E101 },
      { documentId: 'd', pageId: 'p2', sheet: enlarged },
    ])
    const result: VisualPageResult = {
      documentId: 'd',
      pageIndex: 1,
      pageId: 'p2',
      hits: [{ ...hit(10, 10), pageId: 'p2', pageIndex: 1 }],
      similar: [],
      ms: 1,
    }
    const placed = classifyPageResult(result, {
      options: { countedViewKinds: [...counted] },
      sheet: enlarged,
      twins,
    })
    expect(placed.sheetNumber).toBe('E-501')
    expect(placed.hits[0]).toMatchObject({
      band: 'review',
      notes: ['may-be-counted-twice'],
      countedTwiceWith: [
        { documentId: 'd', pageId: 'p1', sheetNumber: 'E-101', title: 'LEVEL 1 POWER PLAN' },
      ],
    })
    // The plan itself has no note; classifying again gives the same.
    const plain = classifyPageResult(
      { ...result, pageIndex: 0, pageId: 'p1', hits: [hit(50, 50)] },
      { options: { countedViewKinds: [...counted] }, sheet: E101, twins },
    )
    expect(plain.hits[0].notes).toBeUndefined()
    expect(plain.hits[0].band).toBe('exact')
  })

  it('flags a page placed before it was indexed', () => {
    const result: VisualPageResult = {
      documentId: 'd',
      pageIndex: 0,
      hits: [hit(1, 1)],
      similar: [],
      ms: 1,
    }
    const placed = classifyPageResult(result, {
      options: { countedViewKinds: [...counted] },
      sheet: null,
      twins: new Map(),
      pending: true,
    })
    expect(placed.scopePending).toBe(true)
    expect(
      classifyPageResult(placed, {
        options: { countedViewKinds: [...counted] },
        sheet: E101,
        twins: new Map(),
      }).scopePending,
    ).toBeUndefined()
  })
})

describe('views the index could not name', () => {
  it('counts hits in a view of kind other (P8 leaves out only the kinds it names)', () => {
    expect(excludedReasonOf('other', ['plan', 'rcp'])).toBeUndefined()
    expect(excludedReasonOf('legend', ['plan', 'rcp'])).toBe('legend')
    expect(excludedReasonOf('plan', ['rcp'])).toBe('other-view')
  })
})
