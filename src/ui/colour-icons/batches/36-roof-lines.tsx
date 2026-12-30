import type { ReactNode } from 'react'
import {
  Box,
  c,
  Face,
  type IconDrawings,
  isoFit,
  onFace,
  Path3,
  type Proj,
  type Pt,
  pts,
  rect,
  solid,
  useSmall,
} from '../kit'

/**
 * The family's roof: the reference house, larger and lower. Eave at y = 8, z = 3; ridge at y = 4,
 * z = 8, along x from -0.6 to 9; plaster walls under it.
 */
const L = isoFit([-0.6, 0, 0.6, 9, 8, 8.4])
const S = isoFit([-0.6, 0, 0.8, 9, 8, 8.4], 16)
const X0 = -0.6
const X1 = 9
/** A point on the near slope: `t` 0 at the eave, 1 at the ridge. */
const on = (p: Proj, x: number, t: number): Pt => p(x, 8 - 4 * t, 3 + 5 * t)

function Walls({ p }: { p: Proj }) {
  return (
    <g>
      <Face p={p} at={{ y: 7.2 }} points={rect(0, 0.6, 8.4, 4)} {...solid('plaster')} />
      <Face
        p={p}
        at={{ x: 8.4 }}
        points={[
          [0.8, 0.6],
          [7.2, 0.6],
          [7.2, 4],
          [4, 7.6],
          [0.8, 4],
        ]}
        {...solid('plaster', 3)}
      />
    </g>
  )
}

/** The near slope with its courses, and the verge that shows the roof's thickness. */
function Slope({ p, rows = [0.25, 0.5, 0.75] }: { p: Proj; rows?: readonly number[] }) {
  const small = useSmall()
  return (
    <g>
      <polygon
        {...solid('roof')}
        points={pts(on(p, X0, 0), on(p, X1, 0), on(p, X1, 1), on(p, X0, 1))}
      />
      {!small &&
        rows.map((t) => (
          <polyline
            key={t}
            points={pts(on(p, X0 + 0.3, t), on(p, X1 - 0.3, t))}
            stroke={c('roof', 1)}
            strokeWidth={0.8}
          />
        ))}
      <polygon
        {...solid('roof', 3)}
        points={pts(
          p(X1, 8, 3),
          p(X1, 4, 8),
          p(X1, 0, 3),
          p(X1, 0.9, 3),
          p(X1, 4, 6.8),
          p(X1, 7.1, 3),
        )}
      />
    </g>
  )
}

const House = ({
  p,
  rows,
  children,
}: {
  p: Proj
  rows?: readonly number[]
  children?: ReactNode
}) => (
  <g>
    <Walls p={p} />
    <Slope p={p} rows={rows} />
    {children}
  </g>
)

/** A gabled window house on the near slope, its front toward the eave. */
function Dormer({ p, x0, x1 }: { p: Proj; x0: number; x1: number }) {
  const small = useSmall()
  const xm = (x0 + x1) / 2
  const y = 8
  const [z0, eave, top] = small ? [3, 6.4, 9] : [3, 6.6, 9]
  // where a level line from the front runs into the slope
  const back = (z: number) => Math.max(4, 8 - ((z - 3) * 4) / 5)
  return (
    <g>
      <polygon
        {...solid('plaster', 3)}
        points={pts(p(x1, y, z0), p(x1, y, eave), p(x1, back(eave), eave))}
      />
      <polygon
        {...solid('roof', 3)}
        points={pts(
          p(xm, y, top),
          p(x1 + 0.7, y, eave - 0.6),
          p(x1 + 0.7, back(eave - 0.6), eave - 0.6),
          p(xm, back(top), top),
        )}
      />
      <Face
        p={p}
        at={{ y }}
        points={[
          [x0, z0],
          [x1, z0],
          [x1, eave],
          [xm, top],
          [x0, eave],
        ]}
        {...solid('plaster', small ? 0 : 1)}
      />
      <Face
        p={p}
        at={{ y }}
        points={
          small ? rect(xm - 1.1, z0 + 1.2, xm + 1.1, eave) : rect(xm - 1.3, z0 + 1, xm + 1.3, eave)
        }
        fill={c('glass')}
        stroke={small ? undefined : c('glass', 'e')}
      />
      <Path3
        p={p}
        v={[
          [x0 - 0.7, y, eave - 0.6],
          [xm, y, top],
          [x1 + 0.7, y, eave - 0.6],
        ]}
        stroke={c('roof', small ? 3 : 'e')}
        strokeWidth={small ? 1.25 : 2}
      />
    </g>
  )
}

