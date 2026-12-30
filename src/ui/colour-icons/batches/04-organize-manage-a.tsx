import {
  Arrow,
  Bars,
  Box,
  c,
  Cursor,
  ghost,
  Grip,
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

/** Organize and manage, first half: selection, clipboard, pins and groups. */

/* ------------------------------------------------------------------ groups and selection */

/** A group: its pale frame with a grip on every corner. The small one's grips are solid squares. */
export function GroupFrame({
  x,
  y,
  w,
  h,
  hue = 'blue',
}: {
  x: number
  y: number
  w: number
  h: number
  hue?: Hue
}) {
  const small = useSmall()
  const corners = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ] as const
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        fill={c(hue, 0)}
        stroke={c(hue, 3)}
        strokeWidth={small ? 1 : 1.5}
      />
      {corners.map(([cx, cy]) =>
        hue === 'blue' ? (
          <Grip key={`${cx}-${cy}`} x={cx} y={cy} r={small ? 1.5 : undefined} />
        ) : (
          <rect
            key={`${cx}-${cy}`}
            x={cx - 1.5}
            y={cy - 1.5}
            width={3}
            height={3}
            fill={c(hue, 3)}
          />
        ),
      )}
    </g>
  )
}

/** A member: slate before the command, blue when it is the one acted on. */
export const look = (on: boolean, small: boolean) =>
  small
    ? { fill: c(on ? 'blue' : 'slate', on ? 2 : 3) }
    : { ...solid(on ? 'blue' : 'slate', on ? 2 : 1) }

/** The three members inside a full-size frame: a long one, a round one, a square one. */
export function Members({ on = [] }: { on?: readonly number[] }) {
  const small = useSmall()
  return small ? (
    <g>
      <rect x={4} y={4} width={8} height={3} {...look(on.includes(0), true)} />
      <circle cx={5.75} cy={10.25} r={1.9} {...look(on.includes(1), true)} />
      <rect x={9} y={8.5} width={3} height={3.5} {...look(on.includes(2), true)} />
    </g>
  ) : (
    <g>
      <rect x={8.5} y={8.5} width={15} height={5} rx={0.75} {...look(on.includes(0), false)} />
      <circle cx={12} cy={20} r={3.75} {...look(on.includes(1), false)} />
      <rect x={18.5} y={16.5} width={5} height={7} rx={0.75} {...look(on.includes(2), false)} />
    </g>
  )
}

/* ------------------------------------------------------------------ the pin */

/** A push pin, upright: cap, body, flange at `cx` from `top` down, its needle to `tip`. */
export function Pin({ cx, top, tip, k = 1 }: { cx: number; top: number; tip: number; k?: number }) {
  const small = useSmall()
  if (small) {
    const [cap, neck] = k < 0.8 ? [2.5, 1.5] : [3, 2]
    const foot = k < 0.8 ? 2.5 : 4
    const n = k > 1 ? 1 : 0.5
    return (
      <g>
        <rect x={cx - n} y={top + 8} width={2 * n} height={tip - top - 8} fill={c('slate', 3)} />
        <rect x={cx - neck} y={top + 2} width={2 * neck} height={5} fill={c('red', 3)} />
        <rect x={cx - cap} y={top} width={2 * cap} height={2.5} rx={0.5} fill={c('red')} />
        <rect x={cx - foot} y={top + 6} width={2 * foot} height={2.5} rx={0.5} fill={c('red')} />
      </g>
    )
  }
  const x = (v: number) => cx + v * k
  const y = (v: number) => top + v * k
  return (
    <g>
      <path d={`M${cx} ${y(16)} V${tip}`} stroke={c('slate', 'e')} strokeWidth={2.75} />
      <path d={`M${cx} ${y(16)} V${tip - 0.4}`} stroke={c('slate', 1)} strokeWidth={1.1} />
      <path
        {...solid('red')}
        d={`M${x(-4)} ${y(3)} L${x(-4.8)} ${y(11)} Q${x(-8.5)} ${y(12.5)} ${x(-9)} ${y(17)} H${x(9)} Q${x(8.5)} ${y(12.5)} ${x(4.8)} ${y(11)} L${x(4)} ${y(3)} Z`}
      />
      <path
        fill={c('red', 3)}
        d={`M${x(1.2)} ${y(4)} L${x(1.6)} ${y(12)} L${x(2.6)} ${y(17) - 0.5} H${x(9) - 0.6} Q${x(8.2)} ${y(12.9)} ${x(4.8) - 0.5} ${y(11.2)} L${x(4) - 0.5} ${y(4)} Z`}
      />
      <rect x={x(-6.5)} y={top} width={13 * k} height={4.5 * k} rx={1.5 * k} {...solid('red', 1)} />
    </g>
  )
}

