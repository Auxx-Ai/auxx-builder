import {
  Bars,
  Box,
  c,
  Dim,
  Face,
  type Hue,
  type IconDrawings,
  isoFit,
  lerp,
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
import { Bend, Tube } from './17-mep-piping'

/**
 * The project tree. Drawn from the 16 px side: every row is one silhouette with about the same mass,
 * documents as sheets, model categories as solids.
 */

const fit = (x: number, y: number, z: number) => ({
  lg: isoFit([0, 0, 0, x, y, z]),
  sm: isoFit([0, 0, 0, x, y, z], 16),
})
const useProj = (f: { lg: Proj; sm: Proj }) => (useSmall() ? f.sm : f.lg)

const circle = (a: number, b: number, r: number, n = 24): Pt[] =>
  Array.from({ length: n }, (_, i) => {
    const t = (i / n) * 2 * Math.PI
    return [a + r * Math.cos(t), b + r * Math.sin(t)]
  })

/** The level head: a circle with two filled quarters. */
const Head = ({ x, y, r, w }: { x: number; y: number; r: number; w: number }) => (
  <>
    <circle cx={x} cy={y} r={r} fill={c('blue', 0)} />
    <path
      d={`M${x} ${y} V${y - r} A${r} ${r} 0 0 1 ${x + r} ${y} Z M${x} ${y} V${y + r} A${r} ${r} 0 0 1 ${x - r} ${y} Z`}
      fill={c('blue', 3)}
    />
    <circle cx={x} cy={y} r={r} stroke={c('blue', 3)} strokeWidth={w} />
  </>
)

/** Plan walls on a sheet. */
const Walls = ({ d, w }: { d: string; w: number }) => (
  <path d={d} stroke={c('device')} strokeWidth={w} strokeLinecap="butt" strokeLinejoin="miter" />
)

const objects = fit(10, 10, 9)
const Objects = () => {
  const p = useProj(objects)
  return (
    <>
      <Box p={p} b={[0, 0, 0, 5, 5, 9]} hue="slate" />
      <Box p={p} b={[5.4, 0, 0, 10, 4.6, 4.6]} hue="roof" />
      <Box p={p} b={[0, 5.4, 0, 4.6, 10, 4.6]} hue="wood" />
    </>
  )
}

const cube = fit(10, 10, 10)
const family = { lg: isoFit([0, 0, 0, 10, 10, 10]), sm: isoFit([0, 0, 0, 10, 10, 10], 16) }
/** The cube, smaller and to the upper right, so its dimensions fit on the left and below. */
const FamilyBox = () => {
  const p = useProj(family)
  const small = useSmall()
  return (
    <g transform={small ? 'translate(3.7 -0.05) scale(0.75)' : 'translate(7.6 0.4) scale(0.75)'}>
      <g strokeWidth={small ? 1.33 : 1.3}>
        <Box p={p} b={[0, 0, 0, 10, 10, 10]} hue="wood" />
      </g>
    </g>
  )
}

const garage = fit(11.5, 2.6, 8)
const GarageDoor = () => {
  const p = useProj(garage)
  const small = useSmall()
  const [x0, x1, h] = small ? [1.8, 9.9, 6] : [1.5, 10, 6.2]
  const lines = small ? [2, 4] : [1.55, 3.1, 4.65]
  return (
    <>
      <Box p={p} b={[0, 0, 0, 11.5, 2.6, 8]} hue="plaster" />
      <Face p={p} at={{ y: 2.6 }} points={rect(x0, 0, x1, h)} {...solid('steel', 1)} />
      {!small &&
        [2.1, 4.7, 7.3].map((x) => (
          <Face
            key={x}
            p={p}
            at={{ y: 2.6 }}
            points={rect(x, 5, x + 2, 5.9)}
            fill={c('device', 3)}
          />
        ))}
      {lines.map((z) => (
        <Path3
          key={z}
          p={p}
          v={[
            [x0 + 0.3, 2.6, z],
            [x1 - 0.3, 2.6, z],
          ]}
          stroke={c('steel', 3)}
          strokeWidth={small ? 1 : 1.1}
          strokeLinecap="butt"
        />
      ))}
    </>
  )
}

const cabinet = fit(10, 7, 8.5)
const Cabinet = () => {
  const p = useProj(cabinet)
  const small = useSmall()
  return (
    <>
      <Box p={p} b={[0.5, 0.5, 0, 9.5, 6.5, 7]} hue="wood" shine={false} />
      {!small &&
        [
          [1.1, 4.6],
          [5.4, 8.9],
        ].map(([a, b]) => (
          <Face
            key={a}
            p={p}
            at={{ y: 6.5 }}
            points={rect(a!, 0.8, b!, 6)}
            fill={c('wood', 1)}
            stroke={c('wood', 3)}
            strokeWidth={0.8}
          />
        ))}
      {small && (
        <Path3
          p={p}
          v={[
            [5, 6.5, 0.3],
            [5, 6.5, 7],
          ]}
          stroke={c('wood', 'e')}
        />
      )}
      {(small ? [3.6, 6.4] : [3.9, 6.1]).map((x) => (
        <Path3
          key={x}
          p={p}
          v={[
            [x, 6.5, small ? 3 : 3],
            [x, 6.5, small ? 4.8 : 4.7],
          ]}
          stroke={c('wood', small ? 0 : 'e')}
          strokeWidth={small ? 1 : 1.4}
        />
      ))}
      <Box p={p} b={[0, 0, 7, 10, 7, 8.5]} hue="concrete" />
    </>
  )
}

const shelf = fit(8.6, 4.6, 9)
/** One bay of the bookcase, open to the left front: its back, left side and the board below. */
const Bay = ({ p, z0, z1 }: { p: Proj; z0: number; z1: number }) => {
  const [a, b] = [0.9, 7.7]
  const t = Math.min(3, z1 - z0)
  const at = { y: 4.6 }
  return (
    <>
      <Face p={p} at={at} points={rect(a, z0, b, z1)} fill={c('wood', 3)} />
      <Face
        p={p}
        at={at}
        points={[
          [a, z0],
          [b, z0],
          [b, z0 + t],
          [a + t, z0 + t],
        ]}
        fill={c('wood', 1)}
      />
      <Face
        p={p}
        at={at}
        points={[
          [a, z0],
          [a + t, z0 + t],
          [a + t, z1],
          [a, z1],
        ]}
        fill={c('wood', 'e')}
      />
    </>
  )
}
const Shelf = () => {
  const p = useProj(shelf)
  const small = useSmall()
  const at = { y: 4.6 }
  const frame = (z0: number, z1: number) => (
    <Face p={p} at={at} points={rect(0.9, z0, 7.7, z1)} stroke={c('wood', 'e')} strokeWidth={0.9} />
  )
  return (
    <>
      <Box p={p} b={[0, 0, 0, 8.6, 4.6, 9]} hue="wood" />
      {!small && <Bay p={p} z0={0.9} z1={4.4} />}
      {!small && <Bay p={p} z0={5.3} z1={8.1} />}
      {small ? (
        <>
          <Face p={p} at={at} points={rect(0.9, 0.9, 7.7, 4.1)} fill={c('wood', 'e')} />
          <Face p={p} at={at} points={rect(0.9, 5.1, 7.7, 8.1)} fill={c('wood', 'e')} />
          <Face p={p} at={at} points={rect(3.9, 0.9, 7, 3.4)} fill={c('card', 1)} />
          <Face p={p} at={at} points={rect(1.7, 5.1, 4.8, 7.6)} fill={c('teal')} />
        </>
      ) : (
        <>
          <Box p={p} b={[2.9, 3.4, 0.9, 6.2, 4.5, 2.9]} hue="card" shine={false} />
          <Box p={p} b={[1.8, 4, 5.3, 2.9, 4.5, 7.4]} hue="teal" shine={false} />
          <Box p={p} b={[2.9, 4, 5.3, 4, 4.5, 7]} hue="roof" shine={false} />
          <Box p={p} b={[4, 4, 5.3, 5.1, 4.5, 7.4]} hue="teal" shine={false} />
        </>
      )}
      {!small && frame(0.9, 4.4)}
      {!small && frame(5.3, 8.1)}
    </>
  )
}

const bench = fit(10.5, 5.5, 9.6)
const Workbench = () => {
  const p = useProj(bench)
  const small = useSmall()
  const l = small ? 1.7 : 1.3
  const leg = (x: number, y: number) => (
    <Box p={p} b={[x, y, 0, x + l, y + l, 4]} hue="steel" shine={false} />
  )
  return (
    <>
      {!small && leg(0.3, 0.3)}
      {leg(10.2 - l, 0.3)}
      {!small && <Box p={p} b={[0.6, 0.6, 1, 9.9, 4.9, 1.7]} hue="steel" />}
      {leg(0.3, 5.2 - l)}
      {leg(10.2 - l, 5.2 - l)}
      <Box p={p} b={[0, 0, 5, 10.5, 0.9, 9.6]} hue="slate" />
      {!small && (
        <>
          <Path3
            p={p}
            v={[
              [2.6, 0.9, 6.6],
              [2.6, 0.9, 8.6],
            ]}
            stroke={c('device', 3)}
            strokeWidth={1.8}
          />
          <Path3
            p={p}
            v={[
              [5, 0.9, 7],
              [5, 0.9, 8.6],
            ]}
            stroke={c('device', 3)}
            strokeWidth={1.8}
          />
        </>
      )}
      <Box p={p} b={[0, 0, 4, 10.5, 5.5, small ? 5.6 : 5.4]} hue="wood" />
      {small ? (
        <Box p={p} b={[5.4, 1.4, 5.6, 8.8, 4, 7.4]} hue="roof" />
      ) : (
        <Box p={p} b={[6.4, 1.6, 5.4, 9.2, 3.8, 7]} hue="roof" />
      )}
    </>
  )
}

const car = fit(12, 6, 5.4)
/** A car as a side profile pushed back: roof, windshield, hood and nose, then the near side. */
const Car = () => {
  const p = useProj(car)
  const small = useSmall()
  const profile: Pt[] = [
    [0, 0.8],
    [0, 3.4],
    [1, 3.7],
    [2.4, 6],
    [6.4, 6],
    [8.3, 3.8],
    [11.3, 3.3],
    [12, 2.7],
    [12, 0.8],
  ]
  const across = (i: number, hue: Hue, tone: 0 | 1 | 2 | 3, y0 = 0, y1 = 6, t0 = 0, t1 = 1) => {
    const a = lerp(profile[i]!, profile[i + 1]!, t0)
    const b = lerp(profile[i]!, profile[i + 1]!, t1)
    return {
      points: pts(p(a[0], y0, a[1]), p(b[0], y0, b[1]), p(b[0], y1, b[1]), p(a[0], y1, a[1])),
      fill: c(hue, tone),
    }
  }
  const edge = { stroke: c('roof', 'e') }
  return (
    <>
      <Face p={p} at={{ x: 10.4 }} points={rect(0.4, -0.4, 1.8, 1.5)} fill={c('device', 3)} />
      <polygon {...across(2, 'roof', 1)} />
      <polygon {...across(3, 'roof', 1)} {...edge} />
      <polygon {...across(4, small ? 'glass' : 'roof', 2)} {...edge} />
      {!small && <polygon {...across(4, 'glass', 1, 0.7, 5.3, 0.12, 0.92)} />}
      <polygon {...across(5, 'roof', 1)} {...edge} />
      <polygon {...across(6, 'roof', 2)} />
      <polygon {...across(7, 'roof', 3)} {...edge} />
      {!small &&
        [0.5, 4.2].map((y) => (
          <Face
            key={y}
            p={p}
            at={{ x: 12 }}
            points={rect(y, 1.7, y + 1.3, 2.6)}
            fill={c('gold', 1)}
          />
        ))}
      <Face p={p} at={{ y: 6 }} points={profile} {...solid('roof')} />
      <Face
        p={p}
        at={{ y: 6 }}
        points={[
          [2, 3.8],
          [3, 5.4],
          small ? [6, 5.4] : [4.2, 5.4],
          small ? [7.4, 3.8] : [4.2, 3.8],
        ]}
        fill={c('glass', 1)}
      />
      {!small && (
        <Face
          p={p}
          at={{ y: 6 }}
          points={[
            [4.9, 3.8],
            [4.9, 5.4],
            [6.1, 5.4],
            [7.4, 3.8],
          ]}
          fill={c('glass', 1)}
        />
      )}
      {[2.7, 9.3].map((x) => (
        <g key={x}>
          <Face
            p={p}
            at={{ y: 6 }}
            points={circle(x, 0.9, small ? 1.6 : 1.55)}
            {...solid('device', 3)}
          />
          {!small && <Face p={p} at={{ y: 6 }} points={circle(x, 0.9, 0.7)} fill={c('slate', 1)} />}
        </g>
      ))}
    </>
  )
}

const lift = { lg: isoFit([0, 0, 0, 10, 7, 9]), sm: isoFit([0, 0, 0, 10, 6.4, 9.6], 16) }
/** The ceiling storage lift (CI13): two rails, four cables, the platform with a box on it. */
const Lift = () => {
  const p = useProj(lift)
  const small = useSmall()
  const [w, h, t] = small ? [6.4, 9.6, 1.1] : [7, 9, 1.3]
  const rail = (y: number) =>
    small ? (
      <Path3
        p={p}
        v={[
          [0.5, y + t / 2, h - t],
          [9.5, y + t / 2, h - t],
        ]}
        stroke={c('steel', 3)}
        strokeWidth={2}
      />
    ) : (
      <Box p={p} b={[0, y, h - t, 10, y + t, h]} hue="steel" />
    )
  const cable = (x: number, y: number) => (
    <Path3
      p={p}
      v={[
        [x, y, 1],
        [x, y, h - t],
      ]}
      stroke={c('steel', small ? 3 : 'e')}
      strokeWidth={1}
      strokeLinecap="butt"
    />
  )
  const box = small
    ? ([2.6, 1.6, 1.2, 7.2, 5, 5] as const)
    : ([2.6, 1.7, 1.2, 7, 5.3, 4.8] as const)
  return (
    <>
      <Box p={p} b={[0, 0, 0, 10, w, 1.2]} hue={small ? 'concrete' : 'steel'} />
      {rail(0)}
      {!small && cable(1, 0.6)}
      {cable(9, 0.6)}
      <Box p={p} b={box} hue="card" />
      {!small && (
        <>
          <Face p={p} at={{ z: 4.8 }} points={rect(4.3, 1.7, 5.3, 5.3)} fill={c('card', 0)} />
          <Face p={p} at={{ y: 5.3 }} points={rect(4.3, 3.5, 5.3, 4.8)} fill={c('card', 0)} />
        </>
      )}
      {cable(1, w - 0.6)}
      {cable(9, w - 0.6)}
      {rail(w - t)}
    </>
  )
}

const joists = fit(10, 10, 4.4)
const Framing = () => {
  const p = useProj(joists)
  const w = useSmall() ? 2.2 : 1.9
  return (
    <>
      <Box p={p} b={[0, 0, 0, w, 10, 4.4]} hue="wood" />
      {[0, (10 - w) / 2, 10 - w].map((y) => (
        <Box key={y} p={p} b={[w, y, 0, 10, y + w, 4.4]} hue="wood" />
      ))}
    </>
  )
}

/** The drawing sheet: landscape, its title strip on the right. */
const DrawingSheet = () =>
  useSmall() ? (
    <>
      <Sheet x={0.5} y={1.5} w={15} h={13} />
      <rect x={12} y={2} width={3} height={12} fill={c('slate', 2)} />
    </>
  ) : (
    <>
      <Sheet x={1.5} y={4.5} w={29} h={23} />
      <path d="M24 5 H29 Q30 5 30 6 V26 Q30 27 29 27 H24 Z" fill={c('slate', 2)} />
      <Bars
        rows={[
          [25.5, 19, 3],
          [25.5, 23, 3],
        ]}
        t={1.75}
      />
    </>
  )

export const ICONS: IconDrawings = {
  level: {
    lg: () => (
      <>
        <path d="M1 18.5 H13" stroke={c('blue', 3)} strokeWidth={2.25} strokeLinecap="butt" />
        <Bars rows={[[1.5, 12, 9]]} t={4} color={c('blue')} />
        <Head x={21.5} y={16} r={8.5} w={2} />
      </>
    ),
    sm: () => (
      <>
        <path d="M0.5 9.25 H7" stroke={c('blue', 3)} strokeWidth={1.5} strokeLinecap="butt" />
        <Bars rows={[[0.5, 5.5, 4.5]]} t={2} color={c('blue')} />
        <Head x={10.5} y={8} r={4.25} w={1.25} />
      </>
    ),
  },
  objects: { lg: () => <Objects />, sm: () => <Objects /> },
  views: {
    lg: () => (
      <>
        <Sheet x={10.5} y={1.5} w={20} h={20} />
        <Sheet x={6} y={5.5} w={20} h={20} />
        <Sheet x={1.5} y={9.5} w={21} h={21} />
        <Walls w={2.5} d="M9 27 H5.25 V13.25 H18.75 V26.75 H13 M12.5 13 V19" />
        <path d="M9 26.5 V22.5 A4 4 0 0 1 13 26.5" stroke={c('blue', 3)} strokeWidth={1.25} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={4.5} y={0.5} w={11} h={11} />
        <Sheet x={0.5} y={4.5} w={11} h={11} />
        <Walls w={2} d="M5 13 H3 V7 H9 V13 H7.5" />
      </>
    ),
  },
  'family-editor': {
    lg: () => (
      <>
        <FamilyBox />
        <Dim a={[4, 20.5]} b={[4, 4]} ext={2.5} />
        <Dim a={[28.5, 28]} b={[11, 28]} ext={2.5} />
      </>
    ),
    sm: () => (
      <>
        <FamilyBox />
        <Dim a={[1.75, 10.25]} b={[1.75, 1.75]} />
        <Dim a={[5.5, 14.25]} b={[14, 14.25]} />
      </>
    ),
  },
  'detail-view': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path {...solid('concrete', 2)} d="M5.5 5.5 H12.5 V19.5 H26.5 V26.5 H5.5 Z" />
        <path
          d="M7 11 L11 7 M7 17.5 L11 13.5 M7 24 L11 20 M14 24.5 L17 21.5 M20.5 24.5 L23.5 21.5"
          stroke={c('concrete', 3)}
          strokeWidth={1}
        />
        <R x={12.5} y={5.5} w={6} h={14} hue="core" tone={1} />
        <path
          d="M15.5 6.5 q3 1.6 0 3.2 q-3 1.6 0 3.2 q3 1.6 0 3.2 q-3 1.6 0 3"
          stroke={c('core', 3)}
          strokeWidth={1.1}
        />
        <R x={18.5} y={5.5} w={3} h={14} hue="wood" tone={1} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path d="M3 3 H7 V9 H13 V13 H3 Z" fill={c('device', 1)} />
        <rect x={7} y={3} width={3} height={6} fill={c('core')} />
      </>
    ),
  },
  'sheet-view': {
    lg: () => (
      <>
        <DrawingSheet />
        <Walls w={2.5} d="M10 23.75 H6.25 V9.25 H19.75 V23.75 H14 M13.5 9.5 V16" />
        <path d="M10 23.5 V19.5 A4 4 0 0 1 14 23.5" stroke={c('blue', 3)} strokeWidth={1.25} />
      </>
    ),
    sm: () => (
      <>
        <DrawingSheet />
        <Walls w={2} d="M5 12 H3 V4 H9 V12 H7.5" />
      </>
    ),
  },
  schedule: {
    lg: () => (
      <>
        <Sheet x={1.5} y={2.5} w={29} h={27} />
        <path {...solid('slate', 3)} d="M1.5 9.5 V4 Q1.5 2.5 3 2.5 H29 Q30.5 2.5 30.5 4 V9.5 Z" />
        <path
          d="M2 16.25 H30 M2 23 H30 M12.5 10 V29 M21.5 10 V29"
          stroke={c('slate', 2)}
          strokeWidth={1}
          strokeLinecap="butt"
        />
        <Bars
          rows={[13, 19.75, 26.25].flatMap((y) => [
            [4.5, y, 5.5] as const,
            [15, y, 4] as const,
            [24, y, 4] as const,
          ])}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={1.5} w={15} h={13} />
        <rect x={0.5} y={1.5} width={15} height={3} {...solid('slate', 3)} />
        <path
          d="M1 8 H15 M1 11 H15 M6 5 V14 M10.5 5 V14"
          stroke={c('slate', 2)}
          strokeLinecap="butt"
        />
      </>
    ),
  },
  viewport: {
    lg: () => (
      <>
        <DrawingSheet />
        <R
          x={4.5}
          y={7.5}
          w={17}
          h={17}
          hue="blue"
          tone={1}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
        <Walls w={2.5} d="M11 20.75 H8.75 V11.25 H17.25 V20.75 H14.5" />
      </>
    ),
    sm: () => (
      <>
        <DrawingSheet />
        <rect
          x={2.75}
          y={3.75}
          width={7.5}
          height={8.5}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <path
          d="M5 10.5 V6 H8"
          stroke={c('device')}
          strokeWidth={1.5}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
      </>
    ),
  },
  'garage-door': { lg: () => <GarageDoor />, sm: () => <GarageDoor /> },
  cabinet: { lg: () => <Cabinet />, sm: () => <Cabinet /> },
  shelf: { lg: () => <Shelf />, sm: () => <Shelf /> },
  workbench: { lg: () => <Workbench />, sm: () => <Workbench /> },
  'generic-object': {
    lg: () => <Box p={cube.lg} b={[0, 0, 0, 10, 10, 10]} hue="slate" />,
    sm: () => <Box p={cube.sm} b={[0, 0, 0, 10, 10, 10]} hue="slate" />,
  },
  car: { lg: () => <Car />, sm: () => <Car /> },
  lift: { lg: () => <Lift />, sm: () => <Lift /> },
  pipe: {
    lg: () => (
      <>
        <Bend hue="steel" w={8} d="M7.5 11 Q7.5 16 13 18.75" />
        <Tube hue="steel" w={8} from={[7.5, 11]} to={[7.5, 6]} hole={null} />
        <Tube hue="steel" w={8} from={[12.5, 18.5]} to={[24, 24.25]} hole={null} />
        <Tube hue="steel" w={11.5} from={[7.5, 6.8]} to={[7.5, 4.6]} wall={2.4} />
        <Tube hue="steel" w={11.5} from={[24, 24.25]} to={[26.2, 25.35]} wall={2.4} />
      </>
    ),
    sm: () => (
      <>
        <Bend hue="steel" w={5} d="M4 6 Q4 8 7 9.5" />
        <Tube hue="steel" w={6} from={[4, 6]} to={[4, 2.4]} />
        <Tube hue="steel" w={6} from={[7.2, 9.6]} to={[13, 12.5]} />
      </>
    ),
  },
  framing: { lg: () => <Framing />, sm: () => <Framing /> },
  annotations: {
    lg: () => (
      <>
        <Dim a={[4, 5.5]} b={[28, 5.5]} ext={4} />
        <path d="M4 28 L12 21.5" stroke={c('blue', 3)} strokeWidth={1.75} />
        <circle cx={4} cy={28} r={2.5} fill={c('blue', 3)} />
        <R
          x={9.5}
          y={14.5}
          w={21}
          h={12}
          r={2}
          hue="blue"
          tone={1}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <Bars rows={[[13.5, 20.5, 13]]} t={3} color={c('blue', 3)} />
      </>
    ),
    sm: () => (
      <>
        <Dim a={[2.25, 3]} b={[13.75, 3]} ext={1.5} />
        <path d="M1.75 14 L5.5 10.5" stroke={c('blue', 3)} strokeWidth={1.25} />
        <circle cx={1.75} cy={14} r={1.25} fill={c('blue', 3)} />
        <rect
          x={4.5}
          y={7.5}
          width={11}
          height={6}
          rx={1}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
        />
        <path d="M7 10.5 H13" stroke={c('blue', 3)} strokeWidth={1.5} strokeLinecap="butt" />
      </>
    ),
  },
}
