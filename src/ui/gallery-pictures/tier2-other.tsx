/**
 * Gallery pictures of the Tier 2 rollout, Builder other and PDF (G2-C). Hand-drawn SVGs in
 * `GalleryPictureFrame`, theme colors, no text or raster images; keys are `<field>/<value>`.
 * Classes shared with other packages come from gallery-pictures.css; this package's own go in
 * tier2-other.css.
 *
 * - `sketch-mode/<SketchRegionMode>`: `separate`, `add`, `subtract`. An outline in the sketch and a
 *   new shape closing over its corner (in the accent): Separate keeps both outlines, the overlap
 *   seen through; Add merges them into one outline; Subtract cuts the shape out, its outline dashed
 *   as it is not kept.
 * - `joint-kind/<FamilyJointKind>`: `hinge`, `slide`, `fixed`. Two parts of a mechanism: turning
 *   about a pivot with a turning arrow; a block on a rail with a two-way arrow; joined rigidly with
 *   two bolts.
 * - `toolbar-buttons/<ToolbarDisplay>`: `large`, `icons-text`, `text`, `icons` (Automatic, whose
 *   look follows the window, has no picture). A toolbar strip: three large buttons, icon over
 *   label; a row of icon-over-label buttons running off the right edge; small text buttons (labels
 *   as bars); small square icon buttons.
 * - `measure-to/<PdfMeasureTo>`: `inside`, `centerline`, `outside`. A room's walls in plan with the
 *   measured area on their inside face, centerline or outside face.
 * - `label-leader/<PdfLabelLeader>`: `away`, `arc`, `never`. A measured line, its anchor and a label
 *   moved away from it, joined by a line, an arc or nothing (the Label row's leader icons).
 *
 * PDF appearance and the PDF Measure tool's Kind reuse `pdf-appearance/*` (pdf-view.tsx) and
 * `dimension-kind/*` (annotations.tsx). Values are spelled out here: `src/ui` may not import
 * `src/pdf`.
 */
import type { ReactNode } from 'react'
import { Band, GalleryPictureFrame, usePatternId } from './frame'
import './tier2-other.css'

