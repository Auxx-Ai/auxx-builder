import {
  Arrow,
  Bars,
  Box,
  c,
  Cyl,
  Face,
  ghost,
  Grip,
  type IconDrawings,
  iso,
  isoFit,
  onFace,
  type Proj,
  type Pt,
  pts,
  R,
  rect,
  Sheet,
  solid,
} from '../kit'
import { disc, HoledSlab, Prism, step } from './01-build-site-a'

const fl = isoFit([0, 0, 0, 11, 5.6, 9])
const fs = isoFit([0, 0, 0, 10, 6, 9], 16)
const tl = iso(15, 20.3, 1.88)
const ts = iso(7.5, 10, 0.96)
const sl = isoFit([0, 0, 0, 10, 10, 9.4])
const ss = isoFit([0, 0, 0, 10, 10, 8.6], 16)
const ol = isoFit([0, 0, 0, 10, 9, 8.6])
const os = isoFit([0, 0, 0, 10, 9, 8.6], 16)
const cl = isoFit([0, 0, 0, 10, 10, 9])
const cs = isoFit([0, 0, 0, 10, 10, 9], 16)

/** The hooked arrow: head to the left at the top, the tail turning down and back under it. */
const Undo = () => (
  <path
    {...solid('orange')}
    d="M1.5 11 L12 2 V8 H20 A10.5 10.5 0 0 1 20 29 H8.5 V22.5 H20 A4 4 0 0 0 20 14.5 H12 V20 Z"
  />
)
const UndoS = () => (
  <path
    fill={c('orange')}
    d="M0.5 5.5 L6 1 V4 H10 A5.25 5.25 0 0 1 10 14.5 H4 V11.5 H10 A2.25 2.25 0 0 0 10 7 H6 V10 Z"
  />
)

/** A brass tee: a run along x with a branch up, each socket with its collar. */
function Tee({ p, l, y, r, fine }: { p: Proj; l: number; y: number; r: number; fine: boolean }) {
  const z = r + 0.6
  const R1 = r + 0.6
  const run = (x0: number, x1: number, radius: number) => (
    <Prism
      front={disc(p, { x: x1 }, y, z, radius)}
      d={step(p, x0 - x1, 0, 0)}
      hue="gold"
      face={2}
      smooth
    />
  )
  const [mx, my] = p(l / 2, y, 9)
  const rx = (r - 0.55) * Math.SQRT2 * p.s
  return (
    <g>
      {run(0, 1.8, R1)}
      {run(1.8, l - 1.8, r)}
      <Cyl p={p} x={l / 2} y={y} r={r} z0={z + r * 0.4} z1={7.2} hue="gold" />
      <Cyl p={p} x={l / 2} y={y} r={R1} z0={7.2} z1={9} hue="gold" />
      <ellipse
        cx={mx}
        cy={my}
        rx={rx}
        ry={rx / 2}
        fill={c('device', 3)}
        stroke={fine ? c('gold', 'e') : undefined}
      />
      {run(l - 1.8, l, R1)}
      <polygon
        points={pts(...disc(p, { x: l }, y, z, r - 0.4))}
        fill={c('device', 3)}
        stroke={fine ? c('gold', 'e') : undefined}
      />
    </g>
  )
}

/** A toilet: the tank against the wall, the bowl with its water in front. */
function Toilet({ p, fine }: { p: Proj; fine: boolean }) {
  const rim = (z: number, r: number) => disc(p, { z }, 3.5, 5.4, r, r * 1.1)
  const down = step(p, 0, 0, -1.4)
  return (
    <g>
      <Box p={p} b={[0.5, 0, 3, 6.5, 2.4, fine ? 9 : 9.6]} hue="paper" shine={false} />
      {fine && <Box p={p} b={[0, 0, 9, 7, 2.8, 10]} hue="paper" />}
      <Cyl p={p} x={3.5} y={4.6} r={1.9} z0={0} z1={3.6} hue="paper" />
      <Prism front={rim(4.6, 2.9)} d={down} hue="paper" face={1} smooth />
      <polygon
        points={pts(...rim(4.6, 1.8))}
        fill={c('glass')}
        stroke={fine ? c('glass', 'e') : undefined}
      />
    </g>
  )
}

