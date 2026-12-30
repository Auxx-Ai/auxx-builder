/**
 * The leader engine shared by Auxx Builder and Auxx PDF (signatures by `DLB-C`, implemented by
 * `DLB-G`). Pure plane millimetres: model or sketch-plane mm for the builder
 * (`src/scene/dimension-text-place.ts`), page mm for the PDF app
 * (`src/pdf/markups/label-place.ts`). Callers turn paper sizes (text height) into plane mm before
 * calling. No document, no drawing: canvas and every export draw what it answers, so both apps draw
 * identical leaders.
 *
 * **Frame** (`LabelLeaderFrame`): what is labelled, built by each app from its layout, with the
 * text's default place (`home`) on it. The field names are the builder's `DimensionTextFrame`'s,
 * so that frame is passed as it is (its `textDirection` is ignored; the box carries the direction):
 *
 * - `linear`: a straight dimension line with its two witness points on it (Linear; the PDF app's
 *   Length, from its `axes` frame and witness range).
 * - `arc`: a dimension arc with its angular span (Angular, Arc length).
 * - `radial`: a radius or diameter leader (Radius, Diameter).
 *
 * **Answer** (`LabelLeaderResult`): a leader polyline from the side of the text's box nearest its
 * target, ending at home on the labelled line (DLB4, ATP15; an Arc as chords): `home` projected
 * onto the dimension line (linear) or the leader's line (radial), the arc's middle (arc). The builder lifts
 * `home` off the line to the text's centre (DRC4); offsets, the rule and Extend line read the
 * lifted `home` (DRC5), the leader alone ends on the line. A frame whose home is already on its line
 * (the PDF app's, an unlifted one) ends at `home` itself; or `extend-line`, the dimension line (arc,
 * radial leader) drawn on to the text instead of any leader (DLB2, DLB15); or none.
 *
 * Order of the decision (`labelLeader`):
 * 1. At home (no offset) or `override === 'never'`: none.
 * 2. Extend line (`labelExtendsLine`): the text point within `LABEL_LEADER.extendLineReach` text
 *    heights of the line its home stands on (arc, radial leader) and past a witness (the arc's span;
 *    a radial leader's curve end): `extend-line`, whatever the shape.
 * 3. The rule (`labelLeaderShows`, or the caller's `show` already decided, as the PDF app keeps its
 *    LB19 `labelIsAway`): not shown: none.
 * 4. Home inside the text's box: none. Else the polyline of the shape (`labelLeaderPath`), landing
 *    along the frame's direction at its target on the line (`leaderTarget`) (the dimension line; the arc's tangent; the radial leader).
 *
 * **Shapes** (`labelLeaderPath`):
 * - Line: from the middle of the box's side facing the target, a shoulder along the reading
 *   direction, then straight to the target. With `shoulder: 0` (the PDF app's Line, LB5, kept by
 *   DLB14): straight from where the line from the box's centre to the target leaves the box.
 * - Arc (LB32, moved here from the PDF app unchanged): with a landing direction, it leaves the box
 *   along that line and drops into the target, turning up to 45° off its chord and easing to
 *   straight with the box square over the target, so a drag past it never jumps and the other side
 *   draws the mirror image; without one (an outline, met square) it rises `arcBow` of its chord on
 *   the same side. Chords from the box's edge.
 * - Elbow: from the box along the landing direction (else the reading direction) to the point
 *   square over the target, then square into it; straight down when that corner lies in the box.
 */
import type { LabelLeaderRule, LabelLeaderShape } from '../model/annotation-label'
import {
  add,
  addScaled,
  cross,
  distance,
  dot,
  length,
  perpendicular,
  type Point2,
  projectPointOnSegment,
  scale,
  sub,
} from './vec2'

/** Leader constants, as fractions of the text height unless named otherwise. */
export const LABEL_LEADER = Object.freeze({
  /** Line: the shoulder along the text's reading direction at its side. */
  shoulder: 0.5,
  /** Extend line (DLB15): the text point within this of its home's line counts as on it. */
  extendLineReach: 0.5,
  /** Arc to an outline (no landing direction): its height over its chord, as a share of the chord (LB32). */
  arcBow: 0.14,
  /** Chords of a drawn Arc leader (and of an extended arc). */
  arcChords: 32,
})

/** Halvings that find where an Arc leaves the text's box. */
const ARC_EDGE_STEPS = 16
/** Below this (plane mm, relative to the sizes involved) two points are one. */
const SAME = 1e-9

