/**
 * Spot elevations and slab steps on a plan (spot elevations and slab steps; improvement log IL-69;
 * `read_spot_elevations`): each elevation text ("EL -9' - 8"", "-10' - 11"", "T.O. SLAB EL.
 * 100'-6"", "+12.500" on a metric drawing) with its value in mm and the point it is for (the far
 * end of its leader, at a dot or arrow when one is drawn), and the step lines between slab zones
 * (long lines with short ticks along one side). Pure: text runs and linework in page millimetres
 * in.
 *
 * - **Elevations:** a phrase that reads whole as an elevation with a prefix (`EL.`, `T.O.S.`,
 *   `TOS=`, `T/SLAB`, `FFL`, `SSL`, `RL`), or as a signed length (`-10' - 11"`, `+91'-0"`);
 *   unsigned lengths without a prefix are dimensions, and an elevation in a note's sentence (a
 *   unit or qualifier after it, a sentence before it: `inNoteSentence`) is none.
 * - **Leader:** a straight line with an end on the text's box (within `SPOT_SEARCH.touchMm`),
 *   followed through up to three pieces that join end to end; its last end is the target. A
 *   leader ending at a dot (a small circle or fill) wins over one that does not. Without a leader
 *   the target is the text's centre (low confidence).
 * - **Steps:** a line at least `minStepRealMm` long at the scale where it is (`ratioAt`), else
 *   `minStepMm` on paper, with at least `minTicks` short pieces (ticks) touching it, crossing it
 *   at a steep angle, nearly all on one side.
 * - **A point's slab top** (`slabTopAt`): the nearest elevation whose target is reached from the
 *   point without crossing a step line.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import { type BareNumberUnit, parseElevationText } from './drawn-lengths'
import { boxCenter, boxContains, type DrawingLine, padBox, straightLines } from './frame'
import { inNoteSentence, textPhrases } from './text-phrases'

export const SPOT_SEARCH = Object.freeze({
  /** A leader's end lies this close to the text's box, paper mm. */
  touchMm: 1.5,
  /** Leader pieces join within this, paper mm. */
  joinMm: 0.3,
  /** A dot at the leader's end: a circle or fill this small (radius, half side), within `touchMm`. */
  dotMm: 1.5,
  /** Step lines are at least this long, paper mm (where the scale is not known). */
  minStepMm: 15,
  /** The same in real mm, where the scale is known: 1.44 m (15 mm at 1/8" = 1'-0"). */
  minStepRealMm: 1440,
  /** Ticks are this long, paper mm. */
  minTickMm: 0.5,
  maxTickMm: 4,
  /** A tick's end lies this close to its step line, paper mm. */
  tickTouchMm: 0.35,
  minTicks: 4,
  /** This share of the ticks at least lies on one side. */
  oneSide: 0.8,
})

export type SpotConfidence = 'high' | 'medium' | 'low'

export interface SpotElevation {
  text: string
  valueMm: number
  /** Named an elevation by a prefix (EL, ELEV., T.O. … EL.). */
  prefixed: boolean
  boxMm: PdfBox
  /** The point the elevation is for: the leader's end, else the text's centre. */
  target: Point2
  /** The leader's points from the text to the target; empty without one. */
  leader: Point2[]
  /** A dot or arrow is drawn at the target. */
  dot: boolean
  confidence: SpotConfidence
}

export interface SlabStep {
  a: Point2
  b: Point2
  ticks: number
  /** The side the ticks are on: a unit normal of the line. */
  side: Point2
}

export interface SpotElevationsInput {
  runs: readonly PdfTextRun[]
  linework: PageLinework | null
  box?: PdfBox
  /**
   * What a bare number means (metres on a metric drawing); default nothing. `metres-to-mm`: a bare
   * number reads as metres only when written to the millimetre, with three decimals (`+12.500`,
   * `FFL ±0.000`), as metric elevations are; whole numbers and decimal feet (`98.75`) stay unread.
   * For a page whose unit is not known (the drawing index's `spots` pass).
   */
  bare?: BareNumberUnit | 'metres-to-mm'
  /** The scale at a point (real mm per paper mm, null unknown): step lengths follow it. */
  ratioAt?: (p: Point2) => number | null
}

/** A number written to the millimetre in metres, at the end of an elevation's text. */
const METRES_TO_MM = /(?:^|[^\d.])\d+\.\d{3}$/

export interface SpotElevationsResult {
  spots: SpotElevation[]
  steps: SlabStep[]
}

const SIGNED = /^\s*[+\-±−–]/

const distanceToBox = (p: Point2, box: PdfBox) =>
  Math.hypot(
    Math.max(box.minX - p.x, 0, p.x - box.maxX),
    Math.max(box.minY - p.y, 0, p.y - box.maxY),
  )

const length = (line: DrawingLine) => Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y)
const near = (p: Point2, q: Point2, tolerance: number) =>
  Math.abs(p.x - q.x) <= tolerance && Math.abs(p.y - q.y) <= tolerance

