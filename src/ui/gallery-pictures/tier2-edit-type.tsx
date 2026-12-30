/**
 * Gallery pictures of the Tier 2 rollout, Edit type (G2-B). Hand-drawn SVGs in
 * `GalleryPictureFrame`, theme colors, no text or raster images; keys are `<field>/<value>` with
 * the option's saved value. Classes shared with other packages come from gallery-pictures.css; this
 * package's own (`t2e-*`) go in tier2-edit-type.css. The thing a tile names is in the accent
 * (`t2e-mark`, `t2e-mark-line`). Schematic, not to scale.
 *
 * - `corner-junction/<l|t|both>`: walls in plan, the junction the corner type applies to marked.
 * - `corner-blocking/ladder`: an elevation of the corner's two studs with blocks between them.
 *   None is a row.
 * - `corner-backer/<stud|plate|clips>`: a T-intersection in plan, the backer behind the through
 *   wall's finish where the butting wall meets it. None is a row.
 * - `joint-rim/<core-exterior|core-interior|none>`: a section of a wall under a floor; the rim
 *   (cut) at the core's exterior face, at its interior face, or none (the joists run to the wall).
 *   Not set is a row.
 * - `baluster-break/<never|segment-ends|angle>` and `corner-posts/<never|segment-ends|angle>`: a
 *   railing in plan with a shallow bend and a sharp corner; where the pattern starts again, where
 *   corner posts stand.
 * - `excess-fill/<none|truncate|baluster>`: a railing elevation whose last pattern does not fit.
 * - `rail-join/<mitre|fillet>`: a rail turning a corner in plan.
 * - `stair-support/<stringer|carriage>`: a stair from the side; `stair-railing-position/<treads|
 *   support>`: a section across a stair, the railing on the treads or on the supports.
 * - `blocking-rule/<mid-span|every>` and `blocking-pattern/<in-line|staggered>`: joists in plan
 *   between two supports with their blocking. The rule's None is a row.
 * - `foundation-kind/<mat|slab-on-grade|rat-slab>` and `foundation-sides/<sides|none>`: sections
 *   in the ground.
 * - `line-pattern/<LinePattern>`: a line sample.
 */
import type { ReactNode } from 'react'
import type { LinePattern } from '../../model/sketch'
import { Band, GalleryPictureFrame } from './frame'
import './tier2-edit-type.css'

type Point = readonly [x: number, y: number]
const polyline = (points: readonly Point[]) => `M${points.map(([x, y]) => `${x} ${y}`).join(' L')}`
/** Past the frame's edges, so a band runs off the picture. */
const OFF_LEFT = -1
const OFF_RIGHT = 121
const OFF_BOTTOM = 81

/* Wall corner type: Junction ------------------------------------------------------------------ */

/** An L of walls: one along the top from `x`, one down the left from `y`, `t` thick. */
const lPath = (x: number, y: number, right: number, bottom: number, t: number) =>
  `M${x} ${y} H${right} V${y + t} H${x + t} V${bottom} H${x} Z`
/** A T of walls: the through wall from `left` to `right`, the butting wall down from `mid`. */
const tPath = (left: number, right: number, y: number, mid: number, bottom: number, t: number) =>
  `M${left} ${y} H${right} V${y + t} H${mid + t / 2} V${bottom} H${mid - t / 2} V${y + t} H${left} Z`

function JunctionL() {
  return (
    <GalleryPictureFrame>
      <path d={lPath(20, 20, 104, 72, 12)} className="gp-core gp-edge" />
      <Band x0={20} x1={32} y0={20} y1={32} className="t2e-mark" />
    </GalleryPictureFrame>
  )
}

function JunctionT() {
  return (
    <GalleryPictureFrame>
      <path d={tPath(8, 112, 20, 60, 74, 12)} className="gp-core gp-edge" />
      <Band x0={54} x1={66} y0={20} y1={32} className="t2e-mark" />
    </GalleryPictureFrame>
  )
}

function JunctionBoth() {
  return (
    <GalleryPictureFrame>
      <path d={lPath(8, 24, 50, 64, 9)} className="gp-core gp-edge" />
      <Band x0={8} x1={17} y0={24} y1={33} className="t2e-mark" />
      <path d={tPath(62, 114, 24, 88, 64, 9)} className="gp-core gp-edge" />
      <Band x0={83.5} x1={92.5} y0={24} y1={33} className="t2e-mark" />
    </GalleryPictureFrame>
  )
}

/* Wall corner type: Blocking ------------------------------------------------------------------ */

