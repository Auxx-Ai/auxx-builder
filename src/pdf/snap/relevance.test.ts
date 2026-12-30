/**
 * Snap relevance: short-stroke and zoom floors, prominence by class and tool role, the cap over
 * offered targets, the tie-break, and the markups left as they were.
 */
import { describe, expect, it } from 'vitest'
import { inferPointCore, type SnapTargets } from '../../editor/snap/inference'
import type { Point2 } from '../../geometry/vec2'
import { PDF_SNAP_RELEVANCE } from '../../config/pdf-policy'
import { markupHistory, testMarkup } from '../commands/test-fixtures'
import { defaultLineEnds } from '../model/markup'
import {
  createLineworkIndex,
  LINEWORK_END_VERTEX,
  LINEWORK_START_VERTEX,
  type LineworkIndex,
  type PageLinework,
  noJoinedLines,
} from '../view/linework-cache'
import type { PdfSnapContent } from './content'
import { lineworkTargetSink } from './linework-targets'
import { pdfSnapCandidates, pdfSnapPoint, pdfSnapTargets, type PdfSnapQuery } from './provider'
import { pdfSnapZoom, snapProminence, snapRoleOfKind, strokeOffer } from './relevance'
import { SNAP_CLASS } from './snap-class'

const BOTH = LINEWORK_START_VERTEX | LINEWORK_END_VERTEX

interface Piece {
  a: Point2
  b: Point2
  line?: number
}

/** A page's linework of straight segments, with joined lines (`lines`: their ends). */
function linework(pieces: Piece[], lines: { a: Point2; b: Point2 }[] = []): PageLinework {
  const n = pieces.length
  const coords = new Float64Array(4 * n)
  pieces.forEach((p, i) => coords.set([p.a.x, p.a.y, p.b.x, p.b.y], 4 * i))
  const joined = noJoinedLines(n)
  const lineCoords = new Float64Array(4 * lines.length)
  lines.forEach((l, i) => lineCoords.set([l.a.x, l.a.y, l.b.x, l.b.y], 4 * i))
  return {
    pageIndex: 0,
    segmentCount: n,
    coords,
    segmentGroups: new Int32Array(n).fill(-1),
    segmentArcs: new Int32Array(n).fill(-1),
    segmentFlags: new Uint8Array(n).fill(BOTH),
    arcs: [],
    groups: [],
    ...joined,
    lineCount: lines.length,
    lines: lineCoords,
    lineGroups: new Int32Array(lines.length).fill(-1),
    lineFlags: new Uint8Array(lines.length).fill(BOTH),
    segmentLines: Int32Array.from(pieces.map((p) => p.line ?? -1)),
    tooDense: false,
  }
}

const indexOf = (lw: PageLinework): LineworkIndex => createLineworkIndex(lw, () => undefined)

const contentOf = (index: LineworkIndex, classes?: number[]): PdfSnapContent => ({
  linework: () => ({ status: 'ready', index }),
  ...(classes ? { snapClasses: () => Uint8Array.from(classes) } : {}),
})

const query = (
  point: Point2,
  mmPerPixel: number,
  content?: PdfSnapContent,
  extra: Partial<PdfSnapQuery> = {},
  markups = markupHistory().document,
): PdfSnapQuery => ({
  document: markups,
  pageId: 'page-1',
  point,
  mmPerPixel,
  ...(content ? { content } : {}),
  ...extra,
})

const OUT = 0.5
const MID = 0.2
const IN = 0.05