/** What every frame has: the text's default centre on what is labelled. */
interface LeaderFrameBase {
  /** The text centre without an offset; a leader ends at it projected onto the line (DLB4, ATP15). */
  home: Point2
}

/** What is labelled (see the module comment). */
export type LabelLeaderFrame =
  | (LeaderFrameBase & {
      kind: 'linear'
      /** The dimension line's direction (unit). */
      along: Point2
      /** Its normal (unit), toward the side the text stands at home. */
      across: Point2
      /** Where the two witness (extension) lines meet the dimension line. */
      witness: readonly [Point2, Point2]
      /**
       * Moved away (LB19): the band across the line, frame mm from `home` along `across`, that the
       * witness lines cover (from the measured items to the dimension line, `[min, max]`); a text
       * inside it (grown by one text height on each side) and between the witnesses is not away.
       * Absent: `[0, 0]` (the line only).
       */
      witnessAcross?: readonly [number, number]
    })
  | (LeaderFrameBase & {
      kind: 'arc'
      center: Point2
      radiusMm: number
      /** The arc's middle angle, radians. */
      middleRad: number
      /** Half the arc's sweep, radians (positive). */
      halfSweepRad: number
      /** A full circle (arc length of a circle): no ends, never past a witness. */
      fullCircle: boolean
      /** As `linear`'s, radially (outward positive) from home's radius. */
      witnessAcross?: readonly [number, number]
    })
  | (LeaderFrameBase & {
      kind: 'radial'
      /** Along the leader, from the centre outward (unit). */
      along: Point2
      /** The leader's left normal (unit). */
      across: Point2
      /** The leader as drawn: from the centre (a diameter's far end) to the curve. */
      leader: readonly [Point2, Point2]
    })

/**
 * The text's box: the whole label block (lines above and below, DLB22), centred at `center`,
 * reading along `direction` (unit; its left normal is the text's up). The PDF app passes
 * `{ x: cos(rotationRad), y: sin(rotationRad) }`.
 */
export interface LabelLeaderBox {
  center: Point2
  direction: Point2
  halfWidthMm: number
  halfHeightMm: number
}

/** What `labelLeader` takes. */
export interface LabelLeaderInput {
  frame: LabelLeaderFrame
  /** The text point (its offset applied); equal to `frame.home` when not moved. */
  at: Point2
  /** The box of the whole block; its centre may differ from `at` (lines above and below). */
  box: LabelLeaderBox
  /** One text line's height, plane mm: the shoulder, the extend reach, the witness margin. */
  textHeightMm: number
  /** The whole block's height, plane mm (LB19's "its own height"); absent: `textHeightMm`. */
  blockHeightMm?: number
  /** The shape in force (a label's own over its type's, resolved by the caller). */
  shape: LabelLeaderShape
  /** A label's own `never` (DLB5); a shape here is already resolved into `shape`. */
  override?: 'never'
  /** When the leader shows: the rule to apply, or the caller's decision already taken. */
  show: { rule: LabelLeaderRule } | { shown: boolean }
  /** Line's shoulder, text heights; absent: `LABEL_LEADER.shoulder`; 0: the PDF app's Line. */
  shoulder?: number
}

/** What `labelLeader` answers (see the module comment). */
export type LabelLeaderResult =
  | { kind: 'none' }
  | {
      kind: 'leader'
      shape: LabelLeaderShape
      /** From the box's side to `to`; an Arc as chords. */
      points: Point2[]
      /** The leader's end: `leaderTarget` of the frame (home on the labelled line). */
      to: Point2
    }
  | {
      kind: 'extend-line'
      /** The dimension line (arc as chords, radial leader) from where it ends to the text's box. */
      points: Point2[]
    }

// ── Small geometry ───────────────────────────────────────────────────────────────────────────

/** An angle turned into (-π, π]. */
const wrapAngle = (radians: number): number => Math.atan2(Math.sin(radians), Math.cos(radians))

const polar = (center: Point2, radius: number, radians: number): Point2 => ({
  x: center.x + radius * Math.cos(radians),
  y: center.y + radius * Math.sin(radians),
})

const angleOf = (p: Point2, center: Point2): number => Math.atan2(p.y - center.y, p.x - center.x)

