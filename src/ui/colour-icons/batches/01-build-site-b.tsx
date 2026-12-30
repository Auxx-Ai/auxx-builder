import {
  Arrow,
  Box,
  c,
  Face,
  Grip,
  type IconDrawings,
  isoFit,
  onFace,
  Path3,
  type Proj,
  type Pt,
  pts,
  rect,
  solid,
} from '../kit'
import { disc, Prism, step } from './01-build-site-a'

const cl = isoFit([0, 0, 0, 10, 6, 7.4])
const cs = isoFit([0, 0, 0, 10, 6, 7.6], 16)
const tl = isoFit([0, 0, 0, 9, 2.6, 9.4])
const ts = isoFit([0, 0, 0, 9, 2, 9.4], 16)
const kl = isoFit([0, 0, 0, 10, 5, 10])
const ks = isoFit([0, 0, 0, 9, 5, 10], 16)
const ul = isoFit([0, 0, 0, 10, 10, 9])
const us = isoFit([0, 0, 0, 10, 10, 9], 16)
const sl = isoFit([0, 0, 0, 10, 10, 9], 32, 3)
const ss = isoFit([0, 0, 0, 10, 10, 9], 16)
const al = isoFit([0, 0, 0, 10, 6.4, 8])
const as = isoFit([0, 0, 0, 10, 6.4, 8], 16)

const LETTER_A: readonly Pt[] = [
  [0, 0],
  [2.3, 0],
  [3, 2.1],
  [6, 2.1],
  [6.7, 0],
  [9, 0],
  [5.8, 9.4],
  [3.2, 9.4],
]
const LETTER_HOLE: readonly Pt[] = [
  [3.6, 4],
  [5.4, 4],
  [4.5, 6.9],
]

function Desk({ p, h, fine }: { p: Proj; h: number; fine: boolean }) {
  const t = h - 1.6
  return (
    <g>
      <Box p={p} b={[0.4, 0.4, 0, 1.8, 5.6, t]} hue="wood" shine={false} />
      {fine && <Box p={p} b={[1.8, 0.4, 2.4, 5.6, 1, t]} hue="wood" shine={false} />}
      <Box p={p} b={[5.6, 0.4, 0, 9.6, 5.6, t]} hue="wood" shine={false} />
      {(fine ? [0.7, 2.4, 4.1] : [1.2]).map((z) => (
        <Face
          key={z}
          p={p}
          at={{ y: 5.6 }}
          points={rect(6.2, z, 9, fine ? z + 1.1 : 4.6)}
          fill={c('wood', 1)}
        />
      ))}
      <Box p={p} b={[0, 0, t, 10, 6, h]} hue="wood" />
    </g>
  )
}

/** A column, a beam framing into it, and the bolted plate that joins them (what the tool makes). */
function Connection({ p }: { p: Proj }) {
  return (
    <g>
      <Box p={p} b={[0, 0, 0, 3, 5, 10]} hue="steel" />
      <Box p={p} b={[3, 1.2, 1, 10, 3.8, 2.2]} hue="steel" shine={false} />
      <Box p={p} b={[3, 1.8, 2.2, 10, 2.4, 8]} hue="steel" shine={false} />
      <Box p={p} b={[3, 2.4, 2.2, 7.4, 3, 8]} hue="blue" edge={c('blue', 'e')} shine={false} />
      {[4, 5.8].map((z) => (
        <polygon
          key={z}
          points={pts(...disc(p, { y: 3 }, 5.2, z, 0.75))}
          fill={c('blue', 0)}
          stroke={c('blue', 'e')}
          strokeWidth={0.8}
        />
      ))}
      <Box p={p} b={[3, 1.2, 8, 10, 3.8, 9.2]} hue="steel" />
    </g>
  )
}
const ConnectionS = ({ p }: { p: Proj }) => (
  <g>
    <Box p={p} b={[0, 0, 0, 3, 5, 10]} hue="steel" />
    <Box p={p} b={[3, 0.8, 2, 9, 4.2, 8]} hue="steel" />
    <Face p={p} at={{ y: 4.2 }} points={rect(3, 2, 6.8, 8)} {...solid('blue')} />
    <Path3
      p={p}
      v={[
        [5, 4.2, 4],
        [5, 4.2, 6.2],
      ]}
      stroke={c('blue', 0)}
      strokeWidth={1.5}
      strokeDasharray="1.25 1"
      strokeLinecap="butt"
    />
  </g>
)

