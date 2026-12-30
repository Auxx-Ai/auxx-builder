/**
 * Sheets linked to sheets, pure: which views the index proposes to link, whether a fit stands, the
 * halves' tags on the overall sheet, occurrences mapped onto the sheet asked for (counted once),
 * and measurements counted once (shown projected; drawn twice: a duplicate).
 */
import { describe, expect, it } from 'vitest'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import { fitSheetToSheet } from '../project/sheet-links'
import type { DrawingOccurrence } from './elements'
import type { DocumentIndex, IndexedSheet, IndexedView } from './index-view'
import {
  judgeSheetFit,
  type LinkedMeasurement,
  linkedMeasurements,
  linkedOccurrences,
  linkedOverlayItems,
  sheetLinkCandidates,
  sheetLinkOf,
} from './linked-sheets'
import { linkedSheetRows, overlayItems } from './panel-model'

const PT = 72 / 25.4
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({
  minX,
  minY,
  maxX,
  maxY,
})

function view(id: string, title: string, scale: string, boxMm = box(0, 0, 400, 300)): IndexedView {
  return {
    entryId: `view:${id}`,
    id,
    number: null,
    title,
    kind: 'plan',
    level: /LEVEL (\d+)/.exec(title) ? `LEVEL ${/LEVEL (\d+)/.exec(title)![1]}` : null,
    scale,
    boxMm,
    confidence: 'high',
  }
}

function sheet(pageId: string, number: string, views: IndexedView[]): IndexedSheet {
  return {
    entryId: `sheet:${pageId}`,
    pageId,
    pageNumber: 1,
    sourceIndex: 0,
    sheetNumber: number,
    title: null,
    discipline: 'structural',
    scale: null,
    confidence: 'high',
    titleBlockMm: null,
    views,
  }
}

function index(sheets: IndexedSheet[], extra: Partial<DocumentIndex> = {}): DocumentIndex {
  return {
    documentId: 'pdf-s',
    name: 'Structural',
    pageCount: sheets.length,
    indexedPages: sheets.length,
    state: 'current',
    sheets,
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [],
    shapes: [],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    counts: [],
    ...extra,
  }
}

/** A half at 1/8" (page north) mapped onto the overall plan at 1/16": x/2 + 300, y/2 + 250 (mm). */
const LINK: SetSheetToSheetLink = {
  id: 'link-1',
  kind: 'sheet',
  pdf: { documentId: 'pdf-s', pageId: 'north', viewId: 'view:n1' },
  to: { documentId: 'pdf-s', pageId: 'overall', viewId: 'view:o1' },
  assetId: 'a',
  toAssetId: 'a',
  // Points to points: the same as mm to mm but for the move, which is in points.
  transform: [0.5, 0, 0, 0.5, 300 * PT, 250 * PT],
}

const SHEETS = [
  sheet('north', 'S2.02N', [
    view('n1', 'LEVEL 2 FRAMING PLAN - NORTH', '1/8" = 1\'-0"', box(0, 0, 400, 300)),
  ]),
  sheet('south', 'S2.02S', [view('s1', 'LEVEL 2 FRAMING PLAN - SOUTH', '1/8" = 1\'-0"')]),
  sheet('overall', 'S2.02', [
    view('o1', 'LEVEL 2 FRAMING PLAN', '1/16" = 1\'-0"', box(250, 200, 600, 500)),
  ]),
  sheet('l3', 'S2.03', [view('t1', 'LEVEL 3 FRAMING PLAN', '1/16" = 1\'-0"')]),
  sheet('sec', 'S3.01', [{ ...view('x1', 'LEVEL 2 SECTION', '1/4" = 1\'-0"'), kind: 'section' }]),
]

