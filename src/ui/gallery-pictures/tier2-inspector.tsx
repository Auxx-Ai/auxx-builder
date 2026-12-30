/**
 * Gallery pictures of the Tier 2 rollout, Builder Inspector (G2-A). Hand-drawn SVGs in
 * `GalleryPictureFrame`, theme colors, no text or raster images; keys are `<field>/<value>`.
 * Classes shared with other packages come from gallery-pictures.css; this package's own go in
 * tier2-inspector.css. Schematic, not to scale; the choice a tile names is in the accent color.
 *
 * - `door-hand/<left|right>` and `door-facing/<right|left>`: a door in a wall in plan, the wall
 *   drawn from its start (dot, left) to its end (arrow, right), so the wall's right is down.
 * - `beam-justification/<top|center|bottom>`: a beam in elevation on its reference elevation.
 * - `beam-location-line/<left|center|right>`: a beam in plan with its drawn line.
 * - `railing-slope/<by-host|flat|sloped>`: a railing in elevation.
 * - `ramp-landings/<auto|fixed|none>`: an L-shaped ramp in plan with its landings.
 * - `cut-direction/<vertical|face>`: a section through a sloped slab and the opening cut in it.
 * - `array-rule/<fixed-distance|fixed-number|maximum-spacing|fill>`: the copies of a repeating
 *   detail along its length (No array has no picture: a row).
 * - `spot-elevation/<top|bottom|both>`: the elevation mark on a slab's top, bottom or both (the
 *   elevation annotation's Shows and the coordinate annotation's Elevation; None is a row).
 * - `fraction-format/<horizontal|diagonal|inline>`: 7½″ drawn in strokes.
 */
import type { ReactNode } from 'react'
import { Band, GalleryPictureFrame } from './frame'
import './tier2-inspector.css'

type Point = readonly [x: number, y: number]
const polyline = (points: readonly Point[]) => `M${points.map(([x, y]) => `${x} ${y}`).join(' L')}`

/** Past the frame's edges, so a band runs off the picture. */
const OFF_LEFT = -1
const OFF_RIGHT = 121

/** A drawn direction across a plan at `y`: a dot at its start, an arrow at its end. */
function DirectionLine({ y, accent = false }: { y: number; accent?: boolean }) {
  return accent ? (
    <g>
      <line x1={8} x2={110} y1={y} y2={y} className="gp-ref-line" />
      <circle cx={8} cy={y} r={2.2} className="gp-ref-point" />
      <path d={`M105 ${y - 3.5} L112 ${y} L105 ${y + 3.5}`} className="gp-ref-arrow" />
    </g>
  ) : (
    <g>
      <line x1={8} x2={110} y1={y} y2={y} className="gp-t2i-axis" />
      <circle cx={8} cy={y} r={2} className="gp-t2i-axis-point" />
      <path d={`M106 ${y - 3} L112 ${y} L106 ${y + 3}`} className="gp-t2i-axis" />
    </g>
  )
}

/** A horizontal dimension from `x0` to `x1` at `y`, with end ticks. */
function Dim({ x0, x1, y, className }: { x0: number; x1: number; y: number; className: string }) {
  return (
    <path
      d={`M${x0} ${y - 3} V${y + 3} M${x0} ${y} H${x1} M${x1} ${y - 3} V${y + 3}`}
      className={className}
    />
  )
}

/** A level line across an elevation at `y`, its head on the right. */
function Level({ y, active = false }: { y: number; active?: boolean }) {
  return (
    <g>
      <line x1={4} x2={104} y1={y} y2={y} className={active ? 'gp-level-active' : 'gp-level'} />
      <path
        d={`M104 ${y - 5} L114 ${y - 5} L109 ${y} Z`}
        className={active ? 'gp-level-head-active' : 'gp-level-head'}
      />
    </g>
  )
}

// --- Doors (plans) -----------------------------------------------------------------------------

