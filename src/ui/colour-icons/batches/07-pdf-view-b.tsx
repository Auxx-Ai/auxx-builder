import {
  Bars,
  c,
  type Hue,
  type IconDrawings,
  type IconDrawing,
  R,
  Sheet,
  solid,
  Stroke,
} from '../kit'

/**
 * The PDF View tab, second part: the appearances and most show toggles are one landscape drawing
 * sheet with the thing shown large on it; rulers and guides are the page with its rulers.
 */

/* ------------------------------------------------------------------ the drawing sheet */

type Look = 'paper' | 'dim' | 'dark'
const LOOK: Record<Look, { sheet: string; edge: string; strip: string; line: string }> = {
  paper: {
    sheet: c('paper', 1),
    edge: c('paper', 'e'),
    strip: c('slate', 2),
    line: c('device'),
  },
  dim: { sheet: c('slate', 2), edge: c('slate', 'e'), strip: c('slate', 3), line: c('device', 3) },
  dark: {
    sheet: c('device', 3),
    edge: c('device', 'e'),
    strip: c('device', 2),
    line: c('slate', 1),
  },
}
/** A landscape drawing sheet with its title strip on the right. */
function Drawing({ look = 'paper', small }: { look?: Look; small?: boolean }) {
  const l = LOOK[look]
  return small ? (
    <>
      <rect x={0.5} y={1.5} width={15} height={13} rx={0.75} fill={l.sheet} />
      <rect x={13} y={2} width={2} height={12} fill={l.strip} />
      <rect x={0.5} y={1.5} width={15} height={13} rx={0.75} stroke={l.edge} />
    </>
  ) : (
    <>
      <rect x={1.5} y={3.5} width={29} height={25} rx={1.5} fill={l.sheet} />
      <rect x={25} y={4} width={5} height={24} fill={l.strip} />
      <rect x={1.5} y={3.5} width={29} height={25} rx={1.5} stroke={l.edge} />
    </>
  )
}
const wall = (small?: boolean) => ({
  strokeWidth: small ? 2 : 2.5,
  strokeLinecap: 'butt' as const,
  strokeLinejoin: 'miter' as const,
})
const PLAN_L = 'M6 8.5 H20 V23.5 H13 V16.5 H6 Z'
const PLAN_S = 'M3 4 H11 V12 H7 V8 H3 Z'
const appearance = (look: Look): IconDrawing => ({
  lg: () => (
    <>
      <Drawing look={look} />
      <path d={PLAN_L} stroke={LOOK[look].line} {...wall()} />
    </>
  ),
  sm: () => (
    <>
      <Drawing look={look} small />
      <path d={PLAN_S} stroke={LOOK[look].line} {...wall(true)} />
    </>
  ),
})

