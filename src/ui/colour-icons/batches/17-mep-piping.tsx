import {
  Arrow,
  Box,
  c,
  Cursor,
  Cyl,
  Face,
  ghost,
  type Hue,
  type IconDrawings,
  isoFit,
  type Pt,
  R,
  rect,
  solid,
  useSmall,
} from '../kit'

/** The direction of the model's x axis on the grid (to the lower right). */
export const ALONG = Math.hypot(1, 0.5)

/**
 * A round tube between two points of the grid, its far end (`to`) open towards the viewer. Draw it
 * upwards or to the lower right, so its light side is up and its shade below. `hole` is what shows
 * in the open end; without one the end is a plain cap.
 */
export function Tube({
  from,
  to,
  w,
  hue,
  hole = c('device', 3),
  wall,
}: {
  from: Pt
  to: Pt
  w: number
  hue: Hue
  hole?: string | null
  /** The thickness of the tube's wall in its open end. */
  wall?: number
}) {
  const small = useSmall()
  const len = Math.hypot(to[0] - from[0], to[1] - from[1])
  const turn = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI
  const up = Math.abs(turn + 90) < 1
  const h = w / 2
  const e = h * 0.52
  const t = wall ?? (small ? 1.1 : 1.6)
  const at = (o: number) => e * Math.sqrt(1 - (o / h) ** 2)
  const band = (a: number, b: number) => `M${len} ${a} H${-at(a)} L${-at(b)} ${b} H${len} Z`
  const body = `M${len} ${-h} H0 A${e} ${h} 0 0 0 0 ${h} H${len}`
  return (
    <g transform={`translate(${from[0]} ${from[1]}) rotate(${turn})`}>
      <path d={`${body} Z`} fill={c(hue, 2)} />
      {!up && <path d={band(-h, -h * 0.3)} fill={c(hue, 1)} />}
      <path d={band(h * 0.35, h)} fill={c(hue, 3)} />
      <path d={body} stroke={c(hue, 'e')} />
      <ellipse cx={len} rx={e} ry={h} {...solid(hue, 1)} />
      {hole && <ellipse cx={len} rx={e - t * 0.62} ry={h - t} fill={hole} />}
    </g>
  )
}

/** The bend between two tubes, as a thick curve. */
export function Bend({ d, w, hue }: { d: string; w: number; hue: Hue }) {
  return (
    <g strokeLinecap="butt">
      <path d={d} stroke={c(hue, 'e')} strokeWidth={w + 1} />
      <path d={d} stroke={c(hue, 2)} strokeWidth={w - 1} />
    </g>
  )
}

const pl = isoFit([0, 0, 0, 10, 10, 8])
const ps = isoFit([0, 0, 0, 10, 10, 9], 16)

/** A pipe through a slab, with the sleeve seated in it or pulled out over its open hole. */
function Sleeve({ out }: { out: boolean }) {
  const small = useSmall()
  const p = small ? ps : pl
  const [r, rs, t] = small ? [1.9, 3.5, 2.2] : [1.7, 3, 1.8]
  const [a, b] = out ? (small ? [6, 8.6] : [6, 8.6]) : [t, small ? 5 : 4.4]
  const hue = out ? 'red' : 'blue'
  const pipe = { p, x: 5, y: 5, r, hue: 'steel' } as const
  const [hx, hy] = p(5, 5, t)
  const rx = rs * Math.SQRT2 * p.s
  const [tx, ty] = p(5, 5, small ? 12 : 11.6)
  const rp = r * Math.SQRT2 * p.s
  return (
    <>
      <Cyl {...pipe} z0={-4} z1={0} />
      <Box p={p} b={[0, 0, 0, 10, 10, t]} hue="concrete" />
      {out && <ellipse cx={hx} cy={hy} rx={rx} ry={rx / 2} fill={c('device', 3)} />}
      {out && <Cyl {...pipe} z0={t} z1={a} />}
      <Cyl p={p} x={5} y={5} r={rs} z0={a} z1={b} hue={hue} />
      <Cyl {...pipe} z0={b} z1={small ? 12 : 11.6} />
      {!small && <ellipse cx={tx} cy={ty} rx={rp - 1.3} ry={rp / 2 - 0.7} fill={c('device', 3)} />}
    </>
  )
}

/** Pipes through one rectangular opening framed in blue. */
function Blockout() {
  const small = useSmall()
  const p = small ? ps : pl
  const t = small ? 1.8 : 2
  const r = small ? 1.3 : 1.2
  const top = small ? 9.5 : 9.8
  return (
    <>
      <Box p={p} b={[0, 0, 0, 10, 10, t]} hue="concrete" />
      <Face
        p={p}
        at={{ z: t }}
        points={small ? rect(0.9, 0.9, 9.1, 9.1) : rect(1, 1, 9, 9)}
        fill={c('blue')}
        stroke={small ? undefined : c('blue', 'e')}
      />
      <Face
        p={p}
        at={{ z: t }}
        points={small ? rect(2.4, 2.4, 7.6, 7.6) : rect(2.5, 2.5, 7.5, 7.5)}
        fill={c('device', 3)}
      />
      {(small
        ? ([
            [2, 6],
            [6, 2],
          ] as const)
        : ([
            [2.7, 5.4],
            [5.4, 2.7],
          ] as const)
      ).map(([x, y]) => {
        const [cx, cy] = p(x, y, top)
        const rx = r * Math.SQRT2 * p.s
        return (
          <g key={x}>
            <Cyl p={p} x={x} y={y} r={r} z0={t - 0.4} z1={top} hue="steel" />
            {!small && (
              <ellipse cx={cx} cy={cy} rx={rx - 1.1} ry={rx / 2 - 0.6} fill={c('device', 3)} />
            )}
          </g>
        )
      })}
    </>
  )
}

