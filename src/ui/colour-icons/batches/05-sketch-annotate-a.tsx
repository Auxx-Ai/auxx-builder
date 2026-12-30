import type { ReactNode } from 'react'
import {
  Arrow,
  Bars,
  c,
  Grip,
  type IconDrawings,
  type Pt,
  pts,
  R,
  Sheet,
  solid,
  useSmall,
} from '../kit'

/**
 * Sketch lines and detail items. Every sketch shape is the same bold magenta line with its picked
 * points as grips; a closed loop is filled pale, an open one is not.
 */

/** A sketched shape: the bold line, then the points it was picked by. */
function Sketch({ d, at, closed }: { d: string; at: readonly Pt[]; closed?: boolean }) {
  const small = useSmall()
  return (
    <g>
      <path
        d={d}
        fill={closed ? c('magenta', 0) : 'none'}
        stroke={c('magenta')}
        strokeWidth={small ? 1.75 : 3}
      />
      {at.map(([x, y]) => (
        <Grip key={`${x}-${y}`} x={x} y={y} r={small ? 1.5 : 2.5} />
      ))}
    </g>
  )
}
const loop = (p: readonly Pt[]) => `M${p.map(([x, y]) => `${x} ${y}`).join(' L')} Z`

const PENTA_L: readonly Pt[] = [
  [4.5, 11],
  [18, 4.5],
  [27.5, 14],
  [23, 27.5],
  [7, 26],
]
const PENTA_S: readonly Pt[] = [
  [2.5, 5],
  [9, 2],
  [14, 7],
  [11.5, 14],
  [3.5, 13],
]

/** 45 degree hatch lines inside a convex outline, `step` apart along x. */
function hatch(p: readonly Pt[], step: number) {
  const out: string[] = []
  const sums = p.map(([x, y]) => x + y)
  for (let k = Math.min(...sums) + step; k < Math.max(...sums) - step / 3; k += step) {
    const hits = p.flatMap((a, i): Pt[] => {
      const b = p[(i + 1) % p.length]!
      const [ka, kb] = [a[0] + a[1], b[0] + b[1]]
      if (ka === kb || k < Math.min(ka, kb) || k > Math.max(ka, kb)) return []
      const t = (k - ka) / (kb - ka)
      return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]]
    })
    const [a, b] = hits
    if (a && b)
      out.push(`M${a[0].toFixed(2)} ${a[1].toFixed(2)} L${b[0].toFixed(2)} ${b[1].toFixed(2)}`)
  }
  return out.join(' ')
}
const REGION_L: readonly Pt[] = [
  [2, 9],
  [17, 2],
  [30, 10],
  [27, 30],
  [8, 29],
]
const REGION_S: readonly Pt[] = [
  [1, 4.5],
  [8.5, 1],
  [15, 5],
  [13.5, 15],
  [4, 14.5],
]
const region = (p: readonly Pt[], step: number, w: number, edge: number): ReactNode => (
  <>
    <polygon points={pts(...p)} fill={c('blue', 0)} />
    <path d={hatch(p, step)} stroke={c('blue')} strokeWidth={w} strokeLinecap="butt" />
    <polygon points={pts(...p)} stroke={c('blue', 3)} strokeWidth={edge} />
  </>
)

/** A timber in section: end grain as a cross. */
const Timber = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <g>
    <R x={x} y={y} w={w} h={h} hue="wood" tone={1} />
    <path
      d={`M${x + 0.5} ${y + 0.5} L${x + w - 0.5} ${y + h - 0.5} M${x + w - 0.5} ${y + 0.5} L${x + 0.5} ${y + h - 0.5}`}
      stroke={c('wood', 3)}
      strokeLinecap="butt"
    />
    <R x={x} y={y} w={w} h={h} hue="wood" fill="none" />
  </g>
)

