import {
  Arrow,
  Bars,
  Cross,
  c,
  type IconDrawings,
  Plus,
  R,
  Sheet,
  Stroke,
  solid,
  useSmall,
} from '../kit'

/**
 * Estimator: output and view. Flat documents, panels and windows. A red triangle (the delta) stands
 * for a revision, a green header row for the estimate, a blue title bar for a window.
 */

/** An estimate: a green header row over cells. */
export function Estimate({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const small = useSmall()
  const head = small ? 3 : 6
  const cols = small ? [0.42] : [0.36, 0.68]
  const n = Math.round((h - head) / (small ? 3.5 : 6))
  const row = (h - head) / n
  return (
    <>
      <Sheet x={x} y={y} w={w} h={h} />
      <path
        d={[
          ...cols.map(
            (t) => `M${Math.round(x + w * t) + (small ? 0.5 : 0)} ${y + head} V${y + h - 0.5}`,
          ),
          ...Array.from(
            { length: n - 1 },
            (_, i) => `M${x + 0.5} ${y + head + (i + 1) * row} H${x + w - 0.5}`,
          ),
        ].join(' ')}
        stroke={c('slate')}
        strokeLinecap="butt"
      />
      <R x={x} y={y} w={w} h={head} r={small ? 0 : 1} hue="green" />
    </>
  )
}

/** A program window: paper under a blue title bar. */
export function Win({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const small = useSmall()
  const head = small ? 3 : 6
  return (
    <>
      <R x={x} y={y} w={w} h={h} r={small ? 0.75 : 1.5} hue="paper" tone={1} />
      <path
        {...solid('blue')}
        d={
          small
            ? `M${x} ${y + head} V${y} h${w} v${head} Z`
            : `M${x} ${y + head} V${y + 1.5} q0 -1.5 1.5 -1.5 h${w - 3} q1.5 0 1.5 1.5 V${y + head} Z`
        }
      />
      {!small && (
        <path
          d={`M${x + 3} ${y + 3} h2 M${x + 7} ${y + 3} h2`}
          stroke="#fff"
          strokeWidth={2}
          strokeLinecap="butt"
        />
      )}
    </>
  )
}

/** The revision mark: a delta standing on y, `r` to each side. */
export function Delta({ x, y, r }: { x: number; y: number; r: number }) {
  const d = `M${x} ${y - r * 1.8} L${x + r} ${y} H${x - r} Z`
  return useSmall() ? <path d={d} fill={c('blue', 3)} /> : <path d={d} {...solid('blue', 3)} />
}

/** A diskette filling the square; `children` go on its label. */
function Disk({ children }: { children?: React.ReactNode }) {
  return useSmall() ? (
    <>
      <path {...solid('blue', 3)} d="M0.5 0.5 H13.5 L15.5 2.5 V15.5 H0.5 Z" />
      <path d="M4 1 H11 V5 H4 Z" fill={c('slate', 1)} />
      <path d="M8 1.5 h2 v2.5 h-2 Z" fill={c('blue', 'e')} />
      <path d="M3 7 H13 V15 H3 Z" fill={c('paper', 1)} />
      {children}
    </>
  ) : (
    <>
      <path
        {...solid('blue', 3)}
        d="M3 1.5 H26 L30.5 6 V29 Q30.5 30.5 29 30.5 H3 Q1.5 30.5 1.5 29 V3 Q1.5 1.5 3 1.5 Z"
      />
      <path d="M8 2 H23 V10 H8 Z" fill={c('slate', 1)} />
      <path d="M17 3 h4 v5 h-4 Z" fill={c('blue', 'e')} />
      <path d="M6 14 H26 V30 H6 Z" fill={c('paper', 1)} />
      {children}
    </>
  )
}

/** The list whose groups fold, left of the arrows: headings blue, their lines gray. */
function Groups({ open }: { open: boolean }) {
  const small = useSmall()
  if (small)
    return (
      <>
        <Sheet x={0.5} y={0.5} w={9} h={15} />
        {open ? (
          <>
            <path d="M2 3.5 H8" stroke={c('blue')} strokeWidth={2.5} strokeLinecap="butt" />
            <Bars
              t={1.25}
              rows={[
                [4, 7, 4],
                [4, 9.75, 4],
                [4, 12.5, 4],
              ]}
            />
          </>
        ) : (
          <path
            d="M2 3.5 H8 M2 8 H8 M2 12.5 H8"
            stroke={c('blue')}
            strokeWidth={2.5}
            strokeLinecap="butt"
          />
        )}
      </>
    )
  const mark = { fill: c('blue', 3) }
  return (
    <>
      <Sheet x={1.5} y={1.5} w={17} h={29} />
      {open ? (
        <>
          <rect x={2} y={4} width={16} height={6} fill={c('blue', 1)} />
          <path d="M4 5.5 H9 L6.5 9 Z" {...mark} />
          <Bars t={2.5} color={c('blue', 3)} rows={[[10.5, 7, 6]]} />
          <Bars
            t={2}
            rows={[
              [8, 14, 8],
              [8, 18.5, 8],
              [8, 23, 8],
              [8, 27, 8],
            ]}
          />
        </>
      ) : (
        [7, 16, 25].map((y) => (
          <g key={y}>
            <rect x={2} y={y - 3} width={16} height={6} fill={c('blue', 1)} />
            <path d={`M4.5 ${y - 2.5} V${y + 2.5} L8 ${y} Z`} {...mark} />
            <Bars t={2.5} color={c('blue', 3)} rows={[[10.5, y, 6]]} />
          </g>
        ))
      )}
    </>
  )
}

export const ICONS: IconDrawings = {
  'export-spreadsheet': {
    lg: () => (
      <>
        <Estimate x={1.5} y={1.5} w={23} h={29} />
        <Arrow from={[11, 19]} to={[31, 19]} w={5} head={9} />
      </>
    ),
    sm: () => (
      <>
        <Estimate x={0.5} y={0.5} w={11} h={15} />
        <Arrow from={[6, 9]} to={[15.75, 9]} w={2.5} head={5} />
      </>
    ),
  },
  'change-order-report': {
    lg: () => (
      <>
        <Sheet x={3.5} y={1.5} w={25} h={29} fold={7} />
        <Plus x={10.5} y={12} r={4.5} />
        <R x={6.5} y={21.5} w={8} h={3} hue="red" />
        <Bars
          t={2.5}
          rows={[
            [17, 12, 8],
            [17, 23, 8],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={13} h={15} fold={4} />
        <Plus x={5.5} y={6} r={2.5} />
        <rect x={3} y={11} width={5} height={2} fill={c('red')} />
        <Bars
          t={1.5}
          rows={[
            [9.5, 6.5, 3.5],
            [9.5, 12, 3.5],
          ]}
        />
      </>
    ),
  },
  'full-report': {
    lg: () => (
      <>
        <Sheet x={8.5} y={1.5} w={22} h={25} />
        <Sheet x={1.5} y={5.5} w={23} h={25} />
        <R x={1.5} y={5.5} w={23} h={5} r={1} hue="green" />
        <path d="M3.5 26.5 H22" stroke={c('slate', 3)} strokeWidth={1.5} />
        <R x={4.5} y={19.5} w={4} h={7} hue="blue" />
        <R x={10.5} y={13.5} w={4} h={13} hue="blue" />
        <R x={16.5} y={16.5} w={4} h={10} hue="blue" />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={4.5} y={0.5} w={11} h={12} />
        <Sheet x={0.5} y={2.5} w={12} h={13} />
        <R x={0.5} y={2.5} w={12} h={2} hue="green" />
        <path d="M2 10 h2 v4 h-2 Z M5 6 h2 v8 h-2 Z M8 8 h2 v6 h-2 Z" fill={c('blue')} />
      </>
    ),
  },
  proposal: {
    lg: () => (
      <>
        <Sheet x={2.5} y={1.5} w={23} h={29} fold={7} />
        <Bars
          t={2.5}
          rows={[
            [6, 7, 8],
            [6, 12.5, 15],
            [6, 17.5, 9],
          ]}
        />
        <path d="M6 26 q2 -5 3.5 -1.5 t3.5 -0.5" stroke={c('blue', 3)} strokeWidth={1.75} />
        <path {...solid('red')} d="M18.5 21 V30.5 L22.5 28 L26.5 30.5 V21 Z" />
        <circle cx={22.5} cy={19} r={6.5} {...solid('gold', 1)} />
        <circle cx={22.5} cy={19} r={3.25} fill={c('gold')} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={12} h={15} fold={4} />
        <Bars
          t={1.5}
          rows={[
            [2.5, 4, 4],
            [2.5, 7, 4],
            [2.5, 10, 3],
          ]}
        />
        <path d="M8.5 10 V15.5 L11 14 L13.5 15.5 V10 Z" fill={c('red')} />
        <circle cx={11} cy={9.5} r={3.5} {...solid('gold', 1)} />
      </>
    ),
  },
  revisions: {
    lg: () => (
      <>
        <Sheet x={9.5} y={1.5} w={21} h={22} />
        <Sheet x={5.5} y={4.5} w={21} h={22} />
        <Sheet x={1.5} y={7.5} w={21} h={23} fold={6} />
        <Delta x={12} y={27} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={4.5} y={0.5} w={11} h={11} />
        <Sheet x={0.5} y={3.5} w={12} h={12} />
        <Delta x={6.5} y={13.5} r={4} />
      </>
    ),
  },
  'save-revision': {
    lg: () => (
      <Disk>
        <Delta x={16} y={27.5} r={6} />
      </Disk>
    ),
    sm: () => (
      <Disk>
        <Delta x={8} y={14.25} r={3.25} />
      </Disk>
    ),
  },
  'collapse-groups': {
    lg: () => (
      <>
        <Groups open={false} />
        <Arrow from={[25.5, 1.5]} to={[25.5, 15]} w={4} head={7} />
        <Arrow from={[25.5, 30.5]} to={[25.5, 17]} w={4} head={7} />
      </>
    ),
    sm: () => (
      <>
        <Groups open={false} />
        <Arrow from={[13, 0.5]} to={[13, 7.25]} w={2} head={4} />
        <Arrow from={[13, 15.5]} to={[13, 8.75]} w={2} head={4} />
      </>
    ),
  },
  'expand-groups': {
    lg: () => (
      <>
        <Groups open />
        <Arrow from={[25.5, 15]} to={[25.5, 1.5]} w={4} head={7} />
        <Arrow from={[25.5, 17]} to={[25.5, 30.5]} w={4} head={7} />
      </>
    ),
    sm: () => (
      <>
        <Groups open />
        <Arrow from={[13, 7.25]} to={[13, 0.5]} w={2} head={4} />
        <Arrow from={[13, 8.75]} to={[13, 15.5]} w={2} head={4} />
      </>
    ),
  },
  'new-view': {
    lg: () => (
      <>
        <R x={1.5} y={3.5} w={11} h={8} r={1} hue="slate" />
        <R x={1.5} y={9.5} w={27} h={19} r={1} hue="paper" tone={1} />
        <path
          d="M10.5 9.5 V3 Q10.5 1.5 12 1.5 H22 Q23.5 1.5 23.5 3 V9.5 H28.5 V14.5 H1.5 V9.5 Z"
          {...solid('blue', 1)}
          stroke={c('blue', 3)}
        />
        <path d="M2 19 H28 M2 23.5 H28 M10.5 15 V28" stroke={c('slate')} strokeLinecap="butt" />
        <Plus x={23} y={23} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={5} h={4} hue="slate" />
        <R x={0.5} y={4.5} w={13} h={9} hue="paper" tone={1} />
        <path
          d="M5.5 4.5 V0.5 H11.5 V4.5 H13.5 V6.5 H0.5 V4.5 Z"
          {...solid('blue', 1)}
          stroke={c('blue', 3)}
        />
        <path d="M1 10 H7 M5 7 V13" stroke={c('slate')} strokeLinecap="butt" />
        <Plus x={11.5} y={11.5} r={4} />
      </>
    ),
  },
  'variants-scenarios': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path d="M11 2 H30 V11 H11 Z" fill={c('blue', 1)} />
        <path d="M2 11 H11 V30 H2 Z" fill={c('gold', 1)} />
        <path d="M21 11 H30 V20.5 H21 Z" fill={c('green')} />
        <path
          d="M11 2 V30 M20.75 2 V30 M2 11 H30 M2 20.75 H30"
          stroke={c('slate', 3)}
          strokeLinecap="butt"
        />
        <Bars
          t={2.5}
          color={c('blue', 3)}
          rows={[
            [13, 6.5, 5.5],
            [23, 6.5, 5],
          ]}
        />
        <Bars
          t={2.5}
          color={c('gold', 3)}
          rows={[
            [4, 16, 5],
            [4, 25.5, 5],
          ]}
        />
        <Stroke hue="slate" tone={3} edge={false} w={2} d="M4.5 4.5 L8.5 8.5 M8.5 4.5 L4.5 8.5" />
        <Bars
          t={2.5}
          color={c('slate')}
          rows={[
            [13, 16, 5.5],
            [13, 25.5, 5.5],
            [23, 25.5, 5],
          ]}
        />
        <path d="M23.25 15.75 l1.75 1.75 l3 -3.5" stroke="#fff" strokeWidth={1.75} />
        <rect x={1.5} y={1.5} width={29} height={29} rx={1.5} stroke={c('paper', 'e')} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path d="M6 1 H15 V5 H6 Z" fill={c('blue')} />
        <path d="M1 6 H5 V15 H1 Z" fill={c('gold')} />
        <path d="M11 6 H15 V10 H11 Z" fill={c('green')} />
        <path d="M10.5 1 V15 M1 10.5 H15" stroke={c('paper', 1)} strokeLinecap="butt" />
        <path d="M6 6 H10 V10 H6 Z M6 11 H10 V15 H6 Z M11 11 H15 V15 H11 Z" fill={c('slate', 1)} />
        <rect x={0.5} y={0.5} width={15} height={15} rx={0.75} stroke={c('paper', 'e')} />
      </>
    ),
  },
  'new-window': {
    lg: () => (
      <>
        <Win x={1.5} y={1.5} w={21} h={18} />
        <Win x={7.5} y={8.5} w={23} h={22} />
        <Plus x={19} y={22.5} r={6} />
      </>
    ),
    sm: () => (
      <>
        <Win x={0.5} y={0.5} w={11} h={9} />
        <Win x={3.5} y={4.5} w={12} h={11} />
        <Plus x={9.5} y={11.5} r={3} />
      </>
    ),
  },
  'close-window': {
    lg: () => (
      <>
        <Win x={1.5} y={2.5} w={29} h={27} />
        <Stroke hue="red" w={4} d="M10.5 13.5 L21.5 24.5 M21.5 13.5 L10.5 24.5" />
      </>
    ),
    sm: () => (
      <>
        <Win x={0.5} y={1.5} w={15} h={13} />
        <Cross x={8} y={9.5} r={2.75} />
      </>
    ),
  },
}
