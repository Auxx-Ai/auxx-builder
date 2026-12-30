import type { ReactNode } from 'react'
import {
  ArcArrow,
  Arrow,
  Bars,
  Box,
  type Bounds,
  c,
  Face,
  ghost,
  Grip,
  type Hue,
  type IconDrawings,
  isoFit,
  type Proj,
  type Pt,
  pts,
  R,
  rect,
  Sheet,
  solid,
  Stroke,
  useSmall,
} from '../kit'
import { Board, GroupFrame, Pin } from './04-organize-manage-a'

/** The rows of the Design ribbon's menus and split buttons: seen mostly at 16 px. */

/* ------------------------------------------------------------------ a view and what is in it */

/** plain: untouched; on: selected; hidden: a ghost; lit: shown again; tint: graphics overridden. */
type State = 'plain' | 'on' | 'hidden' | 'lit' | 'tint'
const HUES: Record<Exclude<State, 'hidden'>, Hue> = {
  plain: 'slate',
  on: 'blue',
  lit: 'gold',
  tint: 'magenta',
}

/** A view window: paper under a blue title bar. */
function Win({
  x = 1.5,
  y = 1.5,
  w = 29,
  h = 29,
  back = false,
}: {
  x?: number
  y?: number
  w?: number
  h?: number
  /** A window behind the front one. */
  back?: boolean
}) {
  const small = useSmall()
  const bar = small ? 2.5 : 5
  return (
    <g>
      <R x={x} y={y} w={w} h={h} r={small ? 0.5 : 1.5} hue={back ? 'slate' : 'paper'} tone={1} />
      <path
        fill={c(back ? 'slate' : 'blue', 3)}
        d={
          small
            ? `M${x + 0.5} ${y + 0.5} h${w - 1} v${bar} h${1 - w} Z`
            : `M${x + 0.5} ${y + 1.5} q0 -1 1 -1 h${w - 3} q1 0 1 1 v${bar - 1} h${1 - w} Z`
        }
      />
    </g>
  )
}

/** One element in a view, centred on (x, y): round, or square for another category. */
function Item({
  x,
  y,
  r,
  s,
  square = false,
}: {
  x: number
  y: number
  r: number
  s: State
  square?: boolean
}) {
  const small = useSmall()
  const look =
    s === 'hidden'
      ? small
        ? { fill: c('blue', 0), stroke: c('blue', 3), strokeWidth: 0.9 }
        : { ...ghost('blue'), strokeWidth: 1.25 }
      : small
        ? { fill: c(HUES[s], s === 'plain' ? 3 : 2) }
        : solid(HUES[s], s === 'plain' ? 1 : 2)
  const q = small && s === 'hidden' ? r - 0.4 : r
  return square ? (
    <rect x={x - q} y={y - q} width={2 * q} height={2 * q} {...look} />
  ) : (
    <circle cx={x} cy={y} r={q} {...look} />
  )
}

/** Three round elements of one category and a square one of another, in a view window. */
function View({ s, children }: { s: readonly [State, State, State]; children?: ReactNode }) {
  const small = useSmall()
  const [a, b, u, v, r] = small ? [4.5, 11.5, 6.25, 11.75, 2.25] : [9.5, 22.5, 13, 24, 4]
  return (
    <>
      {small ? <Win x={0.5} y={0.5} w={15} h={15} /> : <Win />}
      <Item x={a} y={u} r={r} s={s[0]} />
      <Item x={b} y={u} r={r} s={s[1]} />
      <Item x={a} y={v} r={r} s={s[2]} />
      <Item x={b} y={v} r={r - (small ? 0.25 : 0.5)} s="plain" square />
      {children}
    </>
  )
}
/** The same view for one element, and for its whole category. */
const element = (to: State): ReactNode => <View s={[to, 'plain', 'plain']} />
const category = (to: State): ReactNode => <View s={[to, to, to]} />

/* ------------------------------------------------------------------ groups */