/** The wall's faces and the opening's jambs in plan. */
const DOOR_WALL = { top: 36, bottom: 44 } as const
const JAMB = { start: 44, end: 76 } as const
const LEAF = JAMB.end - JAMB.start
const LEAF_WIDTH = 2.5

/**
 * A door in a wall in plan, the wall drawn left to right: the hinge on the jamb toward the wall's
 * `hinge` end, swinging to the wall's `side` (right is down). `mark` names what the tile chooses:
 * the hinge (Hand) or the side swept (Facing).
 */
function DoorPlan({
  hinge,
  side,
  mark,
}: {
  hinge: 'start' | 'end'
  side: 'right' | 'left'
  mark: 'hinge' | 'side'
}) {
  const h = JAMB[hinge]
  const other = hinge === 'start' ? JAMB.end : JAMB.start
  const face = side === 'right' ? DOOR_WALL.bottom : DOOR_WALL.top
  const dir = side === 'right' ? 1 : -1
  const tip = face + dir * LEAF
  // From the leaf's tip round to the far jamb; SVG's sweep flag 1 turns clockwise on screen.
  const sweep = -dir * (other - h) > 0 ? 1 : 0
  const arc = `A${LEAF} ${LEAF} 0 0 ${sweep} ${other} ${face}`
  return (
    <GalleryPictureFrame>
      {mark === 'side' && (
        <path d={`M${h} ${face} L${h} ${tip} ${arc} Z`} className="gp-t2i-swept" />
      )}
      <Band
        x0={OFF_LEFT}
        x1={JAMB.start}
        y0={DOOR_WALL.top}
        y1={DOOR_WALL.bottom}
        className="gp-core gp-edge"
      />
      <Band
        x0={JAMB.end}
        x1={OFF_RIGHT}
        y0={DOOR_WALL.top}
        y1={DOOR_WALL.bottom}
        className="gp-core gp-edge"
      />
      <DirectionLine y={(DOOR_WALL.top + DOOR_WALL.bottom) / 2} />
      <path d={`M${h} ${tip} ${arc}`} className="gp-t2i-swing" />
      <Band
        x0={h}
        x1={h + (hinge === 'start' ? LEAF_WIDTH : -LEAF_WIDTH)}
        y0={face}
        y1={tip}
        className="gp-t2i-leaf"
      />
      {mark === 'hinge' && <circle cx={h} cy={face} r={2.8} className="gp-t2i-hinge" />}
    </GalleryPictureFrame>
  )
}

// --- Beams -------------------------------------------------------------------------------------

/** The beam's reference elevation in elevation (its level plus offset). */
const BEAM_REFERENCE = 40
const BEAM_DEPTH = 18
/** The beam's top for each Justification: its top, centre or bottom on the reference. */
const BEAM_TOP: Readonly<Record<string, number>> = {
  top: BEAM_REFERENCE,
  center: BEAM_REFERENCE - BEAM_DEPTH / 2,
  bottom: BEAM_REFERENCE - BEAM_DEPTH,
}

/** A beam in elevation, its reference elevation a level line in the accent color. */
function BeamElevation({ top }: { top: number }) {
  return (
    <GalleryPictureFrame>
      <Band x0={12} x1={98} y0={top} y1={top + BEAM_DEPTH} className="gp-core gp-edge" />
      <Level y={BEAM_REFERENCE} active />
    </GalleryPictureFrame>
  )
}

/** The beam's sides in plan, left (up) to right. */
const BEAM_PLAN = { left: 32, right: 48 } as const
/** The drawn line's place across the beam for each Location line. */
const BEAM_LINE_Y: Readonly<Record<string, number>> = {
  left: BEAM_PLAN.left,
  center: (BEAM_PLAN.left + BEAM_PLAN.right) / 2,
  right: BEAM_PLAN.right,
}

