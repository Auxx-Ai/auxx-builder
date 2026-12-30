import { describe, expect, it } from 'vitest'
import { advanceCandidateCycle, EMPTY_CANDIDATE_CYCLE } from '../../editor/snap/cycling'
import { DEFAULT_SNAP_SETTINGS, writeSnapSettings } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import {
  markupHistory,
  testLine,
  testMarkup,
  testNote,
  testRectangle,
  testTextBox,
} from '../commands/test-fixtures'
import { defaultLineEnds, type PdfMarkup } from '../model/markup'
import { PDF_EDIT_SNAP } from '../../config/pdf-policy'
import { memoryMarkupStyleDefaults, pagePointer, type PdfToolContext } from '../tools/common'
import { analyzeLinework } from '../../integrations/pdf/linework-analysis'
import {
  createLineworkCache,
  createLineworkIndex,
  LINEWORK_CURVE,
  LINEWORK_END_VERTEX,
  LINEWORK_HATCH,
  LINEWORK_START_VERTEX,
  type LineworkArc,
  type LineworkIndex,
  type LineworkState,
  type PageLinework,
  noJoinedLines,
  PDF_LINEWORK_TOO_DENSE_MESSAGE,
} from '../view/linework-cache'
import { pageToStack, stackPages } from '../view/page-layout'
import {
  capMovingPoints,
  createPdfPointSnap,
  lineworkSnapContent,
  markupSnapPoints,
  markupTargetSink,
  pdfOwnSnapPoints,
  pdfSnapMovingPoints,
  pressedMovingPoints,
  PDF_SNAP_PREFERENCE_KEY,
  pdfGestureSnapSettings,
  pdfPageSourceIndex,
  pdfPickReference,
  type PdfSnapContent,
  pdfSnapCandidates,
  pdfSnapPoint,
  type PdfSnapQuery,
  pdfSnapRay,
  readPdfSnapPreference,
  writePdfSnapPreference,
  DEFAULT_PDF_LINEWORK_SNAP_OPTIONS,
  PDF_LINEWORK_SNAP_PREFERENCE_KEY,
  pdfLineworkSnapChoices,
  pdfLineworkSnapSwitches,
  readPdfLineworkSnapPreference,
  writePdfLineworkSnapPreference,
} from './index'
import { hiddenMaskOf } from '../../integrations/pdf/hidden-ops'
import { createPdfLinePickCycle, pdfLinePicksAt } from '../edit/line-pick'
import { alignDimensionLine } from '../tools/measure/dimension/align'
import { pdfPickFixedLines } from './provider'
import { SNAP_CLASS } from './snap-class'
import { pdfSnapPreferenceFromText } from './settings'
import { PREFERENCES_STORAGE_KEY } from '../../shell/preferences'
import { snapClassesRequestOf } from './content'

// ── Fixtures ─────────────────────────────────────────────────────────────────────────────────

interface FixtureSegment {
  a: Point2
  b: Point2
  flags?: number
  arc?: number
  group?: number
}

const BOTH = LINEWORK_START_VERTEX | LINEWORK_END_VERTEX

/** A page's linework from plain segments and arcs (page index 0). */
function linework(
  segments: FixtureSegment[],
  arcs: LineworkArc[] = [],
  groups: PageLinework['groups'] = [],
): PageLinework {
  const n = segments.length
  const coords = new Float64Array(4 * n)
  const segmentGroups = new Int32Array(n)
  const segmentArcs = new Int32Array(n)
  const segmentFlags = new Uint8Array(n)
  segments.forEach((s, i) => {
    coords.set([s.a.x, s.a.y, s.b.x, s.b.y], 4 * i)
    segmentGroups[i] = s.group ?? -1
    segmentArcs[i] = s.arc ?? -1
    segmentFlags[i] = s.flags ?? BOTH
  })
  return {
    pageIndex: 0,
    segmentCount: n,
    coords,
    segmentGroups,
    segmentArcs,
    segmentFlags,
    arcs,
    groups,
    ...noJoinedLines(n),
    tooDense: false,
  }
}

/** A circle flattened into `pieces` segments, recognized as arc `arcIndex`. */
function circle(
  center: Point2,
  radiusMm: number,
  startAngle: number,
  firstSegment: number,
  arcIndex = 0,
  pieces = 32,
): { segments: FixtureSegment[]; arc: LineworkArc } {
  const at = (k: number) => {
    const angle = startAngle + (k / pieces) * 2 * Math.PI
    return { x: center.x + radiusMm * Math.cos(angle), y: center.y + radiusMm * Math.sin(angle) }
  }
  const segments: FixtureSegment[] = []
  for (let k = 0; k < pieces; k++)
    segments.push({
      a: at(k),
      b: at(k + 1),
      arc: arcIndex,
      flags:
        LINEWORK_CURVE |
        (k === 0 ? LINEWORK_START_VERTEX : 0) |
        (k === pieces - 1 ? LINEWORK_END_VERTEX : 0),
    })
  return {
    segments,
    arc: {
      center,
      radiusMm,
      startAngle,
      sweep: 2 * Math.PI,
      group: -1,
      firstSegment,
      segmentCount: pieces,
    },
  }
}

/** The drawing: a horizontal line, a vertical line crossing it, and a circle. */
function drawing(): LineworkIndex {
  const ring = circle({ x: 100, y: 100 }, 20, Math.PI / 4, 2)
  return createLineworkIndex(
    linework(
      [
        { a: { x: 0, y: 0 }, b: { x: 50, y: 0 } },
        { a: { x: 30, y: -10 }, b: { x: 30, y: 30 } },
        ...ring.segments,
      ],
      [ring.arc],
    ),
    () => undefined,
  )
}

const ready = (index: LineworkIndex): PdfSnapContent => ({
  linework: (): LineworkState => ({ status: 'ready', index }),
})

/** A query on page-1 at 0.1 mm per pixel (snap radius 0.8 mm), no markups. */
function query(point: Point2, content?: PdfSnapContent, extra: Partial<PdfSnapQuery> = {}) {
  return {
    document: markupHistory().document,
    pageId: 'page-1',
    point,
    mmPerPixel: 0.1,
    ...(content ? { content } : {}),
    ...extra,
  }
}

const close = (a: Point2, b: Point2) => {
  expect(a.x).toBeCloseTo(b.x, 6)
  expect(a.y).toBeCloseTo(b.y, 6)
}

// ── Snap modes on linework ───────────────────────────────────────────────────────────────────

