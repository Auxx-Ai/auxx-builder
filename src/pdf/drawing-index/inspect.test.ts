import { describe, expect, it } from 'vitest'
import { PDF_WALL_PAIRS } from '../../config/pdf-policy'
import type { DrawingElement } from './elements'
import type { DocumentIndex } from './index-view'
import { compareInspectItems, INSPECT, inspectRegion, inspectionReport } from './inspect'
import { DrawnPage } from '../drawing/test-fixtures'
import { addFindings } from '../../persistence/set-findings'
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const index = (): DocumentIndex => ({
  documentId: 'd',
  name: 'Plans',
  pageCount: 2,
  indexedPages: 2,
  state: 'current',
  sheets: [
    {
      entryId: 'sheet',
      pageId: 'p',
      pageNumber: 1,
      sourceIndex: 0,
      sheetNumber: 'S-1',
      title: 'Plan',
      discipline: 'structural',
      scale: '1:100',
      confidence: 'high',
      titleBlockMm: null,
      views: [
        {
          entryId: 'v',
          id: 'v',
          number: '1',
          title: 'Level 2',
          kind: 'plan',
          level: 'L2',
          scale: '1:100',
          boxMm: box(0, 0, 200, 200),
          confidence: 'high',
        },
      ],
    },
  ],
  tables: [],
  tags: [{ entryId: 't', pageId: 'p', text: 'C3', boxMm: box(13, 10, 16, 12) }],
  callouts: [],
  shapePages: ['p'],
  shapes: [
    {
      entryId: 's',
      pageId: 'p',
      fill: '#808080',
      boxMm: box(10, 10, 16, 16),
      widthMm: 6,
      lengthMm: 6,
      rotationDeg: 0,
    },
  ],
  tagLinks: { t: { symbol: 'none', shapeId: 's', distanceMm: 1, ambiguous: false } },
  unclaimed: [],
  spots: [],
  counts: [],
})
const element = (): DrawingElement => ({
  key: 'column|C3',
  elementKind: 'column',
  mark: 'C3',
  status: 'candidate',
  finding: null,
  schedule: {
    documentId: 'd',
    pageId: 'schedule',
    tableEntryId: 'table',
    title: 'Column schedule',
    row: null,
    segments: [
      {
        mark: 'C3',
        fromLevel: 'L1',
        toLevel: 'L3',
        size: '24 x 24',
        widthMm: 609.6,
        depthMm: 609.6,
        reinf: '8 #9',
      },
      {
        mark: 'C3',
        fromLevel: 'L4',
        toLevel: 'Roof',
        size: '18 x 18',
        widthMm: 457.2,
        depthMm: 457.2,
      },
    ],
  },
  occurrences: [{ documentId: 'd', pageId: 'p', atMm: { x: 13, y: 13 }, tagId: 't', from: 'tag' }],
})
const base = () => ({
  documentId: 'd',
  pageId: 'p',
  index: index(),
  elements: [element()],
  realMmPerPaperMm: 100,
  box: box(0, 0, 30, 30),
  levelOrder: (s: string) => ['L1', 'L2', 'L3', 'L4', 'Roof'].indexOf(s),
})
describe('PDF inspection', () => {
  it('never reads a fill near a beam tag as the beam', () => {
    const beam: DrawingElement = {
      ...element(),
      key: 'beam|B74',
      elementKind: 'beam',
      mark: 'B74',
      schedule: {
        documentId: 'd',
        pageId: 'schedule',
        tableEntryId: 'table',
        title: 'Beam schedule',
        row: null,
      },
      occurrences: [
        {
          documentId: 'd',
          pageId: 'p',
          atMm: { x: 13, y: 13 },
          boxMm: box(13, 10, 16, 12),
          shape: { ...index().shapes[0] },
          tagId: 't',
          from: 'tag',
        },
      ],
    }
    const input = { ...base(), elements: [beam] }
    input.index.tags[0].text = 'B74'
    input.index.tagLinks.t.ambiguous = true
    const onTag = inspectRegion({ ...input, point: { x: 14, y: 11 }, reachMm: 0.5 })
    const item = onTag.items.find((each) => each.kind === 'beam')!
    expect(item.label).toBe('Beam B74')
    expect(item.values.filter((v) => v.source === 'drawn')).toEqual([])
    expect(item.values.flatMap((v) => (v.warning ? [v.warning] : []))).toEqual([])
    expect(item.warnings.join()).not.toContain('Ambiguous')
    expect(item.evidence.boxMm).toEqual(box(13, 10, 16, 12))
    expect(item.takeoffMark?.occurrences[0].atMm).toEqual({ x: 14.5, y: 11 })
    // The fill alone is not the beam.
    const onFill = inspectRegion({ ...input, point: { x: 11, y: 15 }, reachMm: 0.5 })
    expect(onFill.items.some((each) => each.kind === 'beam')).toBe(false)
  })
  it('reads a splice level as the segment starting there', () => {
    const el = element()
    el.schedule!.segments = [
      {
        mark: 'C3',
        fromLevel: 'L1',
        toLevel: 'L3',
        size: '24 x 24',
        widthMm: 609.6,
        depthMm: 609.6,
      },
      {
        mark: 'C3',
        fromLevel: 'L3',
        toLevel: 'L5',
        size: '18 x 18',
        widthMm: 457.2,
        depthMm: 457.2,
      },
    ]
    const orders: Record<string, number> = { L1: 1, L2: 2, L3: 3, L4: 4, L5: 5 }
    const input = { ...base(), elements: [el] }
    input.index.sheets![0].views![0].level = 'L3'
    const at = inspectRegion({
      ...input,
      point: { x: 13, y: 13 },
      levelOrder: (name) => orders[name] ?? null,
    })
    const item = at.items[0]
    expect(item.warnings.join()).not.toContain('Several schedule segments')
    expect(item.related.filter((row) => row.current).map((row) => row.value)).toEqual(['18 x 18'])
  })
  it('keeps independently drawn and scheduled dimensions, evidence, current segment and contradictions', () => {
    const r = inspectRegion(base()),
      c = r.items.find((i) => i.kind === 'column')!
    expect(c.values.find((v) => v.id === 'drawn:Width')?.numberMm).toBe(600)
    expect(c.values.find((v) => v.id === 'schedule:Width')?.numberMm).toBe(609.6)
    expect(c.warnings.some((s) => s.includes('schedule'))).toBe(true)
    expect(c.related.map((s) => s.current)).toEqual([true, false])
    expect(c.values.find((v) => v.source === 'schedule')?.evidence.pageId).toBe('schedule')
    expect(inspectionReport(r)).toContain('specified')
  })
  it('gives a condition this level’s size, never the first segment’s', () => {
    const size = (level: string | null) => {
      const input = base()
      input.index.sheets![0].views![0].level = level
      return inspectRegion(input).items.find((item) => item.kind === 'column')?.takeoffMark?.sides
    }
    expect(size('L2')).toEqual([609.6, 609.6])
    expect(size('L4')).toEqual([457.2, 457.2])
    expect(size(null)).toEqual([])
  })
  it('does not select a schedule segment when the current level cannot be established', () => {
    const input = base()
    input.index.sheets![0].views![0].level = null
    const c = inspectRegion(input).items[0]
    expect(c.related.every((s) => !s.current)).toBe(true)
    expect(c.values.some((v) => v.id === 'schedule:Width')).toBe(false)
    expect(c.warnings.join()).toContain('unknown')
  })
  it('does not convert paper millimeters into physical measurements without calibration', () => {
    const r = inspectRegion({ ...base(), realMmPerPaperMm: null })
    expect(r.notices.join()).toContain('Scale missing')
    expect(r.items[0].values.find((v) => v.id === 'drawn:Width')).toMatchObject({
      value: '6 mm on paper',
    })
    expect(r.items[0].values.find((v) => v.id === 'drawn:Width')?.numberMm).toBeUndefined()
  })
  it('distinguishes containing and crossing windows, with explicit exclusions', () => {
    const b = { ...base(), box: box(11, 11, 15, 15) }
    expect(inspectRegion(b).items.every((i) => i.kind === 'unknown')).toBe(true)
    const crossing = inspectRegion({ ...b, crossing: true })
    expect(crossing.items.some((i) => i.kind === 'column')).toBe(true)
    expect(
      inspectRegion({ ...b, crossing: true, excludedIds: ['tag:t'] }).items.some(
        (i) => i.id === 'tag:t',
      ),
    ).toBe(false)
  })
  it('reads a click on a linked shape, exposes uncertain tag association, and offers candidates', () => {
    const b = base()
    b.index.tagLinks.t.ambiguous = true
    const r = inspectRegion({ ...b, box: undefined, point: { x: 12, y: 14 } })
    expect(r.items[0].kind).toBe('column')
    expect(r.items[0].warnings.join()).toContain('Ambiguous')
    expect(r.items[0].candidateTags?.[0].id).toBe('t')
  })
  it('explains unrecognized empty paper without reporting the selection-window dimensions', () => {
    const r = inspectRegion({ documentId: 'd', pageId: 'p', box: box(0, 0, 10, 20) })
    expect(r.items[0].label).toBe('Unrecognized area')
    expect(r.items[0].values).toEqual([])
    expect(r.notices.join()).toContain('not indexed')
  })
  it('says a sheet still in the background index is coming, not that it is not indexed (SF-1)', () => {
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(0, 0, 10, 20),
      indexing: true,
    })
    expect(r.notices.join()).toContain('still being indexed')
    expect(r.notices.join()).not.toContain('not indexed')
  })
  it('compares equivalent numeric readings with a tolerance, while surfacing absent values', () => {
    const a = inspectRegion(base()).items[0],
      b = {
        ...a,
        values: a.values.map((v) => ({
          ...v,
          numberMm: v.numberMm == null ? undefined : v.numberMm + 1,
        })),
      }
    expect(compareInspectItems(a, b).every((r) => !r.different)).toBe(true)
    expect(compareInspectItems(a, { ...b, values: [] }).every((r) => r.different)).toBe(true)
  })
  it('refuses unsafe coordinates and caps results honestly', () => {
    expect(() => inspectRegion({ ...base(), box: box(0, 0, Infinity, 2) })).toThrow()
    const i = index()
    i.tags.push({ ...i.tags[0], entryId: 't2', text: 'C4', boxMm: box(20, 20, 22, 22) })
    const r = inspectRegion({ ...base(), index: i, maxItems: 1 })
    expect(r.items).toHaveLength(1)
    expect(r.truncated).toBe(true)
  })
  it('reads filled and paired walls through calibrated geometry', () => {
    const page = new DrawnPage()
    page.fill([
      [
        [10, 10],
        [110, 10],
        [110, 13],
        [10, 13],
      ],
    ])
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(0, 0, 150, 50),
      linework: page.linework(),
      realMmPerPaperMm: 100,
    })
    expect(
      r.items.some(
        (i) =>
          i.kind === 'wall' && i.values.some((v) => v.id === 'thickness' && v.numberMm === 300),
      ),
    ).toBe(true)
  })
  it('reads a dashed beam by its sized tag, not its edge and grid line as a wall', () => {
    // 24" wide at 1:96 (6.35 mm), on a grid line, between two columns.
    const page = new DrawnPage()
    const dashed = { dashed: true }
    page.segment(10, 46.825, 190, 46.825, dashed).segment(10, 53.175, 190, 53.175, dashed)
    page.segment(10, 50, 190, 50)
    for (const x of [20, 110])
      page.fill([
        [
          [x - 3.175, 46.825],
          [x + 3.175, 46.825],
          [x + 3.175, 53.175],
          [x - 3.175, 53.175],
        ],
      ])
    const linework = page.linework()
    const read = (text: string) =>
      inspectRegion({
        documentId: 'd',
        pageId: 'p',
        box: box(79.9, 51.4, 80.1, 51.6),
        point: { x: 80, y: 51.5 },
        linework,
        runs: [
          {
            text,
            startMm: { x: 60, y: 55 },
            endMm: { x: 72, y: 55 },
            upMm: { x: 60, y: 57 },
            boxMm: box(60, 55, 72, 57),
            endsLine: true,
          },
        ],
        realMmPerPaperMm: 96,
      }).items
    const [beam, ...others] = read('B1 24x30')
    expect(others).toEqual([])
    expect(beam.kind).toBe('beam')
    expect(beam.takeoffMark).toMatchObject({ mark: 'B1', sides: [609.6, 762] })
    const length = beam.values.find((v) => v.id === 'length')!
    expect(length.numberMm! / 96).toBeCloseTo(83.65, 1)
    // A tag whose width is not the drawing's names no beam.
    expect(read('B1 16x30').some((item) => item.kind === 'beam')).toBe(false)
  })

  it('reports a page too large to pair as a notice, not as a window to narrow', () => {
    const page = new DrawnPage()
    for (let i = 0; i <= PDF_WALL_PAIRS.inlineSegments; i++) {
      const x = (i % 200) * 2
      const y = 100 + Math.floor(i / 200) * 2
      page.segment(x, y, x + 0.5, y)
    }
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(0, 0, 5, 5),
      linework: page.linework(),
      realMmPerPaperMm: 100,
    })
    expect(r.truncated).toBe(false)
    expect(r.notices.join()).toContain('A smaller window will not change this')
  })
  it('reports linework too dense to measure as a notice, not as a window to narrow', () => {
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(0, 0, 5, 5),
      linework: { ...new DrawnPage().linework(), tooDense: true },
    })
    expect(r.truncated).toBe(false)
    expect(r.notices.join()).toContain('too dense')
  })
  it('counts the fill limit inside the window, so small fills are not lost to the page', () => {
    const page = new DrawnPage()
    const square = (x: number, y: number, side: number): [number, number][] => [
      [x, y],
      [x + side, y],
      [x + side, y + side],
      [x, y + side],
    ]
    for (let i = 0; i < INSPECT.maxGeometry + 50; i++)
      page.fill([square(200 + (i % 50) * 10, 200 + Math.floor(i / 50) * 10, 8)])
    page.fill([square(10, 10, 3)])
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(5, 5, 20, 20),
      linework: page.linework(),
      realMmPerPaperMm: 100,
    })
    expect(r.truncated).toBe(false)
    expect(r.items.filter((i) => i.label === 'Possible column')).toHaveLength(1)
  })
  it('still says to narrow the window when its own fills pass the limit', () => {
    const page = new DrawnPage()
    for (let i = 0; i < INSPECT.maxGeometry + 1; i++)
      page.fill([
        [
          [10 + (i % 50) * 5, 10 + Math.floor(i / 50) * 5],
          [13 + (i % 50) * 5, 10 + Math.floor(i / 50) * 5],
          [13 + (i % 50) * 5, 13 + Math.floor(i / 50) * 5],
          [10 + (i % 50) * 5, 13 + Math.floor(i / 50) * 5],
        ],
      ])
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(0, 0, 300, 300),
      linework: page.linework(),
      realMmPerPaperMm: 100,
    })
    expect(r.truncated).toBe(true)
  })
  it('names sheet furniture instead of an unrecognized area, and leaves its shapes out', () => {
    const page = new DrawnPage()
    page.fill([
      [
        [10, 10],
        [20, 10],
        [20, 20],
        [10, 20],
      ],
    ])
    const linework = page.linework()
    const read = (furniture?: Uint8Array) =>
      inspectRegion({
        documentId: 'd',
        pageId: 'p',
        box: box(5, 5, 25, 25),
        linework,
        realMmPerPaperMm: 100,
        ...(furniture ? { furniture } : {}),
      }).items.map((i) => i.label)
    expect(read()).toEqual(['Possible column'])
    expect(read(new Uint8Array(linework.segmentCount).fill(1))).toEqual(['Title block or seal'])
  })
  it('names dense ink under the window beside what else it reads', () => {
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(10, 10, 20, 20),
      denseInk: [{ boxMm: box(0, 0, 40, 40), segments: 30782 }],
    })
    expect(r.items[0].label).toBe('Dense graphic')
    expect(r.items[0].values[0].value).toBe('30,782')
    const away = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(100, 100, 110, 110),
      denseInk: [{ boxMm: box(0, 0, 40, 40), segments: 30782 }],
    })
    expect(away.items[0].label).toBe('Unrecognized area')
  })
  it('reads a filled wall crossing the window with its centre outside', () => {
    const page = new DrawnPage()
    page.fill([
      [
        [10, 10],
        [110, 10],
        [110, 13],
        [10, 13],
      ],
    ])
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(15, 5, 25, 20),
      crossing: true,
      linework: page.linework(),
      realMmPerPaperMm: 100,
    })
    expect(r.items.some((i) => i.label === 'Filled wall')).toBe(true)
  })
  it('applies source-specific mark corrections without changing the measured outline or hiding the original', () => {
    const b = base(),
      el = element()
    el.mark = 'C9'
    el.key = 'column|C9'
    const findings = addFindings(
      [],
      [
        {
          kind: 'correction',
          source: 'user',
          confidence: 1,
          confirmed: true,
          entry: { documentId: 'd', pageId: 'p', entryId: 't' },
          field: 'text',
          value: 'C9',
        },
      ],
    ).findings
    const c = inspectRegion({ ...b, elements: [el], findings }).items[0]
    expect(c.correction).toMatchObject({ field: 'text', evidence: { entryId: 't' } })
    expect(c.values.find((v) => v.id === 'mark')?.value).toBe('C9')
    expect(c.values.find((v) => v.id === 'original:mark')?.value).toBe('C3')
    expect(c.values.find((v) => v.id === 'drawn:Width')?.numberMm).toBe(600)
    expect(c.values.some((v) => v.source === 'schedule')).toBe(true)
  })
  it('compares an unambiguous overlapping model independently, with source evidence and a spatial-match warning', () => {
    const b = base(),
      ev = {
        documentId: 'd',
        pageId: 'p',
        boxMm: box(10, 10, 16, 16),
        label: 'Model column',
        recordId: 'model-c',
        designId: 'design',
      }
    const extra = {
      id: 'record',
      kind: 'record' as const,
      modelKind: 'column' as const,
      label: 'Model column',
      evidence: ev,
      values: [
        {
          id: 'width',
          label: 'width',
          value: '800 mm',
          numberMm: 800,
          source: 'model' as const,
          certainty: 'specified' as const,
          evidence: ev,
        },
      ],
      warnings: [],
      related: [],
    }
    const c = inspectRegion({ ...b, extraItems: [extra] }).items.find((i) => i.kind === 'column')!
    expect(c.warnings.join()).toContain('overlapping model 800 mm')
    expect(c.values.find((v) => v.source === 'model')).toMatchObject({
      numberMm: 800,
      certainty: 'inferred',
      evidence: { designId: 'design' },
    })
  })
  it('clips a crossing wall run to the window instead of reporting the entire wall length', () => {
    const page = new DrawnPage().fill([
      [
        [10, 10],
        [110, 10],
        [110, 13],
        [10, 13],
      ],
    ])
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      box: box(20, 9, 40, 14),
      crossing: true,
      linework: page.linework(),
      realMmPerPaperMm: 100,
    })
    const wall = r.items.find((i) => i.kind === 'wall')!
    expect(wall.values.find((v) => v.id === 'length')?.numberMm).toBe(2000)
    expect(r.summary.find((s) => s.kind === 'wall')?.lengthMm).toBe(2000)
  })
  it('navigates to actual schedule row cells instead of estimated equal-height rows', () => {
    const b = base(),
      el = element(),
      idx = b.index
    el.schedule = {
      documentId: 'd',
      pageId: 'p',
      tableEntryId: 'table',
      title: 'Columns',
      row: { index: 2, mark: 'C3', values: { Size: '600x600' }, widthMm: 600, depthMm: 600 },
    }
    idx.tables = [
      {
        entryId: 'table',
        pageId: 'p',
        pageNumber: 1,
        title: 'Columns',
        boxMm: box(70, 70, 150, 180),
        rows: [
          ['Mark', 'Size'],
          ['C2', '500x500'],
          ['C3', '600x600'],
        ],
        ruled: true,
        confidence: 'high',
        cells: [
          { row: 2, column: 0, text: 'C3', boxMm: box(72, 100, 78, 104) },
          { row: 2, column: 1, text: '600x600', boxMm: box(90, 99, 120, 105) },
        ],
      },
    ]
    const c = inspectRegion({ ...b, elements: [el], indexes: [idx] }).items[0]
    expect(c.values.find((v) => v.source === 'schedule')?.evidence).toMatchObject({
      rowIndex: 2,
      boxMm: box(72, 99, 120, 105),
    })
  })
  it('exposes actionable extents for an explicitly picked outline', () => {
    const r = inspectRegion({
      documentId: 'd',
      pageId: 'p',
      point: { x: 100, y: 100 },
      outline: [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 20 },
        { x: 10, y: 20 },
      ],
      linework: new DrawnPage().linework(),
      realMmPerPaperMm: 100,
    })
    expect(r.boxMm).toEqual(box(10, 10, 30, 20))
    const v = r.items
      .find((i) => i.label === 'Picked outline')
      ?.values.find((v) => v.id === 'drawn:Width')
    expect(v?.dimension).toEqual({ a: { x: 10, y: 10 }, b: { x: 30, y: 10 } })
    expect(v?.numberMm).toBe(2000)
  })
  it('opens a referenced detail only when its sheet and view number resolve explicitly', () => {
    const b = base(),
      target = index()
    target.documentId = 'detail-doc'
    target.sheets![0].pageId = 'detail-page'
    target.sheets![0].sheetNumber = 'S-5'
    target.sheets![0].views![0] = {
      ...target.sheets![0].views![0],
      number: '3',
      title: 'Column base detail',
      boxMm: box(60, 80, 90, 120),
    }
    b.index.callouts = [
      { entryId: 'ref', pageId: 'p', text: '3/S-5', sheet: 'S-5', boxMm: box(4, 4, 9, 9) },
    ]
    const result = inspectRegion({ ...b, indexes: [b.index, target] })
    expect(result.items.find((i) => i.id === 'callout:ref')?.related[0].evidence).toMatchObject({
      documentId: 'detail-doc',
      pageId: 'detail-page',
      boxMm: box(60, 80, 90, 120),
    })
  })
})