describe('sheet link candidates', () => {
  it('pairs each half with the overall plan of its level, not the halves with each other', () => {
    const pairs = sheetLinkCandidates([index(SHEETS)])
    expect(pairs.map((pair) => `${pair.from.pageId}→${pair.to.pageId}`).sort()).toEqual([
      'north→overall',
      'south→overall',
    ])
    expect(pairs[0].level).toBe('LEVEL 2')
    expect(pairs[0].from.ratio).toBeCloseTo(96, 6)
    expect(pairs[0].to.ratio).toBeCloseTo(192, 6)
  })

  it('leaves out pairs already linked, either way, and reads a level classification', () => {
    const pairs = sheetLinkCandidates([index(SHEETS)], [], [LINK])
    expect(pairs.map((pair) => pair.from.pageId)).toEqual(['south'])
    // The level 3 plan classified as level 2 by the user joins the level 2 views.
    const classified = sheetLinkCandidates(
      [index(SHEETS)],
      [
        {
          id: 'f1',
          kind: 'classification',
          source: 'user',
          confidence: 1,
          entry: { documentId: 'pdf-s', pageId: 'l3', entryId: 'view:t1' },
          field: 'level',
          value: 'Level 2',
        },
      ],
      [LINK],
    )
    expect(classified.map((pair) => `${pair.from.pageId}→${pair.to.pageId}`).sort()).toEqual([
      'north→l3',
      'south→l3',
      'south→overall',
    ])
  })

  it('leaves out a pair linked on an older revision of the sheet (SR18: its sheet, not its page)', () => {
    // The link was made when north was a page of an older volume; north is now its current revision.
    const old = { ...LINK, pdf: { documentId: 'pdf-old', pageId: 'north-old', viewId: 'view:n0' } }
    const register = [
      {
        id: 'sheet-north',
        number: 'S2.02N',
        revisions: [
          { documentId: 'pdf-old', pageId: 'north-old', issueId: 'issue-1' },
          { documentId: 'pdf-s', pageId: 'north', issueId: 'issue-1' },
        ],
      },
      {
        id: 'sheet-overall',
        number: 'S2.02',
        revisions: [{ documentId: 'pdf-s', pageId: 'overall', issueId: 'issue-1' }],
      },
    ]
    // Without the register the old link names another page: proposed again.
    expect(
      sheetLinkCandidates([index(SHEETS)], [], [old])
        .map((p) => p.from.pageId)
        .sort(),
    ).toEqual(['north', 'south'])
    expect(
      sheetLinkCandidates([index(SHEETS)], [], [old], { register }).map((p) => p.from.pageId),
    ).toEqual(['south'])
  })

  it('judges a fit by its crossings, residual and scale', () => {
    const [candidate] = sheetLinkCandidates([index(SHEETS)])
    const grid = (map: (x: number, y: number) => { x: number; y: number }) =>
      ['1', '2', '3'].flatMap((x, i) =>
        ['A', 'B'].map((y, j) => ({
          at: [x, y] as const,
          point: map([50, 100, 160][i] * PT, [150, 100][j] * PT),
        })),
      )
    const half = grid((x, y) => ({ x, y }))
    const overall = grid((x, y) => ({ x: x / 2 + 300 * PT, y: y / 2 + 250 * PT }))
    const fit = fitSheetToSheet(half, overall)
    expect(judgeSheetFit(candidate, fit)).toEqual({ ok: true })
    const link = sheetLinkOf(candidate, fit!, { from: 'a', to: 'a' }, { id: 'new' })
    expect(link).toMatchObject({ kind: 'sheet', level: 'LEVEL 2', pdf: { pageId: 'north' } })
    // Two crossings only; a plan at another scale; a misread bubble.
    expect(judgeSheetFit(candidate, fitSheetToSheet(half.slice(0, 2), overall))).toMatchObject({
      ok: false,
    })
    const wrongScale = grid((x, y) => ({ x: x / 3, y: y / 3 }))
    expect(judgeSheetFit(candidate, fitSheetToSheet(half, wrongScale))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/views' scales/),
    })
    const misread = overall.map((c, i) =>
      i === 0 ? { ...c, point: { x: c.point.x + 11, y: c.point.y - 9 } } : c,
    )
    expect(judgeSheetFit(candidate, fitSheetToSheet(half, misread))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/fit to/),
    })
  })
})

