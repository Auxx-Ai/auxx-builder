import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { MM_PER_POINT } from '../../units/paper'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory } from '../commands/test-fixtures'
import { DrawnPage, framingPlan, run } from '../drawing/test-fixtures'
import type { PdfReader } from '../../integrations/pdf/reader'
import { PDF_READ_TOOL_GROUP } from './document-read-tools'
import { createPdfDocumentReader } from './document-reader'
import { createPdfDrawingTools, marksByMark } from './drawing-tools'
import { createPdfAgentHost } from './host'

/*
 * The drawing readers (IM-6 part B) through `runAgentTool`, over synthetic text runs and linework:
 * page-1 holds a framing plan at 1/8" = 1'-0", page-2 the same grid with gridline 2 moved, plus a
 * level elevation and filled columns.
 */

const cleanups: (() => void)[] = []
let lineworkCalls: { pageId: string; paths: boolean }[] = []

function pages(): Record<string, { runs: PdfTextRun[]; linework: PageLinework }> {
  // page-1 also holds a gray column 4 × 6 mm at 2/A marked C1, and a shaft box 20 × 12 mm with an X
  // drawn thinner than its sides.
  const plan = framingPlan({
    extra: (page, runs) => {
      page.fill(
        [
          [
            [98, 147],
            [102, 147],
            [102, 153],
            [98, 153],
          ],
        ],
        '#c0c0c0',
      )
      runs.push(run('C1', 103, 154, 2))
      const box = { widthMm: 0.34 }
      page.segment(120, 160, 140, 160, box)
      page.segment(140, 160, 140, 172, { widthMm: 0.5 })
      page.segment(140, 172, 120, 172, box)
      page.segment(120, 172, 120, 160, box)
      page.segment(120, 160, 140, 172, { widthMm: 0.17 })
      page.segment(120, 172, 140, 160, { widthMm: 0.17 })
    },
  })
  // page-2: gridline 2 drawn 2 mm (192 mm real) to the right, levels and two columns.
  const moved = new DrawnPage()
  const runs: PdfTextRun[] = []
  for (const [name, x] of [
    ['1', 50],
    ['2', 102],
    ['3', 160],
  ] as const) {
    moved.circle(x, 200, 4).segment(x, 196, x, 40)
    runs.push(run(name, x - 0.75, 199.1))
  }
  for (const [name, text, y] of [
    ['LEVEL 1', `0' - 0"`, 20],
    ['LEVEL 2', `12' - 0"`, 20 + 3657.6 / 96],
  ] as const) {
    moved.segment(20, y, 150, y).circle(153, y, 2)
    runs.push(run(name, 158, y + 0.5), run(text, 158, y - 3))
  }
  moved.fill(
    [
      [
        [60, 60],
        [64, 60],
        [64, 66],
        [60, 66],
      ],
    ],
    '#c0c0c0',
  )
  moved.fill(
    [
      [
        [70, 60],
        [74, 60],
        [74, 66],
        [70, 66],
      ],
    ],
    '#c0c0c0',
  )
  return {
    'page-1': { runs: plan.runs, linework: plan.linework },
    'page-2': { runs, linework: moved.linework() },
  }
}

beforeEach(() => {
  const history = new PdfHistory(markupHistory().document)
  const data = pages()
  lineworkCalls = []
  const host = createPdfAgentHost({
    document: () => history.document,
    history: () => history,
    busy: () => null,
    activeTool: () => null,
    run: (mutate, options) => runPdfCommand(history, mutate, options),
    undo: () => !!history.undo(),
    redo: () => !!history.redo(),
    selection: () => [],
    select: () => {},
    activePageId: () => 'page-1',
    author: () => 'Agent Ann',
    pageText: async (pageId) => ({ pageIndex: 0, runs: data[pageId].runs }),
    renderPage: async () => ({ png: new Uint8Array(), width: 1, height: 1 }),
    // The open PDF's reader: page-1 is source page 0, page-2 source page 1.
    reader: async () =>
      ({
        async linework(index: number, _signal?: AbortSignal, options?: { paths?: boolean }) {
          const pageId = `page-${index + 1}`
          lineworkCalls.push({ pageId, paths: !!options?.paths })
          return data[pageId].linework
        },
      }) as unknown as PdfReader,
  })
  // The background reader over an empty library: the PDF on screen is read through its host.
  const reader = createPdfDocumentReader({
    library: { entries: async () => [], readPdf: async () => null, bytes: async () => null },
    openPdfs: () => null,
  })
  cleanups.push(() => reader.dispose())
  cleanups.push(registerAgentTools(PDF_READ_TOOL_GROUP, createPdfDrawingTools(reader)))
  cleanups.push(registerAgentHost(host))
})
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

