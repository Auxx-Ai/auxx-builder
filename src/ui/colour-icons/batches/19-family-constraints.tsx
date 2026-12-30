import type { ReactNode } from 'react'
import {
  ArcArrow,
  Arrow,
  Box,
  c,
  Cyl,
  Dim,
  Face,
  ghost,
  Grip,
  type Hue,
  iso,
  type IconDrawings,
  isoFit,
  Plus,
  type Proj,
  type Pt,
  pts,
  R,
  rect,
  solid,
  Stroke,
  useSmall,
} from '../kit'

/**
 * Family forms, constraints and edit sessions. A form is a slate solid with the profile it was
 * sketched from in magenta; what a verb takes hold of is blue, its motion orange. The constraint
 * family is one padlock between two walls: closed, open, or open and red.
 */

/** The L profile of the extrusion, its notch toward the viewer, where the arrow stands. */
const L: readonly Pt[] = [
  [0, 0],
  [10, 0],
  [10, 5],
  [5, 5],
  [5, 10],
  [0, 10],
]
const el = isoFit([0, 0, 0, 10, 10, 8.2])
const es = isoFit([0, 0, 0, 10, 10, 8], 16)

function Extrusion({ p, h, top }: { p: Proj; h: number; top: number }) {
  const small = useSmall()
  return (
    <g>
      <Face p={p} at={{ y: 5 }} points={rect(5, 0, 10, h)} {...solid('slate')} />
      <Face p={p} at={{ x: 5 }} points={rect(5, 0, 10, h)} {...solid('slate', 3)} />
      <Face p={p} at={{ y: 10 }} points={rect(0, 0, 5, h)} {...solid('slate')} />
      <Face p={p} at={{ x: 10 }} points={rect(0, 0, 5, h)} {...solid('slate', 3)} />
      <Face
        p={p}
        at={{ z: h }}
        points={L}
        fill={c('magenta', 1)}
        stroke={c('magenta')}
        strokeWidth={small ? 1.25 : 2}
      />
      <Arrow from={p(8, 8, 0)} to={p(8, 8, top)} w={small ? 2 : 3.5} head={small ? 4 : 7.5} />
    </g>
  )
}

/** An arrow round an upright axis: along an ellipse, so it lies flat in the picture. */
function OrbitArrow({
  cx,
  cy,
  rx,
  ry,
  a0,
  a1,
  w,
  head,
  reach,
}: {
  cx: number
  cy: number
  rx: number
  ry: number
  a0: number
  a1: number
  w: number
  head: number
  reach: number
}) {
  const small = useSmall()
  const at = (deg: number, k: number): Pt => {
    const [cos, sin] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
    return [cx + (rx + k) * cos, cy + (ry + k) * sin]
  }
  const dir = Math.sign(a1 - a0)
  const neck = a1 - dir * reach
  const steps = Array.from({ length: 13 }, (_, i) => a0 + ((neck - a0) * i) / 12)
  return (
    <polygon
      points={pts(
        ...steps.map((d) => at(d, w / 2)),
        at(neck, head / 2),
        at(a1, 0),
        at(neck, -head / 2),
        ...steps.reverse().map((d) => at(d, -w / 2)),
      )}
      fill={c('orange')}
      stroke={small ? undefined : c('orange', 'e')}
      strokeWidth={0.9}
    />
  )
}

const rl = iso(16, 24.2, 1)
const rs = iso(8, 12.2, 1)

/** A bent tube: along +x, round a bend, then toward the viewer along +y to its open end. */
const BEND_L = 'M6 7 L16 12 Q27 17.5 16 23 L11 25.5'
const BEND_S = 'M2.5 3.25 L8 6 Q13.5 8.75 8 11.5 L5.5 12.75'
function Tube({ d, w }: { d: string; w: number }) {
  const small = useSmall()
  const [x, y] = small ? [2.75, 3.4] : [6.3, 7.15]
  const k = w / 2 / Math.sqrt(5)
  const start = `M${x + k} ${y - 2 * k} L${x - k} ${y + 2 * k}`
  return (
    <g>
      <path
        d={d}
        stroke={c('slate', 'e')}
        strokeWidth={w + (small ? 1.75 : 2)}
        strokeLinecap="butt"
      />
      <path d={d} stroke={c('slate')} strokeWidth={w} strokeLinecap="butt" />
      {!small && (
        <path
          d={d}
          stroke={c('slate', 1)}
          strokeWidth={w * 0.4}
          strokeLinecap="butt"
          transform={`translate(${w * 0.1} ${-w * 0.19})`}
        />
      )}
      <path
        d={start}
        stroke={c('slate', 'e')}
        strokeWidth={small ? 0.9 : 1}
        strokeLinecap="square"
      />
    </g>
  )
}
/** A circle of radius `r` (grid units) in the plane square to y, at the grid point (x, y). */
const disc = (x: number, y: number, r: number, side: 1 | -1 = 1) =>
  pts(
    ...Array.from({ length: 28 }, (_, i): Pt => {
      const a = (i * Math.PI) / 14
      return [x + r * Math.cos(a), y + side * 0.5 * r * Math.cos(a) - r * Math.sin(a)]
    }),
  )