describe('the halves on the overall sheet', () => {
  const tags = [
    { entryId: 'tag:1', pageId: 'north', text: 'B12', boxMm: box(100, 100, 106, 103) },
    // Outside the linked view: left out.
    { entryId: 'tag:2', pageId: 'north', text: 'B13', boxMm: box(500, 100, 506, 103) },
    { entryId: 'tag:3', pageId: 'north', text: '7', boxMm: box(50, 50, 52, 53), weak: true },
  ]
  const callouts = [
    {
      entryId: 'callout:1',
      pageId: 'north',
      text: '3/S5.01',
      boxMm: box(200, 200, 210, 204),
      sheet: 'S5.01',
    },
  ]

  it('draws the tags and callouts of a half on the overall plan, mapped through the link', () => {
    const items = linkedOverlayItems([index(SHEETS, { tags, callouts })], [LINK])
    expect(items.map((item) => item.label)).toEqual(['B12', '3/S5.01'])
    expect(items[0]).toMatchObject({ onPageId: 'overall', linkId: 'link-1', kind: 'tag' })
    expect(items[0].boxMm.minX).toBeCloseTo(350, 6)
    expect(items[0].boxMm.maxX).toBeCloseTo(353, 6)
    expect(items[0].boxMm.minY).toBeCloseTo(300, 6)
  })

  it('maps occurrences onto the sheet asked for, both ways, counting a place once', () => {
    const occurrence = (
      pageId: string,
      x: number,
      y: number,
      tagId: string,
    ): DrawingOccurrence => ({
      documentId: 'pdf-s',
      pageId,
      atMm: { x, y },
      tagId,
      from: 'tag',
    })
    const all = [
      occurrence('north', 100, 100, 'tag:a'),
      occurrence('north', 200, 150, 'tag:b'),
      // The overall plan's own tag at the place of tag:b (400, 325): the same beam.
      occurrence('overall', 401, 325.5, 'tag:c'),
    ]
    const onOverall = linkedOccurrences(all, [LINK], [index(SHEETS)], 'pdf-s', 'overall')
    expect(onOverall.map((item) => item.occurrence.tagId)).toEqual(['tag:a'])
    expect(onOverall[0].atMm.x).toBeCloseTo(350, 6)
    expect(onOverall[0].atMm.y).toBeCloseTo(300, 6)
    // The overall plan's tag mapped back onto the half (802, 151), outside the half's view: none;
    // one inside it is shown.
    const back = linkedOccurrences(
      [...all, occurrence('overall', 320, 260, 'tag:d')],
      [LINK],
      [index(SHEETS)],
      'pdf-s',
      'north',
    )
    expect(back.map((item) => item.occurrence.tagId)).toEqual(['tag:d'])
    expect(back[0].atMm).toEqual({ x: expect.closeTo(40, 6), y: expect.closeTo(20, 6) })
  })
})

describe('measurements counted once', () => {
  const m = (
    markupId: string,
    pageId: string,
    key: string,
    points: { x: number; y: number }[],
  ): LinkedMeasurement => ({ markupId, documentId: 'pdf-s', pageId, key, points })
  const beamOnHalf = m('m1', 'north', 'type:beam-b12', [
    { x: 100, y: 100 },
    { x: 200, y: 100 },
  ])
  const sameOnOverall = m('m2', 'overall', 'type:beam-b12', [
    { x: 350.5, y: 300 },
    { x: 400, y: 300.4 },
  ])
  const otherCondition = m('m3', 'overall', 'type:wall', [
    { x: 350, y: 300 },
    { x: 400, y: 300 },
  ])
  const elsewhere = m('m4', 'overall', 'type:beam-b12', [
    { x: 450, y: 300 },
    { x: 500, y: 300 },
  ])
  const all = [beamOnHalf, sameOnOverall, otherCondition, elsewhere]

  it('shows a half’s measurements on the overall plan, projected, not as markups', () => {
    const found = linkedMeasurements(all, [LINK], 'pdf-s', 'overall')
    expect(found.shown.map((item) => item.measurement.markupId)).toEqual(['m1'])
    expect(found.shown[0].pointsMm[0]).toEqual({
      x: expect.closeTo(350, 6),
      y: expect.closeTo(300, 6),
    })
    const onHalf = linkedMeasurements(all, [LINK], 'pdf-s', 'north')
    expect(onHalf.shown.map((item) => item.measurement.markupId).sort()).toEqual(['m2', 'm3', 'm4'])
  })

  it('reports a measurement drawn on both sheets as a duplicate on the coarser sheet', () => {
    const found = linkedMeasurements(all, [LINK], 'pdf-s', 'overall')
    expect(found.duplicates).toEqual([
      { duplicate: sameOnOverall, original: beamOnHalf, linkId: 'link-1' },
    ])
    // Counted once: the measurements counted are those not reported as duplicates.
    const counted = all.filter(
      (item) => !found.duplicates.some((d) => d.duplicate.markupId === item.markupId),
    )
    expect(counted.map((item) => item.markupId)).toEqual(['m1', 'm3', 'm4'])
  })
})