describe('PDF snap provider: snap modes on linework', () => {
  const content = ready(drawing())

  it('Endpoint', () => {
    const result = pdfSnapPoint(query({ x: 50.3, y: 0.2 }, content))
    expect(result.glyph).toBe('endpoint')
    expect(result.label).toBe('Endpoint')
    close(result.point, { x: 50, y: 0 })
  })

  it('Midpoint, with its segment as the reference', () => {
    const result = pdfSnapPoint(query({ x: 25.2, y: 0.3 }, content))
    expect(result.glyph).toBe('midpoint')
    close(result.point, { x: 25, y: 0 })
    expect(result.reference).toMatchObject({ kind: 'segment', source: 'linework', id: 'lw0:s0' })
  })

  it('Intersection', () => {
    const result = pdfSnapPoint(query({ x: 30.3, y: 0.3 }, content))
    expect(result.glyph).toBe('intersection')
    close(result.point, { x: 30, y: 0 })
  })

  it('Nearest', () => {
    const result = pdfSnapPoint(query({ x: 10, y: 0.4 }, content))
    expect(result.glyph).toBe('nearest')
    close(result.point, { x: 10, y: 0 })
    expect(result.reference?.kind).toBe('segment')
  })

  it('Perpendicular from the drawing start', () => {
    const result = pdfSnapPoint(query({ x: 10.3, y: 0.4 }, content, { from: { x: 10, y: 20 } }))
    expect(result.glyph).toBe('perpendicular')
    close(result.point, { x: 10, y: 0 })
    expect(result.reference).toMatchObject({ kind: 'segment', id: 'lw0:s0' })
  })

  it('Center of a recognized arc, away from the arc', () => {
    const result = pdfSnapPoint(query({ x: 100.3, y: 100.2 }, content))
    expect(result.glyph).toBe('center')
    close(result.point, { x: 100, y: 100 })
    expect(result.reference).toMatchObject({ kind: 'arc', radiusMm: 20, id: 'lw0:a0' })
  })

  it('Quadrant', () => {
    const result = pdfSnapPoint(query({ x: 120.2, y: 100.3 }, content))
    expect(result.glyph).toBe('quadrant')
    close(result.point, { x: 120, y: 100 })
  })

  it('Tangent from the drawing start', () => {
    const from = { x: 100, y: 160 }
    const angle = Math.PI / 2 - Math.acos(20 / 60)
    const tangent = { x: 100 + 20 * Math.cos(angle), y: 100 + 20 * Math.sin(angle) }
    const result = pdfSnapPoint(
      query({ x: tangent.x + 0.3, y: tangent.y + 0.2 }, content, { from }),
    )
    expect(result.glyph).toBe('tangent')
    close(result.point, tangent)
    expect(result.reference?.kind).toBe('arc')
  })

  it('switches a mode off through the settings', () => {
    const settings = {
      ...DEFAULT_SNAP_SETTINGS,
      kinds: { ...DEFAULT_SNAP_SETTINGS.kinds, endpoint: false },
    }
    const result = pdfSnapPoint(query({ x: 50.3, y: 0.2 }, content), { settings })
    expect(result.glyph).toBe('nearest')
    expect(pdfSnapPoint(query({ x: 50.3, y: 0.2 }, content), { free: true }).glyph).toBeNull()
  })

  it('takes only the segments near the cursor', () => {
    const many: FixtureSegment[] = []
    for (let i = 0; i < 10_000; i++)
      many.push({ a: { x: i * 0.02, y: 0 }, b: { x: i * 0.02, y: 200 } })
    const index = createLineworkIndex(linework(many), () => undefined)
    const result = pdfSnapPoint(query({ x: 100.005, y: 50 }, ready(index)))
    expect(result.targets.segments.length).toBeLessThanOrEqual(64)
    expect(result.glyph).toBe('nearest')
  })
})

// ── Joined dashed lines and hatching ─────────────────────────────────────────────────

/** A segment with its path and style, for `analyzed`. */
interface AnalyzedSegment extends FixtureSegment {
  path: number
  style: number
}

/**
 * A page read as the reader would: joined lines and hatch from `analyzeLinework` over segments with
 * their paths and styles (one clip, nothing filled).
 */
function analyzed(segments: AnalyzedSegment[]): PageLinework {
  const page = linework(segments)
  const pathCount = Math.max(...segments.map((s) => s.path)) + 1
  const pathStyles = new Int32Array(pathCount)
  for (const s of segments) pathStyles[s.path] = s.style
  const result = analyzeLinework({
    segmentCount: page.segmentCount,
    coords: page.coords,
    segmentGroups: page.segmentGroups,
    segmentFlags: page.segmentFlags,
    segmentPaths: Int32Array.from(segments.map((s) => s.path)),
    pathStyles,
    pathClips: new Int32Array(pathCount),
    pathFlags: new Uint8Array(pathCount),
  })
  return {
    ...page,
    lineCount: result.lineCount,
    lines: result.lines,
    lineGroups: result.lineGroups,
    lineFlags: result.lineFlags,
    segmentLines: result.segmentLines,
  }
}

/**
 * Two dash-dot gridlines, x = 50 and y = 38 (dashes of 4 mm, gaps of 2 mm, from 3 to 97, each dash
 * its own path), crossing at (50, 38) inside a gap of both; an outlined region 100 to 140 by 0 to
 * 40 (its sides apart) with vertical hatching every 2 mm (one path, another style), x = 101 to 139
 * from y = 1 to 39.
 */
function gridAndHatch(): PageLinework {
  const segments: AnalyzedSegment[] = []
  let path = 0
  for (let k = 0; k < 16; k++)
    segments.push({
      a: { x: 50, y: 6 * k + 3 },
      b: { x: 50, y: 6 * k + 7 },
      path: path++,
      style: 0,
    })
  for (let k = 0; k < 16; k++)
    segments.push({
      a: { x: 6 * k + 3, y: 38 },
      b: { x: 6 * k + 7, y: 38 },
      path: path++,
      style: 0,
    })
  const corners = [
    { x: 100, y: 0 },
    { x: 140, y: 0 },
    { x: 140, y: 40 },
    { x: 100, y: 40 },
  ]
  for (let i = 0; i < 4; i++)
    segments.push({ a: corners[i], b: corners[(i + 1) % 4], path: path++, style: 2 })
  const hatchPath = path++
  for (let x = 101; x < 140; x += 2)
    segments.push({ a: { x, y: 1 }, b: { x, y: 39 }, path: hatchPath, style: 1 })
  return analyzed(segments)
}

const options =
  (joinDashed: boolean, snapHatching: boolean): PdfSnapContent['lineworkOptions'] =>
  () => ({ joinDashed, snapHatching, snapToAnnotation: 'by-zoom' })

/** Content over a cache of `page`, with the snap menu's two switches. */
async function cached(page: PageLinework, joinDashed = true, snapHatching = false) {
  const cache = createLineworkCache({ read: async () => page })
  await cache.load(0)
  const document = markupHistory().document
  return lineworkSnapContent(cache, {
    pageIndex: (pageId) => pdfPageSourceIndex(document, pageId),
    lineworkOptions: options(joinDashed, snapHatching),
  })
}

