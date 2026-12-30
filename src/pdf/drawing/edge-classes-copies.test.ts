/**
 * The per-position and per-copy shortcuts of `edgeClusters` and `smallHatch` (TOWER2's stacked
 * copies) give exactly what asking per end and per stroke gave: checked against the earlier code,
 * kept here as the reference, on a page with copies, reversed copies, zero-length strokes, hatch
 * and fills, with and without `index.has`.
 */
import { describe, expect, it } from 'vitest'
import { PDF_REGION_SYMBOLS } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { LINEWORK_CURVE, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import {
  EDGE_CLASS,
  type EdgeCluster,
  edgeClusters,
  shapeHash,
  smallHatch,
  strokeWeightMm,
} from './edge-classes'
import { type SegmentIndex, segmentIndex } from './segment-index'
import { DrawnPage } from './test-fixtures'

const P = PDF_REGION_SYMBOLS
const grow = (box: PdfBox, by: number): PdfBox => ({
  minX: box.minX - by,
  minY: box.minY - by,
  maxX: box.maxX + by,
  maxY: box.maxY + by,
})
const span = (box: PdfBox) => Math.max(box.maxX - box.minX, box.maxY - box.minY)

/** A seeded generator (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A page of short strokes, hatch rows and fills, each drawn up to three times, some reversed. */
function stackedPage(seed: number): PageLinework {
  const rand = random(seed)
  const page = new DrawnPage()
  const snap = (v: number) => Math.round(v * 4) / 4
  const copies = () => 1 + Math.floor(rand() * 3)
  for (let i = 0; i < 160; i++) {
    const ax = snap(rand() * 60)
    const ay = snap(rand() * 60)
    const bx = rand() < 0.1 ? ax : snap(ax + (rand() - 0.5) * 12)
    const by = rand() < 0.1 ? ay : snap(ay + (rand() - 0.5) * 12)
    const width = rand() < 0.3 ? 0.5 : 0.18
    for (let k = copies(); k > 0; k--)
      if (rand() < 0.3) page.segment(bx, by, ax, ay, { widthMm: width })
      else page.segment(ax, ay, bx, by, { widthMm: width })
  }
  // Hatch rows: short parallel strokes evenly spaced, some stacked (a stacked row is no hatch:
  // its copies are no spacing), apart from the strokes above.
  for (let row = 0; row < 4; row++) {
    const x0 = 100 + 20 * row
    const y0 = 100
    for (let i = 0; i < 7; i++)
      for (let k = row < 2 ? copies() : 1; k > 0; k--) page.segment(x0 + i, y0, x0 + i + 2, y0 + 2)
  }
  for (let i = 0; i < 6; i++) {
    const x = snap(rand() * 50)
    const y = snap(rand() * 50)
    for (let k = copies(); k > 0; k--)
      page.fill([
        [
          [x, y],
          [x + 4, y],
          [x + 4, y + 3],
          [x, y + 3],
        ],
      ])
  }
  return page.linework()
}

/** Classes as `PageEdges` might give them: mostly lines, some walls, contacts and others. */
function classesOf(linework: PageLinework, seed: number): Uint8Array {
  const rand = random(seed)
  const out = new Uint8Array(linework.segmentCount)
  const pick = [
    EDGE_CLASS.line,
    EDGE_CLASS.line,
    EDGE_CLASS.line,
    EDGE_CLASS.wall,
    EDGE_CLASS.structuralDashed,
    EDGE_CLASS.annotation,
    EDGE_CLASS.none,
  ]
  // Copies mostly share a class, as the classes of a page do.
  const byKey = new Map<string, number>()
  const c = linework.coords
  for (let s = 0; s < out.length; s++) {
    const key = `${c[4 * s]},${c[4 * s + 1]},${c[4 * s + 2]},${c[4 * s + 3]}`
    const known = byKey.get(key)
    out[s] = known !== undefined && rand() < 0.8 ? known : pick[Math.floor(rand() * pick.length)]
    byKey.set(key, out[s])
  }
  return out
}

const withoutHas = (index: SegmentIndex): SegmentIndex => ({
  linework: index.linework,
  query: (box) => index.query(box),
})

describe('edge classes on stacked copies (exact shortcuts)', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    it(`clusters and hatch as asked per end and per stroke (page ${seed})`, () => {
      const linework = stackedPage(seed)
      const classes = classesOf(linework, seed + 100)
      let hatched = 0
      let joined = 0
      for (const index of [
        segmentIndex(linework, { curves: true }),
        segmentIndex(linework, { curves: true, hatch: true, cellMm: 3 }),
      ]) {
        for (const joinMm of [0.35, 1.2]) {
          const want = referenceEdgeClusters(linework, index, classes, joinMm)
          joined += want.clusters.filter((cluster) => cluster.segments.length > 1).length
          expect(edgeClusters(linework, index, classes, joinMm)).toEqual(want)
          expect(edgeClusters(linework, withoutHas(index), classes, joinMm)).toEqual(want)
        }
        const widths = new Float32Array(linework.segmentCount).fill(0.18)
        const filled = new Uint8Array(linework.segmentCount)
        for (let s = 0; s < filled.length; s++) if (classes[s] === EDGE_CLASS.wall) filled[s] = 1
        for (const structureMm of [null, 0.5]) {
          const want = [...referenceSmallHatch(linework, index, widths, structureMm, filled)].sort()
          if (structureMm === null) hatched += want.length
          expect([...smallHatch(linework, index, widths, structureMm, filled)].sort()).toEqual(want)
          expect(
            [...smallHatch(linework, withoutHas(index), widths, structureMm, filled)].sort(),
          ).toEqual(want)
        }
      }
      // The page is no trivial one: hatch found, lines joined.
      expect(hatched).toBeGreaterThan(0)
      expect(joined).toBeGreaterThan(0)
    })
  }
})

