import { Arrow, Bars, c, type IconDrawings, Plus, R, Sheet, solid, Stroke, useSmall } from '../kit'
import { FrontHouse } from './14-sidebar-documents'

/** The File menu: one page and one large verb in its lower corner. */
const page = (
  <>
    <Sheet x={2.5} y={1.5} w={21} h={28} fold={7} />
    <Bars
      rows={[
        [6.5, 7.5, 7],
        [6.5, 12.5, 13],
      ]}
    />
  </>
)
const pageS = (
  <>
    <Sheet x={1.5} y={0.5} w={10} h={14} fold={4} />
    <Bars rows={[[3.5, 5.5, 4]]} />
  </>
)

/** A gear: `n` teeth on a ring, its hole open to the paper behind. */
function Gear({ x, y, r, n }: { x: number; y: number; r: number; n: number }) {
  const small = useSmall()
  const at = (a: number, d: number) =>
    `${(x + d * Math.cos(a)).toFixed(2)} ${(y + d * Math.sin(a)).toFixed(2)}`
  const step = (2 * Math.PI) / n
  const teeth = Array.from({ length: n }, (_, i) => {
    const a = i * step - Math.PI / 2
    return `${at(a - step * 0.3, r * 0.74)} L${at(a - step * 0.2, r)} L${at(a + step * 0.2, r)} L${at(a + step * 0.3, r * 0.74)}`
  })
  return (
    <g>
      <path d={`M${teeth.join(' L')} Z`} {...solid('slate', 3)} />
      <circle
        cx={x}
        cy={y}
        r={r * 0.33}
        fill={c('paper', 1)}
        stroke={small ? undefined : c('slate', 'e')}
      />
    </g>
  )
}

/** A floppy disk, `s` wide and high. */
function Floppy({ x, y, s, tone = 2 }: { x: number; y: number; s: number; tone?: 1 | 2 }) {
  const small = useSmall()
  const cut = small ? 2 : 4
  const at = (f: number) => Math.round(s * f)
  return (
    <g>
      <path
        {...solid('blue', tone === 1 ? 3 : 2)}
        d={`M${x} ${y} H${x + s - cut} L${x + s} ${y + cut} V${y + s} H${x} Z`}
      />
      {small ? (
        <>
          <rect
            x={x + at(0.25)}
            y={y + 0.5}
            width={at(0.5)}
            height={at(0.27)}
            fill={c('steel', 1)}
          />
          <rect
            x={x + at(0.17) + 0.5}
            y={y + at(0.54)}
            width={s - 2 * at(0.17) - 1}
            height={s - at(0.54) - 0.5}
            fill={c('paper', 1)}
          />
        </>
      ) : (
        <>
          <R
            x={x + at(0.25)}
            y={y}
            w={at(0.48)}
            h={at(0.3)}
            hue="steel"
            tone={1}
            stroke={c('blue', 'e')}
          />
          <rect
            x={x + at(0.56)}
            y={y + 2}
            width={at(0.1)}
            height={at(0.3) - 4}
            fill={c('steel', 3)}
          />
          <R
            x={x + at(0.17)}
            y={y + at(0.5)}
            w={s - 2 * at(0.17)}
            h={s - at(0.5)}
            hue="paper"
            tone={1}
            stroke={c('blue', 'e')}
          />
          <Bars
            rows={[
              [x + at(0.28), y + at(0.66), s - 2 * at(0.28)],
              [x + at(0.28), y + at(0.82), at(0.3)],
            ]}
          />
        </>
      )}
    </g>
  )
}