describe('PDF snap provider: joined dashed lines and hatching (LWS-4)', () => {
  const page = gridAndHatch()

  it('reads the fixture as two joined gridlines and one hatch family', () => {
    expect(page.lineCount).toBe(2)
    expect([...page.segmentLines.subarray(0, 32)].every((l) => l >= 0)).toBe(true)
    const hatch = [...page.segmentFlags].filter((f) => f & LINEWORK_HATCH).length
    expect(hatch).toBe(20)
  })

  it('snaps the crossing of two dashed gridlines inside a gap', async () => {
    const result = pdfSnapPoint(query({ x: 50.3, y: 38.2 }, await cached(page)))
    expect(result.glyph).toBe('intersection')
    close(result.point, { x: 50, y: 38 })
    const apart = pdfSnapPoint(query({ x: 50.3, y: 38.2 }, await cached(page, false)))
    expect(apart.glyph).not.toBe('intersection')
  })

  it('offers the whole line: its midpoint, its ends, no inner dash ends', async () => {
    const content = await cached(page)
    const mid = pdfSnapPoint(query({ x: 50.2, y: 50.3 }, content))
    expect(mid.glyph).toBe('midpoint')
    close(mid.point, { x: 50, y: 50 })
    expect(mid.reference).toMatchObject({ kind: 'segment', source: 'linework' })
    expect(mid.reference?.id).toMatch(/^lw0:l\d+$/)
    const ends =
      mid.reference?.kind === 'segment' ? [mid.reference.start.y, mid.reference.end.y] : []
    expect(ends.sort((a, b) => a - b)).toEqual([3, 97])
    expect(pdfSnapPoint(query({ x: 50.2, y: 97.1 }, content)).glyph).toBe('endpoint')
    // The end of a dash inside the line (y = 25) is no endpoint; with joining off it is.
    const inner = pdfSnapPoint(query({ x: 50.2, y: 25.1 }, content))
    expect(inner.glyph).toBe('nearest')
    close(inner.point, { x: 50, y: 25.1 })
    const off = pdfSnapPoint(query({ x: 50.2, y: 25.1 }, await cached(page, false)))
    expect(off.glyph).toBe('endpoint')
    close(off.point, { x: 50, y: 25 })
    expect(off.targets.segments.every((t) => !/^lw0:l/.test(t.key))).toBe(true)
  })

  it('counts joined lines, not dashes, toward the cap', async () => {
    const result = pdfSnapPoint(query({ x: 50.3, y: 38.2 }, await cached(page)))
    expect(result.targets.segments.filter((s) => s.key.startsWith('lw0:')).length).toBe(2)
  })

  it('picks the whole joined gridline as a reference and a fixed line (Align, Trim)', async () => {
    const content = await cached(page)
    const pick = pdfPickReference(query({ x: 50.4, y: 60 }, content))
    expect(pick?.reference).toMatchObject({ kind: 'segment', source: 'linework' })
    if (pick?.reference.kind !== 'segment') throw new Error('no segment')
    expect([pick.reference.start.y, pick.reference.end.y].sort((a, b) => a - b)).toEqual([3, 97])
    const fixed = pdfPickFixedLines(query({ x: 50.4, y: 60 }, content))
    expect(fixed).toHaveLength(1)
    expect([fixed[0].start.y, fixed[0].end.y].sort((a, b) => a - b)).toEqual([3, 97])
  })

  it('offers nothing of the hatching, the outline still snaps', async () => {
    const content = await cached(page)
    expect(pdfSnapPoint(query({ x: 103.1, y: 15 }, content)).glyph).toBeNull()
    expect(pdfSnapPoint(query({ x: 101.05, y: 39.05 }, content)).glyph).toBeNull()
    expect(pdfPickReference(query({ x: 103.1, y: 15 }, content))).toBeNull()
    expect(pdfPickFixedLines(query({ x: 103.1, y: 15 }, content))).toEqual([])
    const outline = pdfSnapPoint(query({ x: 100.3, y: 15 }, content))
    expect(outline.glyph).toBe('nearest')
    close(outline.point, { x: 100, y: 15 })
  })

  it('snaps to hatching as before with Snap to hatching on', async () => {
    const content = await cached(page, true, true)
    expect(pdfSnapPoint(query({ x: 103.1, y: 15 }, content)).glyph).toBe('nearest')
    const end = pdfSnapPoint(query({ x: 101.05, y: 39.05 }, content))
    expect(end.glyph).toBe('endpoint')
    close(end.point, { x: 101, y: 39 })
  })

  it('leaves hatch out even from an index built with it', () => {
    const index = createLineworkIndex(page, () => undefined)
    const content: PdfSnapContent = { ...ready(index), lineworkOptions: options(true, false) }
    expect(pdfSnapPoint(query({ x: 103.1, y: 15 }, content)).glyph).toBeNull()
  })

  it('moves a markup point onto a gridline crossing', async () => {
    const content = await cached(page)
    const { point: _point, ...moving } = query({ x: 0, y: 0 }, content)
    const result = pdfSnapMovingPoints(moving, [{ key: 'p', point: { x: 40, y: 30 } }], {
      x: 10.3,
      y: 8.2,
    })
    expect(result.glyph).toBe('intersection')
    close(result.delta, { x: 10, y: 8 })
  })
})

// ── Layers, density, markups and measurements ────────────────────────────────────────────────