/** A drawing laid flat on the level, brought in from above. */
function Underlay({ p, fine }: { p: Proj; fine: boolean }) {
  const line = {
    stroke: c('slate', 3),
    strokeWidth: fine ? 2 : 1.25,
    strokeLinecap: 'butt' as const,
    strokeLinejoin: 'miter' as const,
  }
  const z = fine ? 0.7 : 1
  return (
    <g>
      <Box p={p} b={[0, 0, 0, 10, 10, z]} hue="paper" />
      <Path3
        p={p}
        v={[
          [1.7, 5.4, z],
          [1.7, 1.7, z],
          [8.3, 1.7, z],
          [8.3, 8.3, z],
          [1.7, 8.3, z],
          ...(fine ? ([[1.7, 7.2, z]] as const) : ([[1.7, 5.4, z]] as const)),
        ]}
        {...line}
      />
      {fine && (
        <Path3
          p={p}
          v={[
            [5.6, 8.3, z],
            [5.6, 5.4, z],
            [8.3, 5.4, z],
          ]}
          {...line}
        />
      )}
      {fine ? (
        <Arrow from={[16, 1.5]} to={[16, 19]} w={5} head={8} />
      ) : (
        <Arrow from={[8, 0.75]} to={[8, 9.5]} w={2.5} head={5} />
      )}
    </g>
  )
}

function ScopeBox({ p, small }: { p: Proj; small: boolean }) {
  const dash = {
    stroke: c('blue', 3),
    strokeWidth: small ? 1 : 1.5,
    strokeDasharray: small ? '2 1' : '3 1.75',
    strokeLinecap: 'butt' as const,
  }
  return (
    <g>
      <polygon
        fill={c('blue', 0)}
        points={pts(p(0, 0, 9), p(10, 0, 9), p(10, 0, 0), p(10, 10, 0), p(0, 10, 0), p(0, 10, 9))}
      />
      <polygon
        {...dash}
        points={pts(p(0, 0, 9), p(10, 0, 9), p(10, 0, 0), p(10, 10, 0), p(0, 10, 0), p(0, 10, 9))}
      />
      <polyline {...dash} points={pts(p(0, 10, 9), p(10, 10, 9), p(10, 0, 9))} />
      <Box p={p} b={[2.8, 2.8, 0.4, 7.2, 7.2, 4.6]} hue="slate" />
      {!small &&
        [p(0, 10, 4.5), p(10, 0, 4.5), p(0, 0, 9), p(10, 10, 0)].map(([x, y]) => (
          <Grip key={`${x}-${y}`} x={x} y={y} r={1.75} />
        ))}
    </g>
  )
}

function Camera({ p, fine }: { p: Proj; fine: boolean }) {
  const lens = (y: number, r: number) => disc(p, { y }, 5.2, 3.2, r)
  return (
    <g>
      <Box p={p} b={[3, 0.4, 6.4, 7.4, 3, 8]} hue="device" shine={false} />
      <Box p={p} b={[0, 0, 0, 10, 3.4, 6.4]} hue="device" top="slate" />
      {fine && <Face p={p} at={{ y: 3.4 }} points={rect(8.3, 4.6, 9.4, 5.6)} fill={c('gold', 1)} />}
      <Prism front={lens(6.2, 2.7)} d={step(p, 0, -2.8, 0)} hue="device" face={3} smooth />
      <polygon
        points={pts(...lens(6.2, fine ? 1.9 : 1.8))}
        fill={c('glass', 2)}
        stroke={fine ? c('glass', 0) : undefined}
        strokeWidth={0.8}
      />
      {fine && <polygon points={pts(...disc(p, { y: 6.2 }, 4.5, 4, 0.55))} fill={c('glass', 0)} />}
    </g>
  )
}

const bubble = { ...solid('blue', 0), stroke: c('blue', 3) }

