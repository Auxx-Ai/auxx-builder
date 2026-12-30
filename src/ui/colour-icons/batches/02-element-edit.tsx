import {
  ArcArrow,
  Arrow,
  Bars,
  Box,
  c,
  Face,
  ghost,
  Grip,
  type IconDrawings,
  isoFit,
  Path3,
  type Proj,
  type Pt,
  pts,
  R,
  rect,
  Sheet,
  solid,
  useSmall,
} from '../kit'

/**
 * Editing one element. What is edited stays a solid; its sketch is magenta, the part the command
 * makes or selects is blue. Attaching, flipping and moving between hosts are flat elevations and
 * plans, so the arrow and the gap are what is seen first.
 */

const made = { ...solid('blue', 1), stroke: c('blue', 3) }
const Made = (props: { x: number; y: number; w: number; h: number; r?: number }) => (
  <R {...props} hue="blue" tone={1} stroke={c('blue', 3)} />
)

/** An orange arrow with a head on each end, along x (or y) and centred on (x, y). */
function Both({ x, y, l, up }: { x: number; y: number; l: number; up?: boolean }) {
  const small = useSmall()
  const [w, h, hw] = small ? [1, 3.5, 2.5] : [1.75, 6, 4.25]
  const e = l / 2
  return (
    <path
      transform={`translate(${x} ${y})${up ? ' rotate(90)' : ''}`}
      d={`M${-e} 0 L${h - e} ${-hw} V${-w} H${e - h} V${-hw} L${e} 0 L${e - h} ${hw} V${w} H${h - e} V${hw} Z`}
      fill={c('orange')}
      stroke={small ? undefined : c('orange', 'e')}
      strokeWidth={0.9}
    />
  )
}

/* ------------------------------------------------------------------ solids */

/** A wall-like prism: a counter-clockwise [x, z] profile from y = 0 to y = w. */
function Prism({ p, w, profile }: { p: Proj; w: number; profile: readonly Pt[] }) {
  return (
    <g>
      {profile.map(([x0, z0], i) => {
        const [x1, z1] = profile[(i + 1) % profile.length]!
        const [nx, nz] = [z1 - z0, x0 - x1]
        if (nx + nz <= 0) return null
        return (
          <polygon
            key={`${x0} ${z0}`}
            {...solid('plaster', nx > nz ? 3 : 1)}
            points={pts(p(x0, 0, z0), p(x1, 0, z1), p(x1, w, z1), p(x0, w, z0))}
          />
        )
      })}
      <Face p={p} at={{ y: w }} points={profile} {...solid('plaster')} />
    </g>
  )
}
const PROFILE: readonly Pt[] = [
  [0, 0],
  [3, 0],
  [3, 3.6],
  [7, 3.6],
  [7, 0],
  [10, 0],
  [10, 5],
  [5, 9],
  [0, 5],
]
const pl = isoFit([0, 0, 0, 10, 2.6, 7.5])
const ps = isoFit([0, 0, 0, 10, 2.6, 7.5], 16)

const ml = isoFit([0, 0, 0, 10, 2, 8])
const ms = isoFit([0, 0, 0, 10, 2.4, 8], 16)
/** A stud wall; the stud being edited is blue. */
function Frame({
  p,
  w,
  studs,
  t,
  plate,
}: {
  p: Proj
  w: number
  studs: readonly number[]
  t: number
  plate: number
}) {
  return (
    <>
      <Box p={p} b={[0, 0, 0, 10, w, plate]} hue="wood" />
      {studs.map((x, i) => (
        <Box
          key={x}
          p={p}
          b={[x, 0, plate, x + t, w, 8 - plate]}
          hue={i === studs.length - 2 ? 'blue' : 'wood'}
          shine={false}
        />
      ))}
      <Box p={p} b={[0, 0, 8 - plate, 10, w, 8]} hue="wood" />
    </>
  )
}