describe('PDF snap provider: content', () => {
  it('leaves out linework of a hidden layer', async () => {
    const page = linework(
      [{ a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, group: 0 }],
      [],
      [{ conditions: [{ type: 'OCG', id: 'walls' }], layerIds: ['walls'] }],
    )
    const cache = createLineworkCache({ read: async () => page })
    await cache.load(0)
    const document = markupHistory().document
    const snapAt = (visibility: Record<string, boolean>) =>
      pdfSnapPoint({
        ...query({ x: 50.3, y: 0.2 }),
        content: lineworkSnapContent(cache, {
          pageIndex: (pageId) => pdfPageSourceIndex(document, pageId),
          visibility: () => visibility,
        }),
      }).glyph
    expect(snapAt({})).toBe('endpoint')
    expect(snapAt({ walls: false })).toBeNull()
  })

  it('falls back to markups on a dense page, with the status message', () => {
    const document = markupHistory([testLine('a')]).document
    const dense: PdfSnapContent = {
      linework: () => ({ status: 'too-dense', message: PDF_LINEWORK_TOO_DENSE_MESSAGE }),
    }
    const result = pdfSnapPoint({ ...query({ x: 50.3, y: 10.2 }, dense), document })
    expect(result.glyph).toBe('endpoint')
    close(result.point, { x: 50, y: 10 })
    expect(result.linework).toBe('too-dense')
    expect(result.message).toBe(PDF_LINEWORK_TOO_DENSE_MESSAGE)
  })

  it('offers only the points a stitched view accepts (STV-2)', () => {
    const document = markupHistory([testLine('a')]).document
    const at = { x: 50.3, y: 10.2 }
    const within = (accepts: boolean): PdfSnapContent => ({
      acceptsPoint: (pageId) => (pageId === query(at).pageId ? () => accepts : null),
    })
    expect(pdfSnapPoint({ ...query(at, within(true)), document }).glyph).toBe('endpoint')
    expect(pdfSnapPoint({ ...query(at, within(false)), document }).glyph).toBeNull()
  })

  it('snaps to markups of shown layers only, the edited ones left out', () => {
    const document = markupHistory([testLine('a')]).document
    const at = { x: 50.3, y: 10.2 }
    expect(pdfSnapPoint({ ...query(at), document }).glyph).toBe('endpoint')
    expect(
      pdfSnapPoint({ ...query(at), document, hiddenLayerIds: new Set(['markups']) }).glyph,
    ).toBeNull()
    expect(pdfSnapPoint({ ...query(at), document, exceptIds: new Set(['a']) }).glyph).toBeNull()
  })

  it('never snaps to markups the tab hides or dims (takeoff-hide-isolate.md, HI9)', () => {
    const document = markupHistory([testLine('a')]).document
    const at = { x: 50.3, y: 10.2 }
    const concealed = new Set(['a'])
    const content: PdfSnapContent = { concealedIds: () => concealed }
    expect(pdfSnapPoint({ ...query(at, content), document }).glyph).toBeNull()
    expect(pdfSnapPoint({ ...query(at, { concealedIds: () => null }), document }).glyph).toBe(
      'endpoint',
    )
  })

  it('snaps to measurement geometry from the callback', () => {
    const content: PdfSnapContent = {
      measurements: ({ pageId }) =>
        pageId === 'page-1'
          ? {
              points: [{ id: 'm1:p0', point: { x: 70, y: 70 } }],
              segments: [{ id: 'm1:s0', start: { x: 70, y: 70 }, end: { x: 90, y: 70 } }],
            }
          : { points: [], segments: [] },
    }
    expect(pdfSnapPoint(query({ x: 70.2, y: 70.3 }, content)).glyph).toBe('endpoint')
    const mid = pdfSnapPoint(query({ x: 80.2, y: 70.3 }, content))
    expect(mid.glyph).toBe('midpoint')
    expect(mid.reference).toMatchObject({ source: 'measurement', id: 'measure:m1:s0' })
  })

  it('picks a reference segment or arc under the cursor', () => {
    const content = ready(drawing())
    expect(pdfPickReference(query({ x: 10, y: 0.5 }, content))?.reference).toMatchObject({
      kind: 'segment',
      id: 'lw0:s0',
    })
    const arc = pdfPickReference(query({ x: 100, y: 120.4 }, content), ['arc'])
    expect(arc?.reference).toMatchObject({ kind: 'arc', radiusMm: 20 })
    close(arc!.point, { x: 100, y: 120 })
    expect(pdfPickReference(query({ x: 10, y: 0.5 }, content), ['arc'])).toBeNull()
  })

  it('lists the snaps under the cursor for Tab cycling', () => {
    const content = ready(drawing())
    const at = query({ x: 30.3, y: 0.3 }, content)
    const candidates = pdfSnapCandidates(at)
    expect(candidates.map((c) => c.glyph)).toEqual(['intersection', 'nearest', 'nearest'])
    const cycle = advanceCandidateCycle(EMPTY_CANDIDATE_CYCLE, { x: 0, y: 0 }, 0, () => candidates)
    const next = advanceCandidateCycle(cycle, { x: 0, y: 0 }, 1, () => candidates)
    expect(next.candidates[next.index].glyph).toBe('nearest')
  })

  it('carries linework into the tools’ page pointer', () => {
    const document = markupHistory().document
    const context: PdfToolContext = {
      document,
      stack: stackPages(document.pages, 0),
      hiddenLayerIds: new Set(),
      styles: memoryMarkupStyleDefaults(),
      snapContent: ready(drawing()),
    }
    const slot = context.stack.byId.get('page-1')!
    const sample = pagePointer(
      { stack: pageToStack(slot, { x: 50.3, y: 0.2 }), mmPerPixel: 0.1 },
      context,
      null,
    )
    expect(sample?.targets.points.some((p) => p.key.startsWith('lw0:'))).toBe(true)
    expect(sample?.snapMessage).toBeNull()
  })

  it('keeps hysteresis in a bound point snap', () => {
    const snap = createPdfPointSnap({ content: () => ready(drawing()) })
    const base = query({ x: 50.5, y: 0.3 })
    expect(snap(base).label).toBe('Endpoint')
    // Past the attraction radius (0.8 mm) but inside the release radius (1.2 mm).
    expect(snap({ ...base, point: { x: 50.9, y: 0.3 } }).label).toBe('Endpoint')
    expect(
      createPdfPointSnap({ content: () => ready(drawing()) })({
        ...base,
        point: { x: 50.9, y: 0.3 },
      }).label,
    ).not.toBe('Endpoint')
  })
})

// ── Moving points ──────────────────────────────────────────────

const lineAt = (id: string, start: Point2, end: Point2): PdfMarkup =>
  testMarkup('line', { start, end, lineEnds: defaultLineEnds('line') }, id)

/** A move on page-1 at 0.1 mm per pixel (snap radius 0.8 mm). */
const moveQuery = (markups: PdfMarkup[], exceptIds: string[], content?: PdfSnapContent) => ({
  document: markupHistory(markups).document,
  pageId: 'page-1',
  mmPerPixel: 0.1,
  exceptIds: new Set(exceptIds),
  ...(content ? { content } : {}),
})

describe('own snap points of a markup', () => {
  const kinds = (markup: PdfMarkup) => markupSnapPoints(markup).map((p) => p.kind)

  it('are the points and straight midpoints its targets offer, per kind', () => {
    const polyline = testMarkup('polyline', {
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
    })
    const polygon = testMarkup('polygon', {
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
    })
    const ellipse = testMarkup('ellipse', {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 10,
    })
    for (const markup of [
      testLine('a'),
      polyline,
      polygon,
      testRectangle('r'),
      ellipse,
      testNote(),
    ]) {
      const document = markupHistory([markup]).document
      const sink = markupTargetSink(document, 'page-1')
      const own = markupSnapPoints(markup)
      // Every point target is an own point, and every own point a target or a segment's midpoint.
      for (const target of sink.points) expect(own.some((p) => p.key === target.key)).toBe(true)
      const midpoints = sink.segments.filter((segment) => segment.midpoint)
      expect(own.length).toBe(sink.points.length + midpoints.length)
    }
    expect(kinds(testLine('a'))).toEqual(['endpoint', 'endpoint', 'midpoint'])
    expect(kinds(polyline).filter((kind) => kind === 'midpoint')).toHaveLength(2)
    expect(kinds(polygon).filter((kind) => kind === 'midpoint')).toHaveLength(3)
    // A box: four corners, the center and four side midpoints.
    expect(kinds(testRectangle('r')).sort()).toEqual([
      'center',
      ...Array(4).fill('endpoint'),
      ...Array(4).fill('midpoint'),
    ])
    expect(kinds(ellipse).sort()).toEqual(['center', ...Array(4).fill('quadrant')])
    expect(kinds(testNote())).toEqual(['endpoint'])
  })

  it('gives a callout its tips and knees, and a line its midpoint where it is', () => {
    close(markupSnapPoints(testLine('a')).find((p) => p.kind === 'midpoint')!.point, {
      x: 30,
      y: 10,
    })
    const callout = testMarkup('callout', {
      ...(testTextBox('t').geometry as object),
      leaders: [
        {
          side: 'right',
          knee: { x: 90, y: 200 },
          tips: [
            { x: 120, y: 220 },
            { x: 120, y: 180 },
          ],
        },
      ],
    } as never)
    const keys = markupSnapPoints(callout).map((p) => p.key)
    expect(keys).toContain(`markup:${callout.id}:tip-right-0`)
    expect(keys).toContain(`markup:${callout.id}:tip-right-1`)
    expect(keys).toContain(`markup:${callout.id}:knee-right`)
  })

  it('come from the measurement source for a measurement', () => {
    const measurement = { ...testLine('m'), kind: 'measure-length' } as unknown as PdfMarkup
    const content: PdfSnapContent = {
      measurements: ({ document }) => ({
        points: [],
        segments: document.records.markups.map((markup) => ({
          id: `${markup.id}:s0`,
          start: { x: 10, y: 10 },
          end: { x: 50, y: 10 },
        })),
      }),
    }
    // Not a valid measurement record: only its kind and id matter to the source here.
    const plain = markupHistory([testLine('other')]).document
    const document = {
      ...plain,
      records: { ...plain.records, markups: [measurement, ...plain.records.markups] },
    }
    expect(pdfOwnSnapPoints(document, measurement)).toEqual([])
    const own = pdfOwnSnapPoints(document, measurement, content)
    // Only the asked measurement: its two ends and its midpoint.
    expect(own.map((p) => p.kind).sort()).toEqual(['endpoint', 'endpoint', 'midpoint'])
    expect(own.every((p) => p.key.startsWith('measure:m:'))).toBe(true)
  })
})

