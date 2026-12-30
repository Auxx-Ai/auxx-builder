import type { ReactNode } from 'react'
import {
  ArcArrow,
  Bars,
  Box,
  c,
  Check,
  Dim,
  ghost,
  type IconDrawings,
  isoFit,
  Path3,
  R,
  solid,
} from '../kit'

/**
 * Design views, second half: detail levels, hide and isolate, the Show switches.
 * Detail levels: a cut wall that gets richer, with one to three level bars (or A) above.
 * Hide and isolate: four things of two categories, squares and discs. Blue is what the command
 * acts on, dashed is hidden; "element" touches one square, "category" both.
 */

/* ------------------------------------------------------------------ detail levels */

const bars = (n: number, small: boolean) =>
  (small
    ? [
        [1, 4, 4, 2],
        [6, 2.5, 4, 3.5],
        [11, 0.5, 4, 5.5],
      ]
    : [
        [2.5, 8.5, 7, 4],
        [12.5, 5.5, 7, 7],
        [22.5, 1.5, 7, 11],
      ]
  ).map(([x, y, w, h], i) =>
    small && i < n ? (
      <rect key={x} x={x} y={y} width={w} height={h} fill={c('blue', 3)} />
    ) : small ? (
      <rect
        key={x}
        x={x! + 0.5}
        y={y! + 0.5}
        width={w! - 1}
        height={h! - 1}
        stroke={c('slate', 3)}
      />
    ) : (
      <R
        key={x}
        x={x!}
        y={y!}
        w={w!}
        h={h!}
        hue={i < n ? 'blue' : 'paper'}
        tone={i < n ? 2 : 1}
        stroke={c(i < n ? 'blue' : 'slate', i < n ? 'e' : 3)}
      />
    ),
  )

const cutWall = (level: 1 | 2 | 3, small: boolean) => {
  if (small)
    return level === 1 ? (
      <R x={0.5} y={8.5} w={15} h={7} hue="slate" tone={2} stroke={c('slate', 3)} />
    ) : (
      <>
        <rect x={0.5} y={8.5} width={15} height={7} fill={c('core', 1)} />
        <rect x={0.5} y={8} width={15} height={3} fill={c('brick')} />
        <rect x={0.5} y={14} width={15} height={2} fill={c('plaster', 3)} />
        {level === 3 && (
          <>
            <path d="M5.5 8 V11 M10.5 8 V11" stroke={c('brick', 0)} strokeLinecap="butt" />
            <path
              d="M1 13.5 L3 11.5 L5 13.5 L7 11.5 L9 13.5 L11 11.5 L13 13.5 L15 11.5"
              stroke={c('core', 'e')}
              strokeWidth={0.9}
            />
          </>
        )}
      </>
    )
  return level === 1 ? (
    <R x={1.5} y={16.5} w={29} h={14} hue="slate" tone={2} />
  ) : (
    <>
      <R x={1.5} y={16.5} w={29} h={6} hue="brick" />
      <R x={1.5} y={22.5} w={29} h={5} hue="core" tone={1} />
      <R x={1.5} y={27.5} w={29} h={3} hue="plaster" />
      {level === 3 && (
        <>
          <path
            d="M2 19.5 H30 M8 16.5 V19.5 M16 16.5 V19.5 M24 16.5 V19.5 M4.5 19.5 V22.5 M12 19.5 V22.5 M20 19.5 V22.5 M27.5 19.5 V22.5"
            stroke={c('brick', 0)}
            strokeWidth={0.9}
            strokeLinecap="butt"
          />
          <path
            d="M2.5 26.5 L5.2 23.5 L7.9 26.5 L10.6 23.5 L13.3 26.5 L16 23.5 L18.7 26.5 L21.4 23.5 L24.1 26.5 L26.8 23.5 L29.5 26.5"
            stroke={c('core', 'e')}
            strokeWidth={0.9}
          />
        </>
      )}
    </>
  )
}

const level = (n: 1 | 2 | 3) => ({
  lg: () => (
    <>
      {bars(n, false)}
      {cutWall(n, false)}
    </>
  ),
  sm: () => (
    <>
      {bars(n, true)}
      {cutWall(n, true)}
    </>
  ),
})

