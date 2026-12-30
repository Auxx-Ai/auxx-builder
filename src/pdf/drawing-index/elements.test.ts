/**
 * Elements and checks over stored indexes written by hand: an architectural PDF with a door
 * schedule on A-601 and door tags on A-101 (103 untagged), and a structural PDF whose basement plan
 * has four gray columns, three tagged C1 to C3 by marks of a column schedule, one untagged, a stray
 * C15 tag, and a count markup with a point off the columns.
 */
import { describe, expect, it } from 'vitest'
import type { ElementFinding, SetFinding } from '../../persistence/set-findings'
import { countedTags, drawingElements, IndexScope, indexChecks, indexSchedules } from './elements'
import type { DocumentIndex, IndexedPageShape } from './index-view'
import { readTags } from './passes'
import { run } from '../drawing/test-fixtures'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const PT = 72 / 25.4

const sheet = (pageId: string, pageNumber: number, sheetNumber: string) => ({
  entryId: `sheet:${pageNumber - 1}`,
  pageId,
  pageNumber,
  sourceIndex: pageNumber - 1,
  sheetNumber,
  title: null,
  discipline: null,
  scale: null,
  confidence: 'high' as const,
  titleBlockMm: null,
  views: [],
})

const empty = {
  callouts: [],
  shapePages: [],
  shapes: [],
  tagLinks: {},
  unclaimed: [],
  spots: [],
  counts: [],
}

const arch: DocumentIndex = {
  documentId: 'arch',
  name: 'A-Arch',
  pageCount: 2,
  indexedPages: 2,
  state: 'current',
  sheets: [sheet('a1', 1, 'A-101'), sheet('a6', 2, 'A-601')],
  tables: [
    {
      entryId: 'table:1:doors',
      pageId: 'a6',
      pageNumber: 2,
      title: 'DOOR SCHEDULE',
      boxMm: box(100, 300, 400, 500),
      rows: [
        ['MARK', 'SIZE', 'TYPE', 'QTY'],
        ['101A', `3'-0" x 7'-0"`, 'D3', '2'],
        ['102', `3'-0" x 7'-0"`, 'D1', '1'],
        ['103', `3'-6" x 7'-0"`, 'D1', ''],
      ],
      ruled: true,
      confidence: 'high',
    },
  ],
  tags: [
    { entryId: 'tag:0:a', pageId: 'a1', text: '101A', boxMm: box(200, 200, 208, 204), weak: true },
    { entryId: 'tag:0:b', pageId: 'a1', text: '102', boxMm: box(300, 200, 306, 204), weak: true },
    // The schedule's own text is no tag.
    { entryId: 'tag:1:c', pageId: 'a6', text: '103', boxMm: box(110, 320, 116, 324), weak: true },
  ],
  ...empty,
}

const shape = (id: string, x: number): IndexedPageShape => ({
  entryId: id,
  pageId: 's1',
  fill: '#c0c0c0',
  boxMm: box(x, 100, x + 4, 104),
  widthMm: 4,
  lengthMm: 4,
  rotationDeg: 0,
})

