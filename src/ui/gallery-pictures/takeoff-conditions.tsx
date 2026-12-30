/**
 * Gallery pictures of the rollout package `GR-D` (gallery rollout, `GR-0` contract): Count symbols (`count-symbol/<value>`, also used by `GR-C1` and `GR-C2`), linear draw as (`draw-as/<value>`), count shapes (`count-shape/<value>`), attached faces (`attached-faces/<value>`), assembly takeoff modes (`takeoff-mode/<value>`).
 * `<value>` is the option's saved value. Drawn as the pilot's pictures are: inside
 * `GalleryPictureFrame`, theme colors only (`gallery-pictures.css`), no raster images.
 *
 * The values, spelled out (`src/ui` never imports `src/pdf` or `src/estimator`):
 *
 * - `count-symbol/`: `circle`, `square`, `check`, `cross`, `triangle`, `diamond` (`PDF_COUNT_SYMBOLS`).
 * - `draw-as/`: `line`, `band` (`PDF_LINEAR_DRAW_AS`).
 * - `count-shape/`: `symbol`, `round`, `rectangular` (`PDF_COUNT_SHAPES`).
 * - `attached-faces/`: `0` (None) to `4`, the faces taken width, length, width, length (TF1).
 * - `takeoff-mode/`: `none`, `count`, `length`, `area`, `perimeter`, `volume` (`TAKEOFF_MODES`).
 */
import type { ReactNode } from 'react'
import { GalleryPictureFrame, usePatternId } from './frame'
import { TAKEOFF_KIND_PICTURES } from './takeoff-kinds'

type Point = readonly [number, number]

const COUNT_SYMBOL_VALUES = ['circle', 'square', 'check', 'cross', 'triangle', 'diamond'] as const
type CountSymbol = (typeof COUNT_SYMBOL_VALUES)[number]
type DrawAs = 'line' | 'band'
type CountShape = 'symbol' | 'round' | 'rectangular'
const ATTACHED_FACE_VALUES = ['0', '1', '2', '3', '4'] as const
type TakeoffMode = 'none' | 'count' | 'length' | 'area' | 'perimeter' | 'volume'

const points = (pts: readonly Point[]) => pts.map(([x, y]) => `${x},${y}`).join(' ')

// Count symbols: one symbol, large, as `countSymbolShape` draws it on the page (page y is up, so
// its y is flipped here).

const SYMBOL_CENTER: Point = [60, 40]
const SYMBOL_RADIUS = 24

/** A point of the symbol in its unit square (-1 to 1, y up). */
const at = (x: number, y: number): Point => [
  SYMBOL_CENTER[0] + x * SYMBOL_RADIUS,
  SYMBOL_CENTER[1] - y * SYMBOL_RADIUS,
]

function CountSymbolPicture({ symbol }: { symbol: CountSymbol }) {
  const [cx, cy] = SYMBOL_CENTER
  let shape: ReactNode
  switch (symbol) {
    case 'circle':
      shape = <circle cx={cx} cy={cy} r={SYMBOL_RADIUS * 0.9} className="gp-takeoff-marker" />
      break
    case 'square':
      shape = (
        <polygon
          points={points([at(-0.8, -0.8), at(0.8, -0.8), at(0.8, 0.8), at(-0.8, 0.8)])}
          className="gp-takeoff-marker"
        />
      )
      break
    case 'triangle':
      shape = (
        <polygon
          points={points([at(0, 1), at(-Math.sqrt(3) / 2, -0.5), at(Math.sqrt(3) / 2, -0.5)])}
          className="gp-takeoff-marker"
        />
      )
      break
    case 'diamond':
      shape = (
        <polygon
          points={points([at(0, 1), at(-1, 0), at(0, -1), at(1, 0)])}
          className="gp-takeoff-marker"
        />
      )
      break
    case 'check':
      shape = (
        <polyline
          points={points([at(-0.8, 0), at(-0.25, -0.6), at(0.8, 0.7)])}
          className="gp-count-mark"
        />
      )
      break
    case 'cross': {
      const [a, b, c, d] = [at(-0.75, -0.75), at(0.75, 0.75), at(-0.75, 0.75), at(0.75, -0.75)]
      shape = (
        <path
          d={`M${a[0]} ${a[1]} L${b[0]} ${b[1]} M${c[0]} ${c[1]} L${d[0]} ${d[1]}`}
          className="gp-count-mark"
        />
      )
      break
    }
  }
  return <GalleryPictureFrame>{shape}</GalleryPictureFrame>
}

