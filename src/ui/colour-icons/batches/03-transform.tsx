import type { SVGProps } from 'react'
import {
  ArcArrow,
  Arrow,
  Box,
  c,
  Cross,
  Cursor,
  ghost,
  Grip,
  type IconDrawings,
  isoFit,
  R,
  solid,
  Stroke,
} from '../kit'

/**
 * The transform tools, after Move and Align in the reference set: the original is slate (a dashed
 * ghost when it is gone), the result blue, the gesture one bold orange arrow. The sketch tools work
 * on magenta lines with white grips, and the point they make is a solid blue one.
 */

/** The result of the command: light blue with the bright blue edge. */
const made = { ...solid('blue', 1), stroke: c('blue', 3) }
const Made = (props: { x: number; y: number; w: number; h: number; r?: number }) => (
  <R {...props} hue="blue" tone={1} stroke={c('blue', 3)} />
)
/** A sketch line. */
const Line = ({ d, w, ...rest }: { d: string; w: number } & SVGProps<SVGPathElement>) => (
  <path
    d={d}
    stroke={c('magenta')}
    strokeWidth={w}
    strokeLinecap="butt"
    strokeLinejoin="miter"
    {...rest}
  />
)
/** The point the command makes: a solid blue node. */
const Node = ({ x, y, r }: { x: number; y: number; r: number }) => (
  <circle cx={x} cy={y} r={r} {...solid('blue', 2)} />
)

/** The slate piece and its blue mirror image, each side of the axis at the middle. */
const pairL = (
  <>
    <path {...solid('slate', 1)} d="M12.5 5.5 V26.5 H1.5 Z" />
    <path {...made} d="M19.5 5.5 V26.5 H30.5 Z" />
  </>
)
const pairS = (
  <>
    <path {...solid('slate', 1)} d="M5.5 3 V13.5 H0.75 Z" />
    <path {...made} d="M10.5 3 V13.5 H15.25 Z" />
  </>
)

const dl = isoFit([0, 0, 0, 10, 10, 10.6])
const ds = isoFit([0, 0, 0, 10, 10, 11], 16)