describe('pdfSnapMovingPoints', () => {
  const target = lineAt('t', { x: 100, y: 50 }, { x: 140, y: 50 })
  const moved = lineAt('a', { x: 10, y: 10 }, { x: 50, y: 10 })
  const own = markupSnapPoints(moved)

  it('lands an endpoint of the moved markup on an endpoint', () => {
    // The end (50, 10) travels to within 0.4 mm of the target's start (100, 50).
    const result = pdfSnapMovingPoints(moveQuery([moved, target], ['a']), own, { x: 50.3, y: 39.8 })
    expect(result.glyph).toBe('endpoint')
    expect(result.winner).toBe('markup:a:v1')
    close(result.delta, { x: 50, y: 40 })
    close(result.point!, { x: 100, y: 50 })
    expect(result.own.filter((p) => p.active).map((p) => p.key)).toEqual(['markup:a:v1'])
    expect(result.own).toHaveLength(own.length)
    close(result.own[0].point, { x: 60, y: 50 })
  })

  it('lands a midpoint on linework', () => {
    // Linework: an endpoint at (0, 0). The moved line's midpoint (30, 10) travels there, and its
    // end then lies on the drawn line (a nearest point, which ranks after the endpoint).
    const result = pdfSnapMovingPoints(moveQuery([moved], ['a'], ready(drawing())), own, {
      x: -29.8,
      y: -10.3,
    })
    expect(result.glyph).toBe('endpoint')
    expect(result.winner).toBe('markup:a:s0:mid')
    close(result.delta, { x: -30, y: -10 })
  })

  it('takes the smallest correction, and a point snap before a nearest point', () => {
    // Two targets: one 0.5 mm from where the start lands, one 0.2 mm from where the end lands.
    const near = lineAt('n', { x: 60.5, y: 60 }, { x: 60.5, y: 90 })
    const nearer = lineAt('m', { x: 100, y: 60.2 }, { x: 130, y: 60.2 })
    const result = pdfSnapMovingPoints(moveQuery([moved, near, nearer], ['a']), own, {
      x: 50,
      y: 50,
    })
    expect(result.winner).toBe('markup:a:v1')
    close(result.delta, { x: 50, y: 50.2 })
    // The start lies on the target line (a nearest point, no correction): the end's endpoint wins.
    const along = lineAt('l', { x: 20, y: 80 }, { x: 95, y: 80 })
    const end = lineAt('e', { x: 70.4, y: 80.3 }, { x: 70.4, y: 120 })
    const ranked = pdfSnapMovingPoints(moveQuery([moved, along, end], ['a']), own, { x: 20, y: 70 })
    expect(ranked.glyph).toBe('endpoint')
    expect(ranked.winner).toBe('markup:a:v1')
    close(ranked.delta, { x: 20.4, y: 70.3 })
  })

  it('gives a tie to the earlier point (the nearest to the press, or the base point)', () => {
    // Both ends land 0.3 mm left of an endpoint each.
    const a = lineAt('p', { x: 60.3, y: 60 }, { x: 60.3, y: 90 })
    const b = lineAt('q', { x: 100.3, y: 60 }, { x: 100.3, y: 20 })
    const query = moveQuery([moved, a, b], ['a'])
    const delta = { x: 50, y: 50 }
    const ends = own.filter((p) => p.kind === 'endpoint')
    expect(pdfSnapMovingPoints(query, ends, delta).winner).toBe('markup:a:v0')
    expect(pdfSnapMovingPoints(query, [...ends].reverse(), delta).winner).toBe('markup:a:v1')
  })

  it('does not snap with Alt held or the master switch off', () => {
    const query = moveQuery([moved, target], ['a'])
    const delta = { x: 50.3, y: 39.8 }
    const free = pdfSnapMovingPoints(query, own, delta, { free: true })
    expect(free.glyph).toBeNull()
    expect(free.delta).toEqual(delta)
    expect(free.own.every((p) => !p.active)).toBe(true)
    const off = pdfSnapMovingPoints(query, own, delta, {
      settings: { ...DEFAULT_SNAP_SETTINGS, master: false },
    })
    expect(off.winner).toBeNull()
    expect(off.delta).toEqual(delta)
  })

  it('never snaps to the markups it moves', () => {
    const delta = { x: 0.3, y: 0.2 }
    expect(pdfSnapMovingPoints(moveQuery([moved], ['a']), own, delta).delta).toEqual(delta)
    // Without the exception the markup would snap back onto itself.
    close(pdfSnapMovingPoints(moveQuery([moved], []), own, delta).delta, { x: 0, y: 0 })
  })

  it('lines up with the tracking line of each axis without a glyph', () => {
    // The start lands 0.3 mm above the horizontal line through (120, 80), far from the point.
    const other = lineAt('o', { x: 120, y: 80 }, { x: 120, y: 120 })
    const result = pdfSnapMovingPoints(moveQuery([moved, other], ['a']), own, { x: 30, y: 70.3 })
    expect(result.glyph).toBeNull()
    close(result.delta, { x: 30, y: 70 })
    expect(result.guides).toHaveLength(1)
    // The guide runs from the tracked point to the own point that lined up.
    close(result.guides[0].start, { x: 120, y: 80 })
    expect(result.guides[0].end.y).toBeCloseTo(80, 6)
    expect(result.own.some((p) => p.active)).toBe(true)
    // One axis from each of two own points: the start's y and the end's x.
    const second = lineAt('s', { x: 90.2, y: 150 }, { x: 90.2, y: 190 })
    const both = pdfSnapMovingPoints(moveQuery([moved, other, second], ['a']), own, {
      x: 40,
      y: 70.3,
    })
    close(both.delta, { x: 40.2, y: 70 })
    expect(both.guides).toHaveLength(2)
  })

  it('keeps hysteresis per moving point', () => {
    const query = moveQuery([moved, target], ['a'])
    const first = pdfSnapMovingPoints(query, own, { x: 50.3, y: 40 })
    expect(first.glyph).toBe('endpoint')
    // 1.0 mm away: past the attraction radius (0.8 mm), inside the release radius (1.2 mm).
    const delta = { x: 51, y: 40 }
    expect(pdfSnapMovingPoints(query, own, delta, { holds: first.holds }).glyph).toBe('endpoint')
    expect(pdfSnapMovingPoints(query, own, delta).glyph).not.toBe('endpoint')
  })

  it('caps the points of a long markup at the corners and center of its bounds (E1)', () => {
    const many = Array.from({ length: PDF_EDIT_SNAP.maxDragPoints + 1 }, (_, i) => ({
      key: `p${i}`,
      point: { x: i * 10, y: (i % 3) * 5 },
    }))
    expect(capMovingPoints(many.slice(0, PDF_EDIT_SNAP.maxDragPoints))).toHaveLength(
      PDF_EDIT_SNAP.maxDragPoints,
    )
    const capped = capMovingPoints(many)
    expect(capped.map((p) => p.key)).toEqual([
      'bounds:c0',
      'bounds:c1',
      'bounds:c2',
      'bounds:c3',
      'bounds:c',
    ])
    close(capped[2].point, { x: 120, y: 10 })
    close(capped[4].point, { x: 60, y: 5 })
  })

  it('drags by the pressed own point alone, else by every point, the nearest first (E3)', () => {
    // Within the radius of the end (50, 10): that point alone.
    expect(pressedMovingPoints(own, { x: 49.6, y: 10.2 }, 0.8).map((p) => p.key)).toEqual([
      'markup:a:v1',
    ])
    // On the body: all three, the nearest to the press first.
    expect(pressedMovingPoints(own, { x: 38, y: 10 }, 0.8).map((p) => p.key)).toEqual([
      'markup:a:s0:mid',
      'markup:a:v1',
      'markup:a:v0',
    ])
    // A markup without own points moves by the pressed spot.
    expect(pressedMovingPoints([], { x: 5, y: 6 }, 0.8)).toEqual([
      { key: 'press', point: { x: 5, y: 6 } },
    ])
  })

  it('is bound to the content and settings through the port, built once per drag', () => {
    let built = 0
    const content: PdfSnapContent = {
      measurements: () => {
        built += 1
        return { points: [{ id: 'm1:p0', point: { x: 100, y: 50 } }], segments: [] }
      },
    }
    const snap = createPdfPointSnap({ content: () => content })
    const query = moveQuery([moved], ['a'])
    const first = snap.moving(query, own, { x: 50.3, y: 39.8 })
    expect(first.glyph).toBe('endpoint')
    close(first.delta, { x: 50, y: 40 })
    // The next pointer event of the drag reuses the targets, and keeps the hold.
    expect(snap.moving({ ...query, exceptIds: new Set(['a']) }, own, { x: 51, y: 40 }).glyph).toBe(
      'endpoint',
    )
    expect(built).toBe(1)
    snap.release()
    expect(snap.moving(query, own, { x: 51, y: 40 }).glyph).toBeNull()
    expect(snap.ownPoints(query.document, moved).map((p) => p.key)).toEqual(own.map((p) => p.key))
  })
})

