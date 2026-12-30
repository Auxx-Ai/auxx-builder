/**
 * What on a plan is written over it rather than built: the face map takes every solid line for an
 * edge, so the lines of a drawing's annotation cut rooms into pieces and close faces outside the
 * building. The rooms pass reads the page without them (`planLines`). Pure, page mm; sizes in
 * `PDF_ROOM_LINES`.
 *
 * - **Marks:** a circle round a text (a section, detail or elevation bubble) with its arrow and
 *   split line; a small frame round a text (a room, door or wall tag, a revision triangle), found by
 *   looking from the text's middle in eight directions.
 * - **Leaders and section lines:** a line that ends at a mark, or beside a text with nothing else
 *   there, with the bend that carries it on. A leader from a room's name to another place carries the
 *   name there (`carried`): a closet named beside its room.
 * - **Dimension lines:** a line crossed by two slanted ticks or more, its ticks, and the witness
 *   lines that end just past one.
 * - **Crossed lines:** two lines crossing near their middles whose ends are the corners of a drawn
 *   shape (two of its sides at least are drawn): a void, a recess, a shaft or a lift car. Four rooms
 *   round a crossing of walls have no such sides.
 * - **Dashed boundaries:** heavy dashed lines joined by a rounded corner are a detail's boundary (or
 *   read as match lines); other heavy dashed lines stay (a header, a wall's edge, a match line).
 * - **Gridline pieces:** a solid piece of a line drawn mostly as a gridline or symbol.
 * - **Stair treads:** four parallel lines or more of about one length, evenly spaced as treads are.
 */
import { PDF_ROOM_LINES } from '../../config/pdf-rooms-policy'
import { distance, type Point2, projectPointOnSegment } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { EDGE_CLASS } from './edge-classes'
import { padBox } from './frame'
import type { PageEdges, RegionPage } from './regions'
import { phraseCentre, type TextPhrase } from './text-phrases'

const L = PDF_ROOM_LINES

export interface PlanLines {
  /** The page read without its annotation lines (the same page when it has none). */
  read: RegionPage
  /** The page's phrases, one that a leader carries standing where the leader ends. */
  phrases: readonly TextPhrase[]
  /** Those of `phrases` a leader carried. */
  carried: ReadonlySet<TextPhrase>
}

interface Line {
  a: Point2
  b: Point2
  length: number
}

const around = (p: Point2, reach: number): PdfBox => ({
  minX: p.x - reach,
  minY: p.y - reach,
  maxX: p.x + reach,
  maxY: p.y + reach,
})

/** Where `p` lies on a line: the share along it and the distance off it. */
function onLine(p: Point2, line: Line): { t: number; off: number } {
  const ux = (line.b.x - line.a.x) / line.length
  const uy = (line.b.y - line.a.y) / line.length
  const x = p.x - line.a.x
  const y = p.y - line.a.y
  return { t: (x * ux + y * uy) / line.length, off: Math.abs(x * uy - y * ux) }
}

/** The angle between two lines, degrees, 0 to 90. */
function angleBetween(p: Line, q: Line): number {
  const cos =
    ((p.b.x - p.a.x) * (q.b.x - q.a.x) + (p.b.y - p.a.y) * (q.b.y - q.a.y)) / (p.length * q.length)
  return (Math.acos(Math.min(1, Math.abs(cos))) * 180) / Math.PI
}

