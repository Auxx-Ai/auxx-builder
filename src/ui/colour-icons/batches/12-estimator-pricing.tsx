import type { ReactNode } from 'react'
import {
  Arrow,
  Bars,
  Box,
  c,
  Face,
  type IconDrawings,
  iso,
  isoFit,
  Plus,
  type Proj,
  R,
  rect,
  Sheet,
  Stroke,
  solid,
  useSmall,
} from '../kit'
import { Coin, Hat } from './14-sidebar-documents'

/**
 * Pricing: money is the reference set's gold coin, the book is its teal cost book, an estimate is a
 * sheet with a green header, a rate table a grid with a slate header and a gold price column.
 */

/** An estimate, plain enough to stand beside an arrow: green header, then `n` rows. */
function Estimate({ x, y, w, h, n }: { x: number; y: number; w: number; h: number; n: number }) {
  const small = useSmall()
  const head = small ? 3 : 4
  const gap = (h - head) / (n + (small ? 0.5 : 0.35))
  const m = small ? 1.5 : 2.5
  return (
    <g>
      <R x={x} y={y} w={w} h={h} r={small ? 0.5 : 1} hue="paper" tone={1} />
      <R x={x} y={y} w={w} h={head} r={small ? 0.5 : 1} hue="green" />
      <Bars
        t={small ? 1 : 1.75}
        rows={Array.from(
          { length: n },
          (_, i) => [x + m, y + head + gap * (i + (small ? 0.75 : 0.7)), w - 2 * m] as const,
        )}
      />
    </g>
  )
}

/** A rate table: slate header, item rows, the price column in gold. */
function Rates({ x, y, w, h, n }: { x: number; y: number; w: number; h: number; n: number }) {
  const small = useSmall()
  const head = small ? 3 : 5
  const split = x + Math.round(w * 0.58)
  const row = (h - head) / n
  const lines = Array.from({ length: n - 1 }, (_, i) => Math.round(row * (i + 1)) + y + head)
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={c('paper', 1)} />
      <rect x={split} y={y} width={x + w - split} height={h} fill={c('gold', 1)} />
      <path
        d={`${lines.map((l) => `M${x} ${l} H${x + w}`).join(' ')} M${split} ${y} V${y + h}`}
        stroke={c('slate', small ? 2 : 3)}
        strokeLinecap="butt"
      />
      <R x={x} y={y} w={w} h={head} hue="slate" tone={3} />
      <rect x={x} y={y} width={w} height={h} rx={small ? 0 : 0.5} stroke={c('slate', 'e')} />
    </g>
  )
}

/** A percent sign around (x, y), `k` = 1 about 10 square. */
function Percent({
  x,
  y,
  k,
  color,
  w,
}: {
  x: number
  y: number
  k: number
  color: string
  w: number
}) {
  return (
    <g stroke={color} strokeWidth={w}>
      <path d={`M${x + 4.5 * k} ${y - 4.5 * k} L${x - 4.5 * k} ${y + 4.5 * k}`} />
      <circle cx={x - 3 * k} cy={y - 3 * k} r={1.75 * k} />
      <circle cx={x + 3 * k} cy={y + 3 * k} r={1.75 * k} />
    </g>
  )
}

/** The dollar of the coin, on its own. */
const Dollar = ({
  x,
  y,
  k,
  w,
  color,
}: {
  x: number
  y: number
  k: number
  w: number
  color: string
}) => (
  <path
    transform={`translate(${x} ${y}) scale(${k})`}
    d="M2.5 -2.4 Q1.7 -3.4 0 -3.4 Q-2.3 -3.4 -2.3 -1.7 Q-2.3 -0.2 0 0 Q2.4 0.2 2.4 1.8 Q2.4 3.5 0 3.5 Q-1.8 3.5 -2.6 2.4 M0 -4.6 V4.7"
    stroke={color}
    strokeWidth={w / k}
  />
)

/** A gold price tag laid corner to corner, its eyelet at the upper left. */
const tag = (
  <>
    <path {...solid('gold', 1)} d="M1.5 3 Q1.5 1.5 3 1.5 H14.5 L30.5 17.5 L17.5 30.5 L1.5 14.5 Z" />
    <circle cx={7} cy={7} r={2.25} {...solid('paper', 1)} stroke={c('gold', 'e')} />
  </>
)
const tagS = (
  <>
    <path {...solid('gold', 1)} d="M0.75 0.75 H7 L15.25 9 L9 15.25 L0.75 7 Z" />
    <circle cx={3.5} cy={3.5} r={1.1} fill={c('gold', 'e')} />
  </>
)

