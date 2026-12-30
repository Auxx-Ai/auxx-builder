import {
  ArcArrow,
  Bars,
  Check,
  c,
  Face,
  ghost,
  type IconDrawings,
  iso,
  Plus,
  type Proj,
  pts,
  R,
  rect,
  Sheet,
  solid,
  useSmall,
} from '../kit'
import { Assembly } from './11-estimator-estimate-a'
import { Estimate, Win } from './13-estimator-output-view'

/**
 * Estimator, Estimate tab (2 of 2): assemblies on the job, alternates, options and scenarios, and
 * the takeoff sources. Money is the cost book's gold coin; the takeoff is the green L-shaped room.
 */

const DOLLAR =
  'M2.5 -2.4 Q1.7 -3.4 0 -3.4 Q-2.3 -3.4 -2.3 -1.7 Q-2.3 -0.2 0 0 Q2.4 0.2 2.4 1.8 Q2.4 3.5 0 3.5 Q-1.8 3.5 -2.6 2.4 M0 -4.6 V4.7'

/** The dollar, `k` 1 as on the cost book's cover. */
const Dollar = ({
  x,
  y,
  k,
  color = c('gold', 'e'),
}: {
  x: number
  y: number
  k: number
  color?: string
}) => (
  <path
    transform={`translate(${x} ${y}) scale(${k})`}
    d={DOLLAR}
    stroke={color}
    strokeWidth={1.25}
  />
)

/** The cost book of the reference set, its spine at x and its top at y, `k` times its size. */
function Book({ x, y, k }: { x: number; y: number; k: number }) {
  const w = 1 / k
  return (
    <g transform={`translate(${x - 3.5 * k} ${y - 1.5 * k}) scale(${k})`} strokeWidth={w}>
      <path {...solid('teal', 3)} d="M6.5 30.5 Q3.5 30.5 3.5 27 V6 Q3.5 1.5 8 1.5 H28.5 V30.5 Z" />
      <path
        {...solid('paper', 2)}
        d="M7.5 28.5 Q5.5 28.5 5.5 26.5 Q5.5 24.5 7.5 24.5 H28.5 V28.5 Z"
      />
      <path {...solid('teal')} d="M3.5 27 V6 Q3.5 1.5 8 1.5 H28.5 V24.5 H7 Q3.5 24.5 3.5 27.5 Z" />
      <path d="M8 2.5 V24" stroke={c('teal', 3)} strokeWidth={1.5} strokeLinecap="butt" />
      <circle cx={18.5} cy={11.5} r={6} {...solid('gold', 1)} />
      <Dollar x={18.5} y={11.5} k={1} />
    </g>
  )
}

/** Two links of a chain, running up to the right through (x, y). */
function Chain({ x, y }: { x: number; y: number }) {
  const small = useSmall()
  const [w, h, o, a, b] = small ? [5.5, 3.5, 2, 2.75, 1] : [10, 6.5, 3.75, 4.5, 2.25]
  const link = (dx: number, stroke: string, strokeWidth: number) => (
    <rect
      x={dx - w / 2}
      y={-h / 2}
      width={w}
      height={h}
      rx={h / 2}
      stroke={stroke}
      strokeWidth={strokeWidth}
    />
  )
  return (
    <g transform={`translate(${x} ${y}) rotate(-45)`}>
      {link(-o, c('steel', 'e'), a)}
      {link(-o, c('steel', 1), b)}
      {link(o, c('steel', 'e'), a)}
      {link(o, c('steel', 1), b)}
    </g>
  )
}

/** The gabled house of the reference set's roof. */
function House({ p, fine }: { p: Proj; fine?: boolean }) {
  return (
    <>
      <Face p={p} at={{ y: 7 }} points={rect(0, 0, 8, 3.6)} {...solid('plaster')} />
      <Face
        p={p}
        at={{ x: 8 }}
        points={[
          [0.2, 0],
          [7, 0],
          [7, 3.6],
          [3.7, 7.6],
          [0.2, 3.6],
        ]}
        {...solid('plaster', 3)}
      />
      {fine && <Face p={p} at={{ x: 8 }} points={rect(2.4, 1.4, 4.9, 4.2)} fill={c('glass', 1)} />}
      <polygon
        {...solid('roof')}
        points={pts(p(-0.8, 7.8, 2.9), p(8.8, 7.8, 2.9), p(8.8, 3.7, 8.4), p(-0.8, 3.7, 8.4))}
      />
      <polygon
        {...solid('roof', 3)}
        points={pts(
          p(8.8, 7.8, 2.9),
          p(8.8, 3.7, 8.4),
          p(8.8, -0.4, 2.9),
          p(8.8, 0.4, 2.9),
          p(8.8, 3.7, 7.2),
          p(8.8, 7, 2.9),
        )}
      />
    </>
  )
}

