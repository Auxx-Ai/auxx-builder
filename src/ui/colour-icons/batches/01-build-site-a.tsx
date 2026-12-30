import {
  Box,
  type Bounds,
  c,
  Face,
  Grip,
  type Hue,
  type IconDrawings,
  isoFit,
  onFace,
  Path3,
  type Proj,
  type Pt,
  pts,
  R,
  rect,
  solid,
  Stroke,
  type Tone,
} from '../kit'

/* ------------------------------------------------------------------ shared by batches 01 to 36 */

const area = (v: readonly Pt[]) =>
  v.reduce((sum, [x, y], i) => {
    const [x2, y2] = v[(i + 1) % v.length]!
    return sum + x * y2 - x2 * y
  }, 0)

/** The side faces of a prism that show: the edges the back offset `d` leaves outward. */
function sides(v: readonly Pt[], d: Pt, hole: boolean) {
  const sign = Math.sign(area(v)) * (hole ? -1 : 1)
  return v.flatMap((a, i) => {
    const b = v[(i + 1) % v.length]!
    const [nx, ny] = [(b[1] - a[1]) * sign, (a[0] - b[0]) * sign]
    if (nx * d[0] + ny * d[1] <= 0.01) return []
    const tone: Tone = ny < -Math.abs(nx) * 0.9 ? 1 : nx > 0 ? 3 : 2
    return [{ q: [a, b, [b[0] + d[0], b[1] + d[1]], [a[0] + d[0], a[1] + d[1]]] as Pt[], tone }]
  })
}

/**
 * A flat outline in the picture, pushed back by `d`: any plate, letter or slab with holes through
 * it. What is behind a hole stays visible. `smooth` leaves the lines between the sides out (rounds).
 */
export function Prism({
  front,
  holes = [],
  d,
  hue,
  face,
  inside = hue,
  edge = c(hue, 'e'),
  smooth = false,
  skin = true,
}: {
  front: readonly Pt[]
  holes?: readonly (readonly Pt[])[]
  d: Pt
  hue: Hue
  face: Tone
  inside?: Hue
  edge?: string
  smooth?: boolean
  /** Off when a box below already shows the outer sides. */
  skin?: boolean
}) {
  const outer = skin ? sides(front, d, false) : []
  const loop = (v: readonly Pt[]) => `M${pts(...v)} Z`
  return (
    <g>
      {holes.flatMap((h) =>
        sides(h, d, true).map(({ q, tone }) => (
          <polygon
            key={pts(...q)}
            points={pts(...q)}
            {...solid(inside, tone)}
            {...(smooth && { stroke: c(inside, tone), strokeWidth: 0.4 })}
          />
        )),
      )}
      {smooth && (
        <path
          d={outer.map(({ q }) => loop(q)).join(' ')}
          fill={edge}
          stroke={edge}
          strokeWidth={1.2}
        />
      )}
      {outer.map(({ q, tone }) => (
        <polygon
          key={pts(...q)}
          points={pts(...q)}
          fill={c(hue, tone)}
          stroke={smooth ? c(hue, tone) : edge}
          strokeWidth={smooth ? 0.2 : 1}
        />
      ))}
      <path
        d={[front, ...holes].map(loop).join(' ')}
        fillRule="evenodd"
        fill={c(hue, face)}
        stroke={edge}
      />
    </g>
  )
}

/** A circle (or an oval) round (a, b) on a face, as points. */
export const disc = (
  p: Proj,
  at: { x: number } | { y: number } | { z: number },
  a: number,
  b: number,
  r: number,
  rb = r,
): Pt[] =>
  onFace(
    p,
    at,
    Array.from({ length: 36 }, (_, i): Pt => {
      const t = (i * Math.PI) / 18
      return [a + r * Math.cos(t), b + rb * Math.sin(t)]
    }),
  )

/** The step in the picture from (0, 0, 0) to a model offset. */
export const step = (p: Proj, x: number, y: number, z: number): Pt => {
  const [a, b] = [p(0, 0, 0), p(x, y, z)]
  return [b[0] - a[0], b[1] - a[1]]
}