const structural: DocumentIndex = {
  documentId: 'struct',
  name: 'S-Struct',
  pageCount: 2,
  indexedPages: 2,
  state: 'current',
  sheets: [sheet('s1', 1, 'S2.0P1'), sheet('s4', 2, 'S4.01')],
  tables: [
    {
      entryId: 'table:1:cols',
      pageId: 's4',
      pageNumber: 2,
      title: 'COLUMN SCHEDULE',
      boxMm: box(100, 300, 400, 500),
      rows: [
        ['LEVEL', 'C1', 'C2', 'C3'],
        ['L1', '', '', ''],
        ['', '24x24', '24x24', '18x18'],
        ['FDN', '', '', ''],
      ],
      ruled: true,
      confidence: 'high',
    },
  ],
  tags: [
    { entryId: 'tag:0:c1', pageId: 's1', text: 'C1', boxMm: box(105, 105, 108, 108) },
    { entryId: 'tag:0:c2', pageId: 's1', text: 'C2', boxMm: box(125, 105, 128, 108) },
    { entryId: 'tag:0:c3', pageId: 's1', text: 'C3', boxMm: box(145, 105, 148, 108) },
    { entryId: 'tag:0:c15', pageId: 's1', text: 'C15', boxMm: box(185, 105, 188, 108) },
  ],
  ...empty,
  shapePages: ['s1'],
  shapes: [
    shape('shape:0:1', 100),
    shape('shape:0:2', 120),
    shape('shape:0:3', 140),
    shape('shape:0:4', 160),
  ],
  tagLinks: {
    'tag:0:c1': { symbol: 'none', shapeId: 'shape:0:1', distanceMm: 1, ambiguous: false },
    'tag:0:c2': { symbol: 'none', shapeId: 'shape:0:2', distanceMm: 1, ambiguous: false },
    'tag:0:c3': { symbol: 'none', shapeId: 'shape:0:3', distanceMm: 1, ambiguous: false },
    'tag:0:c15': { symbol: 'none', shapeId: null, distanceMm: null, ambiguous: false },
  },
  unclaimed: ['shape:0:4'],
  counts: [
    {
      markupId: 'count-1',
      pageId: 's1',
      subject: 'C3 columns',
      points: [
        { x: 142, y: 102 },
        { x: 175, y: 102 },
      ],
    },
  ],
}

const indexes = [arch, structural]