/** `p` in the box's axes: along its reading direction (`u`) and its up (`v`), from its centre. */
function boxCoordinates(box: LabelLeaderBox, p: Point2): { u: number; v: number } {
  const d = sub(p, box.center)
  return { u: dot(d, box.direction), v: dot(d, perpendicular(box.direction)) }
}

/** Whether `p` lies in `box` (its edge included). */
function inBox(box: LabelLeaderBox, p: Point2): boolean {
  const { u, v } = boxCoordinates(box, p)
  return Math.abs(u) <= box.halfWidthMm && Math.abs(v) <= box.halfHeightMm
}

/** Where the segment from `box`'s centre toward `to` leaves the box (null when `to` is in it). */
function boxExit(box: LabelLeaderBox, to: Point2): Point2 | null {
  const { u, v } = boxCoordinates(box, to)
  const t = Math.min(
    Math.abs(u) > 0 ? box.halfWidthMm / Math.abs(u) : Number.POSITIVE_INFINITY,
    Math.abs(v) > 0 ? box.halfHeightMm / Math.abs(v) : Number.POSITIVE_INFINITY,
  )
  return t >= 1 ? null : add(box.center, scale(sub(to, box.center), t))
}

/** The box's four corners. */
function boxCorners(box: LabelLeaderBox): Point2[] {
  const up = perpendicular(box.direction)
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) =>
    addScaled(addScaled(box.center, box.direction, u * box.halfWidthMm), up, v * box.halfHeightMm),
  )
}

/** How far the box reaches from its centre along unit `axis`. */
const boxReach = (box: LabelLeaderBox, axis: Point2): number =>
  Math.abs(dot(axis, box.direction)) * box.halfWidthMm +
  Math.abs(dot(axis, perpendicular(box.direction))) * box.halfHeightMm

/** Whether segments `a`–`b` and `c`–`d` cross or touch. */
function segmentsMeet(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const side = (p: Point2, q: Point2, r: Point2) => Math.sign(cross(sub(q, p), sub(r, p)))
  const d1 = side(c, d, a)
  const d2 = side(c, d, b)
  const d3 = side(a, b, c)
  const d4 = side(a, b, d)
  if (d1 * d2 < 0 && d3 * d4 < 0) return true
  const onSegment = (p: Point2, q: Point2, r: Point2) =>
    Math.min(p.x, q.x) <= r.x &&
    r.x <= Math.max(p.x, q.x) &&
    Math.min(p.y, q.y) <= r.y &&
    r.y <= Math.max(p.y, q.y)
  return (
    (d1 === 0 && onSegment(c, d, a)) ||
    (d2 === 0 && onSegment(c, d, b)) ||
    (d3 === 0 && onSegment(a, b, c)) ||
    (d4 === 0 && onSegment(a, b, d))
  )
}

/** The frame's direction at home: where a leader lands (the line, the arc's tangent, the leader). */
function landingOf(frame: LabelLeaderFrame): Point2 {
  if (frame.kind !== 'arc') return frame.along
  const radial = sub(frame.home, frame.center)
  const r = length(radial)
  const outward =
    r > 0 ? scale(radial, 1 / r) : { x: Math.cos(frame.middleRad), y: Math.sin(frame.middleRad) }
  return perpendicular(outward)
}

/**
 * Where a dimension's leader ends (DLB4, ATP15): home on the labelled line. Linear: `home` moved
 * along `across` onto the line through `witness[0]`; arc: the arc's middle (its radius without the
 * lift); radial: `home` projected onto the leader's line. Equal to `home` when it is on the line.
 */
export function leaderTarget(frame: LabelLeaderFrame): Point2 {
  const target = onLabelledLine(frame)
  // Home on its line already: home itself, not a point a rounding error from it.
  const scale = 1 + Math.abs(frame.home.x) + Math.abs(frame.home.y)
  return distance(target, frame.home) <= SAME * scale ? frame.home : target
}

function onLabelledLine(frame: LabelLeaderFrame): Point2 {
  switch (frame.kind) {
    case 'linear':
      return addScaled(
        frame.home,
        frame.across,
        dot(sub(frame.witness[0], frame.home), frame.across),
      )
    case 'arc':
      return frame.radiusMm > 0 ? polar(frame.center, frame.radiusMm, frame.middleRad) : frame.home
    case 'radial':
      // Onto the leader's line, not clamped to the segment: a home on the line past the curve end
      // stays where it is.
      return addScaled(
        frame.home,
        frame.across,
        dot(sub(frame.leader[0], frame.home), frame.across),
      )
  }
}