describe("pdfSnapRay (Rotate's rays)", () => {
  const origin = { x: 0, y: 0 }
  const content = ready(drawing())

  it('runs through a snapped point', () => {
    // The vertical line's upper end (30, 30).
    const ray = pdfSnapRay(query({ x: 30.2, y: 30.3 }, content), origin)
    expect(ray.kind).toBe('point')
    expect(ray.glyph).toBe('endpoint')
    close(ray.direction!, { x: Math.SQRT1_2, y: Math.SQRT1_2 })
    expect(ray.radians).toBeUndefined()
    close(ray.point, { x: 30, y: 30 })
  })

  it("runs parallel to the segment under the cursor, toward the cursor's side", () => {
    // On the vertical line (30, −10)–(30, 30), away from its ends, midpoint and crossing.
    const up = pdfSnapRay(query({ x: 30.3, y: 22 }, content), origin, { reference: { x: 1, y: 0 } })
    expect(up.kind).toBe('parallel')
    expect(up.label).toBe('Along edge')
    close(up.direction!, { x: 0, y: 1 })
    expect(up.radians).toBeCloseTo(Math.PI / 2)
    const down = pdfSnapRay(query({ x: 30.3, y: -6 }, content), origin, {
      reference: { x: 1, y: 0 },
    })
    close(down.direction!, { x: 0, y: -1 })
    expect(down.radians).toBeCloseTo(-Math.PI / 2)
  })

  it('snaps the free ray to the Rotate increments from the reference, and not with Alt', () => {
    // 15° from a reference along +Y is 105° from +X; the pointer lies 0.3° off that ray.
    const at = (deg: number) => ({
      x: 100 * Math.cos((deg * Math.PI) / 180),
      y: 100 * Math.sin((deg * Math.PI) / 180) + 150,
    })
    const far = { x: 0, y: 150 }
    const snapped = pdfSnapRay(query(at(105.3)), far, { reference: { x: 0, y: 1 } })
    expect(snapped.kind).toBe('angle')
    expect(snapped.radians).toBeCloseTo(Math.PI / 12)
    const free = pdfSnapRay(query(at(105.3)), far, { reference: { x: 0, y: 1 }, free: true })
    expect(free.kind).toBe('free')
    expect(free.radians).toBeCloseTo((15.3 * Math.PI) / 180)
    // On the origin: no ray.
    expect(pdfSnapRay(query(far), far).direction).toBeNull()
  })
})