describe('schedules, elements and checks (DI-3)', () => {
  it('finds the schedules by their guessed kind or a classification', () => {
    const schedules = indexSchedules(indexes, [])
    expect(schedules.map((s) => [s.table.title, s.reading.kind, s.kindSource])).toEqual([
      ['DOOR SCHEDULE', 'door', 'read'],
      ['COLUMN SCHEDULE', 'column', 'read'],
    ])
    const classified: SetFinding = {
      id: 'k',
      kind: 'classification',
      source: 'user',
      confidence: 1,
      confirmed: true,
      entry: { documentId: 'arch', pageId: 'a6', entryId: 'table:1:doors' },
      field: 'kind',
      value: 'window',
    }
    expect(indexSchedules(indexes, [classified])[0]).toMatchObject({
      kindSource: 'finding',
      elementKind: 'window',
    })
    const rejected: SetFinding = {
      id: 'r',
      kind: 'correction',
      source: 'user',
      confidence: 1,
      entry: { documentId: 'arch', pageId: 'a6', entryId: 'table:1:doors' },
      field: 'entry',
      value: null,
    }
    expect(indexSchedules(indexes, [rejected]).map((s) => s.table.title)).toEqual([
      'COLUMN SCHEDULE',
    ])
  })

  it('lists the doors with their rows and occurrences, and the columns with their shapes', () => {
    const elements = drawingElements(indexes, [])
    const doors = elements.filter((element) => element.elementKind === 'door')
    expect(doors.map((door) => [door.mark, door.occurrences.length, door.status])).toEqual([
      ['101A', 1, 'candidate'],
      ['102', 1, 'candidate'],
      ['103', 0, 'candidate'],
    ])
    expect(doors[0].schedule?.row).toMatchObject({ index: 1, widthMm: 914.4, quantity: 2 })
    expect(doors[0].occurrences[0]).toMatchObject({ pageId: 'a1', tagId: 'tag:0:a', from: 'tag' })
    const columns = elements.filter((element) => element.elementKind === 'column')
    expect(columns.map((column) => column.mark)).toEqual(['C1', 'C2', 'C3'])
    expect(columns[0].occurrences[0].shape?.entryId).toBe('shape:0:1')
    // The column schedule's segments come with the element.
    expect(columns[2].schedule?.segments?.[0]).toMatchObject({ size: '18x18', fromLevel: 'FDN' })
  })

  it('takes an element finding as the element confirmed, with its own occurrences first', () => {
    const finding: ElementFinding = {
      id: 'e1',
      kind: 'element',
      source: 'agent',
      confidence: 1,
      elementKind: 'door',
      mark: '103',
      occurrences: [{ documentId: 'arch', pageId: 'a1', at: { x: 400 * PT, y: 200 * PT } }],
    }
    const other: ElementFinding = { ...finding, id: 'e2', elementKind: 'equipment', mark: 'AHU-1' }
    const elements = drawingElements(indexes, [finding, other])
    const door = elements.find((element) => element.mark === '103')!
    expect(door).toMatchObject({ status: 'agent', finding: { id: 'e1' } })
    expect(door.occurrences[0].from).toBe('finding')
    expect(door.occurrences[0].atMm.x).toBeCloseTo(400, 6)
    expect(elements.find((element) => element.mark === 'AHU-1')).toMatchObject({
      schedule: null,
      status: 'agent',
    })
  })

  it('checks rows without tags, tags without rows, untagged shapes, counts and count points', () => {
    const checks = indexChecks(indexes, [])
    const byKind = (kind: string) => checks.filter((check) => check.kind === kind)
    expect(byKind('untagged-row').map((check) => check.mark)).toEqual(['103'])
    expect(byKind('unscheduled-tag').map((check) => check.mark)).toEqual(['C15'])
    expect(byKind('untagged-shape')).toEqual([
      expect.objectContaining({
        entryIds: ['shape:0:4'],
        elementKind: 'column',
        text: 'Column-like shape with no tag',
      }),
    ])
    expect(byKind('count-differs').map((check) => check.text)).toEqual([
      'Door 101A: 1 tagged, the schedule says 2',
    ])
    expect(byKind('count-off-shape')).toEqual([
      expect.objectContaining({ markupId: 'count-1', atMm: { x: 175, y: 102 } }),
    ])
    // Ids stay the same over a second reading.
    expect(indexChecks(indexes, []).map((check) => check.id)).toEqual(
      checks.map((check) => check.id),
    )
  })

  it('leaves out what an exclusion scopes and rejected tags; a whole-set exclusion leaves out nothing', () => {
    const exclusion = (scope: Record<string, unknown>): SetFinding =>
      ({
        id: `x${JSON.stringify(scope).length}`,
        kind: 'exclusion',
        source: 'user',
        confidence: 1,
        reason: 'Bldg C, existing',
        scope,
      }) as SetFinding
    const region = { x: 180 * PT, y: 95 * PT, width: 15 * PT, height: 20 * PT }
    const checks = indexChecks(indexes, [
      exclusion({ documentId: 'struct', pageId: 's1', region }),
      {
        id: 'rej',
        kind: 'correction',
        source: 'user',
        confidence: 1,
        entry: { documentId: 'struct', pageId: 's1', entryId: 'shape:0:4' },
        field: 'entry',
        value: null,
      },
    ])
    expect(checks.some((check) => check.mark === 'C15')).toBe(false)
    expect(checks.some((check) => check.kind === 'untagged-shape')).toBe(false)
    expect(indexChecks(indexes, [exclusion({})]).length).toBe(indexChecks(indexes, []).length)
  })
})