export const ICONS: IconDrawings = {
  'takeoff-assembly': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={25} h={25} />
        <path
          d="M5 5 H15 V9 H23 V23 H5 Z"
          fill={c('green', 1)}
          stroke={c('green', 3)}
          strokeWidth={2}
        />
        <Assembly p={iso(21.2, 21.3, 0.92)} h={9} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={12} h={12} />
        <path d="M2.5 2.5 H7 V4.5 H10.5 V10.5 H2.5 Z" fill={c('green')} />
        <Assembly p={iso(10.25, 10.25, 0.5)} h={9} />
      </>
    ),
  },
  'quantity-calculator': {
    lg: () => (
      <>
        <R x={4.5} y={1.5} w={23} h={29} r={2} hue="device" />
        <R x={7.5} y={4.5} w={17} h={7} hue="green" tone={1} />
        <path d="M16.5 8 h5" stroke={c('green', 'e')} strokeWidth={2.5} strokeLinecap="butt" />
        {[8, 14, 20].flatMap((x) =>
          [15, 20, 25].map((y) => (
            <rect
              key={`${x}-${y}`}
              x={x}
              y={y}
              width={4}
              height={3}
              rx={0.5}
              fill={x === 20 && y === 25 ? c('blue') : c('paper', 1)}
            />
          )),
        )}
      </>
    ),
    sm: () => (
      <>
        <R x={2.5} y={0.5} w={11} h={15} r={1} hue="device" />
        <rect x={4} y={2} width={8} height={3} fill={c('green', 1)} />
        <path
          d="M4 7 h2 v2 h-2 Z M7 7 h2 v2 h-2 Z M10 7 h2 v2 h-2 Z M4 11 h2 v2 h-2 Z M7 11 h2 v2 h-2 Z"
          fill={c('paper', 1)}
        />
        <path d="M10 11 h2 v2 h-2 Z" fill={c('blue')} />
      </>
    ),
  },
  'rerun-assembly': {
    lg: () => (
      <>
        <ArcArrow cx={16} cy={16} r={12.5} a0={-40} a1={250} w={3.5} head={8} />
        <Assembly p={iso(16, 15.6, 0.75)} h={9} />
      </>
    ),
    sm: () => (
      <>
        <ArcArrow cx={8} cy={8} r={6.25} a0={-35} a1={255} w={1.75} head={4} />
        <Assembly p={iso(8, 8, 0.4)} h={9.5} />
      </>
    ),
  },
  'apply-takeoff-template': {
    lg: () => (
      <>
        <Sheet x={1.5} y={14.5} w={29} h={16} />
        <path
          d="M5 19 H9 V22 H13 V27 H5 Z"
          fill={c('green', 1)}
          stroke={c('green', 3)}
          strokeWidth={2}
        />
        <path {...solid('wood')} d="M19.5 8 H23.5 L25 18 H18 Z" />
        <circle cx={21.5} cy={6} r={4.5} {...solid('wood', 1)} />
        <R x={13.5} y={16.5} w={16} h={5} r={1} hue="wood" />
        <R x={14.5} y={21.5} w={14} h={3} hue="green" />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={7.5} w={15} h={8} />
        <path d="M2 9 h2 v2 h2 v3 h-4 Z" fill={c('green')} />
        <rect x={9.5} y={3} width={3} height={5} fill={c('wood', 3)} />
        <circle cx={11} cy={2.75} r={2.25} {...solid('wood')} />
        <R x={7.5} y={7.5} w={7} h={2} hue="wood" />
        <rect x={7} y={10} width={8} height={2} fill={c('green')} />
      </>
    ),
  },
  'new-alternate': {
    lg: () => (
      <>
        <path d="M5.5 5 V27" stroke={c('slate', 3)} strokeWidth={3} />
        <path d="M5.5 24 C6 17 9 13 16 12" stroke={c('blue')} strokeWidth={3} />
        <circle cx={5.5} cy={5} r={3.5} {...solid('slate', 1)} />
        <circle cx={5.5} cy={26} r={3.5} {...solid('blue')} />
        <circle cx={20.5} cy={12} r={9.75} {...solid('gold', 1)} />
        <Dollar x={20.5} y={12} k={1.55} />
      </>
    ),
    sm: () => (
      <>
        <path d="M2.5 2 V13" stroke={c('slate', 3)} strokeWidth={1.75} />
        <path d="M2.5 13 C2.5 9.5 4.5 8 7 7.5" stroke={c('blue')} strokeWidth={2} />
        <circle cx={2.5} cy={2.5} r={2} fill={c('slate', 3)} />
        <circle cx={2.5} cy={13.25} r={2.25} fill={c('blue')} />
        <circle cx={10.5} cy={6} r={4.75} {...solid('gold', 1)} />
        <Dollar x={10.5} y={6} k={0.7} />
      </>
    ),
  },
  'new-deduct': {
    lg: () => (
      <>
        <R x={1.5} y={2.5} w={29} h={17} r={1} hue="green" tone={1} />
        <rect x={4.5} y={5.5} width={23} height={11} stroke={c('green')} />
        <circle cx={16} cy={11} r={6} {...solid('green', 0)} />
        <Dollar x={16} y={11} k={0.95} color={c('green', 'e')} />
        <R x={13.5} y={22.5} w={17} h={7} r={1} hue="red" />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={15} h={8} hue="green" tone={1} />
        <circle cx={8} cy={5.5} r={2.5} fill={c('green', 3)} />
        <rect x={7} y={11} width={9} height={3} fill={c('red')} />
      </>
    ),
  },
  'new-option': {
    lg: () => (
      <>
        <R x={1.5} y={2.5} w={29} h={12} r={1.5} hue="green" tone={0} stroke={c('green', 3)} />
        <Check x={9} y={9} k={0.9} />
        <Bars t={3} color={c('green', 3)} rows={[[17, 8.5, 10]]} />
        <rect x={1.5} y={17.5} width={29} height={12} rx={1.5} {...ghost()} fill={c('paper', 1)} />
        <R x={6} y={20.5} w={6} h={6} hue="slate" tone={0} />
        <Bars t={3} color={c('slate')} rows={[[17, 23.5, 10]]} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={7} hue="green" tone={0} stroke={c('green', 3)} />
        <Check x={5} y={4} k={0.5} />
        <Bars t={1.5} color={c('green', 3)} rows={[[9, 4, 4.5]]} />
        <R x={0.5} y={9.5} w={15} h={6} hue="paper" tone={1} stroke={c('slate', 3)} />
        <rect x={3} y={11} width={3} height={3} fill={c('slate')} />
        <Bars t={1.5} color={c('slate')} rows={[[9, 12.5, 4.5]]} />
      </>
    ),
  },
  'new-scenario': {
    lg: () => (
      <>
        <Win x={1.5} y={1.5} w={27} h={26} />
        <Bars
          t={2}
          rows={[
            [5, 13, 20],
            [5, 21, 12],
          ]}
        />
        <circle cx={18} cy={13} r={3} {...solid('gold')} />
        <circle cx={9.5} cy={21} r={3} {...solid('gold')} />
        <Plus x={23} y={23} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <Win x={0.5} y={0.5} w={14} h={13} />
        <Bars
          rows={[
            [2, 6.5, 11],
            [2, 10.5, 5],
          ]}
        />
        <circle cx={9} cy={6.5} r={1.5} fill={c('gold', 3)} />
        <circle cx={4} cy={10.5} r={1.5} fill={c('gold', 3)} />
        <Plus x={11.5} y={11.5} r={4} />
      </>
    ),
  },
  'quote-from-design': {
    lg: () => (
      <>
        <Sheet x={9.5} y={1.5} w={21} h={27} />
        <circle cx={21.5} cy={9} r={5.25} {...solid('gold', 1)} />
        <Dollar x={21.5} y={9} k={0.85} />
        <Bars
          t={2}
          rows={[
            [23, 19, 5],
            [23, 23.5, 5],
          ]}
        />
        <House p={iso(11, 23, 1.08)} fine />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={5.5} y={0.5} w={10} h={14} />
        <circle cx={11} cy={4} r={2.25} fill={c('gold')} />
        <Bars
          t={1}
          rows={[
            [12, 9, 2],
            [12, 11.5, 2],
          ]}
        />
        <House p={iso(5.4, 11.5, 0.55)} />
      </>
    ),
  },
  'relink-book': {
    lg: () => (
      <>
        <Book x={1.5} y={1.5} k={0.86} />
        <Chain x={21.2} y={21.2} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('paper', 2)} d="M0.5 12 V11 H11.5 V13.5 H2 Q0.5 13.5 0.5 12 Z" />
        <path {...solid('teal')} d="M0.5 12 V2 Q0.5 0.5 2 0.5 H11.5 V11 H2 Q0.5 11 0.5 12.5 Z" />
        <circle cx={6} cy={4.5} r={2.5} fill={c('gold', 1)} />
        <path d="M6 3.25 V5.75" stroke={c('gold', 'e')} strokeWidth={1.25} />
        <Chain x={10.5} y={10.5} />
      </>
    ),
  },
  'save-template': {
    lg: () => (
      <>
        <Estimate x={1.5} y={1.5} w={21} h={27} />
        <path {...solid('blue', 3)} d="M13.5 13.5 H27.5 L30.5 16.5 V30.5 H13.5 Z" />
        <path d="M17 14 H26 V19 H17 Z" fill={c('slate', 1)} />
        <path d="M22 15 h2 v3 h-2 Z" fill={c('blue', 'e')} />
        <path d="M16 22 H28 V30 H16 Z" fill={c('paper', 1)} />
      </>
    ),
    sm: () => (
      <>
        <Estimate x={0.5} y={0.5} w={10} h={13} />
        <path {...solid('blue', 3)} d="M6.5 6.5 H14 L15.5 8 V15.5 H6.5 Z" />
        <path d="M8 7 h5 v2 h-5 Z" fill={c('slate', 1)} />
        <path d="M8 11 h6 v4 h-6 Z" fill={c('paper', 1)} />
      </>
    ),
  },
}