/** A beam in plan, drawn left to right, with its drawn line at `y`. */
function BeamPlan({ y }: { y: number }) {
  return (
    <GalleryPictureFrame>
      <Band
        x0={OFF_LEFT}
        x1={OFF_RIGHT}
        y0={BEAM_PLAN.left}
        y1={BEAM_PLAN.right}
        className="gp-core gp-edge"
      />
      <DirectionLine y={y} accent />
    </GalleryPictureFrame>
  )
}

// --- Railing slope (elevations) ----------------------------------------------------------------

const RAIL_HEIGHT = 24
const POSTS = [16, 44, 72, 100] as const

/** A railing whose base runs along `base` (x → y), its base line in the accent color. */
function Railing({ base }: { base: (x: number) => number }) {
  const xs = [8, ...POSTS, 108]
  return (
    <g>
      {POSTS.map((x) => (
        <line key={x} x1={x} x2={x} y1={base(x)} y2={base(x) - RAIL_HEIGHT} className="gp-track" />
      ))}
      <path d={polyline(xs.map((x) => [x, base(x) - RAIL_HEIGHT]))} className="gp-track" />
      <path d={polyline(xs.map((x) => [x, base(x)]))} className="gp-condition" />
    </g>
  )
}

/** By host: the railing's base follows a sloped floor's top. */
function RailingByHost() {
  const top = (x: number) => 68 - 0.24 * x
  return (
    <GalleryPictureFrame>
      <path
        d={`${polyline([
          [OFF_LEFT, top(OFF_LEFT)],
          [OFF_RIGHT, top(OFF_RIGHT)],
          [OFF_RIGHT, 81],
          [OFF_LEFT, 81],
        ])} Z`}
        className="gp-host gp-edge"
      />
      <Railing base={top} />
    </GalleryPictureFrame>
  )
}

/** Flat: the railing's base stays on its level (plus its offset). */
function RailingFlat() {
  const level = 60
  return (
    <GalleryPictureFrame>
      <Level y={level} />
      <Railing base={() => level} />
    </GalleryPictureFrame>
  )
}

/** Sloped: the base runs straight between heights given at its points. */
function RailingSloped() {
  const points: Point[] = [
    [8, 62],
    [58, 44],
    [108, 40],
  ]
  const base = (x: number) => {
    const [a, b] = x <= points[1][0] ? [points[0], points[1]] : [points[1], points[2]]
    return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])
  }
  return (
    <GalleryPictureFrame>
      <Level y={68} />
      <Railing base={base} />
      {points.map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r={2} className="gp-vertex" />
      ))}
    </GalleryPictureFrame>
  )
}

// --- Ramp landings (plans) ---------------------------------------------------------------------

/** An L-shaped ramp: a run to the right from `x0` to `turn`, the turn, a run up to `y0`. */
const RAMP = { x0: 6, turn: 84, x1: 104, y0: 6, low: 48, y1: 68 } as const

/** A landing between `x0`/`x1` and `y0`/`y1`; `marked` in the accent color. */
function Landing({
  x0,
  x1,
  y0,
  y1,
  marked,
}: {
  x0: number
  x1: number
  y0: number
  y1: number
  marked: boolean
}) {
  return (
    <Band
      x0={x0}
      x1={x1}
      y0={y0}
      y1={y1}
      className={marked ? 'gp-t2i-chosen' : 'gp-host gp-edge'}
    />
  )
}

/** A pin on a landing at (`x`, `y`): placed by hand and kept. */
function Pin({ x, y }: { x: number; y: number }) {
  return <circle cx={x} cy={y} r={2.8} className="gp-t2i-pin" />
}