describe('linked sheets in the panel and on the overlay', () => {
  it('lists the set’s sheet-to-sheet links by level, proposed until confirmed', () => {
    const rows = linkedSheetRows(
      [index(SHEETS)],
      [
        LINK,
        {
          ...LINK,
          id: 'link-2',
          pdf: { ...LINK.pdf, pageId: 'south', viewId: 'view:s1' },
          confirmed: true,
        },
      ],
    )
    expect(rows.map((row) => [row.from, row.to, row.confirmed])).toEqual([
      ['S2.02N · LEVEL 2 FRAMING PLAN - NORTH', 'S2.02 · LEVEL 2 FRAMING PLAN', false],
      ['S2.02S · LEVEL 2 FRAMING PLAN - SOUTH', 'S2.02 · LEVEL 2 FRAMING PLAN', true],
    ])
    expect(rows[0]).toMatchObject({ key: 'link:link-1', pageId: 'overall' })
  })

  it('draws a half’s tags and the measurements of a linked sheet on the overall plan', () => {
    const tags = [
      { entryId: 'tag:1', pageId: 'north', text: 'B12', boxMm: box(100, 100, 106, 103) },
    ]
    const doc = index(SHEETS, { tags })
    const items = overlayItems(doc, [], [doc], {
      links: [LINK],
      measurements: [
        {
          markupId: 'm1',
          documentId: 'pdf-s',
          pageId: 'north',
          key: 'type:a',
          points: [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
          ],
        },
      ],
    })
    const onOverall = (items.get('overall') ?? []).filter((item) => item.kind === 'linked')
    expect(onOverall.map((item) => [item.kind, item.label])).toEqual([
      ['linked', 'B12'],
      ['linked', 'Measured on a linked sheet'],
    ])
    expect(onOverall[1].pathMm).toEqual([
      { x: expect.closeTo(350, 6), y: expect.closeTo(300, 6) },
      { x: expect.closeTo(400, 6), y: expect.closeTo(300, 6) },
    ])
  })
})

describe('candidates by the view tags (LG-1)', () => {
  const at = (pageId: string, number: string, views: IndexedView[]): IndexedSheet => ({
    ...sheet(pageId, number, views),
    discipline: number.startsWith('A') ? 'architectural' : 'structural',
  })
  const pairs = (sheets: IndexedSheet[]) =>
    sheetLinkCandidates([index(sheets)])
      .map((pair) => `${pair.from.pageId}→${pair.to.pageId}`)
      .sort()

  it('links one discipline only: an architectural plan is not drawn on a structural one', () => {
    expect(
      pairs([
        at('a104', 'A-104', [view('va', 'LEVEL 4 FLOOR PLAN', '1/8" = 1\'-0"')]),
        at('s104', 'S-104', [view('vs', 'LEVEL 4 FRAMING PLAN', '1/16" = 1\'-0"')]),
      ]),
    ).toEqual([])
  })

  it('links one aspect only: a top mat plan is not part of the general plan', () => {
    expect(
      pairs([
        at('mat', 'S-204', [view('vm', 'LEVEL 4 TOP MAT PLAN', '1/8" = 1\'-0"')]),
        at('all', 'S-104', [view('vg', 'LEVEL 4 FRAMING PLAN', '1/16" = 1\'-0"')]),
      ]),
    ).toEqual([])
  })

  it('with coverage known, links each partial view to the overall one at any coarser scale', () => {
    const partial = (id: string, title: string) => ({
      ...view(id, title, '1/8" = 1\'-0"'),
      coverage: { coverage: 'partial' as const, reason: 'title' },
    })
    expect(
      pairs([
        at('a', 'S-201A', [partial('va', 'LEVEL 2 FRAMING PLAN - AREA A')]),
        at('b', 'S-201B', [partial('vb', 'LEVEL 2 FRAMING PLAN - AREA B')]),
        // The overall plan at the same scale as the areas: linked by coverage, not scale.
        at('o', 'S-200', [
          {
            ...view('vo', 'OVERALL LEVEL 2 FRAMING PLAN', '1/8" = 1\'-0"'),
            coverage: { coverage: 'overall', reason: 'title' },
          },
        ]),
      ]),
    ).toEqual(['a→o', 'b→o'])
  })
})
