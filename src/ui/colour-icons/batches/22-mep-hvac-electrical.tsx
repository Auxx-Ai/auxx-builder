import {
  Arrow,
  type Bounds,
  Box,
  c,
  Face,
  type Hue,
  type IconDrawings,
  isoFit,
  Path3,
  type Proj,
  type Pt,
  pts,
  rect,
  solid,
  Stroke,
  type Tone,
  useSmall,
} from '../kit'
import { Bend, Tube } from './17-mep-piping'

/**
 * Systems. Ducts and air gear are light sheet steel (one tone lighter than structural steel) with the
 * colour of their air in every opening; conduit is gray with coloured wires.
 */

const fit = (x: number, y: number, z: number) => ({
  lg: isoFit([0, 0, 0, x, y, z]),
  sm: isoFit([0, 0, 0, x, y, z], 16),
})
const useProj = (f: { lg: Proj; sm: Proj }) => (useSmall() ? f.sm : f.lg)

const circle = (a: number, b: number, r: number, n = 28): Pt[] =>
  Array.from({ length: n }, (_, i) => {
    const t = (i / n) * 2 * Math.PI
    return [a + r * Math.cos(t), b + r * Math.sin(t)]
  })

/** A box of light sheet steel. */
function Tin({ p, b, tones = [0, 1, 2] }: { p: Proj; b: Bounds; tones?: [Tone, Tone, Tone] }) {
  const [x0, y0, z0, x1, y1, z1] = b
  const edge = solid('steel', tones[0])
  return (
    <>
      <Face p={p} at={{ z: z1 }} points={rect(x0, y0, x1, y1)} {...edge} />
      <Face p={p} at={{ y: y1 }} points={rect(x0, z0, x1, z1)} {...solid('steel', tones[1])} />
      <Face p={p} at={{ x: x1 }} points={rect(y0, z0, y1, z1)} {...solid('steel', tones[2])} />
    </>
  )
}
const FLANGE: [Tone, Tone, Tone] = [1, 2, 3]

const duct = fit(10.5, 7, 6)
const Duct = () => {
  const p = useProj(duct)
  const small = useSmall()
  const m = small ? 1.2 : 1
  return (
    <>
      <Tin p={p} b={[0, 0.5, 0.5, 9.4, 6.5, 5.5]} />
      {!small && (
        <>
          <Path3
            p={p}
            v={[
              [0.4, 0.9, 5.5],
              [4, 6.1, 5.5],
            ]}
            stroke={c('steel', 2)}
            strokeWidth={0.8}
          />
          <Path3
            p={p}
            v={[
              [0.4, 6.1, 5.5],
              [4, 0.9, 5.5],
            ]}
            stroke={c('steel', 2)}
            strokeWidth={0.8}
          />
          <Tin p={p} b={[4.3, 0, 0, 5.4, 7, 6]} tones={FLANGE} />
          <Tin p={p} b={[5.4, 0.5, 0.5, 9.4, 6.5, 5.5]} />
        </>
      )}
      <Tin p={p} b={[9.4, 0, 0, 10.5, 7, 6]} tones={FLANGE} />
      <Face p={p} at={{ x: 10.5 }} points={rect(m, m, 7 - m, 6 - m)} {...solid('blue')} />
    </>
  )
}

