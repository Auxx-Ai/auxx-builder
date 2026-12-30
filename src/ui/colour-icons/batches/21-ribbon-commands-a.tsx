import type { ReactNode } from 'react'
import {
  Arrow,
  Bars,
  Box,
  c,
  Cross,
  Dim,
  Face,
  ghost,
  Grip,
  type IconDrawings,
  isoFit,
  Path3,
  type Proj,
  pts,
  R,
  rect,
  Sheet,
  solid,
} from '../kit'

/**
 * Design ribbon commands, first half: datum ends, joists, setups, Join and Cut geometry, windows,
 * Ceiling. Families: the gridline and its bubble; the deck over its joists; the setup page and its
 * gear; the wall and slab of Join; the block and the red void of Cut.
 */

/* ------------------------------------------------------------------ datums */

const Bubble = ({ x, y, r, off }: { x: number; y: number; r: number; off?: boolean }) =>
  off ? (
    <circle cx={x} cy={y} r={r} {...ghost()} strokeWidth={r > 4 ? 1.25 : 1} />
  ) : (
    <circle
      cx={x}
      cy={y}
      r={r}
      fill={c('blue', 1)}
      stroke={c('blue', 3)}
      strokeWidth={r > 4 ? 2 : 1.25}
    />
  )

/** "2D" and "EQ" as strokes, in cells 6 wide and 8 high. */
const LETTERS = {
  2: 'M0.5 2.2 Q0.5 0 3 0 Q5.5 0 5.5 2.2 Q5.5 3.6 3.6 5 L0.5 8 H5.7',
  D: 'M0.7 0 V8 H2.4 Q5.6 8 5.6 4 Q5.6 0 2.4 0 Z',
  E: 'M5.4 0 H0.7 V8 H5.4 M0.7 4 H4.7',
  Q: 'M3 0 Q5.7 0 5.7 4 Q5.7 8 3 8 Q0.3 8 0.3 4 Q0.3 0 3 0 Z M3.7 5.6 L5.9 8.4',
}
const Letters = ({
  text,
  x,
  y,
  k,
  w,
  gap = 9,
}: {
  text: readonly (keyof typeof LETTERS)[]
  x: number
  y: number
  k: number
  w: number
  gap?: number
}) => (
  <g transform={`translate(${x} ${y}) scale(${k})`}>
    {text.map((t, i) => (
      <path
        key={t}
        transform={`translate(${i * gap} 0)`}
        d={LETTERS[t]}
        stroke={c('blue', 3)}
        strokeWidth={w}
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
    ))}
  </g>
)

/* ------------------------------------------------------------------ joists */

const Deck = ({ small }: { small?: boolean }) =>
  small ? (
    <>
      <R x={0.5} y={0.5} w={15} h={3} hue="wood" tone={1} />
      <R x={0.5} y={13.5} w={15} h={2} hue="plaster" />
    </>
  ) : (
    <>
      <R x={1.5} y={1.5} w={29} h={6} hue="wood" tone={1} />
      <R x={1.5} y={26.5} w={29} h={4} hue="plaster" />
      <path d="M2.5 3 H29.5" stroke={c('wood', 0)} strokeWidth={1} strokeLinecap="butt" />
    </>
  )
const Joist = ({ x, w, blue, small }: { x: number; w: number; blue?: boolean; small?: boolean }) =>
  small ? (
    <R x={x} y={3.5} w={w} h={10} hue={blue ? 'blue' : 'wood'} />
  ) : (
    <>
      <R x={x} y={7.5} w={w} h={19} hue={blue ? 'blue' : 'wood'} />
      <path
        d={`M${x + 1} 8.5 L${x + w - 1} 25.5 M${x + w - 1} 8.5 L${x + 1} 25.5`}
        stroke={c(blue ? 'blue' : 'wood', blue ? 1 : 3)}
        strokeWidth={0.8}
      />
    </>
  )

/* ------------------------------------------------------------------ setups */