/** Two open chain links and the bar that joins them, around (x, y). */
const Chain = ({ x, y, k, w }: { x: number; y: number; k: number; w?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(-45)`}>
    <Stroke
      hue="blue"
      tone={3}
      w={w}
      edge={false}
      d={`M${-2.5 * k} ${-4 * k} H${-7 * k} a${4 * k} ${4 * k} 0 0 0 0 ${8 * k} H${-2.5 * k} M${2.5 * k} ${-4 * k} H${7 * k} a${4 * k} ${4 * k} 0 0 1 0 ${8 * k} H${2.5 * k} M${-5 * k} 0 H${5 * k}`}
    />
  </g>
)

/** The rulers along the top and the left of the page. */
function RulerL({ hue = 'gold' }: { hue?: Hue }) {
  return (
    <>
      <path d="M1.5 1.5 H30.5 V9.5 H9.5 V30.5 H1.5 Z" {...solid(hue, 1)} />
      <path
        d="M13.5 9 V4.5 M17.5 9 V6.5 M21.5 9 V4.5 M25.5 9 V6.5 M9 13.5 H4.5 M9 17.5 H6.5 M9 21.5 H4.5 M9 25.5 H6.5"
        stroke={c(hue, 'e')}
        strokeWidth={1.25}
        strokeLinecap="butt"
      />
    </>
  )
}
function RulerS({ hue = 'gold' }: { hue?: Hue }) {
  return (
    <>
      <path d="M0.5 0.5 H15.5 V5.5 H5.5 V15.5 H0.5 Z" {...solid(hue, 1)} />
      <path
        d="M8.5 5 V3 M11.5 5 V3 M5 8.5 H3 M5 11.5 H3"
        stroke={c(hue, 'e')}
        strokeLinecap="butt"
      />
    </>
  )
}

export const ICONS: IconDrawings = {
  'appearance-original': appearance('paper'),
  'appearance-dim': appearance('dim'),
  'appearance-dark': appearance('dark'),
  'appearance-follow': {
    lg: () => (
      <>
        <Drawing />
        <path d="M30.2 3.8 V27 Q30.2 28.5 29 28.5 H3 L1.8 28.2 Z" fill={c('device', 3)} />
        <path d="M25 8.24 L30 3.93 V28 H25 Z" fill={c('device')} />
        <path d="M13 18.6 V16.5 H6 V8.5 H20 V12.55" stroke={c('device')} {...wall()} />
        <path d="M20 12.55 V23.5 H13 V18.6" stroke={c('slate', 1)} {...wall()} />
        <path d="M30.5 5 V27 Q30.5 28.5 29 28.5 H3" stroke={c('device', 'e')} />
      </>
    ),
    sm: () => (
      <>
        <Drawing small />
        <path d="M15.3 1.7 V13.75 Q15.3 14.5 14.75 14.5 H1.25 L0.7 14.3 Z" fill={c('device', 3)} />
        <path d="M7 8.87 V8 H3 V4 H11 V5.4" stroke={c('device')} {...wall(true)} />
        <path d="M11 5.4 V12 H7 V8.87" stroke={c('slate', 1)} {...wall(true)} />
        <path d="M15.5 2.25 V13.75 Q15.5 14.5 14.75 14.5 H1.25" stroke={c('device', 'e')} />
      </>
    ),
  },
  'original-colors': {
    lg: () => (
      <>
        <Drawing />
        <path d="M13 16.5 H6 V8.5 H13" stroke={c('red')} {...wall()} />
        <path d="M13 8.5 H20 V16" stroke={c('blue')} {...wall()} />
        <path d="M20 16 V23.5 H13 V15" stroke={c('green')} {...wall()} />
      </>
    ),
    sm: () => (
      <>
        <Drawing small />
        <path d="M7 8 H3 V4 H7" stroke={c('red')} {...wall(true)} />
        <path d="M7 4 H11 V8" stroke={c('blue')} {...wall(true)} />
        <path d="M11 8 V12 H7 V7" stroke={c('green')} {...wall(true)} />
      </>
    ),
  },

  'show-changes': {
    lg: () => (
      <>
        <Drawing />
        <rect
          x={5}
          y={7}
          width={11}
          height={11}
          stroke={c('red')}
          strokeWidth={2.5}
          strokeLinejoin="miter"
        />
        <rect
          x={11}
          y={13}
          width={11}
          height={11}
          fill={c('green', 1)}
          stroke={c('green')}
          strokeWidth={2.5}
          strokeLinejoin="miter"
        />
      </>
    ),
    sm: () => (
      <>
        <Drawing small />
        <path
          d="M5 9 H3 V4 H8 V5.5"
          stroke={c('red')}
          strokeWidth={1.5}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <rect
          x={6.75}
          y={6.75}
          width={4.5}
          height={4.5}
          fill={c('green', 1)}
          stroke={c('green')}
          strokeWidth={1.5}
          strokeLinejoin="miter"
        />
      </>
    ),
  },
  'show-headers-footers': {
    lg: () => (
      <>
        <Sheet x={4.5} y={1.5} w={23} h={29} />
        <rect x={7} y={4} width={18} height={6} fill={c('blue')} />
        <rect x={7} y={22} width={18} height={6} fill={c('blue')} />
        <Bars
          color={c('slate', 2)}
          rows={[
            [7, 14, 18],
            [7, 18, 12],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={13} h={15} />
        <rect x={3} y={2} width={10} height={3} fill={c('blue')} />
        <rect x={3} y={11} width={10} height={3} fill={c('blue')} />
        <Bars color={c('slate')} rows={[[3, 8, 10]]} t={2} />
      </>
    ),
  },
  'show-links': {
    lg: () => (
      <>
        <Drawing />
        <Chain x={13.5} y={16} k={0.95} w={3} />
      </>
    ),
    sm: () => (
      <>
        <Drawing small />
        <Chain x={7} y={8} k={0.5} w={1.5} />
      </>
    ),
  },
  'show-note-popups': {
    lg: () => (
      <>
        <Drawing />
        <path d="M6.5 7.5 H27.5 V20.5 H15.5 L10.5 25.5 V20.5 H6.5 Z" {...solid('gold', 1)} />
        <Bars
          color={c('gold', 3)}
          rows={[
            [10, 12, 14],
            [10, 16, 9],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Drawing small />
        <path d="M2.5 3.5 H12.5 V9.5 H7.5 L4.5 12.5 V9.5 H2.5 Z" {...solid('gold', 1)} />
        <Bars color={c('gold', 3)} rows={[[4.5, 6.5, 6]]} />
      </>
    ),
  },
  'show-scale-regions': {
    lg: () => (
      <>
        <Drawing />
        <rect
          x={5}
          y={7}
          width={17}
          height={18}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
        <R x={7.5} y={11.5} w={12} h={9} hue="gold" tone={1} />
        <path
          d="M10.5 12 V16.5 M13.5 12 V15 M16.5 12 V16.5"
          stroke={c('gold', 'e')}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
      </>
    ),
    sm: () => (
      <>
        <Drawing small />
        <rect
          x={2.5}
          y={3.5}
          width={9}
          height={9}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeDasharray="2 1"
          strokeLinecap="butt"
        />
        <rect x={4} y={6} width={6} height={4} fill={c('gold')} />
        <path d="M5.5 6 V8 M7.5 6 V8" stroke={c('gold', 'e')} strokeLinecap="butt" />
      </>
    ),
  },
  'show-zones': {
    lg: () => (
      <>
        <Drawing />
        <R x={4.5} y={6.5} w={9} h={19} hue="gold" tone={1} />
        <R x={13.5} y={6.5} w={9} h={10} hue="teal" tone={1} />
        <R x={13.5} y={16.5} w={9} h={9} hue="violet" tone={1} />
      </>
    ),
    sm: () => (
      <>
        <Drawing small />
        <rect x={2} y={3} width={5} height={10} fill={c('gold')} />
        <rect x={7} y={3} width={5} height={5} fill={c('teal')} />
        <rect x={7} y={8} width={5} height={5} fill={c('violet')} />
      </>
    ),
  },
  crosshairs: {
    lg: () => (
      <>
        <Sheet x={3.5} y={3.5} w={25} h={25} />
        <path
          d="M16 0.5 V31.5 M0.5 16 H31.5"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeLinecap="butt"
        />
        <circle cx={16} cy={16} r={5} fill={c('blue', 0)} stroke={c('blue', 3)} strokeWidth={2} />
        <circle cx={16} cy={16} r={1.5} fill={c('blue', 3)} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={2.5} y={2.5} w={11} h={11} />
        <path d="M8 0 V16 M0 8 H16" stroke={c('blue', 3)} strokeWidth={2} strokeLinecap="butt" />
        <circle
          cx={8}
          cy={8}
          r={2.75}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
      </>
    ),
  },
  rulers: {
    lg: () => (
      <>
        <Sheet x={9.5} y={9.5} w={21} h={21} />
        <path
          d="M14 14 H26 V26 H20 V20 H14 Z"
          stroke={c('slate')}
          strokeWidth={2}
          strokeLinejoin="miter"
          strokeLinecap="butt"
        />
        <RulerL />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={5.5} y={5.5} w={10} h={10} />
        <RulerS />
      </>
    ),
  },
  'show-guide-lines': {
    lg: () => (
      <>
        <Sheet x={5.5} y={5.5} w={25} h={25} />
        <path d="M1.5 1.5 H30.5 V5.5 H5.5 V30.5 H1.5 Z" {...solid('gold', 1)} />
        <path
          d="M12 4 V30 M24 4 V30 M4 18 H30"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={2.5} y={2.5} w={13} h={13} />
        <path d="M0.5 0.5 H15.5 V3.5 H3.5 V15.5 H0.5 Z" {...solid('gold', 1)} />
        <path
          d="M10 2 V16 M2 10 H16"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
      </>
    ),
  },
}