describe('computed once (DI-11)', () => {
  it('the same indexes and findings give the same schedules, elements and checks, computed once', () => {
    const findings: SetFinding[] = []
    const elements = drawingElements(indexes, findings)
    expect(drawingElements(indexes, findings)).toBe(elements)
    expect(drawingElements(indexes, findings, indexSchedules(indexes, findings))).toBe(elements)
    const checks = indexChecks(indexes, findings, undefined, elements)
    expect(indexChecks(indexes, findings)).toBe(checks)
    // Other findings (or own arguments) compute afresh, to the same answers.
    const other: SetFinding[] = []
    expect(indexChecks(indexes, other)).not.toBe(checks)
    expect(indexChecks(indexes, other)).toEqual(checks)
    expect(drawingElements(indexes, findings, [...indexSchedules(indexes, findings)])).toEqual(
      elements,
    )
  })

  it('the exclusion named for a place is the first recorded that holds it', () => {
    const exclusion = (id: string, scope: Record<string, unknown>): SetFinding =>
      ({ id, kind: 'exclusion', source: 'user', confidence: 1, reason: id, scope }) as SetFinding
    const findings = [
      exclusion('other-page', { documentId: 'struct', pageId: 'elsewhere' }),
      exclusion('page', { documentId: 'struct', pageId: 's1' }),
      exclusion('document', { documentId: 'struct' }),
      exclusion('page-again', { documentId: 'struct', pageId: 's1' }),
    ]
    const place = { documentId: 'struct', pageId: 's1', atMm: { x: 1, y: 1 } }
    expect(new IndexScope(indexes, findings).exclusionAt(place)?.id).toBe('page')
    expect(new IndexScope(indexes, findings.slice(2)).exclusionAt(place)?.id).toBe('document')
    expect(new IndexScope(indexes, findings).exclusionAt({ ...place, pageId: null })?.id).toBe(
      'document',
    )
    expect(
      new IndexScope(indexes, findings).exclusionAt({ ...place, documentId: 'arch' }),
    ).toBeNull()
  })
})

describe('tag matching (DI-9)', () => {
  const withSheets = (index: DocumentIndex, sheets: DocumentIndex['sheets']): DocumentIndex => ({
    ...structuredClone(index),
    sheets,
  })

  it('names an unscheduled tag once for every schedule of its family', () => {
    const twice = structuredClone(structural)
    twice.tables.push({ ...twice.tables[0], entryId: 'table:1:cols-2', title: 'COLUMN SCHEDULE 2' })
    const checks = indexChecks([arch, twice], [])
    const unscheduled = checks.filter((check) => check.kind === 'unscheduled-tag')
    expect(unscheduled.map((check) => check.mark)).toEqual(['C15'])
    expect(new Set(checks.map((check) => check.id)).size).toBe(checks.length)
  })

  it('counts tags and flags unscheduled ones only on sheets of the schedule’s discipline', () => {
    const plan = { ...sheet('s1', 1, 'A-111'), discipline: 'architectural' as const }
    const schedule = { ...sheet('s4', 2, 'S4.01'), discipline: 'structural' as const }
    const index = withSheets(structural, [plan, schedule])
    const elements = drawingElements([index], [])
    expect(elements.find((item) => item.key === 'column|C1')?.occurrences).toEqual([])
    expect(indexChecks([index], []).filter((check) => check.kind === 'unscheduled-tag')).toEqual([])
    // A general sheet's schedule takes tags of any discipline.
    const general = withSheets(structural, [
      plan,
      { ...schedule, discipline: 'other' as const, designator: 'general' },
    ])
    expect(
      drawingElements([general], []).find((item) => item.key === 'column|C1')?.occurrences,
    ).toHaveLength(1)
  })

  it('leaves out tags in elevation, section and detail views', () => {
    const view = (kind: 'elevation' | 'plan') => ({
      entryId: `view:0:${kind}`,
      id: 'v1',
      number: '1',
      title: kind.toUpperCase(),
      kind,
      level: null,
      scale: null,
      boxMm: box(90, 90, 200, 120),
      confidence: 'high' as const,
    })
    const occurrences = (kind: 'elevation' | 'plan') =>
      drawingElements(
        [
          withSheets(structural, [
            { ...sheet('s1', 1, 'S2.0P1'), views: [view(kind)] },
            structural.sheets![1],
          ]),
        ],
        [],
      ).find((item) => item.key === 'column|C1')?.occurrences ?? []
    expect(occurrences('plan')).toHaveLength(1)
    expect(occurrences('elevation')).toHaveLength(0)
  })

  it('a view that is the sheet itself, a schedule sheet, keeps the tags of its key plan', () => {
    const title = 'CONCRETE COLUMN SCHEDULE AND DETAILS'
    const whole = {
      entryId: 'view:0:whole',
      id: 'v1',
      number: null,
      title,
      kind: 'schedule' as const,
      level: null,
      scale: null,
      boxMm: box(0, 0, 900, 600),
      confidence: 'medium' as const,
    }
    const index = withSheets(structural, [
      { ...sheet('s1', 1, 'S4.01'), title, views: [whole] },
      structural.sheets![1],
    ])
    expect(
      drawingElements([index], []).find((item) => item.key === 'column|C1')?.occurrences,
    ).toHaveLength(1)
  })

  it('takes a weak tag only with a symbol where the page’s shapes were read', () => {
    const read = structuredClone(arch)
    read.shapePages = ['a1']
    read.tagLinks = {
      'tag:0:a': { symbol: 'hexagon', shapeId: null, distanceMm: null, ambiguous: false },
      'tag:0:b': { symbol: 'none', shapeId: null, distanceMm: null, ambiguous: false },
    }
    const elements = drawingElements([read], [])
    expect(elements.find((item) => item.key === 'door|101A')?.occurrences).toHaveLength(1)
    expect(elements.find((item) => item.key === 'door|102')?.occurrences).toEqual([])
    // Without the shapes pass nothing is known of symbols: the tag counts.
    expect(
      drawingElements([arch], []).find((item) => item.key === 'door|102')?.occurrences,
    ).toHaveLength(1)
  })

  it('counts an element once across views of different scales', () => {
    const tag = (scale: string | undefined) => ({
      documentId: 'd',
      pageId: 'p',
      atMm: { x: 0, y: 0 },
      from: 'tag' as const,
      ...(scale ? { scale } : {}),
    })
    expect(countedTags({ occurrences: [tag('1:50'), tag('1:200'), tag('1:50')] })).toBe(2)
    expect(countedTags({ occurrences: [tag(undefined), tag(undefined)] })).toBe(2)
    expect(countedTags({ occurrences: [] })).toBe(0)
  })
})