/** A taped carton. */
const carton = (p: Proj, b: readonly [number, number, number, number, number, number]) => {
  const [x0, y0, z0, x1, y1, z1] = b
  const [a, d] = [x0 + (x1 - x0) * 0.38, x0 + (x1 - x0) * 0.62]
  return (
    <>
      <Box p={p} b={b} hue="card" />
      <Face p={p} at={{ z: z1 }} points={rect(a, y0 + 0.2, d, y1)} fill={c('card', 3)} />
      <Face
        p={p}
        at={{ y: y1 }}
        points={rect(a, z1 - (z1 - z0) * 0.4, d, z1)}
        fill={c('card', 3)}
      />
    </>
  )
}
const pk = isoFit([0, 0, 0, 10, 10, 8.8])
const pks = isoFit([0, 0, 0, 10, 10, 9.6], 16)

/** Something becomes, or feeds, a rate table: the source above, an elbow arrow, the table. */
const feeds = (source: ReactNode) => (
  <>
    <Rates x={13.5} y={6.5} w={17} h={24} n={4} />
    {source}
    <path
      {...solid('orange')}
      strokeWidth={0.9}
      d="M5 17.5 H8.5 V22.75 H11.5 V19.5 L18 24.5 L11.5 29.5 V26.25 H5 Z"
    />
  </>
)
const feedsS = (source: ReactNode) => (
  <>
    <Rates x={6.5} y={2.5} w={9} h={13} n={3} />
    {source}
    <path fill={c('orange')} d="M2 9 H4 V11 H5.5 V9 L9.5 12 L5.5 15 V13 H2 Z" />
  </>
)