describe('snap relevance: rules', () => {
  it('zoom bands and stroke offers are screen sizes', () => {
    expect(pdfSnapZoom(OUT)).toBe('out')
    expect(pdfSnapZoom(MID)).toBe('mid')
    expect(pdfSnapZoom(IN)).toBe('in')
    // 10 px, 4 px and 40 px on screen.
    expect(strokeOffer(5, OUT)).toBe('nearest')
    expect(strokeOffer(2, OUT)).toBe('none')
    expect(strokeOffer(2, IN)).toBe('all')
  })

  it('prominence by class, role and mode', () => {
    expect(snapProminence(SNAP_CLASS.structure).prominence).toBe('high')
    expect(snapProminence(SNAP_CLASS.unknown).prominence).toBe('normal')
    expect(snapProminence(SNAP_CLASS.annotation).prominence).toBe('low')
    expect(snapProminence(SNAP_CLASS.hatch).prominence).toBe('off')
    expect(snapProminence(SNAP_CLASS.hatch, { snapHatching: true }).prominence).toBe('normal')
    expect(snapProminence(SNAP_CLASS.ignored).prominence).toBe('off')
    expect(snapProminence(SNAP_CLASS.dimension).prominence).toBe('low')
    expect(snapProminence(SNAP_CLASS.dimension, { role: 'takeoff' }).prominence).toBe('off')
    expect(snapProminence(SNAP_CLASS.symbol, { role: 'count' })).toEqual({
      prominence: 'normal',
      everyZoom: true,
    })
    expect(snapProminence(SNAP_CLASS.shx, { mode: 'always' }).prominence).toBe('normal')
    // Never leaves Count exempt (R12): it reads as By zoom.
    expect(snapProminence(SNAP_CLASS.symbol, { mode: 'never', role: 'count' })).toEqual({
      prominence: 'normal',
      everyZoom: true,
    })
    expect(snapProminence(SNAP_CLASS.annotation, { mode: 'never', role: 'count' })).toEqual(
      snapProminence(SNAP_CLASS.annotation, { role: 'count' }),
    )
    expect(snapProminence(SNAP_CLASS.shx, { mode: 'never', role: 'count' })).toEqual(
      snapProminence(SNAP_CLASS.shx, { role: 'count' }),
    )
    expect(snapProminence(SNAP_CLASS.dimension, { mode: 'never', role: 'count' }).prominence).toBe(
      'off',
    )
    expect(snapProminence(SNAP_CLASS.symbol, { mode: 'never', role: 'takeoff' }).prominence).toBe(
      'off',
    )
    expect(snapProminence(SNAP_CLASS.symbol, { mode: 'never' }).prominence).toBe('off')
  })

  it('the role of a tool by the kind it draws', () => {
    expect(snapRoleOfKind('measure-area')).toBe('takeoff')
    expect(snapRoleOfKind('measure-polylength')).toBe('takeoff')
    expect(snapRoleOfKind('measure-count')).toBe('count')
    expect(snapRoleOfKind('polyline')).toBe('markup')
    expect(snapRoleOfKind('measure-length')).toBe('markup')
  })
})

describe('snap relevance: short strokes (SR-3)', () => {
  // A 5 mm stroke: 10 px zoomed out (short), 100 px zoomed in.
  const index = indexOf(linework([{ a: { x: 0, y: 0 }, b: { x: 5, y: 0 } }]))
  const content = contentOf(index)

  it('zoomed out a short stroke offers its nearest point only', () => {
    const result = pdfSnapPoint(query({ x: 5.4, y: 0.3 }, OUT, content))
    expect(result.glyph).toBe('nearest')
    const set = pdfSnapTargets(query({ x: 5.4, y: 0.3 }, OUT, content))
    expect(set.targets.points).toHaveLength(0)
    expect(set.targets.segments[0]).toMatchObject({ midpoint: false, crossings: false })
  })

  it('zoomed in the same stroke offers its end', () => {
    const result = pdfSnapPoint(query({ x: 5.01, y: 0.01 }, IN, content))
    expect(result.glyph).toBe('endpoint')
  })

  it('a tiny stroke offers nothing', () => {
    const tiny = contentOf(indexOf(linework([{ a: { x: 0, y: 0 }, b: { x: 2, y: 0 } }])))
    expect(pdfSnapPoint(query({ x: 1, y: 0.2 }, OUT, tiny)).glyph).toBeNull()
  })

  it('short strokes give no crossing', () => {
    const cross = contentOf(
      indexOf(
        linework([
          { a: { x: -2.5, y: 0 }, b: { x: 2.5, y: 0 } },
          { a: { x: 0, y: -2.5 }, b: { x: 0, y: 2.5 } },
        ]),
      ),
    )
    expect(pdfSnapPoint(query({ x: 0.3, y: 0.3 }, OUT, cross)).glyph).toBe('nearest')
    expect(pdfSnapPoint(query({ x: 0.01, y: 0.01 }, IN, cross)).glyph).toBe('intersection')
  })

  it('a joined line counts by its whole length', () => {
    // Twenty 2 mm dashes with 3 mm gaps: one 98 mm line (196 px zoomed out).
    const pieces: Piece[] = []
    for (let k = 0; k < 20; k++)
      pieces.push({ a: { x: 5 * k, y: 0 }, b: { x: 5 * k + 2, y: 0 }, line: 0 })
    const dashed = contentOf(indexOf(linework(pieces, [{ a: { x: 0, y: 0 }, b: { x: 97, y: 0 } }])))
    const result = pdfSnapPoint(query({ x: 97.5, y: 0.5 }, OUT, dashed))
    expect(result.glyph).toBe('endpoint')
    expect(result.point.x).toBeCloseTo(97, 6)
  })

  it('markups the user drew stay as they were at every zoom', () => {
    const short = testMarkup('line', {
      start: { x: 10, y: 10 },
      end: { x: 12, y: 10 },
      lineEnds: defaultLineEnds('line'),
    })
    const document = markupHistory([short]).document
    const result = pdfSnapPoint(query({ x: 12.3, y: 10.3 }, OUT, undefined, {}, document))
    expect(result.glyph).toBe('endpoint')
  })
})

