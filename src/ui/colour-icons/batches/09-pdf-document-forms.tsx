import type { ReactNode } from 'react'
import {
  Arrow,
  Bars,
  c,
  Cursor,
  ghost,
  Grip,
  type Hue,
  type IconDrawings,
  INK,
  Plus,
  R,
  Sheet,
  solid,
  Stroke,
  useSmall,
} from '../kit'

/**
 * PDF Document and Edit form. Pages are white sheets with a folded corner; a form field is one white
 * box with a slate edge, and one bold blue cue says which field it is.
 */

/** A page and the block arrow that turns to it; `end` adds the stop of First and Last. */
function Turn({ dir, end = false }: { dir: -1 | 1; end?: boolean }) {
  const small = useSmall()
  if (small) {
    const at = (x: number) => (dir < 0 ? x : 16 - x)
    return (
      <>
        <Sheet x={dir < 0 ? 5.5 : 0.5} y={0.5} w={10} h={15} fold={4} />
        <Arrow from={[at(end ? 12.5 : 11.5), 9.5]} to={[at(end ? 2 : 0), 9.5]} w={3} head={6.25} />
        {end && <rect x={dir < 0 ? 0 : 14} y={5} width={2} height={9} fill={c('orange')} />}
      </>
    )
  }
  const at = (x: number) => (dir < 0 ? x : 32 - x)
  return (
    <>
      <Sheet x={dir < 0 ? 9.5 : 1.5} y={1.5} w={21} h={29} fold={7} />
      <Arrow from={[at(end ? 25 : 23), 18]} to={[at(end ? 5.5 : 1), 18]} w={6} head={12} />
      {end && (
        <rect
          x={dir < 0 ? 1 : 27.5}
          y={10.5}
          width={3.5}
          height={15}
          {...solid('orange')}
          strokeWidth={0.9}
        />
      )}
    </>
  )
}

/** A form field: every one is this box. */
const Field = (at: { x: number; y: number; w: number; h: number }) => (
  <R {...at} r={useSmall() ? 0.75 : 1.5} hue="slate" fill={c('paper', 1)} />
)
const FIELD_LG = { x: 1.5, y: 6.5, w: 29, h: 19 }
const FIELD_SM = { x: 0.5, y: 3.5, w: 15, h: 9 }

/** A page of a form: text and two empty fields. */
function FormPage() {
  return useSmall() ? (
    <>
      <Sheet x={0.5} y={0.5} w={11} h={15} fold={4} />
      <Bars rows={[[2.5, 3.5, 4]]} />
      <rect x={2.5} y={6.5} width={7} height={2.5} stroke={c('slate', 3)} />
    </>
  ) : (
    <>
      <Sheet x={1.5} y={1.5} w={23} h={29} fold={7} />
      <Bars
        rows={[
          [5, 6, 9],
          [5, 18, 7],
        ]}
      />
      <rect x={5.5} y={9.5} width={15} height={5} stroke={c('slate', 3)} strokeWidth={1.25} />
      <rect x={5.5} y={21.5} width={15} height={5} stroke={c('slate', 3)} strokeWidth={1.25} />
    </>
  )
}

/** A page tinted for an overlay. */
const Tinted = ({
  x,
  y,
  w,
  h,
  f,
  hue,
}: {
  x: number
  y: number
  w: number
  h: number
  f: number
  hue: Hue
}) => (
  <>
    <path
      d={`M${x} ${y} H${x + w - f} L${x + w} ${y + f} V${y + h} H${x} Z`}
      fill={c(hue, 1)}
      stroke={c(hue, 3)}
    />
    <path d={`M${x + w - f} ${y} V${y + f} H${x + w} Z`} fill={c(hue)} stroke={c(hue, 3)} />
  </>
)

/** The I-beam text cursor, `h` tall around (x, y). */
function Beam({ x, y, h }: { x: number; y: number; h: number }) {
  const small = useSmall()
  const s = small ? 1.5 : 3
  return (
    <path
      d={`M${x} ${y - h / 2} V${y + h / 2} M${x - s} ${y - h / 2} h${2 * s} M${x - s} ${y + h / 2} h${2 * s}`}
      stroke={c('blue', 3)}
      strokeWidth={small ? 1.25 : 2.25}
      strokeLinecap="butt"
    />
  )
}