/** The ramp's runs, slope arrows and turn; `children` draws the landings over them. */
function RampPlan({ turnMarked, children }: { turnMarked: boolean; children?: ReactNode }) {
  const r = RAMP
  const midRun = (r.low + r.y1) / 2
  const midUp = (r.turn + r.x1) / 2
  return (
    <GalleryPictureFrame>
      <Band x0={r.x0} x1={r.turn} y0={r.low} y1={r.y1} className="gp-core gp-edge" />
      <Band x0={r.turn} x1={r.x1} y0={r.y0} y1={r.low} className="gp-core gp-edge" />
      <path
        d={`M${r.x0 + 4} ${midRun} H${r.turn - 4} M${r.turn - 9} ${midRun - 3} L${r.turn - 4} ${midRun} L${r.turn - 9} ${midRun + 3}`}
        className="gp-thin"
      />
      <path
        d={`M${midUp} ${r.low - 2} V${r.y0 + 4} M${midUp - 3} ${r.y0 + 9} L${midUp} ${r.y0 + 4} L${midUp + 3} ${r.y0 + 9}`}
        className="gp-thin"
      />
      <Landing x0={r.turn} x1={r.x1} y0={r.low} y1={r.y1} marked={turnMarked} />
      {children}
    </GalleryPictureFrame>
  )
}

/** Automatic: landings where the rules ask along each run, and at the turn. */
function RampLandingsAuto() {
  const r = RAMP
  return (
    <RampPlan turnMarked>
      <Landing x0={40} x1={52} y0={r.low} y1={r.y1} marked />
      <Landing x0={r.turn} x1={r.x1} y0={22} y1={32} marked />
    </RampPlan>
  )
}

/** Keep where they are: the landings placed now stay where they are, pinned. */
function RampLandingsFixed() {
  const r = RAMP
  return (
    <RampPlan turnMarked={false}>
      <Landing x0={24} x1={36} y0={r.low} y1={r.y1} marked />
      <Pin x={30} y={(r.low + r.y1) / 2} />
      <Landing x0={r.turn} x1={r.x1} y0={14} y1={24} marked />
      <Pin x={(r.turn + r.x1) / 2} y={19} />
    </RampPlan>
  )
}

/** None: only the landing at the turn. */
function RampLandingsNone() {
  return <RampPlan turnMarked />
}

// --- Cut opening direction (sections) ----------------------------------------------------------

/** A sloped slab in section: its top along x and its depth measured plumb. */
const SLOPE = 0.45
const SLAB_DEPTH = 14
const slabTop = (x: number) => 12 + SLOPE * x
/** Where the opening meets the slab's top. */
const CUT = { a: 46, b: 74 } as const
/** The step from a point on the top square through the slab to its underside. */
const SQUARE_STEP = {
  dx: (-SLOPE * SLAB_DEPTH) / (1 + SLOPE * SLOPE),
  dy: SLAB_DEPTH / (1 + SLOPE * SLOPE),
} as const
const PLUMB_STEP = { dx: 0, dy: SLAB_DEPTH } as const

/** A right-angle tick at `corner` between unit directions `u` and `v`. */
function RightAngle({ corner: [x, y], u, v }: { corner: Point; u: Point; v: Point }) {
  const s = 4
  return (
    <path
      d={polyline([
        [x + u[0] * s, y + u[1] * s],
        [x + (u[0] + v[0]) * s, y + (u[1] + v[1]) * s],
        [x + v[0] * s, y + v[1] * s],
      ])}
      className="gp-t2i-tick"
    />
  )
}

