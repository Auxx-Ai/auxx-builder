/**
 * Gallery pictures of the type galleries delivery: the type pages' rows that had no picture yet.
 * Hand-drawn SVGs in `GalleryPictureFrame`, theme colors, no text or raster images; keys are
 * `<field>/<value>`. Classes shared with other packages come from gallery-pictures.css; this
 * package's own (`gp-tg-`) from type-galleries.css. Values are spelled out here: `src/ui` may not
 * import `src/pdf`.
 *
 * - `dimension-leader-rule/<rule>`: a linear dimension with its value moved off its default place,
 *   in the scenario each rule is about. `moved-away`: moved a little, the default place a dashed
 *   outline, the leader drawn; `beyond-witness-lines`: moved outside the witness lines, leader
 *   drawn; `away-from-origin`: moved well above the line but between the witness lines, leader
 *   drawn; `none`: moved outside, no leader. The leader is a straight line with a shoulder.
 * - `leader-shape/<line|arc|elbow>`: a dimension's moved value joined back to its default place on
 *   the dimension line by a straight line with a shoulder, a curve, or an elbow (along the line,
 *   then square into it).
 * - `label-leader/elbow` is drawn in tier2-other.tsx with the PDF label's other leaders.
 * - `text-background/<none|paper>`: two text lines over a hatch; Paper masks the hatch behind them.
 * - `elevation-relative/<own|project|survey>`: a spot elevation on a slab's top in section,
 *   measured up from its datum (in the accent): the item's level line, the project base point (a
 *   circle with a cross) at zero, or the survey point (a triangle), each at its own height.
 * - `framing-justification/<start|center|end>`: joists in plan between two supports, the spacing
 *   laid out from the left end, the middle or the right end (the origin a dashed accent line), the
 *   leftover space at the other end or split between both.
 * - `match-line-sides/<both|start-side|end-side>`: a heavy dash-dot match line running left to
 *   right from its first point (a dot at the left); Start side is on the left walking from the
 *   first point, so above the line, End side below, Both on each side.
 * - `band-justification/<left|center|right>`: a band along its drawn path (a thin accent polyline
 *   with vertices, drawn left to right); Left is left of travel, so above the path.
 * - `text-align/<left|center|right|justify>`: three lines of text of different lengths set against
 *   the left, centred, against the right, or filling the width (the last line short).
 * - `text-anchor/<top|middle|bottom|baseline>`: a block of three text lines and its insertion point
 *   (an accent cross) on the block's top edge, its middle, its bottom edge, or the first line's
 *   baseline.
 * - `contour-labels/<none|major|all>`: contour lines in plan, every third one heavier (a major
 *   contour); labels (a gap with a short text bar) on none, the major lines, or every line.
 * - `text-vertical-align/<top|middle|bottom>`: a text box taller than its two lines, the lines at
 *   its top, middle or bottom.
 * - `dimension-read-convention/<up-left|up-right|horizontal>`: the same drawing in each tile, two
 *   measured lines (an L) with a horizontal dimension along the bottom and a vertical one up the
 *   right. Each value is a short thick stroke with a square at its reading start, standing on the
 *   side its top faces: Up, Left reads the vertical value bottom to top, left of its line; Up,
 *   Right top to bottom, right of it; Horizontal keeps both values level, centered on their lines
 *   over a paper mask.
 */
import type { ReactNode } from 'react'
import { GalleryPictureFrame, usePatternId } from './frame'
import './type-galleries.css'

type Point = readonly [number, number]
const fmt = (n: number) => Math.round(n * 100) / 100
const pt = ([x, y]: Point) => `${fmt(x)} ${fmt(y)}`

// --- A linear dimension and its moved value ------------------------------------------------------

/** The witness lines' x, and the dimension line's y. */
const WITNESS = { left: 30, right: 90 } as const
const DIM_Y = 38
/** The value's default place: centered above the dimension line. */
const DEFAULT_VALUE: Point = [60, 31]
const VALUE_WIDTH = 16

/** A dimension's oblique tick at `[x, y]` on a horizontal line. */
const tick = (x: number, y: number, half = 3) => `M${x - half} ${y + half} L${x + half} ${y - half}`

