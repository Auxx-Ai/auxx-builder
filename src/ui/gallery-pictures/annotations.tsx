/**
 * Gallery pictures of the rollout package `GR-B` (gallery rollout, `GR-0` contract): Dimension kinds (`dimension-kind/<value>`), text and tag frames (`text-frame/<value>`), leader arrowheads (`arrowhead/<value>`).
 * `<value>` is the option's saved value. Drawn as the pilot's pictures are: inside
 * `GalleryPictureFrame`, theme colors only (`gallery-pictures.css`), no raster images.
 *
 * Text is never drawn as glyphs (GP9): a dimension's value and a note's lines are short thick
 * strokes (`gp-text-line`).
 */
import type { ReactNode } from 'react'
import type { DimensionToolKind } from '../../editor/dimension-tool-kinds'
import type { ArrowheadShape } from '../../model/picture-options'
import { GalleryPictureFrame } from './frame'

type Point = readonly [number, number]

/** A unit vector at `deg` degrees, counterclockwise on screen (y down). */
const dir = (deg: number): Point => [
  Math.cos((deg * Math.PI) / 180),
  -Math.sin((deg * Math.PI) / 180),
]
const at = ([x, y]: Point, [dx, dy]: Point, length: number): Point => [
  x + dx * length,
  y + dy * length,
]
const fmt = (n: number) => Math.round(n * 100) / 100
const pt = ([x, y]: Point) => `${fmt(x)} ${fmt(y)}`

/** A filled arrowhead with its tip at `tip`, pointing along `d`. */
function Head({
  tip,
  d,
  length = 6,
  half = 2.2,
}: {
  tip: Point
  d: Point
  length?: number
  half?: number
}) {
  const [bx, by] = at(tip, d, -length)
  const [nx, ny] = [-d[1], d[0]]
  return (
    <polygon
      points={`${pt(tip)} ${pt([bx + nx * half, by + ny * half])} ${pt([bx - nx * half, by - ny * half])}`}
      className="gp-dim-head"
    />
  )
}

/** A dimension's oblique tick at `p` on a line along `d`. */
const tick = (p: Point, d: Point, half = 3): string => {
  const s: Point = [(d[0] - d[1]) / Math.SQRT2, (d[1] + d[0]) / Math.SQRT2]
  return `M${pt(at(p, s, -half))} L${pt(at(p, s, half))}`
}

/** A dimension's value: a short stroke centered at `[x, y]`. */
const Value = ({ x, y, width = 20 }: { x: number; y: number; width?: number }) => (
  <path d={`M${fmt(x - width / 2)} ${y} H${fmt(x + width / 2)}`} className="gp-text-line" />
)

// -------------------------------------------------------------------------------------------------
// Dimension kinds: the measured geometry in the foreground, the dimension in the accent color.
// -------------------------------------------------------------------------------------------------

function Linear() {
  return (
    <GalleryPictureFrame>
      <rect x={20} y={50} width={80} height={12} className="gp-host gp-edge" />
      <path d="M20 47 V25 M100 47 V25" className="gp-thin" />
      <path
        d={`M20 30 H100 ${tick([20, 30], [1, 0])} ${tick([100, 30], [1, 0])}`}
        className="gp-dim"
      />
      <Value x={60} y={22} />
    </GalleryPictureFrame>
  )
}

function Angular() {
  const vertex: Point = [22, 64]
  const angle = 35
  const radius = 56
  const start = at(vertex, dir(0), radius)
  const end = at(vertex, dir(angle), radius)
  return (
    <GalleryPictureFrame>
      <path
        d={`M${pt(at(vertex, dir(0), 86))} L${pt(vertex)} L${pt(at(vertex, dir(angle), 90))}`}
        className="gp-track"
      />
      <path d={`M${pt(start)} A${radius} ${radius} 0 0 0 ${pt(end)}`} className="gp-dim" />
      <Head tip={start} d={[0, 1]} />
      <Head tip={end} d={dir(angle + 90)} />
      <Value x={90} y={46} width={16} />
    </GalleryPictureFrame>
  )
}

function Radius() {
  const center: Point = [36, 64]
  const radius = 50
  const rim = at(center, dir(40), radius)
  return (
    <GalleryPictureFrame>
      <path
        d={`M${pt(at(center, dir(0), radius))} A${radius} ${radius} 0 0 0 ${pt(at(center, dir(90), radius))}`}
        className="gp-track"
      />
      <path
        d={`M${center[0] - 3} ${center[1]} h6 M${center[0]} ${center[1] - 3} v6`}
        className="gp-thin"
      />
      <path d={`M${pt(center)} L${pt(rim)}`} className="gp-dim" />
      <Head tip={rim} d={dir(40)} />
      <Value x={50} y={36} width={18} />
    </GalleryPictureFrame>
  )
}