export const ICONS: IconDrawings = {
  component: {
    lg: () => <Desk p={cl} h={7.4} fine />,
    sm: () => <Desk p={cs} h={7.6} fine={false} />,
  },
  'model-text': {
    lg: () => (
      <Prism
        front={onFace(tl, { y: 2.6 }, LETTER_A)}
        holes={[onFace(tl, { y: 2.6 }, LETTER_HOLE)]}
        d={step(tl, 0, -2.6, 0)}
        hue="steel"
        face={1}
      />
    ),
    sm: () => (
      <Prism
        front={onFace(ts, { y: 2 }, LETTER_A)}
        holes={[onFace(ts, { y: 2 }, LETTER_HOLE)]}
        d={step(ts, 0, -2, 0)}
        hue="steel"
        face={1}
      />
    ),
  },
  'structural-connection': {
    lg: () => <Connection p={kl} />,
    sm: () => <ConnectionS p={ks} />,
  },
  underlay: {
    lg: () => <Underlay p={ul} fine />,
    sm: () => <Underlay p={us} fine={false} />,
  },
  gridline: {
    lg: () => (
      <>
        <path
          d="M8 14 V30.5 M24 14 V30.5"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="6 2 2 2"
          strokeLinecap="butt"
        />
        <circle cx={8} cy={8} r={6} {...bubble} strokeWidth={1.75} />
        <circle cx={24} cy={8} r={6} {...bubble} strokeWidth={1.75} />
        <path
          d="M6.75 6.25 L8.5 5 V11 M22 6.6 Q22.2 5 24 5 Q26 5 26 6.7 Q26 7.8 24.6 9 L22 11 H26.2"
          stroke={c('blue', 3)}
          strokeWidth={1.6}
        />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M4 7 V15.5 M12 7 V15.5"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="3 1 1.5 1"
          strokeLinecap="butt"
        />
        <circle cx={4} cy={4} r={2.9} {...bubble} strokeWidth={1.4} />
        <circle cx={12} cy={4} r={2.9} {...bubble} strokeWidth={1.4} />
      </>
    ),
  },
  'reference-plane': {
    lg: () => (
      <>
        <path
          d="M5.5 26.5 L19.5 12.5"
          stroke={c('green', 3)}
          strokeWidth={2.25}
          strokeDasharray="5 3"
          strokeLinecap="butt"
        />
        <path d="M1.5 22.5 L9.5 30.5" stroke={c('green', 3)} strokeWidth={2.25} />
        <circle
          cx={23.5}
          cy={8.5}
          r={6}
          fill={c('green', 0)}
          stroke={c('green', 3)}
          strokeWidth={2}
        />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M3 13 L9.5 6.5"
          stroke={c('green', 3)}
          strokeWidth={1.5}
          strokeDasharray="2.5 1.25"
          strokeLinecap="butt"
        />
        <path d="M1 11 L5 15" stroke={c('green', 3)} strokeWidth={1.5} />
        <circle
          cx={11.75}
          cy={4.25}
          r={3}
          fill={c('green', 0)}
          stroke={c('green', 3)}
          strokeWidth={1.5}
        />
      </>
    ),
  },
  'reference-line': {
    lg: () => (
      <>
        <path
          d="M6 26 L26 6"
          stroke={c('green', 3)}
          strokeWidth={2.25}
          strokeDasharray="5 3"
          strokeLinecap="butt"
        />
        <path
          d="M1.5 21.5 L10.5 30.5 M21.5 1.5 L30.5 10.5"
          stroke={c('green', 3)}
          strokeWidth={2.25}
        />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M3.25 12.75 L12.75 3.25"
          stroke={c('green', 3)}
          strokeWidth={1.5}
          strokeDasharray="2.5 1.25"
          strokeLinecap="butt"
        />
        <path d="M1 10.5 L5.5 15 M10.5 1 L15 5.5" stroke={c('green', 3)} strokeWidth={1.5} />
      </>
    ),
  },
  'scope-box': { lg: () => <ScopeBox p={sl} small={false} />, sm: () => <ScopeBox p={ss} small /> },
  camera: { lg: () => <Camera p={al} fine />, sm: () => <Camera p={as} fine={false} /> },
}