function BlockingLadder() {
  return (
    <GalleryPictureFrame>
      {/* Top and bottom plates, the neighbouring studs, the corner's two studs */}
      <Band x0={12} x1={108} y0={8} y1={14} className="gp-plate gp-edge" />
      <Band x0={12} x1={108} y0={66} y1={70} className="gp-plate gp-edge" />
      <Band x0={16} x1={22} y0={14} y1={66} className="gp-core gp-edge" />
      <Band x0={98} x1={104} y0={14} y1={66} className="gp-core gp-edge" />
      <Band x0={40} x1={46} y0={14} y1={66} className="gp-plate gp-edge" />
      <Band x0={74} x1={80} y0={14} y1={66} className="gp-plate gp-edge" />
      {/* The ladder's rungs */}
      {[24, 38, 52].map((y) => (
        <Band key={y} x0={46} x1={74} y0={y} y1={y + 4} className="t2e-mark" />
      ))}
    </GalleryPictureFrame>
  )
}

/* Wall corner type: Backer -------------------------------------------------------------------- */

/** A T-intersection in plan: the through wall's core and interior finish, the butting wall. */
function BackerPlan({ children }: { children: ReactNode }) {
  return (
    <GalleryPictureFrame>
      <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={16} y1={32} className="gp-core gp-edge" />
      <Band x0={14} x1={20} y0={16} y1={32} className="gp-plate gp-edge" />
      <Band x0={100} x1={106} y0={16} y1={32} className="gp-plate gp-edge" />
      <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={32} y1={35} className="gp-finish gp-edge" />
      <Band x0={52} x1={68} y0={35} y1={OFF_BOTTOM} className="gp-core gp-edge" />
      <Band x0={49} x1={52} y0={35} y1={OFF_BOTTOM} className="gp-finish gp-edge" />
      <Band x0={68} x1={71} y0={35} y1={OFF_BOTTOM} className="gp-finish gp-edge" />
      {children}
    </GalleryPictureFrame>
  )
}

function BackerStud() {
  return (
    <BackerPlan>
      {/* A stud turned flat behind the finish, wide enough to catch both of the butting wall's */}
      <Band x0={46} x1={74} y0={24} y1={32} className="t2e-mark" />
    </BackerPlan>
  )
}

function BackerPlate() {
  return (
    <BackerPlan>
      {/* A thin plate across the core's face */}
      <Band x0={38} x1={82} y0={29.5} y1={32} className="t2e-mark" />
    </BackerPlan>
  )
}

function BackerClips() {
  return (
    <BackerPlan>
      {/* Clips holding the finish's edges at both inside corners */}
      <path d="M43 36 V38 H49 V44" className="t2e-mark-line" />
      <path d="M77 36 V38 H71 V44" className="t2e-mark-line" />
    </BackerPlan>
  )
}

/* Wall joint type: Rim ------------------------------------------------------------------------ */

/** The wall's faces across the section, exterior (left) to interior. */
const RIM_X = { cladding: 30, sheathing: 36, core: 40, finish: 58, interior: 62 } as const

type Rim = 'core-exterior' | 'core-interior' | 'none'

function RimSection({ rim }: { rim: Rim }) {
  const { cladding, sheathing, core, finish, interior } = RIM_X
  // The rim's band (cut) and where the joists start.
  const rimBand: readonly [number, number] | null =
    rim === 'core-exterior'
      ? [core, core + 4]
      : rim === 'core-interior'
        ? [finish - 4, finish]
        : null
  const joistsFrom = rimBand ? rimBand[1] : core
  return (
    <GalleryPictureFrame>
      {/* The wall under the floor: its layers and top plate */}
      <Band x0={cladding} x1={sheathing} y0={24} y1={OFF_BOTTOM} className="gp-cladding gp-edge" />
      <Band x0={sheathing} x1={core} y0={24} y1={OFF_BOTTOM} className="gp-sheathing gp-edge" />
      <Band x0={core} x1={finish} y0={56} y1={OFF_BOTTOM} className="gp-core gp-edge" />
      <Band x0={finish} x1={interior} y0={56} y1={OFF_BOTTOM} className="gp-finish gp-edge" />
      <Band x0={core} x1={finish} y0={52} y1={56} className="gp-plate gp-edge" />
      {/* The floor: its deck and its joists, seen from the side */}
      <Band x0={core} x1={OFF_RIGHT} y0={24} y1={28} className="gp-deck gp-edge" />
      <Band x0={joistsFrom} x1={OFF_RIGHT} y0={28} y1={52} className="gp-host gp-edge" />
      {rimBand && <Band x0={rimBand[0]} x1={rimBand[1]} y0={28} y1={52} className="t2e-mark" />}
    </GalleryPictureFrame>
  )
}