/** A gear: `n` teeth round (x, y), out to `r`, with a hole. */
function Gear({ x, y, r, n = 8 }: { x: number; y: number; r: number; n?: number }) {
  const at = (deg: number, rad: number) => {
    const a = (deg * Math.PI) / 180
    return [x + rad * Math.cos(a), y + rad * Math.sin(a)] as const
  }
  const step = 360 / n
  const teeth = Array.from({ length: n }, (_, i) => [
    at((i - 0.32) * step, r * 0.74),
    at((i - 0.2) * step, r),
    at((i + 0.2) * step, r),
    at((i + 0.32) * step, r * 0.74),
  ]).flat()
  return (
    <>
      <polygon {...solid('steel', 2)} points={pts(...teeth)} />
      <circle cx={x} cy={y} r={r * 0.34} {...solid('paper', 1)} stroke={c('steel', 'e')} />
    </>
  )
}
const setup = (both: boolean) => ({
  lg: () => (
    <>
      <Sheet x={2.5} y={1.5} w={21} h={28} fold={7} />
      <Bars rows={[[6, 6.5, 8]]} />
      <R x={1.5} y={10.5} w={24} h={8} r={1} hue="red" />
      {both && <R x={13.5} y={10.5} w={12} h={8} r={1} hue="blue" />}
      <Bars
        rows={[
          [6, 23, 6],
          [6, 26.5, 5],
        ]}
      />
      <Gear x={22} y={22} r={8.75} />
    </>
  ),
  sm: () => (
    <>
      <Sheet x={1.5} y={0.5} w={10} h={14} fold={3.5} />
      <rect x={0.5} y={4.5} width={12} height={4} fill={c('red')} />
      {both && <rect x={6.5} y={4.5} width={6} height={4} fill={c('blue', 3)} />}
      <circle cx={10.75} cy={10.75} r={3.4} fill={c('steel', 3)} />
      <path
        d="M10.75 5.75 V15.75 M5.75 10.75 H15.75 M7.4 7.4 L14.1 14.1 M14.1 7.4 L7.4 14.1"
        stroke={c('steel', 3)}
        strokeWidth={1.9}
        strokeLinecap="butt"
      />
      <circle cx={10.75} cy={10.75} r={1.6} fill={c('paper', 1)} />
    </>
  ),
})

/* ------------------------------------------------------------------ join and cut */

const block = (small: boolean, d: string, blue?: boolean): ReactNode => (
  <path
    d={d}
    {...(blue ? solid('blue', 1) : solid('slate', small ? 2 : 1))}
    stroke={c(blue ? 'blue' : 'slate', blue || small ? 3 : 'e')}
    strokeWidth={small ? 1 : blue ? 1.5 : 1}
  />
)
const Void = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <rect
    x={x}
    y={y}
    width={w}
    height={h}
    fill={c('red', 0)}
    stroke={c('red', 2)}
    strokeWidth={w > 8 ? 1.75 : 1}
    strokeDasharray={w > 8 ? '3 2' : '2 1'}
    strokeLinecap="butt"
  />
)

/* ------------------------------------------------------------------ solids */

const vl = isoFit([0, 0, 0, 10, 10, 8])
const vs = isoFit([0, 0, 0, 10, 10, 8], 16)

/** Build › Ceiling: a tiled panel on hangers, one tile lit. */
function CeilingPanel({ p, fine }: { p: Proj; fine: boolean }) {
  const t = 1.6
  const cells = fine ? [10 / 3, 20 / 3] : [5]
  return (
    <>
      <Box p={p} b={[0, 0, 0, 10, 10, t]} hue="plaster" shine={fine} />
      <Face
        p={p}
        at={{ z: t }}
        points={fine ? rect(10 / 3, 10 / 3, 20 / 3, 20 / 3) : rect(5, 5, 10, 10)}
        fill={c('gold', 2)}
      />
      {cells.map((k) => (
        <g key={k} stroke={c('plaster', 3)} strokeWidth={fine ? 0.9 : 0.75}>
          <Path3
            p={p}
            v={[
              [k, 0.3, t],
              [k, 9.7, t],
            ]}
          />
          <Path3
            p={p}
            v={[
              [0.3, k, t],
              [9.7, k, t],
            ]}
          />
        </g>
      ))}
      {[
        [1.6, 1.6],
        [8.4, 1.6],
        [1.6, 8.4],
        [8.4, 8.4],
      ]
        .filter(([x, y]) => (fine && x! < 5) || x !== y)
        .map(([x, y]) => (
          <g key={`${x}-${y}`}>
            <Path3
              p={p}
              v={[
                [x!, y!, t],
                [x!, y!, 8],
              ]}
              stroke={c('steel', 3)}
              strokeWidth={fine ? 1.75 : 1.25}
            />
          </g>
        ))}
    </>
  )
}

