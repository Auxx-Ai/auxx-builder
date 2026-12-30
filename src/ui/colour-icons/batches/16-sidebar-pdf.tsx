import type { ReactNode } from 'react'
import {
  Bars,
  c,
  Grip,
  type Hue,
  type IconDrawings,
  type IconDrawing,
  pts,
  R,
  Sheet,
  solid,
  type Tone,
  useSmall,
} from '../kit'

/**
 * The PDF app's sidebar, seen at 14 to 16 px in long lists: every small drawing is one solid
 * silhouette about 13 × 15 units with one saturated part. The large ones follow the small.
 */

const WHITE = c('paper', 0)

/** A revision cloud around a box of nx × ny scallops of `d` units, from its top left corner. */
const cloud = (x: number, y: number, d: number, nx: number, ny: number) => {
  const r = d * 0.56
  const run = (n: number, dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy} `.repeat(n)
  return `M${x} ${y} ${run(nx, d, 0)}${run(ny, 0, d)}${run(nx, -d, 0)}${run(ny, 0, -d)}Z`
}

/** A layer lying flat: a 2:1 rhombus about (cx, cy), `r` wide each way. */
const Plane = ({ cy, r, hue, tone }: { cy: number; r?: number; hue: Hue; tone: Tone }) => {
  const small = useSmall()
  const cx = small ? 8 : 16
  const w = r ?? (small ? 7.4 : 14.4)
  const h = w * 0.58
  return (
    <polygon
      points={pts([cx, cy - h], [cx + w, cy], [cx, cy + h], [cx - w, cy])}
      {...solid(hue, tone)}
    />
  )
}

/** A sticky note, its lower right corner turned up. */
function Note({
  x,
  y,
  s,
  f,
  tone = 1,
}: {
  x: number
  y: number
  s: number
  f: number
  tone?: Tone
}) {
  return (
    <>
      <path d={`M${x} ${y} h${s} v${s - f} l${-f} ${f} h${f - s} Z`} {...solid('gold', tone)} />
      <path d={`M${x + s} ${y + s - f} h${-f} v${f} Z`} {...solid('gold', 3)} />
    </>
  )
}

const Chain = ({ x, y, k, w }: { x: number; y: number; k: number; w?: number }) => {
  const d = `M${-2.5 * k} ${-4 * k} H${-6 * k} a${4 * k} ${4 * k} 0 0 0 0 ${8 * k} H${-2.5 * k} M${2.5 * k} ${-4 * k} H${6 * k} a${4 * k} ${4 * k} 0 0 1 0 ${8 * k} H${2.5 * k} M${-4.5 * k} 0 H${4.5 * k}`
  const edge = (w ?? 2.5) / 2 + (useSmall() ? 1 : 1.75)
  const [l, h] = [10 * k + edge, 4 * k + edge]
  return (
    <g transform={`translate(${x} ${y}) rotate(-45)`}>
      <rect x={-l} y={-h} width={2 * l} height={2 * h} rx={h} fill={WHITE} />
      <path d={d} stroke={c('blue', 3)} strokeWidth={w ?? 2.5} />
    </g>
  )
}

/** A checklist state: one disc, its colour and its mark. */
const state = (
  hue: Hue,
  lg: ReactNode,
  sm: ReactNode,
  { tone = 2, mark = WHITE }: { tone?: Tone; mark?: string } = {},
): IconDrawing => ({
  lg: () => (
    <>
      <circle cx={16} cy={16} r={14} {...solid(hue, tone)} />
      <g stroke={mark} strokeWidth={4}>
        {lg}
      </g>
    </>
  ),
  sm: () => (
    <>
      <circle cx={8} cy={8} r={7} {...solid(hue, tone)} />
      <g stroke={mark} strokeWidth={2}>
        {sm}
      </g>
    </>
  ),
})

export const ICONS: IconDrawings = {
  'markups-pdf': {
    lg: () => (
      <>
        <Sheet x={2.5} y={1.5} w={21} h={27} fold={7} />
        <Bars
          color={c('slate')}
          rows={[
            [6, 7, 7],
            [6, 11, 13],
          ]}
        />
        <path d={cloud(12, 15.5, 5, 3, 2)} {...solid('red', 1)} stroke={c('red')} strokeWidth={2} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={11} h={14} fold={4} />
        <path
          d={cloud(6, 7.5, 3.75, 2, 2)}
          {...solid('red', 1)}
          stroke={c('red')}
          strokeWidth={1.25}
        />
      </>
    ),
  },
  'markup-layer': {
    lg: () => (
      <>
        <Plane cy={21.5} hue="slate" tone={2} />
        <Plane cy={10.5} hue="paper" tone={1} />
        <ellipse
          cx={16}
          cy={10.5}
          rx={7}
          ry={3.75}
          fill={c('red', 1)}
          stroke={c('red')}
          strokeWidth={2}
        />
      </>
    ),
    sm: () => (
      <>
        <Plane cy={10.8} hue="slate" tone={2} />
        <Plane cy={5.2} hue="paper" tone={1} />
        <ellipse cx={8} cy={5.2} rx={3.5} ry={2} fill={c('red')} />
      </>
    ),
  },
  'pdf-layers': {
    lg: () => (
      <>
        <Plane cy={22} hue="slate" tone={3} />
        <Plane cy={16} hue="slate" tone={1} />
        <Plane cy={10} hue="blue" tone={1} />
      </>
    ),
    sm: () => (
      <>
        <Plane cy={11} hue="slate" tone={3} />
        <Plane cy={8} hue="slate" tone={1} />
        <Plane cy={5} hue="blue" tone={1} />
      </>
    ),
  },
  'pdf-layer': {
    lg: () => (
      <>
        <Plane cy={21.5} hue="slate" tone={2} />
        <Plane cy={10.5} hue="blue" tone={1} />
      </>
    ),
    sm: () => (
      <>
        <Plane cy={10.8} hue="slate" tone={2} />
        <Plane cy={5.2} hue="blue" tone={1} />
      </>
    ),
  },
  bookmark: {
    lg: () => (
      <>
        <path d="M5.5 1.5 H26.5 V30.5 L16 22.5 L5.5 30.5 Z" {...solid('blue')} />
        <path d="M9 2.5 V25.5" stroke={c('blue', 1)} strokeWidth={2.5} strokeLinecap="butt" />
      </>
    ),
    sm: () => <path d="M2.5 0.5 H13.5 V15 L8 11 L2.5 15 Z" {...solid('blue')} />,
  },
  'guide-notes': {
    lg: () => (
      <>
        <R x={9.5} y={1.5} w={21} h={21} hue="gold" tone={2} />
        <Note x={1.5} y={9.5} s={21} f={7} />
        <path
          d="M2 16 H30"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
      </>
    ),
    sm: () => (
      <>
        <R x={4.5} y={0.5} w={11} h={11} hue="gold" tone={3} />
        <Note x={0.5} y={4.5} s={11} f={4} />
        <path
          d="M0 8 H16"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
      </>
    ),
  },
  'guide-note': {
    lg: () => (
      <>
        <Note x={3.5} y={3.5} s={25} f={8} />
        <path
          d="M2 13 H30"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
        <Bars
          color={c('gold', 3)}
          rows={[
            [7.5, 19, 13],
            [7.5, 23.5, 9],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Note x={1.5} y={1.5} s={13} f={5} />
        <path
          d="M0 6 H16"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
      </>
    ),
  },
  'edge-rule': {
    lg: () => (
      <>
        <path d="M4 28 L28 4" stroke={c('slate', 3)} strokeWidth={3} />
        <Grip x={4} y={28} r={2.5} />
        <Grip x={28} y={4} r={2.5} />
        <circle cx={16} cy={16} r={8.5} fill={WHITE} stroke={c('red', 'e')} strokeWidth={4.8} />
        <circle cx={16} cy={16} r={8.5} stroke={c('red')} strokeWidth={3} />
        <path d="M10 10 L22 22" stroke={c('red')} strokeWidth={3} />
      </>
    ),
    sm: () => (
      <>
        <path d="M2 14 L14 2" stroke={c('slate', 3)} strokeWidth={1.5} />
        <Grip x={2} y={14} r={1.5} />
        <Grip x={14} y={2} r={1.5} />
        <circle cx={8} cy={8} r={4.25} fill={WHITE} stroke={c('red')} strokeWidth={2} />
        <path d="M5 5 L11 11" stroke={c('red')} strokeWidth={2} />
      </>
    ),
  },
  'text-hit': {
    lg: () => (
      <>
        <Sheet x={4.5} y={1.5} w={23} h={29} fold={7} />
        <Bars
          color={c('slate')}
          rows={[
            [8, 7, 9],
            [8, 11, 14],
            [8, 26, 14],
          ]}
        />
        <R x={1.5} y={14.5} w={29} h={8} r={1} hue="gold" tone={1} />
        <Bars color={c('gold', 'e')} t={2.5} rows={[[6, 18.5, 17]]} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={2.5} y={0.5} w={11} h={15} fold={4} />
        <R x={0.5} y={6.5} w={15} h={5} hue="gold" tone={1} />
        <Bars color={c('gold', 'e')} rows={[[3, 9, 9]]} />
      </>
    ),
  },
  'form-fields': {
    lg: () => (
      <>
        <Sheet x={4.5} y={1.5} w={23} h={29} />
        <Bars
          color={c('slate')}
          rows={[
            [8, 6, 9],
            [8, 18, 9],
          ]}
        />
        <R x={8.5} y={8.5} w={15} h={6} hue="slate" tone={1} />
        <R
          x={8.5}
          y={20.5}
          w={15}
          h={6}
          hue="blue"
          tone={1}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <path d="M11.5 21.8 V25.2" stroke={c('blue', 'e')} strokeWidth={1.5} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={13} h={15} />
        <rect x={4} y={3} width={8} height={3} fill={c('slate')} />
        <R x={3.5} y={8.5} w={9} h={4} hue="blue" tone={1} stroke={c('blue', 3)} />
      </>
    ),
  },
  takeoff: {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path d="M5 6.5 H27" stroke={c('magenta')} strokeWidth={3} strokeLinecap="butt" />
        <R
          x={5.5}
          y={12.5}
          w={12}
          h={14}
          hue="green"
          tone={1}
          stroke={c('green')}
          strokeWidth={2}
        />
        <circle cx={24} cy={15.5} r={3} fill={c('violet')} />
        <circle cx={24} cy={23.5} r={3} fill={c('violet')} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={2} y={2} width={12} height={2} fill={c('magenta')} />
        <rect x={2} y={6} width={7} height={8} fill={c('green')} />
        <circle cx={12.5} cy={7.5} r={1.5} fill={c('violet')} />
        <circle cx={12.5} cy={12.5} r={1.5} fill={c('violet')} />
      </>
    ),
  },
  'condition-family': {
    lg: () => (
      <>
        <R x={14.5} y={1.5} w={16} h={16} r={2} hue="violet" />
        <R x={8} y={8} w={16} h={16} r={2} hue="magenta" />
        <R x={1.5} y={14.5} w={16} h={16} r={2} hue="green" />
      </>
    ),
    sm: () => (
      <>
        <R x={7.5} y={0.5} w={8} h={8} r={1} hue="violet" />
        <R x={4} y={4} w={8} h={8} r={1} hue="magenta" />
        <R x={0.5} y={7.5} w={8} h={8} r={1} hue="green" />
      </>
    ),
  },
  zones: {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <R x={5.5} y={5.5} w={10} h={21} hue="gold" tone={2} />
        <path
          d="M18.5 26.5 V12 L24 5.5 H26.5 V26.5 Z"
          fill={c('gold', 0)}
          stroke={c('gold', 3)}
          strokeWidth={1.5}
          strokeDasharray="3 2"
          strokeLinecap="butt"
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={2} y={2} width={6} height={12} fill={c('gold')} />
        <rect x={9.5} y={2.5} width={4} height={11} fill={c('gold', 0)} stroke={c('gold', 3)} />
      </>
    ),
  },
  'tool-set': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={2.5} hue="slate" tone={1} />
        <R x={5.5} y={5.5} w={9} h={9} r={1.5} hue="red" />
        <R x={17.5} y={5.5} w={9} h={9} r={1.5} hue="blue" />
        <R x={5.5} y={17.5} w={9} h={9} r={1.5} hue="green" />
        <R x={17.5} y={17.5} w={9} h={9} r={1.5} hue="gold" />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={0.5} w={15} h={15} r={1.5} hue="slate" tone={1} />
        <rect x={3} y={3} width={4} height={4} fill={c('red')} />
        <rect x={9} y={3} width={4} height={4} fill={c('blue')} />
        <rect x={3} y={9} width={4} height={4} fill={c('green')} />
        <rect x={9} y={9} width={4} height={4} fill={c('gold')} />
      </>
    ),
  },
  'board-clip': {
    lg: () => (
      <>
        <g transform="rotate(-7 16 17)">
          <R x={3.5} y={5.5} w={25} h={23} hue="paper" tone={1} />
          <path
            d="M8 24 V11 H24 V24 Z M16 11 V18"
            stroke={c('device')}
            strokeWidth={2.5}
            strokeLinejoin="miter"
            strokeLinecap="butt"
          />
          <R x={9.5} y={1.5} w={13} h={7} hue="gold" tone={1} />
        </g>
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={3.5} w={15} h={12} hue="paper" tone={1} />
        <path
          d="M4 13 V8 H12 V13 Z"
          stroke={c('device')}
          strokeWidth={1.5}
          strokeLinejoin="miter"
        />
        <R x={4.5} y={0.5} w={7} h={4} hue="gold" tone={1} />
      </>
    ),
  },
  'board-strip': {
    lg: () => (
      <>
        <R x={1.5} y={5.5} w={29} h={21} r={1.5} hue="slate" tone={3} />
        {[4, 13, 22].map((x) => (
          <g key={x}>
            <rect x={x} y={9} width={6} height={14} fill={WHITE} />
            <rect x={x} y={9} width={6} height={5} fill={c('blue', 1)} />
          </g>
        ))}
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={2.5} w={15} h={11} r={1} hue="slate" tone={3} />
        <path d="M2 8 H5 M6 8 H10 M11 8 H14" stroke={WHITE} strokeWidth={8} strokeLinecap="butt" />
        <path
          d="M2 5.5 H5 M6 5.5 H10 M11 5.5 H14"
          stroke={c('blue', 1)}
          strokeWidth={3}
          strokeLinecap="butt"
        />
      </>
    ),
  },
  'board-frame': {
    lg: () => (
      <>
        <rect
          x={2.75}
          y={2.75}
          width={26.5}
          height={26.5}
          rx={1}
          fill={c('paper', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2.5}
        />
        <rect x={2} y={2} width={18} height={8} fill={c('blue', 3)} />
        <Bars color={WHITE} rows={[[6, 6, 10]]} />
        <R x={7.5} y={13.5} w={8} h={12} hue="slate" tone={1} />
        <R x={18.5} y={13.5} w={7} h={7} hue="slate" tone={1} />
      </>
    ),
    sm: () => (
      <>
        <rect
          x={1}
          y={1}
          width={14}
          height={14}
          rx={0.5}
          fill={c('paper', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
        <rect x={1} y={1} width={9} height={5} fill={c('blue', 3)} />
        <Bars color={WHITE} rows={[[3, 3.5, 5]]} />
        <rect x={4} y={8} width={4} height={4} fill={c('slate')} />
        <rect x={9} y={8} width={3} height={4} fill={c('slate')} />
      </>
    ),
  },
  references: {
    lg: () => (
      <>
        <Sheet x={2.5} y={1.5} w={21} h={27} fold={7} />
        <Bars
          color={c('slate')}
          rows={[
            [6, 7, 7],
            [6, 11, 13],
            [6, 15, 6],
          ]}
        />
        <Chain x={20.75} y={21} k={1} w={3} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={11} h={14} fold={4} />
        <Chain x={10.25} y={10.5} k={0.55} w={1.5} />
      </>
    ),
  },
  'check-open': {
    lg: () => (
      <circle cx={16} cy={16} r={13} fill={c('paper', 1)} stroke={c('slate', 3)} strokeWidth={3} />
    ),
    sm: () => (
      <circle cx={8} cy={8} r={6.5} fill={c('paper', 1)} stroke={c('slate', 3)} strokeWidth={2} />
    ),
  },
  'check-found': state(
    'green',
    <path d="M9 16.5 L14 21.5 L23 11" />,
    <path d="M4.5 8.25 L7 10.75 L11.5 5.5" />,
  ),
  'check-assumed': state(
    'gold',
    <path d="M8.5 17.5 C10.5 12 13.5 12 16 16 S21.5 20 23.5 14.5" />,
    <path d="M4.25 9 C5.25 6 6.75 6 8 8 S10.75 10 11.75 7" />,
    {
      mark: c('gold', 'e'),
    },
  ),
  'check-excluded': state('slate', <path d="M9.5 16 H22.5" />, <path d="M5 8 H11" />, { tone: 3 }),
  'check-rfi': state(
    'blue',
    <path d="M11.5 12.5 Q11.5 8 16 8 Q20.5 8 20.5 12 Q20.5 14.5 18 16 Q16 17.2 16 19.2 M16 24 V24.2" />,
    <path d="M5.75 6.25 Q5.75 4 8 4 Q10.25 4 10.25 6 Q10.25 7.5 8 8.75 M8 11.9 V12" />,
  ),
}