/* Railing type: a railing in plan, Break and Corners at --------------------------------------- */

/** The railing's path: a shallow bend at index 1 (no break by angle), a sharp corner at index 2. */
const RAILING_PATH: readonly Point[] = [
  [8, 66],
  [46, 66],
  [82, 52],
  [72, 10],
]
const SHARP = 2

type CornerRule = 'never' | 'segment-ends' | 'angle'

/** Points every `spacing` along `path` from its start, starting again at each of `restarts`. */
function along(path: readonly Point[], spacing: number, restarts: ReadonlySet<number>): Point[] {
  const points: Point[] = [path[0]]
  let carried = 0
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, ay] = path[i]
    const [bx, by] = path[i + 1]
    const length = Math.hypot(bx - ax, by - ay)
    let at = spacing - carried
    while (at < length - 0.5) {
      points.push([ax + ((bx - ax) * at) / length, ay + ((by - ay) * at) / length])
      at += spacing
    }
    carried = length - (at - spacing)
    if (restarts.has(i + 1)) {
      points.push(path[i + 1])
      carried = 0
    }
  }
  return points
}

/** The vertices where a Break or Corners at rule acts. */
const cornersOf = (rule: CornerRule): ReadonlySet<number> =>
  rule === 'never' ? new Set() : rule === 'angle' ? new Set([SHARP]) : new Set([1, 2])

function BalusterBreak({ rule }: { rule: CornerRule }) {
  const restarts = cornersOf(rule)
  return (
    <GalleryPictureFrame>
      <path d={polyline(RAILING_PATH)} className="t2e-path" />
      {[...restarts].map((index) => {
        const [x, y] = RAILING_PATH[index]
        return <circle key={index} cx={x} cy={y} r={4.5} className="t2e-mark" />
      })}
      {along(RAILING_PATH, 11, restarts).map(([x, y]) => (
        <circle key={`${x}/${y}`} cx={x} cy={y} r={1.8} className="t2e-baluster" />
      ))}
    </GalleryPictureFrame>
  )
}

function CornerPosts({ rule }: { rule: CornerRule }) {
  const post = ([x, y]: Point, className: string, key: string) => (
    <rect key={key} x={x - 4} y={y - 4} width={8} height={8} className={className} />
  )
  return (
    <GalleryPictureFrame>
      <path d={polyline(RAILING_PATH)} className="t2e-path" />
      {/* Start and end posts in outline; the corner posts the rule places in the accent */}
      {post(RAILING_PATH[0], 'gp-face-paper gp-outline', 'start')}
      {post(RAILING_PATH[RAILING_PATH.length - 1], 'gp-face-paper gp-outline', 'end')}
      {[...cornersOf(rule)].map((index) =>
        post(RAILING_PATH[index], 't2e-mark', `corner-${index}`),
      )}
    </GalleryPictureFrame>
  )
}

/* Railing type: Excess fill ------------------------------------------------------------------- */

/** The pattern: a heavy baluster and two light ones, `PATTERN` long, three times from the post. */
const PATTERN = 26
const PATTERN_STARTS = [14, 14 + PATTERN, 14 + 2 * PATTERN] as const
const PATTERN_END = 14 + 3 * PATTERN

function Baluster({ x, heavy, mark = false }: { x: number; heavy: boolean; mark?: boolean }) {
  const w = heavy ? 3 : 1.6
  return (
    <Band
      x0={x - w / 2}
      x1={x + w / 2}
      y0={22}
      y1={62}
      className={mark ? 't2e-mark' : 'gp-plate gp-edge'}
    />
  )
}

type ExcessFillKind = 'none' | 'truncate' | 'baluster'