export const ICONS: IconDrawings = {
  'bid-outcome': {
    lg: () => (
      <>
        <g transform="translate(12.75 12) rotate(-45)">
          <R x={-1.75} y={4} w={3.5} h={18.5} r={1.5} hue="wood" />
          <R x={-7} y={-4.5} w={14} h={9} hue="wood" />
          <path d="M-6 -2 H6" stroke={c('wood', 1)} strokeWidth={2} />
          <R x={-9.5} y={-5.5} w={3.5} h={11} r={1} hue="wood" tone={3} />
          <R x={6} y={-5.5} w={3.5} h={11} r={1} hue="wood" tone={3} />
        </g>
        <R x={3.5} y={23.5} w={13} h={4} r={1} hue="wood" tone={1} />
        <R x={1.5} y={26.5} w={17} h={4} r={1} hue="wood" tone={3} />
      </>
    ),
    sm: () => (
      <>
        <path d="M7 7 L14 14" stroke={c('wood', 3)} strokeWidth={2.25} />
        <g transform="translate(6.25 6.25) rotate(-45)">
          <R x={-4.75} y={-2.75} w={9.5} h={5.5} r={0.5} hue="wood" />
          <rect x={-2} y={-2.25} width={4} height={4.5} fill={c('wood', 1)} />
        </g>
        <rect x={0} y={13} width={9} height={3} rx={0.5} fill={c('wood', 'e')} />
      </>
    ),
  },
  'job-cost-actuals': {
    lg: () => (
      <>
        <path
          {...solid('paper', 1)}
          d="M2.5 1.5 H22.5 V28 L19.17 30.5 L15.83 28 L12.5 30.5 L9.17 28 L5.83 30.5 L2.5 28 Z"
        />
        <Bars
          rows={[
            [6, 7, 7],
            [16, 7, 3.5],
            [6, 12, 7],
            [16, 12, 3.5],
            [6, 17, 6],
          ]}
        />
        <Coin x={21.75} y={21.25} r={8.75} />
      </>
    ),
    sm: () => (
      <>
        <path
          {...solid('paper', 1)}
          d="M1.5 0.5 H10.5 V14 L9 15.5 L7.5 14 L6 15.5 L4.5 14 L3 15.5 L1.5 14 Z"
        />
        <Bars
          rows={[
            [3, 3.5, 6],
            [3, 6.5, 4],
          ]}
        />
        <Coin x={11} y={10.25} r={4.25} />
      </>
    ),
  },
  'convert-detailed': {
    lg: () => (
      <>
        <Estimate x={1.5} y={8.5} w={9} h={14} n={1} />
        <Estimate x={17.5} y={1.5} w={13} h={29} n={6} />
        <Arrow from={[8, 16]} to={[20.5, 16]} w={3.5} head={6.5} />
      </>
    ),
    sm: () => (
      <>
        <Estimate x={0.5} y={4.5} w={5} h={7} n={1} />
        <Estimate x={8.5} y={0.5} w={7} h={15} n={4} />
        <Arrow from={[4, 8.5]} to={[10.75, 8.5]} w={2} head={3.5} />
      </>
    ),
  },
  'merge-estimate': {
    lg: () => (
      <>
        <Estimate x={1.5} y={1.5} w={11} h={13} n={2} />
        <Estimate x={1.5} y={17.5} w={11} h={13} n={2} />
        <Estimate x={18.5} y={4.5} w={12} h={23} n={4} />
        <Arrow from={[10, 9.25]} to={[20.5, 14.25]} w={2.75} head={5.5} />
        <Arrow from={[10, 24.75]} to={[20.5, 19.75]} w={2.75} head={5.5} />
      </>
    ),
    sm: () => (
      <>
        <Estimate x={0.5} y={0.5} w={6} h={5} n={1} />
        <Estimate x={0.5} y={10.5} w={6} h={5} n={1} />
        <Estimate x={9.5} y={2.5} w={6} h={11} n={2} />
        <Arrow from={[2, 8]} to={[11, 8]} w={2} head={3.5} />
      </>
    ),
  },
  'bid-items': {
    lg: () => (
      <>
        <R x={4.5} y={3.5} w={23} h={27} r={2} hue="wood" />
        <R x={7.5} y={7.5} w={17} h={20} hue="paper" tone={1} stroke={c('wood', 'e')} />
        <R x={10.5} y={1.5} w={11} h={6} r={1.5} hue="slate" />
        {[12.5, 17.5, 22.5].map((y) => (
          <g key={y}>
            <circle cx={11.5} cy={y} r={1.75} fill={c('blue', 3)} />
            <Bars rows={[[15, y, 7.5]]} />
          </g>
        ))}
      </>
    ),
    sm: () => (
      <>
        <R x={1.5} y={1.5} w={13} h={14} r={1} hue="wood" />
        <rect x={3} y={4} width={10} height={10} fill={c('paper', 1)} />
        <rect x={5} y={0} width={6} height={3} rx={0.5} fill={c('slate', 'e')} />
        {[6, 9, 12].map((y) => (
          <rect key={y} x={4} y={y - 1} width={2} height={2} fill={c('blue', 3)} />
        ))}
        <Bars
          t={1}
          rows={[
            [7, 6, 5],
            [7, 9, 5],
            [7, 12, 5],
          ]}
        />
      </>
    ),
  },
  packages: {
    lg: () => (
      <>
        {carton(pk, [0, 0, 0, 10, 10, 4.6])}
        {carton(pk, [1.8, 1.8, 4.6, 8.2, 8.2, 8.8])}
      </>
    ),
    sm: () => (
      <>
        <Box p={pks} b={[0, 0, 0, 10, 10, 5]} hue="card" />
        <Box p={pks} b={[1.8, 1.8, 5, 8.2, 8.2, 9.6]} hue="card" />
      </>
    ),
  },
  'new-package': {
    lg: () => (
      <>
        {carton(iso(13, 17.75, 1.15), [0, 0, -1, 10, 10, 6.5])}
        <Plus x={23.75} y={8.25} r={7.25} />
      </>
    ),
    sm: () => (
      <>
        <Box p={iso(6.75, 8.75, 0.6)} b={[0, 0, -1, 10, 10, 6.5]} hue="card" />
        <Plus x={11.75} y={4.25} r={4} />
      </>
    ),
  },
  'enter-bid': {
    lg: () => (
      <>
        <path {...solid('card', 3)} d="M1.5 14.5 L13.5 5.5 H18.5 L30.5 14.5 Z" />
        <Sheet x={5.5} y={1.5} w={21} h={22} />
        <Coin x={16} y={10} r={6} />
        <path
          {...solid('card', 1)}
          d="M1.5 14.5 L16 24.5 L30.5 14.5 V29 Q30.5 30.5 29 30.5 H3 Q1.5 30.5 1.5 29 Z"
        />
        <path
          d="M2.5 29.5 L12 21.75 M29.5 29.5 L20 21.75"
          stroke={c('card', 3)}
          strokeWidth={1.25}
        />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('card', 3)} d="M0.5 7.5 L3 5 H13 L15.5 7.5 Z" />
        <Sheet x={2.5} y={0.5} w={11} h={11} />
        <circle cx={8} cy={5} r={3} fill={c('gold')} />
        <path d="M8 3.5 V6.5" stroke={c('gold', 'e')} strokeWidth={1.25} />
        <path {...solid('card', 1)} d="M0.5 7.5 L8 12 L15.5 7.5 V15.5 H0.5 Z" />
      </>
    ),
  },
  vendors: {
    lg: () => (
      <>
        <R x={3.5} y={10.5} w={25} h={19} hue="plaster" tone={1} />
        <R x={6.5} y={17.5} w={11} h={8} hue="glass" tone={1} />
        <R x={20.5} y={17.5} w={6} h={12} hue="wood" />
        {[0, 1, 2, 3, 4].map((i) => (
          <path
            key={i}
            {...solid(i % 2 ? 'paper' : 'red', i % 2 ? 1 : 2)}
            stroke={c('red', 'e')}
            d={`M${4.5 + i * 4.6} 2.5 H${9.1 + i * 4.6} L${7.3 + i * 5.8} 11 A2.9 3.2 0 0 1 ${1.5 + i * 5.8} 11 Z`}
          />
        ))}
      </>
    ),
    sm: () => (
      <>
        <R x={1.5} y={6.5} w={13} h={8} hue="plaster" tone={1} />
        <rect x={3} y={9} width={5} height={4} fill={c('glass', 3)} />
        <rect x={10} y={9} width={3} height={6} fill={c('wood', 3)} />
        {[0, 1, 2, 3, 4].map((i) => (
          <path
            key={i}
            d={`M${0.5 + i * 3} 1.5 h3 v5 a1.5 1.5 0 0 1 -3 0 Z`}
            fill={i % 2 ? c('paper', 1) : c('red')}
          />
        ))}
        <path d="M0.5 6.5 V1.5 H15.5 V6.5" stroke={c('red', 'e')} />
      </>
    ),
  },
  'markup-templates': {
    lg: () => (
      <>
        <Sheet x={9.5} y={1.5} w={20} h={24} />
        <Sheet x={2.5} y={6.5} w={20} h={24} />
        <Percent x={12.5} y={18.5} k={1.3} color={c('blue', 3)} w={2.5} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={5.5} y={0.5} w={9} h={12} />
        <Sheet x={1.5} y={3.5} w={10} h={12} />
        <Percent x={6.5} y={9.5} k={0.72} color={c('blue', 3)} w={1.4} />
      </>
    ),
  },
  'reprice-indexes': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path d="M6.5 6 V25.5 H26.5" stroke={c('slate', 3)} strokeWidth={2} />
        <path
          d="M9 17.5 H26.5"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="3 2"
          strokeLinecap="butt"
        />
        <path
          {...solid('orange')}
          strokeWidth={0.9}
          d="M9 20.8 L14 13.6 L17.9 16.6 L21.6 10.9 L19.4 9.4 L27 5.5 L26.4 14 L24.1 12.5 L18.6 21 L14.6 17.9 L11.4 22.5 Z"
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path
          d="M3.5 3 V12.5 H13"
          stroke={c('slate', 3)}
          strokeLinejoin="miter"
          strokeLinecap="butt"
        />
        <path
          d="M5.5 10.25 L7.75 7.25 L9.5 8.75 L11.75 5.5"
          stroke={c('orange')}
          strokeWidth={1.75}
          strokeLinejoin="miter"
        />
        <path d="M13.5 2.5 L13.25 7.25 L9.25 4.5 Z" fill={c('orange')} />
      </>
    ),
  },
  'bond-tables': {
    lg: () => (
      <>
        <R x={1.5} y={2.5} w={29} h={22} r={1} hue="paper" tone={1} />
        <rect x={4} y={5} width={24} height={17} stroke={c('gold')} strokeWidth={1.5} />
        <Bars
          rows={[
            [7.5, 9.5, 17],
            [7.5, 14, 8],
            [7.5, 18, 8],
          ]}
        />
        <path {...solid('red')} d="M18.5 21 V30.5 L22 28 L25.5 30.5 V21 Z" />
        <circle cx={22} cy={18.5} r={5.5} {...solid('gold')} />
        <circle cx={22} cy={18.5} r={2.75} fill={c('gold', 0)} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={15} h={11} hue="paper" tone={1} />
        <Bars
          t={1}
          rows={[
            [3, 4.5, 10],
            [3, 7, 4],
            [3, 9.5, 4],
          ]}
        />
        <path d="M9 9 H13 V16 L11 14.25 L9 16 Z" fill={c('red')} />
        <circle cx={11} cy={8.75} r={2.75} {...solid('gold')} />
      </>
    ),
  },
  crews: {
    lg: () => (
      <>
        <Hat x={1} y={14} w={15} hue="slate" />
        <Hat x={16} y={14} w={15} hue="slate" />
        <Hat x={3.5} y={29.5} w={25} />
      </>
    ),
    sm: () => (
      <>
        <path d="M1 6 A3 3 0 0 1 7 6 Z M9 6 A3 3 0 0 1 15 6 Z" fill={c('slate', 3)} />
        <path d="M0 6 H7.5 V7.5 H0 Z M8.5 6 H16 V7.5 H8.5 Z" fill={c('slate', 'e')} />
        <Hat x={1.5} y={15.5} w={13} />
      </>
    ),
  },
  markups: {
    lg: () => (
      <>
        {tag}
        <Percent x={16.75} y={16.75} k={1.1} color={c('gold', 'e')} w={2.25} />
      </>
    ),
    sm: () => (
      <>
        {tagS}
        <Percent x={8.75} y={8.75} k={0.6} color={c('gold', 'e')} w={1.3} />
      </>
    ),
  },
  'rate-tables': {
    lg: () => <Rates x={1.5} y={2.5} w={29} h={27} n={4} />,
    sm: () => <Rates x={0.5} y={1.5} w={15} h={13} n={3} />,
  },
  reprice: {
    lg: () => (
      <>
        <path
          {...solid('gold', 1)}
          d="M1.5 6 Q1.5 4.5 3 4.5 H11.5 L22.75 15.75 L12.5 26 L1.5 15 Z"
        />
        <circle cx={5.75} cy={8.75} r={1.75} {...solid('paper', 1)} stroke={c('gold', 'e')} />
        <Dollar x={12} y={15.25} k={1.25} w={1.75} color={c('gold', 'e')} />
        <path
          {...solid('orange')}
          strokeWidth={0.9}
          d="M26.25 1.5 L30.75 8 H28 V24 H30.75 L26.25 30.5 L21.75 24 H24.5 V8 H21.75 Z"
        />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('gold', 1)} d="M0.5 2.5 H5.5 L10.75 7.75 L6 12.5 L0.5 7 Z" />
        <path d="M5.75 5.5 V9.5" stroke={c('gold', 'e')} strokeWidth={1.5} />
        <path
          fill={c('orange')}
          d="M13 0.5 L15.75 4.25 H14 V11.75 H15.75 L13 15.5 L10.25 11.75 H12 V4.25 H10.25 Z"
        />
      </>
    ),
  },
  'update-to-book': {
    lg: () => (
      <>
        <path
          {...solid('teal', 3)}
          d="M4.5 30.5 Q1.5 30.5 1.5 27 V8 Q1.5 4.5 5 4.5 H24.5 V30.5 Z"
        />
        <path
          {...solid('paper', 2)}
          d="M5.5 28.5 Q3.5 28.5 3.5 26.5 Q3.5 24.5 5.5 24.5 H24.5 V28.5 Z"
        />
        <path
          {...solid('teal')}
          d="M1.5 27 V8 Q1.5 4.5 5 4.5 H24.5 V24.5 H5 Q1.5 24.5 1.5 27.5 Z"
        />
        <path d="M5.5 5.5 V24" stroke={c('teal', 3)} strokeWidth={1.5} strokeLinecap="butt" />
        <Coin x={12.5} y={16} r={5} />
        <Arrow from={[30, 2]} to={[16.5, 12.5]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('paper', 2)} d="M1.5 14 V13 H12.5 V15.5 H3 Q1.5 15.5 1.5 14 Z" />
        <path {...solid('teal')} d="M1.5 14 V4 Q1.5 2.5 3 2.5 H12.5 V13 H3 Q1.5 13 1.5 14.5 Z" />
        <circle cx={5.5} cy={9.25} r={2.25} fill={c('gold', 1)} />
        <Arrow from={[15.25, 0.75]} to={[7.75, 7.5]} w={2.25} head={4.75} />
      </>
    ),
  },
  'rate-from-actuals': {
    lg: () => feeds(<Coin x={9} y={9} r={7.5} />),
    sm: () => feedsS(<Coin x={4.25} y={4.25} r={3.75} />),
  },
  'rate-from-estimates': {
    lg: () => feeds(<Estimate x={1.5} y={1.5} w={14} h={16} n={2} />),
    sm: () => feedsS(<Estimate x={0.5} y={0.5} w={7} h={8} n={2} />),
  },
  'new-benchmark': {
    lg: () => (
      <>
        <R x={2.5} y={3.5} w={7} h={26} hue="slate" />
        <R x={12.5} y={12.5} w={7} h={17} hue="slate" />
        <R x={22.5} y={21.5} w={7} h={8} hue="slate" />
        <path
          d="M1 18 H31"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
        <Plus x={23.75} y={8.25} r={7} />
      </>
    ),
    sm: () => (
      <>
        <path d="M1 1 H5 V15 H1 Z M6 9 H10 V15 H6 Z M11 12 H15 V15 H11 Z" fill={c('slate')} />
        <path d="M0 10.5 H16" stroke={c('blue', 3)} strokeLinecap="butt" />
        <Plus x={11.5} y={4.5} r={4} />
      </>
    ),
  },
  'price-links': {
    lg: () => (
      <>
        <path
          {...solid('gold', 1)}
          d="M12.5 14 Q12.5 12.5 14 12.5 H20.5 L30.5 22.5 L22.5 30.5 L12.5 20.5 Z"
        />
        <path d="M20.75 18.25 L25.5 23 M18 21 L22.75 25.75" stroke={c('gold', 3)} strokeWidth={2} />
        <g transform="translate(12 12) rotate(45)">
          <Stroke
            hue="blue"
            w={2}
            d="M-2.5 -2.5 H2.5 A2.5 2.5 0 0 1 2.5 2.5 H-2.5 A2.5 2.5 0 0 1 -2.5 -2.5 Z"
          />
        </g>
        <g transform="translate(6.5 6.5) rotate(45)" strokeLinecap="butt">
          <Stroke
            hue="slate"
            tone={3}
            w={2}
            d="M3 -2.5 H-2.5 A2.5 2.5 0 0 0 -2.5 2.5 H2.5 A2.5 2.5 0 0 0 5 0"
          />
        </g>
      </>
    ),
    sm: () => (
      <>
        <path {...solid('gold', 1)} d="M5.5 5.5 H10 L15.5 11 L11 15.5 L5.5 10 Z" />
        <path d="M9.75 8.75 L12 11" stroke={c('gold', 3)} strokeWidth={1.5} />
        <g transform="translate(4.6 4.6) rotate(45)">
          <rect
            x={-4}
            y={-2.25}
            width={8}
            height={4.5}
            rx={2.25}
            stroke={c('blue', 3)}
            strokeWidth={1.75}
          />
        </g>
      </>
    ),
  },
  'rate-lists': {
    lg: () => (
      <>
        <Sheet x={4.5} y={1.5} w={23} h={29} fold={7} />
        {[8.5, 16.5, 24.5].map((y) => (
          <circle key={y} cx={10.5} cy={y} r={2.75} {...solid('gold')} />
        ))}
        <Bars
          rows={[
            [15.5, 8.5, 3.5],
            [15.5, 16.5, 9],
            [15.5, 24.5, 9],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={2.5} y={0.5} w={11} h={15} fold={4} />
        {[4, 8, 12].map((y) => (
          <circle key={y} cx={5.5} cy={y} r={1.5} fill={c('gold', 3)} />
        ))}
        <Bars
          t={1}
          rows={[
            [8, 8, 4],
            [8, 12, 4],
          ]}
        />
      </>
    ),
  },
}