/** The wood board the pin holds to; `holes` are where pins were. */
export function Board({ holes = [] }: { holes?: readonly number[] }) {
  return useSmall() ? (
    <g>
      <rect x={1} y={12} width={14} height={3.5} rx={0.5} fill={c('wood')} />
      {holes.map((x) => (
        <rect key={x} x={x - 1} y={12} width={2} height={2} fill={c('wood', 'e')} />
      ))}
    </g>
  ) : (
    <g>
      <R x={1.5} y={24.5} w={29} h={6} r={1} hue="wood" />
      <path d="M2.5 26 H29.5" stroke={c('wood', 1)} strokeWidth={1.75} strokeLinecap="butt" />
      {holes.map((x) => (
        <ellipse key={x} cx={x} cy={25.5} rx={2.5} ry={1.25} fill={c('wood', 'e')} />
      ))}
    </g>
  )
}

/* ------------------------------------------------------------------ boxes */

const cl = isoFit([0, 0, 0, 11, 9, 9])
const cs = isoFit([0, 0, 0, 10.5, 10, 9], 16)
const similar = (p: Proj, l: number, back: number) => (
  <>
    <Box p={p} b={[l - 9, 0, 0, l, 3.4, 9]} hue="brick" />
    <Box p={p} b={[0, back - 3.4, 0, 8.2, back, 9]} hue="blue" />
  </>
)

const CROSS = (cx: number, r: number, t: number) =>
  `M${cx - t} ${cx - r} h${2 * t} v${r - t} h${r - t} v${2 * t} h${t - r} v${r - t} h${-2 * t} v${t - r} h${t - r} v${-2 * t} h${r - t} Z`