async function call<T = Record<string, unknown>>(name: string, input?: unknown): Promise<T> {
  const result = await runAgentTool(name, input)
  if (!result.ok) throw new Error(`${name} refused: ${result.reason}`)
  return result.value as T
}

const refusal = async (name: string, input?: unknown): Promise<string> => {
  const result = await runAgentTool(name, input)
  if (result.ok) throw new Error(`${name} was not refused`)
  return result.reason
}

const pt = (mm: number) => Math.round((mm / MM_PER_POINT) * 100) / 100

interface Gridline {
  name: string
  start: { x: number; y: number }
  end: { x: number; y: number }
  bubbles: string
  confidence: string
  evidence: { label: string; bubbles: { x: number; y: number }[] }
}

describe('read_grids', () => {
  it('gives create_gridline-ready lines in real mm from the first crossing, with evidence', async () => {
    const result = await call<{
      scale: unknown
      origin: { grids: string[]; at: { x: number; y: number } }
      gridlines: Gridline[]
      families: {
        names: string[]
        spacings: { from: string; spacing: number; dimension: { text: string }; agrees: boolean }[]
      }[]
      skipped: { reason: string }[]
    }>('read_grids', { scale: `1/8" = 1'-0"` })
    expect(result.scale).toMatchObject({ ratio: 96, source: 'input', agree: true })
    expect(result.origin).toEqual({ grids: ['1', 'A'], at: { x: pt(50), y: pt(150) } })
    const two = result.gridlines.find((g) => g.name === '2')!
    expect(two).toMatchObject({
      start: { x: 4800, y: -10560 },
      end: { x: 4800, y: 4416 },
      bubbles: 'end',
      confidence: 'high',
    })
    expect(two.evidence.bubbles).toEqual([{ x: pt(100), y: pt(200) }])
    expect(result.families[0].spacings[0]).toMatchObject({
      from: '1',
      spacing: 4800,
      dimension: { text: `15' - 9"` },
      agrees: true,
    })
    expect(result.skipped.map((s) => s.reason).sort()).toEqual([
      'more than one line of text',
      'view title',
    ])
  })

  it('infers the scale from the dimensions, limits to a region, and refuses unknown origins', async () => {
    const inferred = await call<{
      scale: { ratio: number; source: string }
      gridlines: Gridline[]
    }>('read_grids', {})
    expect(inferred.scale).toMatchObject({ ratio: 96, source: 'dimensions' })
    const region = await call<{ gridlines: Gridline[] }>('read_grids', {
      region: { min: { x: pt(40), y: pt(30) }, max: { x: pt(120), y: pt(210) } },
      scale: 96,
    })
    expect(region.gridlines.map((g) => g.name).sort()).toEqual(['1', '2'])
    // C5: the box shape answers give is taken as input too.
    const rect = await call<{ gridlines: Gridline[] }>('read_grids', {
      region: { x: pt(40), y: pt(30), width: pt(80), height: pt(180) },
      scale: 96,
    })
    expect(rect.gridlines.map((g) => g.name).sort()).toEqual(['1', '2'])
    expect(await refusal('read_grids', { origin: ['1', 'Q'] })).toMatch(
      /1 and Q were not both read/,
    )
    expect(await refusal('read_grids', { scale: 'big' })).toMatch(/"big" is no scale/)
  })

  it('reads a view at its own scale and rotation', async () => {
    const result = await call<{ scale: { source: string }; gridlines: Gridline[] }>('read_grids', {
      view: {
        box: { min: { x: 0, y: 0 }, max: { x: pt(200), y: pt(210) } },
        scale: 96,
        rotation: 90,
      },
    })
    expect(result.scale.source).toBe('view')
    // Turned 90°: real x runs up the page, so gridline 2 (right of 1) is at real y -4800.
    expect(result.gridlines.find((g) => g.name === '2')!.start.y).toBe(-4800)
  })

  it('reads the PDF on screen by its id or a page number, and names a missing PDF or page', async () => {
    expect(await call('read_grids', { documentId: 'doc-1' })).toBeTruthy()
    expect(await call('read_grids', { page: 1 })).toMatchObject({ pageId: 'page-1' })
    expect(await refusal('read_grids', { documentId: 'other' })).toMatch(/no PDF "other"/)
    expect(await refusal('read_grids', { page: 'nope' })).toMatch(/no page or sheet "nope"/)
  })
})

