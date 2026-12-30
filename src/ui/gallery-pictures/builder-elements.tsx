/**
 * Gallery pictures of the rollout package `GR-A` (gallery rollout, `GR-0` contract): Wall Top and Base conditions (`wall-top/<value>`, `wall-base/<value>`), Column Top (`column-top/<value>`), Stair Top (`stair-top/<value>`), location lines (`wall-location-line/<value>`, `stair-location-line/<value>`, `railing-location-line/<value>`), beam end treatment (`beam-end/<value>`).
 * `<value>` is the option's saved value. Drawn as the pilot's pictures are: inside
 * `GalleryPictureFrame`, theme colors only (`gallery-pictures.css`), no raster images.
 *
 * Top and Base conditions are elevations: the element standing on Level 1 (a slab under it) with
 * Level 2 above, each level a dashed line with its head on the right; the condition the tile
 * names is in the accent color. Location lines are plans with the reference line dashed in the
 * accent color, a dot at its start and an arrow at its end (the drawn direction; left is up); the
 * wall's are drawn taller, with a cross tick at the start and a filled arrowhead (WLG3).
 * Beam ends are plans of a beam meeting a column. Schematic, not to scale. The beam's By type
 * choice has no picture: it is a row under the tiles.
 */
import type { ReactNode } from 'react'
import { Band, GalleryPictureFrame } from './frame'

/** Level 1 (the element's base) and Level 2 (the level above) in elevations. */
const L1 = 62
const L2 = 14
/** Past the frame's edges, so a band runs off the picture. */
const OFF_LEFT = -1
const OFF_RIGHT = 121
const OFF_BOTTOM = 81

type Point = readonly [x: number, y: number]
const polyline = (points: readonly Point[]) => `M${points.map(([x, y]) => `${x} ${y}`).join(' L')}`