/** A group on the left, the element at its right edge, the arrow taking it in or out. */
function Membership({ add }: { add: boolean }) {
  return useSmall() ? (
    <>
      <GroupFrame x={1.5} y={1.5} w={8} h={13} />
      <rect x={4} y={3} width={4} height={2} fill={c('slate', 3)} />
      <rect x={4} y={11} width={4} height={2} fill={c('slate', 3)} />
      <rect x={12} y={6} width={4} height={4} fill={c('blue')} />
      <Arrow from={add ? [11.5, 8] : [3, 8]} to={add ? [3, 8] : [11.5, 8]} w={2} head={4} />
    </>
  ) : (
    <>
      <GroupFrame x={4} y={4} w={15} h={24} />
      <R x={8} y={7.5} w={7} h={4} r={0.5} hue="slate" tone={1} />
      <R x={8} y={20.5} w={7} h={4} r={0.5} hue="slate" tone={1} />
      <R x={23.5} y={12.5} w={7} h={7} r={0.75} hue="blue" />
      <Arrow from={add ? [23, 16] : [6.5, 16]} to={add ? [6.5, 16] : [23, 16]} w={3.5} head={7} />
    </>
  )
}

/* ------------------------------------------------------------------ camera */

/** A camera in side view, its lens to the right, the body's middle at y. */
function Camera({ x, y }: { x: number; y: number }) {
  return useSmall() ? (
    <g fill={c('device')}>
      <rect x={x} y={y - 2.5} width={4} height={5} rx={0.5} />
      <path d={`M${x + 4} ${y - 1} l2 -1.5 v5 l-2 -1.5 Z`} />
    </g>
  ) : (
    <g>
      <path {...solid('device', 3)} d={`M${x + 8} ${y - 2} l4 -3 v10 l-4 -3 Z`} />
      <R x={x + 1.5} y={y - 8} w={5} h={4} r={1} hue="device" tone={1} />
      <R x={x} y={y - 5} w={9} h={10} r={1.25} hue="device" />
      <circle cx={x + 4.5} cy={y} r={2} fill={c('device', 0)} />
    </g>
  )
}

/** A box turned by `turn` degrees on the ground, its front face picked. */
function Turned({ p, turn, x, y, z }: { p: Proj; turn: number; x: number; y: number; z: number }) {
  const a = (turn * Math.PI) / 180
  const at = (u: number, v: number, h: number): Pt =>
    p(u * Math.cos(a) - v * Math.sin(a), u * Math.sin(a) + v * Math.cos(a), h)
  const [l, r, b, k] = [
    [-x, y],
    [x, y],
    [x, -y],
    [-x, -y],
  ] as [Pt, Pt, Pt, Pt]
  const face = (m: Pt, n: Pt) => pts(at(...m, 0), at(...n, 0), at(...n, z), at(...m, z))
  return (
    <g>
      <polygon {...solid('slate', 3)} points={face(r, b)} />
      <polygon {...solid('blue')} points={face(l, r)} />
      <polygon {...solid('slate', 1)} points={pts(...[l, r, b, k].map((q) => at(...q, z)))} />
    </g>
  )
}

const wl = isoFit([0, 0, 0, 12, 12, 9.5])
const ws = isoFit([0, 0, 0, 11, 11, 9], 16)
const ol = isoFit([-5, -5, 0, 5, 5, 7])
const os = isoFit([-5, -5, 0, 5, 5, 7], 16)

/* ------------------------------------------------------------------ issue markers */

