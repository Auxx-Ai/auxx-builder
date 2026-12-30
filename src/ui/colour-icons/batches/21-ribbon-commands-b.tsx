import type { ReactNode } from 'react'
import {
  ArcArrow,
  Arrow,
  Bars,
  type Bounds,
  Box,
  c,
  Cursor,
  Face,
  Grip,
  type Hue,
  type IconDrawings,
  iso,
  isoFit,
  type Proj,
  Plus,
  pts,
  R,
  rect,
  Sheet,
  solid,
} from '../kit'

/**
 * Design ribbon commands, second half: what the pointer can pick, scope boxes, project sets.
 * Pick filters show the one kind of thing, large, under the pointer. Scope boxes are the dashed
 * blue box round a picked (blue) cube. Feature picking lights up one face of a slate part.
 */

/* ------------------------------------------------------------------ pick filters */

const Tag = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => {
  const small = h < 9
  return (
    <>
      <R
        x={x}
        y={y}
        w={w}
        h={h}
        r={small ? 0.75 : 1.5}
        hue="blue"
        stroke={c('blue', small ? 3 : 'e')}
      />
      <Bars
        color={c('paper', 1)}
        t={h * 0.2}
        rows={
          h > 12
            ? [
                [x + 3.5, y + h * 0.35, w - 7],
                [x + 3.5, y + h * 0.68, w - 11],
              ]
            : [[x + w * 0.22, y + h / 2, w * 0.56]]
        }
      />
    </>
  )
}
const Datum = ({ x, y, r, foot }: { x: number; y: number; r: number; foot: number }) => (
  <>
    <path
      d={`M${x} ${y + r} V${foot}`}
      stroke={c('blue', 3)}
      strokeWidth={r > 5 ? 2.25 : 1.25}
      strokeDasharray={r > 5 ? '6 2 1.5 2' : undefined}
      strokeLinecap="butt"
    />
    <circle
      cx={x}
      cy={y}
      r={r}
      fill={c('blue', 1)}
      stroke={c('blue', 3)}
      strokeWidth={r > 5 ? 2 : 1.25}
    />
  </>
)
/** A cube of side `s` grid units (its hexagon is 2s wide) with its top corner at (x, y). */
const Cube = ({ x, y, s, hue }: { x: number; y: number; s: number; hue: Hue }) => (
  <Box p={iso(x, y + s, s)} b={[0, 0, 0, 1, 1, 1]} hue={hue} />
)

/* ------------------------------------------------------------------ scope boxes */

type Edge = readonly (readonly [number, number, number])[]
/** The dashed blue box: `back` draws the hidden corner, otherwise the silhouette and near corner. */
function Dashed({ p, b, small, back }: { p: Proj; b: Bounds; small?: boolean; back?: boolean }) {
  const [x0, y0, z0, x1, y1, z1] = b
  const runs: Edge[] = back
    ? [
        [
          [x0, y0, z0],
          [x1, y0, z0],
        ],
        [
          [x0, y0, z0],
          [x0, y1, z0],
        ],
        [
          [x0, y0, z0],
          [x0, y0, z1],
        ],
      ]
    : [
        [
          [x0, y0, z1],
          [x1, y0, z1],
          [x1, y0, z0],
          [x1, y1, z0],
          [x0, y1, z0],
          [x0, y1, z1],
          [x0, y0, z1],
        ],
        [
          [x1, y1, z1],
          [x0, y1, z1],
        ],
        [
          [x1, y1, z1],
          [x1, y0, z1],
        ],
        [
          [x1, y1, z1],
          [x1, y1, z0],
        ],
      ]
  return (
    <>
      {runs.map((r) => (
        <polyline
          key={r.join()}
          points={pts(...r.map(([x, y, z]) => p(x, y, z)))}
          stroke={c('blue', back ? 1 : 3)}
          strokeWidth={small ? 1 : back ? 1.25 : 1.75}
          strokeDasharray={small ? '2 1' : '3.5 2'}
          strokeLinecap="butt"
        />
      ))}
    </>
  )
}
const scope = (
  p: Proj,
  small: boolean,
  inner: Bounds = [2.4, 2.4, 0, 7.6, 7.6, 5.2],
): ReactNode => (
  <>
    {!small && <Dashed p={p} b={[0, 0, 0, 10, 10, 10]} back />}
    <Box p={p} b={inner} hue="blue" />
    <Dashed p={p} b={[0, 0, 0, 10, 10, 10]} small={small} />
  </>
)
const boxL = isoFit([0, 0, 0, 10, 10, 10])
const boxS = isoFit([0, 0, 0, 10, 10, 10], 16)