/** The slab cut between `CUT.a` and `CUT.b`, the cut sides plumb or square to the slab. */
function CutSection({ square }: { square: boolean }) {
  const step = square ? SQUARE_STEP : PLUMB_STEP
  const side = (x: number): [Point, Point] => [
    [x, slabTop(x)],
    [x + step.dx, slabTop(x) + step.dy],
  ]
  const [aTop, aBottom] = side(CUT.a)
  const [bTop, bBottom] = side(CUT.b)
  /** A guide along a cut side, run on past both faces. */
  const guide = ([x0, y0]: Point, [x1, y1]: Point) =>
    `M${x0 - (x1 - x0) * 0.5} ${y0 - (y1 - y0) * 0.5} L${x1 + (x1 - x0) * 0.5} ${y1 + (y1 - y0) * 0.5}`
  const stepLength = Math.hypot(step.dx, step.dy)
  const along = Math.hypot(1, SLOPE)
  return (
    <GalleryPictureFrame>
      <path
        d={`${polyline([
          [OFF_LEFT, slabTop(OFF_LEFT)],
          aTop,
          aBottom,
          [OFF_LEFT, slabTop(OFF_LEFT) + SLAB_DEPTH],
        ])} Z`}
        className="gp-deck gp-edge"
      />
      <path
        d={`${polyline([
          bTop,
          [OFF_RIGHT, slabTop(OFF_RIGHT)],
          [OFF_RIGHT, slabTop(OFF_RIGHT) + SLAB_DEPTH],
          bBottom,
        ])} Z`}
        className="gp-deck gp-edge"
      />
      <path d={guide(aTop, aBottom)} className="gp-hidden-edge" />
      <path d={guide(bTop, bBottom)} className="gp-hidden-edge" />
      <path d={polyline([aTop, aBottom])} className="gp-condition" />
      <path d={polyline([bTop, bBottom])} className="gp-condition" />
      {square && (
        <RightAngle
          corner={bTop}
          u={[step.dx / stepLength, step.dy / stepLength]}
          v={[1 / along, SLOPE / along]}
        />
      )}
    </GalleryPictureFrame>
  )
}

// --- Detail array rules ------------------------------------------------------------------------

const ARRAY = { start: 12, end: 108, top: 34, bottom: 48 } as const
const COPY_WIDTH = 8

/** The copies at `origins` (their left edges); `marked` in the accent color. */
function Copies({ origins, marked = false }: { origins: readonly number[]; marked?: boolean }) {
  return (
    <g>
      {origins.map((x) => (
        <g key={x}>
          <Band
            x0={x}
            x1={x + COPY_WIDTH}
            y0={ARRAY.top}
            y1={ARRAY.bottom}
            className={marked ? 'gp-t2i-chosen' : 'gp-core gp-edge'}
          />
          <line x1={x} x2={x + COPY_WIDTH} y1={ARRAY.bottom} y2={ARRAY.top} className="gp-thin" />
        </g>
      ))}
    </g>
  )
}

/** The repeating detail's path and its length (`marked`: the length in the accent color). */
function ArrayPath({ marked = false, children }: { marked?: boolean; children: ReactNode }) {
  return (
    <GalleryPictureFrame>
      <line
        x1={ARRAY.start}
        x2={ARRAY.end}
        y1={ARRAY.bottom}
        y2={ARRAY.bottom}
        className="gp-thin"
      />
      {children}
      <Dim
        x0={ARRAY.start}
        x1={ARRAY.end}
        y={62}
        className={marked ? 'gp-t2i-dim-accent' : 'gp-t2i-dim'}
      />
    </GalleryPictureFrame>
  )
}

/** The origins of `count` copies from the path's start, the last ending at its end. */
const spread = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => ARRAY.start + ((ARRAY.end - COPY_WIDTH - ARRAY.start) * i) / (count - 1),
  )

/** Fixed distance: copies at one spacing from the start; what is left at the end stays empty. */
function ArrayFixedDistance() {
  const spacing = 25
  const origins = [0, 1, 2, 3].map((i) => ARRAY.start + spacing * i)
  return (
    <ArrayPath>
      <Copies origins={origins} />
      <Dim x0={origins[0]} x1={origins[1]} y={24} className="gp-t2i-dim-accent" />
    </ArrayPath>
  )
}

/** Fixed number: a given count of copies, spread from the start to the end. */
function ArrayFixedNumber() {
  return (
    <ArrayPath>
      <Copies origins={spread(4)} marked />
    </ArrayPath>
  )
}