export const ICONS: IconDrawings = {
  copy: {
    lg: () => (
      <>
        <R x={2.5} y={18.5} w={14} h={11} r={1} hue="slate" tone={1} />
        <Made x={15.5} y={2.5} w={14} h={11} r={1} />
        <Arrow from={[7, 25]} to={[20, 10.5]} />
      </>
    ),
    sm: () => (
      <>
        <R x={1.5} y={8.5} w={7} h={6} hue="slate" tone={1} />
        <Made x={7.5} y={1.5} w={7} h={6} />
        <Arrow from={[4, 12]} to={[10.5, 5]} />
      </>
    ),
  },
  rotate: {
    lg: () => (
      <>
        <rect x={1.5} y={22.5} width={28} height={8} rx={1} {...ghost()} />
        <g transform="rotate(-55 5.5 26.5)">
          <Made x={1.5} y={22.5} w={28} h={8} r={1} />
        </g>
        <ArcArrow cx={5.5} cy={26.5} r={22} a0={0} a1={-44} />
        <Grip x={5.5} y={26.5} round />
      </>
    ),
    sm: () => (
      <>
        <path d="M6 14.5 H14.5 V11.5" {...ghost()} />
        <g transform="rotate(-58 3 13)">
          <Made x={1} y={11} w={13} h={4} />
        </g>
        <ArcArrow cx={3} cy={13} r={10.5} a0={0} a1={-46} />
        <Grip x={3} y={13} round />
      </>
    ),
  },
  'mirror-pick': {
    lg: () => (
      <>
        {pairL}
        <path d="M16 1.5 V30.5" stroke={c('blue', 3)} strokeWidth={2} />
        <Cursor x={16} y={14.5} k={0.95} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('slate', 1)} d="M5.5 0.75 V9.5 H0.75 Z" />
        <path {...made} d="M10.5 0.75 V9.5 H15.25 Z" />
        <path d="M8 0.5 V15.5" stroke={c('blue', 3)} strokeWidth={1.5} />
        <Cursor x={8} y={7.5} k={0.5} />
      </>
    ),
  },
  'mirror-draw': {
    lg: () => (
      <>
        {pairL}
        <path
          d="M16 4 V28"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2.4"
          strokeLinecap="butt"
        />
        <Grip x={16} y={3.5} r={2.25} />
        <Grip x={16} y={28.5} r={2.25} />
      </>
    ),
    sm: () => (
      <>
        {pairS}
        <path
          d="M8 4.5 V11.5"
          stroke={c('blue', 3)}
          strokeWidth={1.25}
          strokeDasharray="1.5 1.25"
          strokeLinecap="butt"
        />
        <Grip x={8} y={2} r={1.5} />
        <Grip x={8} y={14} r={1.5} />
      </>
    ),
  },
  array: {
    lg: () => (
      <>
        <R x={1.5} y={2.5} w={7} h={18} r={1} hue="slate" tone={1} />
        <Made x={12.5} y={2.5} w={7} h={18} r={1} />
        <Made x={23.5} y={2.5} w={7} h={18} r={1} />
        <Arrow from={[1.5, 26.5]} to={[30.5, 26.5]} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={3} h={8} hue="slate" tone={1} />
        <Made x={6.5} y={1.5} w={3} h={8} />
        <Made x={12.5} y={1.5} w={3} h={8} />
        <Arrow from={[0.5, 13]} to={[15.5, 13]} />
      </>
    ),
  },
  scale: {
    lg: () => (
      <>
        <Made x={1.5} y={1.5} w={29} h={29} r={1} />
        <R x={1.5} y={18.5} w={12} h={12} r={1} hue="slate" tone={1} />
        <Arrow from={[13, 19]} to={[26.5, 5.5]} />
      </>
    ),
    sm: () => (
      <>
        <Made x={1.5} y={1.5} w={13} h={13} />
        <R x={1.5} y={9.5} w={5} h={5} hue="slate" tone={1} />
        <Arrow from={[6.5, 9.5]} to={[12.75, 3.25]} />
      </>
    ),
  },
  offset: {
    lg: () => (
      <>
        <path {...solid('slate', 1)} d="M1.5 1.5 H30.5 V8.5 H8.5 V30.5 H1.5 Z" />
        <path {...made} d="M17.5 17.5 H30.5 V24.5 H24.5 V30.5 H17.5 Z" />
        <Arrow from={[7, 7]} to={[17.5, 17.5]} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('slate', 1)} d="M1.5 1.5 H14.5 V4.5 H4.5 V14.5 H1.5 Z" />
        <path {...made} d="M9.5 9.5 H14.5 V12.5 H12.5 V14.5 H9.5 Z" />
        <Arrow from={[4.5, 4.5]} to={[9.75, 9.75]} />
      </>
    ),
  },
  split: {
    lg: () => (
      <>
        <R x={1.5} y={8.5} w={11} h={13} r={1} hue="slate" tone={1} />
        <Made x={19.5} y={8.5} w={11} h={13} r={1} />
        <Arrow from={[16, 1.5]} to={[16, 30.5]} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={4.5} w={5} h={6} hue="slate" tone={1} />
        <Made x={10.5} y={4.5} w={5} h={6} />
        <Arrow from={[8, 0.5]} to={[8, 15.5]} w={2} />
      </>
    ),
  },
  'trim-extend': {
    lg: () => (
      <>
        <rect x={20.5} y={2.5} width={10} height={8} {...ghost('red')} />
        <R x={1.5} y={2.5} w={19} h={8} r={1} hue="slate" tone={1} />
        <Made x={12.5} y={18.5} w={8} h={12} r={1} />
        <Arrow from={[16.5, 26]} to={[16.5, 11.5]} />
      </>
    ),
    sm: () => (
      <>
        <path d="M10.5 1.5 H15 V5.5 H10.5" {...ghost('red')} />
        <R x={0.5} y={1.5} w={10} h={4} hue="slate" tone={1} />
        <Made x={6.5} y={11.5} w={4} h={4} />
        <Arrow from={[8.5, 13]} to={[8.5, 6.25]} />
      </>
    ),
  },
  displace: {
    lg: () => (
      <>
        <Box p={dl} b={[0, 0, 0, 10, 10, 2.6]} hue="slate" />
        <Box p={dl} b={[0, 0, 8, 10, 10, 10.6]} hue="blue" edge={c('blue', 3)} />
        <Arrow from={[16, 26]} to={[16, 9]} />
      </>
    ),
    sm: () => (
      <>
        <Box p={ds} b={[0, 0, 0, 10, 10, 3]} hue="slate" />
        <Box p={ds} b={[0, 0, 8, 10, 10, 11]} hue="blue" edge={c('blue', 3)} />
        <Arrow from={[8, 13]} to={[8, 4]} />
      </>
    ),
  },
  knife: {
    lg: () => (
      <>
        <path {...solid('slate', 1)} d="M1.5 8.5 H18.5 L6.5 30.5 H1.5 Z" />
        <path {...made} d="M22.5 8.5 H26.5 V30.5 H10.5 Z" />
        {/* the knife, its point in the cut */}
        <g transform="translate(12.5 24.5) rotate(28.6)">
          <path {...solid('steel', 1)} d="M0 0 L-2.5 -5.5 V-13 H2.5 V-1.5 Z" />
          <rect x={-3} y={-27} width={6} height={14} rx={2} {...solid('device', 1)} />
          <path d="M-0.5 -24 V-17" stroke={c('device', 0)} strokeWidth={1.25} />
        </g>
      </>
    ),
    sm: () => (
      <>
        <path {...solid('slate', 1)} d="M0.5 4.5 H8 L2.5 15.5 H0.5 Z" />
        <path {...made} d="M11.5 4.5 H13.5 V15.5 H6 Z" />
        <g transform="translate(6 12.5) rotate(27)">
          <path {...solid('steel', 0)} strokeWidth={0.8} d="M0 0.5 L-1.25 -2.5 V-6 H1.25 V-0.5 Z" />
          <rect x={-1.5} y={-13} width={3} height={7} rx={1} fill={c('device', 3)} />
        </g>
      </>
    ),
  },
  combine: {
    lg: () => (
      <>
        <path {...made} d="M1.5 1.5 H20.5 V11.5 H30.5 V30.5 H11.5 V20.5 H1.5 Z" />
        <path
          d="M20.5 11.5 V20.5 H11.5 M11.5 20.5 V11.5 H20.5"
          {...ghost('blue')}
          strokeWidth={1.25}
        />
      </>
    ),
    sm: () => (
      <>
        <path {...made} d="M1.5 1.5 H10.5 V5.5 H14.5 V14.5 H5.5 V10.5 H1.5 Z" />
        <path d="M10.5 6 V10.5 H6 M5.5 10 V5.5 H10" {...ghost('blue')} />
      </>
    ),
  },
  fillet: {
    lg: () => (
      <>
        <path d="M13 2.5 H29.5 V19" {...ghost()} />
        <path fill={c('slate', 1)} d="M2.5 2.5 H11.5 A18 18 0 0 1 29.5 20.5 V29.5 H2.5 Z" />
        <path d="M11.5 2.5 H2.5 V29.5 H29.5 V20.5" stroke={c('slate', 'e')} />
        <path d="M11.5 2.5 A18 18 0 0 1 29.5 20.5" stroke={c('blue', 3)} strokeWidth={3} />
        <Grip x={11.5} y={3.5} r={2.5} />
        <Grip x={28.5} y={20.5} r={2.5} />
      </>
    ),
    sm: () => (
      <>
        <path d="M8.5 1.5 H14.5 V7.5" {...ghost()} />
        <path fill={c('slate', 1)} d="M1.5 1.5 H5.5 A9 9 0 0 1 14.5 10.5 V14.5 H1.5 Z" />
        <path d="M5.5 1.5 H1.5 V14.5 H14.5 V10.5" stroke={c('slate', 'e')} />
        <path
          d="M5 1.75 A9.25 9.25 0 0 1 14.25 11"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeLinecap="butt"
        />
      </>
    ),
  },
  connect: {
    lg: () => (
      <>
        <Line w={3} d="M12 6 H3 V29 H26 V20" />
        <Arrow from={[12, 6]} to={[22, 6]} head={5.5} />
        <Arrow from={[26, 20]} to={[26, 10]} head={5.5} />
        <Node x={26} y={6} r={4} />
      </>
    ),
    sm: () => (
      <>
        <Line w={2} d="M5 3 H2 V15 H13 V12" />
        <Arrow from={[4, 3]} to={[10.5, 3]} head={3.25} w={2} />
        <Arrow from={[13, 12]} to={[13, 5.5]} head={3.25} w={2} />
        <circle cx={13} cy={3} r={2.5} fill={c('blue', 3)} />
      </>
    ),
  },
  simplify: {
    lg: () => (
      <>
        <Line w={3} d="M5 30.5 V9 H27 V30.5" />
        <Grip x={5} y={9} r={3} />
        <Grip x={27} y={9} r={3} />
        <Cross x={16} y={9} r={5} />
      </>
    ),
    sm: () => (
      <>
        <Line w={2} d="M2 15.5 V5 H14 V15.5" />
        <Grip x={2} y={5} r={1.5} />
        <Grip x={14} y={5} r={1.5} />
        <path d="M5 2 L11 8 M11 2 L5 8" stroke={c('red')} strokeWidth={2} />
      </>
    ),
  },
  'merge-points': {
    lg: () => (
      <>
        <Line w={3} d="M5.5 9 L2.5 30.5 M26 9 L29.5 30.5" />
        <Arrow from={[7, 9]} to={[21.5, 9]} w={3.5} head={7} />
        <Grip x={5} y={9} r={3} />
        <Node x={26} y={9} r={4.5} />
      </>
    ),
    sm: () => (
      <>
        <Line w={2} d="M2.5 5 L1.25 15.5 M13 5 L14.75 15.5" />
        <Arrow from={[4, 5]} to={[10.5, 5]} w={2} />
        <Grip x={2.5} y={5} r={1.5} />
        <circle cx={13} cy={5} r={2.5} fill={c('blue', 3)} />
      </>
    ),
  },
  'merge-center': {
    lg: () => (
      <>
        <Line w={3} d="M5 20 L2.5 30.5 M27 20 L29.5 30.5" />
        <Arrow from={[5, 19]} to={[13, 9.5]} head={5.5} />
        <Arrow from={[27, 19]} to={[19, 9.5]} head={5.5} />
        <Grip x={5} y={19} r={3} />
        <Grip x={27} y={19} r={3} />
        <Node x={16} y={6} r={4.5} />
      </>
    ),
    sm: () => (
      <>
        <Line w={2} d="M2.5 10 L1.25 15.5 M13.5 10 L14.75 15.5" />
        <Arrow from={[2.5, 10]} to={[6.5, 4.5]} head={3} />
        <Arrow from={[13.5, 10]} to={[9.5, 4.5]} head={3} />
        <Grip x={2.5} y={10} r={1.5} />
        <Grip x={13.5} y={10} r={1.5} />
        <circle cx={8} cy={3} r={2.5} fill={c('blue', 3)} />
      </>
    ),
  },
  'pick-lines': {
    lg: () => (
      <>
        <path
          d="M2.5 21 V2.5 H29.5 V21 M12.5 2.5 V12.5 H2.5"
          stroke={c('slate', 3)}
          strokeWidth={1.5}
        />
        <Stroke hue="magenta" w={3.5} edge={false} d="M2.5 21 H29.5" />
        <Cursor x={15} y={14} />
      </>
    ),
    sm: () => (
      <>
        <path d="M1.5 10 V1.5 H14.5 V10" stroke={c('slate', 3)} />
        <Line w={2} d="M0.5 10 H15.5" />
        <Cursor x={7} y={6} k={0.6} />
      </>
    ),
  },
  'pick-walls': {
    lg: () => (
      <>
        <path {...solid('device')} d="M1.5 1.5 H30.5 V10.5 H10.5 V30.5 H1.5 Z" />
        <Line w={3} d="M12 30.5 V12 H30.5" />
        <Cursor x={16} y={12} k={1.1} />
      </>
    ),
    sm: () => (
      <>
        <path fill={c('device')} d="M1 1 H15 V5 H5 V15 H1 Z" />
        <Line w={2} d="M6 15 V6 H15" />
        <Cursor x={8} y={6} k={0.6} />
      </>
    ),
  },
}
