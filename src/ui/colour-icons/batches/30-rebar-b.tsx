import {
  Box,
  c,
  Dim,
  Face,
  type IconDrawings,
  isoFit,
  type Proj,
  pts,
  R,
  rect,
  solid,
  Stroke,
  useSmall,
} from '../kit'
import { Dot, Rod, Sec, via } from './30-rebar-a'

/**
 * The rebar cage extensions: ties in a concrete section, the
 * rules on a bare bar, and the cages of a wall's end and corner.
 */

/** A crosstie across a section: hooked back round its left bar, turned down at its right one. */
function Crosstie({
  x0,
  x1,
  y,
  r,
  w,
  dot,
}: {
  x0: number
  x1: number
  y: number
  r: number
  w: number
  dot: number
}) {
  return (
    <>
      <Dot x={x0} y={y} r={dot} />
      <Dot x={x1} y={y} r={dot} />
      <Rod
        w={w}
        d={`M${x0 + r * 0.9} ${y + r} H${x0} A${r} ${r} 0 0 1 ${x0} ${y - r} H${x1} A${r} ${r} 0 0 1 ${x1 + r} ${y} V${y + r}`}
      />
    </>
  )
}

const wl = isoFit([0, 0, 0, 10, 4, 8])
const ws = isoFit([0, 0, 0, 9, 4, 8], 16)
const cl = isoFit([0, 0, 0, 8, 8, 6.5])
const cs = isoFit([0, 0, 0, 8, 8, 7], 16)

/** Two walls of length l and thickness t meeting in the corner nearest the viewer. */
function Corner({ p, l, t, h }: { p: Proj; l: number; t: number; h: number }) {
  return (
    <g>
      <Face p={p} at={{ y: l }} points={rect(0, 0, l, h)} {...solid('concrete')} />
      <Face p={p} at={{ x: l }} points={rect(0, 0, l, h)} {...solid('concrete', 3)} />
      <polygon
        {...solid('concrete', 1)}
        points={pts(
          p(0, l, h),
          p(l, l, h),
          p(l, 0, h),
          p(l - t, 0, h),
          p(l - t, l - t, h),
          p(0, l - t, h),
        )}
      />
    </g>
  )
}

/** Swap: one arrow with a head at each end. */
const Swap = ({
  x0,
  x1,
  y,
  w,
  head,
}: {
  x0: number
  x1: number
  y: number
  w: number
  head: number
}) => (
  <path
    {...solid('orange')}
    strokeWidth={useSmall() ? 0 : 0.9}
    d={`M${x0} ${y} l${head} ${-head * 0.625} v${head * 0.625 - w / 2} H${x1 - head} v${w / 2 - head * 0.625} L${x1} ${y} l${-head} ${head * 0.625} v${w / 2 - head * 0.625} H${x0 + head} v${head * 0.625 - w / 2} Z`}
  />
)

