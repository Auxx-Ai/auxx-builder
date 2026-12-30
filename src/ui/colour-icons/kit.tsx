import { createContext, type ReactNode, type SVGProps, useContext } from 'react'
import { cn } from '../lib/utils'

/**
 * The colour icons' drawing kit (read STYLE.md first). Two masters per icon, each drawn for
 * its own grid: `lg` on 32 × 32 (shown at 22 px and up), `sm` on 16 × 16 (up to 18 px). Strokes are
 * in grid units and scale with the icon, so it keeps its proportions at every size.
 */

export type Hue =
  | 'brick'
  | 'plaster'
  | 'concrete'
  | 'steel'
  | 'wood'
  | 'tile'
  | 'roof'
  | 'glass'
  | 'core'
  | 'grass'
  | 'soil'
  | 'rebar'
  | 'card'
  | 'gold'
  | 'device'
  | 'paper'
  | 'slate'
  | 'blue'
  | 'orange'
  | 'green'
  | 'red'
  | 'magenta'
  | 'violet'
  | 'teal'
/** 0 highlight, 1 light, 2 mid (the hue itself), 3 dark, e edge. */
export type Tone = 0 | 1 | 2 | 3 | 'e'

export const c = (hue: Hue, tone: Tone = 2) => `var(--ci-${hue}-${tone})`
export const INK = 'var(--ci-ink)'
/** A filled shape with its hue's edge: `<path {...solid('wood')} d=… />`. */
export const solid = (hue: Hue, tone: Tone = 2) => ({ fill: c(hue, tone), stroke: c(hue, 'e') })
/** The dashed outline of where something was, or of what is hidden. */
export const ghost = (hue: Hue = 'slate') => ({
  fill: 'none',
  stroke: c(hue, 3),
  strokeDasharray: '2 2',
  strokeLinecap: 'butt' as const,
})

/**
 * An icon: its two drawings. Functions, so that loading the module builds none of the drawings:
 * each is built when its icon first shows.
 */
export interface IconDrawing {
  lg: () => ReactNode
  sm: () => ReactNode
}
export type IconDrawings = Readonly<Record<string, IconDrawing>>

const Grid = createContext<16 | 32>(32)
/** The grid being drawn on; the shared shapes size themselves by it. */
export const useSmall = () => useContext(Grid) === 16

export type Master = 'sm' | 'lg'
/** The master an icon draws at this pixel size: the small one up to 18 px (CI4). */
export const masterForSize = (size: number): Master => (size <= 18 ? 'sm' : 'lg')

/** Draws one icon at `size` px; the size picks the master unless `master` forces one. */
export function IconSvg({
  icon,
  size,
  master = masterForSize(size),
  className,
}: {
  icon: IconDrawing
  size: number
  master?: Master | undefined
  className?: string | undefined
}) {
  const grid = master === 'sm' ? 16 : 32
  return (
    <svg
      style={{ width: size, height: size }}
      viewBox={`0 0 ${grid} ${grid}`}
      aria-hidden
      focusable="false"
      className={cn('ci', className)}
    >
      <Grid.Provider value={grid}>{icon[master]()}</Grid.Provider>
    </svg>
  )
}

/* ------------------------------------------------------------------ isometric solids */

export type Pt = readonly [number, number]
/** Model (x to the lower right, y to the lower left, z up) to the icon's grid. A cube is square. */
export interface Proj {
  (x: number, y: number, z: number): Pt
  /** Grid units per model unit. */
  s: number
}
export type Bounds = readonly [number, number, number, number, number, number]

const r2 = (n: number) => Math.round(n * 100) / 100
export const pts = (...p: readonly Pt[]) => p.map(([x, y]) => `${r2(x)},${r2(y)}`).join(' ')
export const lerp = (a: Pt, b: Pt, t: number): Pt => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
]

/** The projection with the model origin at (ox, oy) of the grid and `s` units per model unit. */
export function iso(ox: number, oy: number, s = 1): Proj {
  const p = (x: number, y: number, z: number): Pt => [ox + (x - y) * s, oy + ((x + y) / 2 - z) * s]
  return Object.assign(p, { s })
}

/**
 * The projection that fits the box [x0, y0, z0, x1, y1, z1] (the whole drawing's extents) into the
 * grid, centred, with `pad` around it. Width is (dx + dy) and height (dx + dy) / 2 + dz: choose
 * extents where the two are about equal, so the drawing fills its square.
 */