/** A wall along x with one rectangular hole [x0, z0, x1, z1] through it, `depth` deep to see. */
export function HoledWall({
  p,
  size: [l, w, h],
  hole,
  hue,
}: {
  p: Proj
  size: readonly [number, number, number]
  hole: readonly [number, number, number, number]
  hue: Hue
}) {
  return (
    <Prism
      front={onFace(p, { y: w }, rect(0, 0, l, h))}
      holes={[onFace(p, { y: w }, rect(...hole))]}
      d={step(p, 0, -w, 0)}
      hue={hue}
      face={2}
    />
  )
}

/** A slab [x0, y0, z0, x1, y1, z1] with a rectangular hole, closed by `floor` where one is given. */
export function HoledSlab({
  p,
  b: [x0, y0, z0, x1, y1, z1],
  hole,
  hue,
  inside,
  floor,
  depth = z1 - z0,
  edge,
}: {
  p: Proj
  b: Bounds
  hole: readonly [number, number, number, number]
  hue: Hue
  inside?: Hue
  floor?: string
  depth?: number
  edge?: string
}) {
  const top = onFace(p, { z: z1 }, rect(...hole))
  return (
    <g>
      <Box p={p} b={[x0, y0, z0, x1, y1, z1]} hue={hue} />
      <polygon points={pts(...top)} fill={floor ?? c('device', 3)} />
      <Prism
        front={onFace(p, { z: z1 }, rect(x0, y0, x1, y1))}
        holes={[top]}
        d={step(p, 0, 0, -depth)}
        hue={hue}
        inside={inside}
        face={1}
        skin={false}
      />
      {edge && <polygon points={pts(...top)} stroke={edge} strokeWidth={1.5} />}
    </g>
  )
}

/* ------------------------------------------------------------------ this batch */

const gbl = isoFit([0, 0, 0, 12, 9, 6.4])
const gbs = isoFit([0, 0, 0, 12, 9, 7], 16)
const sfl = isoFit([0, 0, 0, 10, 10, 6])
const sfs = isoFit([0, 0, 0, 10, 10, 6.5], 16)
const wl = isoFit([0, 0, 0, 10, 3, 8.4])
const ws = isoFit([0, 0, 0, 10, 3, 8.6], 16)
const wil = isoFit([0, 0, 0, 10, 3.8, 8.4])
const rl = isoFit([0, 0, 0, 11, 5, 6.5])
const rs = isoFit([0, 0, 0, 10, 5, 6.5], 16)
const pl = isoFit([0, 0, 0, 10, 10, 5])
const psm = isoFit([0, 0, 0, 10, 10, 5.5], 16)

/** A concrete beam cast in the ground, its end out of the cut. */
function GradeBeam({ p, z, fine }: { p: Proj; z: number; fine: boolean }) {
  return (
    <g>
      <Box p={p} b={[0, 0, 0, 10, 9, 4.6]} hue="soil" top="grass" />
      <Face p={p} at={{ z }} points={rect(0, 3.2, 12, 6.6)} {...solid('concrete', 1)} />
      <Face
        p={p}
        at={{ y: 6.6 }}
        points={[
          [0, 4.6],
          [10, 4.6],
          [10, 0.8],
          [12, 0.8],
          [12, z],
          [0, z],
        ]}
        {...solid('concrete')}
      />
      <Face p={p} at={{ x: 12 }} points={rect(3.2, 0.8, 6.6, z)} {...solid('concrete', 3)} />
      {fine &&
        [
          [4.1, 1.9],
          [5.7, 1.9],
          [4.1, z - 1.1],
          [5.7, z - 1.1],
        ].map(([y, h]) => (
          <polygon
            key={`${y}-${h}`}
            points={pts(...disc(p, { x: 12 }, y!, h!, 0.5))}
            fill={c('rebar', 3)}
          />
        ))}
    </g>
  )
}

/** A slab on the ground whose edges turn down into it. */
function SlabFoundation({ p, h, e }: { p: Proj; h: number; e: number }) {
  const profile: Pt[] = [
    [0, 1.8],
    [e, 1.8],
    [e + 1.2, h - 2],
    [8.8 - e, h - 2],
    [10 - e, 1.8],
    [10, 1.8],
    [10, h],
    [0, h],
  ]
  return (
    <g>
      <Box p={p} b={[0, 0, 0, 10, 10, h]} hue="soil" top="concrete" shine={false} />
      <Face p={p} at={{ y: 10 }} points={profile} {...solid('concrete')} />
      <Face p={p} at={{ x: 10 }} points={profile} {...solid('concrete', 3)} />
      <Face p={p} at={{ z: h }} points={rect(0, 0, 10, 10)} {...solid('concrete', 1)} />
    </g>
  )
}