/** Black type drawn as strokes. */
const Type = ({ d, w, color = INK }: { d: string; w: number; color?: string }) => (
  <path d={d} stroke={color} strokeWidth={w} strokeLinecap="butt" strokeLinejoin="miter" />
)
const tri = (x: number, y: number, w: number, h: number) =>
  `M${x - w} ${y} H${x + w} L${x} ${y + h} Z`

const disc = (cx: number, cy: number, r: number, digit: ReactNode) => (
  <>
    <circle cx={cx} cy={cy} r={r} fill={c('blue', 3)} />
    {digit}
  </>
)

/** A blue registration target: a ring and a cross that runs past it. */
function Target({ x, y, r }: { x: number; y: number; r: number }) {
  const small = useSmall()
  const o = r + (small ? 1.5 : 3)
  return (
    <g stroke={c('blue', 3)} strokeWidth={small ? 1.25 : 2} strokeLinecap="butt">
      <circle cx={x} cy={y} r={r} fill={c('blue', 0)} />
      <path d={`M${x - o} ${y} h${2 * o} M${x} ${y - o} v${2 * o}`} />
    </g>
  )
}

export const ICONS: IconDrawings = {
  'page-first': { lg: () => <Turn dir={-1} end />, sm: () => <Turn dir={-1} end /> },
  'page-previous': { lg: () => <Turn dir={-1} />, sm: () => <Turn dir={-1} /> },
  'page-next': { lg: () => <Turn dir={1} />, sm: () => <Turn dir={1} /> },
  'page-last': { lg: () => <Turn dir={1} end />, sm: () => <Turn dir={1} end /> },
  'clip-to-board': {
    lg: () => (
      <>
        <rect x={3.5} y={3.5} width={25} height={27} rx={2} {...solid('wood')} />
        <rect x={6.5} y={7.5} width={19} height={20} {...solid('paper', 1)} />
        <rect x={10.5} y={1.5} width={11} height={6.5} rx={1.5} {...solid('steel')} />
        <path d="M12 3.25 H20" stroke={c('steel', 0)} strokeWidth={1.25} />
        <rect
          x={9.5}
          y={12}
          width={13}
          height={11.5}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="3 2"
          strokeLinecap="butt"
        />
      </>
    ),
    sm: () => (
      <>
        <rect x={1.5} y={1.5} width={13} height={14} rx={1} {...solid('wood')} />
        <rect x={3} y={4} width={10} height={10} fill={c('paper', 1)} />
        <rect
          x={5}
          y={0.5}
          width={6}
          height={3}
          rx={0.5}
          fill={c('steel')}
          stroke={c('steel', 'e')}
        />
        <rect x={4.5} y={6.5} width={7} height={5} fill={c('blue', 1)} stroke={c('blue', 3)} />
      </>
    ),
  },
  compare: {
    lg: () => (
      <>
        <Sheet x={1.5} y={3.5} w={13} h={25} />
        <Sheet x={17.5} y={3.5} w={13} h={25} />
        <Bars
          rows={[
            [4, 7.5, 8],
            [20, 7.5, 8],
            [4, 24.5, 5],
            [20, 24.5, 5],
          ]}
        />
        <rect x={4} y={11.5} width={8} height={9} {...solid('red')} />
        <rect x={20} y={11.5} width={8} height={9} {...solid('green')} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={1.5} w={6} h={13} />
        <Sheet x={9.5} y={1.5} w={6} h={13} />
        <rect x={2} y={5} width={3} height={6} fill={c('red')} />
        <rect x={11} y={5} width={3} height={6} fill={c('green')} />
      </>
    ),
  },
  'compare-previous': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={17} h={22} r={1} hue="slate" />
        <rect x={4} y={9} width={9} height={8} {...solid('red')} />
        <Sheet x={11.5} y={8.5} w={19} h={22} fold={6} />
        <Bars rows={[[14.5, 13, 7]]} />
        <rect x={15.5} y={17.5} width={11} height={9} {...solid('green')} />
        <Arrow from={[31, 4.5]} to={[20.5, 4.5]} head={6} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={9} h={11} hue="slate" />
        <rect x={2} y={4} width={3} height={5} fill={c('red')} />
        <Sheet x={5.5} y={5.5} w={10} h={10} />
        <rect x={8} y={8} width={5} height={5} fill={c('green')} />
        <Arrow from={[16, 2.5]} to={[10, 2.5]} w={2} head={4} />
      </>
    ),
  },
  'align-pages': {
    lg: () => (
      <>
        <rect
          x={5}
          y={4}
          width={19}
          height={24}
          transform="rotate(-13 14 16)"
          {...ghost()}
          strokeWidth={1.5}
        />
        <Sheet x={10.5} y={2.5} w={20} h={27} />
        <Target x={20.5} y={11.5} r={5} />
        <Arrow from={[2, 24]} to={[17.5, 24]} />
      </>
    ),
    sm: () => (
      <>
        <path d="M5 1.5 L0.75 2.75 L3.5 13.5" {...ghost()} />
        <Sheet x={5.5} y={0.5} w={10} h={15} />
        <Target x={10.5} y={5} r={2.5} />
        <Arrow from={[1, 12]} to={[10, 12]} w={2} head={4.5} />
      </>
    ),
  },
  'overlay-pages': {
    lg: () => (
      <>
        <Tinted x={1.5} y={1.5} w={19} h={22} f={6} hue="red" />
        <Tinted x={11.5} y={8.5} w={19} h={22} f={6} hue="green" />
        <rect x={11.5} y={8.5} width={9} height={15} fill={c('core')} />
        <path d="M11.5 23.5 H20.5 V8.5" stroke={c('red', 3)} strokeLinecap="butt" />
        <path d="M11.5 23.5 V8.5 H20.5" stroke={c('green', 3)} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={9} h={11} hue="red" tone={1} stroke={c('red', 3)} />
        <R x={5.5} y={4.5} w={10} h={11} hue="green" tone={1} stroke={c('green', 3)} />
        <rect x={6} y={5} width={3} height={6} fill={c('core')} />
        <path d="M6 11.5 H9.5 V5" stroke={c('red', 3)} strokeLinecap="butt" />
      </>
    ),
  },
  'edit-form': {
    lg: () => (
      <>
        <FormPage />
        <rect
          x={6.5}
          y={17.5}
          width={22}
          height={9}
          {...solid('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <Bars color={c('blue', 3)} rows={[[10, 22, 9]]} />
        <Grip x={6.5} y={17.5} />
        <Grip x={28.5} y={17.5} />
        <Grip x={6.5} y={26.5} />
        <Grip x={28.5} y={26.5} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={11} h={15} fold={4} />
        <Bars rows={[[2.5, 3.5, 4]]} />
        <rect x={3.5} y={7.5} width={11} height={5} fill={c('blue', 1)} stroke={c('blue', 3)} />
        <rect x={2} y={6} width={3} height={3} fill={c('blue', 3)} />
        <rect x={13} y={6} width={3} height={3} fill={c('blue', 3)} />
        <rect x={2} y={11} width={3} height={3} fill={c('blue', 3)} />
        <rect x={13} y={11} width={3} height={3} fill={c('blue', 3)} />
      </>
    ),
  },
  'headers-footers': {
    lg: () => (
      <>
        <Sheet x={4.5} y={1.5} w={23} h={29} />
        <rect x={5} y={2} width={22} height={6} fill={c('blue', 3)} />
        <rect x={5} y={24} width={22} height={6} fill={c('blue', 3)} />
        <Bars
          color="#fff"
          rows={[
            [7.5, 5, 8],
            [18.5, 27, 6],
          ]}
        />
        <Bars
          rows={[
            [8, 12, 16],
            [8, 16, 16],
            [8, 20, 10],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={2.5} y={0.5} w={11} h={15} />
        <rect x={3} y={1} width={10} height={3} fill={c('blue', 3)} />
        <rect x={3} y={12} width={10} height={3} fill={c('blue', 3)} />
        <Bars
          rows={[
            [5, 6.5, 6],
            [5, 9.5, 4],
          ]}
        />
      </>
    ),
  },
  'insert-image-pages': {
    lg: () => (
      <>
        <Sheet x={10.5} y={1.5} w={20} h={24} fold={7} />
        <Sheet x={1.5} y={5.5} w={20} h={25} />
        <rect x={4} y={8} width={15} height={20} fill={c('glass')} />
        <circle cx={14.5} cy={13} r={2.25} fill={c('gold', 1)} />
        <path d="M4 28 V21.5 L9 15.5 L19 27 V28 Z" fill={c('grass', 3)} />
        <path d="M12.5 19.5 L15 17 L19 21 V27 Z" fill={c('grass')} />
        <rect x={4} y={8} width={15} height={20} stroke={c('glass', 'e')} />
        <Plus x={24.5} y={24} r={6.5} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={5.5} y={0.5} w={9} h={11} fold={4} />
        <Sheet x={0.5} y={3.5} w={10} h={12} />
        <rect x={2} y={5} width={7} height={9} fill={c('glass')} />
        <path d="M2 14 V11 L4.5 8 L9 13 V14 Z" fill={c('grass', 3)} />
        <Plus x={12} y={12} r={3.5} />
      </>
    ),
  },
  'page-labels': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={22} h={29} />
        <Bars
          rows={[
            [4.5, 20, 5],
            [4.5, 24, 5],
          ]}
        />
        <rect
          x={12.5}
          y={19.5}
          width={9}
          height={8.5}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="2.5 1.5"
          strokeLinecap="butt"
        />
        <path
          d="M4.5 10.5 L10 4.5 H29.5 Q30.5 4.5 30.5 5.5 V15.5 Q30.5 16.5 29.5 16.5 H10 Z"
          {...solid('blue', 3)}
        />
        <circle cx={10} cy={10.5} r={1.5} fill="#fff" />
        <Type
          color="#fff"
          w={1.75}
          d="M14.5 14 L17.75 7 L21 14 M15.75 11.75 H19.75 M23.5 8.75 L25.75 7.4 V14"
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={11} h={15} />
        <rect x={5.5} y={10.5} width={4} height={3} fill={c('blue', 1)} stroke={c('blue', 3)} />
        <path d="M2 5 L5 2 H16 V8 H5 Z" fill={c('blue', 3)} />
        <Bars color="#fff" t={1.5} rows={[[7, 5, 6.5]]} />
      </>
    ),
  },
  'slip-sheet': {
    lg: () => (
      <>
        <R x={6.5} y={1.5} w={17} h={24} r={1} hue="slate" />
        <R x={12.5} y={5.5} w={18} h={21} r={1} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Sheet x={1.5} y={8.5} w={16} h={22} fold={6} />
        <Bars
          rows={[
            [4.5, 14, 5],
            [4.5, 18.5, 10],
            [4.5, 23, 10],
          ]}
        />
        <Arrow from={[30, 16]} to={[18.5, 16]} w={3.5} head={7} />
      </>
    ),
    sm: () => (
      <>
        <R x={3.5} y={0.5} w={8} h={11} hue="slate" />
        <R x={6.5} y={2.5} w={9} h={11} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Sheet x={0.5} y={4.5} w={7} h={11} />
        <Arrow from={[15, 8]} to={[8.5, 8]} w={2} head={4.25} />
      </>
    ),
  },
  'form-button': {
    lg: () => (
      <>
        <rect x={1.5} y={5.5} width={29} height={18} rx={3} {...solid('blue', 3)} />
        <rect x={2} y={6} width={28} height={14} rx={2.5} fill={c('blue')} />
        <path d="M4.5 7.25 H27.5" stroke={c('blue', 1)} strokeWidth={1.25} />
        <Bars t={2.5} color="#fff" rows={[[7, 13, 10]]} />
        <Cursor x={18} y={13.5} k={1.05} />
      </>
    ),
    sm: () => (
      <>
        <rect x={0.5} y={2.5} width={15} height={9} rx={1.5} {...solid('blue')} />
        <Bars t={1.5} color="#fff" rows={[[3, 7, 5]]} />
        <Cursor x={9} y={6.5} k={0.56} />
      </>
    ),
  },
  'form-checkbox': {
    lg: () => (
      <>
        <Field x={1.5} y={6.5} w={24} h={24} />
        <Stroke hue="blue" tone={3} w={4.5} d="M7 17 L13 23.5 L28 5" />
      </>
    ),
    sm: () => (
      <>
        <Field x={0.5} y={3.5} w={12} h={12} />
        <Stroke hue="blue" tone={3} w={2.25} d="M3.5 9 L6.5 12 L14 2.5" />
      </>
    ),
  },
  'form-date': {
    lg: () => (
      <>
        <Field x={1.5} y={4.5} w={29} h={26} />
        <path d="M2 11.5 V6 Q2 5 3 5 H29 Q30 5 30 6 V11.5 Z" fill={c('red')} />
        <path d="M9 2 V7.5 M23 2 V7.5" stroke={c('slate', 'e')} strokeWidth={3} />
        <path
          d="M6 15 h4 v4 h-4 Z M14 15 h4 v4 h-4 Z M22 15 h4 v4 h-4 Z M6 23 h4 v4 h-4 Z M14 23 h4 v4 h-4 Z"
          fill={c('slate', 2)}
        />
        <rect x={20.5} y={21.5} width={7} height={7} rx={1} fill={c('blue', 3)} />
      </>
    ),
    sm: () => (
      <>
        <Field x={0.5} y={2.5} w={15} h={13} />
        <rect x={1} y={3} width={14} height={3} fill={c('red')} />
        <path
          d="M4.5 1 V4 M11.5 1 V4"
          stroke={c('slate', 'e')}
          strokeWidth={1.5}
          strokeLinecap="butt"
        />
        <path
          d="M3 8 h2 v2 h-2 Z M7 8 h2 v2 h-2 Z M11 8 h2 v2 h-2 Z M3 12 h2 v2 h-2 Z M7 12 h2 v2 h-2 Z"
          fill={c('slate', 2)}
        />
        <rect x={10} y={11} width={4} height={4} fill={c('blue', 3)} />
      </>
    ),
  },
  'form-dropdown': {
    lg: () => (
      <>
        <R x={1.5} y={13.5} w={20} h={16} hue="slate" fill={c('paper', 1)} />
        <rect x={2} y={14} width={19} height={6} fill={c('blue', 1)} />
        <Bars rows={[[5, 24.5, 11]]} />
        <Bars color={c('blue', 3)} rows={[[5, 17, 9]]} />
        <Field x={1.5} y={2.5} w={29} h={11} />
        <Bars t={2.5} rows={[[5, 8, 10]]} />
        <path d="M20 3 H29 Q30 3 30 4 V12 Q30 13 29 13 H20 Z" fill={c('blue', 3)} />
        <path d={tri(25, 6, 3.5, 4)} fill="#fff" />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={8.5} w={10} h={7} hue="slate" fill={c('paper', 1)} />
        <rect x={1} y={9} width={9} height={3} fill={c('blue', 2)} />
        <Bars rows={[[2.5, 13.5, 4]]} />
        <R x={0.5} y={1.5} w={15} h={7} hue="slate" fill={c('paper', 1)} />
        <rect x={8} y={2} width={7} height={6} fill={c('blue', 3)} />
        <path d={tri(11.5, 3.75, 2.25, 2.75)} fill="#fff" />
      </>
    ),
  },
  'form-list-box': {
    lg: () => (
      <>
        <Field x={2.5} y={1.5} w={27} h={29} />
        <rect x={3} y={9} width={20} height={7} fill={c('blue', 3)} />
        <Bars
          rows={[
            [6, 5.5, 12],
            [6, 20, 12],
            [6, 25.5, 8],
          ]}
        />
        <Bars color="#fff" rows={[[6, 12.5, 10]]} />
        <path d="M23 2 H28 Q29 2 29 3 V29 Q29 30 28 30 H23 Z" fill={c('slate', 1)} />
        <rect x={24} y={4} width={4} height={12} rx={1} fill={c('slate', 3)} />
      </>
    ),
    sm: () => (
      <>
        <Field x={0.5} y={0.5} w={15} h={15} />
        <rect x={1} y={5} width={10} height={4} fill={c('blue', 3)} />
        <Bars
          t={1.5}
          rows={[
            [3, 3, 6],
            [3, 11.25, 6],
            [3, 13.75, 4],
          ]}
        />
        <rect x={12} y={2} width={2} height={7} fill={c('slate', 3)} />
      </>
    ),
  },
  'form-number': {
    lg: () => (
      <>
        <Field {...FIELD_LG} />
        <Type
          w={2.5}
          d="M4.75 12.5 L8 10.5 V21.5 M12.25 13.25 C12.5 10.5 18.75 10.25 18.5 13.75 C18.25 16.5 13 18.5 12.5 20.75 H19.5"
        />
        <path d="M22 7 H29 Q30 7 30 8 V24 Q30 25 29 25 H22 Z" fill={c('blue', 1)} />
        <path d={`${tri(26, 14, 3, -4)} ${tri(26, 18, 3, 4)}`} fill={c('blue', 3)} />
      </>
    ),
    sm: () => (
      <>
        <Field x={0.5} y={2.5} w={15} h={11} />
        <Type
          w={1.5}
          d="M1.75 5.75 L3.25 5 V11.5 M5 6.25 C5.25 4.25 8.75 4.25 8.5 6.5 C8.25 8.25 5.5 9 5.25 10.75 H9.25"
        />
        <path d={`${tri(12.5, 7, 2.5, -3)} ${tri(12.5, 9, 2.5, 3)}`} fill={c('blue', 3)} />
      </>
    ),
  },
  'form-radio': {
    lg: () => (
      <>
        <circle
          cx={8.5}
          cy={8.5}
          r={7}
          fill={c('paper', 1)}
          stroke={c('slate', 'e')}
          strokeWidth={1.25}
        />
        <circle cx={8.5} cy={8.5} r={4} fill={c('blue', 3)} />
        <circle
          cx={8.5}
          cy={24}
          r={6.5}
          fill={c('paper', 1)}
          stroke={c('slate', 'e')}
          strokeWidth={1.25}
        />
        <Bars
          t={3}
          rows={[
            [19, 8.5, 11.5],
            [19, 24, 8],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <circle cx={4} cy={4} r={3.5} fill={c('paper', 1)} stroke={c('slate', 'e')} />
        <circle cx={4} cy={4} r={2} fill={c('blue', 3)} />
        <circle cx={4} cy={12} r={3.5} fill={c('paper', 1)} stroke={c('slate', 'e')} />
        <Bars
          t={2}
          rows={[
            [9, 4, 7],
            [9, 12, 5],
          ]}
        />
      </>
    ),
  },
  'form-signature': {
    lg: () => (
      <>
        <Field x={1.5} y={4.5} w={29} h={23} />
        <path d="M5 23.5 H27" stroke={c('slate', 3)} strokeWidth={1.5} strokeLinecap="butt" />
        <path d="M5 15.5 l4 4 M9 15.5 l-4 4" stroke={c('slate', 'e')} strokeWidth={1.5} />
        <path
          d="M12 19.5 C15 15.5 18.5 8.5 16.25 7.75 C14 7.5 14 19 16 19.25 C17.75 19.25 18.5 13 20 13.25 C21.5 13.5 19.5 19 21.5 19 C23.5 19 23.5 16.5 27 16.25"
          stroke={c('blue', 3)}
          strokeWidth={2.25}
        />
      </>
    ),
    sm: () => (
      <>
        <Field x={0.5} y={2.5} w={15} h={11} />
        <Bars rows={[[2.5, 11.5, 11]]} />
        <path
          d="M2.75 9.25 C5 7.5 6.75 4.25 5.5 4.25 C4.25 4.25 4.75 9.25 6.25 9.25 C7.5 9.25 7.5 6.5 8.5 6.5 C9.75 6.5 8.75 9.25 10.25 9.25 C11.5 9.25 11.5 7.75 13 7.75"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
      </>
    ),
  },
  'form-text': {
    lg: () => (
      <>
        <Field {...FIELD_LG} />
        <Type w={3} d="M14.5 10 V22 M9.5 11.5 a4.5 4.5 0 0 0 0 9 a4.5 4.5 0 0 0 0 -9" />
        <Beam x={22.5} y={16} h={27} />
      </>
    ),
    sm: () => (
      <>
        <Field {...FIELD_SM} />
        <Type w={2} d="M7 5 V11 M5 6 a2 2 0 0 0 0 4 a2 2 0 0 0 0 -4" />
        <Beam x={11.5} y={8} h={14} />
      </>
    ),
  },
  'detect-fields': {
    lg: () => (
      <>
        <FormPage />
        <path d="M25.5 25.5 L29 29" stroke={c('wood', 'e')} strokeWidth={5} />
        <path d="M25.5 25.5 L29 29" stroke={c('wood')} strokeWidth={3} />
        <circle
          cx={18.5}
          cy={18.5}
          r={8.75}
          fill={c('glass', 1)}
          stroke={c('device', 3)}
          strokeWidth={2.5}
        />
        <rect
          x={13.5}
          y={15.5}
          width={10}
          height={6}
          fill={c('paper', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={11} h={15} fold={4} />
        <Bars rows={[[2.5, 3.5, 4]]} />
        <path d="M13 13 L15 15" stroke={c('wood')} strokeWidth={2.5} />
        <circle
          cx={9}
          cy={9}
          r={4.75}
          fill={c('glass', 1)}
          stroke={c('device')}
          strokeWidth={1.5}
        />
        <rect x={6.5} y={7.5} width={5} height={3} fill={c('paper', 1)} stroke={c('blue', 3)} />
      </>
    ),
  },
  'form-preview': {
    lg: () => (
      <>
        <FormPage />
        <path
          d="M7.5 21.5 Q19 8 30.5 21.5 Q19 35 7.5 21.5 Z"
          {...solid('paper', 1)}
          stroke={c('slate', 'e')}
          strokeWidth={1.5}
        />
        <circle cx={19} cy={21.5} r={5.25} fill={c('blue')} stroke={c('blue', 'e')} />
        <circle cx={19} cy={21.5} r={2.25} fill={INK} />
        <circle cx={17.25} cy={19.5} r={1.25} fill="#fff" />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={11} h={15} fold={4} />
        <Bars rows={[[2.5, 3.5, 4]]} />
        <path
          d="M3.5 10 Q9.5 3.25 15.5 10 Q9.5 16.75 3.5 10 Z"
          fill={c('paper', 1)}
          stroke={c('slate', 'e')}
        />
        <circle cx={9.5} cy={10} r={2.5} fill={c('blue', 3)} />
      </>
    ),
  },
  'tab-order': {
    lg: () => (
      <>
        {[1.5, 12.5, 23.5].map((y) => (
          <R key={y} x={13.5} y={y} w={17} h={7} r={1} hue="slate" fill={c('paper', 1)} />
        ))}
        <path d="M6 5 V27" stroke={c('blue')} strokeWidth={2} />
        {disc(6, 5, 4.75, <Type color="#fff" w={1.75} d="M4.25 3.7 L6.4 2.25 V8" />)}
        {disc(
          6,
          16,
          4.75,
          <Type
            color="#fff"
            w={1.6}
            d="M3.9 14.9 C4 12.8 8 12.8 7.9 15 C7.8 16.5 4.7 17.3 4.3 18.4 H8.4"
          />,
        )}
        {disc(
          6,
          27,
          4.75,
          <Type
            color="#fff"
            w={1.6}
            d="M3.9 24.5 H7.6 L5.8 26.5 C8.6 26.4 8.4 29.9 5.9 29.9 C4.9 29.9 4.2 29.5 3.7 28.8"
          />,
        )}
      </>
    ),
    sm: () => (
      <>
        <R x={9.5} y={1.5} w={6} h={5} hue="slate" fill={c('paper', 1)} />
        <R x={9.5} y={9.5} w={6} h={5} hue="slate" fill={c('paper', 1)} />
        {disc(4, 4, 4, <Type color="#fff" w={1} d="M4.5 1 V6 M2.5 2.5 H4.5" />)}
        {disc(4, 12, 4, <Type color="#fff" w={1} d="M2 9.5 H5.5 V11.5 H2.5 V13.5 H6" />)}
      </>
    ),
  },
}