describe('read_dimensions, read_levels, get_page_geometry and compare_grids', () => {
  it('reads dimensions with witness points, notes kept and flagged (C3) unless asked', async () => {
    const result = await call<{
      total: number
      leftOut: number
      needsReview: number
      dimensions: {
        text: string
        value: number
        witness: { x: number; y: number }[]
        measured: number
        confidence: string
        reasons: string[]
      }[]
    }>('read_dimensions', { scale: 96, minConfidence: 'medium' })
    expect(result.dimensions.map((d) => d.text)).toEqual([`15' - 9"`, `18' - 11"`, `15' - 9"`])
    expect(result.dimensions[0]).toMatchObject({
      value: 4800.6,
      witness: [
        { x: pt(50), y: pt(185) },
        { x: pt(100), y: pt(185) },
      ],
      measured: 4800,
      confidence: 'high',
    })
    expect(result.dimensions[0].reasons).toEqual([])
    expect(result.leftOut).toBe(1)
    expect(result.needsReview).toBe(1)
    // By default every reading is listed, the low one flagged with its reasons.
    const all = await call<{
      leftOut: number
      needsReview: number
      dimensions: { confidence: string; reasons: string[] }[]
    }>('read_dimensions', { scale: 96 })
    expect(all.dimensions).toHaveLength(4)
    expect(all.leftOut).toBe(0)
    expect(all.needsReview).toBe(1)
    const low = all.dimensions.find((d) => d.confidence === 'low')!
    expect(low.reasons.length).toBeGreaterThan(0)
    // AT2: the deprecated includeLow still works one release.
    const old = await call<{ leftOut: number }>('read_dimensions', { scale: 96, includeLow: false })
    expect(old.leftOut).toBe(1)
    const withLow = await call<{ dimensions: unknown[] }>('read_dimensions', {
      scale: 96,
      includeLow: true,
    })
    expect(withLow.dimensions).toHaveLength(4)
    // As every old input name: the same meaning beside minConfidence is taken, another refused.
    const same = await call<{ leftOut: number; notes: string[] }>('read_dimensions', {
      scale: 96,
      includeLow: false,
      minConfidence: 'medium',
    })
    expect(same.leftOut).toBe(1)
    expect(same.notes.some((note) => /includeLow is deprecated/.test(note))).toBe(true)
    expect(
      await refusal('read_dimensions', { scale: 96, includeLow: false, minConfidence: 'high' }),
    ).toMatch(/"includeLow" is the old name of "minConfidence"/)
  })

  it('reads levels ready for create_level', async () => {
    const result = await call<{
      levels: { name: string; elevation: number }[]
      readings: { text: string; symbol: boolean; confidence: string }[]
    }>('read_levels', { page: 'page-2', scale: 96 })
    expect(result.levels).toEqual([
      { name: 'LEVEL 1', elevation: 0, readCount: 1 },
      { name: 'LEVEL 2', elevation: 3658, readCount: 1 },
    ])
    expect(result.readings[1]).toMatchObject({ text: `LEVEL 2 / 12' - 0"`, symbol: true })
  })

  it('reads filled shapes with real sizes, asking the reader for painted paths', async () => {
    // (limit given: the shapes themselves)
    const result = await call<{
      fills: {
        fill: string
        count: number
        shapes: { rectangle: { width: number; length: number; rotationDeg: number } }[]
      }[]
    }>('get_page_geometry', { page: 'page-2', scale: 96, group: 'fill', limit: 15 })
    expect(result.fills[0]).toMatchObject({ fill: '#c0c0c0', count: 2 })
    expect(result.fills[0].shapes[0].rectangle).toMatchObject({ width: 384, length: 576 })
    // The long side runs north, 90°, not 0° as a turn modulo 90° read it.
    expect(result.fills[0].shapes.map((s) => s.rectangle.rotationDeg)).toEqual([90, 90])
    expect(lineworkCalls.at(-1)).toEqual({ pageId: 'page-2', paths: true })
  })

  it('get_page_geometry: limits and offsets per list, the lists cut named, 200 per list (IL-88)', async () => {
    type Cut = { list: string; shown: number; total: number; nextOffset: number }
    const first = await call<{
      fills: { shapes: unknown[] }[]
      cut: Cut[]
      more: string
      truncated: boolean
    }>('get_page_geometry', { page: 'page-2', scale: 96, limits: { shapes: 1 } })
    expect(first.fills[0].shapes).toHaveLength(1)
    expect(first.cut).toEqual([expect.objectContaining({ list: 'shapes', shown: 1, total: 2 })])
    expect(first.truncated).toBe(true)
    expect(first.more).toMatch(/shapes \(1 of 2, cut in 1 fill\)/)
    expect(first.more).toMatch(/offsets \{ shapes: 1 \}/)
    const rest = await call<{ fills: { shapes: unknown[] }[]; cut?: Cut[] }>('get_page_geometry', {
      page: 'page-2',
      scale: 96,
      limits: { shapes: 1 },
      offsets: { shapes: 1 },
    })
    expect(rest.fills[0].shapes).toHaveLength(1)
    expect(rest.cut).toBeUndefined()
    const capped = await call<{ capped: string; cut?: Cut[] }>('get_page_geometry', {
      page: 'page-2',
      scale: 96,
      limit: 500,
      limits: { openings: 300 },
    })
    expect(capped.capped).toMatch(/limit 500, limits.openings 300 are above 200/)
    expect(capped.cut).toBeUndefined()
  })

  it('compares the grids of two pages on their shared names', async () => {
    const result = await call<{
      shared: string[]
      differing: { from: string; to: string; difference: number }[]
      partial: { name: string }[]
    }>('compare_grids', {
      pages: [
        { page: 'page-1', scale: 96 },
        { page: 'page-2', scale: 96 },
      ],
    })
    expect(result.shared).toEqual(['1', '2', '3'])
    expect(result.differing).toEqual([
      expect.objectContaining({ from: '1', to: '2', difference: 192 }),
      expect.objectContaining({ from: '2', to: '3', difference: 192 }),
    ])
    expect(result.partial.map((p) => p.name)).toEqual(['A', 'B'])
    // Page-2 holds one family only, so no crossings to fit on.
    expect((result as unknown as { transforms: unknown[] }).transforms).toEqual([
      { from: 'page-2', to: 'page-1', transform: null },
    ])
  })

  it('takes bare pages beside page objects and names each page as asked (acceptance run)', async () => {
    const result = await runAgentTool('compare_grids', {
      pages: ['page-1', { page: 'page-2', scale: 96 }],
    })
    expect(result).toMatchObject({
      ok: true,
      value: {
        pages: [{ page: 'page-1', pageId: 'page-1' }, { page: 'page-2' }],
        shared: ['1', '2', '3'],
      },
    })
  })
})