/** The measured host, its witness lines and the dimension line with ticks. */
function Dimension() {
  return (
    <g>
      <rect
        x={WITNESS.left}
        y={60}
        width={WITNESS.right - WITNESS.left}
        height={8}
        className="gp-host gp-edge"
      />
      <path
        d={`M${WITNESS.left} 57 V${DIM_Y - 4} M${WITNESS.right} 57 V${DIM_Y - 4}`}
        className="gp-thin"
      />
      <path
        d={`M${WITNESS.left} ${DIM_Y} H${WITNESS.right} ${tick(WITNESS.left, DIM_Y)} ${tick(WITNESS.right, DIM_Y)}`}
        className="gp-dim"
      />
    </g>
  )
}

/** The value: a text bar centered at `[x, y]` (annotations.tsx's Value). */
const Value = ({ at: [x, y], width = VALUE_WIDTH }: { at: Point; width?: number }) => (
  <path d={`M${fmt(x - width / 2)} ${y} H${fmt(x + width / 2)}`} className="gp-text-line" />
)

/** Where the value's default place was: a dashed outline. */
const DefaultPlace = () => (
  <rect
    x={DEFAULT_VALUE[0] - VALUE_WIDTH / 2 - 2}
    y={DEFAULT_VALUE[1] - 3.5}
    width={VALUE_WIDTH + 4}
    height={7}
    rx={1.5}
    className="gp-empty"
  />
)

/**
 * A straight leader from the value at `value` to `end` on the dimension line: a short shoulder
 * from the value's end facing `end`, then a straight line.
 */
function StraightLeader({ value, end }: { value: Point; end: Point }) {
  const side = end[0] < value[0] ? -1 : 1
  const start = value[0] + side * (VALUE_WIDTH / 2 + 3)
  const shoulder = start + side * 5
  return (
    <path d={`M${fmt(start)} ${value[1]} H${fmt(shoulder)} L${pt(end)}`} className="gp-tg-leader" />
  )
}

const OUTSIDE: Point = [106, 16]
const ABOVE: Point = [64, 11]
const NEAR: Point = [78, 22]

const DIMENSION_LEADER_RULE_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'dimension-leader-rule/moved-away': () => (
    <GalleryPictureFrame>
      <Dimension />
      <DefaultPlace />
      <Value at={NEAR} />
      <StraightLeader value={NEAR} end={[DEFAULT_VALUE[0] - 2, DIM_Y]} />
    </GalleryPictureFrame>
  ),
  'dimension-leader-rule/beyond-witness-lines': () => (
    <GalleryPictureFrame>
      <Dimension />
      <Value at={OUTSIDE} />
      <StraightLeader value={OUTSIDE} end={[78, DIM_Y]} />
    </GalleryPictureFrame>
  ),
  'dimension-leader-rule/away-from-origin': () => (
    <GalleryPictureFrame>
      <Dimension />
      <Value at={ABOVE} />
      <StraightLeader value={ABOVE} end={[44, DIM_Y]} />
    </GalleryPictureFrame>
  ),
  'dimension-leader-rule/none': () => (
    <GalleryPictureFrame>
      <Dimension />
      <Value at={OUTSIDE} />
    </GalleryPictureFrame>
  ),
}

// --- Leader shape --------------------------------------------------------------------------------

/** The moved value, the leader's start at its left end and its end at the default place. */
const MOVED: Point = [90, 14]
const LEADER_START: Point = [MOVED[0] - VALUE_WIDTH / 2 - 3, MOVED[1]]
const LEADER_END: Point = [DEFAULT_VALUE[0], DIM_Y]

const LEADER_PATHS: Readonly<Record<'line' | 'arc' | 'elbow', string>> = {
  line: `M${pt(LEADER_START)} h-5 L${pt(LEADER_END)}`,
  arc: `M${pt(LEADER_START)} C${LEADER_START[0] - 12} 12 ${LEADER_END[0] - 4} 22 ${pt(LEADER_END)}`,
  elbow: `M${pt(LEADER_START)} H${LEADER_END[0]} V${LEADER_END[1]}`,
}

const leaderShape = (shape: keyof typeof LEADER_PATHS) => () => (
  <GalleryPictureFrame>
    <Dimension />
    <Value at={MOVED} />
    <path d={LEADER_PATHS[shape]} className="gp-tg-leader" />
    <circle cx={LEADER_END[0]} cy={LEADER_END[1]} r={1.6} className="gp-tg-leader-end" />
  </GalleryPictureFrame>
)

