import type { ReactNode } from 'react'
import {
  ArcArrow,
  Arrow,
  Box,
  c,
  Cross,
  Cursor,
  Dim,
  type Hue,
  type IconDrawings,
  isoFit,
  type Proj,
  R,
  Sheet,
  solid,
  Stroke,
  useSmall,
} from '../kit'

/**
 * Rebar: bars are bold rust rods, whole hosts light concrete. Three families: the set (bars over a
 * concrete band), the section (a bar in a concrete square), and the leaning bar with its end part.
 */

/** A bar as a rod: its deep edge, the rust and, in the large master, a light core. */
export function Rod({ d, w, dark }: { d: string; w?: number; dark?: boolean }) {
  const small = useSmall()
  const width = w ?? (small ? 2 : 3)
  return (
    <g>
      <Stroke hue="rebar" tone={dark ? 3 : 2} w={width} d={d} />
      {!small && !dark && (
        <path d={d} stroke={c('rebar', 1)} strokeWidth={Math.max(0.8, width * 0.28)} />
      )}
    </g>
  )
}
/** A bar cut in section. */
export function Dot({ x, y, r, hue = 'rebar' }: { x: number; y: number; r: number; hue?: Hue }) {
  const small = useSmall()
  return (
    <circle
      cx={x}
      cy={y}
      r={r}
      fill={c(hue, small && hue === 'slate' ? 3 : 2)}
      stroke={small ? undefined : c(hue, 'e')}
    />
  )
}
/** The host cut in section. */
export const Sec = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <R x={x} y={y} w={w} h={h} hue="concrete" tone={1} />
)
/** A rod path through model points. */
export const via = (p: Proj, ...v: readonly (readonly [number, number, number])[]) =>
  `M${v
    .map(([x, y, z]) =>
      p(x, y, z)
        .map((n) => n.toFixed(2))
        .join(' '),
    )
    .join(' L')}`

/* ------------------------------------------------------------------ the leaning bar */

/** Everything inside is drawn lying along x about the grid's middle, and leans up to the right. */
function Lean({ children }: { children: ReactNode }) {
  const m = useSmall() ? 8 : 16
  return <g transform={`translate(${m} ${m}) rotate(-45)`}>{children}</g>
}
/** A round part along x from x0 to x1: lit above, shaded below; `cut` shows its far end. */
function Tube({
  x0,
  x1,
  hw,
  hue,
  cut,
  lift = 0,
}: {
  x0: number
  x1: number
  hw: number
  hue: Hue
  cut?: string
  /** Moves the part across the bar's axis (positive to the lower right). */
  lift?: number
}) {
  const rx = hw * 0.45
  const body = `M${x0} ${-hw} H${x1} A${rx} ${hw} 0 0 1 ${x1} ${hw} H${x0} A${rx} ${hw} 0 0 1 ${x0} ${-hw} Z`
  const band = (a: number, b: number) => {
    const at = (y: number) => rx * Math.sqrt(1 - (y / hw) ** 2)
    return `M${x0 - at(a)} ${a} H${x1 + at(a)} L${x1 + at(b)} ${b} H${x0 - at(b)} Z`
  }
  return (
    <g transform={`translate(0 ${lift})`}>
      <path d={body} fill={c(hue, 2)} />
      <path d={band(-hw * 0.72, -hw * 0.3)} fill={c(hue, 1)} />
      <path d={band(hw * 0.4, hw * 0.95)} fill={c(hue, 3)} />
      <path d={body} stroke={c(hue, 'e')} />
      {cut && <ellipse cx={x1} cy={0} rx={rx} ry={hw} fill={cut} stroke={c(hue, 'e')} />}
    </g>
  )
}
/** A flat plate across the bar's axis. */
const Plate = ({ x, w, hw, hue }: { x: number; w: number; hw: number; hue: Hue }) => (
  <g>
    <rect x={x} y={-hw} width={w} height={2 * hw} fill={c(hue, 2)} />
    <rect x={x} y={-hw} width={w} height={hw} fill={c(hue, 1)} />
    <rect x={x} y={-hw} width={w} height={2 * hw} rx={0.5} stroke={c(hue, 'e')} />
  </g>
)
/** Slanted ribs across a bar of half width hw. */
const Ribs = ({ xs, hw, w }: { xs: readonly number[]; hw: number; w: number }) => (
  <path
    d={xs.map((x) => `M${x + hw * 0.35} ${-hw} L${x - hw * 0.35} ${hw}`).join(' ')}
    stroke={c('rebar', 1)}
    strokeWidth={w}
    strokeLinecap="butt"
  />
)

