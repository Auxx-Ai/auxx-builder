import type { ReactNode } from 'react'
import {
  ArcArrow,
  Arrow,
  Bars,
  c,
  Grip,
  type IconDrawings,
  INK,
  R,
  Sheet,
  solid,
  useSmall,
} from '../kit'

/**
 * PDF Markup. Red is what the tool draws on the page; the page itself shows only where the command
 * is about it. The three text markups treat one line of type ("ab") three ways.
 */

/** A revision cloud around a rectangle: `nx` outward arcs along the long sides, `ny` on the short. */
function cloud(x: number, y: number, w: number, h: number, nx: number, ny: number) {
  const [dx, dy] = [w / nx, h / ny]
  const arc = (ex: number, ey: number) => {
    const r = Math.hypot(ex, ey) * 0.54
    return `a${r} ${r} 0 0 1 ${ex} ${ey}`
  }
  return [
    `M${x} ${y}`,
    ...Array.from({ length: nx }, () => arc(dx, 0)),
    ...Array.from({ length: ny }, () => arc(0, dy)),
    ...Array.from({ length: nx }, () => arc(-dx, 0)),
    ...Array.from({ length: ny }, () => arc(0, -dy)),
    'Z',
  ].join(' ')
}

/** A line of type: "ab" as bowls and stems. Large: x 1.5 to 30.5, y 3.5 to 23.25. Small: 1 to 15, 2 to 12. */
function Ab({ dy = 0, color = c('slate', 3) }: { dy?: number; color?: string }) {
  const small = useSmall()
  return (
    <path
      transform={dy ? `translate(0 ${dy})` : undefined}
      stroke={color}
      strokeWidth={small ? 2 : 3.5}
      strokeLinecap="butt"
      d={
        small
          ? 'M6 6 V12 M10 2 V12 M4 7 a2 2 0 0 0 0 4 a2 2 0 0 0 0 -4 M12 7 a2 2 0 0 0 0 4 a2 2 0 0 0 0 -4'
          : 'M13.25 9.75 V23.25 M18.75 3.5 V23.25 M8.25 11.5 a5 5 0 0 0 0 10 a5 5 0 0 0 0 -10 M23.75 11.5 a5 5 0 0 0 0 10 a5 5 0 0 0 0 -10'
      }
    />
  )
}

/** A photo: sky, sun and hills. The hills fill the lower part of the frame. */
function Photo({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const small = useSmall()
  const at = (u: number, v: number) => `${x + u * w} ${y + v * h}`
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={c('glass')} />
      <circle cx={x + w * 0.73} cy={y + h * 0.29} r={h * 0.15} fill={c('gold', 1)} />
      <path
        d={`M${at(0.42, 1)} L${at(0.74, 0.52)} L${at(1, 0.84)} L${at(1, 1)} Z`}
        fill={c('grass')}
      />
      <path
        d={`M${at(0, 1)} L${at(0, 0.8)} L${at(0.34, 0.34)} L${at(0.82, 1)} Z`}
        fill={c('grass', 3)}
      />
      {!small && <rect x={x} y={y} width={w} height={h} stroke={c('glass', 'e')} />}
    </g>
  )
}

/** Something drawn along a pen's axis, its tip at (x, y) and its body to the upper right. */
const Tilt = ({
  x,
  y,
  a = 45,
  children,
}: {
  x: number
  y: number
  a?: number
  children: ReactNode
}) => <g transform={`translate(${x} ${y}) rotate(${a})`}>{children}</g>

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

/** One link of the chain along x, its bar's middle line from `x` to `x + 19.5`. */
function Link({ x, hue }: { x: number; hue: 'slate' | 'blue' }) {
  const d = `M${x + 5} -5 H${x + 14.5} a5 5 0 0 1 0 10 H${x + 5} a5 5 0 0 1 0 -10 Z`
  return (
    <g>
      <path d={d} stroke={c(hue, 'e')} strokeWidth={5.5} />
      <path d={d} stroke={c(hue)} strokeWidth={3.5} />
    </g>
  )
}