export const ICONS: IconDrawings = {
  'modify-select': {
    lg: () => <Cursor x={6.2} y={1.8} k={1.78} />,
    sm: () => <Cursor x={3.2} y={0.9} k={0.88} />,
  },
  'select-all': {
    lg: () => (
      <>
        <rect
          x={2}
          y={2}
          width={28}
          height={28}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="4 2.22"
          strokeLinecap="butt"
        />
        <R x={5.5} y={5.5} w={11} h={8} r={0.75} hue="blue" />
        <circle cx={22.5} cy={9.5} r={4} {...solid('blue')} />
        <circle cx={9.5} cy={22} r={4} {...solid('blue')} />
        <R x={16.5} y={17.5} w={10} h={9} r={0.75} hue="blue" />
      </>
    ),
    sm: () => (
      <>
        <rect
          x={1}
          y={1}
          width={14}
          height={14}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeDasharray="2 1.5"
          strokeLinecap="butt"
        />
        <rect x={3} y={3} width={5} height={4} fill={c('blue')} />
        <circle cx={11} cy={5} r={2} fill={c('blue')} />
        <circle cx={5} cy={11} r={2} fill={c('blue')} />
        <rect x={8} y={9} width={5} height={4} fill={c('blue')} />
      </>
    ),
  },
  delete: {
    lg: () => <path transform="rotate(45 16 16)" d={CROSS(16, 16, 4)} {...solid('red')} />,
    sm: () => <path transform="rotate(45 8 8)" d={CROSS(8, 8, 2)} fill={c('red')} />,
  },
  cut: {
    lg: () => (
      <>
        <polygon {...solid('steel', 1)} points="8,1.5 19,15.8 22.6,20.4 19,22 13.4,17" />
        <Stroke hue="red" w={2.4} d="M19.5 24 a4.4 4.4 0 1 0 8.8 0 a4.4 4.4 0 1 0 -8.8 0" />
        <polygon {...solid('steel')} points="24,1.5 13,15.8 9.4,20.4 13,22 18.6,17" />
        <Stroke hue="red" w={2.4} d="M3.7 24 a4.4 4.4 0 1 0 8.8 0 a4.4 4.4 0 1 0 -8.8 0" />
        <circle cx={16} cy={16.2} r={1.25} fill={c('steel', 'e')} />
      </>
    ),
    sm: () => (
      <>
        <path d="M4.5 1 L10.5 10" stroke={c('steel')} strokeWidth={2} strokeLinecap="butt" />
        <path d="M11.5 1 L5.5 10" stroke={c('steel', 3)} strokeWidth={2} strokeLinecap="butt" />
        <circle cx={3.75} cy={12.25} r={2.25} stroke={c('red')} strokeWidth={1.75} />
        <circle cx={12.25} cy={12.25} r={2.25} stroke={c('red')} strokeWidth={1.75} />
      </>
    ),
  },
  'copy-clipboard': {
    lg: () => (
      <>
        <Sheet x={3.5} y={1.5} w={17} h={21} fold={6} />
        <Bars
          rows={[
            [6.5, 7, 6],
            [6.5, 11, 4],
          ]}
        />
        <Sheet x={11.5} y={9.5} w={17} h={21} fold={6} />
        <Bars
          color={c('blue')}
          rows={[
            [15, 19, 10],
            [15, 23, 10],
            [15, 27, 6],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={9} h={11} />
        <Sheet x={5.5} y={4.5} w={9} h={11} fold={3} />
        <Bars
          color={c('blue')}
          rows={[
            [7.5, 9.5, 5],
            [7.5, 11.5, 5],
            [7.5, 13.5, 3],
          ]}
        />
      </>
    ),
  },
  paste: {
    lg: () => (
      <>
        <R x={2.5} y={3.5} w={21} h={27} r={2} hue="wood" />
        <R x={5.5} y={7.5} w={15} h={20} r={0.5} hue="wood" tone={1} stroke="none" />
        <R x={7.5} y={1.5} w={11} h={6} r={1.5} hue="steel" tone={1} />
        <Sheet x={12.5} y={11.5} w={17} h={19} fold={6} />
        <Bars
          color={c('blue')}
          rows={[
            [16, 20.5, 10],
            [16, 24, 10],
            [16, 27.5, 6],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <R x={1.5} y={1.5} w={10} h={13} r={0.75} hue="wood" />
        <rect x={4} y={0.5} width={5} height={3} rx={0.5} fill={c('steel', 'e')} />
        <Sheet x={6.5} y={5.5} w={8} h={10} fold={3} />
        <Bars
          color={c('blue')}
          rows={[
            [8.5, 10.5, 4],
            [8.5, 12.5, 4],
          ]}
        />
      </>
    ),
  },
  find: {
    lg: () => (
      <>
        <Stroke hue="device" tone={3} w={5} d="M22 22 L27 27" />
        <circle cx={12.75} cy={12.75} r={11.25} {...solid('device')} />
        <circle cx={12.75} cy={12.75} r={7.75} {...solid('glass', 1)} stroke={c('device', 'e')} />
        <path d="M7.75 12 A5.25 5.25 0 0 1 12.5 7.6" stroke={c('glass', 0)} strokeWidth={2} />
      </>
    ),
    sm: () => (
      <>
        <path d="M10.5 10.5 L14 14" stroke={c('device', 3)} strokeWidth={3} />
        <circle cx={6.5} cy={6.5} r={5} fill={c('glass', 1)} stroke={c('device')} strokeWidth={2} />
      </>
    ),
  },
  'match-type': {
    lg: () => (
      <>
        <path d="M3 28.75 H20" stroke={c('blue', 'e')} strokeWidth={4.5} />
        <path d="M3 28.75 H20" stroke={c('blue')} strokeWidth={2.75} />
        <g transform="translate(8 25.5) rotate(45)">
          <path {...solid('wood')} d="M-2.5 -14 L-1.75 -29 Q0 -31 1.75 -29 L2.5 -14 Z" />
          <path d="M-0.9 -15 V-27" stroke={c('wood', 1)} strokeWidth={1.25} />
          <path
            {...solid('blue')}
            d="M-5 -10 H5 Q6.5 -4 2.5 0 Q0 2 -3 4 Q-3 1 -5 -2 Q-6.5 -5 -5 -10 Z"
          />
          <path d="M-2.5 -8 V-3 M0.5 -8 V-2" stroke={c('blue', 1)} strokeWidth={1} />
          <rect x={-5} y={-15} width={10} height={5} rx={0.75} {...solid('steel', 1)} />
        </g>
      </>
    ),
    sm: () => (
      <>
        <path d="M1.5 14.5 H10" stroke={c('blue')} strokeWidth={2} />
        <path d="M9 6.5 L14 1.5" stroke={c('wood', 3)} strokeWidth={2.5} />
        <path d="M6.5 5 L10.5 9" stroke={c('steel', 3)} strokeWidth={2} strokeLinecap="butt" />
        <path d="M5.8 5.8 L9.8 9.8 Q8 13 2 13.5 Q3.5 8 5.8 5.8 Z" fill={c('blue')} />
      </>
    ),
  },
  'create-similar': { lg: () => similar(cl, 11, 9), sm: () => similar(cs, 10.5, 10) },
  lock: {
    lg: () => (
      <>
        <Board />
        <Pin cx={16} top={1.5} tip={25} k={1.08} />
      </>
    ),
    sm: () => (
      <>
        <Board />
        <Pin cx={8} top={0.5} tip={12} k={1.1} />
      </>
    ),
  },
  unlock: {
    lg: () => (
      <>
        <Board holes={[10]} />
        <Pin cx={10} top={1.5} tip={21.5} k={0.86} />
        <Arrow from={[25, 22]} to={[25, 3]} w={4} head={7.5} />
      </>
    ),
    sm: () => (
      <>
        <Board holes={[5]} />
        <Pin cx={5} top={0} tip={10.5} />
        <Arrow from={[13, 11]} to={[13, 1]} w={2} head={4.25} />
      </>
    ),
  },
  group: {
    lg: () => (
      <>
        <GroupFrame x={4} y={4} w={24} h={24} />
        <Members />
      </>
    ),
    sm: () => (
      <>
        <GroupFrame x={1.5} y={1.5} w={13} h={13} />
        <Members />
      </>
    ),
  },
  ungroup: {
    lg: () => (
      <>
        <rect x={7} y={7} width={18} height={18} {...ghost('blue')} strokeWidth={1.5} />
        <R x={1.5} y={2.5} w={12} h={8} r={0.75} hue="slate" tone={1} />
        <circle cx={25} cy={7} r={5.25} {...solid('slate', 1)} />
        <circle cx={7} cy={25} r={5.25} {...solid('slate', 1)} />
        <R x={20.5} y={19.5} w={10} h={11} r={0.75} hue="slate" tone={1} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M3.5 6 V10 M12.5 6 V10 M6 3.5 H10 M6 12.5 H10"
          stroke={c('blue', 3)}
          strokeDasharray="1.5 1"
          strokeLinecap="butt"
        />
        <rect x={1} y={1.5} width={5} height={4} fill={c('slate', 3)} />
        <circle cx={12.5} cy={3.5} r={2.5} fill={c('slate', 3)} />
        <circle cx={3.5} cy={12.5} r={2.5} fill={c('slate', 3)} />
        <rect x={10} y={10} width={5} height={5} fill={c('slate', 3)} />
      </>
    ),
  },
  'edit-group': {
    lg: () => (
      <>
        <rect
          x={2}
          y={2}
          width={24}
          height={24}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="3.5 2.5"
          strokeLinecap="butt"
        />
        <R x={5.5} y={5.5} w={17} h={4.5} r={0.75} hue="slate" tone={1} />
        <R x={5.5} y={13.5} w={4} h={9} r={0.75} hue="slate" tone={1} />
        <R x={13.5} y={13.5} w={9} h={9} r={0.75} hue="blue" />
        <Cursor x={18.5} y={14.5} k={1} />
      </>
    ),
    sm: () => (
      <>
        <rect
          x={1}
          y={1}
          width={11}
          height={11}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeDasharray="2 1"
          strokeLinecap="butt"
        />
        <rect x={3} y={3} width={7} height={2} fill={c('slate', 3)} />
        <rect x={3} y={6} width={6} height={5} fill={c('blue')} />
        <Cursor x={8} y={6.75} k={0.54} />
      </>
    ),
  },
  'finish-group': {
    lg: () => <Stroke hue="green" w={5.5} d="M5 17.5 L12.5 25 L27 7.5" />,
    sm: () => <Stroke hue="green" w={3} d="M2.25 8.5 L6.25 12.5 L13.75 3.75" />,
  },
}