const elbow = fit(9, 6.5, 9)
const DuctFitting = () => {
  const p = useProj(elbow)
  const small = useSmall()
  const m = small ? 1.1 : 0.9
  const n = 12
  const arc = (r: number): Pt[] =>
    Array.from({ length: n + 1 }, (_, i) => {
      const t = (i / n) * (Math.PI / 2)
      return [9 - r * Math.cos(t), 9 - r * Math.sin(t)]
    })
  const [outer, inner] = [arc(9), arc(3.6)]
  return (
    <>
      <polygon
        {...solid('steel', 2)}
        points={pts(
          ...inner.map(([x, z]) => p(x, 0, z)),
          ...[...inner].reverse().map(([x, z]) => p(x, 6.5, z)),
        )}
      />
      <Face p={p} at={{ z: 9 }} points={rect(0, 0, 5.4, 6.5)} {...solid('steel', 1)} />
      <Face p={p} at={{ z: 9 }} points={rect(m, m, 5.4 - m, 6.5 - m)} {...solid('blue', 2)} />
      <Face p={p} at={{ x: 9 }} points={rect(0, 0, 6.5, 5.4)} {...solid('steel', 2)} />
      <Face p={p} at={{ x: 9 }} points={rect(m, m, 6.5 - m, 5.4 - m)} {...solid('blue', 2)} />
      <Face
        p={p}
        at={{ y: 6.5 }}
        points={[...outer, ...[...inner].reverse()]}
        {...solid('steel', 1)}
      />
      {!small &&
        [4, 8].map((i) => (
          <Path3
            key={i}
            p={p}
            v={[
              [outer[i]![0], 6.5, outer[i]![1]],
              [inner[i]![0], 6.5, inner[i]![1]],
            ]}
            stroke={c('steel')}
            strokeWidth={0.9}
          />
        ))}
    </>
  )
}

/** A ceiling diffuser: nested square rings, a point in `d` from the middle. */
const Diamond = ({
  x,
  y,
  r,
  ...rest
}: {
  x: number
  y: number
  r: number
  fill?: string
  stroke?: string
  strokeWidth?: number
}) => <polygon points={pts([x - r, y], [x, y - r / 2], [x + r, y], [x, y + r / 2])} {...rest} />

const unit = fit(9.5, 7, 8.5)
const MechanicalEquipment = () => {
  const p = useProj(unit)
  const small = useSmall()
  const at = { y: 7 }
  const [cx, cz, r] = [4.75, 3.5, 2.7]
  return (
    <>
      <Tin p={p} b={[0, 0, 0, 9.5, 7, 7]} />
      <Tin p={p} b={[2.4, 1.2, 7, 7.2, 5.6, 8.5]} tones={FLANGE} />
      <Face
        p={p}
        at={{ z: 8.5 }}
        points={small ? rect(3.4, 2.2, 6.2, 4.6) : rect(3.2, 2, 6.4, 4.8)}
        fill={c('blue', 2)}
      />
      <Face
        p={p}
        at={at}
        points={circle(cx, cz, r)}
        fill={c('device', 3)}
        stroke={small ? undefined : c('device', 'e')}
      />
      {small ? (
        <Face p={p} at={at} points={circle(cx, cz, 0.85)} fill={c('steel', 1)} />
      ) : (
        <>
          {[0, 1, 2, 3].map((i) => {
            const t = (i * Math.PI) / 2 + 0.3
            const q = (d: number, a: number): Pt => [
              cx + d * Math.cos(t + a),
              cz + d * Math.sin(t + a),
            ]
            return (
              <Face
                key={i}
                p={p}
                at={at}
                points={[q(0.3, 0), q(2.2, -0.1), q(2.3, 0.35), q(2, 0.75)]}
                fill={c('steel', 1)}
              />
            )
          })}
          <Face p={p} at={at} points={circle(cx, cz, 0.6)} {...solid('steel', 2)} />
        </>
      )}
      {(small ? [] : [1.6, 3, 4.4, 5.8]).map((z) => (
        <Path3
          key={z}
          p={p}
          v={[
            [9.5, 1.2, z],
            [9.5, 5.8, z],
          ]}
          stroke={c('steel', 'e')}
          strokeWidth={1.1}
        />
      ))}
    </>
  )
}

