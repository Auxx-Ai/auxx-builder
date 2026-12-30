import type { ReactNode } from 'react'
import {
  Arrow,
  Bars,
  Box,
  c,
  Face,
  type Hue,
  type IconDrawings,
  isoFit,
  type Pt,
  R,
  rect,
  solid,
  useSmall,
} from '../kit'

/**
 * The analytical model: sticks (beams gold, columns blue) between green nodes, panels light violet,
 * supports violet on hatched ground, loads red block arrows.
 */

/** A member's stick: edged in both masters, so gold holds on white. */
function Stick({ a, b, hue = 'gold', w }: { a: Pt; b: Pt; hue?: Hue; w?: number }) {
  const small = useSmall()
  const width = w ?? (small ? 1.75 : 3.5)
  const d = `M${a[0]} ${a[1]} L${b[0]} ${b[1]}`
  return (
    <g>
      <path d={d} stroke={c(hue, 'e')} strokeWidth={width + (small ? 1.5 : 1.8)} />
      <path d={d} stroke={c(hue, 2)} strokeWidth={width} />
      {!small && <path d={d} stroke={c(hue, 1)} strokeWidth={1} />}
    </g>
  )
}
function Node({ at, hue = 'green', r }: { at: Pt; hue?: Hue; r?: number }) {
  const small = useSmall()
  const k = r ?? (small ? 1.9 : 3.25)
  return (
    <g>
      <circle cx={at[0]} cy={at[1]} r={k} {...solid(hue)} />
      {!small && <circle cx={at[0] - 0.9} cy={at[1] - 0.9} r={1} fill={c(hue, 0)} />}
    </g>
  )
}

/** The ground of a support: a deep line and its hatching. */
function Ground() {
  return useSmall() ? (
    <>
      <path
        d="M4.5 12.5 L2 15 M8.75 12.5 L6.25 15 M13 12.5 L10.5 15"
        stroke={c('violet', 3)}
        strokeWidth={1.5}
      />
      <path d="M1 11.5 H15" stroke={c('violet', 3)} strokeWidth={2} />
    </>
  ) : (
    <>
      <path
        d="M8 23.5 L3 29.5 M14.5 23.5 L9.5 29.5 M21 23.5 L16 29.5 M27.5 23.5 L22.5 29.5"
        stroke={c('violet')}
        strokeWidth={2.25}
      />
      <path d="M2.5 23 H29.5" stroke={c('violet', 3)} strokeWidth={3} />
    </>
  )
}

const ml = isoFit([0, 0, 0, 10, 4, 6])
const ms = isoFit([0, 0, 0, 9, 4, 6.5], 16)
const pl = isoFit([0, 0, 0, 10, 0, 7.5], 32, 4.5)
const ps = isoFit([0, 0, 0, 10, 0, 7.5], 16, 2.1)
const al = isoFit([0, 0, 0, 10, 10, 7.5])
const as = isoFit([0, 0, 0, 10, 10, 8], 16)
const gl = isoFit([0, 0, 0, 10, 4, 6], 32, 1.5)

/** An upright analytical panel with a node at each corner; `hole` cuts an opening in it. */
function Panel({ hole }: { hole?: boolean }): ReactNode {
  const small = useSmall()
  const [p, h] = small ? [ps, 7.5] : [pl, 7.5]
  return (
    <>
      <Face
        p={p}
        at={{ y: 0 }}
        points={rect(0, 0, 10, h)}
        fill={c('violet', 1)}
        stroke={c('violet', 3)}
        strokeWidth={small ? 1.25 : 2}
      />
      {!small && !hole && (
        <path
          d={`M${p(5, 0, 0)} L${p(5, 0, h)} M${p(0, 0, h / 2)} L${p(10, 0, h / 2)}`}
          stroke={c('violet')}
          strokeWidth={0.9}
        />
      )}
      {hole && (
        <Face
          p={p}
          at={{ y: 0 }}
          points={small ? rect(2.4, 1.8, 7.6, 5.7) : rect(2.7, 1.9, 7.3, 5.6)}
          fill={c('paper', 1)}
          stroke={c('magenta')}
          strokeWidth={small ? 1.25 : 2.25}
        />
      )}
      {[p(0, 0, h), p(10, 0, h), p(0, 0, 0), p(10, 0, 0)].map((at) => (
        <Node key={at.join()} at={at} r={small ? 1.5 : undefined} />
      ))}
    </>
  )
}