const LEADER_SHAPE_PICTURES: Readonly<Record<string, () => ReactNode>> = Object.fromEntries(
  (Object.keys(LEADER_PATHS) as (keyof typeof LEADER_PATHS)[]).map((shape) => [
    `leader-shape/${shape}`,
    leaderShape(shape),
  ]),
)

// --- Text background -----------------------------------------------------------------------------

function TextBackground({ paper }: { paper: boolean }) {
  const hatch = usePatternId('text-background')
  return (
    <GalleryPictureFrame>
      <defs>
        <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse">
          <path d="M0 6 L6 0" className="gp-hatch" />
        </pattern>
      </defs>
      <rect x={8} y={8} width={104} height={64} className="gp-host" />
      <rect x={8} y={8} width={104} height={64} fill={`url(#${hatch})`} className="gp-edge" />
      {paper && <rect x={32} y={26} width={56} height={28} rx={1} className="gp-tg-paper" />}
      <path d="M40 35 H80 M46 45 H74" className="gp-text-line" />
    </GalleryPictureFrame>
  )
}

// --- Elevation relative to -----------------------------------------------------------------------

const SLAB = { top: 34, bottom: 44 } as const
const MEASURE_X = 20
const MARK_X = 62

/** The spot elevation: a target-like triangle on the slab's top, a leader and the value. */
function SpotMark() {
  const base = SLAB.top - 9
  return (
    <g>
      <path
        d={`M${MARK_X - 6} ${base} L${MARK_X + 6} ${base} L${MARK_X} ${SLAB.top} Z`}
        className="gp-tg-mark"
      />
      <path d={`M${MARK_X + 6} ${base} H104`} className="gp-tg-mark" />
      <path d={`M74 ${base - 6} H100`} className="gp-text-line" />
    </g>
  )
}

/** The slab, its spot elevation, and the measure up from the datum at `datumY`. */
function ElevationRelative({ datumY, datum }: { datumY: number; datum: ReactNode }) {
  return (
    <GalleryPictureFrame>
      <rect
        x={-1}
        y={SLAB.top}
        width={122}
        height={SLAB.bottom - SLAB.top}
        className="gp-deck gp-edge"
      />
      <SpotMark />
      <path d={`M${MEASURE_X} ${datumY - 6} V${SLAB.top + 5}`} className="gp-tg-measure" />
      <path d={`M${MEASURE_X} ${SLAB.top} l-2.4 5 h4.8 Z`} className="gp-tg-measure-head" />
      {datum}
    </GalleryPictureFrame>
  )
}

const OWN_LEVEL_Y = 58
const PROJECT_Y = 64
const SURVEY_Y = 70

const ELEVATION_RELATIVE_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'elevation-relative/own': () => (
    <ElevationRelative
      datumY={OWN_LEVEL_Y + 6}
      datum={
        <g>
          <line x1={4} x2={104} y1={OWN_LEVEL_Y} y2={OWN_LEVEL_Y} className="gp-level-active" />
          <path
            d={`M104 ${OWN_LEVEL_Y - 5} L114 ${OWN_LEVEL_Y - 5} L109 ${OWN_LEVEL_Y} Z`}
            className="gp-level-head-active"
          />
        </g>
      }
    />
  ),
  'elevation-relative/project': () => (
    <ElevationRelative
      datumY={PROJECT_Y}
      datum={
        <g>
          <line x1={28} x2={116} y1={PROJECT_Y} y2={PROJECT_Y} className="gp-tg-zero" />
          <circle cx={MEASURE_X} cy={PROJECT_Y} r={6} className="gp-symbol" />
          <path
            d={`M${MEASURE_X - 6} ${PROJECT_Y} h12 M${MEASURE_X} ${PROJECT_Y - 6} v12`}
            className="gp-symbol-mark"
          />
        </g>
      }
    />
  ),
  'elevation-relative/survey': () => (
    <ElevationRelative
      datumY={SURVEY_Y}
      datum={
        <g>
          <line x1={28} x2={116} y1={SURVEY_Y} y2={SURVEY_Y} className="gp-tg-zero" />
          <path
            d={`M${MEASURE_X} ${SURVEY_Y - 6} L${MEASURE_X + 7} ${SURVEY_Y + 5} H${MEASURE_X - 7} Z`}
            className="gp-symbol"
          />
        </g>
      }
    />
  ),
}