/** Three risers side by side: supply, return, outdoor air. */
const DuctSystems = () => {
  const small = useSmall()
  const w = small ? 2.5 : 4.75
  const risers: [number, number, Hue][] = small
    ? [
        [3, 3, 'blue'],
        [8, 6, 'magenta'],
        [13, 3, 'teal'],
      ]
    : [
        [6.25, 4.5, 'blue'],
        [16, 11, 'magenta'],
        [25.75, 4.5, 'teal'],
      ]
  const foot = small ? 13.25 : 27.5
  const h = w / 2
  const band = small ? 3 : 6
  return (
    <>
      {risers.map(([x, y, hue]) => (
        <g key={hue}>
          <polygon
            fill={c('steel', 1)}
            points={pts([x - w, y], [x, y + h], [x, foot + h], [x - w, foot])}
          />
          <polygon
            fill={c('steel', 2)}
            points={pts([x + w, y], [x, y + h], [x, foot + h], [x + w, foot])}
          />
          <polygon
            fill={c(hue, 2)}
            points={pts([x - w, y], [x, y + h], [x, y + h + band], [x - w, y + band])}
          />
          <polygon
            fill={c(hue, 3)}
            points={pts([x + w, y], [x, y + h], [x, y + h + band], [x + w, y + band])}
          />
          <polygon
            stroke={c('steel', 'e')}
            points={pts(
              [x - w, y],
              [x, y - h],
              [x + w, y],
              [x + w, foot],
              [x, foot + h],
              [x - w, foot],
            )}
          />
          <Diamond x={x} y={y} r={w} {...solid('steel', small ? 0 : 1)} />
          {!small && <Diamond x={x} y={y} r={w - 1.75} fill={c(hue, 3)} />}
        </g>
      ))}
    </>
  )
}

const tray = fit(10, 9, 2.4)
const CableTray = () => {
  const p = useProj(tray)
  const small = useSmall()
  const t = small ? 1.4 : 0.9
  const cables: [number, Hue][] = small
    ? [
        [2.6, 'roof'],
        [5, 'gold'],
      ]
    : [
        [2.2, 'roof'],
        [4, 'gold'],
      ]
  return (
    <>
      {small ? (
        <Path3
          p={p}
          v={[
            [0.5, 0.7, 1],
            [9.5, 0.7, 1],
          ]}
          stroke={c('steel', 3)}
          strokeWidth={2.5}
        />
      ) : (
        <Tin p={p} b={[0, 0, 0, 10, t, 2.4]} tones={FLANGE} />
      )}
      {small ? (
        <Face p={p} at={{ z: 0 }} points={rect(0, 0.7, 10, 8.3)} fill={c('steel', 1)} />
      ) : (
        [0.5, 3, 5.5, 8].map((x) => (
          <Box key={x} p={p} b={[x, t, 0, x + 1.3, 9 - t, 0.6]} hue="steel" shine={false} />
        ))
      )}
      {cables.map(([y, hue]) => (
        <g key={hue} strokeLinecap="butt">
          {!small && (
            <Path3
              p={p}
              v={[
                [0, y, 1.3],
                [10, y, 1.3],
              ]}
              stroke={c(hue, 'e')}
              strokeWidth={3.4}
            />
          )}
          <Path3
            p={p}
            v={[
              [0, y, 1.3],
              [10, y, 1.3],
            ]}
            stroke={c(hue, 2)}
            strokeWidth={small ? 1.5 : 1.8}
          />
        </g>
      ))}
      {small ? (
        <Path3
          p={p}
          v={[
            [0.5, 8.3, 1],
            [9.5, 8.3, 1],
          ]}
          stroke={c('steel', 3)}
          strokeWidth={2.5}
        />
      ) : (
        <Tin p={p} b={[0, 9 - t, 0, 10, 9, 2.4]} tones={FLANGE} />
      )}
    </>
  )
}

const jbox = isoFit([0, 0, 0, 9.7, 10, 7])
const jboxSmall = isoFit([0, 0, 0, 9.7, 10, 7], 16)
/** A junction box with its cover on the left front, one conduit up and one out to the right. */
const Junction = () => {
  const small = useSmall()
  const p = small ? jboxSmall : jbox
  const w = small ? 5 : 8.5
  return (
    <>
      <Box p={p} b={[0, 1, 0, 9, 10, 6]} hue="steel" />
      <Tube hue="concrete" w={w} from={p(4.5, 5.5, 6)} to={p(4.5, 5.5, 10.5)} />
      <Tube hue="concrete" w={w} from={p(9, 5.5, 3)} to={p(13, 5.5, 3)} />
      {!small && (
        <>
          <Face
            p={p}
            at={{ y: 10 }}
            points={rect(1, 0.9, 8, 5.1)}
            {...solid('steel', 1)}
            strokeWidth={0.9}
          />
          <Face p={p} at={{ y: 10 }} points={circle(2.2, 3, 0.5)} fill={c('steel', 'e')} />
          <Face p={p} at={{ y: 10 }} points={circle(6.8, 3, 0.5)} fill={c('steel', 'e')} />
        </>
      )}
    </>
  )
}