/** A level line across the picture with its head on the right; `active` when the tile names it. */
function LevelLine({ y, active = false }: { y: number; active?: boolean }) {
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

/** The slab under Level 1, across the picture. */
function GroundSlab() {
  return <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={L1} y1={L1 + 7} className="gp-host gp-edge" />
}

/** A ceiling (a thin band) whose underside is at `y`, across the picture. */
function Ceiling({ y }: { y: number }) {
  return <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={y - 3} y1={y} className="gp-deck gp-edge" />
}

/** A vertical height mark from `y0` down to `y1` at `x`, with arrowheads and end ticks. */
function HeightMark({ x, y0, y1 }: { x: number; y0: number; y1: number }) {
  return (
    <g>
      <line x1={x - 3} x2={x + 3} y1={y0} y2={y0} className="gp-dim" />
      <line x1={x - 3} x2={x + 3} y1={y1} y2={y1} className="gp-dim" />
      <line x1={x} x2={x} y1={y0 + 1} y2={y1 - 1} className="gp-dim" />
      <path d={`M${x - 2} ${y0 + 4} L${x} ${y0 + 1} L${x + 2} ${y0 + 4}`} className="gp-dim" />
      <path d={`M${x - 2} ${y1 - 4} L${x} ${y1 - 1} L${x + 2} ${y1 - 4}`} className="gp-dim" />
    </g>
  )
}

/** The condition the tile names: an edge in the accent color. */
function Condition({ d }: { d: string }) {
  return <path d={d} className="gp-condition" />
}

/** Corner marks of an edited profile (the points between the first and the last). */
function Vertices({ points }: { points: readonly Point[] }) {
  return (
    <g>
      {points.slice(1, -1).map(([x, y]) => (
        <circle key={`${x},${y}`} cx={x} cy={y} r={1.8} className="gp-vertex" />
      ))}
    </g>
  )
}

// --- Wall Top: a wall in elevation from x 28 to 92 ---------------------------------------------

const WALL = { x0: 28, x1: 92 } as const

/** A wall in elevation between its top `top` and its base `base`. */
function WallFace({ top, base = L1 }: { top: number; base?: number }) {
  return <Band x0={WALL.x0} x1={WALL.x1} y0={top} y1={base} className="gp-core gp-edge" />
}

/** Attached to ceiling: the wall ends at the level's ceiling, under Level 2. */
function WallTopCeiling() {
  const ceiling = 28
  return (
    <GalleryPictureFrame>
      <LevelLine y={L2} />
      <GroundSlab />
      <Ceiling y={ceiling} />
      <WallFace top={ceiling} />
      <Condition d={`M${WALL.x0} ${ceiling} H${WALL.x1}`} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Up to level: the wall runs to Level 2. */
function WallTopLevel() {
  return (
    <GalleryPictureFrame>
      <GroundSlab />
      <WallFace top={L2} />
      <LevelLine y={L2} active />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Unconnected: a free top at a height of its own, Level 2 above it untouched. */
function WallTopUnconnected() {
  const top = 32
  return (
    <GalleryPictureFrame>
      <LevelLine y={L2} />
      <GroundSlab />
      <WallFace top={top} />
      <Condition d={`M${WALL.x0} ${top} H${WALL.x1}`} />
      <HeightMark x={18} y0={top} y1={L1} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Height above base: a wall on a sloping floor keeps one height at every station. */
function WallTopBase() {
  /** The floor's top along x; the wall's top is `height` above it. */
  const floor = (x: number) => L1 - 0.18 * (x - 10)
  const height = 30
  const { x0: a, x1: b } = WALL
  return (
    <GalleryPictureFrame>
      <LevelLine y={L2} />
      <path
        d={`${polyline([
          [OFF_LEFT, floor(OFF_LEFT)],
          [OFF_RIGHT, floor(OFF_RIGHT)],
          [OFF_RIGHT, OFF_BOTTOM],
          [OFF_LEFT, OFF_BOTTOM],
        ])} Z`}
        className="gp-host gp-edge"
      />
      <path
        d={`${polyline([
          [a, floor(a)],
          [a, floor(a) - height],
          [b, floor(b) - height],
          [b, floor(b)],
        ])} Z`}
        className="gp-core gp-edge"
      />
      <Condition
        d={polyline([
          [a, floor(a) - height],
          [b, floor(b) - height],
        ])}
      />
      <HeightMark x={40} y0={floor(40) - height} y1={floor(40)} />
      <HeightMark x={80} y0={floor(80) - height} y1={floor(80)} />
    </GalleryPictureFrame>
  )
}

/** Attached to floors or roofs: the wall's top follows a pitched roof's underside. */
function WallTopAttached() {
  /** The roof's underside along x: a ridge over the wall's middle. */
  const under = (x: number) => 20 + 0.42 * Math.abs(x - 60)
  const { x0: a, x1: b } = WALL
  const ridge = (x0: number, x1: number, lift = 0): Point[] => [
    [x0, under(x0) - lift],
    [60, under(60) - lift],
    [x1, under(x1) - lift],
  ]
  return (
    <GalleryPictureFrame>
      <GroundSlab />
      <path
        d={`${polyline([...ridge(6, 114, 7), ...ridge(6, 114).reverse()])} Z`}
        className="gp-deck gp-edge"
      />
      <path d={`${polyline([[a, L1], ...ridge(a, b), [b, L1]])} Z`} className="gp-core gp-edge" />
      <Condition d={polyline(ridge(a, b))} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** From profile (the Top): an edited outline, its corners marked. */
function WallTopProfile() {
  const top: Point[] = [
    [WALL.x0, L1],
    [WALL.x0, 34],
    [50, 34],
    [50, 22],
    [74, 22],
    [WALL.x1, 40],
    [WALL.x1, L1],
  ]
  return (
    <GalleryPictureFrame>
      <LevelLine y={L2} />
      <GroundSlab />
      <path d={`${polyline(top)} Z`} className="gp-core gp-edge" />
      <Condition d={polyline(top.slice(1, -1))} />
      <Vertices points={top} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

// --- Wall Base ---------------------------------------------------------------------------------

/** Base at Level: the wall stands on its level's line. */
function WallBaseLevel() {
  const level = 56
  return (
    <GalleryPictureFrame>
      <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={level} y1={level + 7} className="gp-host gp-edge" />
      <WallFace top={10} base={level} />
      <LevelLine y={level} active />
    </GalleryPictureFrame>
  )
}

/** Base on floors: two slabs at different heights over the level; the wall's foot steps with them. */
function WallBaseFloors() {
  const left = 50
  const right = 42
  const step = 60
  return (
    <GalleryPictureFrame>
      <Band x0={OFF_LEFT} x1={step} y0={left} y1={left + 6} className="gp-deck gp-edge" />
      <Band x0={step} x1={OFF_RIGHT} y0={right} y1={right + 6} className="gp-deck gp-edge" />
      <path
        d={`M${WALL.x0} 10 H${WALL.x1} V${right} H${step} V${left} H${WALL.x0} Z`}
        className="gp-core gp-edge"
      />
      <Condition d={`M${WALL.x0} ${left} H${step} V${right} H${WALL.x1}`} />
      <LevelLine y={66} />
    </GalleryPictureFrame>
  )
}

/** From profile (the Base): an edited foot, its corners marked. */
function WallBaseProfile() {
  const base: Point[] = [
    [WALL.x0, 10],
    [WALL.x0, 46],
    [46, 56],
    [70, 56],
    [70, 48],
    [WALL.x1, 48],
    [WALL.x1, 10],
  ]
  return (
    <GalleryPictureFrame>
      <GroundSlab />
      <path d={`${polyline(base)} Z`} className="gp-core gp-edge" />
      <Condition d={polyline(base.slice(1, -1))} />
      <Vertices points={base} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

// --- Column Top: a column in elevation from x 54 to 66 -----------------------------------------

const COLUMN_FACE = { x0: 54, x1: 66 } as const

/** A column in elevation up to `top`, its top edge the named condition unless at a level. */
function ColumnFace({ top, marked = true }: { top: number; marked?: boolean }) {
  return (
    <g>
      <Band x0={COLUMN_FACE.x0} x1={COLUMN_FACE.x1} y0={top} y1={L1} className="gp-core gp-edge" />
      {marked && <Condition d={`M${COLUMN_FACE.x0} ${top} H${COLUMN_FACE.x1}`} />}
    </g>
  )
}

/** Structure above: the column ends under a beam. */
function ColumnTopStructure() {
  const beamBottom = 30
  return (
    <GalleryPictureFrame>
      <LevelLine y={L2} />
      <GroundSlab />
      <Band x0={14} x1={106} y0={beamBottom - 9} y1={beamBottom} className="gp-host gp-edge" />
      <ColumnFace top={beamBottom} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Ceiling: the column ends at the level's ceiling. */
function ColumnTopCeiling() {
  const ceiling = 28
  return (
    <GalleryPictureFrame>
      <LevelLine y={L2} />
      <GroundSlab />
      <Ceiling y={ceiling} />
      <ColumnFace top={ceiling} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Level: the column runs to Level 2. */
function ColumnTopLevel() {
  return (
    <GalleryPictureFrame>
      <GroundSlab />
      <ColumnFace top={L2} marked={false} />
      <LevelLine y={L2} active />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Unconnected: a free top at a height of its own. */
function ColumnTopUnconnected() {
  const top = 32
  return (
    <GalleryPictureFrame>
      <LevelLine y={L2} />
      <GroundSlab />
      <ColumnFace top={top} />
      <HeightMark x={42} y0={top} y1={L1} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

// --- Stair Top ---------------------------------------------------------------------------------

/** A stair's side in elevation: `risers` steps from Level 1 at x 22 up to `top`. */
function StairSide({ top, risers }: { top: number; risers: number }) {
  const rise = (L1 - top) / risers
  const going = 9
  const x0 = 22
  const end = x0 + going * risers
  let d = `M${x0} ${L1}`
  for (let i = 0; i < risers; i++) d += ` V${L1 - rise * (i + 1)} H${x0 + going * (i + 1)}`
  // The stringer's underside, under the nosings.
  d += ` V${top + rise * 1.6} L${x0 + going * 1.4} ${L1} Z`
  return (
    <g>
      <path d={d} className="gp-core gp-edge" />
      <Condition d={`M${end - going} ${top} H${end}`} />
    </g>
  )
}

/** Up to level: the stair climbs to Level 2 and its landing slab. */
function StairTopLevel() {
  const risers = 7
  return (
    <GalleryPictureFrame>
      <GroundSlab />
      <Band x0={22 + 9 * risers} x1={OFF_RIGHT} y0={L2} y1={L2 + 6} className="gp-deck gp-edge" />
      <StairSide top={L2} risers={risers} />
      <LevelLine y={L2} active />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Unconnected: the stair climbs a height of its own, short of Level 2. */
function StairTopUnconnected() {
  const top = 34
  return (
    <GalleryPictureFrame>
      <LevelLine y={L2} />
      <GroundSlab />
      <StairSide top={top} risers={4} />
      <HeightMark x={12} y0={top} y1={L1} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

// --- Location lines (plans) --------------------------------------------------------------------

/** A reference line across a plan at `y`: dashed, a dot at its start, an arrow at its end. */
function ReferenceLine({ y }: { y: number }) {
  return (
    <g>
      <line x1={8} x2={110} y1={y} y2={y} className="gp-ref-line" />
      <circle cx={8} cy={y} r={2.2} className="gp-ref-point" />
      <path d={`M105 ${y - 3.5} L112 ${y} L105 ${y + 3.5}`} className="gp-ref-arrow" />
    </g>
  )
}

/**
 * The wall's layer faces in plan, exterior (up) to interior (down), filling the picture's height so
 * the six lines sit well apart.
 */
const WALL_PLAN = { exterior: 8, sheathing: 22, core: 29, interior: 61, finish: 72 } as const
/** Each wall location line's place across the wall (`WallLocationLine`, every saved value). */
const WALL_LINE_Y: Readonly<Record<string, number>> = {
  'exterior-finish': WALL_PLAN.exterior,
  center: (WALL_PLAN.exterior + WALL_PLAN.finish) / 2,
  'interior-finish': WALL_PLAN.finish,
  'exterior-core': WALL_PLAN.core,
  'interior-core': WALL_PLAN.interior,
  'core-center': (WALL_PLAN.core + WALL_PLAN.interior) / 2,
}

/**
 * A wall's location line across the plan at `y` (WLG3): dashed, a cross tick at its start and a
 * filled arrowhead at its end (the drawn direction).
 */
function WallLocationMark({ y }: { y: number }) {
  const x0 = 7
  const x1 = 113
  return (
    <g>
      <line x1={x0} x2={x1 - 6} y1={y} y2={y} className="gp-location-line" />
      <line x1={x0} x2={x0} y1={y - 4.5} y2={y + 4.5} className="gp-location-start" />
      <path
        d={`M${x1 - 9} ${y - 5} L${x1 + 1} ${y} L${x1 - 9} ${y + 5} Z`}
        className="gp-location-head"
      />
    </g>
  )
}

/** A wall in plan, cladding outside (up), with its location line at `y`. */
function WallPlan({ y }: { y: number }) {
  const p = WALL_PLAN
  const layer = (y0: number, y1: number, className: string) => (
    <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={y0} y1={y1} className={`${className} gp-edge`} />
  )
  return (
    <GalleryPictureFrame>
      {layer(p.exterior, p.sheathing, 'gp-cladding')}
      {layer(p.sheathing, p.core, 'gp-sheathing')}
      {layer(p.core, p.interior, 'gp-core')}
      {layer(p.interior, p.finish, 'gp-finish')}
      <WallLocationMark y={y} />
    </GalleryPictureFrame>
  )
}

/** The stair run's edges in plan, its supports outside the run's width. */
const STAIR_PLAN = { supportLeft: 20, left: 24, right: 56, supportRight: 60 } as const
/** Each stair location line's place across the run (`StairLocationLineChoice`). */
const STAIR_LINE_Y: Readonly<Record<string, number>> = {
  centre: (STAIR_PLAN.left + STAIR_PLAN.right) / 2,
  left: STAIR_PLAN.left,
  right: STAIR_PLAN.right,
  'support-left': STAIR_PLAN.supportLeft,
  'support-right': STAIR_PLAN.supportRight,
}

/** A straight run in plan, walked to the right, with its location line at `y`. */
function StairPlan({ y }: { y: number }) {
  const p = STAIR_PLAN
  return (
    <GalleryPictureFrame>
      <Band x0={14} x1={106} y0={p.left} y1={p.right} className="gp-finish gp-edge" />
      {Array.from({ length: 8 }, (_, i) => 14 + 92 * ((i + 1) / 9)).map((x) => (
        <line key={x} x1={x} x2={x} y1={p.left} y2={p.right} className="gp-thin" />
      ))}
      <Band x0={14} x1={106} y0={p.supportLeft} y1={p.left} className="gp-sheathing gp-edge" />
      <Band x0={14} x1={106} y0={p.right} y1={p.supportRight} className="gp-sheathing gp-edge" />
      <ReferenceLine y={y} />
    </GalleryPictureFrame>
  )
}

/** The railing's faces in plan: its posts' sides around the rail. */
const RAILING_PLAN = { left: 32, right: 48 } as const
/** Each railing location line's place across the railing (`RailingLocationLineChoice`). */
const RAILING_LINE_Y: Readonly<Record<string, number>> = {
  centre: (RAILING_PLAN.left + RAILING_PLAN.right) / 2,
  left: RAILING_PLAN.left,
  right: RAILING_PLAN.right,
}

/** A railing in plan, drawn to the right: posts under a rail, the location line at `y`. */
function RailingPlan({ y }: { y: number }) {
  const p = RAILING_PLAN
  const mid = (p.left + p.right) / 2
  return (
    <GalleryPictureFrame>
      {[18, 46, 74, 102].map((x) => (
        <Band key={x} x0={x - 8} x1={x + 8} y0={p.left} y1={p.right} className="gp-host gp-edge" />
      ))}
      <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={mid - 3} y1={mid + 3} className="gp-core gp-edge" />
      <ReferenceLine y={y} />
    </GalleryPictureFrame>
  )
}

// --- Beam ends (plans) -------------------------------------------------------------------------

/** The beam's side faces and the supporting column's extents in plan. */
const BEAM = { top: 32, bottom: 44 } as const
const COLUMN = { x0: 76, x1: 96, y0: 28, y1: 48 } as const

/** The column in plan; `hidden`: its outline dashed, under a beam drawn over it. */
function ColumnPlan({ hidden = false }: { hidden?: boolean }) {
  return (
    <Band
      x0={COLUMN.x0}
      x1={COLUMN.x1}
      y0={COLUMN.y0}
      y1={COLUMN.y1}
      className={hidden ? 'gp-hidden-edge' : 'gp-host gp-edge'}
    />
  )
}

/** Trim to support: the beam stops at the column's face. */
function BeamEndTrim() {
  return (
    <GalleryPictureFrame>
      <ColumnPlan />
      <Band
        x0={OFF_LEFT}
        x1={COLUMN.x0}
        y0={BEAM.top}
        y1={BEAM.bottom}
        className="gp-core gp-edge"
      />
      <Condition d={`M${COLUMN.x0} ${BEAM.top} V${BEAM.bottom}`} />
    </GalleryPictureFrame>
  )
}

/** Continue into support: the beam runs on over the column to its far face. */
function BeamEndContinue() {
  return (
    <GalleryPictureFrame>
      <ColumnPlan />
      <Band
        x0={OFF_LEFT}
        x1={COLUMN.x1}
        y0={BEAM.top}
        y1={BEAM.bottom}
        className="gp-core gp-edge"
      />
      <ColumnPlan hidden />
      <Condition d={`M${COLUMN.x1} ${BEAM.top} V${BEAM.bottom}`} />
    </GalleryPictureFrame>
  )
}

/** Miter where compatible: two beams meet at a corner on a column, cut at the half angle. */
function BeamEndMiter() {
  const outer = COLUMN.x1 - 4
  const inner = outer - (BEAM.bottom - BEAM.top)
  return (
    <GalleryPictureFrame>
      <ColumnPlan />
      <path
        d={`M${OFF_LEFT} ${BEAM.top} H${outer} L${inner} ${BEAM.bottom} H${OFF_LEFT} Z`}
        className="gp-core gp-edge"
      />
      <path
        d={`M${outer} ${BEAM.top} V${OFF_BOTTOM} H${inner} V${BEAM.bottom} Z`}
        className="gp-core gp-edge"
      />
      <Condition d={`M${outer} ${BEAM.top} L${inner} ${BEAM.bottom}`} />
    </GalleryPictureFrame>
  )
}

/** Cross-Section Vertical: a plumb wall in section standing on Level 1. */
function WallCrossSectionVertical() {
  const top = 16
  return (
    <GalleryPictureFrame>
      <GroundSlab />
      <Band x0={52} x1={68} y0={top} y1={L1} className="gp-core gp-edge" />
      <Condition d={`M60 ${top} V${L1}`} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Cross-Section Slanted: a tilted wall in section with a dashed plumb reference. */
function WallCrossSectionSlanted() {
  const top = 16
  return (
    <GalleryPictureFrame>
      <GroundSlab />
      <line x1={52} x2={52} y1={top - 4} y2={L1} className="gp-level" />
      <path d={`M44 ${L1} L60 ${L1} L78 ${top} L62 ${top} Z`} className="gp-core gp-edge" />
      <Condition d={`M52 ${L1} L70 ${top}`} />
      <LevelLine y={L1} />
    </GalleryPictureFrame>
  )
}

/** Pictures keyed `<prefix>/<value>`, one per entry of `places`, drawn by `draw`. */
const keyed = (
  prefix: string,
  places: Readonly<Record<string, number>>,
  draw: (y: number) => ReactNode,
): Record<string, () => ReactNode> =>
  Object.fromEntries(
    Object.entries(places).map(([value, y]) => [`${prefix}/${value}`, () => draw(y)]),
  )

/** The pictures by key, as the header lists them. */
export const BUILDER_ELEMENT_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'wall-top/ceiling': () => <WallTopCeiling />,
  'wall-top/level': () => <WallTopLevel />,
  'wall-top/unconnected': () => <WallTopUnconnected />,
  'wall-top/base': () => <WallTopBase />,
  'wall-top/attached': () => <WallTopAttached />,
  'wall-top/profile': () => <WallTopProfile />,
  'wall-base/level': () => <WallBaseLevel />,
  'wall-base/floors': () => <WallBaseFloors />,
  'wall-base/profile': () => <WallBaseProfile />,
  'wall-cross-section/vertical': () => <WallCrossSectionVertical />,
  'wall-cross-section/slanted': () => <WallCrossSectionSlanted />,
  'column-top/structure': () => <ColumnTopStructure />,
  'column-top/ceiling': () => <ColumnTopCeiling />,
  'column-top/level': () => <ColumnTopLevel />,
  'column-top/unconnected': () => <ColumnTopUnconnected />,
  'stair-top/level': () => <StairTopLevel />,
  'stair-top/unconnected': () => <StairTopUnconnected />,
  ...keyed('wall-location-line', WALL_LINE_Y, (y) => <WallPlan y={y} />),
  ...keyed('stair-location-line', STAIR_LINE_Y, (y) => <StairPlan y={y} />),
  ...keyed('railing-location-line', RAILING_LINE_Y, (y) => <RailingPlan y={y} />),
  'beam-end/trim': () => <BeamEndTrim />,
  'beam-end/miter': () => <BeamEndMiter />,
  'beam-end/continue': () => <BeamEndContinue />,
}