export const ICONS: IconDrawings = {
  'rebar-bar-grid': {
    lg: () => (
      <>
        <Sec x={1.5} y={1.5} w={29} h={29} />
        <path
          d="M7 2 V30 M16 2 V30 M25 2 V30 M2 7 H30 M2 16 H30 M2 25 H30"
          stroke={c('blue')}
          strokeWidth={1.5}
          strokeLinecap="butt"
        />
        {[7, 16, 25].flatMap((x) =>
          [7, 16, 25].map((y) => <Dot key={`${x}-${y}`} x={x} y={y} r={3} />),
        )}
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={0.5} w={15} h={15} />
        <path
          d="M4.5 1 V15 M11.5 1 V15 M1 4.5 H15 M1 11.5 H15"
          stroke={c('blue')}
          strokeLinecap="butt"
        />
        {[4.5, 11.5].flatMap((x) =>
          [4.5, 11.5].map((y) => <Dot key={`${x}-${y}`} x={x} y={y} r={2} />),
        )}
      </>
    ),
  },
  'rebar-outer-hoop': {
    lg: () => (
      <>
        <Sec x={1.5} y={4.5} w={29} h={23} />
        <Rod d="M6.5 14 L12 18.5 M12.5 9.5 L18 14" w={2.5} />
        <Rod d="M8 9 H24 Q26 9 26 11 V22 Q26 24 24 24 H8 Q6 24 6 22 V11 Q6 9 8 9 Z" />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={2.5} w={15} h={11} />
        <Rod d="M3 5 H13 V11 H3 Z M3.5 5.5 L7 8" w={1.75} />
      </>
    ),
  },
  'rebar-wrap-bars': {
    lg: () => (
      <>
        <Sec x={1.5} y={10.5} w={29} h={20} />
        {[6, 26].flatMap((x) =>
          [16, 25].map((y) => <Dot key={`${x}-${y}`} x={x} y={y} r={2} hue="slate" />),
        )}
        <Rod d="M12.5 14 H19.5 Q21 14 21 15.5 V25.5 Q21 27 19.5 27 H12.5 Q11 27 11 25.5 V15.5 Q11 14 12.5 14 Z" />
        <Dim a={[11, 4.5]} b={[21, 4.5]} />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={5.5} w={15} h={10} />
        <Dot x={2.75} y={10.5} r={1} hue="slate" />
        <Dot x={13.25} y={10.5} r={1} hue="slate" />
        <Rod d="M5.5 8 H10.5 V13 H5.5 Z" w={1.75} />
        <Dim a={[5, 2.25]} b={[11, 2.25]} />
      </>
    ),
  },
  'rebar-continuous-tie': {
    lg: () => (
      <>
        <Sec x={1.5} y={3.5} w={29} h={25} />
        <Rod d="M6 18 V8 H12.7 V24 H19.3 V8 H26 V18" />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={1.5} w={15} h={13} />
        <Rod d="M3 9 V4 H8 V12 H13 V7" />
      </>
    ),
  },
  'rebar-split-tie': {
    lg: () => (
      <>
        <Sec x={1.5} y={1.5} w={29} h={29} />
        <Rod w={3} d="M20 6 H8 Q6 6 6 8 V19 Q6 21 8 21 H20" />
        <path
          d="M12 11.5 H24 Q26 11.5 26 13.5 V24 Q26 26 24 26 H12"
          stroke={c('rebar', 'e')}
          strokeWidth={4.8}
        />
        <path
          d="M12 11.5 H24 Q26 11.5 26 13.5 V24 Q26 26 24 26 H12"
          stroke={c('rebar', 1)}
          strokeWidth={3}
        />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={0.5} w={15} h={15} />
        <Rod w={1.75} dark d="M9.5 3 H3 V9.5 H9.5" />
        <path d="M6.5 6.25 H13 V13 H6.5" stroke={c('rebar')} strokeWidth={1.75} />
      </>
    ),
  },
  'rebar-hairpin': {
    lg: () => (
      <>
        <Sec x={1.5} y={4.5} w={29} h={23} />
        <Crosstie x0={9.5} x1={21} y={16} r={5.5} w={3} dot={2.75} />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={2.5} w={15} h={11} />
        <Rod d="M6 11 H5 A2.75 2.75 0 0 1 5 5.5 H10.5 Q13 5.5 13 8 V11" w={1.75} />
        <Dot x={5.5} y={8.25} r={1.1} />
        <Dot x={10} y={8.75} r={1.1} />
      </>
    ),
  },
  'rebar-diagonal-bundle': {
    lg: () => (
      <>
        <path
          {...solid('concrete', 1)}
          d="M1.5 1.5 H9.5 V7.5 H22.5 V1.5 H30.5 V30.5 H22.5 V24.5 H9.5 V30.5 H1.5 Z"
        />
        <Rod d="M5 7 L27 25" w={3.5} />
        <Rod d="M5 25 L27 7" w={3.5} />
      </>
    ),
    sm: () => (
      <>
        <path
          {...solid('concrete', 1)}
          d="M0.5 0.5 H4.5 V3.5 H11.5 V0.5 H15.5 V15.5 H11.5 V12.5 H4.5 V15.5 H0.5 Z"
        />
        <Rod d="M2.75 4 L13.25 12 M2.75 12 L13.25 4" />
      </>
    ),
  },
  'rebar-major-segment': {
    lg: () => (
      <>
        <Rod w={4.5} d="M6 5 V24.5 M26 5 V24.5" />
        <Stroke hue="blue" w={5.5} d="M6 25.5 H26" />
        <path d="M6.5 24.8 H25.5" stroke={c('blue', 1)} strokeWidth={1.5} />
      </>
    ),
    sm: () => (
      <>
        <Rod w={2.5} d="M3 2.5 V12 M13 2.5 V12" />
        <path d="M2.5 12.75 H13.5" stroke={c('blue', 3)} strokeWidth={3.5} />
      </>
    ),
  },
  'rebar-mark-alternating': {
    lg: () => (
      <>
        <Rod d="M9 10.5 H7 A3.6 3.6 0 0 1 7 3.5 H28" />
        <Rod d="M23 28.5 H25 A3.6 3.6 0 0 0 25 21.5 H4" />
        <Swap x0={6} x1={26} y={16} w={3} head={6} />
      </>
    ),
    sm: () => (
      <>
        <Rod d="M4 5 H3.25 A1.75 1.75 0 0 1 3.25 1.5 H14.5" w={1.75} />
        <Rod d="M12 14.5 H12.75 A1.75 1.75 0 0 0 12.75 11 H1.5" w={1.75} />
        <Swap x0={4.5} x1={14.5} y={7.25} w={1.75} head={3.5} />
      </>
    ),
  },
  'rebar-lap-crank': {
    lg: () => (
      <>
        <Sec x={1.5} y={1.5} w={19} h={29} />
        <Rod dark w={3.5} d="M7 4.5 V17.5" />
        <Rod w={3.5} d="M7 27.5 V24.5 L15 18.5 V4.5" />
        <Dim a={[26.5, 5]} b={[26.5, 17.5]} />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={0.5} w={10} h={15} />
        <Rod dark d="M3.25 2.5 V8.25" />
        <Rod d="M3.25 13.5 V12.25 L7.75 9 V2.5" />
        <Dim a={[13.5, 2.5]} b={[13.5, 9]} />
      </>
    ),
  },
  'rebar-headed-end': {
    lg: () => (
      <>
        <path {...solid('rebar')} d="M10 9.5 H28 A2.5 6.5 0 0 1 28 22.5 H10 Z" />
        <path d="M12 11 H29.5 V13.5 H12 Z" fill={c('rebar', 1)} />
        <path d="M12 19 H29.7 L28 22 H12 Z" fill={c('rebar', 3)} />
        <path
          d="M20.5 9.5 Q17 16 19.5 22.5 M25.5 9.5 Q22 16 24.5 22.5"
          stroke={c('rebar', 'e')}
          strokeWidth={1.75}
          strokeLinecap="butt"
        />
        <path {...solid('steel', 3)} d="M6.5 2.5 H10 A5 13.5 0 0 1 10 29.5 H6.5 Z" />
        <ellipse cx={6.5} cy={16} rx={5} ry={13.5} {...solid('steel', 1)} />
        <ellipse cx={6.5} cy={16} rx={2.5} ry={7.5} stroke={c('steel')} strokeWidth={1.25} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('rebar')} d="M5 4.5 H14.5 V11.5 H5 Z" />
        <path
          d="M10.5 5 V11 M13 5 V11"
          stroke={c('rebar', 1)}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
        <path {...solid('steel', 3)} d="M4 0.75 H6 A3 7.25 0 0 1 6 15.25 H4 Z" />
        <ellipse cx={4} cy={8} rx={3} ry={7.25} {...solid('steel', 1)} />
      </>
    ),
  },
  'rebar-spacing-zones': {
    lg: () => (
      <>
        <Sec x={1.5} y={1.5} w={20} h={29} />
        <Rod w={2.5} dark d="M6 4 V28 M17 4 V28" />
        {[4.5, 9.5, 22.5, 27.5].map((y) => (
          <Rod key={y} w={2.5} d={`M4.5 ${y} H18.5`} />
        ))}
        <path d="M27 2 V30" stroke={c('blue', 3)} strokeWidth={1.5} />
        <path
          d="M24 2 H30 M24 12 H30 M24 20 H30 M24 30 H30"
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
      </>
    ),
    sm: () => (
      <>
        <Rod w={1.75} dark d="M2.5 1 V15 M8.5 1 V15" />
        <Rod w={2} d="M1.5 2 H9.5 M1.5 5 H9.5 M1.5 11 H9.5 M1.5 14 H9.5" />
        <path
          d="M13.5 1 V15 M12 1 H15 M12 6.5 H15 M12 9.5 H15 M12 15 H15"
          stroke={c('blue', 3)}
          strokeLinecap="butt"
        />
      </>
    ),
  },
  'rebar-cage-condition': {
    lg: () => (
      <>
        <Sec x={1.5} y={1.5} w={29} h={20} />
        <Dot x={6.5} y={11.5} r={3.25} />
        <Dot x={25.5} y={11.5} r={3.25} />
        <path
          d="M10.5 11.5 H21.5"
          stroke={c('rebar')}
          strokeWidth={4}
          strokeDasharray="2.2 2.2"
          strokeLinecap="butt"
        />
        <Dim a={[4.5, 26.5]} b={[27.5, 26.5]} />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={0.5} w={15} h={10} />
        <Dot x={3.25} y={5.5} r={1.75} />
        <Dot x={12.75} y={5.5} r={1.75} />
        <path
          d="M6 5.5 H10.5"
          stroke={c('rebar')}
          strokeWidth={2}
          strokeDasharray="1.75 1"
          strokeLinecap="butt"
        />
        <Dim a={[2.5, 13.5]} b={[13.5, 13.5]} />
      </>
    ),
  },
  'rebar-cage-wall-zone': {
    lg: () => (
      <>
        <Box p={wl} b={[0, 0, 0, 10, 4, 8]} hue="concrete" />
        {[1.8, 5.8].map((z) => (
          <Rod key={z} w={3} d={via(wl, [5, 4, z], [10, 4, z], [10, 1.2, z])} />
        ))}
        <Rod w={3} d={via(wl, [5, 4, 0.6], [5, 4, 7.4])} />
      </>
    ),
    sm: () => (
      <>
        <Box p={ws} b={[0, 0, 0, 9, 4, 8]} hue="concrete" />
        <Rod
          w={1.75}
          d={[2, 6].map((z) => via(ws, [4.6, 4, z], [9, 4, z], [9, 0.9, z])).join(' ')}
        />
      </>
    ),
  },
  'rebar-cage-wall-corner': {
    lg: () => (
      <>
        <Corner p={cl} l={8} t={2.6} h={6.5} />
        {[1.4, 4.6].map((z) => (
          <Rod key={z} w={2.5} d={via(cl, [2.6, 8, z], [8, 8, z], [8, 2.6, z])} />
        ))}
        <Rod
          w={2.5}
          d={`${via(cl, [2.6, 8, 0.6], [2.6, 8, 5.6])} ${via(cl, [8, 2.6, 0.6], [8, 2.6, 5.6])}`}
        />
      </>
    ),
    sm: () => (
      <>
        <Corner p={cs} l={8} t={2.8} h={7} />
        <Rod
          w={1.75}
          d={[1.7, 5].map((z) => via(cs, [2.6, 8, z], [8, 8, z], [8, 2.6, z])).join(' ')}
        />
      </>
    ),
  },
  'rebar-save-as-cage-type': {
    lg: () => (
      <>
        <rect
          x={1.75}
          y={1.75}
          width={18}
          height={17}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="3 2"
          strokeLinecap="butt"
        />
        <Rod d="M6 6 V15 M12 6 V15" w={2.5} />
        <R x={9.5} y={11.5} w={21} h={19} r={1} hue="paper" tone={1} />
        <path
          d="M9.5 16.5 V12.5 Q9.5 11.5 10.5 11.5 H29.5 Q30.5 11.5 30.5 12.5 V16.5 Z"
          {...solid('blue')}
        />
        <Rod d="M14 20.5 H26 V26.5 H14 Z" w={2.5} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M8.5 0.75 H0.75 V8.5"
          stroke={c('blue', 3)}
          strokeWidth={1.25}
          strokeDasharray="2 1.25"
          strokeLinecap="butt"
        />
        <path d="M3.75 2.5 V8 M7 2.5 V5" stroke={c('rebar')} strokeWidth={2} />
        <R x={4.5} y={5.5} w={11} h={10} hue="paper" tone={1} />
        <rect x={4} y={5} width={12} height={3} fill={c('blue', 3)} />
        <Rod w={1.5} d="M7.25 10.25 H12.75 V13.25 H7.25 Z" />
      </>
    ),
  },
}