export function isoFit(b: Bounds, grid: 16 | 32 = 32, pad = grid === 32 ? 1.5 : 0.75): Proj {
  const [x0, y0, z0, x1, y1, z1] = b
  const w = x1 - x0 + (y1 - y0)
  const h = w / 2 + (z1 - z0)
  const s = (grid - 2 * pad) / Math.max(w, h)
  const left = (x0 - y1) * s
  const top = ((x0 + y0) / 2 - z1) * s
  return iso(grid / 2 - left - (w * s) / 2, grid / 2 - top - (h * s) / 2, s)
}

/** A box: three lit faces, a light line along the near top edges, one deep edge around it. */
export function Box({
  p,
  b,
  hue,
  top,
  edge,
  shine = true,
}: {
  p: Proj
  b: Bounds
  hue: Hue
  /** Another hue for the top face (grass on soil, tile on concrete). */
  top?: Hue
  /** The outline's colour, when the box is selected (`c('blue', 3)`). */
  edge?: string
  shine?: boolean
}) {
  const [x0, y0, z0, x1, y1, z1] = b
  const near = p(x1, y1, z1)
  const a = p(x0, y1, z1)
  const d = p(x1, y0, z1)
  const foot = p(x1, y1, z0)
  const small = useSmall()
  return (
    <g>
      <polygon fill={c(hue, 2)} points={pts(a, near, foot, p(x0, y1, z0))} />
      <polygon fill={c(hue, 3)} points={pts(near, d, p(x1, y0, z0), foot)} />
      <polygon fill={c(top ?? hue, 1)} points={pts(p(x0, y0, z1), d, near, a)} />
      {shine && !small && (
        <polyline points={pts(a, near, d)} stroke={c(top ?? hue, 0)} strokeWidth={0.9} />
      )}
      <polygon
        stroke={edge ?? c(hue, 'e')}
        points={pts(p(x0, y0, z1), d, p(x1, y0, z0), foot, p(x0, y1, z0), a)}
      />
    </g>
  )
}

type FaceAt = { x: number } | { y: number } | { z: number }
/**
 * A flat shape on a face of a solid: on `{ y }` (the left face) the points are [x, z], on `{ x }`
 * (the right face) [y, z], on `{ z }` (a top) [x, y]. For openings, layers, courses, screens.
 */
export function Face({
  p,
  at,
  points,
  ...rest
}: { p: Proj; at: FaceAt; points: readonly Pt[] } & Omit<SVGProps<SVGPolygonElement>, 'points'>) {
  return <polygon points={pts(...onFace(p, at, points))} {...rest} />
}
export const onFace = (p: Proj, at: FaceAt, points: readonly Pt[]): Pt[] =>
  points.map(([a, b]) => ('x' in at ? p(at.x, a, b) : 'y' in at ? p(a, at.y, b) : p(a, b, at.z)))
/** The four corners of a rectangle, for `Face`. */
export const rect = (a0: number, b0: number, a1: number, b1: number): Pt[] => [
  [a0, b0],
  [a1, b0],
  [a1, b1],
  [a0, b1],
]
/** A polyline through model points (a joint, a rail, a rod): `<Path3 p={p} v={[[0,0,1],…]} stroke=… />`. */
export function Path3({
  p,
  v,
  ...rest
}: { p: Proj; v: readonly (readonly [number, number, number])[] } & SVGProps<SVGPolylineElement>) {
  return <polyline points={pts(...v.map(([x, y, z]) => p(x, y, z)))} {...rest} />
}

/** An upright cylinder at (x, y), from z0 to z1. */
export function Cyl({
  p,
  x,
  y,
  r,
  z0,
  z1,
  hue,
  top,
}: {
  p: Proj
  x: number
  y: number
  r: number
  z0: number
  z1: number
  hue: Hue
  top?: Hue
}) {
  const [cx, t] = p(x, y, z1)
  const b = p(x, y, z0)[1]
  const rx = r * Math.SQRT2 * p.s
  const ry = rx / 2
  const body = `M${cx - rx} ${t} V${b} A${rx} ${ry} 0 0 0 ${cx + rx} ${b} V${t}`
  const k = rx * 0.35
  const ky = ry * Math.sqrt(1 - 0.35 * 0.35)
  return (
    <g>
      <path d={`${body} Z`} fill={c(hue, 2)} />
      <path
        d={`M${cx + k} ${t} V${b + ky} A${rx} ${ry} 0 0 0 ${cx + rx} ${b} V${t} Z`}
        fill={c(hue, 3)}
      />
      <path d={body} stroke={c(hue, 'e')} />
      <ellipse cx={cx} cy={t} rx={rx} ry={ry} fill={c(top ?? hue, 1)} stroke={c(hue, 'e')} />
    </g>
  )
}

/* ------------------------------------------------------------------ flat shapes */