describe('snap relevance: zoom floors and classes (SR-2, SR-3)', () => {
  // Three long parallel strokes 1 mm apart: structure (y 0), line (y 1), annotation (y 2).
  const lw = linework([
    { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
    { a: { x: 0, y: 1 }, b: { x: 100, y: 1 } },
    { a: { x: 0, y: 2 }, b: { x: 100, y: 2 } },
  ])
  const index = indexOf(lw)
  const classes: number[] = [SNAP_CLASS.structure, SNAP_CLASS.line, SNAP_CLASS.annotation]
  const keys = (
    mmPerPixel: number,
    point: Point2,
    extra: Partial<PdfSnapQuery> = {},
    c = classes,
  ) =>
    pdfSnapTargets(query(point, mmPerPixel, contentOf(index, c), extra))
      .targets.segments.map((s) => s.key)
      .sort()

  it('zoomed out only High targets', () => {
    expect(keys(OUT, { x: 50, y: 1 })).toEqual(['lw0:s0'])
  })

  it('without classes the zoom floors keep Normal (snapping as before but for short strokes)', () => {
    const plain = pdfSnapTargets(query({ x: 50, y: 1 }, OUT, contentOf(index)))
    expect(plain.targets.segments.map((s) => s.key).sort()).toEqual(['lw0:s0', 'lw0:s1', 'lw0:s2'])
    expect(plain.snapClass('lw0:s0')).toBeNull()
  })

  it('mid zoom: High and Normal; Low only when nothing better is within the radius', () => {
    // Radius 1.6 mm: at y 1 the structure and the line are near, so the annotation is left out.
    expect(keys(MID, { x: 50, y: 1.5 })).toEqual(['lw0:s0', 'lw0:s1'])
    // A Low target alone within the radius is offered.
    const alone = contentOf(indexOf(linework([{ a: { x: 0, y: 2 }, b: { x: 100, y: 2 } }])), [
      SNAP_CLASS.annotation,
    ])
    expect(pdfSnapPoint(query({ x: 30, y: 2.5 }, MID, alone)).glyph).toBe('nearest')
  })

  it('zoomed in everything', () => {
    // Radius 0.4 mm at 0.05 mm/px: one stroke near; the annotation is offered there.
    expect(keys(IN, { x: 50, y: 2.1 })).toEqual(['lw0:s2'])
  })

  it('a dimension: on for markup tools, off for takeoff tools (R2)', () => {
    const dims = [SNAP_CLASS.structure, SNAP_CLASS.line, SNAP_CLASS.dimension]
    expect(keys(IN, { x: 50, y: 2.1 }, {}, dims)).toEqual(['lw0:s2'])
    expect(keys(IN, { x: 50, y: 2.1 }, { role: 'takeoff' }, dims)).toEqual([])
    expect(keys(IN, { x: 50, y: 2.1 }, { role: 'count' }, dims)).toEqual([])
  })

  it('Count keeps symbols at every zoom; short-stroke floors still apply (R9)', () => {
    const symbols = [SNAP_CLASS.structure, SNAP_CLASS.line, SNAP_CLASS.symbol]
    expect(keys(OUT, { x: 50, y: 2 }, { role: 'count' }, symbols)).toContain('lw0:s2')
    expect(keys(OUT, { x: 50, y: 2 }, {}, symbols)).not.toContain('lw0:s2')
    const tiny = contentOf(indexOf(linework([{ a: { x: 0, y: 0 }, b: { x: 2, y: 0 } }])), [
      SNAP_CLASS.symbol,
    ])
    expect(pdfSnapPoint(query({ x: 1, y: 0.2 }, OUT, tiny, { role: 'count' })).glyph).toBeNull()
  })

  it('Snap to annotation: Always and Never (R6 seam)', () => {
    expect(keys(OUT, { x: 50, y: 2 }, { relevance: 'always' })).toEqual([
      'lw0:s0',
      'lw0:s1',
      'lw0:s2',
    ])
    expect(keys(IN, { x: 50, y: 2.1 }, { relevance: 'never' })).toEqual([])
  })

  it('sheet furniture offers nothing at any zoom, in any mode, for any tool', () => {
    const furniture = [SNAP_CLASS.structure, SNAP_CLASS.line, SNAP_CLASS.furniture]
    const on = { x: 50, y: 2.1 }
    for (const mmPerPixel of [OUT, MID, IN])
      for (const relevance of ['always', 'never'] as const)
        for (const role of ['markup', 'takeoff', 'count'] as const)
          expect(keys(mmPerPixel, on, { relevance, role }, furniture)).not.toContain('lw0:s2')
    const alone = contentOf(indexOf(linework([{ a: { x: 0, y: 2 }, b: { x: 100, y: 2 } }])), [
      SNAP_CLASS.furniture,
    ])
    expect(pdfSnapPoint(query({ x: 0, y: 2 }, IN, alone)).glyph).toBeNull()
    // The line beside it snaps as before.
    expect(keys(IN, { x: 50, y: 1.1 }, {}, furniture)).toEqual(['lw0:s1'])
  })

  it('names the class of a snapped target (R8 seam)', () => {
    const set = pdfSnapTargets(query({ x: 50, y: 2.1 }, IN, contentOf(index, classes)))
    expect(set.snapClass('lw0:s2')).toBe(SNAP_CLASS.annotation)
    expect(set.snapClass('lw0:s2:mid')).toBe(SNAP_CLASS.annotation)
    expect(set.snapClass('intersection:lw0:s0|lw0:s2')).toBe(SNAP_CLASS.annotation)
  })
})

describe('snap relevance: the cap and Tab (SR-3, R5 seam)', () => {
  it('the cap counts only offered targets', () => {
    // 80 tiny strokes nearer the cursor than one long line: the line still gets a place.
    const pieces: Piece[] = []
    for (let k = 0; k < 80; k++)
      pieces.push({ a: { x: 49 + k * 0.02, y: 0.1 }, b: { x: 49 + k * 0.02, y: 0.6 } })
    pieces.push({ a: { x: 0, y: 2 }, b: { x: 100, y: 2 } })
    const index = indexOf(linework(pieces))
    const raw = lineworkTargetSink(index, { x: 50, y: 0.3 }, 3, 64)
    expect(raw.segments.some((s) => s.key === 'lw0:s80')).toBe(false)
    const weighed = lineworkTargetSink(index, { x: 50, y: 0.3 }, 3, 64, undefined, {
      mmPerPixel: OUT,
      radiusMm: 4,
    })
    expect(weighed.segments.map((s) => s.key)).toEqual(['lw0:s80'])
  })

  it('demoted candidates follow the offered ones on request', () => {
    const lw = linework([
      { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      { a: { x: 50, y: -50 }, b: { x: 50, y: 0.5 } },
    ])
    const content = contentOf(indexOf(lw), [SNAP_CLASS.structure, SNAP_CLASS.annotation])
    const at = query({ x: 50.5, y: 0.5 }, OUT, content)
    const offered = pdfSnapCandidates(at)
    expect(offered.every((c) => !c.demoted)).toBe(true)
    const all = pdfSnapCandidates(at, { demoted: true })
    expect(all.length).toBeGreaterThan(offered.length)
    expect(all.filter((c) => c.demoted).map((c) => c.glyph)).toContain('endpoint')
  })
})

describe('snap relevance: the tie-break (SR-3)', () => {
  // Two vertical strokes ending near the cursor: an annotation end 1 px nearer than a structure end.
  const lw = linework([
    { a: { x: 10, y: -20 }, b: { x: 10, y: 0 } },
    { a: { x: 10.05, y: -20 }, b: { x: 10.05, y: 0 } },
  ])
  const content = contentOf(indexOf(lw), [SNAP_CLASS.structure, SNAP_CLASS.annotation])

  it('within the band the more prominent wins', () => {
    const result = pdfSnapPoint(query({ x: 10.06, y: 0.02 }, IN, content))
    expect(result.glyph).toBe('endpoint')
    expect(result.point.x).toBeCloseTo(10, 6)
  })

  it('beyond the band the nearer wins', () => {
    const wide = contentOf(
      indexOf(
        linework([
          { a: { x: 10, y: -20 }, b: { x: 10, y: 0 } },
          { a: { x: 10.3, y: -20 }, b: { x: 10.3, y: 0 } },
        ]),
      ),
      [SNAP_CLASS.structure, SNAP_CLASS.annotation],
    )
    // 6 px apart at 0.05 mm/px; the band is 3 px.
    expect(PDF_SNAP_RELEVANCE.tieBreakPx).toBeLessThan(6)
    const result = pdfSnapPoint(query({ x: 10.3, y: 0.02 }, IN, wide))
    expect(result.point.x).toBeCloseTo(10.3, 6)
  })

  it('the engine without a band is unchanged (the builder)', () => {
    const targets: SnapTargets = {
      points: [
        { key: 'a', point: { x: 0, y: 0 }, weight: 5 },
        { key: 'b', point: { x: 1, y: 0 } },
      ],
      segments: [],
    }
    const core = (t: SnapTargets) =>
      inferPointCore({
        input: { x: 0.9, y: 0 },
        radiusMm: 2,
        start: null,
        ray: null,
        directed: { x: 0.9, y: 0 },
        previousTargetKey: null,
        releaseFactor: 1,
        accepts: () => true,
        targets: t,
      }).targetKey
    expect(core(targets)).toBe('b')
    expect(core({ ...targets, weightBandMm: 1 })).toBe('a')
  })
})
