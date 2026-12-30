import {
  Arrow,
  Box,
  c,
  Dim,
  Face,
  ghost,
  type IconDrawings,
  isoFit,
  Path3,
  type Proj,
  pts,
  R,
  rect,
  Sheet,
  solid,
  Stroke,
} from '../kit'

/**
 * The reference set: the look every other batch follows. The first twelve, then one of each
 * remaining kind: a verb (Move), a view (Plan), a sidebar document (Folder), an object of the
 * estimator (Cost book).
 */

const wl = isoFit([0, 0, 0, 10, 3.6, 8])
const ws = isoFit([0, 0, 0, 10, 4.4, 8], 16)
const dl = isoFit([0, 0, 0, 10, 7.2, 8])
const ds = isoFit([0, 0, 0, 10, 7.6, 8.4], 16)
const fl = isoFit([0, 0, 0, 10, 10, 5])
const fs = isoFit([0, 0, 0, 10, 10, 5.5], 16)
const rl = isoFit([-0.8, -0.4, 0.2, 8.8, 7.8, 8.4])
const rs = isoFit([-0.8, -0.2, 0.4, 8.8, 7.8, 8.4], 16)
const cl = isoFit([0, 0, 0, 7, 7, 9.5])
const cs = isoFit([0, 0, 0, 7, 7, 9], 16)
const bl = isoFit([0, 0, 0, 10, 4.4, 7])
const bs = isoFit([0, 0, 0, 9, 5, 7.5], 16)
const sl = isoFit([0, 0, 0, 8, 6, 8])
const ss = isoFit([0, 0, 0, 7.5, 6, 8], 16)
const gl = isoFit([0, 0, 0, 11, 2.4, 8])
const gs = isoFit([0, 0, 0, 10, 2.6, 8], 16)
const tl = isoFit([0, 0, 0, 9, 9, 8.6])
const ts = isoFit([0, 0, 0, 9, 9, 8], 16)

/** Mortar on the wall's front face: courses at each height, staggered head joints between. */
function Bricks({ p, y }: { p: Proj; y: number }) {
  const line = { stroke: c('brick', 1), strokeWidth: 0.8, strokeLinecap: 'butt' as const }
  return (
    <g>
      {[2, 4, 6].map((z) => (
        <Path3
          key={z}
          p={p}
          v={[
            [0, y, z],
            [10, y, z],
          ]}
          {...line}
        />
      ))}
      {[0, 2, 4, 6].flatMap((z, i) =>
        (i % 2 ? [3.4, 6.8] : [1.7, 5.1, 8.5]).map((x) => (
          <Path3
            key={`${x}-${z}`}
            p={p}
            v={[
              [x, y, z],
              [x, y, z + 2],
            ]}
            {...line}
          />
        )),
      )}
    </g>
  )
}

/** The outline of a box again, over details drawn on its faces. */
const outline = (p: Proj, x: number, y: number, z: number) =>
  pts(p(0, 0, z), p(x, 0, z), p(x, 0, 0), p(x, y, 0), p(0, y, 0), p(0, y, z))

