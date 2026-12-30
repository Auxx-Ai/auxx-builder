/**
 * Wall joint pictures: a vertical section through a wall, exterior on the left (cladding,
 * sheathing, the stud core, the interior finish), meeting a floor band above (top joints) or below
 * (base joints). Each shows where each layer group ends under the starter rules
 * (`WALL_JOINT_STARTER_TYPES`); the dashed line is the wall's own end. Schematic, not to scale.
 */
import type { ReactNode } from 'react'
import { Band, GalleryPictureFrame, usePatternId } from './frame'

/** The layer faces across the wall, exterior to interior. */
const X = { cladding: 32, sheathing: 38, core: 43, finish: 60, interior: 64 } as const
/** Past the frame's edges, so a band runs off the picture. */
const OFF_TOP = -1
const OFF_BOTTOM = 81
const OFF_RIGHT = 121

/** A top joint's host: its top face, the top of its structure (under the deck) and its underside. */
const TOP = { hostTop: 18, structureTop: 21, hostBottom: 34 } as const
/** A base joint's host, the same faces. */
const BASE = { hostTop: 50, structureTop: 53, hostBottom: 66 } as const

type Span = readonly [top: number, bottom: number]

/** The four layer groups, each from `top` to `bottom`. */
function WallLayers({
  cladding,
  sheathing,
  core,
  finish,
}: {
  cladding: Span
  sheathing: Span
  core: Span
  finish: Span
}) {
  return (
    <g>
      <Band
        x0={X.cladding}
        x1={X.sheathing}
        y0={cladding[0]}
        y1={cladding[1]}
        className="gp-cladding gp-edge"
      />
      <Band
        x0={X.sheathing}
        x1={X.core}
        y0={sheathing[0]}
        y1={sheathing[1]}
        className="gp-sheathing gp-edge"
      />
      <Band x0={X.core} x1={X.finish} y0={core[0]} y1={core[1]} className="gp-core gp-edge" />
      <Band
        x0={X.finish}
        x1={X.interior}
        y0={finish[0]}
        y1={finish[1]}
        className="gp-finish gp-edge"
      />
    </g>
  )
}

/** Plates across the core: `count` 3-unit plates downward from `y` (top joints) or upward (base). */
function Plates({ y, count, down }: { y: number; count: number; down: boolean }) {
  return (
    <g>
      {Array.from({ length: count }, (_, i) => {
        const a = down ? y + i * 3 : y - i * 3
        return (
          <Band
            key={i}
            x0={X.core}
            x1={X.finish}
            y0={a}
            y1={down ? a + 3 : a - 3}
            className="gp-plate gp-edge"
          />
        )
      })}
    </g>
  )
}

/** A framed floor from `x0` to the right edge: a deck over its structure, with an optional rim. */
function FramedFloor({
  x0,
  faces,
  rimAt,
}: {
  x0: number
  faces: { hostTop: number; structureTop: number; hostBottom: number }
  rimAt?: number
}) {
  return (
    <g>
      <Band
        x0={x0}
        x1={OFF_RIGHT}
        y0={faces.hostTop}
        y1={faces.structureTop}
        className="gp-deck gp-edge"
      />
      <Band
        x0={x0}
        x1={OFF_RIGHT}
        y0={faces.structureTop}
        y1={faces.hostBottom}
        className="gp-host gp-edge"
      />
      {rimAt !== undefined && (
        <Band
          x0={rimAt}
          x1={rimAt + 3}
          y0={faces.structureTop}
          y1={faces.hostBottom}
          className="gp-core gp-edge"
        />
      )}
    </g>
  )
}

/** Concrete with a few aggregate dots, over the given extents. */
function Concrete({ x0, x1, y0, y1 }: { x0: number; x1: number; y0: number; y1: number }) {
  const id = usePatternId('concrete')
  return (
    <g>
      <defs>
        <pattern id={id} width="9" height="7" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="0.7" className="gp-concrete-grain" />
          <circle cx="6.5" cy="5" r="0.5" className="gp-concrete-grain" />
        </pattern>
      </defs>
      <Band x0={x0} x1={x1} y0={y0} y1={y1} className="gp-concrete gp-edge" />
      <rect
        x={Math.min(x0, x1)}
        y={Math.min(y0, y1)}
        width={Math.abs(x1 - x0)}
        height={Math.abs(y1 - y0)}
        fill={`url(#${id})`}
      />
    </g>
  )
}

/** The wall's own end, dashed across the wall's thickness. */
function WallEnd({ y }: { y: number }) {
  return <line x1={X.cladding - 5} x2={X.interior + 5} y1={y} y2={y} className="gp-wall-end" />
}