/** The segments of a page that are annotation (see the file comment), and the names carried. */
export function annotationLines(
  read: RegionPage,
  phrases: readonly TextPhrase[],
  ratio: number,
): { segments: Set<number>; carried: Map<TextPhrase, Point2> } {
  const { edges } = read
  const { index, linework, classes } = edges
  const c = linework.coords
  const out = new Set<number>()
  const isLine = (s: number) => classes[s] === EDGE_CLASS.line && !read.excluded.has(s)
  const lineOf = (s: number): Line => {
    const a = { x: c[4 * s], y: c[4 * s + 1] }
    const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
    return { a, b, length: Math.max(1e-9, distance(a, b)) }
  }
  const drawn = (s: number) => classes[s] !== EDGE_CLASS.none && classes[s] !== EDGE_CLASS.hatch

  // Marks: bubbles, then small frames.
  const marks = new Set<number>()
  const mark = (s: number) => {
    marks.add(s)
    out.add(s)
  }
  const centres = phrases.map(phraseCentre)
  const cellMm = 10
  const cells = new Map<string, number[]>()
  centres.forEach((p, i) => {
    const key = `${Math.floor(p.x / cellMm)},${Math.floor(p.y / cellMm)}`
    const list = cells.get(key)
    if (list) list.push(i)
    else cells.set(key, [i])
  })
  const textIn = (centre: Point2, reach: number) => {
    const x0 = Math.floor((centre.x - reach) / cellMm)
    const y0 = Math.floor((centre.y - reach) / cellMm)
    for (let x = x0; x <= Math.floor((centre.x + reach) / cellMm); x++)
      for (let y = y0; y <= Math.floor((centre.y + reach) / cellMm); y++)
        for (const i of cells.get(`${x},${y}`) ?? [])
          if (distance(centres[i], centre) <= 0.8 * reach && phrases[i].text.trim().length <= 12)
            return true
    return false
  }
  linework.arcs.forEach((arc, i) => {
    if (arc.radiusMm < L.bubbleMinRadiusMm || arc.radiusMm > L.bubbleMaxRadiusMm) return
    // A circle may be drawn as several arcs, one after the other, each fitted on its own.
    let sweep = 0
    for (let k = i; k < Math.min(i + 4, linework.arcs.length); k++) {
      const next = linework.arcs[k]
      if (distance(next.center, arc.center) > L.bubbleFitShare * arc.radiusMm) break
      if (Math.abs(next.radiusMm - arc.radiusMm) > L.bubbleFitShare * arc.radiusMm) break
      sweep += Math.abs(next.sweep)
    }
    if (sweep < 1.9 * Math.PI) return
    if (!drawn(arc.firstSegment) || !textIn(arc.center, arc.radiusMm)) return
    // Its ring, what lies in it, and its arrow: fills beside it, and lines tangent to it.
    const r = arc.radiusMm
    const reach = L.bubbleArrowShare * r
    for (const s of index.query(around(arc.center, reach))) {
      if (!drawn(s)) continue
      const line = lineOf(s)
      const far = Math.max(distance(line.a, arc.center), distance(line.b, arc.center))
      const slack = L.bubbleFitShare * r
      const arrow =
        far <= reach &&
        (!isLine(s) ||
          (line.length > 0.7 * r && Math.abs(onLine(arc.center, line).off - r) <= 2 * slack))
      if (far <= r + slack || arrow) mark(s)
    }
  })
  phrases.forEach((phrase, i) => {
    if (phrase.text.trim().length > L.tagMaxChars) return
    const box = padBox(phrase.box, L.framePadHeights * phrase.height)
    const near = index.query(box).filter((s) => {
      if (!drawn(s) || classes[s] === EDGE_CLASS.dashed) return false
      const { a, b } = lineOf(s)
      return (
        Math.min(a.x, b.x) >= box.minX &&
        Math.max(a.x, b.x) <= box.maxX &&
        Math.min(a.y, b.y) >= box.minY &&
        Math.max(a.y, b.y) <= box.maxY
      )
    })
    if (near.length < 3) return
    const p = centres[i]
    const reach = box.maxX - box.minX + box.maxY - box.minY
    const hits = new Set<number>()
    for (let k = 0; k < 8; k++) {
      const dx = Math.cos((k * Math.PI) / 4 + 0.1)
      const dy = Math.sin((k * Math.PI) / 4 + 0.1)
      let best = reach
      let hit = -1
      for (const s of near) {
        const { a, b } = lineOf(s)
        const sx = b.x - a.x
        const sy = b.y - a.y
        const den = dx * sy - dy * sx
        if (Math.abs(den) < 1e-9) continue
        const u = ((a.x - p.x) * sy - (a.y - p.y) * sx) / den
        const v = ((a.x - p.x) * dy - (a.y - p.y) * dx) / den
        if (u > 0 && u > best - 1e-9) continue
        if (u <= 0 || v < -0.02 || v > 1.02) continue
        best = u
        hit = s
      }
      if (hit < 0) return
      hits.add(hit)
    }
    // The frame's pieces the rays missed: joined to those hit.
    const frame = [...hits]
    for (let k = 0; k < frame.length; k++) {
      const { a, b } = lineOf(frame[k])
      for (const s of near) {
        if (hits.has(s)) continue
        const other = lineOf(s)
        if (
          [a, b].some((e) => distance(e, other.a) < L.joinMm || distance(e, other.b) < L.joinMm)
        ) {
          hits.add(s)
          frame.push(s)
        }
      }
    }
    for (const s of frame) mark(s)
  })

  // Leaders and section lines: a line's end at a mark, or beside a text with nothing else there.
  const others = (p: Point2, own: number, reach: number) =>
    index.query(around(p, reach)).filter((s) => {
      if (s === own || !drawn(s)) return false
      const line = lineOf(s)
      const { t } = onLine(p, line)
      const at = {
        x: line.a.x + Math.max(0, Math.min(1, t)) * (line.b.x - line.a.x),
        y: line.a.y + Math.max(0, Math.min(1, t)) * (line.b.y - line.a.y),
      }
      return distance(p, at) <= reach
    })
  const carried = new Map<TextPhrase, Point2>()
  /** The text a line starts at: nearest its end `p`, the line leading away from it. */
  const besideText = (p: Point2, away: Point2) => {
    let best: TextPhrase | null = null
    let bestGap = Infinity
    for (let x = Math.floor((p.x - 40) / cellMm); x <= Math.floor((p.x + 40) / cellMm); x++)
      for (let y = Math.floor((p.y - 40) / cellMm); y <= Math.floor((p.y + 40) / cellMm); y++)
        for (const i of cells.get(`${x},${y}`) ?? []) {
          const { box, height } = phrases[i]
          const gapTo = (q: Point2) =>
            Math.hypot(
              Math.max(box.minX - q.x, 0, q.x - box.maxX),
              Math.max(box.minY - q.y, 0, q.y - box.maxY),
            )
          const gap = gapTo(p)
          if (gap > L.leaderGapHeights * height || gap >= bestGap) continue
          if (gapTo(away) < gap + 0.7 * distance(p, away) - height) continue
          best = phrases[i]
          bestGap = gap
        }
    return best
  }
  /**
   * A leader from its end `from`, with its bends, branches and arrowhead, and where its first way
   * ends; null when it runs into the corner of something drawn (a wall, a counter) or on and on.
   */
  const follow = (s: number, from: Point2, chain: number[] = []): Point2 | null => {
    const line = lineOf(s)
    const end = distance(line.a, from) < distance(line.b, from) ? line.b : line.a
    chain.push(s)
    const joined = others(end, s, L.joinMm).filter((t) => {
      if (chain.includes(t) || marks.has(t) || linework.segmentArcs[t] >= 0) return false
      const { a, b } = lineOf(t)
      return Math.min(distance(a, end), distance(b, end)) <= L.joinMm
    })
    if (joined.length && joined.every((t) => lineOf(t).length <= L.arrowheadMm)) {
      chain.push(...joined.filter(isLine))
      return end
    }
    if (joined.length > 2 || chain.length > 4) return null
    let first = end
    for (const [k, t] of joined.entries()) {
      const to = isLine(t) ? follow(t, end, chain) : null
      if (!to) return null
      if (!k) first = to
    }
    return first
  }
  /** Drops the leader starting at `p` along `s`, when it is one. */
  const drop = (s: number, p: Point2) => {
    const chain: number[] = []
    const end = follow(s, p, chain)
    if (end) for (const t of chain) out.add(t)
    return end
  }
  for (let s = 0; s < linework.segmentCount; s++) {
    if (!isLine(s) || out.has(s) || linework.segmentArcs[s] >= 0) continue
    const line = lineOf(s)
    if (line.length < L.leaderMinMm) continue
    for (const from of ['a', 'b'] as const) {
      const p = line[from]
      const away = line[from === 'a' ? 'b' : 'a']
      const touching = others(p, s, L.touchMm)
      if (touching.length) {
        if (touching.every((t) => marks.has(t)) && drop(s, p)) break
        continue
      }
      const text = besideText(p, away)
      if (!text) continue
      const end = drop(s, p)
      if (!end) continue
      // A leader ending by its own text (a frame's stub, a dimension's) points nowhere else.
      const { box, height } = text
      const clear = padBox(box, L.leaderCarryHeights * height)
      if (end.x < clear.minX || end.x > clear.maxX || end.y < clear.minY || end.y > clear.maxY)
        carried.set(text, end)
      break
    }
  }

  // Dimension lines: strokes with two slanted ticks or more, and the witness lines at the ticks.
  const ticksOf = new Map<number, { at: Point2; s: number }[]>()
  for (let s = 0; s < linework.segmentCount; s++) {
    if (!drawn(s) || classes[s] === EDGE_CLASS.wall || linework.segmentArcs[s] >= 0) continue
    const tick = lineOf(s)
    if (tick.length < L.tickMinMm || tick.length > L.tickMaxMm) continue
    const at = { x: (tick.a.x + tick.b.x) / 2, y: (tick.a.y + tick.b.y) / 2 }
    for (const t of index.query(around(at, 0.2))) {
      if (t === s || !drawn(t)) continue
      const line = lineOf(t)
      if (line.length < 1.5 * tick.length) continue
      const { off, t: share } = onLine(at, line)
      if (off > 0.2 || share < -0.02 || share > 1.02) continue
      if (Math.abs(angleBetween(tick, line) - 45) > L.tickSlantDeg) continue
      const list = ticksOf.get(t)
      if (list) list.push({ at, s })
      else ticksOf.set(t, [{ at, s }])
    }
  }
  const dims = [...ticksOf].filter(([, ticks]) =>
    ticks.some(
      (k) =>
        distance(k.at, ticks[0].at) > L.tickMaxMm / 2 &&
        angleBetween(lineOf(k.s), lineOf(ticks[0].s)) < 3,
    ),
  )
  for (const [t, ticks] of dims) {
    out.add(t)
    for (const { s } of ticks) out.add(s)
  }
  for (const [t, ticks] of dims) {
    const dim = lineOf(t)
    for (const { at } of ticks)
      for (const s of index.query(around(at, 0.2))) {
        if (!isLine(s) || out.has(s)) continue
        const line = lineOf(s)
        const { off, t: share } = onLine(at, line)
        if (off > 0.25 || share < -0.02 || share > 1.02 || angleBetween(line, dim) < 50) continue
        const free = [line.a, line.b].some(
          (e) =>
            distance(e, at) <= L.witnessPastMm &&
            others(e, s, 0.15).every((k) => out.has(k) || angleBetween(lineOf(k), line) < 1),
        )
        if (free) out.add(s)
      }
  }

  // Crossed lines from corner to corner.
  const sideDrawn = (p: Point2, q: Point2, own: ReadonlySet<number>) => {
    let on = 0
    for (let k = 1; k <= 7; k++) {
      const at = { x: p.x + ((q.x - p.x) * k) / 8, y: p.y + ((q.y - p.y) * k) / 8 }
      const side: Line = { a: p, b: q, length: Math.max(1e-9, distance(p, q)) }
      if (
        index.query(around(at, L.crossSideMm)).some((s) => {
          if (own.has(s) || !drawn(s)) return false
          const line = lineOf(s)
          const { off, t } = onLine(at, line)
          return off <= L.crossSideMm && t > -0.05 && t < 1.05 && angleBetween(line, side) <= 8
        })
      )
        on++
    }
    return on >= 5
  }
  const long = edges.strokes.filter(
    (stroke) =>
      distance(stroke.a, stroke.b) * ratio >= L.crossMinRealMm && stroke.segments.some(isLine),
  )
  const strokeAt = new Map<number, (typeof long)[number]>()
  for (const stroke of long) for (const s of stroke.segments) strokeAt.set(s, stroke)
  const seen = new Set<string>()
  for (const stroke of long) {
    const line: Line = { ...stroke, length: distance(stroke.a, stroke.b) }
    const mid = { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 }
    // The other crosses in the middle fifth: looked for at points along it.
    const steps = Math.max(1, Math.ceil((L.crossMiddleShare * line.length) / 4))
    const partners = new Set<(typeof long)[number]>()
    for (let k = -steps; k <= steps; k++) {
      const f = ((k / steps) * L.crossMiddleShare) / 1
      const at = { x: mid.x + f * (line.b.x - line.a.x), y: mid.y + f * (line.b.y - line.a.y) }
      for (const s of index.query(around(at, 2.1))) {
        const other = strokeAt.get(s)
        if (other && other !== stroke) partners.add(other)
      }
    }
    for (const other of partners) {
      const key = [stroke.segments[0], other.segments[0]].sort((p, q) => p - q).join(':')
      if (seen.has(key)) continue
      seen.add(key)
      const cross: Line = { ...other, length: distance(other.a, other.b) }
      if (cross.length < 0.6 * line.length || cross.length > line.length / 0.6) continue
      if (angleBetween(line, cross) < 8) continue
      const ux = line.b.x - line.a.x
      const uy = line.b.y - line.a.y
      const vx = cross.b.x - cross.a.x
      const vy = cross.b.y - cross.a.y
      const den = ux * vy - uy * vx
      const t = ((cross.a.x - line.a.x) * vy - (cross.a.y - line.a.y) * vx) / den
      const u = ((cross.a.x - line.a.x) * uy - (cross.a.y - line.a.y) * ux) / den
      if (Math.abs(t - 0.5) > L.crossMiddleShare || Math.abs(u - 0.5) > L.crossMiddleShare) continue
      const own = new Set([...stroke.segments, ...other.segments])
      const corners = [line.a, cross.a, line.b, cross.b]
      const sides = corners.filter((p, k) => sideDrawn(p, corners[(k + 1) % 4], own)).length
      if (sides < 2) continue
      for (const s of own) if (isLine(s)) out.add(s)
    }
  }

  // Dashed boundaries: what rounded corners join.
  const dashed = [
    ...edges.matchLines,
    ...edges.strokes.filter((stroke) =>
      stroke.segments.some((s) => classes[s] === EDGE_CLASS.structuralDashed),
    ),
  ].map((line) => ({ ...line, length: Math.max(1e-9, distance(line.a, line.b)) }))
  dashed.forEach((line, i) => {
    for (const other of dashed.slice(i + 1)) {
      if (angleBetween(line, other) < 60) continue
      for (const e of [line.a, line.b])
        for (const f of [other.a, other.b]) {
          // Both stop short of where they would meet, and solid pieces turn the corner.
          const gap = distance(e, f)
          if (gap > L.dashedCornerMm) continue
          if (onLine(e, other).off < L.dashedCornerMinMm) continue
          if (onLine(f, line).off < L.dashedCornerMinMm) continue
          const mid = { x: (e.x + f.x) / 2, y: (e.y + f.y) / 2 }
          const turn = index.query(around(mid, gap / 2)).filter((s) => {
            const { a, b } = lineOf(s)
            return isLine(s) && Math.max(distance(a, mid), distance(b, mid)) <= 0.75 * gap
          })
          if (!turn.length) continue
          for (const s of [...turn, ...line.segments, ...other.segments]) out.add(s)
        }
    }
  })

  // Solid pieces of a line drawn mostly as a gridline or symbol.
  for (const stroke of edges.strokes) {
    if (stroke.segments.length < 3) continue
    let all = 0
    let noted = 0
    for (const s of stroke.segments) {
      const { length } = lineOf(s)
      all += length
      if (classes[s] === EDGE_CLASS.symbol || classes[s] === EDGE_CLASS.annotation) noted += length
    }
    if (noted > 0.6 * all) for (const s of stroke.segments) if (isLine(s)) out.add(s)
  }

  for (const s of treads(edges, isLine, lineOf, ratio)) out.add(s)
  return { segments: out, carried }
}