/** The view's section box: solid, seen into. */
const Room = ({ p }: { p: Proj }) => (
  <>
    <Face p={p} at={{ x: 0 }} points={rect(0, 0, 10, 10)} fill={c('blue', 0)} />
    <Face p={p} at={{ y: 0 }} points={rect(0, 0, 10, 10)} fill={c('blue', 0)} />
    <Face p={p} at={{ z: 0 }} points={rect(0, 0, 10, 10)} fill={c('blue', 1)} />
  </>
)
const Outline = ({ p }: { p: Proj }) => (
  <polygon
    stroke={c('blue', 3)}
    strokeWidth={p.s > 1 ? 2 : 1.25}
    points={pts(p(0, 0, 10), p(10, 0, 10), p(10, 0, 0), p(10, 10, 0), p(0, 10, 0), p(0, 10, 10))}
  />
)

/* ------------------------------------------------------------------ features and layers */

const PART: Bounds = [0, 0, 0, 10, 8, 5]
const partL = isoFit([0, 0, 0, 10, 8, 7.5])
const partS = isoFit([0, 0, 0, 10, 8, 7.5], 16)
/** A slate part, its top at the upper left; the pointer goes over its near corner. */
const part = (p: Proj, picked: boolean): ReactNode => (
  <>
    <Box p={p} b={PART} hue="slate" />
    {picked && (
      <Face
        p={p}
        at={{ z: 5 }}
        points={rect(0, 0, 10, 8)}
        fill={c('blue', 1)}
        stroke={c('blue', 3)}
        strokeWidth={p.s > 1.2 ? 2 : 1.25}
      />
    )}
  </>
)
const layL = isoFit([0, 0, 0, 10, 6, 7.5])
const layS = isoFit([0, 0, 0, 9, 7, 7], 16)

/* ------------------------------------------------------------------ project sets */

const SetFolder = ({ small }: { small?: boolean }) =>
  small ? (
    <>
      <path {...solid('gold', 3)} d="M0.5 14 V4.5 H4.5 L6 6 H15.5 V14 Z" />
      <Sheet x={3.5} y={0.5} w={9} h={8} />
      <rect x={10} y={1} width={2} height={7} fill={c('blue', 3)} />
      <rect x={0.5} y={6.5} width={15} height={9} rx={0.75} {...solid('gold', 1)} />
    </>
  ) : (
    <>
      <path
        {...solid('gold', 3)}
        d="M1.5 28 V9 Q1.5 7.5 3 7.5 H9 L12 10.5 H29 Q30.5 10.5 30.5 12 V28 Z"
      />
      <Sheet x={6.5} y={1.5} w={20} h={16} />
      <path {...solid('blue')} d="M21.5 1.5 H25 Q26.5 1.5 26.5 3 V17 H21.5 Z" />
      <Bars
        rows={[
          [9.5, 5.5, 9],
          [9.5, 9, 6],
        ]}
      />
      <rect x={1.5} y={12.5} width={29} height={18} rx={1.5} {...solid('gold', 1)} />
      <path d="M3 14 H29" stroke={c('gold', 0)} strokeWidth={1.25} />
    </>
  )