/** The red error disc over the gold warning triangle; one that is off is plain slate. */
function Markers({ error, warning }: { error: boolean; warning: boolean }) {
  const e = error ? c('paper') : c('slate', 3)
  const w = warning ? c('gold', 'e') : c('slate', 3)
  return useSmall() ? (
    <g>
      <path
        d="M10.5 1 L15.25 9.5 H5.75 Z"
        fill={c(warning ? 'gold' : 'slate', warning ? 2 : 1)}
        stroke={c(warning ? 'gold' : 'slate', 3)}
      />
      <path d="M10.5 3.25 V6 M10.5 7 V8.25" stroke={w} strokeWidth={1.5} strokeLinecap="butt" />
      <circle
        cx={5.5}
        cy={10.5}
        r={4.75}
        fill={c(error ? 'red' : 'slate', error ? 2 : 1)}
        stroke={c(error ? 'red' : 'slate', 3)}
      />
      <path d="M5.5 7.75 V11 M5.5 12 V13.5" stroke={e} strokeWidth={1.75} strokeLinecap="butt" />
    </g>
  ) : (
    <g>
      <path
        {...solid(warning ? 'gold' : 'slate', warning ? 2 : 1)}
        stroke={warning ? c('gold', 'e') : c('slate', 3)}
        d="M19.6 2.4 Q20.75 0.6 21.9 2.4 L30.3 17.2 Q31.2 19.3 29 19.5 H12.5 Q10.3 19.3 11.2 17.2 Z"
      />
      <path d="M20.75 6.25 V10.5" stroke={w} strokeWidth={2.5} />
      <circle cx={20.75} cy={14.75} r={1.4} fill={w} />
      <circle
        cx={11}
        cy={21}
        r={9.5}
        {...solid(error ? 'red' : 'slate', error ? 2 : 1)}
        stroke={error ? c('red', 'e') : c('slate', 3)}
      />
      <path d="M11 15.75 V21.5" stroke={e} strokeWidth={3} />
      <circle cx={11} cy={26} r={1.7} fill={e} />
    </g>
  )
}

/* ------------------------------------------------------------------ scope box */

const bl = isoFit([0, 0, -1.6, 11, 9, 9.5])
const bs = isoFit([0, 0, -1.6, 11, 9, 9.5], 16)

const GhostBox = ({ p, b, hue }: { p: Proj; b: Bounds; hue: Hue }) => {
  const [x0, y0, z0, x1, y1, z1] = b
  const small = useSmall()
  return (
    <g {...ghost(hue)} strokeWidth={small ? 0.9 : 1.1} strokeDasharray={small ? '1.5 1' : '2 1.5'}>
      <polygon
        points={pts(
          p(x0, y0, z1),
          p(x1, y0, z1),
          p(x1, y0, z0),
          p(x1, y1, z0),
          p(x0, y1, z0),
          p(x0, y1, z1),
        )}
      />
      <polyline points={pts(p(x0, y1, z1), p(x1, y1, z1), p(x1, y0, z1))} />
      <polyline points={pts(p(x1, y1, z1), p(x1, y1, z0))} />
    </g>
  )
}

/** The dashed scope box round one element, another one outside in front of it. */
function Scoped({ p, hide }: { p: Proj; hide: boolean }) {
  const small = useSmall()
  const inside: Bounds = small ? [1.75, 1.75, 2.25, 7.25, 7.25, 7.75] : [2, 2, 2.5, 7, 7, 7.5]
  const outside: Bounds = [10, 3.75, 0, 14.75, 8.5, 4.75]
  const [x0, y0, z0, x1, y1, z1]: Bounds = [0, 0, 0.5, 9, 9, 9.5]
  return (
    <g>
      <polygon
        fill={c('blue', 0)}
        points={pts(
          p(x0, y0, z1),
          p(x1, y0, z1),
          p(x1, y0, z0),
          p(x1, y1, z0),
          p(x0, y1, z0),
          p(x0, y1, z1),
        )}
      />
      {hide ? (
        small ? (
          <GhostBox p={p} b={[x0, y0, z0, x1, y1, z1]} hue="blue" />
        ) : (
          <GhostBox p={p} b={inside} hue="slate" />
        )
      ) : (
        <Box p={p} b={inside} hue="blue" />
      )}
      <polygon
        stroke={c('blue', 3)}
        strokeWidth={small ? 1 : 1.5}
        strokeDasharray={small ? '2 1' : '3 2'}
        strokeLinecap="butt"
        points={pts(
          p(x0, y0, z1),
          p(x1, y0, z1),
          p(x1, y0, z0),
          p(x1, y1, z0),
          p(x0, y1, z0),
          p(x0, y1, z1),
        )}
      />
      {hide ? <Box p={p} b={outside} hue="slate" /> : <GhostBox p={p} b={outside} hue="slate" />}
    </g>
  )
}

/* ------------------------------------------------------------------ ribbon display */