describe('kinds of the registry (DI-10)', () => {
  const foundations: DocumentIndex = {
    documentId: 'fdn',
    name: 'S-Foundations',
    pageCount: 2,
    indexedPages: 2,
    state: 'current',
    sheets: [sheet('f1', 1, 'S-101'), sheet('f5', 2, 'S-501')],
    tables: [
      {
        entryId: 'table:1:piles',
        pageId: 'f5',
        pageNumber: 2,
        title: 'DRILLED PIER SCHEDULE',
        boxMm: box(100, 300, 300, 400),
        rows: [
          ['MARK', 'DIAMETER', 'LENGTH'],
          ['P1', '24"', `30'-0"`],
          ['P2', '30"', `35'-0"`],
        ],
        ruled: true,
        confidence: 'high',
      },
      {
        entryId: 'table:1:slabs',
        pageId: 'f5',
        pageNumber: 2,
        title: 'SLAB SCHEDULE',
        boxMm: box(100, 100, 300, 200),
        rows: [
          ['MARK', 'THICKNESS'],
          ['S1', '8"'],
        ],
        ruled: true,
        confidence: 'high',
      },
    ],
    tags: [{ entryId: 'tag:0:p1', pageId: 'f1', text: 'P1', boxMm: box(50, 50, 54, 53) }],
    ...empty,
  }

  it('reads other kinds by name and roles: piles are elements, slabs are types', () => {
    const schedules = indexSchedules([foundations], [])
    expect(
      schedules.map((item) => [item.reading.kind, item.elementKind, item.otherKind, item.role]),
    ).toEqual([
      ['pile', 'other', 'pile', 'element'],
      ['slab', 'other', 'slab', 'type'],
    ])
    const elements = drawingElements([foundations], [], schedules)
    expect(elements.map((element) => element.key)).toEqual([
      'other:pile|P1',
      'other:pile|P2',
      'other:slab|S1',
    ])
    expect(elements[0]).toMatchObject({ otherKind: 'pile', occurrences: [{ tagId: 'tag:0:p1' }] })
  })

  it('checks untagged rows of element kinds only: pile P2, not slab type S1', () => {
    const checks = indexChecks([foundations], []).filter((check) => check.kind === 'untagged-row')
    expect(checks.map((check) => check.text)).toEqual([
      'Pile P2 of DRILLED PIER SCHEDULE has no tag on any indexed sheet',
    ])
  })
})