function Flush() {
  return (
    <GalleryPictureFrame>
      <FramedFloor x0={X.cladding} faces={TOP} />
      <WallLayers
        cladding={[TOP.hostBottom, OFF_BOTTOM]}
        sheathing={[TOP.hostBottom, OFF_BOTTOM]}
        core={[TOP.hostBottom, OFF_BOTTOM]}
        finish={[TOP.hostBottom, OFF_BOTTOM]}
      />
      <WallEnd y={TOP.hostBottom} />
    </GalleryPictureFrame>
  )
}

function PlatformFrame() {
  return (
    <GalleryPictureFrame>
      <FramedFloor x0={X.core} faces={TOP} rimAt={X.core} />
      <WallLayers
        cladding={[TOP.hostTop, OFF_BOTTOM]}
        sheathing={[TOP.hostTop, OFF_BOTTOM]}
        core={[TOP.hostBottom, OFF_BOTTOM]}
        finish={[TOP.hostBottom, OFF_BOTTOM]}
      />
      <Plates y={TOP.hostBottom} count={2} down />
      <WallEnd y={TOP.hostBottom} />
    </GalleryPictureFrame>
  )
}

function LapOverRim() {
  return (
    <GalleryPictureFrame>
      <FramedFloor x0={X.core} faces={BASE} rimAt={X.core} />
      <WallLayers
        cladding={[OFF_TOP, BASE.hostBottom]}
        sheathing={[OFF_TOP, BASE.hostBottom]}
        core={[OFF_TOP, BASE.hostTop]}
        finish={[OFF_TOP, BASE.hostTop]}
      />
      <Plates y={BASE.hostTop} count={1} down={false} />
      <WallEnd y={BASE.hostTop} />
    </GalleryPictureFrame>
  )
}

/** Sill lap 2″ and Sill lap 50 mm: the exterior layers run a short lap below the wall's base. */
function SillLap() {
  const lap = BASE.hostTop + 8
  return (
    <GalleryPictureFrame>
      <Concrete x0={X.core} x1={OFF_RIGHT} y0={BASE.hostTop} y1={OFF_BOTTOM} />
      <WallLayers
        cladding={[OFF_TOP, lap]}
        sheathing={[OFF_TOP, lap]}
        core={[OFF_TOP, BASE.hostTop]}
        finish={[OFF_TOP, BASE.hostTop]}
      />
      <Plates y={BASE.hostTop} count={1} down={false} />
      <WallEnd y={BASE.hostTop} />
    </GalleryPictureFrame>
  )
}

/** Foundation sill (schema 119): every layer keeps its own end; a treated sill plate on concrete. */
function FoundationSill() {
  return (
    <GalleryPictureFrame>
      <Concrete x0={X.cladding} x1={OFF_RIGHT} y0={BASE.hostTop} y1={OFF_BOTTOM} />
      <WallLayers
        cladding={[OFF_TOP, BASE.hostTop]}
        sheathing={[OFF_TOP, BASE.hostTop]}
        core={[OFF_TOP, BASE.hostTop]}
        finish={[OFF_TOP, BASE.hostTop]}
      />
      <Band
        x0={X.core}
        x1={X.finish}
        y0={BASE.hostTop - 3}
        y1={BASE.hostTop}
        className="gp-sill gp-edge"
      />
      <WallEnd y={BASE.hostTop} />
    </GalleryPictureFrame>
  )
}

/** Eave: a roof sloping down to the outside; the exterior layers run up to its structure's top. */
function Eave() {
  /** The roof's underside, its structure's top and its top along x. */
  const under = (x: number) => 48 - 0.3 * x
  const structure = (x: number) => under(x) - 10
  const top = (x: number) => under(x) - 13
  const x0 = 8
  const band = (upper: (x: number) => number, lower: (x: number) => number, a: number, b: number) =>
    `M${a} ${upper(a)} L${b} ${upper(b)} L${b} ${lower(b)} L${a} ${lower(a)} Z`
  /** A layer from the bottom edge up to `upper`, between faces `a` and `b`. */
  const layer = (upper: (x: number) => number, a: number, b: number) =>
    `M${a} ${OFF_BOTTOM} L${a} ${upper(a)} L${b} ${upper(b)} L${b} ${OFF_BOTTOM} Z`
  return (
    <GalleryPictureFrame>
      <path d={band(top, structure, x0, OFF_RIGHT)} className="gp-deck gp-edge" />
      <path d={band(structure, under, x0, OFF_RIGHT)} className="gp-host gp-edge" />
      <path d={layer(structure, X.cladding, X.sheathing)} className="gp-cladding gp-edge" />
      <path d={layer(structure, X.sheathing, X.core)} className="gp-sheathing gp-edge" />
      <path d={layer(under, X.core, X.finish)} className="gp-core gp-edge" />
      <path d={layer(under, X.finish, X.interior)} className="gp-finish gp-edge" />
      <line
        x1={X.cladding - 5}
        y1={under(X.cladding - 5)}
        x2={X.interior + 5}
        y2={under(X.interior + 5)}
        className="gp-wall-end"
      />
    </GalleryPictureFrame>
  )
}