const bl = isoFit([0, 0, 0, 10, 10, 8.2])
const bs = isoFit([0, 0, 0, 10, 10, 8.2], 16)
/** A square base rising into a round top. */
function Blend({ p, z, r }: { p: Proj; z: number; r: number }) {
  const small = useSmall()
  const [cx, cy] = p(5, 5, z)
  const rx = r * Math.SQRT2 * p.s
  const at = (deg: number): Pt => [
    cx + rx * Math.cos((deg * Math.PI) / 180),
    cy + (rx / 2) * Math.sin((deg * Math.PI) / 180),
  ]
  const [left, near, right] = [p(0, 10, 0), p(10, 10, 0), p(10, 0, 0)]
  const w = small ? 1.25 : 2
  return (
    <g>
      <polygon points={pts(left, near, at(90), at(135), at(190))} fill={c('slate')} />
      <polygon points={pts(near, right, at(-10), at(45), at(90))} fill={c('slate', 3)} />
      <polygon points={pts(left, near, right, at(-10), at(90), at(190))} stroke={c('slate', 'e')} />
      {!small && <polyline points={pts(near, at(90))} stroke={c('slate', 0)} strokeWidth={0.9} />}
      <polyline points={pts(left, near, right)} stroke={c('magenta')} strokeWidth={w} />
      <ellipse
        cx={cx}
        cy={cy}
        rx={rx}
        ry={rx / 2}
        fill={c('magenta', 1)}
        stroke={c('magenta')}
        strokeWidth={w}
      />
    </g>
  )
}

const vl = isoFit([0, 0, 0, 10, 10, 8.5])
const vs = isoFit([0, 0, 0, 10, 10, 8.5], 16)
/** A block with a square hole cut down into it, its rim the sketched profile. */
function Hole({ p, h, a, b }: { p: Proj; h: number; a: number; b: number }) {
  const small = useSmall()
  const [back, left, near, right] = [p(a, a, h), p(a, b, h), p(b, b, h), p(b, a, h)]
  return (
    <g>
      <Box p={p} b={[0, 0, 0, 10, 10, h]} hue="slate" />
      <polygon points={pts(back, left, near)} fill={c('device', 3)} />
      <polygon points={pts(back, right, near)} fill={c('device')} />
      <polygon
        points={pts(back, left, near, right)}
        stroke={c('magenta')}
        strokeWidth={small ? 1.25 : 2}
      />
    </g>
  )
}

const fl = isoFit([0, 0, 0, 10, 10, 10])
const fs = isoFit([0, 0, 0, 10, 10, 10], 16)

/** The view commands' little model. */
const Model = ({ k }: { k: number }) => {
  const small = useSmall()
  const mid = small ? 8 : 16
  const p = iso(mid, mid, k)
  return <Box p={p} b={[-4, -4, -3.5, 4, 4, 3.5]} hue="slate" />
}

/** A padlock, its body centred on x; open, the shackle swings clear on the left leg. */
function Lock({
  x,
  y,
  w,
  hue = 'blue',
  open,
}: {
  x: number
  y: number
  w: number
  hue?: Hue
  open?: boolean
}) {
  const small = useSmall()
  const h = w * 0.8
  const r = w * 0.3
  const t = small ? 1.75 : 2.5
  const leg = small ? 2 : 3.5
  const lift = small ? 1.5 : 3
  const d = open
    ? `M${x + r} ${y + 1} V${y - leg - lift + r} a${r} ${r} 0 0 1 ${2 * r} 0 v${small ? 1.25 : 2.5}`
    : `M${x - r} ${y + 1} V${y - leg + r * 0.4} a${r} ${r} 0 0 1 ${2 * r} 0 V${y + 1}`
  return (
    <g>
      {small ? (
        <path d={d} stroke={c('slate', 'e')} strokeWidth={t} strokeLinecap="butt" />
      ) : (
        <Stroke d={d} hue="slate" tone={2} w={t} />
      )}
      <R x={x - w / 2} y={y} w={w} h={h} r={small ? 0.75 : 1.5} hue={hue} tone={small ? 3 : 2} />
      <path
        d={`M${x} ${y + h * 0.35} V${y + h * 0.65}`}
        stroke={c('paper', 1)}
        strokeWidth={small ? 1.25 : 2.5}
      />
    </g>
  )
}
/** The two items a constraint holds, and the line between them (left out once let go). */
function Held({ children, line = true }: { children: ReactNode; line?: boolean }) {
  const small = useSmall()
  return (
    <g>
      {small ? (
        <>
          <R x={0.5} y={2.5} w={2} h={13} hue="slate" />
          <R x={13.5} y={2.5} w={2} h={13} hue="slate" />
          {line && (
            <path d="M3 11.5 H13" stroke={c('blue', 3)} strokeWidth={1.5} strokeLinecap="butt" />
          )}
        </>
      ) : (
        <>
          <R x={1.5} y={4.5} w={5} h={26} hue="slate" tone={1} />
          <R x={25.5} y={4.5} w={5} h={26} hue="slate" tone={1} />
          {line && (
            <path d="M7 22.5 H25" stroke={c('blue', 3)} strokeWidth={2} strokeLinecap="butt" />
          )}
        </>
      )}
      {children}
    </g>
  )
}