/** A grid of line ends, for the leaders' and ticks' local questions. */
class EndGrid {
  private readonly cells = new Map<string, number[]>()
  constructor(
    private readonly lines: readonly DrawingLine[],
    private readonly cell = 5,
  ) {
    lines.forEach((line, i) => {
      for (const p of [line.a, line.b]) {
        const key = this.key(p.x, p.y)
        const list = this.cells.get(key)
        if (list) list.push(i)
        else this.cells.set(key, [i])
      }
    })
  }
  private key(x: number, y: number) {
    return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`
  }
  /** Lines with an end within `box`, each once. */
  query(box: PdfBox): number[] {
    const out = new Set<number>()
    for (let x = Math.floor(box.minX / this.cell); x <= Math.floor(box.maxX / this.cell); x++)
      for (let y = Math.floor(box.minY / this.cell); y <= Math.floor(box.maxY / this.cell); y++)
        for (const i of this.cells.get(`${x},${y}`) ?? []) {
          const line = this.lines[i]
          if (
            [line.a, line.b].some(
              (p) => p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY,
            )
          )
            out.add(i)
        }
    return [...out]
  }
}

/** Small dots of the linework: circles and filled shapes, as centres with their size. */
export function dotsOf(linework: PageLinework): { at: Point2; size: number }[] {
  const dots: { at: Point2; size: number }[] = []
  for (const arc of linework.arcs)
    if (arc.radiusMm <= SPOT_SEARCH.dotMm && Math.abs(arc.sweep) > Math.PI)
      dots.push({ at: arc.center, size: arc.radiusMm })
  const paths = linework.paths
  if (paths) {
    const c = linework.coords
    for (let p = 0; p < paths.count; p++) {
      const fill = paths.styles[paths.style[p]].fill
      if (fill === null || fill === 'none' || paths.segmentCount[p] === 0) continue
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      const first = paths.firstSegment[p]
      for (let s = first; s < first + paths.segmentCount[p]; s++)
        for (const k of [0, 2]) {
          minX = Math.min(minX, c[4 * s + k])
          maxX = Math.max(maxX, c[4 * s + k])
          minY = Math.min(minY, c[4 * s + k + 1])
          maxY = Math.max(maxY, c[4 * s + k + 1])
        }
      const half = Math.max(maxX - minX, maxY - minY) / 2
      if (half <= SPOT_SEARCH.dotMm)
        dots.push({ at: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, size: half })
    }
  }
  return dots
}

/** The spot elevations and slab steps of a page (see the file comment). */
export function readSpotElevations(input: SpotElevationsInput): SpotElevationsResult {
  const lines = straightLines(input.linework, true)
  const grid = new EndGrid(lines)
  const dots = input.linework ? dotsOf(input.linework) : []
  const dotAt = (p: Point2) =>
    dots.some((dot) => Math.hypot(dot.at.x - p.x, dot.at.y - p.y) <= dot.size + SPOT_SEARCH.touchMm)
  const spots: SpotElevation[] = []
  const phrases = textPhrases(input.runs, input.box ? { box: input.box } : {})
  for (const phrase of phrases) {
    const text = phrase.text.trim()
    const bare =
      input.bare === 'metres-to-mm' ? (METRES_TO_MM.test(text) ? 'm' : null) : (input.bare ?? null)
    const read = parseElevationText(text, bare)
    if (!read || !(read.prefixed || SIGNED.test(text))) continue
    // A signed length in a note's sentence ("SLAB STEPS DOWN" "+4'" "MIN.") is no spot.
    if (inNoteSentence(phrase, phrases)) continue
    const box = phrase.box
    // Leaders: pieces with an end on the text's box, followed end to end.
    let best: { points: Point2[]; dot: boolean } | null = null
    for (const i of grid.query(padBox(box, SPOT_SEARCH.touchMm))) {
      const line = lines[i]
      if (length(line) < 2) continue
      const da = distanceToBox(line.a, box)
      const db = distanceToBox(line.b, box)
      const [start, end] = da <= db ? [line.a, line.b] : [line.b, line.a]
      if (Math.min(da, db) > SPOT_SEARCH.touchMm || distanceToBox(end, box) <= SPOT_SEARCH.touchMm)
        continue
      const points = [start, end]
      const used = new Set([i])
      for (let hop = 0; hop < 2; hop++) {
        const tip = points[points.length - 1]
        const next = grid
          .query(padBox({ minX: tip.x, minY: tip.y, maxX: tip.x, maxY: tip.y }, SPOT_SEARCH.joinMm))
          .find((k) => !used.has(k) && length(lines[k]) >= 0.5)
        if (next === undefined) break
        used.add(next)
        const other = near(lines[next].a, tip, SPOT_SEARCH.joinMm) ? lines[next].b : lines[next].a
        points.push(other)
      }
      const candidate = { points, dot: dotAt(points[points.length - 1]) }
      if (!best || (candidate.dot && !best.dot)) best = candidate
    }
    spots.push({
      text,
      valueMm: Math.round(read.mm * 10) / 10,
      prefixed: read.prefixed,
      boxMm: box,
      target: best ? best.points[best.points.length - 1] : boxCenter(box),
      leader: best?.points ?? [],
      dot: !!best?.dot,
      confidence: best ? (best.dot ? 'high' : 'medium') : 'low',
    })
  }
  return { spots, steps: readSlabSteps(lines, grid, input.box, input.ratioAt) }
}

/** Step lines: long lines with ticks along one side (see the file comment). */
/** A step line's least length on paper at its middle's scale (`minStepRealMm`), else `minStepMm`. */
function minStepAt(line: DrawingLine, ratioAt?: (p: Point2) => number | null): number {
  const ratio = ratioAt?.({ x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 })
  return ratio && ratio > 0 ? SPOT_SEARCH.minStepRealMm / ratio : SPOT_SEARCH.minStepMm
}

function readSlabSteps(
  lines: readonly DrawingLine[],
  grid: EndGrid,
  box: PdfBox | undefined,
  ratioAt?: (p: Point2) => number | null,
): SlabStep[] {
  const steps: SlabStep[] = []
  for (const [i, line] of lines.entries()) {
    const long = length(line)
    // Lines under a millimetre are left out before the scale is asked for.
    if (long < 1 || long < minStepAt(line, ratioAt)) continue
    if (box && !boxContains(box, { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 }))
      continue
    const ux = (line.b.x - line.a.x) / long
    const uy = (line.b.y - line.a.y) / long
    const nx = -uy
    const ny = ux
    let left = 0
    let right = 0
    const area = padBox(
      {
        minX: Math.min(line.a.x, line.b.x),
        minY: Math.min(line.a.y, line.b.y),
        maxX: Math.max(line.a.x, line.b.x),
        maxY: Math.max(line.a.y, line.b.y),
      },
      SPOT_SEARCH.tickTouchMm,
    )
    for (const k of grid.query(area)) {
      if (k === i) continue
      const tick = lines[k]
      const size = length(tick)
      if (size < SPOT_SEARCH.minTickMm || size > SPOT_SEARCH.maxTickMm) continue
      const tx = (tick.b.x - tick.a.x) / size
      const ty = (tick.b.y - tick.a.y) / size
      // Steep to the line: at least 30° off it.
      if (Math.abs(tx * ux + ty * uy) > Math.cos(Math.PI / 6)) continue
      for (const [on, off] of [
        [tick.a, tick.b],
        [tick.b, tick.a],
      ] as const) {
        const rx = on.x - line.a.x
        const ry = on.y - line.a.y
        const along = rx * ux + ry * uy
        const across = rx * nx + ry * ny
        if (along < 0 || along > long || Math.abs(across) > SPOT_SEARCH.tickTouchMm) continue
        const side = (off.x - line.a.x) * nx + (off.y - line.a.y) * ny
        if (side > 0) left++
        else right++
        break
      }
    }
    const ticks = left + right
    if (ticks < SPOT_SEARCH.minTicks || Math.max(left, right) < SPOT_SEARCH.oneSide * ticks)
      continue
    const sign = left >= right ? 1 : -1
    steps.push({ a: line.a, b: line.b, ticks, side: { x: sign * nx, y: sign * ny } })
  }
  return steps
}

/** Whether segments p→q and a→b cross. */
function crosses(p: Point2, q: Point2, a: Point2, b: Point2): boolean {
  const d = (u: Point2, v: Point2, w: Point2) =>
    (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x)
  const d1 = d(a, b, p)
  const d2 = d(a, b, q)
  const d3 = d(p, q, a)
  const d4 = d(p, q, b)
  return d1 * d2 < 0 && d3 * d4 < 0
}

/**
 * The slab top at `point`: the nearest spot elevation reached without crossing a step line (null
 * when none), and the nearest one at all when that one is across a step.
 */
export function slabTopAt(
  point: Point2,
  result: SpotElevationsResult,
): {
  spot: SpotElevation | null
  distanceMm: number | null
  nearestAcrossStep: SpotElevation | null
} {
  const ranked = result.spots
    .map((spot) => ({
      spot,
      distance: Math.hypot(spot.target.x - point.x, spot.target.y - point.y),
    }))
    .sort((a, b) => a.distance - b.distance)
  const open = ranked.find(
    ({ spot }) => !result.steps.some((step) => crosses(point, spot.target, step.a, step.b)),
  )
  const nearest = ranked[0]
  return {
    spot: open?.spot ?? null,
    distanceMm: open ? open.distance : null,
    nearestAcrossStep: nearest && nearest.spot !== open?.spot ? nearest.spot : null,
  }
}