/** Ground: a block of soil under a grass hill, on the 32 grid. */
const HILL =
  'M1.5 18.5 C6.5 16.5 7 5.5 13 5.5 C18 5.5 18 12 22 12 C26 12 26.5 17 30.5 18.5 Q22.5 21 16 25.5 Q9 20.5 1.5 18.5 Z'
const HILL_S =
  'M0.75 9.25 C3.25 8.5 3.5 2.5 6.5 2.5 C9 2.5 9 6 11 6 C13 6 13.25 8.5 15.25 9.25 Q11 10.5 8 12.5 Q5 10.5 0.75 9.25 Z'
const Hill = () => (
  <g>
    <path d="M1.5 18.5 Q9 20.5 16 25.5 V30.5 L1.5 23.5 Z" {...solid('soil')} />
    <path d="M30.5 18.5 Q22.5 21 16 25.5 V30.5 L30.5 23.5 Z" {...solid('soil', 3)} />
    <path d={HILL} fill={c('grass', 1)} />
    <path
      d="M13 5.5 C18 5.5 18 12 22 12 C26 12 26.5 17 30.5 18.5 Q22.5 21 16 25.5 C18.5 19 17.5 11 13 5.5 Z"
      fill={c('grass', 2)}
    />
    <path d={HILL} stroke={c('grass', 'e')} />
  </g>
)
const HillS = () => (
  <g>
    <path d="M0.75 9.25 Q5 10.5 8 12.5 V15.25 L0.75 11.75 Z" {...solid('soil')} />
    <path d="M15.25 9.25 Q11 10.5 8 12.5 V15.25 L15.25 11.75 Z" {...solid('soil', 3)} />
    <path d={HILL_S} fill={c('grass', 1)} />
    <path
      d="M6.5 2.5 C9 2.5 9 6 11 6 C13 6 13.25 8.5 15.25 9.25 Q11 10.5 8 12.5 C9.25 9.5 8.75 5.5 6.5 2.5 Z"
      fill={c('grass', 2)}
    />
    <path d={HILL_S} stroke={c('grass', 'e')} />
  </g>
)

/** One layer of a contour model: a rounded sheet with its rim. */
function Terrace({ x, y, rx, h }: { x: number; y: number; rx: number; h: number }) {
  const ry = rx / 2
  return (
    <g>
      <path
        d={`M${x - rx} ${y} V${y + h} A${rx} ${ry} 0 0 0 ${x + rx} ${y + h} V${y} Z`}
        {...solid('grass', 3)}
      />
      <ellipse cx={x} cy={y} rx={rx} ry={ry} {...solid('grass', 1)} />
    </g>
  )
}