/** The end of a drawn run, its grip, and the arrow that carries it on. */
const Continue = () => (
  <g>
    <polygon points="1.5,24.5 14,12 20,18 7.5,30.5" {...solid('slate', 1)} />
    <Arrow from={[17, 15]} to={[30.5, 1.5]} w={4.5} head={9} />
    <g transform="rotate(45 16.5 15.5)">
      <Grip x={16.5} y={15.5} r={3.5} />
    </g>
  </g>
)
const ContinueS = () => (
  <g>
    <polygon points="0.75,12 6.5,6.25 9.75,9.5 4,15.25" {...solid('slate', 1)} />
    <Arrow from={[8, 8]} to={[15.5, 0.5]} w={2.5} head={5} />
    <rect x={6} y={6} width={4} height={4} fill={c('blue', 3)} transform="rotate(45 8 8)" />
  </g>
)

/** Two floors with one opening straight through them. */
function Shaft({ p, h, fine }: { p: Proj; h: number; fine: boolean }) {
  const hole = [2.8, 2.8, 7.2, 7.2] as const
  const t = fine ? 1.4 : 1.8
  return (
    <g>
      <HoledSlab
        p={p}
        b={[0, 0, 0, 10, 10, t]}
        hole={hole}
        hue="concrete"
        edge={fine ? c('blue', 3) : undefined}
      />
      <HoledSlab
        p={p}
        b={[0, 0, h - t, 10, 10, h]}
        hole={hole}
        hue="concrete"
        edge={c('blue', 3)}
      />
    </g>
  )
}

/** A pitched roof slab with an opening cut square to its face. */
function RoofHole({ p, fine }: { p: Proj; fine: boolean }) {
  const at = (x: number, t: number): Pt => p(x, 9 - 7 * t, 1.6 + 7 * t)
  const hole = [at(3, 0.3), at(7, 0.3), at(7, 0.72), at(3, 0.72)]
  const d = step(p, 0, 0, -1.6)
  return (
    <g>
      <polygon points={pts(...hole)} fill={c('device', 3)} />
      <Prism
        front={[at(0, 0), at(10, 0), at(10, 1), at(0, 1)]}
        holes={[hole]}
        d={d}
        hue="roof"
        inside="wood"
        face={2}
      />
      {fine &&
        [0.16, 0.86].map((t) => (
          <polyline
            key={t}
            points={pts(at(0.3, t), at(9.7, t))}
            stroke={c('roof', 1)}
            strokeWidth={0.8}
          />
        ))}
      <polygon points={pts(...hole)} stroke={c('blue', 1)} strokeWidth={fine ? 1.75 : 1.25} />
    </g>
  )
}

/** The type: one small box of wood, in front of its properties. */
const tbl = isoFit([0, 0, 0, 5, 5, 4])

const HEX = (cx: number, cy: number, r: number): Pt[] =>
  [-90, -30, 30, 90, 150, 210].map((a) => [
    cx + r * Math.cos((a * Math.PI) / 180),
    cy + r * Math.sin((a * Math.PI) / 180),
  ])

/** A solid of triangles, lit from the upper left. */
function Mesh({ x, y, r }: { x: number; y: number; r: number }) {
  const [t, tr, br, b, bl, l] = HEX(x, y, r) as [Pt, Pt, Pt, Pt, Pt, Pt]
  const [a, , e, , f] = HEX(x, y, r * 0.58) as [Pt, Pt, Pt, Pt, Pt]
  const faces = [
    [[t, l, a], 0],
    [[t, tr, a], 1],
    [[a, l, f], 1],
    [[a, e, f], 1],
    [[a, tr, e], 2],
    [[l, bl, f], 2],
    [[tr, br, e], 3],
    [[f, bl, b], 3],
    [[f, e, b], 2],
    [[e, br, b], 3],
  ] as const
  return (
    <g>
      {faces.map(([v, tone]) => (
        <polygon key={pts(...v)} points={pts(...v)} {...solid('steel', tone)} strokeWidth={0.9} />
      ))}
    </g>
  )
}