/** A board along the eave and up the verge. */
function Fascia({ p, h }: { p: Proj; h: number }) {
  return (
    <g>
      <polygon
        {...solid('wood', 3)}
        points={pts(
          p(X1 + 0.3, 8.2, 3.2),
          p(X1 + 0.3, 4, 8.4),
          p(X1 + 0.3, 0, 3.4),
          p(X1 + 0.3, 0, 3.4 - h),
          p(X1 + 0.3, 4, 8.4 - h),
          p(X1 + 0.3, 8.2, 3.2 - h),
        )}
      />
      <Face p={p} at={{ y: 8.2 }} points={rect(X0, 3.2 - h, X1 + 0.3, 3.2)} {...solid('wood', 1)} />
    </g>
  )
}

/** A half-round gutter along the eave, with its downpipe. */
function Gutter({ p, r }: { p: Proj; r: number }) {
  const small = useSmall()
  const z = 3.1
  const y = 8 + r * 0.6
  const half = Array.from({ length: 13 }, (_, i): Pt => {
    const t = Math.PI + (i * Math.PI) / 12
    return [y + r * Math.cos(t), z + r * 1.4 * Math.sin(t)]
  })
  return (
    <g>
      <Box p={p} b={[6.4, 7.2, 0.6, small ? 8.2 : 7.8, 8.2, 3]} hue="steel" shine={false} />
      <Face p={p} at={{ z }} points={rect(X0, y - r, X1 + 0.3, y + r)} {...solid('steel', 3)} />
      <Face p={p} at={{ x: X1 + 0.3 }} points={half} {...solid('steel', 3)} />
      <Face
        p={p}
        at={{ y: y + r }}
        points={rect(X0, z - r * 1.4, X1 + 0.3, z)}
        {...solid('steel', small ? 2 : 1)}
      />
    </g>
  )
}

/** A folded sheet over the ridge. */
function Cap({ p, d, h }: { p: Proj; d: number; h: number }) {
  const fall = (d * 5) / 4
  return (
    <g>
      <Face
        p={p}
        at={{ x: X1 + 0.3 }}
        points={[
          [4 + d, 8 + h - fall],
          [4, 8 + h],
          [4 - d, 8 + h - fall],
          [4 - d, 8 - fall],
          [4, 8],
          [4 + d, 8 - fall],
        ]}
        {...solid('steel', 3)}
      />
      <polygon
        {...solid('steel', 1)}
        points={pts(
          p(X0, 4 + d, 8 + h - fall),
          p(X1 + 0.3, 4 + d, 8 + h - fall),
          p(X1 + 0.3, 4, 8 + h),
          p(X0, 4, 8 + h),
        )}
      />
    </g>
  )
}

const C = isoFit([0, 0, 0, 10, 10, 7.6])
const CS = isoFit([0, 0, 0, 10, 10, 7.6], 16)

/** Four slopes round an open yard, the sketched yard in magenta. */
function Courtyard({ p }: { p: Proj }) {
  const small = useSmall()
  const [e, z0, z1] = [2.3, 3.6, 6.2]
  const yard = onFace(p, { z: z1 }, rect(e, e, 10 - e, 10 - e))
  const q = (a: number, b: number, z: number) => p(a, b, z)
  return (
    <g>
      <Box p={p} b={[0.7, 0.7, 0, 9.3, 9.3, z0 + 0.4]} hue="plaster" shine={false} />
      <polygon
        {...solid('roof', 1)}
        points={pts(q(0, 0, z0), q(10, 0, z0), q(10 - e, e, z1), q(e, e, z1))}
      />
      <polygon
        {...solid('roof', 1)}
        points={pts(q(0, 0, z0), q(0, 10, z0), q(e, 10 - e, z1), q(e, e, z1))}
      />
      <polygon points={pts(...yard)} fill={c('grass', 1)} />
      <polygon
        {...solid('plaster', 2)}
        points={pts(q(e, e, z1), q(10 - e, e, z1), q(10 - e, e + 1.2, z1), q(e + 1.6, e + 1.2, z1))}
      />
      <polygon
        {...solid('plaster', 3)}
        points={pts(q(e, e, z1), q(e, 10 - e, z1), q(e + 1.6, 10 - e, z1), q(e + 1.6, e + 1.2, z1))}
      />
      <polygon
        {...solid('roof', 2)}
        points={pts(q(0, 10, z0), q(10, 10, z0), q(10 - e, 10 - e, z1), q(e, 10 - e, z1))}
      />
      <polygon
        {...solid('roof', 3)}
        points={pts(q(10, 0, z0), q(10, 10, z0), q(10 - e, 10 - e, z1), q(10 - e, e, z1))}
      />
      <polygon points={pts(...yard)} stroke={c('magenta')} strokeWidth={small ? 1.25 : 1.75} />
    </g>
  )
}

const W = isoFit([0, 0, 0, 10, 8, 9.6])
const WS = isoFit([0, 0, 0, 10, 8, 9.6], 16)