export const ICONS: IconDrawings = {
  cloud: {
    lg: () => (
      <path d={cloud(4, 5, 24, 22, 4, 4)} fill={c('red', 0)} stroke={c('red')} strokeWidth={2.25} />
    ),
    sm: () => (
      <path
        d={cloud(2.25, 2.75, 11.5, 10.5, 3, 3)}
        fill={c('red', 0)}
        stroke={c('red')}
        strokeWidth={1.5}
      />
    ),
  },
  arrow: {
    lg: () => <Arrow from={[3, 29]} to={[29.5, 2.5]} hue="red" w={3.5} head={13} />,
    sm: () => <Arrow from={[1.5, 14.5]} to={[15, 1]} hue="red" w={2} head={7} />,
  },
  pen: {
    lg: () => (
      <>
        <path
          d="M11 21 C5 22 0.5 26 3 28.5 C6 31 9.5 25.5 13 27 C15.5 28.5 18 30 22.5 27.5"
          stroke={c('red')}
          strokeWidth={2.25}
        />
        <Tilt x={10} y={22}>
          <path d="M0 0 L-4 -8 H4 Z" {...solid('wood', 1)} />
          <path d="M0 0 L-1.5 -3 H1.5 Z" fill={c('red', 3)} stroke={c('red', 'e')} />
          <path d="M-4 -8 H4 V-24 Q4 -25 3 -25 H-3 Q-4 -25 -4 -24 Z" {...solid('red')} />
          <path d="M-1.75 -9.5 V-20" stroke={c('red', 1)} strokeWidth={1.75} strokeLinecap="butt" />
          <path d="M-4 -21 H4" stroke={c('red', 'e')} />
        </Tilt>
      </>
    ),
    sm: () => (
      <>
        <path
          d="M5 11 C1 11.5 0 14.5 2.5 14.5 C5 14.5 6 12.5 10 14"
          stroke={c('red')}
          strokeWidth={1.5}
        />
        <Tilt x={4.5} y={11.5}>
          <path d="M0 0 L-2 -4 H2 Z" fill={c('wood')} />
          <path d="M-2 -4 H2 V-13.5 H-2 Z" {...solid('red')} strokeWidth={0.75} />
        </Tilt>
      </>
    ),
  },
  'highlighter-pen': {
    lg: () => (
      <>
        <rect
          x={1.5}
          y={23}
          width={21}
          height={7.5}
          rx={0.5}
          fill={c('core', 1)}
          stroke={c('core')}
        />
        <Tilt x={10.5} y={24}>
          <path d="M-2.5 0.5 V-5 H2.5 V-2.5 Z" {...solid('core', 3)} />
          <path d="M-2.5 -5 L-5.5 -10 H5.5 L2.5 -5 Z" {...solid('device', 3)} />
          <path
            d="M-5.5 -10 H5.5 V-21.75 Q5.5 -23 4.25 -23 H-4.25 Q-5.5 -23 -5.5 -21.75 Z"
            {...solid('core')}
          />
          <path d="M-2.5 -11.5 V-21" stroke={c('core', 0)} strokeWidth={2} strokeLinecap="butt" />
        </Tilt>
      </>
    ),
    sm: () => (
      <>
        <rect x={0.5} y={12} width={11} height={3.5} fill={c('core')} />
        <Tilt x={5} y={12}>
          <path d="M-1.25 0 V-3 H1.25 V-1 Z" fill={c('core', 3)} />
          <path d="M-1.5 -2 L-3 -5 H3 L1.5 -2 Z" fill={c('device', 3)} />
          <path d="M-3 -5 H3 V-11.25 H-3 Z" {...solid('core', 1)} strokeWidth={0.9} />
        </Tilt>
      </>
    ),
  },
  callout: {
    lg: () => (
      <>
        <Arrow from={[14, 15]} to={[2, 30]} hue="red" w={2.25} head={9} />
        <R
          x={7.5}
          y={2.5}
          w={23}
          h={15}
          r={1}
          hue="paper"
          tone={1}
          stroke={c('red')}
          strokeWidth={2.25}
        />
        <Bars
          t={2.5}
          rows={[
            [11, 7.5, 16],
            [11, 12.5, 10],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Arrow from={[7, 8]} to={[0.75, 15.25]} hue="red" w={1.5} head={4.5} />
        <R
          x={3.75}
          y={1.25}
          w={11.5}
          h={8}
          hue="paper"
          tone={1}
          stroke={c('red')}
          strokeWidth={1.5}
        />
        <Bars
          rows={[
            [6, 4, 7],
            [6, 6.5, 4],
          ]}
        />
      </>
    ),
  },
  note: {
    lg: () => (
      <>
        <path {...solid('gold', 1)} d="M1.5 1.5 H30.5 V21.5 L21.5 30.5 H1.5 Z" />
        <rect x={2} y={2} width={28} height={5} fill={c('gold')} />
        <Bars
          t={2.25}
          color={c('gold', 3)}
          rows={[
            [6, 12.5, 20],
            [6, 17.5, 20],
            [6, 22.5, 11],
          ]}
        />
        <path {...solid('gold', 3)} d="M21.5 30.5 V21.5 H30.5 Z" />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('gold', 1)} d="M0.5 0.5 H15.5 V10.5 L10.5 15.5 H0.5 Z" />
        <rect x={1} y={1} width={14} height={2} fill={c('gold')} />
        <Bars
          color={c('gold', 3)}
          rows={[
            [3, 6.5, 10],
            [3, 9.5, 5],
          ]}
        />
        <path {...solid('gold', 3)} d="M10.5 15.5 V10.5 H15.5 Z" />
      </>
    ),
  },
  'text-box': {
    lg: () => (
      <>
        <R
          x={2.5}
          y={4.5}
          w={27}
          h={23}
          r={1}
          hue="paper"
          tone={1}
          stroke={c('red')}
          strokeWidth={2.25}
        />
        <path
          d="M8 13 V9 H24 V13 H21.5 V12 H18 V22 H20 V24.5 H12 V22 H14 V12 H10.5 V13 Z"
          fill={INK}
        />
      </>
    ),
    sm: () => (
      <>
        <R
          x={1.25}
          y={2.25}
          w={13.5}
          h={11.5}
          hue="paper"
          tone={1}
          stroke={c('red')}
          strokeWidth={1.5}
        />
        <path d="M4 4 H12 V6 H9 V12 H7 V6 H4 Z" fill={INK} />
      </>
    ),
  },
  strikeout: {
    lg: () => (
      <>
        <Ab dy={2.5} />
        <rect x={0} y={17.5} width={32} height={3} fill={c('red')} />
      </>
    ),
    sm: () => (
      <>
        <Ab dy={1} />
        <rect x={0} y={9} width={16} height={1.25} fill={c('red')} />
      </>
    ),
  },
  'text-highlight': {
    lg: () => (
      <>
        <rect x={0.5} y={3} width={31} height={26} rx={1} fill={c('core', 1)} stroke={c('core')} />
        <Ab dy={2.5} color={c('device', 'e')} />
      </>
    ),
    sm: () => (
      <>
        <rect x={0} y={1} width={16} height={14} fill={c('core', 1)} />
        <Ab dy={1} color={c('device', 'e')} />
      </>
    ),
  },
  underline: {
    lg: () => (
      <>
        <Ab dy={-1.5} />
        <rect x={0.5} y={25.5} width={31} height={4} rx={0.5} {...solid('red')} />
      </>
    ),
    sm: () => (
      <>
        <Ab dy={-1} />
        <rect x={0} y={13} width={16} height={2} fill={c('red')} />
      </>
    ),
  },
  hyperlink: {
    lg: () => (
      <g transform="translate(16 16) rotate(-45) scale(0.93)">
        <Link x={-17} hue="slate" />
        <Link x={-2.5} hue="blue" />
        <path
          d="M-6 5 H-2.5 A5 5 0 0 0 2.5 0"
          stroke={c('slate', 'e')}
          strokeWidth={5.5}
          strokeLinecap="butt"
        />
        <path
          d="M-6.5 5 H-2.5 A5 5 0 0 0 2.5 -0.4"
          stroke={c('slate')}
          strokeWidth={3.5}
          strokeLinecap="butt"
        />
      </g>
    ),
    sm: () => (
      <g transform="translate(8 8) rotate(-45)" strokeWidth={2}>
        <rect x={-8.5} y={-2.75} width={9.5} height={5.5} rx={2.75} stroke={c('slate', 3)} />
        <rect x={-1} y={-2.75} width={9.5} height={5.5} rx={2.75} stroke={c('blue', 3)} />
        <path
          d="M-2.5 2.75 H-1.75 A2.75 2.75 0 0 0 1 0"
          stroke={c('slate', 3)}
          strokeLinecap="butt"
        />
      </g>
    ),
  },
  signature: {
    lg: () => (
      <>
        <path d="M1.5 28 H30.5" stroke={c('slate', 3)} strokeWidth={2.25} strokeLinecap="butt" />
        <path
          d="M2.5 23 C7 17 13 5 9.5 3.5 C6 2.5 5.5 22 8 22.5 C10.5 22.5 12.5 11.5 15 12 C17 12.5 13.5 21.5 16 21.5 C18.5 21.5 19 13.5 21.5 14 C23.5 14.5 20.5 21 23.5 21 C26 21 27 18 30 17.5"
          stroke={c('blue', 3)}
          strokeWidth={2.75}
        />
      </>
    ),
    sm: () => (
      <>
        <path d="M0.5 14.5 H15.5" stroke={c('slate', 3)} strokeLinecap="butt" />
        <path
          d="M1.25 11.5 C4 8 6 1.75 4.25 1.5 C2.5 1.5 3 11 4.5 11 C6 11 6.25 6 7.5 6 C9 6.25 7.5 11 9.25 11 C11 11 11 8.25 14.75 8.5"
          stroke={c('blue', 3)}
          strokeWidth={1.75}
        />
      </>
    ),
  },
  snapshot: {
    lg: () => (
      <>
        <Photo x={6.5} y={6.5} w={19} h={19} />
        <path
          d="M2.5 9 V2.5 H9 M23 2.5 H29.5 V9 M29.5 23 V29.5 H23 M9 29.5 H2.5 V23"
          stroke={c('blue', 3)}
          strokeWidth={3}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
      </>
    ),
    sm: () => (
      <>
        <Photo x={3} y={3} w={10} h={10} />
        <path
          d="M1 5 V1 H5 M11 1 H15 V5 M15 11 V15 H11 M5 15 H1 V11"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
      </>
    ),
  },
  image: {
    lg: () => (
      <>
        <R x={1.5} y={3.5} w={29} h={25} r={1} hue="paper" tone={1} />
        <Photo x={4.5} y={6.5} w={23} h={19} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={15} h={13} hue="paper" tone={1} />
        <Photo x={2} y={3} w={12} h={10} />
      </>
    ),
  },
  'image-camera': {
    lg: () => (
      <>
        <rect x={22.5} y={5} width={6} height={5} rx={1} {...solid('red')} />
        <path {...solid('device', 3)} d="M9 9 L11.5 3.5 H19.5 L22 9 Z" />
        <rect x={1.5} y={8.5} width={29} height={20} rx={2.5} {...solid('device')} />
        <path d="M2 13 V11 Q2 9 4 9 H28 Q30 9 30 11 V13 Z" fill={c('device', 1)} />
        <circle cx={15.5} cy={19} r={8} {...solid('device', 3)} />
        <circle cx={15.5} cy={19} r={5.25} {...solid('glass', 2)} />
        <path d="M12.75 18.5 A3 3 0 0 1 15.25 16" stroke={c('glass', 0)} strokeWidth={1.75} />
      </>
    ),
    sm: () => (
      <>
        <rect x={11} y={1.5} width={3} height={3} fill={c('red')} />
        <path d="M4 4.5 L5.5 1.5 H9 L10.5 4.5 Z" fill={c('device', 3)} />
        <rect x={0.5} y={3.5} width={15} height={11} rx={1.25} {...solid('device')} />
        <circle cx={7.75} cy={9} r={4} fill={c('device', 'e')} />
        <circle cx={7.75} cy={9} r={2.5} fill={c('glass')} />
      </>
    ),
  },
  'image-from-pdf': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={21} h={27} fold={7} />
        <rect x={2} y={6} width={13} height={6} fill={c('red')} />
        <R x={8.5} y={14.5} w={22} h={16} r={1} hue="paper" tone={1} />
        <Photo x={10.5} y={16.5} w={18} h={12} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={10} h={13} fold={4} />
        <rect x={1} y={3} width={5} height={2.5} fill={c('red')} />
        <R x={4.5} y={7.5} w={11} h={8} hue="paper" tone={1} />
        <Photo x={5} y={8} w={10} h={7} />
      </>
    ),
  },
  stamp: {
    lg: () => (
      <>
        <path {...solid('wood', 3)} d="M13.5 9 H18.5 L20 15 H12 Z" />
        <circle cx={16} cy={6} r={4.75} {...solid('wood')} />
        <path d="M13.5 5.5 A2.75 2.75 0 0 1 15.75 3.4" stroke={c('wood', 0)} strokeWidth={1.5} />
        <rect x={4.5} y={13.5} width={23} height={6} rx={1} {...solid('wood')} />
        <path d="M5.5 15 H26.5" stroke={c('wood', 1)} strokeWidth={1.5} />
        <rect x={5.5} y={19.5} width={21} height={3} {...solid('red', 3)} />
        <rect
          x={1.5}
          y={25.5}
          width={29}
          height={5}
          rx={1}
          {...solid('red', 1)}
          stroke={c('red')}
          strokeWidth={1.5}
        />
        <path d="M7 28 H25" stroke={c('red')} strokeWidth={1.5} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <rect x={7} y={4} width={2} height={4} fill={c('wood', 3)} />
        <circle cx={8} cy={3} r={2.5} fill={c('wood')} stroke={c('wood', 'e')} strokeWidth={0.75} />
        <rect x={2.5} y={6.5} width={11} height={3.5} {...solid('wood')} />
        <rect x={3} y={10} width={10} height={1.5} fill={c('red', 3)} />
        <rect x={0} y={13} width={16} height={2.5} fill={c('red')} />
      </>
    ),
  },
  'stamp-file': {
    lg: () => (
      <>
        <Sheet x={4.5} y={1.5} w={23} h={29} fold={7} />
        <Bars
          rows={[
            [8, 7, 10],
            [8, 26, 15],
          ]}
        />
        <g transform="rotate(-14 16 16.5)">
          <rect
            x={2}
            y={11}
            width={28}
            height={11}
            rx={1.5}
            fill={c('red', 0)}
            stroke={c('red')}
            strokeWidth={2.25}
          />
          <path d="M7 16.5 H25" stroke={c('red')} strokeWidth={3} strokeLinecap="butt" />
        </g>
      </>
    ),
    sm: () => (
      <>
        <Sheet x={2.5} y={0.5} w={11} h={15} fold={4} />
        <g transform="rotate(-14 8 8.5)">
          <rect
            x={1}
            y={5.75}
            width={14}
            height={5.5}
            fill={c('red', 0)}
            stroke={c('red')}
            strokeWidth={1.5}
          />
          <path d="M4 8.5 H12" stroke={c('red')} strokeWidth={1.25} strokeLinecap="butt" />
        </g>
      </>
    ),
  },
  'paint-bucket': {
    lg: () => (
      <>
        <g transform="translate(19 17) rotate(-40)">
          <path d="M-9.5 -8 C-9 -20 9 -20 9.5 -8" stroke={c('slate', 3)} strokeWidth={1.75} />
          <path {...solid('steel')} d="M-9.5 -8 L-7.5 9 A7.5 2.75 0 0 0 7.5 9 L9.5 -8 Z" />
          <path d="M2 -4 L2.5 11.3 A7.5 2.75 0 0 0 7 9 L9 -7 Z" fill={c('steel', 3)} />
          <path stroke={c('steel', 'e')} d="M-9.5 -8 L-7.5 9 A7.5 2.75 0 0 0 7.5 9 L9.5 -8" />
          <ellipse cx={0} cy={-8} rx={9.5} ry={3.75} {...solid('steel', 1)} />
          <ellipse cx={-0.8} cy={-7.4} rx={7.4} ry={2.6} fill={c('red')} />
        </g>
        <path
          {...solid('red')}
          d="M10.5 11.5 C5 13 2 16.5 2 22 V27.5 A2.75 2.75 0 0 0 7.5 27.5 V21.5 C7.5 19 9 17.5 11 15.5 Z"
        />
      </>
    ),
    sm: () => (
      <>
        <g transform="translate(9.5 8.5) rotate(-40)">
          <path d="M-4.5 -4 C-4 -9 4 -9 4.5 -4" stroke={c('slate', 3)} strokeWidth={1.25} />
          <path {...solid('steel')} d="M-4.75 -4 L-3.75 5.5 H3.75 L4.75 -4 Z" />
          <ellipse cx={0} cy={-4} rx={4.75} ry={1.9} {...solid('red')} stroke={c('steel', 'e')} />
        </g>
        <path
          fill={c('red')}
          d="M5 6.5 C2 7 1 9 1 11 V13.75 A1.5 1.5 0 0 0 4 13.75 V11 C4 9.5 5 8.5 6 8 Z"
        />
      </>
    ),
  },
  'make-type': {
    lg: () => (
      <>
        <R x={3.5} y={3.5} w={12} h={9} hue="red" tone={0} stroke={c('red')} strokeWidth={2} />
        {[
          [3.5, 3.5],
          [15.5, 3.5],
          [15.5, 12.5],
          [3.5, 12.5],
        ].map(([x, y]) => (
          <Grip key={`${x}-${y}`} x={x!} y={y!} r={2} />
        ))}
        <ArcArrow cx={19.5} cy={12} r={7.5} a0={-90} a1={26} head={6.5} />
        <R x={9.5} y={17.5} w={21} h={13} r={1} hue="paper" tone={1} />
        <rect x={10} y={18} width={20} height={4} fill={c('blue', 3)} />
        <rect
          x={12.75}
          y={24}
          width={5.5}
          height={4}
          fill={c('red', 0)}
          stroke={c('red')}
          strokeWidth={1.5}
        />
        <Bars rows={[[21, 26, 6.5]]} />
      </>
    ),
    sm: () => (
      <>
        <rect x={0.5} y={0.5} width={7} height={6} fill={c('blue', 0)} stroke={c('blue', 3)} />
        <rect x={2} y={2} width={4} height={3} fill={c('red')} />
        <Arrow from={[12, 0.5]} to={[12, 6.5]} />
        <R x={5.5} y={8.5} w={10} h={7} hue="paper" tone={1} />
        <rect x={6} y={9} width={9} height={2} fill={c('blue', 3)} />
        <rect x={7} y={12} width={3} height={2} fill={c('red')} />
        <Bars rows={[[11, 13, 3]]} />
      </>
    ),
  },
  'markup-types': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={1.5} hue="paper" tone={1} />
        <path d="M2 7.5 V3 Q2 2 3 2 H29 Q30 2 30 3 V7.5 Z" fill={c('blue', 3)} />
        <path
          d={cloud(5, 11, 7, 3.5, 3, 2)}
          fill={c('red', 0)}
          stroke={c('red')}
          strokeWidth={1.25}
        />
        <Arrow from={[4.5, 19.5]} to={[13, 19.5]} hue="red" w={2} head={5} />
        <rect x={4.5} y={24} width={8} height={4} fill={c('core', 1)} stroke={c('core', 3)} />
        <Bars
          t={2.25}
          rows={[
            [16, 12.75, 11],
            [16, 19.5, 11],
            [16, 26, 8],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} hue="paper" tone={1} />
        <rect x={1} y={1} width={14} height={2.5} fill={c('blue', 3)} />
        <rect x={2.5} y={5} width={4} height={3.5} fill={c('red')} />
        <rect x={2.5} y={10} width={4} height={3.5} fill={c('core')} />
        <Bars
          t={1.5}
          rows={[
            [8, 6.75, 5.5],
            [8, 11.75, 5.5],
          ]}
        />
      </>
    ),
  },
  'guide-line': {
    lg: () => (
      <>
        <Sheet x={4.5} y={1.5} w={23} h={29} fold={7} />
        <Bars
          rows={[
            [8, 7, 9],
            [8, 11, 14],
            [8, 21.5, 14],
            [8, 25.5, 10],
          ]}
        />
        <path
          d="M0.5 16.25 H31.5"
          stroke={c('blue', 3)}
          strokeWidth={2.25}
          strokeDasharray="6 2 2 2"
          strokeLinecap="butt"
        />
        <Grip x={16} y={16.25} r={2.75} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={2.5} y={0.5} w={11} h={15} fold={4} />
        <path
          d="M0 9 H16"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="4 1.5"
          strokeLinecap="butt"
        />
        <rect x={6} y={7} width={4} height={4} fill={c('blue', 3)} />
      </>
    ),
  },
  'flip-orientation': {
    lg: () => (
      <>
        <path
          d="M1.5 22 H30.5"
          stroke={c('slate', 3)}
          strokeWidth={2}
          strokeDasharray="3 2.5"
          strokeLinecap="butt"
        />
        <path
          d="M10 1.5 V30.5"
          stroke={c('blue', 3)}
          strokeWidth={3}
          strokeDasharray="7 2 2 2"
          strokeLinecap="butt"
        />
        <Grip x={10} y={22} r={3} />
        <ArcArrow cx={10} cy={22} r={15} a0={-8} a1={-78} w={3.5} head={8} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M0 11 H16"
          stroke={c('slate', 3)}
          strokeWidth={1.25}
          strokeDasharray="2 1.5"
          strokeLinecap="butt"
        />
        <path d="M4 0 V16" stroke={c('blue', 3)} strokeWidth={2} />
        <rect x={2} y={9} width={4} height={4} fill={c('blue', 3)} />
        <ArcArrow cx={4} cy={11} r={8} a0={-10} a1={-76} head={4.5} />
      </>
    ),
  },
  'edit-text': {
    lg: () => (
      <>
        <rect x={0.5} y={6} width={23} height={22} rx={1} fill={c('blue', 1)} />
        <path
          d="M17 9 V26 M10.5 11.5 a6 6 0 0 0 0 12.25 a6 6 0 0 0 0 -12.25"
          stroke={c('device', 'e')}
          strokeWidth={4}
          strokeLinecap="butt"
        />
        <Beam x={27} y={16} h={28} />
      </>
    ),
    sm: () => (
      <>
        <rect x={0} y={3} width={11} height={11} fill={c('blue', 1)} />
        <path
          d="M8 5 V12 M5 6 a2.5 2.5 0 0 0 0 5 a2.5 2.5 0 0 0 0 -5"
          stroke={c('device', 'e')}
          strokeWidth={2}
          strokeLinecap="butt"
        />
        <Beam x={13.5} y={8} h={14} />
      </>
    ),
  },
}