function ExcessFill({ fill }: { fill: ExcessFillKind }) {
  return (
    <GalleryPictureFrame>
      {/* Posts, top and bottom rails */}
      <Band x0={6} x1={12} y0={12} y1={68} className="gp-plate gp-edge" />
      <Band x0={108} x1={114} y0={12} y1={68} className="gp-plate gp-edge" />
      <Band x0={12} x1={108} y0={18} y1={22} className="gp-core gp-edge" />
      <Band x0={12} x1={108} y0={62} y1={65} className="gp-core gp-edge" />
      {PATTERN_STARTS.map((x) => (
        <g key={x}>
          <Baluster x={x + 2} heavy />
          <Baluster x={x + 11} heavy={false} />
          <Baluster x={x + 20} heavy={false} />
        </g>
      ))}
      {/* The space left over: empty, the pattern's start, or evenly spaced fill balusters */}
      {fill === 'none' && (
        <path d={`M${PATTERN_END + 1} 70 V74 H107 V70`} className="t2e-mark-line" />
      )}
      {fill === 'truncate' && (
        <>
          <Baluster x={PATTERN_END + 2} heavy mark />
          <Baluster x={PATTERN_END + 11} heavy={false} mark />
        </>
      )}
      {fill === 'baluster' &&
        [PATTERN_END + 4, PATTERN_END + 9, PATTERN_END + 14].map((x) => (
          <Baluster key={x} x={x} heavy={false} mark />
        ))}
    </GalleryPictureFrame>
  )
}

/* Railing type: rail Join --------------------------------------------------------------------- */

function RailJoin({ join }: { join: 'mitre' | 'fillet' }) {
  return (
    <GalleryPictureFrame>
      {join === 'mitre' ? (
        <>
          <path d="M6 18 H90 V76 H80 V28 H6 Z" className="gp-core gp-edge" />
          <path d="M80 28 L90 18" className="t2e-mark-line" />
        </>
      ) : (
        <>
          <path
            d="M6 18 H60 A30 30 0 0 1 90 48 V76 H80 V48 A20 20 0 0 0 60 28 H6 Z"
            className="gp-core gp-edge"
          />
          <path d="M60 18 A30 30 0 0 1 90 48 H80 A20 20 0 0 0 60 28 Z" className="t2e-mark" />
        </>
      )}
    </GalleryPictureFrame>
  )
}

/* Stair type: support Kind and railing Position ----------------------------------------------- */

/** Five risers of 10 and treads of 20 up to the right from the floor at y 70. */
const STEP_PROFILE: readonly Point[] = [
  [16, 70],
  [16, 60],
  [36, 60],
  [36, 50],
  [56, 50],
  [56, 40],
  [76, 40],
  [76, 30],
  [96, 30],
  [96, 20],
  [116, 20],
]
/** Each step's nosing (left end) and top. */
const STEPS: readonly Point[] = [
  [16, 60],
  [36, 50],
  [56, 40],
  [76, 30],
  [96, 20],
]

function Treads() {
  return (
    <g>
      {STEPS.map(([x, top]) => (
        <Band key={x} x0={x - 2} x1={x + 20} y0={top - 3} y1={top} className="gp-plate gp-edge" />
      ))}
    </g>
  )
}

function StairSupport({ kind }: { kind: 'stringer' | 'carriage' }) {
  return (
    <GalleryPictureFrame>
      <line x1={OFF_LEFT} x2={OFF_RIGHT} y1={70} y2={70} className="gp-edge" />
      {kind === 'stringer' ? (
        <>
          {/* The board beside the steps, along the pitch; the steps behind it, hidden */}
          <path d="M12 70 L12 55 L114 4 L114 22 L18 70 Z" className="t2e-mark" />
          <path d={polyline(STEP_PROFILE)} className="gp-hidden-edge" />
        </>
      ) : (
        <>
          {/* The member cut to the steps under the treads */}
          <path
            d={`${polyline([...STEP_PROFILE.slice(0, -1), [114, 20], [114, 25], [24, 70]])} Z`}
            className="t2e-mark"
          />
          <Treads />
        </>
      )}
    </GalleryPictureFrame>
  )
}

/** A section across a stair: a tread between two supports; a railing on each side. */
function RailingPosition({ position }: { position: 'treads' | 'support' }) {
  const posts = position === 'treads' ? [36, 84] : [23, 97]
  const foot = position === 'treads' ? 50 : 34
  return (
    <GalleryPictureFrame>
      <Band x0={18} x1={28} y0={34} y1={74} className="gp-plate gp-edge" />
      <Band x0={92} x1={102} y0={34} y1={74} className="gp-plate gp-edge" />
      <Band x0={28} x1={92} y0={50} y1={55} className="gp-core gp-edge" />
      {posts.map((x) => (
        <g key={x}>
          <Band x0={x - 1.5} x1={x + 1.5} y0={foot - 26} y1={foot} className="t2e-mark" />
          <circle cx={x} cy={foot - 29} r={3.5} className="t2e-mark" />
        </g>
      ))}
    </GalleryPictureFrame>
  )
}