export const ICONS: IconDrawings = {
  'grade-beam': {
    lg: () => <GradeBeam p={gbl} z={6.4} fine />,
    sm: () => <GradeBeam p={gbs} z={7} fine={false} />,
  },
  'slab-foundation': {
    lg: () => <SlabFoundation p={sfl} h={6} e={1.6} />,
    sm: () => <SlabFoundation p={sfs} h={6.5} e={1.8} />,
  },
  opening: {
    lg: () => (
      <>
        <HoledWall p={wl} size={[10, 3, 8.4]} hole={[2.2, 1.6, 8, 6.8]} hue="plaster" />
        <Face
          p={wl}
          at={{ y: 3 }}
          points={rect(2.2, 1.6, 8, 6.8)}
          stroke={c('blue', 3)}
          strokeWidth={1.75}
        />
      </>
    ),
    sm: () => (
      <>
        <HoledWall p={ws} size={[10, 3, 8.6]} hole={[2.2, 1.8, 8.2, 7]} hue="plaster" />
        <Face
          p={ws}
          at={{ y: 3 }}
          points={rect(2.2, 1.8, 8.2, 7)}
          stroke={c('blue', 3)}
          strokeWidth={1.25}
        />
      </>
    ),
  },
  window: {
    lg: () => (
      <>
        <Box p={wil} b={[0, 0, 0, 10, 3, 8.4]} hue="plaster" />
        <Face p={wil} at={{ y: 3 }} points={rect(1.8, 2.2, 8.2, 7)} {...solid('paper', 1)} />
        <Face p={wil} at={{ y: 3 }} points={rect(2.5, 2.9, 4.65, 6.3)} {...solid('glass', 2)} />
        <Face p={wil} at={{ y: 3 }} points={rect(5.35, 2.9, 7.5, 6.3)} {...solid('glass', 2)} />
        <Face
          p={wil}
          at={{ y: 3 }}
          points={[
            [2.8, 4.2],
            [2.8, 6],
            [4.2, 6],
          ]}
          fill={c('glass', 0)}
        />
        <Face
          p={wil}
          at={{ y: 3 }}
          points={[
            [5.65, 4.2],
            [5.65, 6],
            [7.05, 6],
          ]}
          fill={c('glass', 0)}
        />
        <Box p={wil} b={[1.2, 3, 1.4, 8.8, 3.8, 2.2]} hue="paper" shine={false} />
      </>
    ),
    sm: () => (
      <>
        <Box p={ws} b={[0, 0, 0, 10, 3, 8.6]} hue="plaster" />
        <Face
          p={ws}
          at={{ y: 3 }}
          points={rect(1.9, 2, 8.2, 7)}
          fill={c('glass', 2)}
          stroke={c('glass', 'e')}
        />
        <Path3
          p={ws}
          v={[
            [5.05, 3, 2.4],
            [5.05, 3, 6.6],
          ]}
          stroke={c('paper', 1)}
          strokeLinecap="butt"
        />
      </>
    ),
  },
  ramp: {
    lg: () => (
      <>
        <Prism
          front={onFace(rl, { y: 5 }, [
            [0, 0],
            [11, 0],
            [11, 0.8],
            [2.4, 6.5],
            [0, 6.5],
          ])}
          d={step(rl, 0, -5, 0)}
          hue="concrete"
          face={2}
        />
        <polygon
          points={pts(
            ...(
              [
                [9.4, 2],
                [9.4, 3],
                [6, 3],
                [6, 3.9],
                [3.6, 2.5],
                [6, 1.1],
                [6, 2],
              ] as const
            ).map(([x, y]) => rl(x, y, 0.8 + ((11 - x) * 5.7) / 8.6)),
          )}
          fill={c('blue', 3)}
        />
      </>
    ),
    sm: () => (
      <>
        <Prism
          front={onFace(rs, { y: 5 }, [
            [0, 0],
            [10, 0],
            [10, 1],
            [2.4, 6.5],
            [0, 6.5],
          ])}
          d={step(rs, 0, -5, 0)}
          hue="concrete"
          face={2}
        />
        <polygon
          points={pts(
            ...(
              [
                [8.6, 1.9],
                [8.6, 3.1],
                [6, 3.1],
                [6, 4.1],
                [3.3, 2.5],
                [6, 0.9],
                [6, 1.9],
              ] as const
            ).map(([x, y]) => rs(x, y, 1 + ((10 - x) * 5.5) / 7.6)),
          )}
          fill={c('blue', 3)}
        />
      </>
    ),
  },
  toposolid: { lg: () => <Hill />, sm: () => <HillS /> },
  'toposolid-contours': {
    lg: () => (
      <>
        <path d="M1.5 17.5 L16 24.75 V30.5 L1.5 23.25 Z" {...solid('soil')} />
        <path d="M30.5 17.5 L16 24.75 V30.5 L30.5 23.25 Z" {...solid('soil', 3)} />
        <path d="M16 10.25 L30.5 17.5 L16 24.75 L1.5 17.5 Z" {...solid('grass', 1)} />
        <Terrace x={16} y={15} rx={12} h={2} />
        <Terrace x={15.25} y={11.25} rx={8.5} h={2} />
        <Terrace x={14.5} y={7.75} rx={5} h={2} />
      </>
    ),
    sm: () => (
      <>
        <path d="M0.75 8.75 L8 12.4 V15.25 L0.75 11.6 Z" {...solid('soil')} />
        <path d="M15.25 8.75 L8 12.4 V15.25 L15.25 11.6 Z" {...solid('soil', 3)} />
        <path d="M8 5.1 L15.25 8.75 L8 12.4 L0.75 8.75 Z" {...solid('grass', 1)} />
        <Terrace x={8} y={6.75} rx={5.75} h={1.25} />
        <Terrace x={7.5} y={3.75} rx={3.25} h={1.5} />
      </>
    ),
  },
  'toposolid-points': {
    lg: () => (
      <>
        <Hill />
        {(
          [
            [13, 5.75],
            [9, 14.5],
            [22.5, 12.5],
            [16.5, 19],
            [3.5, 18.75],
            [28.5, 18.75],
          ] as const
        ).map(([x, y]) => (
          <Grip key={x} x={x} y={y} r={2.1} round />
        ))}
      </>
    ),
    sm: () => (
      <>
        <HillS />
        {(
          [
            [6.5, 2.75],
            [3.75, 8.5],
            [11.5, 6.5],
            [8, 10.75],
          ] as const
        ).map(([x, y]) => (
          <Grip key={x} x={x} y={y} r={1.35} round />
        ))}
      </>
    ),
  },
  pad: {
    lg: () => <Pad p={pl} z={5} d={1.4} />,
    sm: () => (
      <>
        <Box p={psm} b={[0, 0, 0, 10, 10, 5.5]} hue="soil" top="grass" />
        <Face p={psm} at={{ z: 5.5 }} points={rect(2.6, 2.6, 7.6, 7.6)} fill={c('concrete', 0)} />
        <Path3
          p={psm}
          v={[
            [2.3, 7.8, 5.5],
            [2.3, 2.3, 5.5],
            [7.8, 2.3, 5.5],
          ]}
          stroke={c('soil', 'e')}
        />
      </>
    ),
  },
  'label-contours': {
    lg: () => (
      <>
        <Stroke
          hue="grass"
          tone={3}
          edge={false}
          w={2}
          d="M1.5 5.5 C8 1 14 9 20 5.5 S28 3 30.5 4.5 M1.5 28.5 C8 24 14 31.5 20 28 S28 25.5 30.5 27"
        />
        <Stroke
          hue="grass"
          tone={3}
          edge={false}
          w={2}
          d="M1.5 17.5 C4 15.5 6 15.5 8 16 M24 16.5 C27 15 29 15 30.5 16"
        />
        <R x={6.5} y={10.5} w={19} h={12} r={2} hue="blue" tone={0} stroke={c('blue', 3)} />
        <path d="M11 14.5 L13 13 V20" stroke={c('blue', 3)} strokeWidth={2} />
        <rect
          x={16.5}
          y={13}
          width={4.5}
          height={7}
          rx={2.25}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
      </>
    ),
    sm: () => (
      <>
        <Stroke
          hue="grass"
          tone={3}
          d="M0.75 2.5 C4 0.5 7 4 10 2.5 S14 1.5 15.25 2 M0.75 14 C4 12 7 15.5 10 14 S14 13 15.25 13.5 M0.75 8.25 H15.25"
        />
        <rect x={2.5} y={5} width={11} height={6.5} rx={1} fill={c('blue', 3)} />
        <path d="M6 6.5 V10" stroke={c('blue', 0)} strokeWidth={1.25} strokeLinecap="butt" />
        <rect x={8.25} y={7} width={2} height={2.5} stroke={c('blue', 0)} />
      </>
    ),
  },
}

/** A level pad cut into the ground: soil at the cut, concrete at the bottom. */
function Pad({ p, z, d }: { p: Proj; z: number; d: number }) {
  const hole = onFace(p, { z }, rect(1.7, 1.7, 8.3, 8.3))
  return (
    <g>
      <Box p={p} b={[0, 0, 0, 10, 10, z]} hue="soil" shine={false} />
      <polygon points={pts(...hole)} fill={c('concrete', 1)} />
      <Prism
        front={onFace(p, { z }, rect(0, 0, 10, 10))}
        holes={[hole]}
        d={step(p, 0, 0, -d)}
        hue="grass"
        inside="soil"
        face={1}
        skin={false}
      />
    </g>
  )
}