export const ICONS: IconDrawings = {
  'datum-add-elbow': {
    lg: () => (
      <>
        <path d="M7.5 20 V13" {...ghost()} strokeWidth={1.25} />
        <Bubble x={7.5} y={7.5} r={5.5} off />
        <path d="M7.5 30.5 V22.5 L24 18 V13" stroke={c('blue', 3)} strokeWidth={2.25} />
        <Bubble x={24} y={7.5} r={6} />
        <Grip x={7.5} y={22.5} r={2.5} />
        <Grip x={24} y={18} r={2.5} />
      </>
    ),
    sm: () => (
      <>
        <circle cx={3.5} cy={3.5} r={2.5} {...ghost()} strokeDasharray="1.5 1.5" />
        <path d="M3.5 15.5 V11.5 L12 9 V6" stroke={c('blue', 3)} strokeWidth={1.5} />
        <Bubble x={12} y={3.75} r={3} />
        <Grip x={3.5} y={11.25} r={1.5} />
        <Grip x={12} y={9} r={1.5} />
      </>
    ),
  },
  'datum-remove-elbow': {
    lg: () => (
      <>
        <path d="M7.5 25 L24 20 V13" {...ghost()} strokeWidth={1.25} />
        <Bubble x={24} y={7.5} r={5.5} off />
        <path d="M7.5 30.5 V13" stroke={c('blue', 3)} strokeWidth={2.25} />
        <Bubble x={7.5} y={7.5} r={6} />
        <Cross x={21.5} y={22} r={5} />
      </>
    ),
    sm: () => (
      <>
        <circle cx={12.5} cy={3.5} r={2.5} {...ghost()} strokeDasharray="1.5 1.5" />
        <path d="M4 15.5 V6" stroke={c('blue', 3)} strokeWidth={1.5} />
        <Bubble x={4} y={3.75} r={3} />
        <path d="M8 9 L14 15 M14 9 L8 15" stroke={c('red')} strokeWidth={2} />
      </>
    ),
  },
  'datum-extents-2d': {
    lg: () => (
      <>
        <path d="M12 7 H20" stroke={c('blue', 3)} strokeWidth={2.25} strokeLinecap="butt" />
        <Bubble x={6.5} y={7} r={5} />
        <Bubble x={25.5} y={7} r={5} />
        <Letters text={[2, 'D']} x={4.5} y={17} k={1.6} w={1.8} gap={8.3} />
      </>
    ),
    sm: () => (
      <>
        <path d="M5 3 H11" stroke={c('blue', 3)} strokeWidth={1.25} strokeLinecap="butt" />
        <Bubble x={3} y={3} r={2.25} />
        <Bubble x={13} y={3} r={2.25} />
        <Letters text={[2, 'D']} x={1.5} y={8} k={0.85} w={2} gap={9} />
      </>
    ),
  },
  'dimension-equal': {
    lg: () => (
      <>
        <Letters text={['E', 'Q']} x={6.5} y={2} k={1.25} w={1.9} gap={8.6} />
        <Dim a={[3.5, 18.5]} b={[16, 18.5]} ext={4} />
        <Dim a={[16, 18.5]} b={[28.5, 18.5]} ext={4} />
        {[1.5, 13.5, 25.5].map((x) => (
          <R key={x} x={x} y={23.5} w={5} h={7} hue="slate" tone={1} />
        ))}
      </>
    ),
    sm: () => (
      <>
        <Letters text={['E', 'Q']} x={2} y={1} k={0.85} w={1.9} gap={8} />
        <Dim a={[2, 12.5]} b={[8, 12.5]} />
        <Dim a={[8, 12.5]} b={[14, 12.5]} />
        <path d="M2 10 V15.5 M8 10 V15.5 M14 10 V15.5" stroke={c('blue', 3)} strokeWidth={0.75} />
      </>
    ),
  },
  'double-joist': {
    lg: () => (
      <>
        <Joist x={2.5} w={5} />
        <Joist x={11} w={5} />
        <Joist x={16} w={5} blue />
        <Joist x={24.5} w={5} />
        <Deck />
      </>
    ),
    sm: () => (
      <>
        <Joist x={1.5} w={2} small />
        <Joist x={5.5} w={2.5} small />
        <Joist x={8} w={2.5} blue small />
        <Joist x={12.5} w={2} small />
        <Deck small />
      </>
    ),
  },
  'reset-joist': {
    lg: () => (
      <>
        <rect x={24.5} y={7.5} width={5} height={19} {...ghost()} strokeWidth={1.25} />
        <Joist x={2.5} w={5} />
        <Joist x={12.5} w={5} blue />
        <Deck />
        <Arrow from={[29, 17]} to={[18.5, 17]} w={3.5} head={6.5} />
      </>
    ),
    sm: () => (
      <>
        <path d="M12.5 4 V13 M14.5 4 V13" {...ghost()} strokeDasharray="1.5 1.5" />
        <Joist x={1.5} w={2} small />
        <Joist x={5.5} w={2.5} blue small />
        <Deck small />
        <Arrow from={[15, 8.5]} to={[8.75, 8.5]} w={2} head={3.5} />
      </>
    ),
  },
  'export-setups': setup(true),
  'pdf-setups': setup(false),
  'previous-view': {
    lg: () => (
      <>
        <Sheet x={1.5} y={9.5} w={29} h={21} />
        <path {...solid('roof')} d="M11.5 22 L19.5 15 L27.5 22 Z" />
        <path {...solid('plaster', 2)} d="M13.5 22 H25.5 V27.5 H13.5 Z" />
        <Arrow from={[21, 8.5]} to={[1, 8.5]} w={5.5} head={10} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={5.5} w={15} h={10} />
        <path d="M6 12 L10 8.5 L14 12 Z" fill={c('roof')} />
        <rect x={7} y={11.5} width={6} height={2.5} fill={c('plaster', 3)} />
        <path d="M0.25 5 L5 0.5 V3.25 H11 V6.75 H5 V9.5 Z" fill={c('orange')} />
      </>
    ),
  },
  issues: {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={24} h={26} />
        <path {...solid('blue')} d="M1.5 7.5 V3 Q1.5 1.5 3 1.5 H24 Q25.5 1.5 25.5 3 V7.5 Z" />
        <circle cx={6} cy={12.5} r={1.9} fill={c('red')} />
        <circle cx={6} cy={18} r={1.9} fill={c('red')} />
        <circle cx={6} cy={23.5} r={1.9} fill={c('slate')} />
        <Bars
          t={2.25}
          rows={[
            [10, 12.5, 12],
            [10, 18, 6],
            [10, 23.5, 3],
          ]}
        />
        <path
          {...solid('gold', 2)}
          strokeWidth={1.25}
          d="M20.5 12.5 Q21.5 11 22.5 12.5 L31 28 Q31.5 30.5 29.5 30.5 H13.5 Q11.5 30.5 12.2 28 Z"
        />
        <path d="M21.5 17 V23.5" stroke={c('gold', 'e')} strokeWidth={2.75} />
        <circle cx={21.5} cy={27.3} r={1.6} fill={c('gold', 'e')} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={12} h={13} />
        <rect x={0.5} y={0.5} width={12} height={3} fill={c('blue', 3)} />
        <path
          d="M2.5 6.5 H7 M2.5 9.5 H5"
          stroke={c('red')}
          strokeWidth={1.5}
          strokeLinecap="butt"
        />
        <path {...solid('gold', 2)} d="M10.5 5.5 L15.5 15.5 H5.5 Z" />
        <path d="M10.5 9 V11.75 M10.5 13.6 V13.8" stroke={c('gold', 'e')} strokeWidth={1.5} />
      </>
    ),
  },
  'join-geometry': {
    lg: () => (
      <>
        {block(false, 'M2.5 1.5 H12.5 V17.5 H30.5 V27.5 H12.5 V30.5 H2.5 Z', true)}
        <Arrow from={[30.5, 9]} to={[14.5, 9]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        {block(true, 'M0.5 0.5 H5.5 V8.5 H15.5 V13.5 H5.5 V15.5 H0.5 Z', true)}
        <Arrow from={[15.5, 4]} to={[7, 4]} w={2} head={4} />
      </>
    ),
  },
  'unjoin-geometry': {
    lg: () => (
      <>
        {block(false, 'M1.5 1.5 H11.5 V30.5 H1.5 Z')}
        {block(false, 'M17.5 17.5 H30.5 V27.5 H17.5 Z')}
        <Arrow from={[14.5, 9]} to={[30.5, 9]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        {block(true, 'M0.5 0.5 H5.5 V15.5 H0.5 Z')}
        {block(true, 'M8.5 8.5 H15.5 V13.5 H8.5 Z')}
        <Arrow from={[7, 4]} to={[15.5, 4]} w={2} head={4} />
      </>
    ),
  },
  'switch-join-order': {
    lg: () => (
      <>
        {block(false, 'M2.5 1.5 H12.5 V30.5 H2.5 Z')}
        {block(false, 'M2.5 17.5 H30.5 V27.5 H2.5 Z', true)}
        <Arrow from={[15, 4.75]} to={[30.5, 4.75]} w={2.75} head={5.75} />
        <Arrow from={[30.5, 12.25]} to={[15, 12.25]} w={2.75} head={5.75} />
      </>
    ),
    sm: () => (
      <>
        {block(true, 'M0.5 0.5 H5.5 V15.5 H0.5 Z')}
        {block(true, 'M0.5 9.5 H15.5 V13.5 H0.5 Z', true)}
        <Arrow from={[7, 2]} to={[15.5, 2]} w={1.5} head={3} />
        <Arrow from={[15.5, 6.25]} to={[7, 6.25]} w={1.5} head={3} />
      </>
    ),
  },
  'cut-geometry': {
    lg: () => (
      <>
        {block(false, 'M1.5 1.5 H21.5 V9.5 H11.5 V22.5 H21.5 V30.5 H1.5 Z', true)}
        <Void x={13.5} y={11.5} w={17} h={9} />
      </>
    ),
    sm: () => (
      <>
        {block(true, 'M0.5 0.5 H10.5 V4.5 H5.5 V11.5 H10.5 V15.5 H0.5 Z', true)}
        <Void x={7.5} y={6} w={8} h={4} />
      </>
    ),
  },
  'uncut-geometry': {
    lg: () => (
      <>
        {block(false, 'M1.5 1.5 H15.5 V30.5 H1.5 Z')}
        <Void x={19.5} y={3.5} w={11} h={13} />
        <Arrow from={[17.5, 24.5]} to={[31, 24.5]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        {block(true, 'M0.5 0.5 H7.5 V15.5 H0.5 Z')}
        <Void x={9.5} y={1.5} w={6} h={6} />
        <Arrow from={[9, 12]} to={[15.75, 12]} w={2} head={4} />
      </>
    ),
  },
  'tile-window-main': {
    lg: () => (
      <>
        <Sheet x={1.5} y={6.5} w={24} h={24} />
        <path {...solid('blue')} d="M1.5 12.5 V8 Q1.5 6.5 3 6.5 H24 Q25.5 6.5 25.5 8 V12.5 Z" />
        <Sheet x={17.5} y={1.5} w={13} h={11} />
        <path
          {...solid('slate', 3)}
          d="M17.5 5.5 V3 Q17.5 1.5 19 1.5 H29 Q30.5 1.5 30.5 3 V5.5 Z"
        />
        <Arrow from={[23, 10]} to={[7, 26]} w={4} head={9} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={3.5} w={12} h={12} />
        <rect x={0.5} y={3.5} width={12} height={3} fill={c('blue', 3)} />
        <Sheet x={8.5} y={0.5} w={7} h={6} />
        <rect x={8.5} y={0.5} width={7} height={2} fill={c('slate', 3)} />
        <Arrow from={[11.5, 5]} to={[3, 13.5]} w={2} head={4.5} />
      </>
    ),
  },
  ceiling: {
    lg: () => <CeilingPanel p={vl} fine />,
    sm: () => <CeilingPanel p={vs} fine={false} />,
  },
}