export const ICONS: IconDrawings = {
  undo: { lg: () => <Undo />, sm: () => <UndoS /> },
  redo: {
    lg: () => (
      <g transform="translate(32 0) scale(-1 1)">
        <Undo />
      </g>
    ),
    sm: () => (
      <g transform="translate(16 0) scale(-1 1)">
        <UndoS />
      </g>
    ),
  },
  fitting: {
    lg: () => <Tee p={fl} l={11} y={2.8} r={2} fine />,
    sm: () => <Tee p={fs} l={10} y={3} r={2.1} fine={false} />,
  },
  fixture: { lg: () => <Toilet p={tl} fine />, sm: () => <Toilet p={ts} fine={false} /> },
  'continue-start': {
    lg: () => (
      <g transform="translate(32 0) scale(-1 1)">
        <Continue />
      </g>
    ),
    sm: () => (
      <g transform="translate(16 0) scale(-1 1)">
        <ContinueS />
      </g>
    ),
  },
  'continue-end': { lg: () => <Continue />, sm: () => <ContinueS /> },
  'edit-type': {
    lg: () => (
      <>
        <Sheet x={8.5} y={1.5} w={22} h={29} />
        <path d="M8.5 7.5 V3 Q8.5 1.5 10 1.5 H29 Q30.5 1.5 30.5 3 V7.5 Z" {...solid('blue')} />
        <Bars
          rows={[
            [12, 12, 5],
            [12, 17, 5],
          ]}
        />
        <R x={19.5} y={10} w={8} h={4} hue="blue" tone={0} stroke={c('blue', 3)} />
        <R x={19.5} y={15.5} w={8} h={4} hue="blue" tone={0} stroke={c('blue', 3)} />
        <R x={19.5} y={21} w={8} h={4} hue="blue" tone={0} stroke={c('blue', 3)} />
        <g transform="translate(0.5 15) scale(0.5)" strokeWidth={2}>
          <Box p={tbl} b={[0, 0, 0, 5, 5, 4]} hue="wood" />
        </g>
      </>
    ),
    sm: () => (
      <>
        <Sheet x={3.5} y={0.5} w={12} h={15} />
        <rect x={3.5} y={0.5} width={12} height={3} {...solid('blue')} />
        <Bars
          rows={[
            [9.5, 6.5, 4],
            [9.5, 9.5, 4],
            [9.5, 12.5, 4],
          ]}
          t={1.5}
          color={c('blue')}
        />
        <polygon points="4.5,7 8.5,9 8.5,13 4.5,15 0.5,13 0.5,9" {...solid('wood')} />
        <polygon points="4.5,7 8.5,9 4.5,11 0.5,9" {...solid('wood', 1)} />
        <polygon points="8.5,9 8.5,13 4.5,15 4.5,11" {...solid('wood', 3)} />
      </>
    ),
  },
  shaft: { lg: () => <Shaft p={sl} h={9} fine />, sm: () => <Shaft p={ss} h={8.6} fine={false} /> },
  'face-opening': {
    lg: () => <RoofHole p={ol} fine />,
    sm: () => <RoofHole p={os} fine={false} />,
  },
  'cut-opening-host': {
    lg: () => (
      <>
        <HoledSlab
          p={cl}
          b={[0, 0, 0, 10, 10, 2]}
          hole={[2, 2, 8, 8]}
          hue="concrete"
          edge={c('blue', 3)}
        />
        <Arrow from={[16, 1.5]} to={[16, 23]} w={4.5} head={8} />
      </>
    ),
    sm: () => (
      <>
        <Box p={cs} b={[0, 0, 0, 10, 10, 2.4]} hue="concrete" />
        <Face
          p={cs}
          at={{ z: 2.4 }}
          points={rect(2, 2, 8, 8)}
          fill={c('device', 3)}
          stroke={c('blue', 3)}
        />
        <Arrow from={[8, 0.75]} to={[8, 11]} w={2.25} head={4.5} />
      </>
    ),
  },
  'uncut-opening': {
    lg: () => (
      <>
        <Box p={cl} b={[0, 0, 0, 10, 10, 2]} hue="concrete" />
        <polygon
          points={pts(...onFace(cl, { z: 2 }, rect(2, 2, 8, 8)))}
          {...ghost()}
          strokeWidth={1.25}
        />
        <Arrow from={[16, 21.5]} to={[16, 1.5]} w={4.5} head={8} />
      </>
    ),
    sm: () => (
      <>
        <Box p={cs} b={[0, 0, 0, 10, 10, 2.4]} hue="concrete" />
        <Arrow from={[8, 10.5]} to={[8, 0.5]} w={2.25} head={4.5} />
      </>
    ),
  },
  'import-mesh': {
    lg: () => (
      <>
        <Mesh x={19} y={18.5} r={12} />
        <Arrow from={[1.5, 1.5]} to={[14.5, 14]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        <Mesh x={9.5} y={9} r={6.4} />
        <Arrow from={[0.5, 0.5]} to={[7, 7]} w={2.25} head={4.5} />
      </>
    ),
  },
}