describe('Tab cycling and acquired points through the port (PES-4)', () => {
  const content = ready(drawing())
  // Near the crossing (30, 0) of the two drawn lines: several snaps lie under the cursor.
  const at = { x: 30.3, y: 0.2 }

  it('steps through the candidates with Tab, and back with Shift+Tab', () => {
    const snap = createPdfPointSnap({ content: () => content })
    const list = pdfSnapCandidates(query(at, content))
    expect(list.length).toBeGreaterThan(1)
    const first = snap({ ...query(at, content), cycle: 0 })
    close(first.point, list[0].point)
    expect(first.cycled).toBeUndefined()
    expect(snap.cycling()).toBe(false)
    const second = snap({ ...query(at, content), cycle: 1 })
    expect(second.cycled).toBe(true)
    expect(second.targetKey).toBe(list[1].key)
    close(second.point, list[1].point)
    expect(second.glyph).toBe(list[1].glyph)
    expect(snap.cycling()).toBe(true)
    // A small pointer move keeps the choice.
    const kept = snap({ ...query({ x: 30.4, y: 0.2 }, content), cycle: 0 })
    expect(kept.targetKey).toBe(list[1].key)
    // Shift+Tab steps back to the engine's first answer.
    const back = snap({ ...query(at, content), cycle: -1 })
    expect(back.cycled).toBeUndefined()
    close(back.point, list[0].point)
    // Around the list.
    let last = back
    for (let i = 0; i < list.length; i++) last = snap({ ...query(at, content), cycle: 1 })
    close(last.point, list[0].point)
  })

  it('drops the choice when the cursor leaves the stability radius, on a drag and with Alt', () => {
    const snap = createPdfPointSnap({ content: () => content })
    snap({ ...query(at, content), cycle: 0 })
    expect(snap({ ...query(at, content), cycle: 1 }).cycled).toBe(true)
    // 4 CSS pixels are 0.4 mm here; 1 mm away is past it.
    expect(snap({ ...query({ x: 31.3, y: 0.2 }, content), cycle: 0 }).cycled).toBeUndefined()
    expect(snap.cycling()).toBe(false)
    // A gesture that does not cycle (no `cycle`: a grip or a body drag) holds no choice.
    snap({ ...query(at, content), cycle: 1 })
    expect(snap(query(at, content)).cycled).toBeUndefined()
    expect(snap.cycling()).toBe(false)
    expect(snap({ ...query(at, content), cycle: 1, free: true }).cycled).toBeUndefined()
  })

  it('reports what it snapped to for a tracker, and tracks through an acquired point', () => {
    const snap = createPdfPointSnap({ content: () => content })
    const snapped = snap(query({ x: 50.3, y: 0.2 }, content))
    expect(snapped.glyph).toBe('endpoint')
    expect(snapped.targetKey).toBeTruthy()
    expect(snapped.targets?.segments.length).toBeGreaterThan(0)
    expect(snap.acquiring()).toBe(true)
    expect(
      createPdfPointSnap({
        settings: () => ({ ...DEFAULT_SNAP_SETTINGS, master: false }),
      }).acquiring(),
    ).toBe(false)
    // With the end (50, 0) acquired, a cursor far to its right, 0.3 mm above its level, lines up.
    const acquired = [{ key: snapped.targetKey!, point: snapped.point, order: 0 }]
    const far = { x: 150, y: 0.3 }
    close(snap(query(far, content)).point, far)
    const tracked = snap({ ...query(far, content), acquired })
    close(tracked.point, { x: 150, y: 0 })
    expect(tracked.guides?.length).toBeGreaterThan(0)
  })
})

// ── Settings ─────────────────────────────────────────────────────────────────────────────────

describe('PDF snap settings', () => {
  it('saves the preference snapping.pdfModes with the builder defaults, moving auxx-pdf-snap v1', () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    }
    expect(readPdfSnapPreference(storage)).toEqual(DEFAULT_SNAP_SETTINGS)
    const changed = { ...DEFAULT_SNAP_SETTINGS, master: false }
    writePdfSnapPreference(storage, changed)
    // The old key is no longer written; the registry keeps the builder's serialization.
    expect(store.has(PDF_SNAP_PREFERENCE_KEY)).toBe(false)
    expect(JSON.parse(store.get(PREFERENCES_STORAGE_KEY)!).values['snapping.pdfModes'].value).toBe(
      writeSnapSettings(changed),
    )
    expect(readPdfSnapPreference(storage).master).toBe(false)
    writePdfSnapPreference(storage, DEFAULT_SNAP_SETTINGS)
    expect(JSON.parse(store.get(PREFERENCES_STORAGE_KEY)!).values).toEqual({})
    expect(pdfSnapPreferenceFromText('{nonsense')).toEqual(DEFAULT_SNAP_SETTINGS)
    // The move: a stored auxx-pdf-snap is read once.
    const old = new Map([[PDF_SNAP_PREFERENCE_KEY, writeSnapSettings(changed)]])
    const oldStorage = {
      getItem: (key: string) => old.get(key) ?? null,
      setItem: (key: string, value: string) => void old.set(key, value),
    }
    expect(readPdfSnapPreference(oldStorage).master).toBe(false)
  })

  it('saves the linework switches as three preferences, moving auxx-pdf-linework-snap v1 and v2', () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    }
    expect(readPdfLineworkSnapPreference(storage)).toBe(DEFAULT_PDF_LINEWORK_SNAP_OPTIONS)
    writePdfLineworkSnapPreference(storage, {
      joinDashed: false,
      snapHatching: true,
      snapToAnnotation: 'never',
    })
    expect(store.has(PDF_LINEWORK_SNAP_PREFERENCE_KEY)).toBe(false)
    expect(store.has(PDF_SNAP_PREFERENCE_KEY)).toBe(false)
    expect(readPdfLineworkSnapPreference(storage)).toEqual({
      joinDashed: false,
      snapHatching: true,
      snapToAnnotation: 'never',
    })
    const moved = (raw: string) => {
      const old = new Map([[PDF_LINEWORK_SNAP_PREFERENCE_KEY, raw]])
      const oldStorage = {
        getItem: (key: string) => old.get(key) ?? null,
        setItem: (key: string, value: string) => void old.set(key, value),
      }
      return readPdfLineworkSnapPreference(oldStorage)
    }
    expect(moved('{nonsense')).toEqual(DEFAULT_PDF_LINEWORK_SNAP_OPTIONS)
    expect(moved(JSON.stringify({ version: 3, joinDashed: false }))).toEqual(
      DEFAULT_PDF_LINEWORK_SNAP_OPTIONS,
    )
    expect(moved(JSON.stringify({ version: 1, joinDashed: 'no' }))).toEqual(
      DEFAULT_PDF_LINEWORK_SNAP_OPTIONS,
    )
    // Version 1 (before Snap to annotation): its switches kept, the new field at its default.
    expect(moved(JSON.stringify({ version: 1, joinDashed: false, snapHatching: true }))).toEqual({
      joinDashed: false,
      snapHatching: true,
      snapToAnnotation: 'by-zoom',
    })
    expect(
      moved(
        JSON.stringify({
          version: 2,
          joinDashed: true,
          snapHatching: false,
          snapToAnnotation: 'x',
        }),
      ).snapToAnnotation,
    ).toBe('by-zoom')
    expect(moved(JSON.stringify({ version: 2, snapToAnnotation: 'always' })).snapToAnnotation).toBe(
      'always',
    )
  })

  it('offers the linework switches for the snap menu and carries them on the content', () => {
    const changes: unknown[] = []
    const switches = pdfLineworkSnapSwitches(DEFAULT_PDF_LINEWORK_SNAP_OPTIONS, (next) =>
      changes.push(next),
    )
    expect(switches.map(({ id, label, checked }) => ({ id, label, checked }))).toEqual([
      { id: 'join-dashed', label: 'Join dashed lines', checked: true },
      { id: 'snap-hatching', label: 'Snap to hatching', checked: false },
    ])
    switches[0]!.onCheckedChange(false)
    switches[1]!.onCheckedChange(true)
    expect(changes).toEqual([
      { joinDashed: false, snapHatching: false, snapToAnnotation: 'by-zoom' },
      { joinDashed: true, snapHatching: true, snapToAnnotation: 'by-zoom' },
    ])
    const [choice] = pdfLineworkSnapChoices(DEFAULT_PDF_LINEWORK_SNAP_OPTIONS, (next) =>
      changes.push(next),
    )
    expect(choice).toMatchObject({ id: 'snap-to-annotation', label: 'Snap to annotation' })
    expect(choice!.value).toBe('by-zoom')
    expect(choice!.options.map((o) => o.label)).toEqual(['By zoom', 'Always', 'Never'])
    choice!.onValueChange('never')
    choice!.onValueChange('bogus')
    expect(changes.slice(2)).toEqual([
      { joinDashed: true, snapHatching: false, snapToAnnotation: 'never' },
      { joinDashed: true, snapHatching: false, snapToAnnotation: 'by-zoom' },
    ])
    const options = { joinDashed: false, snapHatching: true, snapToAnnotation: 'by-zoom' as const }
    const content = lineworkSnapContent(
      { state: () => ({ status: 'error' as const }) },
      { pageIndex: () => 0, lineworkOptions: () => options },
    )
    expect(content.lineworkOptions?.()).toBe(options)
    expect(
      lineworkSnapContent({ state: () => ({ status: 'error' as const }) }, { pageIndex: () => 0 })
        .lineworkOptions,
    ).toBe(undefined)
  })

  it('applies held modifiers to one gesture', () => {
    expect(pdfGestureSnapSettings(DEFAULT_SNAP_SETTINGS, { alt: true }).master).toBe(false)
    expect(pdfGestureSnapSettings(DEFAULT_SNAP_SETTINGS, { shift: true }).angle?.mode).toBe(
      'orthogonal',
    )
    const ortho = pdfGestureSnapSettings(DEFAULT_SNAP_SETTINGS, { shift: true })
    expect(pdfGestureSnapSettings(ortho, { shift: true }).angle).toBeNull()
  })
})