// ── The decision ─────────────────────────────────────────────────────────────────────────────

/** The leader, the extended line or none of a text at `input.at` (DLB1, DLB2, DLB4, DLB15). */
export function labelLeader(input: LabelLeaderInput): LabelLeaderResult {
  const { frame, at, box, textHeightMm } = input
  if (input.override === 'never' || !(distance(at, frame.home) > SAME)) return { kind: 'none' }
  const extension = labelExtendsLine(frame, at, box, textHeightMm)
  if (extension) return { kind: 'extend-line', points: extension }
  const shown =
    'shown' in input.show
      ? input.show.shown
      : labelLeaderShows(frame, at, box, input.show.rule, {
          textHeightMm,
          ...(input.blockHeightMm !== undefined ? { blockHeightMm: input.blockHeightMm } : {}),
        })
  if (!shown) return { kind: 'none' }
  const to = leaderTarget(frame)
  const points = labelLeaderPath(box, to, input.shape, {
    textHeightMm,
    landing: landingOf(frame),
    ...(input.shoulder !== undefined ? { shoulder: input.shoulder } : {}),
  })
  return points.length ? { kind: 'leader', shape: input.shape, points, to } : { kind: 'none' }
}

/** Whether the box stands wholly past a witness (Revit's Beyond Witness Lines). */
function beyondWitnesses(
  frame: LabelLeaderFrame,
  at: Point2,
  box: LabelLeaderBox,
  textHeightMm: number,
): boolean {
  switch (frame.kind) {
    case 'linear': {
      const a = dot(sub(frame.witness[0], frame.home), frame.along)
      const b = dot(sub(frame.witness[1], frame.home), frame.along)
      const centre = dot(sub(box.center, frame.home), frame.along)
      const reach = boxReach(box, frame.along)
      return centre - reach > Math.max(a, b) || centre + reach < Math.min(a, b)
    }
    case 'arc': {
      if (frame.fullCircle) return false
      if (inBox(box, frame.center)) return false
      const corners = boxCorners(box)
      const inSpan = (p: Point2) =>
        Math.abs(wrapAngle(angleOf(p, frame.center) - frame.middleRad)) <= frame.halfSweepRad
      if (corners.some(inSpan)) return false
      // No corner in the span: the box meets it only across one of its bounding rays.
      const far =
        Math.max(...corners.map((corner) => distance(corner, frame.center))) * 2 + frame.radiusMm
      const rays = [-frame.halfSweepRad, frame.halfSweepRad].map((turn) =>
        polar(frame.center, far, frame.middleRad + turn),
      )
      return !rays.some((ray) =>
        corners.some((corner, i) =>
          segmentsMeet(frame.center, ray, corner, corners[(i + 1) % corners.length]),
        ),
      )
    }
    case 'radial':
      return projectPointOnSegment(at, frame.leader[0], frame.leader[1]).distance > textHeightMm
  }
}

/** Whether the text at `at` stands in the witness band (between the witnesses, LB19). */
function inWitnessBand(frame: LabelLeaderFrame, at: Point2, textHeightMm: number): boolean {
  switch (frame.kind) {
    case 'linear': {
      const a = dot(sub(frame.witness[0], frame.home), frame.along)
      const b = dot(sub(frame.witness[1], frame.home), frame.along)
      const s = dot(sub(at, frame.home), frame.along)
      const t = dot(sub(at, frame.home), frame.across)
      const [low, high] = frame.witnessAcross ?? [0, 0]
      return (
        s >= Math.min(a, b) &&
        s <= Math.max(a, b) &&
        t >= low - textHeightMm &&
        t <= high + textHeightMm
      )
    }
    case 'arc': {
      const turn = wrapAngle(angleOf(at, frame.center) - frame.middleRad)
      const off = distance(at, frame.center) - distance(frame.home, frame.center)
      const [low, high] = frame.witnessAcross ?? [0, 0]
      return (
        (frame.fullCircle || Math.abs(turn) <= frame.halfSweepRad) &&
        off >= low - textHeightMm &&
        off <= high + textHeightMm
      )
    }
    case 'radial':
      return !(projectPointOnSegment(at, frame.leader[0], frame.leader[1]).distance > textHeightMm)
  }
}