// --- Framing justification -----------------------------------------------------------------------

/** The joists' layout extent along x, their spacing, and the supports they bear on. */
const SPAN = { start: 8, end: 112 } as const
const SPACING = 16
const JOIST_HALF = 1.5

/** The joists laid out from `origin` both ways at `SPACING`, within the span. */
const joistsFrom = (origin: number): number[] => {
  const xs: number[] = []
  const first = origin - Math.floor((origin - SPAN.start) / SPACING) * SPACING
  for (let x = first; x <= SPAN.end + 1e-9; x += SPACING) xs.push(x)
  return xs
}

function FramingJustification({ origin }: { origin: number }) {
  return (
    <GalleryPictureFrame>
      <rect x={4} y={6} width={112} height={8} className="gp-host gp-edge" />
      <rect x={4} y={66} width={112} height={8} className="gp-host gp-edge" />
      <path d={`M${SPAN.start} 14 V66 M${SPAN.end} 14 V66`} className="gp-tg-span-edge" />
      {joistsFrom(origin).map((x) => (
        <rect
          key={x}
          x={x - JOIST_HALF}
          y={14}
          width={JOIST_HALF * 2}
          height={52}
          className="gp-plate gp-edge"
        />
      ))}
      <path d={`M${origin} 2 V78`} className="gp-ref-line" />
    </GalleryPictureFrame>
  )
}

const FRAMING_JUSTIFICATION_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'framing-justification/start': () => <FramingJustification origin={SPAN.start} />,
  'framing-justification/center': () => (
    <FramingJustification origin={(SPAN.start + SPAN.end) / 2} />
  ),
  'framing-justification/end': () => <FramingJustification origin={SPAN.end} />,
}

// --- Match line label sides ----------------------------------------------------------------------

const MATCH_Y = 40
const MATCH_START = 10
const MATCH_END = 110

/** A label tag centered at `x`, above (`side` -1) or below (+1) the line. */
function Tag({ x, side }: { x: number; side: -1 | 1 }) {
  const y = MATCH_Y + side * 16
  return (
    <g>
      <rect x={x - 13} y={y - 6} width={26} height={12} rx={2} className="gp-tg-tag" />
      <path d={`M${x - 7} ${y} h14`} className="gp-tg-tag-text" />
    </g>
  )
}

function MatchLineSides({ above, below }: { above: boolean; below: boolean }) {
  return (
    <GalleryPictureFrame>
      <path d={`M${MATCH_START} ${MATCH_Y} H${MATCH_END}`} className="gp-tg-match" />
      <circle cx={MATCH_START} cy={MATCH_Y} r={2.5} className="gp-vertex" />
      {above && [32, 88].map((x) => <Tag key={x} x={x} side={-1} />)}
      {below && [32, 88].map((x) => <Tag key={x} x={x} side={1} />)}
    </GalleryPictureFrame>
  )
}

const MATCH_LINE_SIDES_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'match-line-sides/both': () => <MatchLineSides above below />,
  'match-line-sides/start-side': () => <MatchLineSides above below={false} />,
  'match-line-sides/end-side': () => <MatchLineSides above={false} below />,
}

// --- Band justification --------------------------------------------------------------------------

/** The drawn path, left to right. */
const BAND_PATH: readonly Point[] = [
  [12, 50],
  [60, 32],
  [108, 50],
]
const BAND_WIDTH = 16

/**
 * The path offset by `distance` to the left of travel (on screen, y down, the left of a direction
 * `[dx, dy]` is `[dy, -dx]`), mitered at the inner vertices.
 */
const offsetPath = (distance: number): Point[] => {
  const normals = BAND_PATH.slice(1).map(([x, y], i): Point => {
    const [px, py] = BAND_PATH[i]
    const length = Math.hypot(x - px, y - py)
    return [(y - py) / length, -(x - px) / length]
  })
  return BAND_PATH.map(([x, y], i): Point => {
    const a = normals[Math.max(0, i - 1)]
    const b = normals[Math.min(normals.length - 1, i)]
    const sum: Point = [a[0] + b[0], a[1] + b[1]]
    const length = Math.hypot(sum[0], sum[1])
    const miter: Point = [sum[0] / length, sum[1] / length]
    const scale = distance / (miter[0] * a[0] + miter[1] * a[1])
    return [x + miter[0] * scale, y + miter[1] * scale]
  })
}