export const ICONS: IconDrawings = {
  'pick-everything': {
    lg: () => (
      <>
        <Cube x={8.5} y={1.5} s={7} hue="concrete" />
        <Tag x={18.5} y={3.5} w={12} h={10} />
        <Datum x={8.5} y={23} r={4.5} foot={31} />
        <Cursor x={18.5} y={15.5} k={0.95} />
      </>
    ),
    sm: () => (
      <>
        <Cube x={4} y={0.5} s={3.5} hue="concrete" />
        <Tag x={9.5} y={1.5} w={6} h={5} />
        <Datum x={4} y={11} r={2.25} foot={16} />
        <Cursor x={9} y={7.75} k={0.5} />
      </>
    ),
  },
  'pick-model-only': {
    lg: () => (
      <>
        <Cube x={13.5} y={1.5} s={12} hue="concrete" />
        <Cursor x={18} y={13.5} k={1.05} />
      </>
    ),
    sm: () => (
      <>
        <Cube x={6.5} y={0.5} s={6} hue="concrete" />
        <Cursor x={8.5} y={6.5} k={0.57} />
      </>
    ),
  },
  'pick-annotation-only': {
    lg: () => (
      <>
        <Tag x={1.5} y={3.5} w={27} h={16} />
        <Cursor x={18} y={13.5} k={1.05} />
      </>
    ),
    sm: () => (
      <>
        <Tag x={0.5} y={1.5} w={14} h={8} />
        <Cursor x={8.5} y={6.5} k={0.57} />
      </>
    ),
  },
  'pick-datums-only': {
    lg: () => (
      <>
        <Datum x={11.5} y={9.5} r={8} foot={31.5} />
        <Cursor x={18} y={13.5} k={1.05} />
      </>
    ),
    sm: () => (
      <>
        <Datum x={5.5} y={4.5} r={3.75} foot={16} />
        <Cursor x={8.5} y={6.5} k={0.57} />
      </>
    ),
  },
  'reset-selection-options': {
    lg: () => (
      <>
        <ArcArrow cx={16.5} cy={16.5} r={11.5} a0={40} a1={-240} w={4} head={8.5} />
        <Cursor x={12.5} y={10} k={1.05} />
      </>
    ),
    sm: () => (
      <>
        <ArcArrow cx={8} cy={8.25} r={6.25} a0={35} a1={-245} w={2} head={4.5} />
        <Cursor x={6.25} y={5} k={0.6} />
      </>
    ),
  },
  'scope-box-fit-selection': {
    lg: () => (
      <>
        {scope(iso(16, 16, 0.75), false)}
        <Arrow from={[0.5, 16]} to={[8, 16]} w={2.5} head={4.5} />
        <Arrow from={[31.5, 16]} to={[24, 16]} w={2.5} head={4.5} />
        <Arrow from={[16, 0.5]} to={[16, 8]} w={2.5} head={4.5} />
        <Arrow from={[16, 31.5]} to={[16, 24]} w={2.5} head={4.5} />
      </>
    ),
    sm: () => (
      <>
        <Cube x={8} y={5} s={3} hue="blue" />
        <path
          d="M4.5 6.5 V4.5 H6.5 M9.5 4.5 H11.5 V6.5 M11.5 9.5 V11.5 H9.5 M6.5 11.5 H4.5 V9.5"
          stroke={c('blue', 3)}
          strokeLinecap="butt"
        />
        <path
          d="M0 5.75 L3.25 8 L0 10.25 Z M16 5.75 L12.75 8 L16 10.25 Z M5.75 0 L8 3.25 L10.25 0 Z M5.75 16 L8 12.75 L10.25 16 Z"
          fill={c('orange')}
        />
      </>
    ),
  },
  'scope-box-from-selection': {
    lg: () => (
      <>
        {scope(isoFit([0, 0, -1.8, 11.8, 10, 10]), false)}
        <Plus x={25.5} y={6.5} r={6} />
      </>
    ),
    sm: () => (
      <>
        {scope(boxS, true)}
        <Plus x={12.5} y={3.5} r={3.25} />
      </>
    ),
  },
  'select-inside-scope-box': {
    lg: () => (
      <>
        {scope(isoFit([0, 0, 0, 13, 10, 10]), false)}
        <Cube x={25} y={18.5} s={5.75} hue="slate" />
      </>
    ),
    sm: () => (
      <>
        {scope(isoFit([0, 0, 0, 13, 10, 10], 16), true)}
        <Cube x={12.5} y={9.5} s={3} hue="slate" />
      </>
    ),
  },
  'selection-box': {
    lg: () => (
      <>
        <Room p={boxL} />
        <Box p={boxL} b={[2, 2, 0, 8, 8, 6]} hue="blue" />
        <path
          d={`M${boxL(0, 10, 10).join(' ')} L${boxL(10, 10, 10).join(' ')} L${boxL(10, 0, 10).join(' ')}`}
          stroke={c('blue', 2)}
          strokeWidth={1}
        />
        <Outline p={boxL} />
        <Grip x={3} y={16} r={2.5} />
        <Grip x={29} y={16} r={2.5} />
      </>
    ),
    sm: () => (
      <>
        <Room p={boxS} />
        <Box p={boxS} b={[2, 2, 0, 8, 8, 6]} hue="blue" />
        <Outline p={boxS} />
        <Grip x={1.5} y={8} r={1.5} />
        <Grip x={14.5} y={8} r={1.5} />
      </>
    ),
  },
  'select-features': {
    lg: () => (
      <>
        {part(partL, true)}
        <Cursor x={17} y={13.5} k={1.1} />
      </>
    ),
    sm: () => (
      <>
        {part(partS, true)}
        <Cursor x={8.5} y={6.5} k={0.57} />
      </>
    ),
  },
  'toggle-feature-candidates': {
    lg: () => (
      <>
        {part(partL, false)}
        {[
          { at: { z: 5 }, r: rect(1.5, 1.5, 8.5, 6.5) },
          { at: { y: 8 }, r: rect(1.1, 1, 8.9, 4) },
          { at: { x: 10 }, r: rect(1, 1, 7, 4) },
        ].map(({ at, r }) => (
          <Face
            key={Object.keys(at)[0]}
            p={partL}
            at={at as { x: number }}
            points={r}
            fill={c('blue', 1)}
            stroke={c('blue', 3)}
            strokeWidth={1.5}
          />
        ))}
        <Cursor x={17} y={13.5} k={1.1} />
      </>
    ),
    sm: () => (
      <>
        <Box p={partS} b={PART} hue="blue" />
        <Cursor x={8.5} y={6.5} k={0.57} />
      </>
    ),
  },
  'toggle-feature-chip': {
    lg: () => (
      <>
        {part(isoFit([0, 0, 0, 10, 8, 10]), true)}
        <Tag x={12.5} y={1.5} w={18} h={9} />
        <Cursor x={15.5} y={14.5} k={1.05} />
      </>
    ),
    sm: () => (
      <>
        {part(isoFit([0, 0, 0, 10, 8, 9], 16), true)}
        <Tag x={6.5} y={0.5} w={9} h={5} />
        <Cursor x={8} y={7.25} k={0.53} />
      </>
    ),
  },
  'select-layers': {
    lg: () => (
      <>
        <Box p={layL} b={[0, 0, 0, 10, 2, 7.5]} hue="plaster" />
        <Box p={layL} b={[0, 2, 0, 10, 4, 7.5]} hue="core" />
        <Box p={layL} b={[0, 4, 0, 10, 6, 7.5]} hue="blue" />
        <Cursor x={12} y={15} k={1.05} />
      </>
    ),
    sm: () => (
      <>
        <Box p={layS} b={[0, 0, 0, 9, 3.5, 7]} hue="core" />
        <Box p={layS} b={[0, 3.5, 0, 9, 7, 7]} hue="blue" />
        <Cursor x={5.5} y={7.25} k={0.54} />
      </>
    ),
  },
  'add-to-set': {
    lg: () => (
      <>
        <SetFolder />
        <Plus x={16} y={21.5} r={6.75} />
      </>
    ),
    sm: () => (
      <>
        <SetFolder small />
        <Plus x={8} y={11} r={3.5} />
      </>
    ),
  },
  'remove-from-set': {
    lg: () => (
      <>
        <SetFolder />
        <R x={9} y={19} w={14} h={5} hue="red" />
      </>
    ),
    sm: () => (
      <>
        <SetFolder small />
        <rect x={4} y={10} width={8} height={2.5} fill={c('red')} />
      </>
    ),
  },
}