const plate = fit(9, 1.8, 9.5)
const ElectricalDevice = () => {
  const p = useProj(plate)
  const small = useSmall()
  const at = { y: 1.8 }
  const dark = { fill: c('device', 3) }
  return (
    <>
      <Box p={p} b={[0, 0, 0, 9, 1.8, 9.5]} hue="plaster" />
      {small ? (
        <>
          <Face p={p} at={at} points={rect(2, 4.6, 3.6, 7.8)} {...dark} />
          <Face p={p} at={at} points={rect(5.6, 4.6, 7.2, 7.8)} {...dark} />
          <Face p={p} at={at} points={circle(4.6, 2.3, 1.1)} {...dark} />
        </>
      ) : (
        [0.9, 5.1].map((z) => (
          <g key={z}>
            <Face
              p={p}
              at={at}
              points={[
                [2.1, z],
                [6.9, z],
                [7.7, z + 0.8],
                [7.7, z + 2.7],
                [6.9, z + 3.5],
                [2.1, z + 3.5],
                [1.3, z + 2.7],
                [1.3, z + 0.8],
              ]}
              {...solid('plaster', 1)}
              strokeWidth={0.9}
            />
            <Face p={p} at={at} points={rect(2.7, z + 1.4, 3.4, z + 2.9)} {...dark} />
            <Face p={p} at={at} points={rect(5.6, z + 1.4, 6.3, z + 2.9)} {...dark} />
            <Face p={p} at={at} points={circle(4.5, z + 1, 0.55)} {...dark} />
          </g>
        ))
      )}
    </>
  )
}

const panel = fit(8.5, 3.6, 9)
const ElectricalEquipment = () => {
  const p = useProj(panel)
  const small = useSmall()
  const at = { y: 3.6 }
  const bolt: Pt[] = [
    [5.2, 8],
    [2.3, 4],
    [4, 4],
    [3.2, 1.1],
    [6.3, 5.2],
    [4.5, 5.2],
  ]
  const big = bolt.map(([x, z]): Pt => [4.25 + (x - 4.25) * 1.3, 4.5 + (z - 4.5) * 1.1])
  return (
    <>
      <Box p={p} b={[0, 0, 0, 8.5, 3.6, 9]} hue="device" />
      {!small && (
        <>
          <Face
            p={p}
            at={at}
            points={rect(0.9, 0.7, 7.6, 8.3)}
            fill={c('device', 1)}
            stroke={c('device', 'e')}
            strokeWidth={0.9}
          />
          <Path3
            p={p}
            v={[
              [6.9, 3.6, 3.8],
              [6.9, 3.6, 5.2],
            ]}
            stroke={c('device', 'e')}
            strokeWidth={1.4}
          />
        </>
      )}
      <Face
        p={p}
        at={at}
        points={small ? big : bolt}
        fill={c('gold', 1)}
        stroke={small ? undefined : c('gold', 'e')}
        strokeWidth={0.9}
      />
    </>
  )
}