describe('geometry in the grid frame, openings, marks and dimensioned grids (IL-46 to IL-58)', () => {
  interface Placed {
    centre: { x: number; y: number }
    rectangle: { width: number; length: number }
  }

  it('get_page_geometry: a summary of fills and openings by default (IL-46)', async () => {
    const result = await call<{
      summary: boolean
      units: string
      fills: { fill: string; count: number; sizes: { size: string; count: number }[] }[]
      hatches: number
      lineStyles?: unknown
      outlines?: unknown
      openings: Placed[]
      note: string
    }>('get_page_geometry', { scale: 96 })
    expect(result).toMatchObject({ summary: true, units: 'pt', hatches: 0 })
    expect(result.fills).toEqual([
      {
        fill: '#c0c0c0',
        count: 1,
        totalArea: 384 * 576,
        sizes: [{ size: '384 x 576 mm', count: 1 }],
      },
    ])
    expect(result.lineStyles).toBeUndefined()
    expect(result.outlines).toBeUndefined()
    expect(result.openings).toHaveLength(1)
    expect(result.openings[0].rectangle).toMatchObject({ width: 1152, length: 1920 })
    expect(result.note).toMatch(/Give "limit"/)
  })

  it('get_page_geometry: points in the frame of read_grids from a named crossing (IL-46, IL-47)', async () => {
    const result = await call<{
      units: string
      origin: { grids: string[] }
      fills: { shapes: (Placed & { points: { x: number; y: number }[] })[] }[]
      openings: (Placed & { outline: { x: number; y: number }[] })[]
      lineStyles: { lines: { from: { x: number; y: number } }[] }[]
    }>('get_page_geometry', { scale: 96, origin: ['1', 'A'], group: 'all', limit: 20 })
    expect(result.units).toBe('mm')
    expect(result.origin.grids).toEqual(['1', 'A'])
    // The column sits on 2/A: 4800 mm east of 1/A, as read_grids puts gridline 2.
    const column = result.fills[0].shapes[0]
    expect(column.centre).toEqual({ x: 4800, y: 0 })
    expect(column.points).toContainEqual({ x: 4608, y: -288 })
    const grids = await call<{ gridlines: Gridline[] }>('read_grids', {
      scale: 96,
      origin: ['1', 'A'],
    })
    expect(grids.gridlines.find((g) => g.name === '2')!.start.x).toBe(column.centre.x)
    // The shaft box, its X thinner than its sides: an opening in the same frame.
    expect(result.openings[0].centre).toEqual({ x: 7680, y: 1536 })
    expect(result.openings[0].outline).toContainEqual({ x: 6720, y: 960 })
    expect(await refusal('get_page_geometry', { origin: ['1', 'Q'] })).toMatch(
      /1 and Q were not both read/,
    )
  })

  it('read_grids snaps spacings to the dimension strings that agree (IL-58)', async () => {
    const result = await call<{
      gridlines: (Gridline & { moved?: { x: number; y: number } })[]
      families: {
        spacings: { from: string; spacing: number; measured: number; snapped: boolean }[]
      }[]
    }>('read_grids', { scale: 96, snap: 'dimensions' })
    // 1-2 measured 4800 against 15'-9" = 4800.6; 2-3 5760 against 18'-11" = 5765.8.
    expect(result.families[0].spacings).toEqual([
      expect.objectContaining({ from: '1', spacing: 4800.6, measured: 4800, snapped: true }),
      expect.objectContaining({ from: '2', spacing: 5765.8, measured: 5760, snapped: true }),
    ])
    const byName = new Map(result.gridlines.map((g) => [g.name, g]))
    expect(byName.get('1')!.moved).toBeUndefined()
    expect(byName.get('2')).toMatchObject({ start: { x: 4800.6 }, moved: { x: 0.6, y: 0 } })
    expect(byName.get('3')!.start.x).toBe(10566.4)
    const tight = await call<{ families: { spacings: { snapped: boolean }[] }[] }>('read_grids', {
      scale: 96,
      snap: 'dimensions',
      snapTolerance: 1,
    })
    expect(tight.families[0].spacings.map((s) => s.snapped)).toEqual([true, false])
    expect(await refusal('read_grids', { page: 'page-2', snap: 'dimensions' })).toMatch(
      /needs a scale/,
    )
  })

  it('locate_marks ties marks to their grid crossings in the read_grids frame (IL-48)', async () => {
    const result = await call<{
      units: string
      marks: {
        mark: string
        at: { x: number; y: number }
        crossing: { grids: string[]; at: { x: number; y: number } }
        offset: { x: number; y: number }
      }[]
      byMark: Record<string, string[]>
    }>('locate_marks', { scale: 96, pattern: 'C\\d+', origin: ['1', 'A'] })
    expect(result.units).toBe('mm')
    expect(result.marks).toHaveLength(1)
    expect(result.marks[0]).toMatchObject({
      mark: 'C1',
      crossing: { grids: ['2', 'A'], at: { x: 4800, y: 0 } },
    })
    expect(result.marks[0].offset.x).toBeGreaterThan(0)
    expect(result.byMark).toEqual({ C1: ['2/A'] })
    expect(await refusal('locate_marks', { pattern: 'C(' })).toMatch(/no regular expression/)
  })

  it('locate_marks { byMark: true } counts each mark instead of listing every location (RY18)', async () => {
    const result = await call<Record<string, unknown>>('locate_marks', {
      scale: 96,
      pattern: 'C\\d+',
      origin: ['1', 'A'],
      byMark: true,
    })
    expect(result).toMatchObject({ units: 'mm', total: 1, needsReview: 0 })
    expect(result.marks).toEqual([{ mark: 'C1', count: 1, crossings: ['2/A'] }])
    expect(result).not.toHaveProperty('byMark')
    const fills = await call<Record<string, unknown>>('locate_marks', {
      scale: 96,
      pattern: 'C\\d+',
      origin: ['1', 'A'],
      attach: 'fills',
      byMark: true,
    })
    expect(fills.unclaimed).toBe(0)
  })

  it('locate_marks byMark rows keep the ambiguous crossings with alsoNear (RY7, RY18)', () => {
    const crossing = (a: string, b: string) => ({
      grids: [a, b] as [string, string],
      point: { x: 0, y: 0 },
      distanceMm: 1,
    })
    const rows = marksByMark(
      [
        {
          text: 'f8',
          crossing: crossing('14', 'C'),
          ambiguous: true,
          alsoNear: crossing('15', 'C'),
        },
        { text: 'F8', crossing: crossing('3', 'A'), ambiguous: false },
        { text: 'F9', crossing: null, ambiguous: false },
      ],
      ['medium', 'high', 'low'],
    )
    expect(rows).toEqual([
      {
        mark: 'F8',
        count: 2,
        crossings: ['14/C', '3/A'],
        ambiguous: [{ crossing: '14/C', alsoNear: '15/C' }],
      },
      { mark: 'F9', count: 1, crossings: [], needsReview: 1 },
    ])
  })

  it('read_spot_elevations reads elevations with their targets (IL-69)', async () => {
    const result = await call<{ spots: unknown[]; steps: unknown[] }>('read_spot_elevations', {
      page: 2,
    })
    // page-2 has level tags whose elevations are unsigned and unprefixed: no spot elevations.
    expect(result.spots).toEqual([])
    expect(result.steps).toEqual([])
  })

  it('locate_marks { attach: "fills" } ties each mark to the shape it tags (IL-67)', async () => {
    const result = await call<{
      marks: {
        mark: string
        symbol: string
        shape: { fill: string; width: number; length: number; distance: number } | null
      }[]
      unclaimed: unknown[]
    }>('locate_marks', { scale: 96, pattern: 'C\\d+', origin: ['1', 'A'], attach: 'fills' })
    expect(result.marks[0]).toMatchObject({
      mark: 'C1',
      symbol: 'none',
      shape: { fill: '#c0c0c0', width: 384, length: 576 },
    })
    expect(result.marks[0].shape!.distance).toBeGreaterThan(0)
    expect(result.unclaimed).toEqual([])
    expect(lineworkCalls.some((call) => call.paths)).toBe(true)
  })
})