export const ICONS: IconDrawings = {
  line: {
    lg: () => (
      <Sketch
        d="M4.5 27.5 L27.5 4.5"
        at={[
          [4.5, 27.5],
          [27.5, 4.5],
        ]}
      />
    ),
    sm: () => (
      <Sketch
        d="M2 14 L14 2"
        at={[
          [2, 14],
          [14, 2],
        ]}
      />
    ),
  },
  arc: {
    lg: () => (
      <Sketch
        d="M5 26 A13 13 0 1 1 27 26"
        at={[
          [5, 26],
          [16, 6],
          [27, 26],
        ]}
      />
    ),
    sm: () => (
      <Sketch
        d="M2.5 13 A6.5 6.5 0 1 1 13.5 13"
        at={[
          [2, 13.5],
          [14, 13.5],
        ]}
      />
    ),
  },
  spline: {
    lg: () => (
      <Sketch
        d="M4.5 25 C8 -4 14 6 16 16 S24 36 27.5 7"
        at={[
          [4.5, 25],
          [16, 16],
          [27.5, 7],
        ]}
      />
    ),
    sm: () => (
      <Sketch
        d="M2 13 C3.5 -2.5 6.5 1.5 8 8 S12.5 18.5 14 3"
        at={[
          [2, 13.5],
          [14, 2.5],
        ]}
      />
    ),
  },
  circle: {
    lg: () => (
      <>
        <Sketch d="M29 16 A13 13 0 1 1 3 16 A13 13 0 1 1 29 16 Z" at={[]} closed />
        <path
          d="M16 16 L25.2 6.8"
          stroke={c('magenta')}
          strokeWidth={1.25}
          strokeDasharray="2.5 2"
        />
        <Grip x={16} y={16} r={2.5} />
        <Grip x={25.2} y={6.8} r={2.5} />
      </>
    ),
    sm: () => (
      <Sketch
        d="M14.25 8 A6.25 6.25 0 1 1 1.75 8 A6.25 6.25 0 1 1 14.25 8 Z"
        at={[[8, 8]]}
        closed
      />
    ),
  },
  ellipse: {
    lg: () => (
      <Sketch
        d="M28 16 A12 9.5 0 1 1 4 16 A12 9.5 0 1 1 28 16 Z"
        at={[
          [4, 16],
          [28, 16],
          [16, 6.5],
          [16, 25.5],
        ]}
        closed
      />
    ),
    sm: () => (
      <Sketch
        d="M14 8 A6 4.5 0 1 1 2 8 A6 4.5 0 1 1 14 8 Z"
        at={[
          [2, 8],
          [14, 8],
        ]}
        closed
      />
    ),
  },
  rectangle: {
    lg: () => (
      <Sketch
        d="M4.5 6.5 H27.5 V25.5 H4.5 Z"
        at={[
          [4.5, 25.5],
          [27.5, 6.5],
        ]}
        closed
      />
    ),
    sm: () => (
      <Sketch
        d="M2 3 H14 V13 H2 Z"
        at={[
          [2, 13],
          [14, 3],
        ]}
        closed
      />
    ),
  },
  polygon: {
    lg: () => <Sketch d={loop(PENTA_L)} at={PENTA_L} closed />,
    sm: () => <Sketch d={loop(PENTA_S)} at={PENTA_S} closed />,
  },
  polyline: {
    lg: () => (
      <Sketch
        d="M4.5 26 L11.5 7 L20 21 L27.5 5"
        at={[
          [4.5, 26],
          [11.5, 7],
          [20, 21],
          [27.5, 5],
        ]}
      />
    ),
    sm: () => (
      <Sketch
        d="M2 13.5 L5.5 3.5 L10 11.5 L14 2.5"
        at={[
          [2, 13.5],
          [5.5, 3.5],
          [10, 11.5],
          [14, 2.5],
        ]}
      />
    ),
  },
  fold: {
    lg: () => (
      <>
        <polygon points="1.5,9.5 16,4.5 16,27.5 1.5,22.5" {...solid('slate', 1)} />
        <polygon points="30.5,9.5 16,4.5 16,27.5 30.5,22.5" {...solid('slate', 3)} />
        <Sketch
          d="M16 4.5 V27.5"
          at={[
            [16, 4.5],
            [16, 27.5],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <polygon points="0.5,5 8,2 8,14 0.5,11" {...solid('slate', 1)} />
        <polygon points="15.5,5 8,2 8,14 15.5,11" {...solid('slate', 3)} />
        <Sketch
          d="M8 2 V14"
          at={[
            [8, 2],
            [8, 14],
          ]}
        />
      </>
    ),
  },
  'slope-arrow': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={1} hue="slate" tone={1} />
        <Arrow from={[8, 24]} to={[26.5, 5.5]} hue="magenta" w={3} head={9} />
        <circle
          cx={8}
          cy={24}
          r={3.5}
          fill={c('paper', 1)}
          stroke={c('magenta')}
          strokeWidth={2.25}
        />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} r={0.5} hue="slate" tone={1} />
        <Arrow from={[4, 12]} to={[13.5, 2.5]} hue="magenta" head={5} />
        <circle cx={4} cy={12} r={2} fill={c('magenta')} />
      </>
    ),
  },
  'detail-line': {
    lg: () => (
      <>
        <Sheet x={3.5} y={1.5} w={25} h={29} fold={7} />
        <path d="M8.5 24 L23.5 13" stroke={c('device', 3)} strokeWidth={3} />
        <Grip x={8.5} y={24} r={2.5} />
        <Grip x={23.5} y={13} r={2.5} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={13} h={15} fold={4} />
        <path d="M4.5 12 L11.5 7" stroke={c('device', 3)} strokeWidth={1.75} />
        <Grip x={4.5} y={12} r={1.5} />
        <Grip x={11.5} y={7} r={1.5} />
      </>
    ),
  },
  'filled-region': {
    lg: () => region(REGION_L, 6, 1.25, 2),
    sm: () => region(REGION_S, 4.5, 1, 1.25),
  },
  symbol: {
    lg: () => (
      <>
        <circle
          cx={16}
          cy={18}
          r={12.5}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
        <path d="M16 1.5 L23.5 27 L16 22 Z" {...solid('blue', 3)} />
        <path d="M16 1.5 L8.5 27 L16 22 Z" {...solid('paper', 1)} stroke={c('blue', 'e')} />
      </>
    ),
    sm: () => (
      <>
        <circle cx={8} cy={9} r={6} fill={c('blue', 0)} stroke={c('blue', 3)} strokeWidth={1.25} />
        <path d="M8 0.5 L12 13 L8 10.5 L4 13 Z" fill={c('blue', 3)} />
      </>
    ),
  },
  'detail-component': {
    lg: () => (
      <>
        <R x={1.5} y={20.5} w={29} h={10} hue="concrete" tone={2} />
        <path
          d="M6 24.5 h.01 M11 27.5 h.01 M16.5 24 h.01 M21.5 27.5 h.01 M26.5 24.5 h.01"
          stroke={c('concrete', 'e')}
          strokeWidth={1.75}
        />
        <Timber x={4.5} y={1.5} w={12} h={19} />
        <Timber x={16.5} y={11.5} w={11} h={9} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={10.5} w={15} h={5} hue="concrete" />
        <Timber x={2.5} y={0.5} w={7} h={10} />
        <R x={9.5} y={5.5} w={4} h={5} hue="wood" />
      </>
    ),
  },
  'demolition-legend': {
    lg: () => (
      <>
        <Sheet x={3.5} y={1.5} w={25} h={29} />
        <R x={7.5} y={5.5} w={6} h={5} hue="slate" />
        <rect
          x={7.5}
          y={13.5}
          width={6}
          height={5}
          fill={c('red', 1)}
          stroke={c('red', 3)}
          strokeDasharray="2 1.25"
          strokeLinecap="butt"
          strokeWidth={1.25}
        />
        <R x={7.5} y={21.5} w={6} h={5} hue="wood" />
        <Bars
          rows={[
            [17, 8, 8],
            [17, 24, 8],
          ]}
          t={2.5}
        />
        <Bars rows={[[17, 16, 8]]} t={2.5} color={c('red')} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={13} h={15} />
        <path d="M3 4 h3" stroke={c('slate', 3)} strokeWidth={2} strokeLinecap="butt" />
        <path d="M3 8 h3 M8 8 h5" stroke={c('red')} strokeWidth={2} strokeLinecap="butt" />
        <path d="M3 12 h3" stroke={c('wood')} strokeWidth={2} strokeLinecap="butt" />
        <Bars
          rows={[
            [8, 4, 5],
            [8, 12, 5],
          ]}
          t={2}
        />
      </>
    ),
  },
}