export const ICONS: IconDrawings = {
  duct: { lg: () => <Duct />, sm: () => <Duct /> },
  'duct-fitting': { lg: () => <DuctFitting />, sm: () => <DuctFitting /> },
  'air-terminal': {
    lg: () => (
      <>
        <path d="M1.5 9 V10.5 L16 17.75 L30.5 10.5 V9" {...solid('steel', 3)} />
        <Diamond x={16} y={8.75} r={14.5} {...solid('steel', 0)} />
        <Diamond x={16} y={8.75} r={10.5} {...solid('steel', 1)} strokeWidth={0.9} />
        <Diamond x={16} y={8.75} r={6.5} {...solid('steel', 2)} strokeWidth={0.9} />
        <Diamond x={16} y={8.75} r={3} fill={c('steel', 'e')} />
        <Arrow hue="blue" from={[6.5, 17]} to={[3, 28]} w={3.25} head={6.5} />
        <Arrow hue="blue" from={[16, 20]} to={[16, 30.5]} w={3.25} head={6.5} />
        <Arrow hue="blue" from={[25.5, 17]} to={[29, 28]} w={3.25} head={6.5} />
      </>
    ),
    sm: () => (
      <>
        <Diamond x={8} y={4.5} r={7.5} {...solid('steel', 1)} />
        <Diamond x={8} y={4.5} r={3.75} fill={c('steel', 3)} />
        <Arrow hue="blue" from={[3.5, 8.5]} to={[2.5, 14.5]} w={2} head={3.5} />
        <Arrow hue="blue" from={[8, 10]} to={[8, 15.75]} w={2} head={3.5} />
        <Arrow hue="blue" from={[12.5, 8.5]} to={[13.5, 14.5]} w={2} head={3.5} />
      </>
    ),
  },
  'mechanical-equipment': {
    lg: () => <MechanicalEquipment />,
    sm: () => <MechanicalEquipment />,
  },
  'duct-systems': { lg: () => <DuctSystems />, sm: () => <DuctSystems /> },
  conduit: {
    lg: () => (
      <>
        <Bend hue="concrete" w={6.5} d="M8.5 14 Q8.5 18.5 14 21.25" />
        <Tube hue="concrete" w={6.5} from={[13.5, 21]} to={[27, 27.5]} />
        <Tube hue="concrete" w={6.5} from={[8.5, 15.5]} to={[8.5, 12]} hole={null} />
        <Tube hue="concrete" w={9} from={[8.5, 14]} to={[8.5, 10.5]} wall={1.5} />
        <Stroke hue="gold" w={1.8} d="M8.5 10.5 Q8.5 6 3.5 3" />
        <Stroke hue="roof" w={1.8} d="M9.5 10.5 Q9.5 6 15 3" />
      </>
    ),
    sm: () => (
      <>
        <Bend hue="concrete" w={4} d="M4.5 8 Q4.5 9.5 7 10.75" />
        <Tube hue="concrete" w={4.5} from={[7, 10.6]} to={[13.5, 13.6]} />
        <Tube hue="concrete" w={5} from={[4.5, 8.5]} to={[4.5, 6]} />
        <Stroke hue="gold" d="M4 6 Q4 3 1.5 1.5" />
        <Stroke hue="roof" d="M5 6 Q5 3 8.5 1.5" />
      </>
    ),
  },
  'cable-tray': { lg: () => <CableTray />, sm: () => <CableTray /> },
  'conduit-fitting': {
    lg: () => <Junction />,
    sm: () => <Junction />,
  },
  'electrical-device': { lg: () => <ElectricalDevice />, sm: () => <ElectricalDevice /> },
  'lighting-fixture': {
    lg: () => (
      <>
        <path d="M9 17 H23 L30.5 30.5 H1.5 Z" fill={c('gold', 1)} />
        <path d="M12.5 17 H19.5 L22 30.5 H10 Z" fill={c('gold', 0)} />
        <path d="M16 1.5 V7" stroke={c('device', 2)} strokeWidth={2.5} />
        <circle cx={16} cy={18} r={4} {...solid('gold', 0)} />
        <path {...solid('device')} d="M4.5 18.5 Q5 6.5 16 6.5 Q27 6.5 27.5 18.5 Z" />
        <path d="M20 7.5 Q26.5 9.5 27 18 H21.5 Q22 11 20 7.5 Z" fill={c('device', 3)} />
        <path d="M8 15.5 Q8.8 10.6 13 9.2" stroke={c('device', 1)} strokeWidth={1.75} />
      </>
    ),
    sm: () => (
      <>
        <path d="M4 9 H12 L15.5 15.5 H0.5 Z" fill={c('gold', 1)} />
        <path d="M8 0.5 V4" stroke={c('device', 2)} strokeWidth={1.5} />
        <path {...solid('device')} d="M2.5 9.5 Q2.75 3.5 8 3.5 Q13.25 3.5 13.5 9.5 Z" />
        <rect x={6} y={10} width={4} height={2} fill={c('gold', 2)} />
      </>
    ),
  },
  'electrical-equipment': {
    lg: () => <ElectricalEquipment />,
    sm: () => <ElectricalEquipment />,
  },
}