/** A lean-to roof against a taller wall, the wall line where they meet. */
function WallLine({ p }: { p: Proj }) {
  const small = useSmall()
  const at = (x: number, t: number): Pt => p(x, 8 - 5.6 * t, 2.6 + 3.9 * t)
  return (
    <g>
      <Box p={p} b={[0, 0, 0, 10, 2.4, 9.6]} hue="concrete" />
      <Face
        p={p}
        at={{ x: 9.5 }}
        points={[
          [2.4, 0],
          [7.4, 0],
          [7.4, 3],
          [2.4, 6.4],
        ]}
        {...solid('plaster', 3)}
      />
      <Face p={p} at={{ y: 7.4 }} points={rect(0.5, 0, 9.5, 3)} {...solid('plaster')} />
      <polygon {...solid('roof')} points={pts(at(0, 0), at(10, 0), at(10, 1), at(0, 1))} />
      <polygon
        {...solid('roof', 3)}
        points={pts(at(10, 0), at(10, 1), p(10, 2.4, 5.5), p(10, 8, 1.6))}
      />
      <polygon
        {...solid('roof', 2)}
        points={pts(at(0, 0), at(10, 0), p(10, 8, 1.6), p(0, 8, 1.6))}
      />
      {!small &&
        [0.35, 0.65].map((t) => (
          <polyline
            key={t}
            points={pts(at(0.3, t), at(9.7, t))}
            stroke={c('roof', 1)}
            strokeWidth={0.8}
          />
        ))}
      <polyline
        points={pts(at(0, 1), at(10, 1))}
        stroke={c('magenta')}
        strokeWidth={small ? 1.75 : 2.25}
      />
    </g>
  )
}

/** The house with its peak taken off flat at the break line. */
function Break({ p }: { p: Proj }) {
  const small = useSmall()
  const t = 0.55
  const [y, z] = [8 - 4 * t, 3 + 5 * t]
  const ghosted = {
    stroke: c('slate', 3),
    strokeDasharray: small ? '1.5 1' : '2 2',
    strokeLinecap: 'butt' as const,
  }
  return (
    <g>
      <Face p={p} at={{ y: 7.2 }} points={rect(0, 0.6, 8.4, 4)} {...solid('plaster')} />
      <Face
        p={p}
        at={{ x: 8.4 }}
        points={[
          [0.8, 0.6],
          [7.2, 0.6],
          [7.2, 4],
          [y, z - 0.2],
          [8 - y, z - 0.2],
          [0.8, 4],
        ]}
        {...solid('plaster', 3)}
      />
      <polygon {...solid('roof', 1)} points={pts(...onFace(p, { z }, rect(X0, 8 - y, X1, y)))} />
      <polygon
        {...solid('roof')}
        points={pts(on(p, X0, 0), on(p, X1, 0), on(p, X1, t), on(p, X0, t))}
      />
      <polygon
        {...solid('roof', 3)}
        points={pts(
          p(X1, 8, 3),
          p(X1, y, z),
          p(X1, 8 - y, z),
          p(X1, 0, 3),
          p(X1, 0.9, 3),
          p(X1, 8 - y + 0.3, z - 0.9),
          p(X1, y - 0.3, z - 0.9),
          p(X1, 7.1, 3),
        )}
      />
      {!small && (
        <Path3
          p={p}
          v={[
            [X0, y, z],
            [X0, 4, 8],
            [X1, 4, 8],
            [X1, y, z],
          ]}
          {...ghosted}
        />
      )}
      <polyline
        points={pts(on(p, X0, t), on(p, X1, t))}
        stroke={c('magenta')}
        strokeWidth={small ? 1.75 : 2.25}
      />
    </g>
  )
}

export const ICONS: IconDrawings = {
  dormer: {
    lg: () => (
      <House p={L} rows={[]}>
        <Dormer p={L} x0={1.2} x1={6} />
      </House>
    ),
    sm: () => (
      <House p={S}>
        <Dormer p={S} x0={1.4} x1={6.4} />
      </House>
    ),
  },
  fascia: {
    lg: () => (
      <House p={L}>
        <Fascia p={L} h={1.5} />
      </House>
    ),
    sm: () => (
      <House p={S}>
        <Fascia p={S} h={1.8} />
      </House>
    ),
  },
  gutter: {
    lg: () => (
      <House p={L}>
        <Gutter p={L} r={0.9} />
      </House>
    ),
    sm: () => (
      <House p={S}>
        <Gutter p={S} r={1.3} />
      </House>
    ),
  },
  'ridge-cap': {
    lg: () => (
      <House p={L} rows={[0.2, 0.42]}>
        <Cap p={L} d={1.3} h={0.4} />
      </House>
    ),
    sm: () => (
      <House p={S}>
        <Cap p={S} d={1.6} h={0.4} />
      </House>
    ),
  },
  'roof-courtyard': { lg: () => <Courtyard p={C} />, sm: () => <Courtyard p={CS} /> },
  'roof-wall-line': {
    lg: () => <WallLine p={W} />,
    sm: () => <WallLine p={WS} />,
  },
  'roof-break': { lg: () => <Break p={L} />, sm: () => <Break p={S} /> },
}