/** Balloon frame: the studs run past the floor, which hangs on a rim at the core's interior face. */
function BalloonFrame() {
  return (
    <GalleryPictureFrame>
      <FramedFloor x0={X.finish} faces={TOP} rimAt={X.finish} />
      <WallLayers
        cladding={[TOP.hostTop, OFF_BOTTOM]}
        sheathing={[TOP.hostTop, OFF_BOTTOM]}
        core={[TOP.hostTop, OFF_BOTTOM]}
        finish={[TOP.hostBottom, OFF_BOTTOM]}
      />
      <WallEnd y={TOP.hostBottom} />
    </GalleryPictureFrame>
  )
}

/** Steel stud under slab: a deflection gap under a concrete slab for the studs and the finish. */
function SteelStudUnderSlab() {
  const gap = TOP.hostBottom + 4
  return (
    <GalleryPictureFrame>
      <Concrete x0={X.core} x1={OFF_RIGHT} y0={TOP.hostTop} y1={TOP.hostBottom} />
      <WallLayers
        cladding={[TOP.hostTop, OFF_BOTTOM]}
        sheathing={[TOP.hostTop, OFF_BOTTOM]}
        core={[gap, OFF_BOTTOM]}
        finish={[gap, OFF_BOTTOM]}
      />
      {/* The deflection track, fixed to the slab, its legs lapping the studs */}
      <path
        d={`M${X.core + 1} ${gap + 4} V${TOP.hostBottom + 0.5} H${X.finish - 1} V${gap + 4}`}
        className="gp-track"
      />
      <WallEnd y={TOP.hostBottom} />
    </GalleryPictureFrame>
  )
}

/** No joint type: every layer ends flat at the wall's end. */
function NoJoint() {
  const end = 24
  return (
    <GalleryPictureFrame>
      <WallLayers
        cladding={[end, OFF_BOTTOM]}
        sheathing={[end, OFF_BOTTOM]}
        core={[end, OFF_BOTTOM]}
        finish={[end, OFF_BOTTOM]}
      />
      <WallEnd y={end} />
    </GalleryPictureFrame>
  )
}

/** A joint type of the design's own: a neutral joint symbol over an outlined wall and floor. */
function CustomJoint() {
  const y = TOP.hostBottom
  const cx = (X.cladding + X.interior) / 2
  return (
    <GalleryPictureFrame>
      <path
        d={`M${X.cladding} ${TOP.hostTop} H${OFF_RIGHT} M${X.cladding} ${y} H${OFF_RIGHT}`}
        className="gp-outline"
      />
      <path
        d={`M${X.cladding} ${TOP.hostTop} V${OFF_BOTTOM} M${X.interior} ${y} V${OFF_BOTTOM}`}
        className="gp-outline"
      />
      {[X.sheathing, X.core, X.finish].map((x) => (
        <line
          key={x}
          x1={x}
          x2={x}
          y1={y + 6}
          y2={OFF_BOTTOM}
          className="gp-thin"
          strokeDasharray="2 2"
        />
      ))}
      <circle cx={cx} cy={y} r={11} className="gp-symbol" />
      <path
        d={`M${cx - 5} ${y - 5} L${cx + 5} ${y + 5} M${cx + 5} ${y - 5} L${cx - 5} ${y + 5}`}
        className="gp-symbol-mark"
      />
    </GalleryPictureFrame>
  )
}

/** Wall joint pictures by key (`wall-joint/<catalog id without the prefix>`, `none`, `custom`). */
export const WALL_JOINT_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'wall-joint/flush': () => <Flush />,
  'wall-joint/platform-frame': () => <PlatformFrame />,
  'wall-joint/lap-over-rim': () => <LapOverRim />,
  'wall-joint/sill-lap-2in': () => <SillLap />,
  'wall-joint/sill-lap-50mm': () => <SillLap />,
  'wall-joint/eave': () => <Eave />,
  'wall-joint/balloon-frame': () => <BalloonFrame />,
  'wall-joint/steel-stud-under-slab': () => <SteelStudUnderSlab />,
  'wall-joint/foundation-sill': () => <FoundationSill />,
  'wall-joint/none': () => <NoJoint />,
  'wall-joint/custom': () => <CustomJoint />,
}