/* ------------------------------------------------------------------ hide and isolate */

type State = 'on' | 'rest' | 'off' | 'gone'
/**
 * One of the four: `disc` for the second category; the states are kept, untouched, hidden with the
 * rest, and picked to be hidden.
 */
function Thing({
  x,
  y,
  s,
  disc,
  state,
}: {
  x: number
  y: number
  s: number
  disc?: boolean
  state: State
}) {
  const small = s < 10
  const look =
    state === 'on'
      ? { fill: c('blue', 2), stroke: small ? c('blue', 3) : c('blue', 'e') }
      : state === 'rest'
        ? { fill: c('slate', small ? 2 : 1), stroke: small ? c('slate', 3) : c('slate', 'e') }
        : {
            ...ghost(state === 'gone' ? 'blue' : 'slate'),
            strokeDasharray: small ? '1.5 1.5' : '2.5 2',
            strokeWidth: small ? 1 : 1.25,
          }
  return <rect x={x} y={y} width={s} height={s} rx={disc ? s / 2 : small ? 0.5 : 1.5} {...look} />
}
/** The four, in reading order: square, disc, disc, square. */
const four = (states: readonly [State, State, State, State]) => {
  const at = (a: number, b: number, s: number): ReactNode =>
    states.map((state, i) => (
      <Thing
        key={`${i % 2}-${i > 1}`}
        x={i % 2 ? b : a}
        y={i > 1 ? b : a}
        s={s}
        disc={i === 1 || i === 2}
        state={state}
      />
    ))
  return { lg: () => <>{at(1.5, 17.5, 13)}</>, sm: () => <>{at(0.5, 9.5, 6)}</> }
}

/* ------------------------------------------------------------------ show */

const gl = isoFit([0, 0, 0, 12, 12, 0.6])
const gs = isoFit([0, 0, 0, 12, 12, 0.6], 16)