/** A band from `from` to `to` left of the path (negative: to its right). */
function BandJustification({ from, to }: { from: number; to: number }) {
  const outline = [...offsetPath(from), ...offsetPath(to).reverse()]
  const [last, beforeLast] = [BAND_PATH[BAND_PATH.length - 1], BAND_PATH[BAND_PATH.length - 2]]
  const length = Math.hypot(last[0] - beforeLast[0], last[1] - beforeLast[1])
  const d: Point = [(last[0] - beforeLast[0]) / length, (last[1] - beforeLast[1]) / length]
  const tip: Point = [last[0] + d[0] * 7, last[1] + d[1] * 7]
  const base: Point = [last[0] + d[0] * 2, last[1] + d[1] * 2]
  return (
    <GalleryPictureFrame>
      <polygon points={outline.map(pt).join(' ')} className="gp-tg-band" />
      <path d={`M${BAND_PATH.map(pt).join(' L')}`} className="gp-tg-path" />
      <polygon
        points={`${pt(tip)} ${pt([base[0] - d[1] * 2.6, base[1] + d[0] * 2.6])} ${pt([base[0] + d[1] * 2.6, base[1] - d[0] * 2.6])}`}
        className="gp-tg-path-head"
      />
      {BAND_PATH.map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r={2.2} className="gp-vertex" />
      ))}
    </GalleryPictureFrame>
  )
}

const BAND_JUSTIFICATION_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'band-justification/left': () => <BandJustification from={0} to={BAND_WIDTH} />,
  'band-justification/center': () => (
    <BandJustification from={-BAND_WIDTH / 2} to={BAND_WIDTH / 2} />
  ),
  'band-justification/right': () => <BandJustification from={-BAND_WIDTH} to={0} />,
}

// --- Text alignment, anchor and vertical alignment ---------------------------------------------

/** The text block's left and right edges and its lines' lengths (the last the shortest). */
const TEXT_X0 = 30
const TEXT_X1 = 90
const TEXT_LENGTHS = [52, 60, 36] as const
const TEXT_GAP = 11

type TextAlign = 'left' | 'center' | 'right' | 'justify'

/** Three lines from `top`, each set by `align` between the block's edges. */
function textLines(align: TextAlign, top: number) {
  return TEXT_LENGTHS.map((length, i) => {
    const full = align === 'justify' && i < TEXT_LENGTHS.length - 1
    const width = full ? TEXT_X1 - TEXT_X0 : length
    const x0 =
      align === 'right'
        ? TEXT_X1 - width
        : align === 'center'
          ? (TEXT_X0 + TEXT_X1 - width) / 2
          : TEXT_X0
    const y = top + i * TEXT_GAP
    return `M${fmt(x0)} ${y} H${fmt(x0 + width)}`
  }).join(' ')
}

function TextAlignPicture({ align }: { align: TextAlign }) {
  return (
    <GalleryPictureFrame>
      {/* The block's edges, faint. */}
      <path d={`M${TEXT_X0 - 4} 18 V62 M${TEXT_X1 + 4} 18 V62`} className="gp-tg-text-edge" />
      <path d={textLines(align, 29)} className="gp-text-line" />
    </GalleryPictureFrame>
  )
}

/** The block's top and bottom edges (its lines at 29, 40, 51; 3 units thick). */
const BLOCK_TOP = 24
const BLOCK_BOTTOM = 56
const BASELINE = 31