/** Maximum spacing: as few copies as keep the spacing within a maximum, start to end. */
function ArrayMaximumSpacing() {
  const origins = spread(5)
  return (
    <ArrayPath>
      <Copies origins={origins} />
      <Dim x0={origins[0]} x1={origins[0] + 30} y={16} className="gp-t2i-dim-limit" />
      <Dim x0={origins[0]} x1={origins[1]} y={26} className="gp-t2i-dim-accent" />
    </ArrayPath>
  )
}

/** Fill: copies side by side along the whole length. */
function ArrayFill() {
  const count = Math.floor((ARRAY.end - ARRAY.start) / COPY_WIDTH)
  return (
    <ArrayPath marked>
      <Copies origins={Array.from({ length: count }, (_, i) => ARRAY.start + COPY_WIDTH * i)} />
    </ArrayPath>
  )
}

// --- Spot elevations (sections) ----------------------------------------------------------------

const SLAB = { top: 36, bottom: 48 } as const
const MARK_X = 36

/** The elevation mark: a triangle pointing at the face at `y`, a leader and the value as a bar. */
function ElevationMark({ y, below }: { y: number; below: boolean }) {
  const base = y + (below ? 9 : -9)
  return (
    <g>
      <path
        d={`M${MARK_X - 6} ${base} L${MARK_X + 6} ${base} L${MARK_X} ${y} Z`}
        className="gp-t2i-mark"
      />
      <line x1={MARK_X + 6} x2={92} y1={base} y2={base} className="gp-t2i-mark-line" />
      <rect
        x={50}
        y={below ? base + 3 : base - 9}
        width={36}
        height={6}
        rx={1}
        className="gp-t2i-value"
      />
    </g>
  )
}

/** A slab in section with the elevation of its top, its bottom or both. */
function SpotElevation({ top, bottom }: { top: boolean; bottom: boolean }) {
  return (
    <GalleryPictureFrame>
      <Band
        x0={OFF_LEFT}
        x1={OFF_RIGHT}
        y0={SLAB.top}
        y1={SLAB.bottom}
        className="gp-deck gp-edge"
      />
      {top && <ElevationMark y={SLAB.top} below={false} />}
      {bottom && <ElevationMark y={SLAB.bottom} below />}
    </GalleryPictureFrame>
  )
}

// --- Fractions ---------------------------------------------------------------------------------

/** A digit as strokes in a `w` × `h` box at `x`, `y` (the pictures draw no text). */
function Digit({
  digit,
  x,
  y,
  w,
  h,
  className,
}: {
  digit: '1' | '2' | '7'
  x: number
  y: number
  w: number
  h: number
  className: string
}) {
  const d =
    digit === '1'
      ? `M${x + 0.2 * w} ${y + 0.22 * h} L${x + 0.65 * w} ${y} V${y + h}`
      : digit === '2'
        ? `M${x} ${y + 0.28 * h} C${x} ${y - 0.06 * h} ${x + w} ${y - 0.06 * h} ${x + w} ${y + 0.3 * h} C${x + w} ${y + 0.55 * h} ${x} ${y + 0.72 * h} ${x} ${y + h} H${x + w}`
        : `M${x} ${y} H${x + w} L${x + 0.35 * w} ${y + h}`
  return <path d={d} className={className} />
}

/** The inch mark after a length: two short slanted strokes at `x`, from `y` down. */
function InchMark({ x, y }: { x: number; y: number }) {
  return (
    <path
      d={`M${x + 2} ${y} L${x} ${y + 7} M${x + 6} ${y} L${x + 4} ${y + 7}`}
      className="gp-t2i-stroke"
    />
  )
}

/** Stacked, horizontal bar: 1 over a level bar over 2, beside the whole number. */
function FractionHorizontal() {
  return (
    <GalleryPictureFrame>
      <Digit digit="7" x={24} y={25} w={16} h={30} className="gp-t2i-digit" />
      <Digit digit="1" x={52} y={22} w={9} h={13} className="gp-t2i-fraction" />
      <line x1={47} x2={66} y1={40} y2={40} className="gp-t2i-fraction" />
      <Digit digit="2" x={52} y={45} w={9} h={12} className="gp-t2i-fraction" />
      <InchMark x={72} y={24} />
    </GalleryPictureFrame>
  )
}

