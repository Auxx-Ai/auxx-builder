import type { ReactNode } from 'react'
import {
  Arrow,
  Box,
  c,
  Face,
  type Hue,
  type IconDrawings,
  isoFit,
  onFace,
  Path3,
  type Proj,
  type Pt,
  pts,
  rect,
  useSmall,
} from '../kit'
import { disc, Prism, step } from './01-build-site-a'

/** Where the near face of the family's web is. */
const WEB = 2.9
/** The family's member: the reference beam, deeper, so that its web has room for the cut. */
export const ml = isoFit([0, 0, 0, 10, 3.6, 9])
export const ms = isoFit([0, 0, 0, 9, 3.6, 9], 16)

/** Bottom flange, web with holes, top flange, along x from 0 to `l`. */
export function Member({
  p,
  l,
  w = 3.6,
  web = WEB,
  t = 1.3,
  cut = [],
  inside,
  cope,
  children,
}: {
  p: Proj
  l: number
  w?: number
  /** Where the web's near face is. */
  web?: number
  t?: number
  /** Outlines through the web, [x, z]. */
  cut?: readonly (readonly Pt[])[]
  inside?: Hue
  /** Where the top flange stops and how deep the web is notched after it. */
  cope?: readonly [number, number]
  children?: ReactNode
}) {
  const h = 9
  const front: Pt[] = cope
    ? [
        [0, t],
        [l, t],
        [l, cope[1]],
        [cope[0], cope[1]],
        [cope[0], h - t],
        [0, h - t],
      ]
    : rect(0, t, l, h - t)
  return (
    <g>
      <Box p={p} b={[0, 0, 0, l, w, t]} hue="steel" />
      <Prism
        front={onFace(p, { y: web }, front)}
        holes={cut.map((v) => onFace(p, { y: web }, v))}
        d={step(p, 0, -0.9, 0)}
        hue="steel"
        inside={inside}
        face={2}
      />
      {children}
      <Box p={p} b={[0, 0, h - t, cope ? cope[0] : l, w, h]} hue="steel" />
    </g>
  )
}

const dark = c('device', 3)

function Holes({
  p,
  xs,
  r,
  zs,
}: {
  p: Proj
  xs: readonly number[]
  zs: readonly number[]
  r: number
}) {
  return (
    <>
      {xs.flatMap((x) =>
        zs.map((z) => (
          <polygon key={`${x}-${z}`} points={pts(...disc(p, { y: WEB }, x, z, r))} fill={dark} />
        )),
      )}
    </>
  )
}

/** A slot's outline on the web: a rectangle with round ends. */
const slot = (p: Proj, x0: number, x1: number, z: number, r: number): Pt[] =>
  onFace(
    p,
    { y: WEB },
    Array.from({ length: 26 }, (_, i): Pt => {
      const right = i < 13
      const t = ((right ? i : i - 1) * Math.PI) / 12 - Math.PI / 2
      return [(right ? x1 : x0) + r * Math.cos(t), z + r * Math.sin(t)]
    }),
  )

/** The member's end shorn off: what is gone as a dashed box, the cut in blue, the arrow into it. */
function Shorten({ p, l, x }: { p: Proj; l: number; x: number }) {
  const small = useSmall()
  const gone = {
    stroke: c('slate', 3),
    strokeDasharray: small ? '1.5 1' : '2 2',
    strokeLinecap: 'butt' as const,
  }
  return (
    <g>
      <Path3
        p={p}
        v={[
          [x, 0, 9],
          [l, 0, 9],
          [l, 0, 0],
          [l, 3.6, 0],
          [x, 3.6, 0],
        ]}
        {...gone}
      />
      {!small && (
        <Path3
          p={p}
          v={[
            [x, 3.6, 9],
            [l, 3.6, 9],
            [l, 0, 9],
          ]}
          {...gone}
        />
      )}
      <Member p={p} l={x} />
      <Face
        p={p}
        at={{ x }}
        points={rect(-0.4, -0.4, 4, 9.4)}
        fill={c('blue', 1)}
        stroke={c('blue', 3)}
        strokeWidth={small ? 1 : 1.5}
      />
      <Arrow from={p(l + 1.4, 1.8, 4.5)} to={p(x + 0.4, 1.8, 4.5)} />
    </g>
  )
}

function Cope({ p, l, x, z }: { p: Proj; l: number; x: number; z: number }) {
  const small = useSmall()
  return (
    <g>
      <Member p={p} l={l} cope={[x, z]} />
      <Path3
        p={p}
        v={[
          [x, 0, 9],
          [l, 0, 9],
          [l, 3.6, 9],
          [x, 3.6, 9],
        ]}
        stroke={c('slate', 3)}
        strokeDasharray={small ? '1.5 1' : '2 2'}
        strokeLinecap="butt"
      />
      <Path3
        p={p}
        v={[
          [x, WEB, 7.7],
          [x, WEB, z],
          [l, WEB, z],
        ]}
        stroke={c('blue', 3)}
        strokeWidth={small ? 1.5 : 2.25}
        strokeLinecap="butt"
      />
    </g>
  )
}

const CONTOUR: readonly Pt[] = [
  [1.7, 2.6],
  [5.2, 2],
  [8.6, 4.2],
  [6.2, 6.8],
  [1.7, 6.2],
]
const CONTOUR_S: readonly Pt[] = [
  [1.7, 2.3],
  [5, 2],
  [7.8, 4.2],
  [5, 6.6],
  [1.7, 6.2],
]

export const ICONS: IconDrawings = {
  'member-hole-group': {
    lg: () => (
      <Member p={ml} l={10}>
        <Holes p={ml} xs={[2.1, 5, 7.9]} zs={[2.8, 5.6]} r={1} />
      </Member>
    ),
    sm: () => (
      <Member p={ms} l={9}>
        <Holes p={ms} xs={[2.5, 6.5]} zs={[4.2]} r={1.45} />
      </Member>
    ),
  },
  'member-shorten': {
    lg: () => <Shorten p={ml} l={10} x={5} />,
    sm: () => <Shorten p={ms} l={9} x={4.2} />,
  },
  'member-cope': {
    lg: () => <Cope p={ml} l={10} x={5} z={4.4} />,
    sm: () => <Cope p={ms} l={9} x={4.4} z={4.4} />,
  },
  'member-slot': {
    lg: () => (
      <Member p={ml} l={10}>
        <polygon
          points={pts(...slot(ml, 2.7, 7.3, 4.3, 1.5))}
          fill={dark}
          stroke={c('blue', 0)}
          strokeWidth={1}
        />
      </Member>
    ),
    sm: () => (
      <Member p={ms} l={9}>
        <polygon points={pts(...slot(ms, 2.4, 6.6, 4.2, 1.35))} fill={dark} />
      </Member>
    ),
  },
  'member-contour-cut': {
    lg: () => (
      <>
        <Member p={ml} l={10}>
          <polygon
            points={pts(...onFace(ml, { y: WEB }, CONTOUR))}
            fill={dark}
            stroke={c('magenta')}
            strokeWidth={2}
          />
        </Member>
      </>
    ),
    sm: () => (
      <Member p={ms} l={9}>
        <polygon
          points={pts(...onFace(ms, { y: WEB }, CONTOUR_S))}
          fill={dark}
          stroke={c('magenta')}
          strokeWidth={1.25}
        />
      </Member>
    ),
  },
}