type Point = readonly [number, number]
const pt = ([x, y]: Point) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`

/** A filled arrowhead with its tip at `tip`, pointing along the unit vector `d`. */
function Head({ tip, d }: { tip: Point; d: Point }) {
  const length = 6
  const half = 2.6
  const base: Point = [tip[0] - d[0] * length, tip[1] - d[1] * length]
  const normal: Point = [-d[1], d[0]]
  return (
    <polygon
      points={`${pt(tip)} ${pt([base[0] + normal[0] * half, base[1] + normal[1] * half])} ${pt([base[0] - normal[0] * half, base[1] - normal[1] * half])}`}
      className="gp-t2c-motion-head"
    />
  )
}

type Box = { x0: number; x1: number; y0: number; y1: number }
const rectPath = (r: Box) => `M${r.x0} ${r.y0} H${r.x1} V${r.y1} H${r.x0} Z`

// --- Sketch Mode ------------------------------------------------------------------------------

/** The sketch's outline, and the new shape closing over its lower right corner. */
const OUTLINE: Box = { x0: 16, x1: 74, y0: 14, y1: 58 }
const SHAPE: Box = { x0: 50, x1: 104, y0: 32, y1: 68 }

const SKETCH_MODE_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'sketch-mode/separate': () => (
    <GalleryPictureFrame>
      <path d={rectPath(OUTLINE)} className="gp-t2c-see gp-edge" />
      <path d={rectPath(SHAPE)} className="gp-t2c-see gp-t2c-shape-edge" />
    </GalleryPictureFrame>
  ),
  'sketch-mode/add': () => (
    <GalleryPictureFrame>
      <path
        d={`M${OUTLINE.x0} ${OUTLINE.y0} H${OUTLINE.x1} V${SHAPE.y0} H${SHAPE.x1} V${SHAPE.y1} H${SHAPE.x0} V${OUTLINE.y1} H${OUTLINE.x0} Z`}
        className="gp-t2c-region gp-t2c-shape-edge"
      />
    </GalleryPictureFrame>
  ),
  'sketch-mode/subtract': () => (
    <GalleryPictureFrame>
      <path
        d={`M${OUTLINE.x0} ${OUTLINE.y0} H${OUTLINE.x1} V${SHAPE.y0} H${SHAPE.x0} V${OUTLINE.y1} H${OUTLINE.x0} Z`}
        className="gp-t2c-region gp-edge"
      />
      <path d={rectPath(SHAPE)} className="gp-t2c-shape-cut" />
    </GalleryPictureFrame>
  ),
}

// --- Mechanism joint Kind ---------------------------------------------------------------------

const PIVOT: Point = [58, 56]

function Hinge() {
  // The turning arrow round the pivot, past the moving part's end.
  const radius = 50
  const from = (10 * Math.PI) / 180
  const to = (62 * Math.PI) / 180
  const start: Point = [PIVOT[0] + radius * Math.cos(from), PIVOT[1] - radius * Math.sin(from)]
  const end: Point = [PIVOT[0] + radius * Math.cos(to), PIVOT[1] - radius * Math.sin(to)]
  return (
    <GalleryPictureFrame>
      <Band x0={10} x1={PIVOT[0] + 4} y0={51} y1={61} className="gp-host gp-edge" />
      <g transform={`rotate(-36 ${pt(PIVOT)})`}>
        <Band x0={PIVOT[0] - 4} x1={PIVOT[0] + 42} y0={51} y1={61} className="gp-core gp-edge" />
      </g>
      <circle cx={PIVOT[0]} cy={PIVOT[1]} r={3.5} className="gp-t2c-pin" />
      <path d={`M${pt(start)} A${radius} ${radius} 0 0 0 ${pt(end)}`} className="gp-t2c-motion" />
      <Head tip={end} d={[-Math.sin(to), -Math.cos(to)]} />
    </GalleryPictureFrame>
  )
}

const JOINT_KIND_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'joint-kind/hinge': () => <Hinge />,
  'joint-kind/slide': () => (
    <GalleryPictureFrame>
      <Band x0={8} x1={112} y0={52} y1={60} className="gp-host gp-edge" />
      <Band x0={44} x1={76} y0={38} y1={52} className="gp-core gp-edge" />
      <path d="M36 26 H84" className="gp-t2c-motion" />
      <Head tip={[32, 26]} d={[-1, 0]} />
      <Head tip={[88, 26]} d={[1, 0]} />
    </GalleryPictureFrame>
  ),
  'joint-kind/fixed': () => (
    <GalleryPictureFrame>
      <Band x0={12} x1={70} y0={50} y1={60} className="gp-host gp-edge" />
      <Band x0={56} x1={66} y0={12} y1={60} className="gp-core gp-edge" />
      <circle cx={61} cy={55} r={2} className="gp-t2c-bolt" />
      <circle cx={61} cy={44} r={2} className="gp-t2c-bolt" />
    </GalleryPictureFrame>
  ),
}

// --- Toolbar buttons --------------------------------------------------------------------------

/** A toolbar icon of `size` centred at `x`, `y`; `index` varies the glyph so a row reads as tools. */
function ToolIcon({ x, y, size, index }: { x: number; y: number; size: number; index: number }) {
  const half = size / 2
  switch (index % 3) {
    case 0:
      return (
        <rect
          x={x - half}
          y={y - half}
          width={size}
          height={size}
          rx={size * 0.15}
          className="gp-t2c-icon"
        />
      )
    case 1:
      return <circle cx={x} cy={y} r={half} className="gp-t2c-icon" />
    default:
      return (
        <path
          d={`M${x} ${y - half} L${x + half} ${y + half} H${x - half} Z`}
          className="gp-t2c-icon"
        />
      )
  }
}

/** The toolbar's strip from `y0` to `y1`, across the frame. */
const Strip = ({ y0, y1 }: { y0: number; y1: number }) => (
  <Band x0={6} x1={114} y0={y0} y1={y1} className="gp-t2c-strip gp-thin" />
)

/** A label as a bar of `width` centred at `x`, `y`. */
const Label = ({ x, y, width }: { x: number; y: number; width: number }) => (
  <path d={`M${x - width / 2} ${y} h${width}`} className="gp-t2c-label" />
)

/** Icons and text: large buttons that never shrink, the row running off the right edge. */
function IconsTextRow() {
  const clip = usePatternId('toolbar-row')
  return (
    <GalleryPictureFrame>
      <defs>
        <clipPath id={clip}>
          <rect x={6} y={18} width={108} height={44} />
        </clipPath>
      </defs>
      <Strip y0={18} y1={62} />
      <g clipPath={`url(#${clip})`}>
        {[20, 44, 68, 92, 116].map((x, index) => (
          <g key={x}>
            <ToolIcon x={x} y={34} size={12} index={index} />
            <Label x={x} y={51} width={14} />
          </g>
        ))}
      </g>
    </GalleryPictureFrame>
  )
}

/** Text only: each button's left edge and label length. */
const TEXT_BUTTONS: readonly (readonly [x: number, width: number])[] = [
  [8, 16],
  [32, 10],
  [50, 20],
  [78, 12],
  [98, 8],
]