/* Framing type: Blocking rule and pattern ----------------------------------------------------- */

const JOIST_X = [12, 28, 44, 60, 76, 92, 108] as const

/** Joists in plan between two supports, blocking rows at `rows` (staggered: alternately offset). */
function JoistBlocking({
  rows,
  staggered = false,
}: {
  rows: readonly number[]
  staggered?: boolean
}) {
  return (
    <GalleryPictureFrame>
      <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={6} y1={12} className="gp-host gp-edge" />
      <Band x0={OFF_LEFT} x1={OFF_RIGHT} y0={68} y1={74} className="gp-host gp-edge" />
      {JOIST_X.map((x) => (
        <Band key={x} x0={x} x1={x + 3} y0={12} y1={68} className="gp-plate gp-edge" />
      ))}
      {rows.flatMap((y) =>
        JOIST_X.slice(0, -1).map((x, i) => {
          const shift = staggered ? (i % 2 === 0 ? -3.5 : 3.5) : 0
          return (
            <Band
              key={`${y}/${x}`}
              x0={x + 3}
              x1={JOIST_X[i + 1]}
              y0={y + shift - 1.75}
              y1={y + shift + 1.75}
              className="t2e-mark"
            />
          )
        }),
      )}
    </GalleryPictureFrame>
  )
}

/* Floor type: Foundation kind and sides ------------------------------------------------------- */

/** Earth from `top` down between `x0` and `x1`, hatched; later bands cover it where they sit. */
function Earth({ top, x0 = OFF_LEFT, x1 = OFF_RIGHT }: { top: number; x0?: number; x1?: number }) {
  const starts: number[] = []
  for (let x = x0 - (OFF_BOTTOM - top); x < x1; x += 7) starts.push(x)
  return (
    <g>
      <Band x0={x0} x1={x1} y0={top} y1={OFF_BOTTOM} className="t2e-earth" />
      {starts.map((x) => {
        // A 45° line from (x, top) down to the right, kept within [x0, x1].
        const a = Math.max(x, x0)
        const b = Math.min(x + (OFF_BOTTOM - top), x1)
        if (b <= a) return null
        return (
          <line key={x} x1={a} y1={top + (a - x)} x2={b} y2={top + (b - x)} className="gp-hatch" />
        )
      })}
      <line x1={x0} x2={x1} y1={top} y2={top} className="gp-edge" />
    </g>
  )
}

function FoundationMat() {
  return (
    <GalleryPictureFrame>
      <Earth top={40} />
      <Band x0={14} x1={106} y0={32} y1={62} className="t2e-mark" />
    </GalleryPictureFrame>
  )
}

function FoundationSlabOnGrade() {
  const gravel: number[] = []
  for (let x = 17; x < 104; x += 5) gravel.push(x)
  return (
    <GalleryPictureFrame>
      <Earth top={40} />
      <Band x0={14} x1={106} y0={44} y1={52} className="gp-finish" />
      {gravel.map((x, i) => (
        <circle key={x} cx={x} cy={i % 2 === 0 ? 46.5 : 49.5} r={1.3} className="t2e-gravel" />
      ))}
      <Band x0={14} x1={106} y0={36} y1={44} className="t2e-mark" />
    </GalleryPictureFrame>
  )
}

function FoundationRatSlab() {
  return (
    <GalleryPictureFrame>
      <Earth top={36} x1={10} />
      <Earth top={36} x0={110} />
      <Earth top={60} x0={20} x1={100} />
      {/* Foundation walls, the floor over the crawl space, the thin slab on its ground */}
      <Band x0={10} x1={20} y0={18} y1={76} className="gp-concrete gp-edge" />
      <Band x0={100} x1={110} y0={18} y1={76} className="gp-concrete gp-edge" />
      <Band x0={10} x1={110} y0={10} y1={18} className="gp-plate gp-edge" />
      <Band x0={20} x1={100} y0={56} y1={60} className="t2e-mark" />
    </GalleryPictureFrame>
  )
}