// Linear draw as: the same path as a thin line, or as a band of real thickness.

const PATH: readonly Point[] = [
  [14, 60],
  [40, 24],
  [72, 50],
  [106, 18],
]

/** The band of half width `half` around `pts`, mitred at the vertices, as one ring. */
export function bandRing(pts: readonly Point[], half: number): Point[] {
  const normals = pts.slice(1).map(([x, y], i) => {
    const [px, py] = pts[i]!
    const length = Math.hypot(x - px, y - py) || 1
    return [-(y - py) / length, (x - px) / length] as const
  })
  const offsets = pts.map((_, i) => {
    const a = normals[Math.max(0, i - 1)]!
    const b = normals[Math.min(normals.length - 1, i)]!
    const mx = a[0] + b[0]
    const my = a[1] + b[1]
    const length = Math.hypot(mx, my) || 1
    const nx = mx / length
    const ny = my / length
    // The mitre: `half` from each segment, capped where the turn is sharp.
    const scale = half / Math.max(0.2, nx * a[0] + ny * a[1])
    return [nx * scale, ny * scale] as const
  })
  const left = pts.map(([x, y], i): Point => [x + offsets[i]![0], y + offsets[i]![1]])
  const right = pts.map(([x, y], i): Point => [x - offsets[i]![0], y - offsets[i]![1]])
  return [...left, ...right.reverse()]
}

function DrawAsLine() {
  return (
    <GalleryPictureFrame>
      <polyline points={points(PATH)} className="gp-takeoff-line" />
    </GalleryPictureFrame>
  )
}

function DrawAsBand() {
  return (
    <GalleryPictureFrame>
      <polygon points={points(bandRing(PATH, 7))} className="gp-takeoff-area" />
      <polyline points={points(PATH)} className="gp-takeoff-ground" />
    </GalleryPictureFrame>
  )
}

// Count shapes: a mark at paper size, or each item's real footprint.

function ShapeSymbol() {
  const marks: readonly Point[] = [
    [28, 26],
    [62, 52],
    [94, 28],
  ]
  return (
    <GalleryPictureFrame>
      {marks.map(([x, y]) => (
        <g key={`${x},${y}`}>
          <circle cx={x} cy={y} r={5} className="gp-takeoff-marker" />
          <circle cx={x} cy={y} r={1.75} className="gp-takeoff-marker-dot" />
        </g>
      ))}
    </GalleryPictureFrame>
  )
}

function ShapeRound() {
  return (
    <GalleryPictureFrame>
      {[34, 86].map((x) => (
        <circle key={x} cx={x} cy={40} r={18} className="gp-takeoff-area" />
      ))}
      {/* The diameter, measured across the first. */}
      <path d="M16 66 L52 66 M16 62 L16 70 M52 62 L52 70" className="gp-thin" />
    </GalleryPictureFrame>
  )
}

function ShapeRectangular() {
  return (
    <GalleryPictureFrame>
      <rect x={14} y={26} width={40} height={26} className="gp-takeoff-area" />
      <rect
        x={66}
        y={27}
        width={40}
        height={26}
        transform="rotate(-24 86 40)"
        className="gp-takeoff-area"
      />
      {/* Width and length of the first. */}
      <path d="M14 60 L54 60 M14 57 L14 63 M54 57 L54 63" className="gp-thin" />
      <path d="M8 26 L8 52 M5 26 L11 26 M5 52 L11 52" className="gp-thin" />
    </GalleryPictureFrame>
  )
}

// Attached faces: a rectangular item in plan, with a wall against 0 to 4 of its faces, taken
// width, length, width, length (bottom, right, top, left here).

const BOX = { x0: 40, x1: 80, y0: 28, y1: 52 } as const
const WALL = 8

/** The wall against each face (x0, y0, x1, y1), in the order faces are taken, and that face. */
const FACES: readonly { wall: readonly [number, number, number, number]; face: string }[] = [
  {
    wall: [BOX.x0 - WALL, BOX.y1, BOX.x1 + WALL, BOX.y1 + WALL],
    face: `M${BOX.x0} ${BOX.y1} L${BOX.x1} ${BOX.y1}`,
  },
  {
    wall: [BOX.x1, BOX.y0 - WALL, BOX.x1 + WALL, BOX.y1 + WALL],
    face: `M${BOX.x1} ${BOX.y0} L${BOX.x1} ${BOX.y1}`,
  },
  {
    wall: [BOX.x0 - WALL, BOX.y0 - WALL, BOX.x1 + WALL, BOX.y0],
    face: `M${BOX.x0} ${BOX.y0} L${BOX.x1} ${BOX.y0}`,
  },
  {
    wall: [BOX.x0 - WALL, BOX.y0 - WALL, BOX.x0, BOX.y1 + WALL],
    face: `M${BOX.x0} ${BOX.y0} L${BOX.x0} ${BOX.y1}`,
  },
]