const jl = isoFit([0, 0, 0, 10, 10, 7])
const js = isoFit([0, 0, 0, 10, 10, 7], 16)
/** Two walls meeting at the far corner, their joint picked out in blue. */
function Joint({ p, t, fine }: { p: Proj; t: number; fine: boolean }) {
  const h = 7
  const top: readonly Pt[] = [
    [0, 0],
    [10, 0],
    [10, t],
    [t, t],
    [t, 10],
    [0, 10],
  ]
  return (
    <g>
      <Face p={p} at={{ x: t }} points={rect(t, 0, 10, h)} {...solid('brick', 3)} />
      <Face p={p} at={{ y: t }} points={rect(t, 0, 10, h)} {...solid('brick', 2)} />
      <Face p={p} at={{ x: 10 }} points={rect(0, 0, t, h)} {...solid('brick', 3)} />
      <Face p={p} at={{ y: 10 }} points={rect(0, 0, t, h)} {...solid('brick', 2)} />
      <Face p={p} at={{ z: h }} points={top} {...solid('brick', 1)} />
      <Face
        p={p}
        at={{ z: h }}
        points={rect(0, 0, t, t)}
        fill={c('blue', 0)}
        stroke={c('blue', 3)}
        strokeWidth={fine ? 2 : 1.25}
      />
      <Path3
        p={p}
        v={[
          [0, 0, h],
          [t, t, h],
        ]}
        stroke={c('blue', 3)}
        strokeWidth={fine ? 2 : 1.25}
      />
      <Path3
        p={p}
        v={[
          [t, t, h],
          [t, t, 0],
        ]}
        stroke={c('blue', 3)}
        strokeWidth={fine ? 2 : 1.25}
      />
    </g>
  )
}

const hl = isoFit([0, 0, 0, 10, 10, 4.6], 32, 3)
const hs = isoFit([0, 0, 0, 10, 10, 5], 16, 1.5)
/** A slab whose middle point is pushed down, its shape points as grips. */
function Shaped({ p, h, r }: { p: Proj; h: number; r: number }) {
  const [far, right, near, left] = [p(0, 0, h), p(10, 0, h), p(10, 10, h), p(0, 10, h)]
  const low = p(5, 5, 3.4)
  return (
    <g>
      <Box p={p} b={[0, 0, 0, 10, 10, h]} hue="concrete" shine={false} />
      <polygon {...solid('concrete', 3)} points={pts(left, far, low)} />
      <polygon {...solid('concrete', 2)} points={pts(far, right, low)} />
      <polygon {...solid('concrete', 1)} points={pts(left, near, low)} />
      <polygon {...solid('concrete', 0)} points={pts(near, right, low)} />
      {[far, left, right, low].map(([x, y]) => (
        <Grip key={`${x} ${y}`} x={x} y={y} r={r} />
      ))}
    </g>
  )
}

const kl = isoFit([0, 0, 0, 10, 10, 4], 32, 2)
const ks = isoFit([0, 0, 0, 10, 10, 4.4], 16, 1)
const ELL: readonly Pt[] = [
  [0, 0],
  [10, 0],
  [10, 5],
  [5, 5],
  [5, 10],
  [0, 10],
]
/** An L-shaped floor with its sketch over the edge. */
function Sketched({ p, h, w, fine }: { p: Proj; h: number; w: number; fine: boolean }) {
  return (
    <g>
      <Face p={p} at={{ x: 5 }} points={rect(5, 0, 10, h)} {...solid('concrete', 3)} />
      <Face p={p} at={{ y: 5 }} points={rect(5, 0, 10, h)} {...solid('concrete', 2)} />
      <Face p={p} at={{ x: 10 }} points={rect(0, 0, 5, h)} {...solid('concrete', 3)} />
      <Face p={p} at={{ y: 10 }} points={rect(0, 0, 5, h)} {...solid('concrete', 2)} />
      <Face p={p} at={{ z: h }} points={ELL} fill={c('tile', 1)} />
      {fine && (
        <>
          <Path3
            p={p}
            v={[
              [0, 5, h],
              [5, 5, h],
              [5, 0, h],
            ]}
            stroke={c('tile', 3)}
            strokeWidth={0.8}
          />
        </>
      )}
      <Face p={p} at={{ z: h }} points={ELL} stroke={c('magenta')} strokeWidth={w} />
    </g>
  )
}