/** A rectangle with its hue's edge. Put corners on .5 so the 1-unit edge is crisp. */
export function R({
  x,
  y,
  w,
  h,
  hue,
  tone = 2,
  r = 0,
  ...rest
}: {
  x: number
  y: number
  w: number
  h: number
  hue: Hue
  tone?: Tone
  r?: number
} & Omit<SVGProps<SVGRectElement>, 'r'>) {
  return <rect x={x} y={y} width={w} height={h} rx={r} {...solid(hue, tone)} {...rest} />
}

/** A sheet of paper; `fold` turns its top right corner over. */
export function Sheet({
  x,
  y,
  w,
  h,
  fold = 0,
}: {
  x: number
  y: number
  w: number
  h: number
  fold?: number
}) {
  const x1 = x + w
  const y1 = y + h
  const r = useSmall() ? 0.75 : 1.5
  if (!fold) return <R x={x} y={y} w={w} h={h} r={r} hue="paper" tone={1} />
  return (
    <g>
      <path
        {...solid('paper', 1)}
        d={`M${x + r} ${y} H${x1 - fold} L${x1} ${y + fold} V${y1 - r} Q${x1} ${y1} ${x1 - r} ${y1} H${x + r} Q${x} ${y1} ${x} ${y1 - r} V${y + r} Q${x} ${y} ${x + r} ${y} Z`}
      />
      <path {...solid('paper', 3)} d={`M${x1 - fold} ${y} V${y + fold} H${x1} Z`} />
    </g>
  )
}

/** Lines of text as bars: `rows` are [x, y, length]; `t` is their thickness. */
export function Bars({
  rows,
  t,
  color = c('slate', 3),
}: {
  rows: readonly (readonly [number, number, number])[]
  t?: number
  color?: string
}) {
  const small = useSmall()
  const width = t ?? (small ? 1 : 2)
  return (
    <path
      d={rows.map(([x, y, l]) => `M${x} ${y} h${l}`).join(' ')}
      stroke={color}
      strokeWidth={width}
      strokeLinecap="butt"
    />
  )
}

/** A block arrow from a to b: motion, always orange unless the meaning is another colour. */
export function Arrow({
  from,
  to,
  hue = 'orange',
  w,
  head,
}: {
  from: Pt
  to: Pt
  hue?: Hue
  /** Shaft width. */
  w?: number
  /** Head length (its width is 1.25 times that). */
  head?: number
}) {
  const small = useSmall()
  const sw = w ?? (small ? 1.75 : 3)
  const hl = head ?? (small ? 3.5 : 6.5)
  const len = Math.hypot(to[0] - from[0], to[1] - from[1])
  const ux = (to[0] - from[0]) / len
  const uy = (to[1] - from[1]) / len
  const at = (l: number, o: number): Pt => [from[0] + ux * l - uy * o, from[1] + uy * l + ux * o]
  const hw = hl * 0.625
  const n = Math.max(0, len - hl)
  return (
    <polygon
      points={pts(
        at(0, -sw / 2),
        at(n, -sw / 2),
        at(n, -hw),
        at(len, 0),
        at(n, hw),
        at(n, sw / 2),
        at(0, sw / 2),
      )}
      fill={c(hue, 2)}
      stroke={small ? undefined : c(hue, 'e')}
      strokeWidth={0.9}
    />
  )
}

/** An arrow along a circle, from angle a0 to a1 (degrees, clockwise on screen, 0 = right). */
export function ArcArrow({
  cx,
  cy,
  r,
  a0,
  a1,
  hue = 'orange',
  w,
  head,
}: {
  cx: number
  cy: number
  r: number
  a0: number
  a1: number
  hue?: Hue
  w?: number
  head?: number
}) {
  const small = useSmall()
  const sw = w ?? (small ? 1.75 : 3)
  const hl = head ?? (small ? 3.5 : 6.5)
  const dir = Math.sign(a1 - a0)
  const neck = a1 - (dir * hl * 180) / (Math.PI * r)
  const at = (deg: number, rad: number): Pt => [
    cx + rad * Math.cos((deg * Math.PI) / 180),
    cy + rad * Math.sin((deg * Math.PI) / 180),
  ]
  const big = Math.abs(neck - a0) > 180 ? 1 : 0
  const f = dir > 0 ? 1 : 0
  const s = (pt: Pt) => `${r2(pt[0])} ${r2(pt[1])}`
  const [ro, ri, hw] = [r + sw / 2, r - sw / 2, hl * 0.625]
  return (
    <path
      d={`M${s(at(a0, ro))} A${ro} ${ro} 0 ${big} ${f} ${s(at(neck, ro))} L${s(at(neck, r + hw))} L${s(at(a1, r))} L${s(at(neck, r - hw))} L${s(at(neck, ri))} A${ri} ${ri} 0 ${big} ${1 - f} ${s(at(a0, ri))} Z`}
      fill={c(hue, 2)}
      stroke={small ? undefined : c(hue, 'e')}
      strokeWidth={0.9}
    />
  )
}