function TextAnchorPicture({ anchor }: { anchor: 'top' | 'middle' | 'bottom' | 'baseline' }) {
  const y =
    anchor === 'top'
      ? BLOCK_TOP
      : anchor === 'bottom'
        ? BLOCK_BOTTOM
        : anchor === 'middle'
          ? (BLOCK_TOP + BLOCK_BOTTOM) / 2
          : BASELINE
  const x = TEXT_X0 - 8
  return (
    <GalleryPictureFrame>
      <rect
        x={TEXT_X0 - 3}
        y={BLOCK_TOP}
        width={TEXT_X1 - TEXT_X0 + 6}
        height={BLOCK_BOTTOM - BLOCK_TOP}
        className="gp-tg-text-edge"
      />
      <path d={textLines('left', 29)} className="gp-text-line" />
      {/* The insertion point: a cross on the anchored edge, its line run across the block. */}
      <path d={`M${x} ${y} H${TEXT_X1 + 6}`} className="gp-tg-anchor-line" />
      <path d={`M${x - 5} ${y - 5} l10 10 M${x + 5} ${y - 5} l-10 10`} className="gp-tg-anchor" />
    </GalleryPictureFrame>
  )
}

function TextVerticalAlignPicture({ align }: { align: 'top' | 'middle' | 'bottom' }) {
  const box = { y0: 12, y1: 68 }
  const block = 14
  const top =
    align === 'top'
      ? box.y0 + 10
      : align === 'bottom'
        ? box.y1 - 10 - block
        : (box.y0 + box.y1 - block) / 2
  return (
    <GalleryPictureFrame>
      <rect x={22} y={box.y0} width={76} height={box.y1 - box.y0} rx={2} className="gp-frame" />
      <path
        d={`M30 ${fmt(top + 1.5)} H90 M30 ${fmt(top + block - 1.5)} H72`}
        className="gp-text-line"
      />
    </GalleryPictureFrame>
  )
}

const TEXT_LAYOUT_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...Object.fromEntries(
    (['left', 'center', 'right', 'justify'] as const).map((align) => [
      `text-align/${align}`,
      () => <TextAlignPicture align={align} />,
    ]),
  ),
  ...Object.fromEntries(
    (['top', 'middle', 'bottom', 'baseline'] as const).map((anchor) => [
      `text-anchor/${anchor}`,
      () => <TextAnchorPicture anchor={anchor} />,
    ]),
  ),
  ...Object.fromEntries(
    (['top', 'middle', 'bottom'] as const).map((align) => [
      `text-vertical-align/${align}`,
      () => <TextVerticalAlignPicture align={align} />,
    ]),
  ),
}

// --- Toposolid contour labels -------------------------------------------------------------------

/** Contour lines' y at the left; each runs across as a gentle wave. Index 0 and 3 are major. */
const CONTOUR_YS = [16, 26, 36, 46, 56, 66] as const
const isMajor = (i: number) => i % 3 === 0
/** Where a label sits along each line (x of its gap's centre), staggered so labels do not stack. */
const LABEL_X = [62, 44, 78, 60, 42, 76] as const
const LABEL_GAP = 16

const contourY = (y0: number, x: number) => y0 + 4 * Math.sin((x - 10) / 16)

/** A contour from x0 to x1 as a polyline. */
const contourPath = (y0: number, x0: number, x1: number) => {
  const points: string[] = []
  for (let x = x0; x <= x1 + 1e-9; x += 4) points.push(`${fmt(x)} ${fmt(contourY(y0, x))}`)
  return `M${points.join(' L')}`
}

function ContourLabels({ mode }: { mode: 'none' | 'major' | 'all' }) {
  return (
    <GalleryPictureFrame>
      {CONTOUR_YS.map((y0, i) => {
        const labelled = mode === 'all' || (mode === 'major' && isMajor(i))
        const cx = LABEL_X[i]
        const className = isMajor(i) ? 'gp-tg-contour-major' : 'gp-tg-contour'
        return (
          <g key={y0}>
            {labelled ? (
              <>
                <path d={contourPath(y0, 10, cx - LABEL_GAP / 2)} className={className} />
                <path d={contourPath(y0, cx + LABEL_GAP / 2, 110)} className={className} />
                <path
                  d={`M${fmt(cx - 5)} ${fmt(contourY(y0, cx))} H${fmt(cx + 5)}`}
                  className="gp-tg-contour-label"
                />
              </>
            ) : (
              <path d={contourPath(y0, 10, 110)} className={className} />
            )}
          </g>
        )
      })}
    </GalleryPictureFrame>
  )
}

const CONTOUR_LABEL_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'contour-labels/none': () => <ContourLabels mode="none" />,
  'contour-labels/major': () => <ContourLabels mode="major" />,
  'contour-labels/all': () => <ContourLabels mode="all" />,
}