const ol = isoFit([0, 0, 0, 10, 2.2, 8])
const os = isoFit([0, 0, 0, 10, 2.2, 8.2], 16)
/** A wall with a see-through opening, its new edge in blue. */
function Opening({
  p,
  t,
  h,
  hole,
  w,
}: {
  p: Proj
  t: number
  h: number
  hole: readonly [number, number, number, number]
  w: number
}) {
  const [x0, z0, x1, z1] = hole
  const front = pts(p(0, t, 0), p(10, t, 0), p(10, t, h), p(0, t, h))
  const cut = pts(p(x0, t, z0), p(x1, t, z0), p(x1, t, z1), p(x0, t, z1))
  return (
    <g>
      <Face p={p} at={{ x: x0 }} points={rect(0, z0, t, z1)} fill={c('brick', 3)} />
      <Face p={p} at={{ z: z0 }} points={rect(x0, 0, x1, t)} fill={c('brick', 0)} />
      <path fillRule="evenodd" fill={c('brick', 2)} d={`M${front} Z M${cut} Z`} />
      <Face p={p} at={{ z: h }} points={rect(0, 0, 10, t)} {...solid('brick', 1)} />
      <Face p={p} at={{ x: 10 }} points={rect(0, 0, t, h)} {...solid('brick', 3)} />
      <polygon stroke={c('brick', 'e')} points={front} />
      <polygon stroke={c('blue', 3)} strokeWidth={w} points={cut} />
    </g>
  )
}

const rl = isoFit([0, 0, 0, 8.4, 5, 10.2])
const rs = isoFit([0, 0, 0, 7.5, 5, 10], 16)
/** A flight going down toward +x with a new blue railing on its far side. */
function RailedFlight({
  p,
  n,
  l,
  w,
  h,
  rail,
  posts,
}: {
  p: Proj
  n: number
  l: number
  w: number
  h: number
  rail: number
  posts: readonly number[]
}) {
  const [go, rise] = [l / n, h / n]
  const steps = Array.from({ length: n }, (_, i) => i)
  const string: Pt[] = [
    [0, 0],
    [0, h],
    ...steps.flatMap((i): Pt[] => [
      [(i + 1) * go, h - i * rise],
      [(i + 1) * go, h - (i + 1) * rise],
    ]),
  ]
  const at = (i: number, z: number) => [(i + 0.5) * go, 0.5, h - i * rise + z] as const
  return (
    <g>
      {steps.map((i) => (
        <g key={i}>
          <Face
            p={p}
            at={{ z: h - i * rise }}
            points={rect(i * go, 0, (i + 1) * go, w)}
            {...solid('concrete', 1)}
          />
          <Face
            p={p}
            at={{ x: (i + 1) * go }}
            points={rect(0, h - (i + 1) * rise, w, h - i * rise)}
            {...solid('concrete', 3)}
          />
        </g>
      ))}
      <Face p={p} at={{ y: w }} points={string} {...solid('concrete')} />
      {/* clear of the steps, so the blue rail is the skyline */}
      {posts.map((i) => (
        <Path3
          key={i}
          p={p}
          v={[at(i, 0), at(i, 4)]}
          stroke={c('blue', 3)}
          strokeWidth={rail * 0.8}
        />
      ))}
      <Path3
        p={p}
        v={[at(posts[0]!, 4), at(posts.at(-1)!, 4)]}
        stroke={c('blue', 3)}
        strokeWidth={rail}
      />
    </g>
  )
}

/* ------------------------------------------------------------------ attach and detach */