function AttachedFacesPicture({ faces }: { faces: number }) {
  const hatch = usePatternId('attached-wall')
  const attached = FACES.slice(0, faces)
  return (
    <GalleryPictureFrame>
      <defs>
        <pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 4 L4 0" className="gp-hatch" />
        </pattern>
      </defs>
      {attached.map(({ wall: [x0, y0, x1, y1] }) => (
        <g key={`${x0},${y0},${x1},${y1}`}>
          <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} className="gp-concrete" />
          <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={`url(#${hatch})`} />
        </g>
      ))}
      <rect
        x={BOX.x0}
        y={BOX.y0}
        width={BOX.x1 - BOX.x0}
        height={BOX.y1 - BOX.y0}
        className="gp-takeoff-area"
      />
      {attached.map(({ face }) => (
        <path key={face} d={face} className="gp-takeoff-perimeter" />
      ))}
    </GalleryPictureFrame>
  )
}

// Assembly takeoff modes: the takeoff kinds' pictures where they match, a box for Volume, a
// typed-in field for None.

function ModeVolume() {
  // An oblique box: the side, the top and the front face.
  const side: readonly Point[] = [
    [76, 34],
    [96, 16],
    [96, 48],
    [76, 66],
  ]
  const top: readonly Point[] = [
    [24, 34],
    [44, 16],
    [96, 16],
    [76, 34],
  ]
  const front: readonly Point[] = [
    [24, 34],
    [76, 34],
    [76, 66],
    [24, 66],
  ]
  return (
    <GalleryPictureFrame>
      <polygon points={points(side)} className="gp-takeoff-area" />
      <polygon points={points(top)} className="gp-takeoff-area" />
      <polygon points={points(front)} className="gp-takeoff-area" />
    </GalleryPictureFrame>
  )
}

function ModeNone() {
  // A field to type the value in, with its text cursor: no digitizer.
  return (
    <GalleryPictureFrame>
      <rect x={20} y={28} width={80} height={24} rx={3} className="gp-outline" />
      <path d="M30 34 L30 46" className="gp-takeoff-tick" />
      <path d="M38 44 L70 44" className="gp-thin" />
    </GalleryPictureFrame>
  )
}

/** The pictures by key. */
export const TAKEOFF_CONDITION_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...Object.fromEntries(
    COUNT_SYMBOL_VALUES.map((symbol) => [
      `count-symbol/${symbol}`,
      () => <CountSymbolPicture symbol={symbol} />,
    ]),
  ),
  ...({
    'draw-as/line': () => <DrawAsLine />,
    'draw-as/band': () => <DrawAsBand />,
  } satisfies Record<`draw-as/${DrawAs}`, () => ReactNode>),
  ...({
    'count-shape/symbol': () => <ShapeSymbol />,
    'count-shape/round': () => <ShapeRound />,
    'count-shape/rectangular': () => <ShapeRectangular />,
  } satisfies Record<`count-shape/${CountShape}`, () => ReactNode>),
  ...Object.fromEntries(
    ATTACHED_FACE_VALUES.map((faces) => [
      `attached-faces/${faces}`,
      () => <AttachedFacesPicture faces={Number(faces)} />,
    ]),
  ),
  ...({
    'takeoff-mode/none': () => <ModeNone />,
    'takeoff-mode/count': TAKEOFF_KIND_PICTURES['takeoff-kind/measure-count'],
    'takeoff-mode/length': TAKEOFF_KIND_PICTURES['takeoff-kind/measure-polylength'],
    'takeoff-mode/area': TAKEOFF_KIND_PICTURES['takeoff-kind/measure-area'],
    'takeoff-mode/perimeter': TAKEOFF_KIND_PICTURES['takeoff-kind/measure-perimeter'],
    'takeoff-mode/volume': () => <ModeVolume />,
  } satisfies Record<`takeoff-mode/${TakeoffMode}`, () => ReactNode>),
}