describe('footing tags of the Ryan set (RY6, RY7)', () => {
  // A footing schedule keyed SYM. on S-001, and the foundation plan S-101 whose F8 tag is drawn as
  // a stack of boxes (C-A / F8 / 199'-6"), read as a one-column table, and whose F9 sits plain.
  const ryan: DocumentIndex = {
    documentId: 'ryan',
    name: 'Ryan',
    pageCount: 2,
    indexedPages: 2,
    state: 'current',
    sheets: [sheet('r0', 1, 'S-001'), sheet('r1', 2, 'S-101')],
    tables: [
      {
        entryId: 'table:0:ftg',
        pageId: 'r0',
        pageNumber: 1,
        title: 'FOOTING SCHEDULE',
        boxMm: box(100, 300, 400, 500),
        rows: [
          ['SYM.', 'SIZE', 'REINFORCING'],
          ['F8', `8'-0" x 8'-0" x 2'-0"`, '(9) #6 E.W.'],
          ['F9', `10'-0' x 10'-0' x 2'-0'`, '(11) #6 E.W.'],
        ],
        ruled: true,
        confidence: 'high',
      },
      {
        entryId: 'table:1:stack',
        pageId: 'r1',
        pageNumber: 2,
        title: null,
        boxMm: box(100, 96, 112, 112),
        rows: [['C-A'], ['F8'], [`199'-6"`]],
        ruled: true,
        confidence: 'medium',
      },
    ],
    tags: [
      // The schedule's own marks are no plan tags.
      { entryId: 'tag:0:f8', pageId: 'r0', text: 'F8', boxMm: box(105, 470, 110, 474) },
      {
        entryId: 'tag:1:f8',
        pageId: 'r1',
        text: 'F8',
        boxMm: box(104, 102, 108, 106),
        stack: { above: 'C-A', elevation: { text: `199'-6"`, mm: 60807.6 } },
      },
      { entryId: 'tag:1:f9', pageId: 'r1', text: 'F9', boxMm: box(204, 102, 208, 106) },
    ],
    ...empty,
  }

  it('reads the SYM.-keyed schedule and keeps tags in a table that is no schedule', () => {
    const footings = drawingElements([ryan], []).filter((e) => e.elementKind === 'footing')
    expect(footings.map((f) => [f.mark, f.occurrences.map((o) => o.tagId)])).toEqual([
      ['F8', ['tag:1:f8']],
      ['F9', ['tag:1:f9']],
    ])
    expect(footings[0].occurrences[0].stack).toEqual({
      above: 'C-A',
      elevation: { text: `199'-6"`, mm: 60807.6 },
    })
    expect(footings[1].schedule?.row).toMatchObject({ widthMm: 3048, depthMm: 3048 })
  })
})

describe('the tags pass reads stacked footing tags (RY7)', () => {
  it('keeps the column type and the elevation on the footing mark', () => {
    const runs = [
      run('C-A', 101, 108, 2.5),
      run('F8', 101.5, 104, 2.5),
      run(`199'-6"`, 99.5, 100, 2.5),
      run('F9', 150, 104, 2.5),
    ]
    const tags = readTags(runs, 0, null)
    expect(tags.map((tag) => [tag.text, tag.stack ?? null])).toEqual([
      ['F8', { above: 'C-A', elevation: { text: `199'-6"`, mm: 60807.6 } }],
      ['F9', null],
    ])
  })
})