/** The wall and its host (a slab above or below); detached, they stand apart. */
function Attach({ base, off }: { base?: boolean; off?: boolean }) {
  const small = useSmall()
  const gap = off ? (small ? 3 : 6) : 0
  if (small) {
    const y = 4.5 + gap
    return (
      <g transform={base ? 'matrix(1 0 0 -1 0 16)' : undefined}>
        <R x={0.5} y={0.5} w={15} h={4} hue="slate" tone={3} />
        <Made x={3.5} y={y} w={9} h={15.5 - y} />
        <Arrow from={off ? [8, 6] : [8, 14.5]} to={off ? [8, 14] : [8, 5.5]} w={2.25} head={4} />
      </g>
    )
  }
  const y = 8.5 + gap
  return (
    <g transform={base ? 'matrix(1 0 0 -1 0 32)' : undefined}>
      <R x={1.5} y={1.5} w={29} h={7} r={1} hue="slate" tone={3} />
      <path d="M3 4 H29" stroke={c('slate', 2)} strokeWidth={1.5} />
      <Made x={7.5} y={y} w={17} h={30.5 - y} />
      <Arrow from={off ? [16, 11] : [16, 28.5]} to={off ? [16, 28.5] : [16, 10.5]} w={4} head={8} />
    </g>
  )
}

/* ------------------------------------------------------------------ plans, crops and underlays */

/** A door in plan: the wall's two stubs, the leaf standing open and its swing. */
function DoorPlan({
  x,
  y,
  r,
  stub,
  t,
}: {
  x: number
  y: number
  r: number
  stub: number
  t: number
}) {
  const small = useSmall()
  return (
    <g>
      <path d={`M${x} ${y - r} A${r} ${r} 0 0 1 ${x + r} ${y} H${x} Z`} fill={c('blue', 1)} />
      <path
        d={`M${x} ${y - r} A${r} ${r} 0 0 1 ${x + r} ${y}`}
        stroke={c('blue', 3)}
        strokeWidth={small ? 1 : 1.5}
      />
      <path
        d={`M${x} ${y} V${y - r}`}
        stroke={c('blue', 3)}
        strokeWidth={small ? 2 : 3}
        strokeLinecap="butt"
      />
      <rect x={x - stub} y={y} width={stub} height={t} fill={c('device')} />
      <rect x={x + r} y={y} width={stub} height={t} fill={c('device')} />
    </g>
  )
}

const HATCH = (a: number, b: number, step: number) => {
  const d: string[] = []
  for (let k = 2 * a + step; k < 2 * b; k += step)
    d.push(
      `M${Math.max(a, k - b)} ${Math.min(b, k - a)} L${Math.min(b, k - a)} ${Math.max(a, k - b)}`,
    )
  return d.join(' ')
}

const HammerL = (
  <g transform="translate(17 9.5) rotate(-45)">
    <rect x={-1.75} y={2} width={3.5} height={16} rx={1.5} {...solid('wood')} />
    <rect x={-8} y={-4} width={16} height={8} rx={1} {...solid('red')} />
    <path d="M-6 -2 H6" stroke={c('red', 1)} strokeWidth={1.5} />
  </g>
)