/** The mouse pointer, its tip at (x, y); `k` scales it (1 is about 11 × 16 units). */
export function Cursor({ x, y, k }: { x: number; y: number; k?: number }) {
  const s = k ?? (useSmall() ? 0.55 : 1)
  return (
    <path
      transform={`translate(${x} ${y}) scale(${s})`}
      d="M0 0 V14 L3.4 10.9 L5.7 16 L8.5 14.8 L6.3 9.8 H11 Z"
      fill="#fff"
      stroke={INK}
      strokeWidth={1.1 / s}
    />
  )
}

/** A bold plus: a new blank thing. `r` is its half length. */
export function Plus({ x, y, r, hue = 'green' }: { x: number; y: number; r: number; hue?: Hue }) {
  const t = r * 0.36
  const small = useSmall()
  return (
    <path
      d={`M${x - t} ${y - r} h${2 * t} v${r - t} h${r - t} v${2 * t} h${t - r} v${r - t} h${-2 * t} v${t - r} h${t - r} v${-2 * t} h${r - t} Z`}
      fill={c(hue, 2)}
      stroke={small ? undefined : c(hue, 'e')}
      strokeWidth={0.9}
    />
  )
}

/** A thick stroke with a deep edge behind it (check marks, crosses, sketch lines, rods). */
export function Stroke({
  d,
  hue,
  w,
  tone = 2,
  edge = true,
}: {
  d: string
  hue: Hue
  w?: number
  tone?: Tone
  /** Off in the small master, or for a line that should stay light. */
  edge?: boolean
}) {
  const small = useSmall()
  const width = w ?? (small ? 1.5 : 2.5)
  return (
    <g>
      {edge && !small && <path d={d} stroke={c(hue, 'e')} strokeWidth={width + 1.8} />}
      <path d={d} stroke={c(hue, tone)} strokeWidth={width} />
    </g>
  )
}
export const Check = ({
  x,
  y,
  k = 1,
  hue = 'green',
}: {
  x: number
  y: number
  k?: number
  hue?: Hue
}) => <Stroke hue={hue} d={`M${x - 4 * k} ${y} l${3 * k} ${3.2 * k} l${5.4 * k} ${-6.6 * k}`} />
export const Cross = ({ x, y, r, hue = 'red' }: { x: number; y: number; r: number; hue?: Hue }) => (
  <Stroke
    hue={hue}
    d={`M${x - r} ${y - r} l${2 * r} ${2 * r} M${x + r} ${y - r} l${-2 * r} ${2 * r}`}
  />
)

/** A grip or picked point: a white-ringed blue square (`round` for a disc). */
export function Grip({ x, y, r, round }: { x: number; y: number; r?: number; round?: boolean }) {
  const small = useSmall()
  const h = r ?? (small ? 1.25 : 2.25)
  return (
    <rect
      x={x - h}
      y={y - h}
      width={2 * h}
      height={2 * h}
      rx={round ? h : small ? 0 : 0.5}
      fill={small ? c('blue', 3) : '#fff'}
      stroke={small ? undefined : c('blue', 3)}
      strokeWidth={1.5}
    />
  )
}

/**
 * A dimension line from a to b with slash ticks and witness lines of `ext` units, which run to the
 * right-hand side of a to b (down, for a line drawn left to right).
 */
export function Dim({ a, b, ext = 0 }: { a: Pt; b: Pt; ext?: number }) {
  const small = useSmall()
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  const ux = (b[0] - a[0]) / len
  const uy = (b[1] - a[1]) / len
  const t = small ? 1.25 : 2
  const over = small ? 0 : 1.5
  // The slash leans to the right of the line, as a drafter draws it ("/" on a level line).
  const tick = ([x, y]: Pt) =>
    `M${r2(x - (ux + uy) * t)} ${r2(y - (uy - ux) * t)} L${r2(x + (ux + uy) * t)} ${r2(y + (uy - ux) * t)}`
  const wit = ([x, y]: Pt) =>
    `M${r2(x + uy * over)} ${r2(y - ux * over)} L${r2(x - uy * ext)} ${r2(y + ux * ext)}`
  return (
    <g stroke={c('blue', 3)}>
      <path
        strokeWidth={small ? 1 : 1.25}
        d={`M${a[0]} ${a[1]} L${b[0]} ${b[1]} ${ext ? `${wit(a)} ${wit(b)}` : ''}`}
      />
      <path strokeWidth={small ? 1.5 : 2} d={`${tick(a)} ${tick(b)}`} />
    </g>
  )
}