/**
 * Whether a text at `at` draws a leader by `rule` (DLB3, DLB16): `moved-away` past the block's
 * height from home and outside the witness band (`witnessAcross`, grown by a text height, between
 * the witnesses; a radial frame past a text height off its leader), LB19's `labelIsAway`;
 * `beyond-witness-lines` the box wholly past a witness (the arc's span; a radial frame past a text
 * height off its leader); `away-from-origin` past a text height from home; `none` never.
 */
export function labelLeaderShows(
  frame: LabelLeaderFrame,
  at: Point2,
  box: LabelLeaderBox,
  rule: LabelLeaderRule,
  sizes: { textHeightMm: number; blockHeightMm?: number },
): boolean {
  const away = distance(at, frame.home)
  switch (rule) {
    case 'none':
      return false
    case 'away-from-origin':
      return away > sizes.textHeightMm
    case 'beyond-witness-lines':
      return away > SAME && beyondWitnesses(frame, at, box, sizes.textHeightMm)
    case 'moved-away':
      return (
        away > (sizes.blockHeightMm ?? sizes.textHeightMm) &&
        !inWitnessBand(frame, at, sizes.textHeightMm)
      )
  }
}

/**
 * Extend line (DLB2, DLB15): when the text at `at` stands on its home's line (within
 * `LABEL_LEADER.extendLineReach` text heights across it; on home's radius for an arc) and past a
 * witness (the arc's span end; the radial leader's curve end), the dimension line (arc, leader)
 * from that witness to the box's far side (under the text's mask, never past it); else null. Never on a full circle.
 */
export function labelExtendsLine(
  frame: LabelLeaderFrame,
  at: Point2,
  box: LabelLeaderBox,
  textHeightMm: number,
): Point2[] | null {
  const reach = LABEL_LEADER.extendLineReach * textHeightMm
  switch (frame.kind) {
    case 'linear': {
      if (Math.abs(dot(sub(at, frame.home), frame.across)) > reach) return null
      const along = (p: Point2) => dot(sub(p, frame.home), frame.along)
      const [first, second] = frame.witness
      const s = along(at)
      const high = along(first) >= along(second) ? first : second
      const low = high === first ? second : first
      const end = s > along(high) ? high : s < along(low) ? low : null
      if (!end) return null
      const sign = end === high ? 1 : -1
      const far = along(box.center) + sign * boxReach(box, frame.along)
      const run = far - along(end)
      if (!(sign * run > SAME)) return null
      return [{ ...end }, addScaled(end, frame.along, run)]
    }
    case 'arc': {
      if (frame.fullCircle || !(frame.radiusMm > 0)) return null
      const off = distance(at, frame.center) - distance(frame.home, frame.center)
      if (Math.abs(off) > reach) return null
      const turn = wrapAngle(angleOf(at, frame.center) - frame.middleRad)
      if (!(Math.abs(turn) > frame.halfSweepRad)) return null
      if (inBox(box, frame.center)) return null
      const sign = turn > 0 ? 1 : -1
      const endRad = frame.middleRad + sign * frame.halfSweepRad
      const beyond = Math.max(
        ...boxCorners(box).map(
          (corner) => sign * wrapAngle(angleOf(corner, frame.center) - endRad),
        ),
      )
      // Never round past the arc's other end.
      const sweep = Math.min(beyond, 2 * Math.PI - 2 * frame.halfSweepRad)
      if (!(sweep > SAME)) return null
      const chords = LABEL_LEADER.arcChords
      return Array.from({ length: chords + 1 }, (_, i) =>
        polar(frame.center, frame.radiusMm, endRad + (sign * sweep * i) / chords),
      )
    }
    case 'radial': {
      if (Math.abs(dot(sub(at, frame.home), frame.across)) > reach) return null
      const tip = frame.leader[1]
      if (!(dot(sub(at, tip), frame.along) > 0)) return null
      const run = dot(sub(box.center, tip), frame.along) + boxReach(box, frame.along)
      if (!(run > SAME)) return null
      return [{ ...tip }, addScaled(tip, frame.along, run)]
    }
  }
}

// ── Shapes ───────────────────────────────────────────────────────────────────────────────────

/**
 * How far a dimension's arc turns off its chord, radians: as far as lines it up with the dimension
 * line at the label (`offLine`, the chord's angle off the line) up to 45°, then less, down to
 * straight with the label square over the target, where the two sides meet.
 */
const landingTurn = (offLine: number): number => Math.min(offLine, Math.PI / 2 - offLine)