/** The ribbon panel: a slate tab strip with the open tab, the buttons below. */
function Ribbon({ children }: { children: ReactNode }) {
  return useSmall() ? (
    <>
      <Sheet x={0.5} y={0.5} w={15} h={15} />
      <rect x={1} y={1} width={14} height={2} fill={c('slate', 3)} />
      <rect x={2} y={1} width={4} height={2} fill={c('paper')} />
      {children}
    </>
  ) : (
    <>
      <R x={1.5} y={2.5} w={29} h={27} r={1.5} hue="paper" tone={1} />
      <path d="M2 4 Q2 3 3 3 H29 Q30 3 30 4 V7.5 H2 Z" fill={c('slate', 3)} />
      <path d="M4 7.5 V5.5 Q4 4.5 5 4.5 H11 Q12 4.5 12 5.5 V7.5 Z" fill={c('paper')} />
      {children}
    </>
  )
}
const BUTTONS = ['blue', 'gold', 'green'] as const
/** A button's picture: a coloured square. */
const Btn = ({ x, y, s, i = 0 }: { x: number; y: number; s: number; i?: number }) => {
  const hue = BUTTONS[i % 3]!
  return useSmall() ? (
    <rect x={x} y={y} width={s} height={s} fill={c(hue)} />
  ) : (
    <R x={x + 0.5} y={y + 0.5} w={s - 1} h={s - 1} r={0.75} hue={hue} />
  )
}

/* ------------------------------------------------------------------ datum */

const Bubble = ({ x, y, on }: { x: number; y: number; on: boolean }) =>
  useSmall() ? (
    <circle
      cx={x}
      cy={y}
      r={2.75}
      fill={c(on ? 'blue' : 'slate', on ? 1 : 0)}
      stroke={c(on ? 'blue' : 'slate', 3)}
      strokeWidth={1.25}
    />
  ) : (
    <circle
      cx={x}
      cy={y}
      r={4.25}
      fill={c(on ? 'blue' : 'slate', on ? 1 : 0)}
      stroke={c(on ? 'blue' : 'slate', 3)}
      strokeWidth={1.75}
    />
  )