/** A level pipe seen from the side: light above, shade below. */
function Level({ x, y, w, h, hue }: { x: number; y: number; w: number; h: number; hue: Hue }) {
  return (
    <>
      <rect x={x} y={y} width={w} height={h} fill={c(hue, 2)} />
      <rect x={x} y={y} width={w} height={h * 0.35} fill={c(hue, 1)} />
      <rect x={x} y={y + h * 0.75} width={w} height={h * 0.25} fill={c(hue, 3)} />
      <rect x={x} y={y} width={w} height={h} stroke={c(hue, 'e')} />
    </>
  )
}

/** Connected runs as one shape: `d` stroked with the edge behind and a light line on it. */
function Run({ d, w, hue, light }: { d: string; w: number; hue: Hue; light?: string }) {
  const small = useSmall()
  const line = { strokeLinecap: 'butt', strokeLinejoin: 'round' } as const
  return (
    <g {...line}>
      <path d={d} stroke={c(hue, 'e')} strokeWidth={w + 1} strokeLinecap="square" />
      <path d={d} stroke={c(hue, 2)} strokeWidth={w - 1} strokeLinecap="square" />
      {light && <path d={light} stroke={c(hue, 1)} strokeWidth={small ? 1 : 1.75} />}
    </g>
  )
}

export const ICONS: IconDrawings = {
  'add-sleeves': { lg: () => <Sleeve out={false} />, sm: () => <Sleeve out={false} /> },
  'remove-sleeves': { lg: () => <Sleeve out />, sm: () => <Sleeve out /> },
  'add-blockout': { lg: () => <Blockout />, sm: () => <Blockout /> },
  'merge-pipes': {
    lg: () => (
      <>
        <Level x={1.5} y={17.5} w={11} h={10} hue="steel" />
        <Level x={19.5} y={17.5} w={11} h={10} hue="steel" />
        <Level x={12.5} y={15.5} w={7} h={14} hue="blue" />
        <Arrow from={[1.5, 7.5]} to={[14.5, 7.5]} w={4} head={7.5} />
        <Arrow from={[30.5, 7.5]} to={[17.5, 7.5]} w={4} head={7.5} />
      </>
    ),
    sm: () => (
      <>
        <Level x={0.5} y={9.5} w={5} h={4} hue="steel" />
        <Level x={10.5} y={9.5} w={5} h={4} hue="steel" />
        <R x={5.5} y={8.5} w={5} h={6} hue="blue" />
        <Arrow from={[0.5, 4]} to={[7.25, 4]} w={2} head={4} />
        <Arrow from={[15.5, 4]} to={[8.75, 4]} w={2} head={4} />
      </>
    ),
  },
  'select-system': {
    lg: () => (
      <>
        <Run
          hue="blue"
          w={5.5}
          d="M4.5 5.5 H27 M4.5 16.5 H15.5 M15.5 5.5 V27"
          light="M2.5 4.5 H29 M2.5 15.5 H13.5 M14.5 9 V28.5"
        />
        <R x={11.5} y={1.5} w={8} h={8} r={1} hue="blue" tone={3} />
        <R x={11.5} y={12.5} w={8} h={8} r={1} hue="blue" tone={3} />
        <Cursor x={20} y={13.5} />
      </>
    ),
    sm: () => (
      <>
        <Run hue="blue" w={3} d="M2 3 H14 M2 9 H7 M7 3 V14" />
        <rect x={5} y={1} width={4} height={4} fill={c('blue', 3)} />
        <rect x={5} y={7} width={4} height={4} fill={c('blue', 3)} />
        <Cursor x={9.75} y={6.5} />
      </>
    ),
  },
  'drop-raise-segment': {
    lg: () => (
      <>
        <path d="M11 5.5 H21" {...ghost()} strokeWidth={1.25} />
        <Run hue="steel" w={6} d="M5 5.5 H6.5 V26 H25.5 V5.5 H27" light="M2.5 4.5 H7" />
        <path d="M25 4.5 H29.5" stroke={c('steel', 1)} strokeWidth={1.75} strokeLinecap="butt" />
        <Level x={9.5} y={22.5} w={13} h={7} hue="blue" />
        <Arrow from={[16, 7.5]} to={[16, 20.5]} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        <Run hue="steel" w={3} d="M2.5 3 H3 V13 H13 V3 H13.5" />
        <R x={4.5} y={11.5} w={7} h={3} hue="blue" />
        <Arrow from={[8, 2]} to={[8, 10]} w={2} head={4} />
      </>
    ),
  },
}