/** A flight going down toward +x: the string as one face, treads light, risers dark. */
function Flight({ p, n, l, w, h }: { p: Proj; n: number; l: number; w: number; h: number }) {
  const [go, rise] = [l / n, h / n]
  const string = [
    [0, 0],
    [0, h],
    ...Array.from({ length: n }, (_, i) => [
      [(i + 1) * go, h - i * rise],
      [(i + 1) * go, h - (i + 1) * rise],
    ]).flat(),
  ] as [number, number][]
  return (
    <g>
      {Array.from({ length: n }, (_, i) => (
        <g key={string[i * 2 + 1]!.join()}>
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
    </g>
  )
}

/** An I-beam along x: bottom flange, web, top flange. */
const beam = (p: Proj, l: number, w: number, h: number, t: number) => (
  <>
    <Box p={p} b={[0, 0, 0, l, w, t]} hue="steel" />
    <Box p={p} b={[0, w * 0.36, t, l, w * 0.64, h - t]} hue="steel" shine={false} />
    <Box p={p} b={[0, 0, h - t, l, w, h]} hue="steel" />
  </>
)

/** A gabled roof over plaster walls, the ridge along x. */
function House({ p, fine }: { p: Proj; fine: boolean }) {
  return (
    <g>
      <Face p={p} at={{ y: 7 }} points={rect(0, 0.4, 8, 3.6)} {...solid('plaster')} />
      <Face
        p={p}
        at={{ x: 8 }}
        points={[
          [0.2, 0.4],
          [7, 0.4],
          [7, 3.6],
          [3.7, 7.6],
          [0.2, 3.6],
        ]}
        {...solid('plaster', 3)}
      />
      {fine && <Face p={p} at={{ x: 8 }} points={rect(2.6, 2, 4.8, 4.4)} {...solid('glass', 1)} />}
      <polygon
        {...solid('roof')}
        points={pts(p(-0.8, 7.8, 2.9), p(8.8, 7.8, 2.9), p(8.8, 3.7, 8.4), p(-0.8, 3.7, 8.4))}
      />
      {fine &&
        [0.25, 0.5, 0.75].map((t) => (
          <Path3
            key={t}
            p={p}
            v={[
              [-0.5, 7.8 - 4.1 * t, 2.9 + 5.5 * t],
              [8.6, 7.8 - 4.1 * t, 2.9 + 5.5 * t],
            ]}
            stroke={c('roof', 1)}
            strokeWidth={0.8}
          />
        ))}
      {/* the verge: the roof's thickness along the gable */}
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
    </g>
  )
}

const railing = (p: Proj, l: number, w: number, posts: readonly number[]) => (
  <>
    <Box p={p} b={[0, 0, 0, l, w, 1.4]} hue="concrete" />
    <Face
      p={p}
      at={{ y: w / 2 }}
      points={rect(0.6, 2.2, l - 0.4, 6.4)}
      fill={c('glass', 1)}
      stroke={c('glass', 3)}
      strokeWidth={0.75}
    />
    {posts.map((x) => (
      <Box
        key={x}
        p={p}
        b={[x, w / 2 - 0.35, 1.4, x + 0.8, w / 2 + 0.35, 6.8]}
        hue="steel"
        shine={false}
      />
    ))}
    <Box p={p} b={[0, w / 2 - 0.7, 6.8, l, w / 2 + 0.7, 8]} hue="wood" />
  </>
)

export const ICONS: IconDrawings = {
  wall: {
    lg: () => (
      <>
        <Box p={wl} b={[0, 0, 0, 10, 3.6, 8]} hue="brick" shine={false} />
        <Face p={wl} at={{ z: 8 }} points={rect(0, 0, 10, 1.1)} fill={c('plaster', 1)} />
        <Face p={wl} at={{ z: 8 }} points={rect(0, 1.1, 10, 2.3)} fill={c('core', 1)} />
        <Face p={wl} at={{ x: 10 }} points={rect(0, 0, 1.1, 8)} fill={c('plaster', 3)} />
        <Face p={wl} at={{ x: 10 }} points={rect(1.1, 0, 2.3, 8)} fill={c('core', 3)} />
        <Bricks p={wl} y={3.6} />
        <polygon stroke={c('brick', 'e')} points={outline(wl, 10, 3.6, 8)} />
      </>
    ),
    sm: () => (
      <>
        <Box p={ws} b={[0, 0, 0, 10, 4.4, 8]} hue="brick" />
        <Face p={ws} at={{ z: 8 }} points={rect(0.4, 0.5, 10, 2.4)} fill={c('core', 1)} />
        <Face p={ws} at={{ x: 10 }} points={rect(0.5, 0.4, 2.4, 8)} fill={c('core', 3)} />
        <polygon stroke={c('brick', 'e')} points={outline(ws, 10, 4.4, 8)} />
      </>
    ),
  },
  door: {
    lg: () => (
      <>
        <Box p={dl} b={[0, 0, 0, 10, 3, 8]} hue="plaster" />
        <Face p={dl} at={{ y: 3 }} points={rect(3, 0, 8, 6.4)} {...solid('device', 3)} />
        <Face
          p={dl}
          at={{ y: 3 }}
          points={[
            [3.4, 0.2],
            [7.6, 0.2],
            [7.6, 2.2],
          ]}
          fill={c('device')}
        />
        <Face p={dl} at={{ x: 3 }} points={rect(3, 0, 7.2, 6.4)} {...solid('wood')} />
        <Face p={dl} at={{ x: 3 }} points={rect(4, 3.7, 6.2, 5.5)} fill={c('wood', 1)} />
        <Face p={dl} at={{ x: 3 }} points={rect(4, 0.9, 6.2, 2.7)} fill={c('wood', 1)} />
      </>
    ),
    sm: () => (
      <>
        <Box p={ds} b={[0, 0, 0, 10, 3.2, 8.4]} hue="plaster" />
        <Face p={ds} at={{ y: 3.2 }} points={rect(3.4, 0, 8.4, 6.6)} fill={c('device', 3)} />
        <Face p={ds} at={{ x: 3.4 }} points={rect(3.2, 0, 7.6, 6.6)} {...solid('wood')} />
      </>
    ),
  },
  floor: {
    lg: () => (
      <>
        <Box p={fl} b={[0, 0, 0, 10, 10, 3.4]} hue="concrete" shine={false} />
        <Box p={fl} b={[0, 0, 3.4, 10, 10, 5]} hue="tile" />
        {[10 / 3, 20 / 3].flatMap((t) => [
          <Path3
            key={`x${t}`}
            p={fl}
            v={[
              [t, 0.3, 5],
              [t, 9.7, 5],
            ]}
            stroke={c('tile', 3)}
            strokeWidth={0.8}
          />,
          <Path3
            key={`y${t}`}
            p={fl}
            v={[
              [0.3, t, 5],
              [9.7, t, 5],
            ]}
            stroke={c('tile', 3)}
            strokeWidth={0.8}
          />,
        ])}
      </>
    ),
    sm: () => (
      <>
        <Box p={fs} b={[0, 0, 0, 10, 10, 5.5]} hue="concrete" top="tile" />
        <Path3
          p={fs}
          v={[
            [5, 0.8, 5.5],
            [5, 9.2, 5.5],
          ]}
          stroke={c('tile', 3)}
          strokeWidth={0.75}
        />
        <Path3
          p={fs}
          v={[
            [0.8, 5, 5.5],
            [9.2, 5, 5.5],
          ]}
          stroke={c('tile', 3)}
          strokeWidth={0.75}
        />
      </>
    ),
  },
  roof: { lg: () => <House p={rl} fine />, sm: () => <House p={rs} fine={false} /> },
  column: {
    lg: () => (
      <>
        <Box p={cl} b={[0, 0, 0, 7, 7, 1.2]} hue="tile" />
        <Box p={cl} b={[1.7, 1.7, 1.2, 5.3, 5.3, 2.2]} hue="concrete" />
        <Box p={cl} b={[2.2, 2.2, 2.2, 4.8, 4.8, 9.5]} hue="concrete" />
      </>
    ),
    sm: () => (
      <>
        <Box p={cs} b={[0, 0, 0, 7, 7, 1.3]} hue="tile" />
        <Box p={cs} b={[1.9, 1.9, 1.3, 5.1, 5.1, 9]} hue="concrete" />
      </>
    ),
  },
  beam: { lg: () => beam(bl, 10, 4.4, 7, 1.4), sm: () => beam(bs, 9, 5, 7.5, 2) },
  stair: {
    lg: () => <Flight p={sl} n={4} l={8} w={6} h={8} />,
    sm: () => <Flight p={ss} n={3} l={7.5} w={6} h={8} />,
  },
  railing: {
    lg: () => railing(gl, 11, 2.4, [0.3, 5.1, 9.9]),
    sm: () => railing(gs, 10, 2.6, [0.3, 8.9]),
  },
  footing: {
    lg: () => (
      <>
        <Box p={tl} b={[0, 0, 0, 9, 9, 2.6]} hue="concrete" />
        <Box p={tl} b={[2.7, 2.7, 2.6, 6.3, 6.3, 6.4]} hue="concrete" />
        {[
          [3.6, 3.6],
          [5.4, 3.6],
          [3.6, 5.4],
          [5.4, 5.4],
        ].map(([x, y]) => (
          <Path3
            key={`${x}-${y}`}
            p={tl}
            v={[
              [x!, y!, 6.4],
              [x!, y!, 8.6],
            ]}
            stroke={c('rebar', 3)}
            strokeWidth={1.6}
          />
        ))}
      </>
    ),
    sm: () => (
      <>
        <Box p={ts} b={[0, 0, 0, 9, 9, 3]} hue="concrete" />
        <Box p={ts} b={[2.6, 2.6, 3, 6.4, 6.4, 8]} hue="concrete" />
      </>
    ),
  },
  align: {
    lg: () => (
      <>
        <R x={5.5} y={4.5} w={23} h={7} r={1} hue="slate" tone={1} />
        <rect x={5.5} y={20.5} width={16} height={7} rx={1} {...ghost()} />
        <R x={12.5} y={20.5} w={17} h={7} r={1} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Arrow from={[18, 16]} to={[7, 16]} w={2.5} head={5} />
        <Stroke hue="blue" tone={3} edge={false} w={2} d="M4.5 1.5 V30.5" />
      </>
    ),
    sm: () => (
      <>
        <R x={2.5} y={1.5} w={12} h={3} hue="slate" tone={1} />
        <R x={6.5} y={11.5} w={8} h={3} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Arrow from={[10, 8]} to={[3, 8]} />
        <path d="M1.5 0.5 V15.5" stroke={c('blue', 3)} strokeWidth={1.25} />
      </>
    ),
  },
  'aligned-dimension': {
    lg: () => (
      <>
        <g transform="rotate(-30 16 16)">
          <R x={2} y={20.5} w={28} h={6} r={1} hue="slate" tone={1} />
        </g>
        <Dim a={[1.6, 17]} b={[21.6, 5.4]} ext={6} />
      </>
    ),
    sm: () => (
      <>
        <g transform="rotate(-30 8 8)">
          <R x={1} y={10} w={14} h={3.5} hue="slate" tone={1} />
        </g>
        <Dim a={[1.6, 8.2]} b={[10.8, 2.9]} ext={2.5} />
      </>
    ),
  },
  section: {
    lg: () => (
      <>
        <R x={10.5} y={2.5} w={20} h={27} r={1} hue="slate" tone={3} />
        <rect x={14} y={6} width={13} height={20} fill={c('paper', 1)} />
        <path
          d="M10 16 H31"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="5 2 1.5 2"
          strokeLinecap="butt"
        />
        <circle
          cx={7}
          cy={16}
          r={5.5}
          {...solid('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <path d="M1.5 16 A5.5 5.5 0 0 0 12.5 16 Z" fill={c('blue', 3)} />
      </>
    ),
    sm: () => (
      <>
        <R x={5.5} y={1.5} w={9} h={13} hue="slate" tone={3} />
        <rect x={7} y={3} width={6} height={10} fill={c('paper', 1)} />
        <path d="M6 8 H16" stroke={c('blue', 3)} strokeWidth={1.25} strokeDasharray="3 1.5" />
        <circle cx={3.5} cy={8} r={2.75} fill={c('blue', 0)} stroke={c('blue', 3)} />
        <path d="M0.75 8 A2.75 2.75 0 0 0 6.25 8 Z" fill={c('blue', 3)} />
      </>
    ),
  },
  move: {
    lg: () => (
      <>
        <rect x={2.5} y={18.5} width={14} height={11} rx={1} {...ghost()} />
        <R x={15.5} y={2.5} w={14} h={11} r={1} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Arrow from={[7, 25]} to={[20, 10.5]} />
      </>
    ),
    sm: () => (
      <>
        <path d="M6.5 14.5 H1.5 V9.5" {...ghost()} />
        <R x={7.5} y={1.5} w={7} h={6} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Arrow from={[3, 13]} to={[10, 5.5]} />
      </>
    ),
  },
  'plan-view': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path
          d="M6 26 V6 H26 V26 H17 M12 26 H6 M17 6 V12 M17 17 V26"
          stroke={c('device')}
          strokeWidth={3}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <path d="M12 26 V20.5 A5.5 5.5 0 0 0 6.5 26" {...solid('blue', 0)} stroke={c('blue', 3)} />
        <path d="M26 11 V20" stroke={c('glass')} strokeWidth={3} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path
          d="M7 13 H3 V3 H13 V13 H11 M8.5 3 V8"
          stroke={c('device')}
          strokeWidth={2}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <path d="M7.5 12.5 V9 M7.5 9 A3.5 3.5 0 0 1 11 12.5" stroke={c('blue', 3)} />
      </>
    ),
  },
  'doc-folder': {
    lg: () => (
      <>
        <path
          {...solid('gold', 3)}
          d="M1.5 25 V7 Q1.5 5.5 3 5.5 H11.5 L14.5 8.5 H27 Q28.5 8.5 28.5 10 V25 Z"
        />
        <path
          {...solid('gold', 1)}
          d="M3 27.5 Q1.5 27.5 1.5 26 V14 Q1.5 12.5 3 12.5 H29 Q30.5 12.5 30.5 14 V26 Q30.5 27.5 29 27.5 Z"
        />
        <path d="M3 14 H29" stroke={c('gold', 0)} strokeWidth={1.25} />
        <path d="M2.2 25 H29.8" stroke={c('gold')} strokeWidth={3} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('gold', 3)} d="M1.5 12 V3.5 H6 L7.5 5 H13.5 V12 Z" />
        <rect x={1.5} y={6.5} width={13} height={7} rx={0.75} {...solid('gold', 1)} />
      </>
    ),
  },
  'cost-book': {
    lg: () => (
      <>
        <path
          {...solid('teal', 3)}
          d="M6.5 30.5 Q3.5 30.5 3.5 27 V6 Q3.5 1.5 8 1.5 H28.5 V30.5 Z"
        />
        <path
          {...solid('paper', 2)}
          d="M7.5 28.5 Q5.5 28.5 5.5 26.5 Q5.5 24.5 7.5 24.5 H28.5 V28.5 Z"
        />
        <path
          {...solid('teal')}
          d="M3.5 27 V6 Q3.5 1.5 8 1.5 H28.5 V24.5 H7 Q3.5 24.5 3.5 27.5 Z"
        />
        <path d="M8 2.5 V24" stroke={c('teal', 3)} strokeWidth={1.5} strokeLinecap="butt" />
        <circle cx={18.5} cy={13} r={6} {...solid('gold', 1)} />
        <path
          d="M21 10.6 Q20.2 9.6 18.5 9.6 Q16.2 9.6 16.2 11.3 Q16.2 12.8 18.5 13 Q20.9 13.2 20.9 14.8 Q20.9 16.5 18.5 16.5 Q16.7 16.5 15.9 15.4 M18.5 8.4 V17.7"
          stroke={c('gold', 'e')}
          strokeWidth={1.25}
        />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('paper', 2)} d="M2.5 13 V12 H13.5 V14.5 H4 Q2.5 14.5 2.5 13 Z" />
        <path {...solid('teal')} d="M2.5 13 V3 Q2.5 1.5 4 1.5 H13.5 V12 H4 Q2.5 12 2.5 13.5 Z" />
        <circle cx={8.25} cy={6.75} r={3} fill={c('gold', 1)} />
        <path d="M8.25 5.25 V8.25" stroke={c('gold', 'e')} strokeWidth={1.25} />
      </>
    ),
  },
}