/* ------------------------------------------------------------------ the set of bars */

const LG = [4, 10, 16, 22, 28]
const SM = [2.5, 8, 13.5]
/** The concrete the set sits in. */
const Band = () =>
  useSmall() ? <Sec x={0.5} y={4.5} w={15} h={7} /> : <Sec x={1.5} y={8.5} w={29} h={15} />
const bars = (xs: readonly number[], small = false) => (
  <Rod w={small ? 2.5 : 3} d={xs.map((x) => (small ? `M${x} 2 V14` : `M${x} 4 V28`)).join(' ')} />
)
/** The places of bars that are not shown. */
const gone = (xs: readonly number[], small = false) => (
  <path
    d={xs.map((x) => (small ? `M${x} 1 V15` : `M${x} 3 V29`)).join(' ')}
    stroke={c('slate', 3)}
    strokeWidth={small ? 1 : 1.5}
    strokeDasharray={small ? '2 1' : '3 2'}
    strokeLinecap="butt"
  />
)
/** A set with the bars at these places (of 5, and of 3 in the small master) shown. */
const set = (lg: readonly number[], sm: readonly number[]) => ({
  lg: () => (
    <>
      <Band />
      {gone(LG.filter((_, i) => !lg.includes(i)))}
      {bars(lg.map((i) => LG[i]!))}
    </>
  ),
  sm: () => (
    <>
      <Band />
      {gone(
        SM.filter((_, i) => !sm.includes(i)),
        true,
      )}
      {bars(
        sm.map((i) => SM[i]!),
        true,
      )}
    </>
  ),
})

/* ------------------------------------------------------------------ solids */

const ul = isoFit([0, 0, 0, 10, 5, 7])
const us = isoFit([0, 0, 0, 9, 5, 7], 16)
const al = isoFit([0, 0, 0, 10, 10, 3.4])
const as = isoFit([0, 0, 0, 10, 10, 3.6], 16)
const gl = isoFit([0, 0, 0, 7, 7, 8], 32, 3.6)
const gs = isoFit([0, 0, 0, 7, 7, 8], 16, 1.5)

const dash = { stroke: c('blue', 3), strokeLinecap: 'butt' as const }