export const ICONS: IconDrawings = {
  'clear-selection': {
    lg: () => (
      <>
        <rect
          x={2}
          y={2}
          width={28}
          height={28}
          {...ghost()}
          strokeWidth={1.5}
          strokeDasharray="4 2.22"
        />
        <R x={5.5} y={5.5} w={11} h={8} r={0.75} hue="slate" tone={1} />
        <circle cx={22.5} cy={9.5} r={4} {...solid('slate', 1)} />
        <circle cx={9.5} cy={22} r={4} {...solid('slate', 1)} />
        <Stroke hue="red" w={4} d="M17.5 17.5 L28 28 M28 17.5 L17.5 28" />
      </>
    ),
    sm: () => (
      <>
        <path d="M8 14.5 H1.5 V1.5 H14.5 V7" {...ghost()} strokeDasharray="2 1.5" />
        <rect x={3} y={3} width={5} height={4} fill={c('slate', 3)} />
        <circle cx={11} cy={5} r={2} fill={c('slate', 3)} />
        <circle cx={5} cy={11} r={2} fill={c('slate', 3)} />
        <Stroke hue="red" w={2.25} d="M9.5 9.5 L14.5 14.5 M14.5 9.5 L9.5 14.5" />
      </>
    ),
  },
  'select-instances-view': { lg: () => category('on'), sm: () => category('on') },
  'select-instances-design': {
    lg: () => (
      <>
        <Win x={9.5} y={1.5} w={21} h={21} back />
        <Win x={5.5} y={5.5} w={21} h={21} back />
        <Win x={1.5} y={9.5} w={21} h={21} />
        <Item x={7.5} y={18.75} r={2.75} s="on" />
        <Item x={16.5} y={18.75} r={2.75} s="on" />
        <Item x={7.5} y={26.25} r={2.75} s="on" />
        <Item x={16.5} y={26.25} r={2.5} s="plain" square />
      </>
    ),
    sm: () => (
      <>
        <Win x={4.5} y={0.5} w={11} h={11} back />
        <Win x={0.5} y={3.5} w={12} h={12} />
        <Item x={4} y={8.5} r={1.5} s="on" />
        <Item x={9} y={8.5} r={1.5} s="on" />
        <Item x={4} y={12.75} r={1.5} s="on" />
        <Item x={9} y={12.75} r={1.25} s="plain" square />
      </>
    ),
  },
  'unlock-all': {
    lg: () => (
      <>
        <Board holes={[6.4, 25.6]} />
        <Pin cx={6.4} top={1.5} tip={20.5} k={0.53} />
        <Pin cx={25.6} top={1.5} tip={20.5} k={0.53} />
        <Arrow from={[16, 22.5]} to={[16, 3]} w={3.5} head={6} />
      </>
    ),
    sm: () => (
      <>
        <Board holes={[3, 13]} />
        <Pin cx={2.5} top={0} tip={10.5} k={0.6} />
        <Pin cx={13.5} top={0} tip={10.5} k={0.6} />
        <Arrow from={[8, 11]} to={[8, 1]} w={2} head={4} />
      </>
    ),
  },
  'duplicate-group-type': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={19} h={19} r={0.5} hue="slate" tone={1} />
        <R x={4.5} y={4.5} w={13} h={4} r={0.5} hue="slate" tone={2} />
        <GroupFrame x={11} y={11} w={17} h={17} />
        <R x={14.5} y={14.5} w={10} h={3.5} r={0.5} hue="blue" />
        <circle cx={16.5} cy={23} r={2.25} {...solid('blue')} />
        <R x={21.5} y={21} w={3} h={4} r={0.5} hue="blue" />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={9} h={9} hue="slate" tone={1} />
        <GroupFrame x={5.5} y={5.5} w={9} h={9} />
        <rect x={8} y={8} width={4} height={1.5} fill={c('blue')} />
        <rect x={8} y={10.5} width={4} height={1.5} fill={c('blue')} />
      </>
    ),
  },
  'restore-excluded-members': {
    lg: () => (
      <>
        <GroupFrame x={4} y={4} w={24} h={24} />
        <R x={12.75} y={13.75} w={6.5} h={6.5} r={0.75} hue="blue" />
        <ArcArrow cx={16} cy={17} r={7.25} a0={40} a1={-215} w={3} head={5.5} />
      </>
    ),
    sm: () => (
      <>
        <GroupFrame x={1.5} y={1.5} w={13} h={13} />
        <rect x={6.75} y={7} width={3} height={3} fill={c('blue', 3)} />
        <ArcArrow cx={8.25} cy={8.5} r={3.9} a0={50} a1={-205} w={1.5} head={3} />
      </>
    ),
  },
  'add-to-group': { lg: () => <Membership add />, sm: () => <Membership add /> },
  'remove-from-group': {
    lg: () => <Membership add={false} />,
    sm: () => <Membership add={false} />,
  },
  'look-at-plane': {
    lg: () => (
      <>
        <polygon
          points="22.5,1.5 30.5,6.5 30.5,30.5 22.5,25.5"
          {...solid('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <Camera x={1.5} y={16} />
        <Arrow from={[14.5, 16]} to={[25.5, 16]} w={3} head={6} />
      </>
    ),
    sm: () => (
      <>
        <polygon
          points="11.5,0.75 15.5,3.25 15.5,15.25 11.5,12.75"
          {...solid('blue', 1)}
          stroke={c('blue', 3)}
        />
        <Camera x={0} y={8} />
        <Arrow from={[6.5, 8]} to={[13, 8]} w={2} head={4} />
      </>
    ),
  },
  'look-along-line': {
    lg: () => (
      <>
        <path d="M13 16 L30.5 3.5 V28.5 Z" fill={c('core', 1)} />
        <Camera x={1.5} y={16} />
        <path d="M17 16 H28" stroke={c('blue', 3)} strokeWidth={2.5} />
        <Grip x={17.5} y={16} />
        <Grip x={27.5} y={16} />
      </>
    ),
    sm: () => (
      <>
        <path d="M6 8 L15.5 1.5 V14.5 Z" fill={c('core', 1)} />
        <Camera x={0} y={8} />
        <path d="M8 8 H14" stroke={c('blue', 3)} strokeWidth={1.25} />
        <Grip x={8.5} y={8} r={1.5} />
        <Grip x={14} y={8} r={1.5} />
      </>
    ),
  },
  'line-upright': {
    lg: () => (
      <>
        <path d="M6 27 L27 14" {...ghost()} strokeWidth={2} strokeDasharray="4 2.5" />
        <path d="M6 27 V5" stroke={c('blue', 3)} strokeWidth={2.75} />
        <Grip x={6} y={27} r={2.75} />
        <Grip x={6} y={5} r={2.75} />
        <ArcArrow cx={6} cy={27} r={19.5} a0={-31} a1={-80} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        <path d="M2.5 13.5 L14 7.5" {...ghost()} strokeWidth={1.25} strokeDasharray="2 1.25" />
        <path d="M2.5 13 V2.5" stroke={c('blue', 3)} strokeWidth={1.5} />
        <Grip x={2.5} y={13.5} r={1.5} />
        <Grip x={2.5} y={2.5} r={1.5} />
        <ArcArrow cx={2.5} cy={13.5} r={10} a0={-30} a1={-78} w={2} head={4} />
      </>
    ),
  },
  'look-at-world-side': {
    lg: () => (
      <>
        <polygon
          {...solid('grass', 1)}
          points={pts(wl(0, 0, 0), wl(12, 0, 0), wl(12, 12, 0), wl(0, 12, 0))}
        />
        <Box p={wl} b={[2.5, 1, 0, 11, 8, 9.5]} hue="slate" />
        <Face p={wl} at={{ y: 8 }} points={rect(2.5, 0, 11, 9.5)} {...solid('blue')} />
        <Arrow from={[2, 29.5]} to={[12.5, 20.5]} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        <polygon
          {...solid('grass', 1)}
          points={pts(ws(0, 0, 0), ws(11, 0, 0), ws(11, 11, 0), ws(0, 11, 0))}
        />
        <Box p={ws} b={[2, 0.5, 0, 10.5, 7.5, 9]} hue="slate" />
        <Face p={ws} at={{ y: 7.5 }} points={rect(2, 0, 10.5, 9)} {...solid('blue')} />
        <Arrow from={[0.75, 14.75]} to={[5.75, 10.5]} w={2} head={4} />
      </>
    ),
  },
  'look-at-object-side': {
    lg: () => (
      <>
        <g transform="translate(0 -3.5)">
          <Turned p={ol} turn={-33} x={5.6} y={4.2} z={6.5} />
        </g>
        <Arrow from={[11.5, 31]} to={[13.5, 17.5]} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        <g transform="translate(0 -1.75)">
          <Turned p={os} turn={-33} x={5.6} y={4.2} z={6.5} />
        </g>
        <Arrow from={[6, 15.75]} to={[7, 8.75]} w={2} head={4} />
      </>
    ),
  },
  'structure-overlay': {
    lg: () => (
      <>
        <rect
          x={2.5}
          y={2.5}
          width={27}
          height={27}
          fill={c('paper')}
          stroke={c('device')}
          strokeWidth={3}
          strokeLinejoin="miter"
        />
        {[5.5, 11.5, 17.5, 23.5].map((x) => (
          <R key={x} x={x} y={4.5} w={3} h={23} hue="wood" tone={1} />
        ))}
        <R x={4.5} y={12.5} w={23} h={7} hue="steel" />
        <path d="M5 14.5 H27" stroke={c('steel', 1)} strokeWidth={1.5} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <rect
          x={1}
          y={1}
          width={14}
          height={14}
          fill={c('paper')}
          stroke={c('device')}
          strokeWidth={2}
          strokeLinejoin="miter"
        />
        {[3, 7, 11].map((x) => (
          <rect key={x} x={x} y={2} width={2} height={12} fill={c('wood')} />
        ))}
        <rect x={2} y={6} width={12} height={4} fill={c('steel', 3)} />
      </>
    ),
  },
  'issue-markers-off': {
    lg: () => <Markers error={false} warning={false} />,
    sm: () => <Markers error={false} warning={false} />,
  },
  'issue-markers-errors': {
    lg: () => <Markers error warning={false} />,
    sm: () => <Markers error warning={false} />,
  },
  'issue-markers-all': { lg: () => <Markers error warning />, sm: () => <Markers error warning /> },
  'hide-inside-scope-box': { lg: () => <Scoped p={bl} hide />, sm: () => <Scoped p={bs} hide /> },
  'isolate-inside-scope-box': {
    lg: () => <Scoped p={bl} hide={false} />,
    sm: () => <Scoped p={bs} hide={false} />,
  },
  'hide-in-view-elements': {
    lg: () => element('hidden'),
    sm: () => element('hidden'),
  },
  'hide-in-view-category': { lg: () => category('hidden'), sm: () => category('hidden') },
  'apply-hide-to-view': {
    lg: () => (
      <>
        <Win />
        <Item x={9.5} y={13} r={4} s="hidden" />
        <Item x={22.5} y={13} r={4} s="plain" />
        <Item x={9.5} y={24} r={4} s="plain" />
        <Stroke hue="green" w={4} d="M14.5 22.5 L19.5 27.5 L28 17" />
      </>
    ),
    sm: () => (
      <>
        <Win x={0.5} y={0.5} w={15} h={15} />
        <Item x={4.5} y={6.25} r={2.25} s="hidden" />
        <Item x={11.5} y={6.25} r={2.25} s="plain" />
        <Stroke hue="green" w={2.5} d="M6 11.5 L9 14.25 L14.25 8.75" />
      </>
    ),
  },
  'unhide-in-view-elements': { lg: () => element('lit'), sm: () => element('lit') },
  'unhide-in-view-category': { lg: () => category('lit'), sm: () => category('lit') },
  'override-graphics-elements': { lg: () => element('tint'), sm: () => element('tint') },
  'override-graphics-category': { lg: () => category('tint'), sm: () => category('tint') },
  'reset-graphics-elements': {
    lg: () => (
      <>
        <Win />
        <Item x={16} y={19} r={3.5} s="plain" />
        <ArcArrow cx={16} cy={19} r={7.75} a0={40} a1={-215} w={3} head={6} />
      </>
    ),
    sm: () => (
      <>
        <Win x={0.5} y={0.5} w={15} h={15} />
        <Item x={8.25} y={9.5} r={1.5} s="plain" />
        <ArcArrow cx={8.25} cy={9.5} r={4} a0={50} a1={-205} w={1.5} head={3} />
      </>
    ),
  },
  'toolbar-display-auto': {
    lg: () => (
      <Ribbon>
        <Btn x={4} y={10} s={12} />
        <Bars rows={[[4, 25, 12]]} />
        <Btn x={19} y={10} s={6} i={1} />
        <Btn x={19} y={20} s={6} i={2} />
        <Bars
          rows={[
            [26, 13, 3],
            [26, 23, 3],
          ]}
        />
      </Ribbon>
    ),
    sm: () => (
      <Ribbon>
        <Btn x={2} y={5} s={6} />
        <rect x={2} y={12} width={6} height={1.5} fill={c('slate', 3)} />
        <Btn x={10} y={5} s={3} i={1} />
        <Btn x={10} y={10} s={3} i={2} />
      </Ribbon>
    ),
  },
  'toolbar-display-large': {
    lg: () => (
      <Ribbon>
        <Btn x={4} y={10} s={11} />
        <Btn x={17} y={10} s={11} i={1} />
        <Bars
          t={2.5}
          rows={[
            [4, 25, 11],
            [17, 25, 11],
          ]}
        />
      </Ribbon>
    ),
    sm: () => (
      <Ribbon>
        <Btn x={2} y={5} s={5} />
        <Btn x={9} y={5} s={5} i={1} />
        <rect x={2} y={12} width={5} height={1.5} fill={c('slate', 3)} />
        <rect x={9} y={12} width={5} height={1.5} fill={c('slate', 3)} />
      </Ribbon>
    ),
  },
  'toolbar-display-icons-text': {
    lg: () => (
      <Ribbon>
        {[9, 15.5, 22].map((y, i) => (
          <g key={y}>
            <Btn x={4} y={y} s={6} i={i} />
            <Bars t={2.5} rows={[[12, y + 3, i === 1 ? 12 : 15]]} />
          </g>
        ))}
      </Ribbon>
    ),
    sm: () => (
      <Ribbon>
        {[4, 8, 12].map((y, i) => (
          <g key={y}>
            <Btn x={2} y={y} s={3} i={i} />
            <Bars t={1} rows={[[6, y + 1.5, i === 1 ? 6 : 8]]} />
          </g>
        ))}
      </Ribbon>
    ),
  },
  'toolbar-display-text': {
    lg: () => (
      <Ribbon>
        <Bars
          t={3}
          rows={[
            [5, 12.5, 22],
            [5, 18.5, 16],
            [5, 24.5, 20],
          ]}
        />
      </Ribbon>
    ),
    sm: () => (
      <Ribbon>
        <Bars
          t={1}
          rows={[
            [3, 5.5, 10],
            [3, 9.5, 7],
            [3, 13.5, 9],
          ]}
        />
      </Ribbon>
    ),
  },
  'toolbar-display-icons': {
    lg: () => (
      <Ribbon>
        {[4, 12.5, 21].map((x, i) => (
          <g key={x}>
            <Btn x={x} y={10} s={7} i={i} />
            <Btn x={x} y={19.5} s={7} i={i + 1} />
          </g>
        ))}
      </Ribbon>
    ),
    sm: () => (
      <Ribbon>
        {[3, 7, 11].map((x, i) => (
          <g key={x}>
            <Btn x={x} y={5} s={3} i={i} />
            <Btn x={x} y={10} s={3} i={i + 1} />
          </g>
        ))}
      </Ribbon>
    ),
  },
  'show-project-set': {
    lg: () => (
      <>
        <path {...solid('gold', 3)} d="M1.5 27 V9 Q1.5 7.5 3 7.5 H9.5 L12.5 10.5 H28.5 V27 Z" />
        <Sheet x={9.5} y={1.5} w={19} h={20} />
        <rect x={24} y={2} width={4} height={19} fill={c('slate', 3)} />
        <Sheet x={5.5} y={5.5} w={19} h={20} />
        <rect x={20} y={6} width={4} height={19} fill={c('slate', 3)} />
        <path
          d="M8.5 20 V9 H17 V20"
          stroke={c('device')}
          strokeWidth={2}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <path
          {...solid('gold', 1)}
          d="M3 30.5 Q1.5 30.5 1.5 29 V19 Q1.5 17.5 3 17.5 H29 Q30.5 17.5 30.5 19 V29 Q30.5 30.5 29 30.5 Z"
        />
        <path d="M3 19 H29" stroke={c('gold', 0)} strokeWidth={1.25} />
        <path d="M2.2 28 H29.8" stroke={c('gold')} strokeWidth={3} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('gold', 3)} d="M0.5 13 V4.5 H5 L6.5 6 H14.5 V13 Z" />
        <Sheet x={5.5} y={0.5} w={9} h={10} />
        <Sheet x={2.5} y={2.5} w={10} h={9} />
        <rect x={10} y={3} width={2} height={7} fill={c('slate', 3)} />
        <rect x={0.5} y={8.5} width={15} height={7} rx={0.75} {...solid('gold', 1)} />
      </>
    ),
  },
  'reset-datum-extents': {
    lg: () => (
      <>
        <path
          d="M6 11.5 V30.5"
          stroke={c('slate', 3)}
          strokeWidth={1.75}
          strokeDasharray="6 2 1.5 2"
          strokeLinecap="butt"
        />
        <Bubble x={6} y={6.25} on={false} />
        <path
          d="M26 11.5 V30.5"
          stroke={c('blue', 3)}
          strokeWidth={1.75}
          strokeDasharray="6 2 1.5 2"
          strokeLinecap="butt"
        />
        <Bubble x={26} y={6.25} on />
        <circle cx={26} cy={21.5} r={4.25} {...ghost()} fill={c('slate', 0)} strokeWidth={1.5} />
        <Arrow from={[16, 27]} to={[16, 4]} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        <path d="M3.5 6 V15.5" stroke={c('slate', 3)} strokeWidth={1.25} />
        <Bubble x={3.5} y={3.5} on={false} />
        <path d="M12.5 6 V15.5" stroke={c('blue', 3)} strokeWidth={1.25} />
        <Bubble x={12.5} y={3.5} on />
        <Arrow from={[8, 15]} to={[8, 5.5]} w={2} head={4} />
      </>
    ),
  },
}