const TOOLBAR_BUTTON_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'toolbar-buttons/large': () => (
    <GalleryPictureFrame>
      <Strip y0={10} y1={70} />
      {[26, 60, 94].map((x, index) => (
        <g key={x}>
          <ToolIcon x={x} y={32} size={20} index={index} />
          <Label x={x} y={56} width={20} />
        </g>
      ))}
    </GalleryPictureFrame>
  ),
  'toolbar-buttons/icons-text': () => <IconsTextRow />,
  'toolbar-buttons/text': () => (
    <GalleryPictureFrame>
      <Strip y0={30} y1={50} />
      {TEXT_BUTTONS.map(([x, width]) => (
        <g key={x}>
          <rect x={x} y={34} width={width + 6} height={12} rx={2} className="gp-t2c-button" />
          <path d={`M${x + 3} 40 h${width}`} className="gp-t2c-label gp-t2c-label-small" />
        </g>
      ))}
    </GalleryPictureFrame>
  ),
  'toolbar-buttons/icons': () => (
    <GalleryPictureFrame>
      <Strip y0={30} y1={50} />
      {[17, 32, 47, 62, 77, 92, 107].map((x, index) => (
        <g key={x}>
          <rect x={x - 6} y={34} width={12} height={12} rx={2} className="gp-t2c-button" />
          <ToolIcon x={x} y={40} size={7} index={index} />
        </g>
      ))}
    </GalleryPictureFrame>
  ),
}

// --- Fill area Measure to ---------------------------------------------------------------------

/** A room's walls in plan: the outside face, and the walls' thickness. */
const ROOM: Box = { x0: 14, x1: 106, y0: 10, y1: 70 }
const WALL = 10

/** The room's outline `inset` in from the walls' outside face. */
const roomRect = (inset: number): Box => ({
  x0: ROOM.x0 + inset,
  x1: ROOM.x1 - inset,
  y0: ROOM.y0 + inset,
  y1: ROOM.y1 - inset,
})

function MeasureTo({ inset }: { inset: number }) {
  return (
    <GalleryPictureFrame>
      <path
        d={`${rectPath(roomRect(0))} ${rectPath(roomRect(WALL))}`}
        fillRule="evenodd"
        className="gp-host gp-edge"
      />
      <path d={rectPath(roomRect(inset))} className="gp-t2c-measured" />
    </GalleryPictureFrame>
  )
}

const MEASURE_TO_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'measure-to/inside': () => <MeasureTo inset={WALL} />,
  'measure-to/centerline': () => <MeasureTo inset={WALL / 2} />,
  'measure-to/outside': () => <MeasureTo inset={0} />,
}

// --- Label leader -----------------------------------------------------------------------------

/** The measured line's anchor, and the corner of the moved label the leader runs to. */
const ANCHOR: Point = [34, 62]
const LABEL_CORNER: Point = [68, 32]

/**
 * The measured line, its anchor and the moved label, joined by `leader`. Exported for the PDF
 * label's elbow (`label-leader/elbow`, type-galleries.tsx), drawn in the same composition.
 */
export function LabelLeader({ leader }: { leader: 'away' | 'arc' | 'elbow' | 'never' }) {
  return (
    <GalleryPictureFrame>
      <path d="M12 62 H58" className="gp-takeoff-line" />
      <rect x={68} y={14} width={40} height={18} rx={3} className="gp-t2c-label-box" />
      <path d="M75 23 h26" className="gp-t2c-label" />
      {leader === 'away' && (
        <path d={`M${pt(ANCHOR)} L${pt(LABEL_CORNER)}`} className="gp-t2c-leader" />
      )}
      {leader === 'arc' && (
        <path
          d={`M${pt(ANCHOR)} Q${ANCHOR[0]} ${LABEL_CORNER[1] - 8} ${pt([LABEL_CORNER[0], LABEL_CORNER[1] - 9])}`}
          className="gp-t2c-leader"
        />
      )}
      {leader === 'elbow' && (
        <path
          d={`M${LABEL_CORNER[0]} ${LABEL_CORNER[1] - 9} H${ANCHOR[0]} V${ANCHOR[1]}`}
          className="gp-t2c-leader"
        />
      )}
      <circle cx={ANCHOR[0]} cy={ANCHOR[1]} r={3} className="gp-takeoff-vertex" />
    </GalleryPictureFrame>
  )
}

const LABEL_LEADER_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'label-leader/away': () => <LabelLeader leader="away" />,
  'label-leader/arc': () => <LabelLeader leader="arc" />,
  'label-leader/elbow': () => <LabelLeader leader="elbow" />,
  'label-leader/never': () => <LabelLeader leader="never" />,
}

/** This package's pictures by key. */
export const TIER2_OTHER_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...SKETCH_MODE_PICTURES,
  ...JOINT_KIND_PICTURES,
  ...TOOLBAR_BUTTON_PICTURES,
  ...MEASURE_TO_PICTURES,
  ...LABEL_LEADER_PICTURES,
}