export const ICONS: IconDrawings = {
  'file-new': {
    lg: () => (
      <>
        {page}
        <Plus x={22.75} y={22.75} r={7.75} />
      </>
    ),
    sm: () => (
      <>
        {pageS}
        <Plus x={11.25} y={11.25} r={4.25} />
      </>
    ),
  },
  'file-explorer': {
    lg: () => (
      <>
        <path
          {...solid('gold', 3)}
          d="M1.5 22 V5 Q1.5 3.5 3 3.5 H11.5 L14.5 6.5 H27 Q28.5 6.5 28.5 8 V22 Z"
        />
        <R x={1.5} y={10.5} w={28} h={15} r={1.5} hue="gold" tone={1} />
        <path d="M3 12 H28" stroke={c('gold', 0)} strokeWidth={1.25} />
        <Stroke hue="device" w={3.25} d="M24.5 24.5 L28.75 28.75" />
        <circle
          cx={19.5}
          cy={19.5}
          r={6.5}
          fill={c('glass', 1)}
          stroke={c('device', 'e')}
          strokeWidth={3.5}
        />
        <circle cx={19.5} cy={19.5} r={6.5} stroke={c('device', 1)} strokeWidth={1.75} />
        <path d="M15.75 18.75 A4 4 0 0 1 18.75 15.75" stroke={c('glass', 0)} strokeWidth={1.5} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('gold', 3)} d="M0.5 10 V1.5 H5 L6.5 3 H13.5 V10 Z" />
        <rect x={0.5} y={4.5} width={14} height={8} rx={0.75} {...solid('gold', 1)} />
        <path d="M12 12 L14.75 14.75" stroke={c('device', 'e')} strokeWidth={2} />
        <circle
          cx={9.5}
          cy={9.5}
          r={3.25}
          fill={c('glass', 1)}
          stroke={c('device', 3)}
          strokeWidth={1.5}
        />
      </>
    ),
  },
  'file-save': {
    lg: () => <Floppy x={2.5} y={2.5} s={27} />,
    sm: () => <Floppy x={1.5} y={1.5} s={13} />,
  },
  'file-save-as': {
    lg: () => (
      <>
        <Floppy x={9.5} y={1.5} s={21} tone={1} />
        <Floppy x={1.5} y={9.5} s={21} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('blue', 3)} d="M4.5 0.5 H13.5 L15.5 2.5 V11.5 H4.5 Z" />
        <rect x={7} y={1} width={5} height={2} fill={c('steel', 1)} />
        <Floppy x={0.5} y={4.5} s={11} />
      </>
    ),
  },
  'file-import': {
    lg: () => (
      <>
        <Sheet x={9.5} y={1.5} w={20} h={29} fold={7} />
        <Bars
          rows={[
            [13.5, 7.5, 6],
            [13.5, 26, 12],
          ]}
        />
        <Arrow from={[1.5, 17]} to={[22, 17]} w={4.5} head={9} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={4.5} y={0.5} w={10} h={15} fold={4} />
        <Arrow from={[0.5, 9]} to={[11.5, 9]} w={2.5} head={4.75} />
      </>
    ),
  },
  'file-export': {
    lg: () => (
      <>
        <Sheet x={2.5} y={1.5} w={20} h={29} fold={7} />
        <Bars
          rows={[
            [6.5, 7.5, 6],
            [6.5, 26, 12],
          ]}
        />
        <Arrow from={[10, 17]} to={[30.75, 17]} w={4.5} head={9} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={10} h={15} fold={4} />
        <Arrow from={[4.5, 9]} to={[15.75, 9]} w={2.5} head={4.75} />
      </>
    ),
  },
  'file-document': {
    lg: () => (
      <>
        {page}
        <Gear x={21.75} y={21.75} r={8.75} n={8} />
      </>
    ),
    sm: () => (
      <>
        {pageS}
        <Gear x={10.75} y={10.75} r={4.75} n={6} />
      </>
    ),
  },
  'file-close': {
    lg: () => (
      <>
        {page}
        <Stroke hue="red" w={4} d="M17.5 17.5 L28 28 M28 17.5 L17.5 28" />
      </>
    ),
    sm: () => (
      <>
        {pageS}
        <Stroke hue="red" w={2.25} d="M8 8 L14.25 14.25 M14.25 8 L8 14.25" />
      </>
    ),
  },
  home: {
    lg: () => (
      <>
        <R x={22.5} y={3.5} w={4} h={9} hue="brick" />
        <FrontHouse cx={16} y={1.5} w={29} h={29} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('plaster')} d="M3.5 7.5 H12.5 V14.5 H3.5 Z" />
        <rect x={6.5} y={10} width={3} height={4.5} fill={c('wood', 3)} />
        <path {...solid('roof')} d="M8 1.25 L15.25 8.5 H0.75 Z" />
      </>
    ),
  },
  'workspace-person': {
    lg: () => (
      <>
        <path
          {...solid('blue')}
          d="M3.5 30.5 V27 Q3.5 18.5 12 18.5 H20 Q28.5 18.5 28.5 27 V30.5 Z"
        />
        <circle cx={16} cy={9} r={7.5} {...solid('blue', 1)} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('blue')} d="M1.5 15.5 V14 Q1.5 9.5 6 9.5 H10 Q14.5 9.5 14.5 14 V15.5 Z" />
        <circle cx={8} cy={4.5} r={4} {...solid('blue', 1)} />
      </>
    ),
  },
  'layout-template': {
    lg: () => (
      <>
        <R x={1.5} y={2.5} w={29} h={10} r={1} hue="blue" />
        <R x={1.5} y={15.5} w={13} h={14} r={1} hue="blue" tone={1} />
        <R x={17.5} y={15.5} w={13} h={5.5} r={1} hue="slate" tone={1} />
        <R x={17.5} y={24} w={13} h={5.5} r={1} hue="slate" tone={1} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={15} h={4} hue="blue" />
        <R x={0.5} y={7.5} w={6} h={7} hue="blue" tone={1} />
        <R x={8.5} y={7.5} w={7} h={2.5} hue="slate" tone={1} />
        <R x={8.5} y={12} w={7} h={2.5} hue="slate" tone={1} />
      </>
    ),
  },
  'move-to-workspace': {
    lg: () => (
      <>
        <R x={15.5} y={1.5} w={14} h={13} r={2} hue="blue" />
        <circle cx={22.5} cy={5.75} r={2.5} fill={c('paper', 0)} />
        <path d="M18 13 Q18 9.25 21 9.25 H24 Q27 9.25 27 13 Z" fill={c('paper', 0)} />
        <Sheet x={1.5} y={11.5} w={14} h={19} fold={5} />
        <path
          {...solid('orange')}
          strokeWidth={0.9}
          d="M9.5 24.5 H20.75 V22.5 H17.25 L22.5 16.5 L27.75 22.5 H24.25 V28 H9.5 Z"
        />
      </>
    ),
    sm: () => (
      <>
        <R x={7.5} y={0.5} w={7} h={7} r={0.75} hue="blue" />
        <circle cx={11} cy={2.9} r={1.35} fill={c('paper', 0)} />
        <path d="M8.75 6.75 Q8.75 4.75 11 4.75 Q13.25 4.75 13.25 6.75 Z" fill={c('paper', 0)} />
        <Sheet x={0.5} y={5.5} w={7} h={10} fold={3} />
        <path d="M4 12.5 H10 V12 H7.75 L11 8.5 L14.25 12 H12 V14.5 H4 Z" fill={c('orange')} />
      </>
    ),
  },
}