const al = isoFit([-5, -1, 0, 8.4, 8, 8.6])
const as = isoFit([-5, -0.5, 0, 7.4, 7.5, 7.5], 16)
const cl = isoFit([0, 0, 0, 13, 8, 7])
const cs = isoFit([0, 0, 0, 13, 7.5, 7], 16)
const pl = iso(16, 13.5, 1.45)
const ps = iso(8, 7.25, 0.75)
const gl = iso(18, 12, 1)
const gs = iso(9, 6, 1)

export const ICONS: IconDrawings = {
  'add-extrusion': {
    lg: () => <Extrusion p={el} h={8} top={12} />,
    sm: () => <Extrusion p={es} h={8} top={12.5} />,
  },
  'add-revolve': {
    lg: () => (
      <>
        <Cyl p={rl} x={0} y={0} r={8} z0={-1} z1={3.5} hue="slate" />
        <Cyl p={rl} x={0} y={0} r={3.4} z0={3.5} z1={16} hue="slate" />
        <Cyl p={rl} x={0} y={0} r={6.6} z0={14.5} z1={18.5} hue="slate" />
        <OrbitArrow
          cx={16}
          cy={13.2}
          rx={12.4}
          ry={4.6}
          a0={165}
          a1={5}
          w={3}
          head={8}
          reach={34}
        />
      </>
    ),
    sm: () => (
      <>
        <Cyl p={rs} x={0} y={0} r={4.4} z0={-0.6} z1={1.5} hue="slate" />
        <Cyl p={rs} x={0} y={0} r={1.8} z0={1.5} z1={8} hue="slate" />
        <Cyl p={rs} x={0} y={0} r={3.4} z0={7} z1={9.4} hue="slate" />
        <OrbitArrow
          cx={8}
          cy={6.4}
          rx={6.4}
          ry={2.4}
          a0={170}
          a1={0}
          w={1.75}
          head={4.5}
          reach={36}
        />
      </>
    ),
  },
  'add-sweep': {
    lg: () => (
      <>
        <Tube d={BEND_L} w={9} />
        <polygon
          points={disc(10, 26, 4.6)}
          fill={c('magenta', 1)}
          stroke={c('magenta')}
          strokeWidth={2}
        />
      </>
    ),
    sm: () => (
      <>
        <Tube d={BEND_S} w={3.75} />
        <polygon
          points={disc(5, 13, 2.3)}
          fill={c('magenta', 1)}
          stroke={c('magenta')}
          strokeWidth={1.25}
        />
      </>
    ),
  },
  'edit-path': {
    lg: () => (
      <>
        <Tube d={BEND_L} w={9} />
        <polygon points={disc(10, 26, 4.4)} {...solid('slate', 1)} />
        <path d="M9 8.5 L16 12 Q27 17.5 16 23 L10 26" stroke={c('magenta')} strokeWidth={2.75} />
        <Grip x={9} y={8.5} r={2.5} />
        <Grip x={21.5} y={17.5} r={2.5} />
        <Grip x={10} y={26} r={2.5} />
      </>
    ),
    sm: () => (
      <>
        <Tube d={BEND_S} w={3.75} />
        <path d={BEND_S} stroke={c('magenta')} strokeWidth={1.5} />
        <Grip x={2.5} y={3.25} r={1.5} />
        <Grip x={10.75} y={8.75} r={1.5} />
        <Grip x={5.5} y={12.75} r={1.5} />
      </>
    ),
  },
  'add-blend': {
    lg: () => <Blend p={bl} z={7} r={2.7} />,
    sm: () => <Blend p={bs} z={7} r={2.5} />,
  },
  'add-void': {
    lg: () => <Hole p={vl} h={8.5} a={2.2} b={7.8} />,
    sm: () => <Hole p={vs} h={8.5} a={2} b={8} />,
  },
  'extrude-face': {
    lg: () => (
      <>
        <Box p={fl} b={[0, 0, 0, 10, 10, 4]} hue="slate" top="blue" />
        <Face
          p={fl}
          at={{ z: 4 }}
          points={rect(0, 0, 10, 10)}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
        <path
          d={`M${pts(fl(0, 10, 4), fl(0, 10, 8), fl(0, 0, 8), fl(10, 0, 8), fl(10, 0, 4))}`}
          {...ghost()}
        />
        <Arrow from={fl(5, 5, 4)} to={fl(5, 5, 14)} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        <Box p={fs} b={[0, 0, 0, 10, 10, 4]} hue="slate" />
        <Face
          p={fs}
          at={{ z: 4 }}
          points={rect(0, 0, 10, 10)}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.25}
        />
        <Arrow from={fs(5, 5, 4)} to={fs(5, 5, 14)} w={2.25} head={4.5} />
      </>
    ),
  },
  'family-connector': {
    lg: () => (
      <>
        <Box p={cl} b={[0, 0, 0, 8, 8, 8]} hue="slate" />
        <polygon
          points={disc(...cl(8, 4, 4), 4.6, -1)}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
        <Arrow from={cl(8, 4, 4)} to={cl(14.6, 4, 4)} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        <Box p={cs} b={[0, 0, 0, 7.5, 7.5, 7.5]} hue="slate" />
        <polygon
          points={disc(...cs(7.5, 3.75, 3.75), 2.3, -1)}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.25}
        />
        <Arrow from={cs(7.5, 3.75, 3.75)} to={cs(14.6, 3.75, 3.75)} w={2} head={4} />
      </>
    ),
  },
  'add-frame': {
    lg: () => (
      <>
        <Face
          p={pl}
          at={{ z: -1.2 }}
          points={rect(0, 0, 10, 10)}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        {[10 / 3, 20 / 3].map((t) => (
          <path
            key={t}
            d={`M${pts(pl(t, 0, -1.2), pl(t, 10, -1.2))} M${pts(pl(0, t, -1.2), pl(10, t, -1.2))}`}
            stroke={c('blue')}
          />
        ))}
        <Arrow from={pl(5, 5, -1.2)} to={pl(5, 5, 9)} hue="blue" w={2.5} head={6.5} />
        <Plus x={25.5} y={6.5} r={5} />
      </>
    ),
    sm: () => (
      <>
        <Face
          p={ps}
          at={{ z: 0 }}
          points={rect(0, 0, 10, 10)}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
        />
        <Arrow from={ps(5, 5, 0)} to={ps(5, 5, 12.5)} hue="blue" w={1.5} head={4} />
        <Plus x={13} y={3} r={2.75} />
      </>
    ),
  },
  'attach-plane': {
    lg: () => (
      <>
        <Face
          p={al}
          at={{ x: -5 }}
          points={rect(-1, -1, 8, 8.6)}
          fill={c('green', 1)}
          stroke={c('green', 3)}
          strokeWidth={1.75}
        />
        <Box p={al} b={[2, 0.4, 0, 8.4, 6.6, 5.6]} hue="slate" />
        <Arrow from={al(4.5, 3.5, 5)} to={al(-4.6, 3.5, 5)} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        <Face
          p={as}
          at={{ x: -5 }}
          points={rect(-0.5, -0.5, 7.5, 8)}
          fill={c('green', 1)}
          stroke={c('green', 3)}
          strokeWidth={1.25}
        />
        <Box p={as} b={[1.5, 0.4, 0, 7.4, 6.6, 5]} hue="slate" />
        <Arrow from={as(4.5, 3.5, 5)} to={as(-4.6, 3.5, 5)} w={2} head={4} />
      </>
    ),
  },
  'fit-view': {
    lg: () => (
      <>
        <Model k={1.25} />
        <path
          d="M2.5 9.5 V2.5 H9.5 M22.5 2.5 H29.5 V9.5 M29.5 22.5 V29.5 H22.5 M9.5 29.5 H2.5 V22.5"
          stroke={c('blue', 3)}
          strokeWidth={3}
        />
      </>
    ),
    sm: () => (
      <>
        <Model k={0.62} />
        <path
          d="M1.5 5 V1.5 H5 M11 1.5 H14.5 V5 M14.5 11 V14.5 H11 M5 14.5 H1.5 V11"
          stroke={c('blue', 3)}
          strokeWidth={1.75}
        />
      </>
    ),
  },
  'reset-view': {
    lg: () => (
      <>
        <Model k={0.95} />
        <ArcArrow cx={17} cy={17} r={12} a0={35} a1={-220} w={3.5} head={9} />
      </>
    ),
    sm: () => (
      <>
        <Model k={0.42} />
        <ArcArrow cx={8} cy={8} r={6.25} a0={35} a1={-215} w={1.75} head={4.5} />
      </>
    ),
  },
  'finish-and-place': {
    lg: () => (
      <>
        <Face p={gl} at={{ z: -7.6 }} points={rect(-1, -1, 11.5, 11.5)} {...solid('slate', 1)} />
        <Box p={gl} b={[1.2, 1.2, -7.6, 9.2, 9.2, 0]} hue="wood" />
        <Stroke hue="green" w={4} d="M3.5 9.5 L9 15 L19.5 3.5" />
      </>
    ),
    sm: () => (
      <>
        <Box p={gs} b={[0, 0, -3.5, 5.8, 5.8, 0.4]} hue="wood" />
        <path d="M1.5 5 L4.5 8 L10 1.75" stroke={c('green')} strokeWidth={2.5} />
      </>
    ),
  },
  'cancel-edit': {
    lg: () => <Stroke hue="red" w={6} d="M5.5 5.5 L26.5 26.5 M26.5 5.5 L5.5 26.5" />,
    sm: () => <Stroke hue="red" w={3} d="M2.5 2.5 L13.5 13.5 M13.5 2.5 L2.5 13.5" />,
  },
  'detail-family-flex': {
    lg: () => (
      <>
        <rect x={15.5} y={13.5} width={13} height={16} {...ghost()} />
        <R x={3.5} y={13.5} w={13} h={16} hue="slate" tone={1} />
        <path d="M3.5 3.5 V11.5 M28.5 3.5 V11.5" stroke={c('blue', 3)} strokeWidth={1.25} />
        <Dim a={[3.5, 5.5]} b={[28.5, 5.5]} />
        <Arrow from={[16.5, 21.5]} to={[27.5, 21.5]} w={4} head={7} />
        <Arrow from={[17, 21.5]} to={[4.5, 21.5]} w={4} head={7} />
        <path d="M14 21.5 H20" stroke={c('orange')} strokeWidth={3.1} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <path d="M9 6.5 H14.5 V14.5 H9" {...ghost()} />
        <R x={0.5} y={6.5} w={8} h={8} hue="slate" tone={1} />
        <Dim a={[1.75, 2.5]} b={[14.25, 2.5]} />
        <Arrow from={[8, 10.5]} to={[14, 10.5]} />
        <Arrow from={[9, 10.5]} to={[3, 10.5]} />
      </>
    ),
  },
  constrain: {
    lg: () => (
      <Held>
        <Lock x={16} y={15.5} w={14} />
      </Held>
    ),
    sm: () => (
      <Held>
        <Lock x={8} y={8.5} w={7} />
      </Held>
    ),
  },
  release: {
    lg: () => (
      <Held>
        <Lock x={12.75} y={18.5} w={10.5} open />
      </Held>
    ),
    sm: () => (
      <Held>
        <Lock x={6.5} y={9.5} w={5.5} open />
      </Held>
    ),
  },
  'release-constraints': {
    lg: () => (
      <Held line={false}>
        <Lock x={12.75} y={18.5} w={10.5} hue="red" open />
      </Held>
    ),
    sm: () => (
      <Held line={false}>
        <Lock x={6.5} y={9.5} w={5.5} hue="red" open />
      </Held>
    ),
  },
  'constrain-to-gridlines': {
    lg: () => (
      <>
        <path
          d="M13.5 7 V30.5 M7 13.5 H30.5"
          stroke={c('blue', 3)}
          strokeWidth={1.75}
          strokeDasharray="5 2 1.5 2"
          strokeLinecap="butt"
        />
        <circle
          cx={13.5}
          cy={4.25}
          r={2.75}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <circle
          cx={4.25}
          cy={13.5}
          r={2.75}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <R x={9.5} y={9.5} w={8} h={8} hue="concrete" />
        <Lock x={24} y={20.5} w={12} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M5 0.5 V15 M0.5 5 H15"
          stroke={c('blue', 3)}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
        <R x={2.5} y={2.5} w={5} h={5} hue="concrete" />
        <Lock x={11.5} y={10} w={7} />
      </>
    ),
  },
}
