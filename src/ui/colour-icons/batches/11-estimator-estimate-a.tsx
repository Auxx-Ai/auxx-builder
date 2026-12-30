import {
  Arrow,
  ArcArrow,
  Bars,
  Box,
  c,
  Face,
  type Hue,
  type IconDrawings,
  INK,
  iso,
  isoFit,
  Plus,
  type Proj,
  R,
  rect,
  Sheet,
  solid,
  useSmall,
} from '../kit'
import { Folder, Lens } from './10-pdf-measure-takeoff'

/**
 * Estimator, Estimate tab (1 of 2): the template tree, finding, items, formulas and rows. Items and
 * assemblies are solids, rows and tables flat; a new blank thing carries one large green plus.
 */

/** A table: paper cells under a slate header row. */
export function Grid({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const small = useSmall()
  const head = small ? 3 : 6
  const row = small ? 3.5 : 6
  const n = Math.ceil((h - head) / row) - 1
  const cols = small ? [5] : [9, 18]
  return (
    <>
      <Sheet x={x} y={y} w={w} h={h} />
      <path
        d={`${cols.map((k) => `M${x + k} ${y + head} V${y + h - 0.5}`).join(' ')} ${Array.from({ length: n }, (_, i) => `M${x + 0.5} ${y + head + (i + 1) * row} H${x + w - 0.5}`).join(' ')}`}
        stroke={c('slate')}
        strokeLinecap="butt"
      />
      <R x={x} y={y} w={w} h={head} r={small ? 0 : 1} hue="slate" tone={3} />
    </>
  )
}

/** The assembly: concrete, insulation and a timber finish, `h` high on a 10 by 10 base. */
export function Assembly({ p, h }: { p: Proj; h: number }) {
  return (
    <>
      <Box p={p} b={[0, 0, 0, 10, 10, h * 0.4]} hue="concrete" shine={false} />
      <Box p={p} b={[0, 0, h * 0.4, 10, 10, h * 0.66]} hue="core" shine={false} />
      <Box p={p} b={[0, 0, h * 0.66, 10, 10, h]} hue="wood" />
    </>
  )
}

/** The item: a taped carton. */
function Carton({ p, h, label }: { p: Proj; h: number; label?: boolean }) {
  return (
    <>
      <Box p={p} b={[0, 0, 0, 10, 10, h]} hue="card" />
      <Face p={p} at={{ z: h }} points={rect(3.8, 0.2, 6.4, 10)} fill={c('card', 0)} />
      <Face p={p} at={{ y: 10 }} points={rect(3.8, h * 0.62, 6.4, h)} fill={c('card', 1)} />
      {label && (
        <Face
          p={p}
          at={{ x: 10 }}
          points={rect(5, 1.4, 8.6, 4)}
          fill={c('paper', 1)}
          stroke={c('card', 'e')}
          strokeWidth={0.8}
        />
      )}
    </>
  )
}

/** The variable x, in italics: a curled stroke crossed by a straight one. */
function VarX({ x, y, k }: { x: number; y: number; k: number }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${k})`}
      d="M-4 -2.6 Q-1.6 -5.2 -0.6 -1.4 L0.6 1.4 Q1.6 5.2 4 2.6 M3.8 -3.8 L-3.8 3.8"
      stroke={INK}
      strokeWidth={1.9}
    />
  )
}

/** The globe: the whole estimate. */
function Globe({ x, y, r }: { x: number; y: number; r: number }) {
  const small = useSmall()
  const k = r * 0.45
  return (
    <>
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={c('blue', 1)}
        stroke={c('blue', 3)}
        strokeWidth={small ? 1 : 1.75}
      />
      <path
        d={
          small
            ? `M${x - r} ${y} H${x + r} M${x} ${y - r} A${k} ${r} 0 0 0 ${x} ${y + r} A${k} ${r} 0 0 0 ${x} ${y - r}`
            : `M${x} ${y - r} V${y + r} M${x - r} ${y} H${x + r} M${x} ${y - r} A${r * 0.55} ${r} 0 0 0 ${x} ${y + r} A${r * 0.55} ${r} 0 0 0 ${x} ${y - r} M${x - r * 0.85} ${y - r * 0.5} H${x + r * 0.85} M${x - r * 0.85} ${y + r * 0.5} H${x + r * 0.85}`
        }
        stroke={c('blue', 3)}
        strokeWidth={small ? 0.9 : 1.25}
      />
    </>
  )
}

/** Three rows and the way the blue one goes. */
function Reorder({ up }: { up?: boolean }) {
  const small = useSmall()
  const on = up ? 0 : 2
  return (
    <>
      {[0, 1, 2].map((i) => {
        const y = small ? 0.5 + 6 * i : 1.5 + 11 * i
        return (
          <g key={i}>
            {small ? (
              <R
                x={0.5}
                y={y}
                w={8}
                h={3}
                hue={i === on ? 'blue' : 'slate'}
                tone={i === on ? 2 : 1}
              />
            ) : (
              <>
                <R
                  x={1.5}
                  y={y}
                  w={17}
                  h={7}
                  r={1}
                  hue={i === on ? 'blue' : 'paper'}
                  tone={i === on ? 2 : 1}
                />
                <Bars t={2.5} color={i === on ? '#fff' : c('slate', 3)} rows={[[5, y + 3.5, 10]]} />
              </>
            )}
          </g>
        )
      })}
      {small ? (
        <Arrow from={[12.5, up ? 15.5 : 0.5]} to={[12.5, up ? 0.5 : 15.5]} w={2.5} head={5} />
      ) : (
        <Arrow from={[25.5, up ? 30.5 : 1.5]} to={[25.5, up ? 1.5 : 30.5]} w={4.5} head={8.5} />
      )}
    </>
  )
}

const cartonL = isoFit([0, 0, 0, 10, 10, 8.5])
const cartonS = isoFit([0, 0, 0, 10, 10, 8.5], 16)
const stackL = isoFit([0, 0, 0, 10, 10, 10])
const stackS = isoFit([0, 0, 0, 10, 10, 10], 16)
const cube = (p: Proj, hue: Hue) => <Box p={p} b={[0, 0, 0, 1, 1, 0.8]} hue={hue} />

export const ICONS: IconDrawings = {
  'new-table': {
    lg: () => (
      <>
        <Grid x={1.5} y={1.5} w={27} h={25} />
        <Plus x={23} y={23} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <Grid x={0.5} y={0.5} w={13} h={13} />
        <Plus x={11.5} y={11.5} r={4} />
      </>
    ),
  },
  'new-family': {
    lg: () => (
      <>
        <Folder x={1.5} y={3.5} w={27} h={23} />
        <Plus x={23} y={23} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <Folder x={0.5} y={1.5} w={14} h={11} front={3} />
        <Plus x={11.5} y={11.5} r={4} />
      </>
    ),
  },
  'new-group': {
    lg: () => (
      <>
        <Folder x={8.5} y={1.5} w={22} h={17} front={5} />
        <Folder x={1.5} y={9.5} w={24} h={18} front={6} />
        <Plus x={23} y={23} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <Folder x={4.5} y={0.5} w={11} h={8} front={3} />
        <Folder x={0.5} y={5.5} w={11} h={8} front={3} />
        <Plus x={11.5} y={11.5} r={4} />
      </>
    ),
  },
  'move-up': { lg: () => <Reorder up />, sm: () => <Reorder up /> },
  'move-down': { lg: () => <Reorder />, sm: () => <Reorder /> },
  classification: {
    lg: () => (
      <>
        <path
          d="M16 9 V21 M5.5 21 V15 H26.5 V21"
          stroke={c('slate', 3)}
          strokeWidth={2}
          strokeLinejoin="miter"
        />
        <R x={9.5} y={1.5} w={13} h={8} r={1} hue="slate" tone={1} />
        <Bars t={2.5} rows={[[12.5, 5.5, 7]]} />
        <R x={1.5} y={19.5} w={8} h={11} r={1} hue="gold" />
        <R x={12} y={19.5} w={8} h={11} r={1} hue="blue" />
        <R x={22.5} y={19.5} w={8} h={11} r={1} hue="green" />
      </>
    ),
    sm: () => (
      <>
        <path d="M8 4 V11 M2 11 V7.5 H14 V11" stroke={c('slate', 3)} strokeLinejoin="miter" />
        <R x={4.5} y={0.5} w={7} h={4} hue="slate" tone={1} />
        <R x={0.5} y={10.5} w={3} h={5} hue="gold" />
        <R x={6.5} y={10.5} w={3} h={5} hue="blue" />
        <R x={12.5} y={10.5} w={3} h={5} hue="green" />
      </>
    ),
  },
  'find-replace': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={9} h={7} r={1} hue="slate" />
        <Arrow from={[12.5, 5]} to={[20.5, 5]} w={2.5} head={5} />
        <R x={21.5} y={1.5} w={9} h={7} r={1} hue="blue" />
        <Lens x={13} y={18} r={6.5} l={4.5} />
        <path d="M9.5 17.5 a3.75 3.75 0 0 1 3 -3" stroke={c('glass')} strokeWidth={1.75} />
      </>
    ),
    sm: () => (
      <>
        <rect x={0} y={1} width={4} height={4} fill={c('slate', 3)} />
        <Arrow from={[5, 3]} to={[11, 3]} w={1.5} head={3} />
        <rect x={12} y={1} width={4} height={4} fill={c('blue')} />
        <Lens x={6.5} y={9.25} r={3.25} l={2.5} />
      </>
    ),
  },
  substitute: {
    lg: () => (
      <>
        {cube(iso(9, 7.1, 7.5), 'concrete')}
        {cube(iso(23, 23, 7.5), 'wood')}
        <ArcArrow cx={16} cy={16} r={11.5} a0={-72} a1={2} w={3.5} head={7} />
        <ArcArrow cx={16} cy={16} r={11.5} a0={108} a1={182} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        {cube(iso(4.5, 3.95, 4), 'concrete')}
        {cube(iso(11.5, 11.25, 4), 'wood')}
        <ArcArrow cx={8} cy={8} r={5.5} a0={-65} a1={5} />
        <ArcArrow cx={8} cy={8} r={5.5} a0={115} a1={185} />
      </>
    ),
  },
  'new-assembly': {
    lg: () => <Assembly p={stackL} h={10} />,
    sm: () => <Assembly p={stackS} h={10} />,
  },
  'new-item': {
    lg: () => <Carton p={cartonL} h={8.5} label />,
    sm: () => <Carton p={cartonS} h={8.5} />,
  },
  'global-variables': {
    lg: () => (
      <>
        <Globe x={12.5} y={12.5} r={10.75} />
        <R x={15.5} y={15.5} w={15} h={15} r={1.5} hue="paper" tone={1} />
        <VarX x={23} y={23} k={1.15} />
      </>
    ),
    sm: () => (
      <>
        <Globe x={6} y={6} r={5.25} />
        <R x={7.5} y={7.5} w={8} h={8} r={0.75} hue="paper" tone={1} />
        <VarX x={11.5} y={11.5} k={0.65} />
      </>
    ),
  },
  'new-formula': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={2} hue="paper" tone={1} />
        <path
          d="M17 6.5 Q12.5 4.5 11.5 10 L9 22.5 Q8 27.5 4.5 26 M6 13.5 H15"
          stroke={c('blue', 3)}
          strokeWidth={2.75}
        />
        <VarX x={21.5} y={19.5} k={1.4} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} r={1} hue="paper" tone={1} />
        <path
          d="M8 3.25 Q5.75 2.5 5.25 5 L4.25 11 Q3.75 13.5 2.25 12.75 M2.75 7 H7"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <VarX x={11} y={10} k={0.72} />
      </>
    ),
  },
  'item-by-choice': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={8} r={1} hue="paper" tone={1} />
        <Bars t={2.5} rows={[[5, 5.5, 12]]} />
        <R x={21.5} y={1.5} w={9} h={8} r={1} hue="blue" />
        <path d="M23.5 4.25 L26 6.75 L28.5 4.25" stroke="#fff" strokeWidth={2} />
        <R x={1.5} y={12.5} w={29} h={18} r={1} hue="paper" tone={1} />
        <rect x={2} y={18} width={28} height={7} fill={c('blue', 1)} />
        {[15.5, 21.5, 27.5].map((y) => (
          <R key={y} x={5} y={y - 1.5} w={4} h={3} hue="card" />
        ))}
        <Bars
          t={2.5}
          rows={[
            [12, 15.5, 12],
            [12, 27.5, 12],
          ]}
        />
        <Bars t={2.5} color={c('blue', 3)} rows={[[12, 21.5, 14]]} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={4} hue="paper" tone={1} />
        <R x={10.5} y={0.5} w={5} h={4} hue="blue" />
        <path d="M11.75 2 L13 3.25 L14.25 2" stroke="#fff" />
        <R x={0.5} y={6.5} w={15} h={9} hue="paper" tone={1} />
        <rect x={1} y={7} width={14} height={4} fill={c('blue', 1)} />
        <path d="M2 8 h2 v2 h-2 Z M2 12 h2 v2 h-2 Z" fill={c('card', 3)} />
        <Bars t={1.5} color={c('blue', 3)} rows={[[6, 9, 7]]} />
        <Bars t={1.5} rows={[[6, 13, 7]]} />
      </>
    ),
  },
  'import-data': {
    lg: () => (
      <>
        <Grid x={10.5} y={1.5} w={20} h={29} />
        <path
          {...solid('steel')}
          d="M1.5 12.5 V26.5 Q1.5 30.5 9 30.5 Q16.5 30.5 16.5 26.5 V12.5 Z"
        />
        <path
          d="M1.5 18.5 Q1.5 22 9 22 Q16.5 22 16.5 18.5 M1.5 24 Q1.5 27.5 9 27.5 Q16.5 27.5 16.5 24"
          stroke={c('steel', 'e')}
        />
        <ellipse cx={9} cy={12.5} rx={7.5} ry={3.5} {...solid('steel', 1)} />
        <Arrow from={[9, 18.5]} to={[28.5, 18.5]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        <Grid x={6.5} y={0.5} w={9} h={15} />
        <path {...solid('steel')} d="M0.5 6.5 V13.5 Q0.5 15.5 4 15.5 Q7.5 15.5 7.5 13.5 V6.5 Z" />
        <ellipse cx={4} cy={6.5} rx={3.5} ry={1.75} {...solid('steel', 1)} />
        <Arrow from={[4.5, 11]} to={[14, 11]} w={2} head={4.25} />
      </>
    ),
  },
  'guide-entry': {
    lg: () => (
      <>
        <R x={14.5} y={1.5} w={4} h={29} hue="wood" />
        <path {...solid('blue')} d="M3.5 4.5 H24.5 L30.5 9.5 L24.5 14.5 H3.5 Z" />
        <path {...solid('green')} d="M28.5 17.5 H7.5 L1.5 22.5 L7.5 27.5 H28.5 Z" />
        <Bars
          t={2.5}
          color="#fff"
          rows={[
            [8, 9.5, 14],
            [10, 22.5, 14],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <rect x={7} y={0} width={2} height={16} fill={c('wood', 3)} />
        <path {...solid('blue')} d="M1.5 1.5 H12 L15.5 4 L12 6.5 H1.5 Z" />
        <path {...solid('green')} d="M14.5 8.5 H4 L0.5 11 L4 13.5 H14.5 Z" />
      </>
    ),
  },
  'new-heading': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={8} r={1} hue="blue" />
        <path d="M4.5 3.5 H10.5 L7.5 7.5 Z" fill="#fff" />
        <Bars t={2.5} color="#fff" rows={[[13, 5.5, 14]]} />
        <R x={6.5} y={12.5} w={24} h={6} r={1} hue="paper" tone={1} />
        <R x={6.5} y={21.5} w={24} h={6} r={1} hue="paper" tone={1} />
        <Bars
          t={2}
          rows={[
            [10, 15.5, 7],
            [10, 24.5, 4],
          ]}
        />
        <Plus x={23} y={23} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={4} hue="blue" />
        <R x={3.5} y={6.5} w={12} h={3} hue="paper" tone={1} />
        <R x={3.5} y={11.5} w={8} h={3} hue="paper" tone={1} />
        <Plus x={11.5} y={11.5} r={4} />
      </>
    ),
  },
  'new-line': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={27} h={7} r={1} hue="paper" tone={1} />
        <R x={1.5} y={11.5} w={27} h={7} r={1} hue="blue" tone={1} stroke={c('blue', 3)} />
        <R x={1.5} y={21.5} w={27} h={7} r={1} hue="paper" tone={1} />
        <Bars
          t={2.5}
          rows={[
            [5, 5, 14],
            [5, 25, 8],
          ]}
        />
        <Bars t={2.5} color={c('blue', 3)} rows={[[5, 15, 9]]} />
        <Plus x={23} y={23} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={14} h={3} hue="paper" tone={1} />
        <R x={0.5} y={5.5} w={14} h={3} hue="blue" tone={1} stroke={c('blue', 3)} />
        <R x={0.5} y={10.5} w={11} h={3} hue="paper" tone={1} />
        <Plus x={11.5} y={11.5} r={4} />
      </>
    ),
  },
}