/** LB32's arc from `box` to `to` in chords (see the module comment); `from` its straight start. */
function arcPath(box: LabelLeaderBox, to: Point2, from: Point2, landing?: Point2): Point2[] {
  const at = box.center
  const chord = sub(to, at)
  const chordLength = length(chord)
  const direction = landing ?? box.direction
  // The line's direction from the target toward the label.
  const toward = direction.x * -chord.x + direction.y * -chord.y >= 0 ? 1 : -1
  const line = { x: toward * direction.x, y: toward * direction.y }
  const normal = { x: -chord.y / chordLength, y: chord.x / chordLength }
  const lineSide = normal.x * line.x + normal.y * line.y
  const bow =
    landing === undefined
      ? LABEL_LEADER.arcBow * chordLength
      : (chordLength / 2) * Math.tan(landingTurn(Math.asin(Math.min(1, Math.abs(lineSide)))) / 2)
  if (!(bow > chordLength * 1e-4)) return [from, to]
  // The circle through both ends and the bow's top, on the chord's side away from the line.
  const side = lineSide >= 0 ? -1 : 1
  const radius = (chordLength * chordLength) / (8 * bow) + bow / 2
  const middle = add(at, scale(chord, 0.5))
  const center = add(middle, scale(normal, side * (bow - radius)))
  const start = Math.atan2(at.y - center.y, at.x - center.x)
  const sweep = -side * 2 * Math.asin(Math.min(1, chordLength / (2 * radius)))
  const pointAt = (t: number) => polar(center, radius, start + sweep * t)
  let first = 0
  if (box.halfWidthMm > 0 || box.halfHeightMm > 0) {
    let outside = 1
    for (let step = 0; step < ARC_EDGE_STEPS; step++) {
      const t = (first + outside) / 2
      if (inBox(box, pointAt(t))) first = t
      else outside = t
    }
    first = outside
  }
  const chords = LABEL_LEADER.arcChords
  return Array.from({ length: chords + 1 }, (_, i) =>
    i === chords ? to : pointAt(first + ((1 - first) * i) / chords),
  )
}

/** Line with a shoulder: the side's middle, out along the reading direction, then `to`. */
function shoulderPath(box: LabelLeaderBox, to: Point2, shoulderMm: number): Point2[] {
  const side = dot(sub(to, box.center), box.direction) < 0 ? -1 : 1
  const edge = addScaled(box.center, box.direction, side * box.halfWidthMm)
  return [edge, addScaled(edge, box.direction, side * shoulderMm), to]
}

/** Elbow: along `landing` to the point square over `to`, then square into it. */
function elbowPath(box: LabelLeaderBox, to: Point2, from: Point2, landing: Point2): Point2[] {
  const n = perpendicular(landing)
  const corner = addScaled(to, n, dot(sub(box.center, to), n))
  const start = boxExit(box, corner)
  // The corner in the box (the text square over its target): straight down into it.
  if (!start || distance(corner, to) <= SAME) return [from, to]
  return [start, corner, to]
}

/**
 * The polyline of one leader shape from the side of `box` nearest `to` to `to` (no rule): Line
 * (the side's middle, a shoulder along the reading direction, then `to`; with `shoulder: 0`
 * straight from the box's edge toward `to`), Arc (LB32's: leaving along `landing` and dropping into
 * `to`; without `landing`, a fixed bow of `LABEL_LEADER.arcBow`), Elbow (along `landing`, else the
 * reading direction, then square into `to`). `landing` is the labelled line's direction at `to` (a
 * dimension's); absent for an outline the leader meets square (the PDF app's regions and plain
 * markups, which compute their own `to`). Empty when `to` lies in the box.
 */
export function labelLeaderPath(
  box: LabelLeaderBox,
  to: Point2,
  shape: LabelLeaderShape,
  options: { textHeightMm: number; landing?: Point2; shoulder?: number },
): Point2[] {
  const from = boxExit(box, to)
  if (!from) return []
  switch (shape) {
    case 'arc':
      return arcPath(box, to, from, options.landing)
    case 'elbow':
      return elbowPath(box, to, from, options.landing ?? box.direction)
    case 'line': {
      const shoulderMm = (options.shoulder ?? LABEL_LEADER.shoulder) * options.textHeightMm
      return shoulderMm > 0 ? shoulderPath(box, to, shoulderMm) : [from, to]
    }
  }
}