export const ICONS: IconDrawings = {
  'detail-level-coarse': level(1),
  'detail-level-medium': level(2),
  'detail-level-fine': level(3),
  'detail-level-auto': {
    lg: () => (
      <>
        <path
          d="M9.5 13.5 L14 1.5 H18 L22.5 13.5 H18.9 L18 10.8 H14 L13.1 13.5 Z M14.9 8 H17.1 L16 4.6 Z"
          fillRule="evenodd"
          {...solid('blue')}
        />
        {cutWall(2, false)}
      </>
    ),
    sm: () => (
      <>
        <path d="M4 7 L6.75 0.5 H9.25 L12 7 H9.75 L9.25 5.5 H6.75 L6.25 7 Z" fill={c('blue', 3)} />
        <rect x={7.5} y={2.5} width={1} height={1.5} fill={c('blue', 0)} />
        {cutWall(2, true)}
      </>
    ),
  },
  'hide-element': four(['gone', 'rest', 'rest', 'rest']),
  'hide-category': four(['gone', 'rest', 'rest', 'gone']),
  'isolate-element': four(['on', 'off', 'off', 'off']),
  'isolate-category': four(['on', 'off', 'off', 'on']),
  'reveal-hidden': {
    lg: () => (
      <>
        <path
          d="M16 1.2 V3 M5.2 4.7 L6.8 6.3 M26.8 4.7 L25.2 6.3 M1.5 15 H3.7 M30.5 15 H28.3"
          stroke={c('gold')}
          strokeWidth={2.25}
        />
        <path
          {...solid('gold', 1)}
          d="M12 23.5 C12 20 7 18.5 7 13.5 A9 9 0 0 1 25 13.5 C25 18.5 20 20 20 23.5 Z"
        />
        <path d="M10.5 13 A5.5 5.5 0 0 1 15 8" stroke={c('gold', 0)} strokeWidth={2} />
        <path {...solid('steel')} d="M12 23.5 H20 V28 L18 30.5 H14 L12 28 Z" />
        <path d="M12.5 26.5 H19.5" stroke={c('steel', 'e')} strokeWidth={0.9} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M8 0.5 V1 M2.4 2.4 L2.9 2.9 M13.6 2.4 L13.1 2.9 M0.75 7.5 H1.5 M15.25 7.5 H14.5"
          stroke={c('gold', 3)}
          strokeWidth={1.25}
        />
        <path
          d="M6 11.5 C6 9.75 3.75 9.25 3.75 6.75 A4.25 4.25 0 0 1 12.25 6.75 C12.25 9.25 10 9.75 10 11.5 Z"
          fill={c('gold', 1)}
          stroke={c('gold', 3)}
        />
        <path d="M5.75 12 H10.25 V14 L9 15.75 H7 L5.75 14 Z" fill={c('steel', 3)} />
      </>
    ),
  },
  'reset-hide-isolate': {
    lg: () => (
      <>
        <ArcArrow cx={16.5} cy={16.5} r={11.5} a0={40} a1={-240} w={4} head={8.5} />
        <Thing x={8.8} y={9.5} s={10} state="on" />
        <Thing x={14} y={14} s={10} disc state="rest" />
      </>
    ),
    sm: () => (
      <>
        <ArcArrow cx={8} cy={8.25} r={6.25} a0={35} a1={-245} w={2} head={4.5} />
        <Thing x={5} y={5} s={4} state="on" />
        <Thing x={7} y={7} s={4.5} disc state="rest" />
      </>
    ),
  },
  'hide-taken-off': {
    lg: () => (
      <>
        <rect x={2} y={2} width={28} height={28} fill={c('paper', 1)} />
        <rect x={6} y={6} width={14} height={20} fill={c('green', 0)} />
        <rect
          x={6.5}
          y={6.5}
          width={13}
          height={19}
          stroke={c('green', 2)}
          strokeWidth={1.5}
          strokeDasharray="3 2"
        />
        <path
          d="M3 3 H29 V29 H3 Z M22 3 V12 M22 18 V29"
          stroke={c('device')}
          strokeWidth={3}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <Check x={12} y={16.5} k={1.15} />
      </>
    ),
    sm: () => (
      <>
        <rect x={1} y={1} width={14} height={14} fill={c('green', 0)} />
        <path
          d="M1.5 1.5 H14.5 V14.5 H1.5 Z"
          stroke={c('device')}
          strokeWidth={2}
          strokeLinejoin="miter"
        />
        <path d="M4.5 8.5 L7 11 L11.5 5" stroke={c('green', 3)} strokeWidth={2} />
      </>
    ),
  },
  'show-dimensions': {
    lg: () => (
      <>
        <R x={11.5} y={11.5} w={18} h={18} r={1} hue="slate" tone={3} />
        <R x={15.5} y={15.5} w={10} h={10} hue="paper" tone={1} stroke={c('slate', 'e')} />
        <Dim a={[11.5, 4]} b={[29.5, 4]} ext={5.5} />
        <Dim a={[4, 29.5]} b={[4, 11.5]} ext={5.5} />
      </>
    ),
    sm: () => (
      <>
        <path d="M7 7 H14 V14 H7 Z" fill={c('paper', 1)} stroke={c('slate', 3)} strokeWidth={2} />
        <Dim a={[6.5, 2]} b={[14, 2]} ext={2.5} />
        <Dim a={[2, 14]} b={[2, 6.5]} ext={2.5} />
      </>
    ),
  },
  'show-ground-grid': {
    lg: () => (
      <g transform="translate(0 2.5)">
        <Box p={gl} b={[0, 0, 0, 12, 12, 0.6]} hue="blue" shine={false} />
        <Path3
          p={gl}
          v={[
            [0, 0, 0.6],
            [12, 0, 0.6],
            [12, 12, 0.6],
            [0, 12, 0.6],
          ]}
          fill={c('blue', 0)}
        />
        {[3, 6, 9].map((t) => (
          <g key={t} stroke={c('blue', 2)} strokeWidth={1}>
            <Path3
              p={gl}
              v={[
                [t, 0, 0.6],
                [t, 12, 0.6],
              ]}
            />
            <Path3
              p={gl}
              v={[
                [0, t, 0.6],
                [12, t, 0.6],
              ]}
            />
          </g>
        ))}
        <Path3
          p={gl}
          v={[
            [0, 0, 0.6],
            [12, 0, 0.6],
            [12, 12, 0.6],
            [0, 12, 0.6],
            [0, 0, 0.6],
          ]}
          stroke={c('blue', 'e')}
        />
        <Box p={gl} b={[4.2, 4.2, 0.6, 7.8, 7.8, 5.2]} hue="concrete" />
      </g>
    ),
    sm: () => (
      <g transform="translate(0 1.25)">
        <Path3
          p={gs}
          v={[
            [0, 0, 0.6],
            [12, 0, 0.6],
            [12, 12, 0.6],
            [0, 12, 0.6],
            [0, 0, 0.6],
          ]}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
        />
        {[4, 8].map((t) => (
          <g key={t} stroke={c('blue', 2)} strokeWidth={0.9}>
            <Path3
              p={gs}
              v={[
                [t, 0, 0.6],
                [t, 12, 0.6],
              ]}
            />
            <Path3
              p={gs}
              v={[
                [0, t, 0.6],
                [12, t, 0.6],
              ]}
            />
          </g>
        ))}
        <Box p={gs} b={[4, 4, 0.6, 8, 8, 4.9]} hue="concrete" />
      </g>
    ),
  },
  'show-labels': {
    lg: () => (
      <>
        <R x={1.5} y={16.5} w={14} h={14} r={1} hue="slate" tone={1} />
        <path d="M8.5 23.5 L14.5 13" stroke={c('blue', 3)} strokeWidth={2} />
        <circle cx={8.5} cy={23.5} r={2.5} fill={c('blue', 3)} />
        <path
          d="M6.5 9 L12 1.5 H29 Q30.5 1.5 30.5 3 V15 Q30.5 16.5 29 16.5 H12 Z"
          fill={c('blue')}
          stroke={c('blue', 'e')}
        />
        <Bars
          color={c('paper', 1)}
          t={2.25}
          rows={[
            [14, 6.5, 12.5],
            [14, 11.5, 8],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={8.5} w={7} h={7} hue="slate" tone={1} />
        <path d="M4 12 L7 7" stroke={c('blue', 3)} strokeWidth={1.25} />
        <circle cx={4} cy={12} r={1.25} fill={c('blue', 3)} />
        <path d="M3 4.5 L6 0.5 H15.5 V8.5 H6 Z" fill={c('blue', 3)} />
        <Bars color={c('paper', 1)} t={1.5} rows={[[7, 4.5, 6.5]]} />
      </>
    ),
  },
  'show-section-markers': {
    lg: () => (
      <>
        <R x={11.5} y={11.5} w={19} h={19} r={1} hue="slate" tone={3} />
        <rect x={15} y={15} width={12} height={12} fill={c('paper', 1)} />
        <path
          d="M21 12 V31.5 M12 21 H31.5"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="5 2 1.5 2"
          strokeLinecap="butt"
        />
        <Marker x={21} y={6.25} r={5.25} />
        <Marker x={6.25} y={21} r={5.25} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M7 7 H14.5 V14.5 H7 Z"
          fill={c('paper', 1)}
          stroke={c('slate', 3)}
          strokeWidth={2}
        />
        <path
          d="M10.75 5 V16 M5 10.75 H16"
          stroke={c('blue', 3)}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
        <Marker x={10.75} y={3} r={2.5} />
        <Marker x={3} y={10.75} r={2.5} />
      </>
    ),
  },
}

/** A section marker: `section`'s bubble, its lower half filled. */
function Marker({ x, y, r }: { x: number; y: number; r: number }) {
  const small = r < 5
  return (
    <>
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={c('blue', 0)}
        stroke={c('blue', 3)}
        strokeWidth={small ? 1 : 1.5}
      />
      <path d={`M${x - r} ${y} A${r} ${r} 0 0 0 ${x + r} ${y} Z`} fill={c('blue', 3)} />
    </>
  )
}