// --- Dimension read convention -------------------------------------------------------------------

/** The two measured lines (an L): along the bottom, then up the right. */
const ITEM = { left: 16, right: 80, top: 12, bottom: 52 } as const
/** The horizontal dimension's y and the vertical one's x. */
const READ_DIM = { y: 68, x: 100 } as const
/** The values' lengths: about a third of each dimension. */
const READ_VALUE = { horizontal: 22, vertical: 14 } as const
/** The value's distance from its dimension line where it stands beside it. */
const READ_OFFSET = 5
const READ_START = 5

/** A value from `from` to `to`, a square at `from` where its reading starts. */
function ReadValue({ from, to }: { from: Point; to: Point }) {
  return (
    <g>
      <path d={`M${pt(from)} L${pt(to)}`} className="gp-text-line" />
      <rect
        x={from[0] - READ_START / 2}
        y={from[1] - READ_START / 2}
        width={READ_START}
        height={READ_START}
        className="gp-tg-read-start"
      />
    </g>
  )
}

/** A value level and centered on `[x, y]`, over a paper mask hiding the line behind it. */
function LevelValue({ at: [x, y], width }: { at: Point; width: number }) {
  const half = width / 2
  return (
    <g>
      <rect
        x={x - half - READ_START}
        y={y - READ_START}
        width={width + 2 * READ_START}
        height={2 * READ_START}
        className="gp-tg-paper"
      />
      <ReadValue from={[x - half, y]} to={[x + half, y]} />
    </g>
  )
}

function ReadConvention({ convention }: { convention: 'up-left' | 'up-right' | 'horizontal' }) {
  const { left, right, top, bottom } = ITEM
  const { x, y } = READ_DIM
  const midX = (left + right) / 2
  const midY = (top + bottom) / 2
  const h = READ_VALUE.horizontal / 2
  const v = READ_VALUE.vertical / 2
  return (
    <GalleryPictureFrame>
      <path d={`M${left} ${bottom} H${right} V${top}`} className="gp-tg-item" />
      <path
        d={`M${left} ${bottom + 3} V${y + 3} M${right} ${bottom + 3} V${y + 3} M${right + 3} ${top} H${x + 3} M${right + 3} ${bottom} H${x + 3}`}
        className="gp-tg-witness"
      />
      <path
        d={`M${left} ${y} H${right} ${tick(left, y)} ${tick(right, y)} M${x} ${top} V${bottom} ${tick(x, top)} ${tick(x, bottom)}`}
        className="gp-tg-dim"
      />
      {convention === 'horizontal' ? (
        <>
          <LevelValue at={[midX, y]} width={READ_VALUE.horizontal} />
          <LevelValue at={[x, midY]} width={READ_VALUE.vertical} />
        </>
      ) : (
        <>
          <ReadValue from={[midX - h, y - READ_OFFSET]} to={[midX + h, y - READ_OFFSET]} />
          {convention === 'up-left' ? (
            <ReadValue from={[x - READ_OFFSET, midY + v]} to={[x - READ_OFFSET, midY - v]} />
          ) : (
            <ReadValue from={[x + READ_OFFSET, midY - v]} to={[x + READ_OFFSET, midY + v]} />
          )}
        </>
      )}
    </GalleryPictureFrame>
  )
}

const DIMENSION_READ_CONVENTION_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'dimension-read-convention/up-left': () => <ReadConvention convention="up-left" />,
  'dimension-read-convention/up-right': () => <ReadConvention convention="up-right" />,
  'dimension-read-convention/horizontal': () => <ReadConvention convention="horizontal" />,
}

/** This package's pictures by key. */
export const TYPE_GALLERY_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...DIMENSION_LEADER_RULE_PICTURES,
  ...LEADER_SHAPE_PICTURES,
  'text-background/none': () => <TextBackground paper={false} />,
  'text-background/paper': () => <TextBackground paper />,
  ...ELEVATION_RELATIVE_PICTURES,
  ...FRAMING_JUSTIFICATION_PICTURES,
  ...MATCH_LINE_SIDES_PICTURES,
  ...BAND_JUSTIFICATION_PICTURES,
  ...TEXT_LAYOUT_PICTURES,
  ...CONTOUR_LABEL_PICTURES,
  ...DIMENSION_READ_CONVENTION_PICTURES,
}