describe('hidden drawing items leave snapping and picking (HS-3, HS4)', () => {
  /** Two lines through (50, 50), crossing, each a path of its own. */
  const crossing = (): PageLinework => {
    const page = linework([
      { a: { x: 0, y: 50 }, b: { x: 100, y: 50 } },
      { a: { x: 50, y: 0 }, b: { x: 50, y: 100 } },
    ])
    const paths = Int32Array.from([0, 1])
    return {
      ...page,
      ordinalCount: 2,
      paths: {
        count: 2,
        firstSegment: paths,
        segmentCount: Int32Array.from([1, 1]),
        style: new Int32Array(2),
        styles: [],
        ordinal: paths,
      },
    }
  }
  const content = async (hidden: number[]) => {
    const page = crossing()
    const cache = createLineworkCache({ read: async () => page })
    await cache.load(0)
    const document = markupHistory().document
    const mask = hiddenMaskOf(hidden, 2)
    return {
      document,
      content: lineworkSnapContent(cache, {
        pageIndex: (pageId) => pdfPageSourceIndex(document, pageId),
        lineworkOptions: options(true, false),
        hiddenOf: () => mask,
      }),
    }
  }
  const snapQuery = (point: Point2, snapContent: PdfSnapContent) =>
    ({ ...query(point, snapContent), content: snapContent }) as PdfSnapQuery

  it('snaps to neither a hidden path nor its crossing', async () => {
    const shown = await content([])
    expect(pdfSnapPoint(snapQuery({ x: 50.3, y: 50.3 }, shown.content)).glyph).toBe('intersection')
    const hidden = await content([1])
    const near = pdfSnapPoint(snapQuery({ x: 50.3, y: 50.3 }, hidden.content))
    expect(near.glyph).not.toBe('intersection')
    expect(near.point.y).toBeCloseTo(50)
    expect(pdfSnapPoint(snapQuery({ x: 50.3, y: 20 }, hidden.content)).glyph).toBeNull()
  })

  it('leaves line picks, Tab included', async () => {
    const shown = await content([])
    const hidden = await content([1])
    const axes = (snapContent: PdfSnapContent) =>
      pdfPickFixedLines(snapQuery({ x: 50.3, y: 50.3 }, snapContent))
    const pickQuery = (document: typeof shown.document) => ({
      document,
      pageId: document.pages[0].id,
      point: { x: 50.3, y: 50.3 },
      radiusMm: 2,
    })
    expect(pdfLinePicksAt(pickQuery(shown.document), axes(shown.content))).toHaveLength(2)
    const picks = pdfLinePicksAt(pickQuery(hidden.document), axes(hidden.content))
    expect(picks).toHaveLength(1)
    expect(picks[0]).toMatchObject({ start: { y: 50 }, end: { y: 50 } })
    const cycle = createPdfLinePickCycle()
    const first = cycle.pick(pickQuery(hidden.document), axes(hidden.content), 0.1, 1)
    const second = cycle.pick(pickQuery(hidden.document), axes(hidden.content), 0.1, 1)
    expect(first.pick).toEqual(second.pick)
    expect(second.pick).toMatchObject({ start: { y: 50 } })
    expect(second.cycled).toBe(false)
  })

  it('leaves dimension alignment reading printed dimensions', async () => {
    const align = (
      snapContent: PdfSnapContent,
      document: ReturnType<typeof markupHistory>['document'],
    ) =>
      alignDimensionLine({
        document,
        pageId: document.pages[0].id,
        content: { ...snapContent, snapClasses: () => Uint8Array.from([SNAP_CLASS.dimension, 0]) },
        line: { origin: { x: 0, y: 0 }, direction: { x: 1, y: 0 } },
        positions: [10, 40],
        offsetMm: 50.5,
        toleranceMm: 2,
        mmPerPixel: 0.1,
      })
    const shown = await content([])
    expect(align(shown.content, shown.document)?.source).toBe('linework')
    const hidden = await content([0])
    expect(align(hidden.content, hidden.document)).toBeNull()
  })
})

describe('content', () => {
  describe('snapClassesRequestOf with sheet furniture', () => {
    it('carries the keys and asks again when the furniture changes', () => {
      const keys = Uint32Array.of(1, 2)
      const plain = snapClassesRequestOf({})
      const request = snapClassesRequestOf({}, { keys, basis: 'a' })
      expect(plain.furniture).toBeUndefined()
      expect(request.furniture).toBe(keys)
      expect(request.basis).not.toBe(plain.basis)
      expect(snapClassesRequestOf({}, { keys, basis: 'b' }).basis).not.toBe(request.basis)
    })
  })
})