export const ICONS: IconDrawings = {
  rebar: {
    lg: () => (
      <Lean>
        <Tube x0={-14} x1={13.5} hw={5.5} hue="rebar" />
        <Ribs xs={[-11.5, -6.5, -1.5, 3.5, 8.5]} hw={5} w={1.8} />
        <Tube x0={13} x1={13.5} hw={5.5} hue="rebar" cut={c('rebar', 0)} />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <Tube x0={-6.3} x1={6} hw={3} hue="rebar" />
        <Ribs xs={[-4.5, -1, 2.5]} hw={2.5} w={1.5} />
        <ellipse cx={6} cy={0} rx={1.4} ry={3} {...solid('rebar', 0)} />
      </Lean>
    ),
  },
  'rebar-shape-browser': {
    lg: () => (
      <>
        {[1.5, 17.5].flatMap((x) =>
          [1.5, 17.5].map((y) => (
            <R key={`${x}-${y}`} x={x} y={y} w={13} h={13} r={1.5} hue="paper" tone={1} />
          )),
        )}
        <Rod w={2.5} d="M5 11 L11 5" />
        <Rod w={2.5} d="M21.5 5 V11 H27" />
        <Rod w={2.5} d="M5 21 V27 H11 V21" />
        <Rod w={2.5} d="M21 21 H27 V27 H21 Z" />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path d="M8 1 V15 M1 8 H15" stroke={c('paper', 3)} />
        <Rod
          w={1.5}
          d="M3 6 L6 3 M10.25 2.75 V5.75 H13.25 M2.75 10.25 V13.25 H5.75 V10.25 M10.25 10.25 H13.25 V13.25 H10.25 Z"
        />
      </>
    ),
  },
  'rebar-cover': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} hue="concrete" tone={1} />
        <path fillRule="evenodd" fill={c('blue', 1)} d="M2 2 H30 V30 H2 Z M9 9 V23 H23 V9 Z" />
        <path d="M9 9 H23 V23 H9 Z" {...dash} strokeWidth={2} strokeDasharray="3.5 2" />
        <Dot x={13.5} y={18.5} r={4.5} />
        <circle cx={12.2} cy={17.2} r={1.4} fill={c('rebar', 1)} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} hue="concrete" tone={1} />
        <path fillRule="evenodd" fill={c('blue', 1)} d="M1 1 H15 V15 H1 Z M4 4 V12 H12 V4 Z" />
        <path d="M4 4 H12 V12 H4 Z" {...dash} />
        <Dot x={6.75} y={9.25} r={2.25} />
      </>
    ),
  },
  'rebar-bar-type': {
    lg: () => (
      <>
        <R x={1.5} y={12.5} w={29} h={7} r={1} hue="rebar" tone={3} />
        <circle cx={16} cy={16} r={12.5} {...solid('rebar')} />
        <circle cx={16} cy={16} r={8.5} fill={c('rebar', 1)} />
        <path d="M10.4 15 A6 6 0 0 1 15 10.4" stroke={c('rebar', 0)} strokeWidth={2} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={6.5} w={15} h={3} hue="rebar" tone={3} />
        <circle cx={8} cy={8} r={6} {...solid('rebar')} />
        <circle cx={8} cy={8} r={3.5} fill={c('rebar', 1)} />
      </>
    ),
  },
  'rebar-hook-type': {
    lg: () => <Rod w={5} d="M8 27 V11.5 A7.5 7.5 0 0 1 23.5 11.5 V17" />,
    sm: () => <Rod w={3.5} d="M3.25 13.75 V6.75 A4.5 4.5 0 0 1 12.25 6.75 V9" />,
  },
  'rebar-show-all': set([0, 1, 2, 3, 4], [0, 1, 2]),
  'rebar-show-first-last': set([0, 4], [0, 2]),
  'rebar-show-middle': set([2], [1]),
  'rebar-show-first': set([0], [0]),
  'rebar-show-last': set([4], [2]),
  'rebar-show-select': {
    lg: () => (
      <>
        <Band />
        {gone([10, 28])}
        {bars([4, 16])}
        <Cursor x={17} y={11} k={1.2} />
      </>
    ),
    sm: () => (
      <>
        <Band />
        {gone([13.5], true)}
        {bars([2.5, 8], true)}
        <Cursor x={8} y={5} k={0.65} />
      </>
    ),
  },
  'rebar-edit-bars': {
    lg: () => (
      <>
        <Band />
        {gone([11])}
        {bars([4, 28])}
        <Rod d="M21.5 4 V28" />
        <Arrow from={[8, 16]} to={[19, 16]} />
      </>
    ),
    sm: () => (
      <>
        <Band />
        {gone([5.5], true)}
        {bars([13.5], true)}
        <Rod w={2.5} d="M1.75 2 V14" />
        <Arrow from={[4.5, 8]} to={[11.75, 8]} w={2} head={4} />
      </>
    ),
  },
  'rebar-remove-bars': {
    lg: () => (
      <>
        <Band />
        {bars([4, 28])}
        {gone([16])}
        <Cross x={16} y={16} r={5.5} />
      </>
    ),
    sm: () => (
      <>
        <Band />
        {bars([1.75, 14.25], true)}
        <Stroke hue="red" w={2.25} d="M5.25 5.25 L10.75 10.75 M10.75 5.25 L5.25 10.75" />
      </>
    ),
  },
  'rebar-reset-bars': {
    lg: () => (
      <>
        <Band />
        {bars([4, 28])}
        <ArcArrow cx={16.5} cy={16} r={6.25} a0={110} a1={-195} />
      </>
    ),
    sm: () => (
      <>
        <Band />
        {bars([1.75, 14.25], true)}
        <ArcArrow cx={8.25} cy={8} r={3.25} a0={110} a1={-195} w={2} head={3.5} />
      </>
    ),
  },
  'rebar-view-unobscured': {
    lg: () => (
      <>
        <Box p={ul} b={[0, 0, 0, 10, 5, 7]} hue="concrete" />
        <Rod
          w={2.25}
          d={[2.4, 7.6].map((x) => via(ul, [x, 5, 1.6], [x, 5, 7], [x, 0.9, 7])).join(' ')}
        />
        <Rod w={2.75} d={via(ul, [1.1, 5, 1.6], [8.9, 5, 1.6])} />
        <Rod w={2.75} d={via(ul, [1.1, 5, 5.2], [8.9, 5, 5.2])} />
      </>
    ),
    sm: () => (
      <>
        <Box p={us} b={[0, 0, 0, 9, 5, 7]} hue="concrete" />
        <Rod d={via(us, [1.3, 5, 1.7], [7.7, 5, 1.7])} />
        <Rod d={via(us, [1.3, 5, 5.2], [7.7, 5, 5.2])} />
      </>
    ),
  },
  'rebar-view-solid': {
    lg: () => (
      <Lean>
        <path d="M-12.5 -7 H11" stroke={c('rebar', 3)} strokeWidth={2} />
        <Tube x0={-9.5} x1={9} hw={6} hue="rebar" cut={c('rebar', 0)} lift={3.5} />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <path d="M-6 -3.75 H5.5" stroke={c('rebar', 3)} strokeWidth={1.25} />
        <Tube x0={-4.2} x1={4.2} hw={2.75} hue="rebar" cut={c('rebar', 0)} lift={1.75} />
      </Lean>
    ),
  },
  'rebar-parallel-work-plane': {
    lg: () => (
      <>
        <Sec x={1.5} y={1.5} w={29} h={29} />
        <Rod
          w={4}
          d="M10.5 8 H21.5 Q24 8 24 10.5 V21.5 Q24 24 21.5 24 H10.5 Q8 24 8 21.5 V10.5 Q8 8 10.5 8 Z"
        />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={0.5} w={15} h={15} />
        <Rod d="M4 4 H12 V12 H4 Z" />
      </>
    ),
  },
  'rebar-parallel-cover': {
    lg: () => (
      <>
        <Sec x={1.5} y={1.5} w={29} h={29} />
        <path d="M2 24.5 H30" {...dash} strokeWidth={2} strokeDasharray="4 2.5" />
        <Rod w={4.5} d="M7.5 18 H24.5" />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={0.5} w={15} h={15} />
        <path d="M1 12.25 H15" {...dash} strokeWidth={1.5} strokeDasharray="2.5 1.5" />
        <Rod w={3} d="M4 8.5 H12" />
      </>
    ),
  },
  'rebar-perpendicular-cover': {
    lg: () => (
      <>
        <Sec x={1.5} y={1.5} w={29} h={29} />
        <path d="M2 24.5 H30" {...dash} strokeWidth={2} strokeDasharray="4 2.5" />
        <Rod w={4.5} d="M16 7.5 V20" />
      </>
    ),
    sm: () => (
      <>
        <Sec x={0.5} y={0.5} w={15} h={15} />
        <path d="M1 12.25 H15" {...dash} strokeWidth={1.5} strokeDasharray="2.5 1.5" />
        <Rod w={3} d="M8 3.75 V9" />
      </>
    ),
  },
  'area-reinforcement': {
    lg: () => (
      <>
        <Box p={al} b={[0, 0, 0, 10, 10, 3.4]} hue="concrete" />
        {[2.6, 7.4].map((x) => (
          <Rod key={x} w={2.5} d={via(al, [x, 1, 3.4], [x, 9, 3.4])} />
        ))}
        {[2.6, 7.4].map((y) => (
          <Rod key={y} w={2.5} d={via(al, [1, y, 3.6], [9, y, 3.6])} />
        ))}
      </>
    ),
    sm: () => (
      <>
        <Box p={as} b={[0, 0, 0, 10, 10, 3.6]} hue="concrete" />
        <Rod
          w={1.75}
          d={[2.8, 7.2]
            .flatMap((t) => [
              via(as, [t, 0.4, 3.6], [t, 9.6, 3.6]),
              via(as, [0.4, t, 3.6], [9.6, t, 3.6]),
            ])
            .join(' ')}
        />
      </>
    ),
  },
  'path-reinforcement': {
    lg: () => (
      <>
        <Box p={al} b={[0, 0, 0, 10, 10, 3.4]} hue="concrete" />
        {[1.3, 5, 8.7].map((x) => (
          <Rod key={x} w={2.5} d={via(al, [x, 2, 3.4], [x, 8.6, 3.4])} />
        ))}
        <path
          d={via(al, [-0.6, 5.3, 3.4], [10.6, 5.3, 3.4])}
          stroke={c('magenta')}
          strokeWidth={2.5}
        />
      </>
    ),
    sm: () => (
      <>
        <Box p={as} b={[0, 0, 0, 10, 10, 3.6]} hue="concrete" />
        <Rod
          w={1.75}
          d={[1.8, 5, 8.2].map((x) => via(as, [x, 1.8, 3.6], [x, 8.8, 3.6])).join(' ')}
        />
        <path d={via(as, [0, 5.3, 3.6], [10, 5.3, 3.6])} stroke={c('magenta')} strokeWidth={1.75} />
      </>
    ),
  },
  'free-form-rebar': {
    lg: () => (
      <>
        <path
          {...solid('concrete', 1)}
          d="M1.5 16.5 C12 16.5 16 1.5 30.5 1.5 V15.5 C20 15.5 16 30.5 1.5 30.5 Z"
        />
        <Rod w={2.5} d="M4.5 20 C14 20 18 5 27.5 5" />
        <Rod w={2.5} d="M4.5 27 C14 27 18 12 27.5 12" />
      </>
    ),
    sm: () => (
      <>
        <path
          {...solid('concrete', 1)}
          d="M0.5 7.5 C6 7.5 8 0.5 15.5 0.5 V8.5 C10 8.5 8 15.5 0.5 15.5 Z"
        />
        <Rod w={2.25} d="M2.5 11.3 C7 11.3 9 4.6 13.5 4.6" />
      </>
    ),
  },
  'rebar-auto-cage': {
    lg: () => (
      <>
        <Rod w={2.5} dark d={via(gl, [0, 7, 1], [0, 0, 1], [7, 0, 1])} />
        <Rod w={2.75} dark d={via(gl, [0, 0, 0.5], [0, 0, 8])} />
        <Rod w={2.5} d={via(gl, [0, 7, 6.6], [0, 0, 6.6], [7, 0, 6.6])} />
        {[
          [0, 7],
          [7, 0],
          [7, 7],
        ].map(([x, y]) => (
          <Rod key={`${x}-${y}`} w={2.75} d={via(gl, [x!, y!, 0], [x!, y!, 8])} />
        ))}
        {[1, 6.6].map((z) => (
          <Rod key={z} w={2.5} d={via(gl, [0, 7, z], [7, 7, z], [7, 0, z])} />
        ))}
      </>
    ),
    sm: () => (
      <>
        <Rod
          w={1.75}
          dark
          d={[
            via(gs, [0, 7, 0], [0, 7, 8]),
            via(gs, [7, 0, 0], [7, 0, 8]),
            via(gs, [7, 7, 0], [7, 7, 8]),
          ].join(' ')}
        />
        <Rod
          w={1.75}
          d={[
            via(gs, [0, 7, 8], [0, 0, 8], [7, 0, 8], [7, 7, 8], [0, 7, 8]),
            via(gs, [0, 7, 4.6], [7, 7, 4.6], [7, 0, 4.6]),
            via(gs, [0, 7, 1.2], [7, 7, 1.2], [7, 0, 1.2]),
          ].join(' ')}
        />
      </>
    ),
  },
  'rebar-bending-detail': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} fold={7} />
        <Rod w={4} d="M8 7 V18 H24 V12.5" />
        <Dim a={[8, 25.5]} b={[24, 25.5]} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <Rod w={2.25} d="M4 3 V8.5 H12 V3" />
        <Dim a={[4, 12.5]} b={[12, 12.5]} />
      </>
    ),
  },
  'rebar-sketch': {
    lg: () => (
      <>
        <path d="M4 4 H28 V28 H4 Z" stroke={c('magenta')} strokeWidth={2} />
        <Rod w={5} d="M10.5 21.5 L21.5 10.5" />
        {[4, 28].flatMap((x) =>
          [4, 28].map((y) => (
            <rect
              key={`${x}-${y}`}
              x={x - 2.5}
              y={y - 2.5}
              width={5}
              height={5}
              fill={c('paper', 1)}
              stroke={c('magenta', 3)}
              strokeWidth={1.5}
            />
          )),
        )}
      </>
    ),
    sm: () => (
      <>
        <path d="M2 2 H14 V14 H2 Z" stroke={c('magenta')} strokeWidth={1.25} />
        <Rod w={3} d="M5.5 10.5 L10.5 5.5" />
        <path
          d="M0.5 0.5 h3 v3 h-3 Z M12.5 0.5 h3 v3 h-3 Z M0.5 12.5 h3 v3 h-3 Z M12.5 12.5 h3 v3 h-3 Z"
          fill={c('magenta', 3)}
        />
      </>
    ),
  },
  'rebar-coupler': {
    lg: () => (
      <Lean>
        <Tube x0={-15.5} x1={15.5} hw={3.5} hue="rebar" cut={c('rebar', 0)} />
        <Tube x0={-7} x1={6} hw={6.5} hue="steel" cut={c('steel', 1)} />
        <Tube x0={7} x1={15.5} hw={3.5} hue="rebar" cut={c('rebar', 0)} />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <Tube x0={-8} x1={8} hw={1.75} hue="rebar" />
        <Tube x0={-3.5} x1={3.5} hw={3.5} hue="steel" />
      </Lean>
    ),
  },
  'rebar-headed-anchor': {
    lg: () => (
      <Lean>
        <Tube x0={-15} x1={6} hw={4} hue="rebar" />
        <Tube x0={5} x1={9.5} hw={10} hue="steel" cut={c('steel', 1)} />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <Tube x0={-7.7} x1={3} hw={2} hue="rebar" />
        <Tube x0={2} x1={4} hw={5} hue="steel" cut={c('steel', 1)} />
      </Lean>
    ),
  },
  'rebar-form-saver': {
    lg: () => (
      <Lean>
        <Tube x0={-15.5} x1={-6} hw={3.5} hue="rebar" />
        <Tube x0={-7} x1={3} hw={5.5} hue="steel" />
        <Plate x={2} w={3} hw={8} hue="steel" />
        <Plate x={5} w={4.5} hw={10.5} hue="wood" />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <Tube x0={-8} x1={-3} hw={1.75} hue="rebar" />
        <Tube x0={-3.5} x1={2} hw={3} hue="steel" />
        <Plate x={2.5} w={3} hw={4.75} hue="wood" />
      </Lean>
    ),
  },
  'rebar-end-cap': {
    lg: () => (
      <Lean>
        <Tube x0={-15} x1={0} hw={4} hue="rebar" />
        <path d="M-2 -6.5 H12 A5 6.5 0 0 1 12 6.5 H-2 A3 6.5 0 0 1 -2 -6.5 Z" fill={c('steel')} />
        <path d="M-4 -4.8 H14 L16 -2 H-4.6 Z" fill={c('steel', 1)} />
        <path d="M-4.4 2.8 H16.4 Q15.5 6 12 6.5 H-2 Q-4 5.6 -4.4 2.8 Z" fill={c('steel', 3)} />
        <path
          d="M-2 -6.5 H12 A5 6.5 0 0 1 12 6.5 H-2 A3 6.5 0 0 1 -2 -6.5 Z"
          stroke={c('steel', 'e')}
        />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <Tube x0={-7.7} x1={0} hw={2} hue="rebar" />
        <path
          d="M-1 -3.25 H5.5 A2.75 3.25 0 0 1 5.5 3.25 H-1 A1.5 3.25 0 0 1 -1 -3.25 Z"
          {...solid('steel')}
        />
        <path d="M-1.5 -1.75 H6.5 L7.2 -0.25 H-1.8 Z" fill={c('steel', 1)} />
      </Lean>
    ),
  },
  'rebar-end-treatment': {
    lg: () => (
      <Lean>
        <Tube x0={-4} x1={14.5} hw={4.25} hue="steel" cut={c('steel', 0)} />
        <path
          d={[2.2, 5.4, 8.6, 11.8].map((x) => `M${x} -4.25 A2 4.25 0 0 1 ${x} 4.25`).join(' ')}
          stroke={c('steel', 'e')}
          strokeWidth={1.4}
          strokeLinecap="butt"
        />
        <Tube x0={-13.5} x1={-3} hw={6} hue="rebar" cut={c('rebar', 1)} />
        <path d="M-3 -4.25 H-0.5 A2 4.25 0 0 1 -0.5 4.25 H-3 Z" fill={c('steel')} />
        <path d="M-3 -4.25 H-0.5 A2 4.25 0 0 1 -0.5 4.25 H-3" stroke={c('steel', 'e')} />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <Tube x0={-2} x1={7} hw={2.25} hue="steel" />
        <path
          d="M1 -2.5 V2.5 M3.5 -2.5 V2.5 M6 -2.5 V2.5"
          stroke={c('steel', 'e')}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
        <Tube x0={-6} x1={-2} hw={3.25} hue="rebar" />
      </Lean>
    ),
  },
  'rebar-coupler-on-end': {
    lg: () => (
      <Lean>
        <Tube x0={-15.5} x1={0} hw={3.5} hue="rebar" />
        <Tube x0={-1} x1={12.5} hw={6.5} hue="blue" cut={c('blue', 'e')} />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <Tube x0={-8} x1={0} hw={1.75} hue="rebar" />
        <Tube x0={-1.5} x1={5} hw={3.5} hue="blue" cut={c('blue', 'e')} />
      </Lean>
    ),
  },
  'rebar-coupler-between': {
    lg: () => (
      <Lean>
        <Tube x0={-15.5} x1={-9.75} hw={3.5} hue="rebar" cut={c('rebar', 0)} />
        <Tube x0={11.5} x1={15.5} hw={3.5} hue="rebar" cut={c('rebar', 0)} />
        <Tube x0={-3} x1={3.5} hw={7} hue="blue" cut={c('blue', 1)} />
      </Lean>
    ),
    sm: () => (
      <Lean>
        <Tube x0={-8} x1={-5.5} hw={1.75} hue="rebar" />
        <Tube x0={5.5} x1={8} hw={1.75} hue="rebar" />
        <Tube x0={-1} x1={1} hw={4} hue="blue" />
      </Lean>
    ),
  },
}