export const ICONS: IconDrawings = {
  'analytical-member': {
    lg: () => (
      <>
        <Box p={ml} b={[0, 0, 0, 10, 4, 6]} hue="slate" />
        <Stick a={ml(1.7, 4, 3)} b={ml(9, 4, 3)} />
        <Node at={ml(1.7, 4, 3)} />
        <Node at={ml(9, 4, 3)} />
      </>
    ),
    sm: () => (
      <>
        <Box p={ms} b={[0, 0, 0, 9, 4, 6.5]} hue="slate" />
        <Stick a={ms(1.5, 4, 3.25)} b={ms(8, 4, 3.25)} />
        <Node at={ms(1.5, 4, 3.25)} />
        <Node at={ms(8, 4, 3.25)} />
      </>
    ),
  },
  'analytical-panel': {
    lg: () => <Panel />,
    sm: () => <Panel />,
  },
  'analytical-opening': {
    lg: () => <Panel hole />,
    sm: () => <Panel hole />,
  },
  'support-pinned': {
    lg: () => (
      <>
        <Ground />
        <path {...solid('violet')} d="M16 1.75 L27.5 21.5 H4.5 Z" />
        <path d="M16 4.5 L7 20" stroke={c('violet', 1)} strokeWidth={1.5} />
      </>
    ),
    sm: () => (
      <>
        <Ground />
        <path fill={c('violet')} d="M8 0.5 L14 10.5 H2 Z" />
      </>
    ),
  },
  'support-roller': {
    lg: () => (
      <>
        <Ground />
        <circle cx={16} cy={11.5} r={10} {...solid('violet')} />
        <path d="M9 11 A7 7 0 0 1 14 4.8" stroke={c('violet', 1)} strokeWidth={1.75} />
      </>
    ),
    sm: () => (
      <>
        <Ground />
        <circle cx={8} cy={5.5} r={5} fill={c('violet')} />
      </>
    ),
  },
  'support-fixed': {
    lg: () => (
      <>
        <Ground />
        <Stick hue="blue" w={5} a={[16, 4]} b={[16, 16]} />
        <R x={5.5} y={12.5} w={21} h={9} hue="violet" />
        <path d="M6.75 13.75 H25.5" stroke={c('violet', 1)} strokeWidth={1.5} />
      </>
    ),
    sm: () => (
      <>
        <Ground />
        <path d="M8 2 V7" stroke={c('blue', 3)} strokeWidth={3} />
        <rect x={2} y={6} width={12} height={4.5} fill={c('violet')} />
      </>
    ),
  },
  'point-load': {
    lg: () => (
      <>
        <Stick w={4.5} a={[4, 19]} b={[28, 28]} />
        <Arrow hue="red" from={[16, 1.5]} to={[16, 20.5]} w={6} head={10} />
      </>
    ),
    sm: () => (
      <>
        <Stick w={2} a={[2, 9.5]} b={[14, 14]} />
        <Arrow hue="red" from={[8, 0.5]} to={[8, 10]} w={3} head={5.5} />
      </>
    ),
  },
  'line-load': {
    lg: () => (
      <>
        <Stick w={4.5} a={[4, 18.5]} b={[28, 28]} />
        <path d="M4.5 3.5 L27.5 12.6" stroke={c('red', 'e')} strokeWidth={4} />
        {[0, 1, 2].map((i) => (
          <Arrow
            key={i}
            hue="red"
            from={[5 + i * 11, 3.7 + i * 4.35]}
            to={[5 + i * 11, 16 + i * 4.35]}
            w={3}
            head={6}
          />
        ))}
        <path d="M4.5 3.5 L27.5 12.6" stroke={c('red')} strokeWidth={2.4} />
      </>
    ),
    sm: () => (
      <>
        <Stick w={2} a={[2, 9.5]} b={[14, 14]} />
        <path d="M2 1.5 L14 6" stroke={c('red')} strokeWidth={1.75} />
        {[2.5, 8, 13.5].map((x) => (
          <Arrow
            key={x}
            hue="red"
            from={[x, 0.8 + x * 0.375]}
            to={[x, 7.8 + x * 0.375]}
            w={1.5}
            head={3.25}
          />
        ))}
      </>
    ),
  },
  'area-load': {
    lg: () => (
      <>
        <Face
          p={al}
          at={{ z: 0 }}
          points={rect(0, 0, 10, 10)}
          fill={c('red', 1)}
          stroke={c('red', 3)}
          strokeWidth={1.75}
        />
        {(
          [
            [8, 2],
            [2, 8],
            [8, 8],
          ] as const
        ).map(([x, y]) => (
          <Arrow
            key={`${x}-${y}`}
            hue="red"
            from={al(x, y, 10)}
            to={al(x, y, 0.2)}
            w={3.5}
            head={7}
          />
        ))}
      </>
    ),
    sm: () => (
      <>
        <Face
          p={as}
          at={{ z: 0 }}
          points={rect(0, 0, 10, 10)}
          fill={c('red', 1)}
          stroke={c('red', 3)}
        />
        {(
          [
            [8.2, 1.8],
            [1.8, 8.2],
          ] as const
        ).map(([x, y]) => (
          <Arrow key={`${x}-${y}`} hue="red" from={as(x, y, 10)} to={as(x, y, 0)} w={2} head={4} />
        ))}
        <Arrow hue="red" from={as(8, 8, 10)} to={as(8, 8, 0)} w={2} head={4} />
      </>
    ),
  },
  'load-cases': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={1} hue="paper" tone={1} />
        <path
          d="M1.5 8.5 V2.5 Q1.5 1.5 2.5 1.5 H29.5 Q30.5 1.5 30.5 2.5 V8.5 Z"
          {...solid('slate', 3)}
        />
        <path d="M2 19.5 H30" stroke={c('paper', 3)} />
        <Arrow hue="red" from={[8, 10]} to={[8, 18.5]} w={3} head={5.5} />
        <Arrow hue="blue" from={[8, 21]} to={[8, 29.5]} w={3} head={5.5} />
        <Bars
          t={2.5}
          rows={[
            [14, 14, 13],
            [14, 25, 10],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} hue="paper" tone={1} />
        <rect x={0.5} y={0.5} width={15} height={3} {...solid('slate', 3)} />
        <Arrow hue="red" from={[4, 4.5]} to={[4, 9]} w={2} head={3} />
        <Arrow hue="blue" from={[4, 10]} to={[4, 14.5]} w={2} head={3} />
        <Bars
          t={1.5}
          rows={[
            [7.5, 6.75, 6],
            [7.5, 12.25, 5],
          ]}
        />
      </>
    ),
  },
  'generate-analytical': {
    lg: () => (
      <>
        <Box p={gl} b={[0, 0, 0, 5.4, 4, 1.4]} hue="steel" />
        <Box p={gl} b={[0, 1.4, 1.4, 5.4, 2.6, 4.6]} hue="steel" shine={false} />
        <Box p={gl} b={[0, 0, 4.6, 5.4, 4, 6]} hue="steel" />
        <Stick w={4} a={gl(5.6, 2, 3)} b={gl(10.2, 2, 3)} />
        <Node at={gl(10.2, 2, 3)} r={3.75} />
      </>
    ),
    sm: () => (
      <>
        <Box p={ms} b={[0, 0, 0, 4.5, 4, 1.8]} hue="steel" />
        <Box p={ms} b={[0, 1.3, 1.8, 4.5, 2.7, 4.7]} hue="steel" />
        <Box p={ms} b={[0, 0, 4.7, 4.5, 4, 6.5]} hue="steel" />
        <Stick a={ms(5, 2, 3.2)} b={ms(8.8, 2, 3.2)} />
        <Node at={ms(8.8, 2, 3.2)} r={2.1} />
      </>
    ),
  },
  'check-unconnected-nodes': {
    lg: () => (
      <>
        <circle cx={11.5} cy={10.5} r={9} fill={c('red', 0)} stroke={c('red', 3)} strokeWidth={2} />
        <Stick hue="blue" a={[7.5, 10]} b={[7.5, 27.5]} />
        <Stick a={[16, 11.5]} b={[27, 17]} />
        <Node hue="red" at={[7.5, 9.5]} />
        <Node hue="red" at={[15.75, 11.5]} />
        <Node at={[7.5, 27]} />
        <Node at={[27, 17]} />
      </>
    ),
    sm: () => (
      <>
        <circle cx={6.25} cy={5.75} r={5.75} fill={c('red', 1)} />
        <Stick hue="blue" a={[3.75, 6]} b={[3.75, 14]} />
        <Stick a={[8.5, 6]} b={[14, 9]} />
        <Node hue="red" at={[3.75, 5.25]} r={1.6} />
        <Node hue="red" at={[8.5, 6]} r={1.6} />
      </>
    ),
  },
  'analytical-model': {
    lg: () => (
      <>
        <path {...solid('violet')} d="M7 18.5 L12 26 H2 Z M25 23 L30 30.5 H20 Z" />
        <Stick hue="blue" a={[7, 5]} b={[7, 18.5]} />
        <Stick hue="blue" a={[25, 11]} b={[25, 23]} />
        <Stick a={[7, 5]} b={[25, 11]} />
        <Node at={[7, 5]} r={3.5} />
        <Node at={[25, 11]} r={3.5} />
      </>
    ),
    sm: () => (
      <>
        <path fill={c('violet', 3)} d="M3 9.5 L5.75 13.5 H0.25 Z M13 11.5 L15.75 15.5 H10.25 Z" />
        <Stick hue="blue" a={[3, 3]} b={[3, 9]} />
        <Stick hue="blue" a={[13, 5.5]} b={[13, 11]} />
        <Stick a={[3, 3]} b={[13, 5.5]} />
        <Node at={[3, 2.75]} />
        <Node at={[13, 5.5]} />
      </>
    ),
  },
}