/** Stair treads: parallel lines side by side, evenly spaced (see the file comment). */
function treads(
  edges: PageEdges,
  isLine: (s: number) => boolean,
  lineOf: (s: number) => Line,
  ratio: number,
): Set<number> {
  const out = new Set<number>()
  const { index, linework } = edges
  const min = L.treadMinRealMm / ratio
  const max = L.treadMaxRealMm / ratio
  const fits = (s: number) => {
    if (!isLine(s) || linework.segmentArcs[s] >= 0) return false
    const real = lineOf(s).length * ratio
    return real >= L.treadMinLengthRealMm && real <= L.treadMaxLengthRealMm
  }
  /** The next tread beside `s` on one side, at `pitch` when known. */
  const beside = (s: number, sign: number, pitch: number | null) => {
    const line = lineOf(s)
    const flip =
      line.b.x < line.a.x - 1e-6 || (Math.abs(line.b.x - line.a.x) <= 1e-6 && line.b.y < line.a.y)
    const k = (flip ? -sign : sign) / line.length
    const n = { x: -(line.b.y - line.a.y) * k, y: (line.b.x - line.a.x) * k }
    const mid = { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 }
    const lo = pitch === null ? min : pitch * 0.94
    const hi = pitch === null ? max : pitch * 1.06
    const at = { x: mid.x + (n.x * (lo + hi)) / 2, y: mid.y + (n.y * (lo + hi)) / 2 }
    let best: { s: number; off: number } | null = null
    for (const t of index.query(around(at, (hi - lo) / 2 + 0.05))) {
      if (t === s || !fits(t)) continue
      const other = lineOf(t)
      if (angleBetween(line, other) > 1) continue
      if (Math.abs(other.length - line.length) > 0.2 * line.length) continue
      const m = { x: (other.a.x + other.b.x) / 2 - mid.x, y: (other.a.y + other.b.y) / 2 - mid.y }
      const off = m.x * n.x + m.y * n.y
      if (off < lo - 0.02 || off > hi + 0.02) continue
      if (Math.abs(m.x * n.y - m.y * n.x) > 0.15 * line.length) continue
      if (!best || off < best.off) best = { s: t, off }
    }
    return best
  }
  for (let s = 0; s < linework.segmentCount; s++) {
    if (out.has(s) || !fits(s)) continue
    const first = beside(s, 1, null)
    if (!first) continue
    const chain = [s, first.s]
    for (const sign of [1, -1])
      for (let at = sign > 0 ? first.s : s; ; ) {
        const next = beside(at, sign, first.off)
        if (!next || chain.includes(next.s)) break
        chain.push(next.s)
        at = next.s
      }
    if (chain.length >= L.treadMinCount) for (const t of chain) out.add(t)
  }
  return out
}