// ── The earlier code (before October 23), the reference ──

function referenceSmallHatch(
  linework: PageLinework,
  index: SegmentIndex,
  widths: Float32Array,
  structureMm: number | null,
  filled: Uint8Array,
): Set<number> {
  const c = linework.coords
  const n = linework.segmentCount
  const ok = (s: number) => {
    if (linework.segmentFlags[s] & (LINEWORK_HATCH | LINEWORK_CURVE)) return false
    if (filled[s]) return false
    if (structureMm !== null && widths[s] > 0 && strokeWeightMm(widths[s]) >= structureMm)
      return false
    const length = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
    return length >= 0.5 && length <= P.hatchMaxLengthMm
  }
  const parent = new Int32Array(n).map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const cosParallel = Math.cos((P.hatchParallelDeg * Math.PI) / 180)
  const candidates: number[] = []
  for (let s = 0; s < n; s++) {
    if (!ok(s)) continue
    candidates.push(s)
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    const length = Math.hypot(bx - ax, by - ay)
    const u = { x: (bx - ax) / length, y: (by - ay) / length }
    const box = grow(
      {
        minX: Math.min(ax, bx),
        minY: Math.min(ay, by),
        maxX: Math.max(ax, bx),
        maxY: Math.max(ay, by),
      },
      P.hatchMaxSpacingMm,
    )
    for (const t of index.query(box)) {
      if (t <= s || !ok(t)) continue
      const tx = c[4 * t + 2] - c[4 * t]
      const ty = c[4 * t + 3] - c[4 * t + 1]
      const tl = Math.hypot(tx, ty)
      if (Math.abs((tx * u.x + ty * u.y) / tl) < cosParallel) continue
      if (tl < 0.6 * length || tl > length / 0.6) continue
      // Offset across and overlap along.
      const mx = (c[4 * t] + c[4 * t + 2]) / 2 - ax
      const my = (c[4 * t + 1] + c[4 * t + 3]) / 2 - ay
      const across = Math.abs(mx * u.y - my * u.x)
      if (across < 0.15 || across > P.hatchMaxSpacingMm) continue
      const along = mx * u.x + my * u.y
      if (along < -0.25 * length || along > 1.25 * length) continue
      parent[root(t)] = root(s)
    }
  }
  const groups = new Map<number, number[]>()
  for (const s of candidates) {
    const r = root(s)
    const list = groups.get(r)
    if (list) list.push(s)
    else groups.set(r, [s])
  }
  const out = new Set<number>()
  for (const list of groups.values()) {
    if (list.length < P.hatchMinCount) continue
    // Evenly spaced: the offsets across the first stroke's direction.
    const s = list[0]
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const l = Math.hypot(c[4 * s + 2] - ax, c[4 * s + 3] - ay)
    const u = { x: (c[4 * s + 2] - ax) / l, y: (c[4 * s + 3] - ay) / l }
    const offsets = list
      .map((t) => {
        const mx = (c[4 * t] + c[4 * t + 2]) / 2 - ax
        const my = (c[4 * t + 1] + c[4 * t + 3]) / 2 - ay
        return mx * u.y - my * u.x
      })
      .sort((a, b) => a - b)
    const gaps: number[] = []
    for (let i = 1; i < offsets.length; i++) gaps.push(offsets[i] - offsets[i - 1])
    const sorted = [...gaps].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    if (median < 0.15) continue
    const even = gaps.filter((g) => Math.abs(g - median) <= 0.35 * median).length
    if (even < 0.7 * gaps.length) continue
    for (const t of list) out.add(t)
  }
  return out
}