function Diameter() {
  return (
    <GalleryPictureFrame>
      <circle cx={60} cy={44} r={30} className="gp-track" />
      <path d="M30 44 H90" className="gp-dim" />
      <Head tip={[30, 44]} d={[-1, 0]} />
      <Head tip={[90, 44]} d={[1, 0]} />
      <Value x={60} y={37} width={18} />
    </GalleryPictureFrame>
  )
}

function ArcLength() {
  const center: Point = [60, 88]
  const radius = 50
  const dimension = 64
  const arc = (r: number) =>
    `M${pt(at(center, dir(35), r))} A${r} ${r} 0 0 0 ${pt(at(center, dir(145), r))}`
  return (
    <GalleryPictureFrame>
      <path d={arc(radius)} className="gp-track" />
      <path
        d={[35, 145]
          .map(
            (deg) =>
              `M${pt(at(center, dir(deg), radius + 2))} L${pt(at(center, dir(deg), dimension + 3))}`,
          )
          .join(' ')}
        className="gp-thin"
      />
      <path
        d={`${arc(dimension)} ${tick(at(center, dir(35), dimension), dir(125))} ${tick(at(center, dir(145), dimension), dir(235))}`}
        className="gp-dim"
      />
      <Value x={60} y={16} />
    </GalleryPictureFrame>
  )
}

const DIMENSION_KINDS: Readonly<Record<DimensionToolKind, () => ReactNode>> = {
  linear: Linear,
  angular: Angular,
  radius: Radius,
  diameter: Diameter,
  'arc-length': ArcLength,
}

// -------------------------------------------------------------------------------------------------
// Text frames: two lines of text, and the frame around them.
// -------------------------------------------------------------------------------------------------

/** The frames drawn (the text fields' `TextFrameChoice`: the saved frame, or none). */
type FrameChoice = 'none' | 'box' | 'circle' | 'pill'

const FRAME_SHAPES: Readonly<Record<FrameChoice, () => ReactNode>> = {
  none: () => null,
  box: () => <rect x={33} y={24} width={54} height={32} className="gp-frame" />,
  circle: () => <circle cx={60} cy={40.5} r={27} className="gp-frame" />,
  pill: () => <rect x={25} y={26} width={70} height={29} rx={14.5} className="gp-frame" />,
}

const textFrame = (frame: FrameChoice) => () => (
  <GalleryPictureFrame>
    {FRAME_SHAPES[frame]()}
    <path d="M45 36 H75 M49 45 H71" className="gp-text-line" />
  </GalleryPictureFrame>
)

// -------------------------------------------------------------------------------------------------
// Leader arrowheads: a note at the top right, its leader with a shoulder down to the end shape.
// -------------------------------------------------------------------------------------------------

const LEADER_END: Point = [24, 62]
/** The leader's direction into its end. */
const LEADER_IN: Point = [-Math.SQRT1_2, Math.SQRT1_2]

/** The end shapes drawn: the arrowhead shapes (FA1, `ARROWHEAD_SHAPES`) and none. */
type LeaderEnd = ArrowheadShape | 'none'

const LEADER_ENDS: Readonly<Record<LeaderEnd, () => ReactNode>> = {
  arrow: () => <Head tip={LEADER_END} d={LEADER_IN} length={10} half={4} />,
  dot: () => <circle cx={LEADER_END[0]} cy={LEADER_END[1]} r={3.6} className="gp-dim-head" />,
  // A circle with a cross (the target, the elevation annotation's).
  target: () => (
    <path
      d={`M${LEADER_END[0] - 6.5} ${LEADER_END[1]} a6.5 6.5 0 1 0 13 0 a6.5 6.5 0 1 0 -13 0 M${LEADER_END[0] - 9.5} ${LEADER_END[1]} h19 M${LEADER_END[0]} ${LEADER_END[1] - 9.5} v19`}
      className="gp-dim"
    />
  ),
  // A slash through the end at 45° to the leader (the dimension tick).
  tick: () => <path d={`M${LEADER_END[0]} ${LEADER_END[1] - 7} v14`} className="gp-dim" />,
  none: () => null,
}

const arrowhead = (end: LeaderEnd) => () => (
  <GalleryPictureFrame>
    <path d="M72 22 H102 M76 31 H98" className="gp-text-line" />
    <path d={`M68 26 H60 L${pt(LEADER_END)}`} className="gp-dim" />
    {LEADER_ENDS[end]()}
  </GalleryPictureFrame>
)

export const ANNOTATION_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...Object.fromEntries(
    Object.entries(DIMENSION_KINDS).map(([kind, draw]) => [`dimension-kind/${kind}`, draw]),
  ),
  ...Object.fromEntries(
    (Object.keys(FRAME_SHAPES) as FrameChoice[]).map((frame) => [
      `text-frame/${frame}`,
      textFrame(frame),
    ]),
  ),
  ...Object.fromEntries(
    (Object.keys(LEADER_ENDS) as LeaderEnd[]).map((end) => [`arrowhead/${end}`, arrowhead(end)]),
  ),
}