/** The page's edges without `segments`: annotation, no edge of a face and no face of a wall. */
function edgesWithout(edges: PageEdges, segments: ReadonlySet<number>): PageEdges {
  const classes = edges.classes.slice()
  const kind = edges.kind.slice()
  for (const s of segments) {
    classes[s] = EDGE_CLASS.annotation
    kind[s] = 0
  }
  const own = {
    classes,
    kind,
    matchLines: edges.matchLines.filter((line) => !line.segments.some((s) => segments.has(s))),
    // What the edges keep of their lines, read again.
    bodies: null,
    stops: new Map(),
    hits: new Map(),
    orthogonal: new Map(),
  }
  const kept = Object.assign(Object.create(Object.getPrototypeOf(edges)), edges, own) as PageEdges
  // A jamb line that ended on an annotation line goes on to the wall behind it.
  const doors = kept.doors.map((door) => ({
    ...door,
    jamb: settled(kept, kept['carryJamb'](door)),
  }))
  return Object.assign(kept, { doors })
}

/**
 * A jamb line with each end that stops short of every edge moved to the nearest one ahead: a hinge
 * drawn a little beside the wall's end, which the line along the jamb misses.
 */
function settled(edges: PageEdges, jamb: { a: Point2; b: Point2 }): { a: Point2; b: Point2 } {
  const c = edges.linework.coords
  const length = distance(jamb.a, jamb.b)
  const reach = L.jambReachShare * length
  const end = (p: Point2, q: Point2): Point2 => {
    let best = p
    let near = reach
    for (const s of edges.index.query(around(p, reach))) {
      if (edges.classes[s] !== EDGE_CLASS.line && edges.classes[s] !== EDGE_CLASS.wall) continue
      const { point, distance: off } = projectPointOnSegment(
        p,
        { x: c[4 * s], y: c[4 * s + 1] },
        { x: c[4 * s + 2], y: c[4 * s + 3] },
      )
      if (off <= L.joinMm) return p
      const ahead = ((point.x - p.x) * (p.x - q.x) + (point.y - p.y) * (p.y - q.y)) / length
      if (off >= near || ahead < 0.7 * off) continue
      near = off
      best = point
    }
    return best
  }
  return length < 1e-6 ? jamb : { a: end(jamb.a, jamb.b), b: end(jamb.b, jamb.a) }
}