function FoundationSides({ formed }: { formed: boolean }) {
  return (
    <GalleryPictureFrame>
      <Earth top={36} />
      {formed ? (
        <>
          {/* The excavation, wider than the footing; the formwork boards on the footing's sides */}
          <Band x0={26} x1={94} y0={36} y1={66} className="gp-finish" />
          <path d="M26 36 V66 H94 V36" className="gp-edge" />
          <Band x0={40} x1={80} y0={40} y1={66} className="gp-concrete gp-edge" />
          <Band x0={36} x1={40} y0={32} y1={66} className="t2e-mark" />
          <Band x0={80} x1={84} y0={32} y1={66} className="t2e-mark" />
        </>
      ) : (
        <>
          {/* Cast against the ground: the earth is the form */}
          <Band x0={40} x1={80} y0={36} y1={66} className="gp-concrete gp-edge" />
          <path d="M40 36 V66 H80 V36" className="t2e-mark-line" />
        </>
      )}
    </GalleryPictureFrame>
  )
}

/* Section type: Line pattern ------------------------------------------------------------------ */

/** Each pattern's dashes at the picture's scale (as the line style fields' samples, doubled). */
const LINE_PATTERN_DASHES: Readonly<Record<LinePattern, string | undefined>> = {
  solid: undefined,
  dashed: '12 6',
  dotted: '0.1 6',
  'dash-dot': '16 5 0.1 5',
  hidden: '6 5',
  phantom: '18 4 4 4 4 4',
}

function LineSample({ pattern }: { pattern: LinePattern }) {
  const round = pattern === 'dotted' || pattern === 'dash-dot'
  return (
    <GalleryPictureFrame>
      <line
        x1={12}
        x2={108}
        y1={40}
        y2={40}
        className="t2e-sample"
        strokeDasharray={LINE_PATTERN_DASHES[pattern]}
        strokeLinecap={round ? 'round' : 'butt'}
      />
    </GalleryPictureFrame>
  )
}

/** This package's pictures by key. */
export const TIER2_EDIT_TYPE_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'corner-junction/l': () => <JunctionL />,
  'corner-junction/t': () => <JunctionT />,
  'corner-junction/both': () => <JunctionBoth />,
  'corner-blocking/ladder': () => <BlockingLadder />,
  'corner-backer/stud': () => <BackerStud />,
  'corner-backer/plate': () => <BackerPlate />,
  'corner-backer/clips': () => <BackerClips />,
  'joint-rim/core-exterior': () => <RimSection rim="core-exterior" />,
  'joint-rim/core-interior': () => <RimSection rim="core-interior" />,
  'joint-rim/none': () => <RimSection rim="none" />,
  'baluster-break/never': () => <BalusterBreak rule="never" />,
  'baluster-break/segment-ends': () => <BalusterBreak rule="segment-ends" />,
  'baluster-break/angle': () => <BalusterBreak rule="angle" />,
  'excess-fill/none': () => <ExcessFill fill="none" />,
  'excess-fill/truncate': () => <ExcessFill fill="truncate" />,
  'excess-fill/baluster': () => <ExcessFill fill="baluster" />,
  'corner-posts/never': () => <CornerPosts rule="never" />,
  'corner-posts/segment-ends': () => <CornerPosts rule="segment-ends" />,
  'corner-posts/angle': () => <CornerPosts rule="angle" />,
  'rail-join/mitre': () => <RailJoin join="mitre" />,
  'rail-join/fillet': () => <RailJoin join="fillet" />,
  'stair-support/stringer': () => <StairSupport kind="stringer" />,
  'stair-support/carriage': () => <StairSupport kind="carriage" />,
  'stair-railing-position/treads': () => <RailingPosition position="treads" />,
  'stair-railing-position/support': () => <RailingPosition position="support" />,
  'blocking-rule/mid-span': () => <JoistBlocking rows={[40]} />,
  'blocking-rule/every': () => <JoistBlocking rows={[26, 40, 54]} />,
  'blocking-pattern/in-line': () => <JoistBlocking rows={[40]} />,
  'blocking-pattern/staggered': () => <JoistBlocking rows={[40]} staggered />,
  'foundation-kind/mat': () => <FoundationMat />,
  'foundation-kind/slab-on-grade': () => <FoundationSlabOnGrade />,
  'foundation-kind/rat-slab': () => <FoundationRatSlab />,
  'foundation-sides/sides': () => <FoundationSides formed />,
  'foundation-sides/none': () => <FoundationSides formed={false} />,
  'line-pattern/solid': () => <LineSample pattern="solid" />,
  'line-pattern/dashed': () => <LineSample pattern="dashed" />,
  'line-pattern/dotted': () => <LineSample pattern="dotted" />,
  'line-pattern/dash-dot': () => <LineSample pattern="dash-dot" />,
  'line-pattern/hidden': () => <LineSample pattern="hidden" />,
  'line-pattern/phantom': () => <LineSample pattern="phantom" />,
}