function referenceEdgeClusters(
  linework: PageLinework,
  index: SegmentIndex,
  classes: Uint8Array,
  joinMm: number,
): { clusters: EdgeCluster[]; clusterOf: Int32Array } {
  const c = linework.coords
  const n = linework.segmentCount
  const parent = new Int32Array(n).map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const isLine = (s: number) => classes[s] === EDGE_CLASS.line
  const isContact = (s: number) =>
    classes[s] === EDGE_CLASS.wall ||
    classes[s] === EDGE_CLASS.structuralDashed ||
    classes[s] === EDGE_CLASS.match ||
    classes[s] === EDGE_CLASS.step
  const touched = new Uint8Array(n)
  const fill = new Uint8Array(n)
  const freeEnds = new Int32Array(n)
  const toSeg = (p: Point2, t: number) => {
    const ax = c[4 * t]
    const ay = c[4 * t + 1]
    const dx = c[4 * t + 2] - ax
    const dy = c[4 * t + 3] - ay
    const l2 = dx * dx + dy * dy
    const k = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / l2))
    return Math.hypot(ax + k * dx - p.x, ay + k * dy - p.y)
  }
  for (let s = 0; s < n; s++) {
    const line = isLine(s)
    if (!line && !isContact(s)) continue
    for (const e of [0, 2]) {
      const p = { x: c[4 * s + e], y: c[4 * s + e + 1] }
      let joined = false
      for (const t of index.query(grow({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, joinMm))) {
        if (t === s) continue
        const tLine = isLine(t)
        const tContact = isContact(t)
        if (!tLine && !tContact) continue
        if (toSeg(p, t) > joinMm) continue
        // Pieces of one arc or one path's corner join the same way.
        joined = true
        if (line && tLine) parent[root(t)] = root(s)
        else if (line && tContact) {
          touched[s] = 1
          if (classes[t] === EDGE_CLASS.wall) fill[s] = 1
        } else if (tLine) {
          touched[t] = 1
          if (classes[s] === EDGE_CLASS.wall) fill[t] = 1
        }
      }
      if (line && !joined) freeEnds[s]++
    }
  }
  const clusterOf = new Int32Array(n).fill(-1)
  const clusters: EdgeCluster[] = []
  const byRoot = new Map<number, number>()
  for (let s = 0; s < n; s++) {
    if (!isLine(s)) continue
    const r = root(s)
    let k = byRoot.get(r)
    if (k === undefined) {
      k = clusters.length
      byRoot.set(r, k)
      clusters.push({
        segments: [],
        box: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
        touches: false,
        touchesFill: false,
        freeEnds: 0,
        hash: null,
        symbol: null,
      })
    }
    const cluster = clusters[k]
    clusterOf[s] = k
    cluster.segments.push(s)
    cluster.touches ||= !!touched[s]
    cluster.touchesFill ||= !!fill[s]
    cluster.freeEnds += freeEnds[s]
    const b = cluster.box
    b.minX = Math.min(b.minX, c[4 * s], c[4 * s + 2])
    b.minY = Math.min(b.minY, c[4 * s + 1], c[4 * s + 3])
    b.maxX = Math.max(b.maxX, c[4 * s], c[4 * s + 2])
    b.maxY = Math.max(b.maxY, c[4 * s + 1], c[4 * s + 3])
  }
  for (const cluster of clusters)
    if (span(cluster.box) <= P.symbolMaxPaperMm)
      cluster.hash = shapeHash(linework, cluster.segments)
  return { clusters, clusterOf }
}