/** The page as the rooms pass reads it (see the file comment). */
export function planLines(
  read: RegionPage,
  phrases: readonly TextPhrase[],
  ratio: number,
): PlanLines {
  const { segments, carried } = annotationLines(read, phrases, ratio)
  if (!segments.size) return { read, phrases, carried: new Set() }
  const moves = carriedBlocks(phrases, carried)
  const moved = new Set<TextPhrase>()
  const placed = phrases.map((phrase) => {
    const by = moves.get(phrase)
    if (!by) return phrase
    const there = movedBy(phrase, by)
    moved.add(there)
    return there
  })
  return {
    read: {
      ...read,
      edges: edgesWithout(read.edges, segments),
      excluded: new Set([...read.excluded, ...segments]),
    },
    phrases: placed,
    carried: moved,
  }
}

/** The phrases without those drawn again over themselves for a bold look, which would count twice. */
export function drawnOnce(phrases: readonly TextPhrase[]): TextPhrase[] {
  const kept = new Map<string, TextPhrase[]>()
  return phrases.filter((phrase) => {
    const same = kept.get(phrase.text)
    if (same?.some((p) => distance(p.start, phrase.start) < 0.25 * phrase.height)) return false
    if (same) same.push(phrase)
    else kept.set(phrase.text, [phrase])
    return true
  })
}