/** Stacked, diagonal: 1 above and 2 below a slanted bar, beside the whole number. */
function FractionDiagonal() {
  return (
    <GalleryPictureFrame>
      <Digit digit="7" x={24} y={25} w={16} h={30} className="gp-t2i-digit" />
      <Digit digit="1" x={46} y={24} w={8} h={13} className="gp-t2i-fraction" />
      <line x1={50} x2={66} y1={56} y2={24} className="gp-t2i-fraction" />
      <Digit digit="2" x={62} y={43} w={9} h={12} className="gp-t2i-fraction" />
      <InchMark x={77} y={24} />
    </GalleryPictureFrame>
  )
}

/** Not stacked: 1/2 on the line at the whole number's size. */
function FractionInline() {
  const y = 30
  const h = 24
  return (
    <GalleryPictureFrame>
      <Digit digit="7" x={14} y={y} w={13} h={h} className="gp-t2i-digit" />
      <Digit digit="1" x={36} y={y} w={10} h={h} className="gp-t2i-fraction-inline" />
      <line x1={50} x2={62} y1={y + h} y2={y} className="gp-t2i-fraction-inline" />
      <Digit digit="2" x={66} y={y} w={13} h={h} className="gp-t2i-fraction-inline" />
      <InchMark x={85} y={y} />
    </GalleryPictureFrame>
  )
}

/** Pictures keyed `<prefix>/<value>`, one per entry of `places`, drawn by `draw`. */
const keyed = (
  prefix: string,
  places: Readonly<Record<string, number>>,
  draw: (place: number) => ReactNode,
): Record<string, () => ReactNode> =>
  Object.fromEntries(
    Object.entries(places).map(([value, place]) => [`${prefix}/${value}`, () => draw(place)]),
  )

/** This package's pictures by key, as the header lists them. */
export const TIER2_INSPECTOR_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'door-hand/left': () => <DoorPlan hinge="start" side="right" mark="hinge" />,
  'door-hand/right': () => <DoorPlan hinge="end" side="right" mark="hinge" />,
  'door-facing/right': () => <DoorPlan hinge="start" side="right" mark="side" />,
  'door-facing/left': () => <DoorPlan hinge="start" side="left" mark="side" />,
  ...keyed('beam-justification', BEAM_TOP, (top) => <BeamElevation top={top} />),
  ...keyed('beam-location-line', BEAM_LINE_Y, (y) => <BeamPlan y={y} />),
  'railing-slope/by-host': () => <RailingByHost />,
  'railing-slope/flat': () => <RailingFlat />,
  'railing-slope/sloped': () => <RailingSloped />,
  'ramp-landings/auto': () => <RampLandingsAuto />,
  'ramp-landings/fixed': () => <RampLandingsFixed />,
  'ramp-landings/none': () => <RampLandingsNone />,
  'cut-direction/vertical': () => <CutSection square={false} />,
  'cut-direction/face': () => <CutSection square />,
  'array-rule/fixed-distance': () => <ArrayFixedDistance />,
  'array-rule/fixed-number': () => <ArrayFixedNumber />,
  'array-rule/maximum-spacing': () => <ArrayMaximumSpacing />,
  'array-rule/fill': () => <ArrayFill />,
  'spot-elevation/top': () => <SpotElevation top bottom={false} />,
  'spot-elevation/bottom': () => <SpotElevation top={false} bottom />,
  'spot-elevation/both': () => <SpotElevation top bottom />,
  'fraction-format/horizontal': () => <FractionHorizontal />,
  'fraction-format/diagonal': () => <FractionDiagonal />,
  'fraction-format/inline': () => <FractionInline />,
}