export const ICONS: IconDrawings = {
  'edit-framing': {
    lg: () => <Frame p={ml} w={2} studs={[0, 3, 6, 9]} t={1} plate={1.1} />,
    sm: () => <Frame p={ms} w={2.4} studs={[0, 4.2, 8.4]} t={1.6} plate={1.5} />,
  },
  'edit-joints': {
    lg: () => <Joint p={jl} t={3.4} fine />,
    sm: () => <Joint p={js} t={4} fine={false} />,
  },
  'edit-profile': {
    lg: () => (
      <>
        <Prism p={pl} w={2.6} profile={PROFILE} />
        <Face p={pl} at={{ y: 2.6 }} points={PROFILE} stroke={c('magenta')} strokeWidth={2.25} />
      </>
    ),
    sm: () => (
      <>
        <Prism p={ps} w={2.6} profile={PROFILE} />
        <Face p={ps} at={{ y: 2.6 }} points={PROFILE} stroke={c('magenta')} strokeWidth={1.5} />
      </>
    ),
  },
  'edit-shape': {
    lg: () => <Shaped p={hl} h={4.6} r={2} />,
    sm: () => <Shaped p={hs} h={5} r={1.25} />,
  },
  'edit-sketch': {
    lg: () => <Sketched p={kl} h={4} w={2.25} fine />,
    sm: () => <Sketched p={ks} h={4.4} w={1.5} fine={false} />,
  },
  'create-opening': {
    lg: () => <Opening p={ol} t={2.2} h={8} hole={[2, 1.8, 8, 6.4]} w={2} />,
    sm: () => <Opening p={os} t={2.2} h={8.2} hole={[2, 1.9, 8, 6.5]} w={1.5} />,
  },
  'add-railings': {
    lg: () => <RailedFlight p={rl} n={4} l={8.4} w={5} h={6.5} rail={2.5} posts={[0, 1, 2, 3]} />,
    sm: () => <RailedFlight p={rs} n={3} l={7.5} w={5} h={6.5} rail={1.75} posts={[0, 2]} />,
  },
  'extend-to-roof': {
    lg: () => (
      <>
        <path {...made} d="M16 7 L25.5 15 V24 H6.5 V15 Z" />
        <R x={6.5} y={22.5} w={19} h={8} hue="slate" tone={1} />
        <path {...solid('roof')} d="M16 1.5 L30.5 13.5 V20.5 L16 8.5 L1.5 20.5 V13.5 Z" />
        <path d="M2.5 15 L16 3.8" stroke={c('roof', 1)} strokeWidth={1.5} />
        <Arrow from={[16, 28.5]} to={[16, 11]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        <path {...made} d="M8 5 L12.5 9 V12 H3.5 V9 Z" />
        <R x={3.5} y={11.5} w={9} h={4} hue="slate" tone={1} />
        <path {...solid('roof')} d="M8 0.75 L15.5 7 V10.5 L8 4.25 L0.5 10.5 V7 Z" />
        <Arrow from={[8, 14.5]} to={[8, 5.5]} w={2.25} head={4} />
      </>
    ),
  },
  'attach-top': { lg: () => <Attach />, sm: () => <Attach /> },
  'attach-base': { lg: () => <Attach base />, sm: () => <Attach base /> },
  'detach-top': { lg: () => <Attach off />, sm: () => <Attach off /> },
  'detach-base': { lg: () => <Attach base off />, sm: () => <Attach base off /> },
  'pick-new-host': {
    lg: () => (
      <>
        <R x={1.5} y={13.5} w={13} h={17} r={1} hue="slate" tone={1} />
        <rect x={4.5} y={17.5} width={7} height={8} {...ghost()} />
        <R x={17.5} y={13.5} w={13} h={17} r={1} hue="slate" tone={1} />
        <Made x={20.5} y={17.5} w={7} h={8} />
        <ArcArrow cx={16} cy={15.5} r={10.5} a0={-170} a1={-2} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={6.5} w={6} h={9} hue="slate" tone={1} />
        <R x={9.5} y={6.5} w={6} h={9} hue="slate" tone={1} />
        <rect x={2} y={9} width={3} height={4} fill={c('slate', 3)} />
        <rect x={11} y={9} width={3} height={4} fill={c('blue', 3)} />
        <ArcArrow cx={8} cy={8} r={5.5} a0={-165} a1={-5} />
      </>
    ),
  },
  detach: {
    lg: () => (
      <>
        <path {...solid('slate', 1)} d="M16.5 1.5 H30.5 V30.5 H16.5 V22.5 H24.5 V9.5 H16.5 Z" />
        <Made x={1.5} y={9.5} w={10} h={13} r={1} />
        <Arrow from={[23, 16]} to={[7, 16]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('slate', 1)} d="M8.5 0.5 H15.5 V15.5 H8.5 V11.5 H12.5 V4.5 H8.5 Z" />
        <Made x={0.5} y={4.5} w={5} h={7} />
        <Arrow from={[11.5, 8]} to={[3, 8]} w={2.25} head={4} />
      </>
    ),
  },
  'flip-facing': {
    lg: () => (
      <>
        <DoorPlan x={6} y={17} r={12} stub={5} t={6} />
        <Both up x={27} y={16} l={29} />
      </>
    ),
    sm: () => (
      <>
        <DoorPlan x={2} y={9} r={6} stub={2} t={3} />
        <Both up x={13} y={8} l={15} />
      </>
    ),
  },
  'flip-hand': {
    lg: () => (
      <>
        <DoorPlan x={8} y={16} r={14.5} stub={7} t={5} />
        <Both x={16} y={26.5} l={29} />
      </>
    ),
    sm: () => (
      <>
        <DoorPlan x={4} y={8} r={7} stub={4} t={2} />
        <Both x={8} y={13} l={15} />
      </>
    ),
  },
  'edit-crop': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={1} hue="slate" tone={2} />
        <path d="M5.5 5.5 H26.5 V17.5 H17.5 V26.5 H5.5 Z" fill={c('paper', 1)} />
        <path
          d="M14 6.5 V15 H6.5"
          stroke={c('device')}
          strokeWidth={3}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <path
          d="M5.5 5.5 H26.5 V17.5 H17.5 V26.5 H5.5 Z"
          stroke={c('magenta')}
          strokeWidth={2.5}
          strokeLinejoin="miter"
        />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} hue="slate" tone={2} />
        <path
          d="M3 3 H13 V8 H8 V13 H3 Z"
          fill={c('paper', 1)}
          stroke={c('magenta')}
          strokeWidth={2}
          strokeLinejoin="miter"
        />
      </>
    ),
  },
  'reset-crop': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={1} hue="slate" tone={2} />
        <rect
          x={5.5}
          y={5.5}
          width={21}
          height={21}
          fill={c('paper', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2.5}
          strokeLinejoin="miter"
        />
        <path d="M25 13.5 H13.5 V25" {...ghost()} />
        <Arrow from={[11, 11]} to={[24.5, 24.5]} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} hue="slate" tone={2} />
        <rect
          x={3}
          y={3}
          width={10}
          height={10}
          fill={c('paper', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeLinejoin="miter"
        />
        <Arrow from={[5, 5]} to={[12, 12]} />
      </>
    ),
  },
  'calibrate-underlay': {
    lg: () => (
      <>
        <Sheet x={3.5} y={1.5} w={25} h={27} fold={7} />
        <path
          d="M8.5 10.5 V20 M23.5 10.5 V20"
          stroke={c('blue', 3)}
          strokeWidth={1.25}
          strokeDasharray="2 1.5"
          strokeLinecap="butt"
        />
        <path d="M8.5 10.5 H23.5" stroke={c('blue', 3)} strokeWidth={2} />
        <Grip x={8.5} y={10.5} />
        <Grip x={23.5} y={10.5} />
        <R x={1.5} y={19.5} w={29} h={11} r={1} hue="gold" tone={1} />
        <path
          d="M8.5 20 V26 M13.5 20 V23.5 M18.5 20 V23.5 M23.5 20 V26"
          stroke={c('gold', 'e')}
          strokeWidth={1.5}
          strokeLinecap="butt"
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={13} h={13} fold={4} />
        <path d="M4 6 H12" stroke={c('blue', 3)} strokeWidth={1.25} />
        <rect x={2.75} y={4.75} width={2.5} height={2.5} fill={c('blue', 3)} />
        <rect x={10.75} y={4.75} width={2.5} height={2.5} fill={c('blue', 3)} />
        <R x={0.5} y={9.5} w={15} h={6} hue="gold" tone={1} />
        <path d="M4 10 V13.5 M8 10 V12 M12 10 V13.5" stroke={c('gold', 'e')} strokeLinecap="butt" />
      </>
    ),
  },
  'straighten-underlay': {
    lg: () => (
      <>
        <path d="M1.5 29.5 H30.5" stroke={c('blue', 3)} strokeWidth={2} />
        <g transform="translate(1.5 0) rotate(-14 3 27)">
          <Sheet x={3.5} y={6.5} w={21} h={20} />
          <path
            d="M8 11 H20 V22 H8 Z M8 17 H14 V11"
            stroke={c('slate', 2)}
            strokeWidth={2.5}
            strokeLinecap="butt"
            strokeLinejoin="miter"
          />
        </g>
        <ArcArrow cx={3} cy={27} r={25} a0={-42} a1={-6} />
      </>
    ),
    sm: () => (
      <>
        <path d="M0.5 15 H15.5" stroke={c('blue', 3)} strokeWidth={1.5} />
        <g transform="translate(0.75 0) rotate(-16 1 13)">
          <Sheet x={1.5} y={3.5} w={10} h={9.5} />
          <path
            d="M4 6 H9 V10.5 H4 Z"
            stroke={c('slate', 2)}
            strokeWidth={1.5}
            strokeLinejoin="miter"
          />
        </g>
        <ArcArrow cx={1} cy={13} r={12.5} a0={-45} a1={-5} />
      </>
    ),
  },
  demolish: {
    lg: () => (
      <>
        <path
          {...solid('concrete', 1)}
          d="M1.5 11.5 H8 L11 15 L9.5 18 L15.5 21 L14 24.5 L20.5 30.5 H1.5 Z"
        />
        <path
          d="M2 18 H9.5 M2 24.5 H14 M6 12 V18 M9.5 18.5 V24.5 M6 25 V30"
          stroke={c('concrete', 3)}
          strokeWidth={1}
          strokeLinecap="butt"
        />
        <path {...solid('concrete', 2)} d="M23.5 30.5 L25 26.5 L29.5 27.5 L30.5 30.5 Z" />
        {HammerL}
      </>
    ),
    sm: () => (
      <>
        <path
          {...solid('concrete', 1)}
          d="M0.5 6.5 H3.5 L5.5 9 L4.5 10.5 L8 12 L7.5 13.5 L10 15.5 H0.5 Z"
        />
        <g transform="translate(8.75 5) rotate(-45)">
          <rect x={-1} y={1} width={2} height={8} rx={0.5} fill={c('wood', 3)} />
          <rect x={-4.25} y={-2.25} width={8.5} height={4.5} rx={0.5} fill={c('red')} />
        </g>
      </>
    ),
  },
  'mask-region': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={1} hue="slate" tone={1} />
        <path d={HATCH(2, 30, 7)} stroke={c('slate', 3)} strokeWidth={1.75} strokeLinecap="butt" />
        <path
          d="M8 8.5 L23.5 6.5 L26 19 L16.5 26 L6.5 21.5 Z"
          fill={c('paper', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} hue="slate" tone={1} />
        <path d={HATCH(1, 15, 4)} stroke={c('slate', 3)} strokeWidth={1.25} strokeLinecap="butt" />
        <path
          d="M4 4 L11.5 3 L13 9.5 L8 13 L3 10.5 Z"
          fill={c('paper', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.25}
        />
      </>
    ),
  },
  'family-parameters': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path {...solid('blue')} d="M1.5 8.5 V3 Q1.5 1.5 3 1.5 H29 Q30.5 1.5 30.5 3 V8.5 Z" />
        <Bars
          t={2.5}
          rows={[
            [5, 14, 7],
            [5, 20, 7],
            [5, 26, 7],
          ]}
        />
        {[12, 18, 24].map((y) => (
          <rect
            key={y}
            x={15}
            y={y}
            width={12}
            height={4}
            fill={c('blue', 1)}
            stroke={c('blue', 3)}
            strokeWidth={0.8}
          />
        ))}
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={0.5} y={0.5} width={15} height={3.5} {...solid('blue')} />
        <Bars
          t={2}
          rows={[
            [2.5, 7, 3],
            [2.5, 12, 3],
          ]}
        />
        <path d="M7 7 H13.5 M7 12 H13.5" stroke={c('blue')} strokeWidth={3} strokeLinecap="butt" />
      </>
    ),
  },
  'family-preview': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path {...solid('blue')} d="M1.5 8.5 V3 Q1.5 1.5 3 1.5 H29 Q30.5 1.5 30.5 3 V8.5 Z" />
        <R x={8.5} y={12.5} w={15} h={14} hue="wood" tone={1} />
        <path
          d="M8.5 12.5 L23.5 26.5 M23.5 12.5 L8.5 26.5"
          stroke={c('wood', 'e')}
          strokeWidth={1.25}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={0.5} y={0.5} width={15} height={3.5} {...solid('blue')} />
        <R x={4.5} y={6.5} w={7} h={7} hue="wood" tone={1} />
        <path
          d="M4.5 6.5 L11.5 13.5 M11.5 6.5 L4.5 13.5"
          stroke={c('wood', 'e')}
          strokeWidth={0.9}
        />
      </>
    ),
  },
}