/** How far each phrase of a carried name goes: its lines and number, stacked, move together. */
function carriedBlocks(
  phrases: readonly TextPhrase[],
  carried: ReadonlyMap<TextPhrase, Point2>,
): Map<TextPhrase, Point2> {
  const out = new Map<TextPhrase, Point2>()
  for (const [phrase, to] of carried) {
    const from = phraseCentre(phrase)
    const by = { x: to.x - from.x, y: to.y - from.y }
    const block = [phrase]
    for (const line of block)
      for (const other of phrases) {
        if (block.includes(other) || Math.abs(other.height - line.height) > 0.3 * line.height)
          continue
        // Beside it on its line, or above or below it.
        const span = (p: TextPhrase) => {
          const ends = [p.start, p.end].map((e) => e.x * line.dir.x + e.y * line.dir.y)
          return [Math.min(...ends), Math.max(...ends)]
        }
        const [a0, a1] = span(line)
        const [b0, b1] = span(other)
        const gap = Math.max(a0, b0) - Math.min(a1, b1)
        const d = { x: other.start.x - line.start.x, y: other.start.y - line.start.y }
        const up = Math.abs(d.x * line.up.x + d.y * line.up.y)
        if (up > L.leaderBlockHeights * line.height) continue
        if (gap > (up < 0.3 * line.height ? line.height : 0)) continue
        block.push(other)
      }
    for (const line of block) out.set(line, by)
  }
  return out
}

function movedBy(phrase: TextPhrase, d: Point2): TextPhrase {
  const move = (p: Point2) => ({ x: p.x + d.x, y: p.y + d.y })
  const { box } = phrase
  return {
    ...phrase,
    start: move(phrase.start),
    end: move(phrase.end),
    box: { minX: box.minX + d.x, minY: box.minY + d.y, maxX: box.maxX + d.x, maxY: box.maxY + d.y },
  }
}
