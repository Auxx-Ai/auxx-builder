import {
  Arrow,
  Bars,
  Check,
  Cursor,
  c,
  Dim,
  Face,
  type Hue,
  type IconDrawings,
  isoFit,
  Plus,
  type Proj,
  R,
  Sheet,
  Stroke,
  solid,
  useSmall,
} from '../kit'

/**
 * PDF: measure, takeoff and project. The takeoff kinds are one plan (an L-shaped room and a small
 * one) with one bold shape in the kind's colour; the scale tools share the black and white scale
 * bar; the detect tools frame what they find in blue viewfinder corners.
 */

/** A folder at (x, y); `children` stand up out of it, between its back and its front. */
export function Folder({
  x,
  y,
  w,
  h,
  front = 7,
  children,
}: {
  x: number
  y: number
  w: number
  h: number
  /** How far the front starts below the back's top. */
  front?: number
  children?: React.ReactNode
}) {
  const [x1, y1] = [x + w, y + h]
  if (useSmall())
    return (
      <>
        <path
          {...solid('gold', 3)}
          d={`M${x} ${y1 - 1.5} V${y} h4.5 l1.5 1.5 H${x1 - 1} V${y1 - 1.5} Z`}
        />
        {children}
        <R x={x} y={y + front} w={w} h={h - front} r={0.75} hue="gold" tone={1} />
      </>
    )
  const f = y + front
  return (
    <>
      <path
        {...solid('gold', 3)}
        d={`M${x} ${y1 - 2.5} V${y + 1.5} q0 -1.5 1.5 -1.5 h${w * 0.29} l3 3 H${x1 - 3.5} q1.5 0 1.5 1.5 V${y1 - 2.5} Z`}
      />
      {children}
      <R x={x} y={f} w={w} h={y1 - f} r={1.5} hue="gold" tone={1} />
      <path d={`M${x + 1.5} ${f + 1.5} H${x1 - 1.5}`} stroke={c('gold', 0)} strokeWidth={1.25} />
      <path
        d={`M${x + 0.7} ${y1 - 2.5} H${x1 - 0.7}`}
        stroke={c('gold')}
        strokeWidth={3}
        strokeLinecap="butt"
      />
    </>
  )
}

/** A magnifier, its handle to the lower right; `children` are seen through the lens. */
export function Lens({
  x,
  y,
  r,
  l,
  children,
}: {
  x: number
  y: number
  r: number
  /** The handle's length along each axis. */
  l: number
  children?: React.ReactNode
}) {
  const small = useSmall()
  const k = r * Math.SQRT1_2 + (small ? 0.5 : 1)
  return (
    <>
      <Stroke hue="wood" w={small ? 2.5 : 4} d={`M${x + k} ${y + k} l${l} ${l}`} />
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={c('glass', 0)}
        stroke={c('device', 3)}
        strokeWidth={small ? 1.5 : 2.5}
      />
      {children}
    </>
  )
}

/** The black and white bar printed under a drawing, `n` blocks long. */
function ScaleBar({ x, y, w, h, n }: { x: number; y: number; w: number; h: number; n: number }) {
  const d = w / n
  return (
    <>
      <rect x={x} y={y} width={w} height={h} fill={c('paper', 1)} />
      <path
        fill={c('device', 3)}
        d={Array.from(
          { length: Math.ceil(n / 2) },
          (_, i) => `M${x + 2 * i * d} ${y} h${d} v${h} h${-d} Z`,
        ).join(' ')}
      />
      <rect x={x} y={y} width={w} height={h} stroke={c('device', 'e')} />
    </>
  )
}

/** The viewfinder's four corners: the page is searched. */
function Finder() {
  const small = useSmall()
  const [a, b, l] = small ? [1, 15, 3.5] : [2.5, 29.5, 6.5]
  return (
    <path
      d={`M${a} ${a + l} V${a} H${a + l} M${b - l} ${a} H${b} V${a + l} M${b} ${b - l} V${b} H${b - l} M${a + l} ${b} H${a} V${b - l}`}
      stroke={c('blue', 3)}
      strokeWidth={small ? 1.5 : 2.5}
      strokeLinejoin="miter"
    />
  )
}

/** The plan under every takeoff kind: thin walls, an L-shaped room and a small one. */
function TakePlan() {
  return useSmall() ? (
    <>
      <Sheet x={0.5} y={0.5} w={15} h={15} />
      <path d="M3 3 H13 V13 H3 Z M9 3 V7 H13" stroke={c('slate')} />
    </>
  ) : (
    <>
      <Sheet x={1.5} y={1.5} w={29} h={29} />
      <path d="M6 6 H26 V26 H6 Z M18 6 V14 H26" stroke={c('slate')} strokeWidth={2} />
    </>
  )
}
const L_LG = 'M6 6 H18 V14 H26 V26 H6 Z'
const L_SM = 'M3 3 H9 V7 H13 V13 H3 Z'

/** A corner of a drawn takeoff, in its colour. */
const Knot = ({ x, y, hue }: { x: number; y: number; hue: Hue }) => (
  <rect x={x - 2} y={y - 2} width={4} height={4} fill="#fff" stroke={c(hue, 3)} strokeWidth={1.5} />
)

/** An L-shaped slab with its notch to the right. */
function Slab({ p, h }: { p: Proj; h: number }) {
  return (
    <>
      <Face
        p={p}
        at={{ x: 5 }}
        points={[
          [0, 0],
          [5, 0],
          [5, h],
          [0, h],
        ]}
        {...solid('concrete', 3)}
      />
      <Face
        p={p}
        at={{ x: 10 }}
        points={[
          [4.5, 0],
          [10, 0],
          [10, h],
          [4.5, h],
        ]}
        {...solid('concrete', 3)}
      />
      <Face
        p={p}
        at={{ y: 10 }}
        points={[
          [0, 0],
          [10, 0],
          [10, h],
          [0, h],
        ]}
        {...solid('concrete')}
      />
      <Face
        p={p}
        at={{ z: h }}
        points={[
          [0, 0],
          [5, 0],
          [5, 4.5],
          [10, 4.5],
          [10, 10],
          [0, 10],
        ]}
        {...solid('concrete', 1)}
      />
    </>
  )
}

/** A light fitting as a plan symbol. */
const Lamp = ({ x, y, r, w = 1.5 }: { x: number; y: number; r: number; w?: number }) => {
  const k = r * Math.SQRT1_2
  return (
    <path
      d={`M${x - r} ${y} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0 M${x - k} ${y - k} l${2 * k} ${2 * k} M${x + k} ${y - k} l${-2 * k} ${2 * k}`}
      stroke={c('blue', 3)}
      strokeWidth={w}
    />
  )
}

/** A drawing sheet: landscape, its title strip on the right. */
function Drawing({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const s = useSmall() ? 2.5 : 5
  return (
    <>
      <Sheet x={x} y={y} w={w} h={h} />
      <rect x={x + w - s} y={y + 0.5} width={s - 0.5} height={h - 1} fill={c('slate')} />
    </>
  )
}

const slabL = isoFit([0, 0, 0, 10, 10, 3.2], 32, 3.75)
const slabS = isoFit([0, 0, 0, 10, 10, 4], 16, 1.75)

export const ICONS: IconDrawings = {
  'calibrate-scale': {
    lg: () => (
      <>
        <Dim a={[4, 6]} b={[28, 6]} ext={7} />
        <R x={1.5} y={15.5} w={29} h={13} r={1} hue="wood" tone={1} />
        <path
          d="M4 16 v8 M10 16 v5 M16 16 v8 M22 16 v5 M28 16 v8"
          stroke={c('wood', 'e')}
          strokeWidth={1.5}
          strokeLinecap="butt"
        />
      </>
    ),
    sm: () => (
      <>
        <Dim a={[2, 3]} b={[14, 3]} ext={3.5} />
        <R x={0.5} y={7.5} w={15} h={7} hue="wood" tone={1} />
        <path
          d="M2 8 v4 M5 8 v2.5 M8 8 v4 M11 8 v2.5 M14 8 v4"
          stroke={c('wood', 'e')}
          strokeLinecap="butt"
        />
      </>
    ),
  },
  'scale-region': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path d="M5 6 H11 V26 H5 Z M5 16 H11" stroke={c('slate')} strokeWidth={2} />
        <rect
          x={14.5}
          y={5.5}
          width={13}
          height={21}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="3.5 2"
          strokeLinecap="butt"
        />
        <ScaleBar x={16.5} y={17.5} w={9} h={5} n={3} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path d="M2.75 3 V13" stroke={c('slate')} strokeWidth={1.5} />
        <rect
          x={5}
          y={3}
          width={8.5}
          height={10}
          fill={c('blue', 1)}
          stroke={c('blue', 3)}
          strokeDasharray="2 1"
          strokeLinecap="butt"
        />
        <path d="M6.5 8 h2 v3 h-2 Z M10.5 8 h1.5 v3 h-1.5 Z" fill={c('device', 3)} />
        <path d="M8.5 8 h2 v3 h-2 Z" fill={c('paper', 1)} />
      </>
    ),
  },
  'detect-scales': {
    lg: () => (
      <>
        <Finder />
        <Sheet x={5.5} y={7.5} w={21} h={17} />
        <Bars t={2.5} rows={[[8, 12, 9]]} />
        <ScaleBar x={8.5} y={16.5} w={15} h={5} n={3} />
      </>
    ),
    sm: () => (
      <>
        <Finder />
        <Sheet x={2.5} y={3.5} w={11} h={9} />
        <ScaleBar x={4.5} y={6.5} w={7} h={3} n={3} />
      </>
    ),
  },
  'set-scale': {
    lg: () => (
      <>
        <Sheet x={9.5} y={1.5} w={21} h={21} />
        <Sheet x={5.5} y={5.5} w={21} h={21} />
        <Sheet x={1.5} y={9.5} w={21} h={21} />
        <path d="M5.5 13.5 H18.5 V19 H5.5 Z" stroke={c('slate')} strokeWidth={2} />
        <ScaleBar x={4.5} y={22.5} w={15} h={5} n={3} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={4.5} y={0.5} w={11} h={11} />
        <Sheet x={0.5} y={4.5} w={11} h={11} />
        <ScaleBar x={2.5} y={9.5} w={7} h={3} n={3} />
      </>
    ),
  },
  'takeoff-area': {
    lg: () => (
      <>
        <TakePlan />
        <path d={L_LG} fill={c('green', 1)} stroke={c('green', 3)} strokeWidth={2.5} />
        <Knot x={6} y={6} hue="green" />
        <Knot x={18} y={6} hue="green" />
        <Knot x={26} y={26} hue="green" />
        <Knot x={6} y={26} hue="green" />
      </>
    ),
    sm: () => (
      <>
        <TakePlan />
        <path d={L_SM} fill={c('green')} stroke={c('green', 3)} />
      </>
    ),
  },
  'takeoff-count': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        {[
          [10, 10],
          [22, 10],
          [10, 22],
          [22, 22],
        ].map(([x, y]) => (
          <g key={`${x}-${y}`}>
            <circle cx={x} cy={y} r={4.75} {...solid('violet')} />
            <circle cx={x} cy={y} r={1.5} fill="#fff" />
          </g>
        ))}
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        {[4.75, 11.25].flatMap((x) =>
          [4.75, 11.25].map((y) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r={2.25} fill={c('violet')} />
          )),
        )}
      </>
    ),
  },
  'draw-zone': {
    lg: () => (
      <>
        <TakePlan />
        <path
          d="M6 10 H18.5 L26 17.5 V26 H6 Z"
          fill={c('gold', 1)}
          stroke={c('gold', 3)}
          strokeWidth={2.5}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
        <Knot x={6} y={10} hue="gold" />
        <Knot x={18.5} y={10} hue="gold" />
        <Knot x={26} y={17.5} hue="gold" />
        <Knot x={26} y={26} hue="gold" />
        <Knot x={6} y={26} hue="gold" />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path
          d="M3 3 H8.5 L13 7.5 V13 H3 Z"
          fill={c('gold', 1)}
          stroke={c('gold', 3)}
          strokeWidth={1.5}
          strokeDasharray="2.5 1.25"
          strokeLinecap="butt"
        />
      </>
    ),
  },
  'fill-area': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path d="M5 5 H21 V27 H5 Z" fill={c('green')} />
        <path
          d="M5.5 5.5 H26.5 V26.5 H5.5 Z M20.5 5.5 V26.5 M20.5 14 H26.5"
          stroke={c('device')}
          strokeWidth={2}
          strokeLinejoin="miter"
        />
        <Cursor x={13.5} y={13} k={1.05} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path d="M2.5 2.5 H11.5 V13.5 H2.5 Z" fill={c('green')} />
        <path
          d="M2.5 2.5 H13.5 V13.5 H2.5 Z M10.5 2.5 V13.5"
          stroke={c('device')}
          strokeLinejoin="miter"
        />
        <Cursor x={7} y={6} k={0.6} />
      </>
    ),
  },
  'takeoff-linear': {
    lg: () => (
      <>
        <TakePlan />
        <Stroke hue="magenta" w={3} d="M6 6 V26 H26" />
        <Knot x={6} y={6} hue="magenta" />
        <Knot x={6} y={26} hue="magenta" />
        <Knot x={26} y={26} hue="magenta" />
      </>
    ),
    sm: () => (
      <>
        <TakePlan />
        <path
          d="M3 3 V13 H13"
          stroke={c('magenta')}
          strokeWidth={2.5}
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
      </>
    ),
  },
  'takeoff-perimeter': {
    lg: () => (
      <>
        <TakePlan />
        <Stroke hue="teal" w={3} d={L_LG} />
      </>
    ),
    sm: () => (
      <>
        <TakePlan />
        <path d={L_SM} stroke={c('teal')} strokeWidth={2.25} strokeLinejoin="miter" />
      </>
    ),
  },
  checklist: {
    lg: () => (
      <>
        <Sheet x={3.5} y={1.5} w={25} h={29} />
        <Check x={10.5} y={7.8} k={0.7} />
        <Check x={10.5} y={16.8} k={0.7} />
        <R x={7.5} y={22.5} w={5} h={5} hue="slate" tone={0} />
        <Bars
          t={2.5}
          rows={[
            [17, 7.5, 8],
            [17, 16.25, 8],
            [17, 25, 8],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={13} h={15} />
        <Check x={5.5} y={4.5} k={0.45} />
        <Check x={5.5} y={8.75} k={0.45} />
        <rect x={4} y={11.5} width={2} height={2} fill={c('slate')} />
        <Bars
          t={1.5}
          rows={[
            [9, 4.25, 4],
            [9, 8.25, 4],
            [9, 12.5, 4],
          ]}
        />
      </>
    ),
  },
  conditions: {
    lg: () => (
      <>
        <Sheet x={2.5} y={1.5} w={27} h={29} />
        <R x={6.5} y={4.5} w={6} h={6} hue="green" />
        <circle cx={9.5} cy={16} r={3} {...solid('violet')} />
        <path d="M6 24.5 H13" stroke={c('magenta')} strokeWidth={3.5} strokeLinecap="butt" />
        <Bars
          t={2.5}
          rows={[
            [16, 7.5, 10],
            [16, 16, 10],
            [16, 24.5, 10],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={2.5} y={2.5} width={3} height={3} fill={c('green')} />
        <circle cx={4} cy={8} r={1.75} fill={c('violet')} />
        <path d="M2.5 12 H5.5" stroke={c('magenta')} strokeWidth={2} strokeLinecap="butt" />
        <Bars
          t={1.5}
          rows={[
            [7.5, 4, 6],
            [7.5, 8, 6],
            [7.5, 12, 6],
          ]}
        />
      </>
    ),
  },
  'condition-fields': {
    lg: () => (
      <>
        <Sheet x={2.5} y={1.5} w={27} h={29} />
        <R x={6.5} y={5.5} w={6} h={6} hue="green" />
        <Bars
          t={2.5}
          rows={[
            [16, 8.5, 10],
            [6, 17.5, 5],
            [6, 25, 5],
          ]}
        />
        <R x={13.5} y={14.5} w={13} h={5} hue="blue" tone={0} stroke={c('blue', 3)} />
        <R x={13.5} y={22.5} w={13} h={5} hue="blue" tone={0} stroke={c('blue', 3)} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={2.5} y={2.5} width={3} height={3} fill={c('green')} />
        <Bars
          t={1.5}
          rows={[
            [7.5, 4, 6],
            [2.5, 8.5, 2],
            [2.5, 12.5, 2],
          ]}
        />
        <R x={6.5} y={7.5} w={7} h={2} hue="blue" tone={0} stroke={c('blue', 3)} />
        <R x={6.5} y={11.5} w={7} h={2} hue="blue" tone={0} stroke={c('blue', 3)} />
      </>
    ),
  },
  'new-condition': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={27} h={24} />
        <circle cx={8.5} cy={8.5} r={3.25} {...solid('violet')} />
        <path d="M5 17.5 H12" stroke={c('magenta')} strokeWidth={3.5} strokeLinecap="butt" />
        <Bars
          t={2.5}
          rows={[
            [15, 8.5, 10],
            [15, 17.5, 3],
          ]}
        />
        <Plus x={23} y={23} r={7.5} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={13} h={12} />
        <circle cx={4} cy={4} r={1.75} fill={c('violet')} />
        <path d="M2.5 9 H5.5" stroke={c('magenta')} strokeWidth={2} strokeLinecap="butt" />
        <Bars t={1.5} rows={[[7.5, 4, 4.5]]} />
        <Plus x={11.5} y={11.5} r={4} />
      </>
    ),
  },
  'tag-edges': {
    lg: () => (
      <>
        <path d="M3 3 H29 V29 H3 Z" fill={c('paper', 1)} />
        <path
          d="M28.5 1.5 V28.5 H3.5"
          stroke={c('device')}
          strokeWidth={4}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <path d="M3.5 30.5 V3.5" stroke={c('gold')} strokeWidth={4} strokeLinecap="butt" />
        <path d="M1.5 3.5 H30.5" stroke={c('magenta')} strokeWidth={4} strokeLinecap="butt" />
        <g transform="rotate(-45 16 16)">
          <path {...solid('magenta', 1)} d="M16 6.5 L20.5 11 V24.5 H11.5 V11 Z" />
          <circle cx={16} cy={11.5} r={1.75} fill="#fff" stroke={c('magenta', 'e')} />
          <Bars
            t={2}
            color={c('magenta', 3)}
            rows={[
              [13.5, 17, 5],
              [13.5, 21, 5],
            ]}
          />
        </g>
      </>
    ),
    sm: () => (
      <>
        <path d="M1 1 H15 V15 H1 Z" fill={c('paper', 1)} />
        <path
          d="M14.5 1 V14.5 H1"
          stroke={c('device')}
          strokeWidth={2}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <path d="M1.75 15.5 V1" stroke={c('gold')} strokeWidth={2.5} strokeLinecap="butt" />
        <path d="M0.5 1.75 H15.5" stroke={c('magenta')} strokeWidth={2.5} strokeLinecap="butt" />
        <path d="M4.5 4.5 H8.5 L12.5 8.5 L8.5 12.5 L4.5 8.5 Z" fill={c('magenta')} />
        <circle cx={6.5} cy={6.5} r={1} fill="#fff" />
      </>
    ),
  },
  'detect-rooms-walls': {
    lg: () => (
      <>
        <Finder />
        <path d="M7 7 H16 V25 H7 Z" fill={c('green', 1)} />
        <path d="M16 7 H25 V15 H16 Z" fill={c('gold', 1)} />
        <path d="M16 15 H25 V25 H16 Z" fill={c('violet', 1)} />
        <path
          d="M7 7 H25 V25 H7 Z M16 7 V25 M16 15 H25"
          stroke={c('device')}
          strokeWidth={3}
          strokeLinejoin="miter"
        />
      </>
    ),
    sm: () => (
      <>
        <Finder />
        <path d="M4 4 H8 V12 H4 Z" fill={c('green', 1)} />
        <path d="M8 4 H12 V12 H8 Z" fill={c('gold', 1)} />
        <path
          d="M4 4 H12 V12 H4 Z M8 4 V12"
          stroke={c('device')}
          strokeWidth={1.5}
          strokeLinejoin="miter"
        />
      </>
    ),
  },
  'detect-slab': {
    lg: () => (
      <>
        <Finder />
        <g transform="translate(1.5 0)">
          <Slab p={slabL} h={3.2} />
        </g>
      </>
    ),
    sm: () => (
      <>
        <Finder />
        <g transform="translate(0.75 0)">
          <Slab p={slabS} h={4} />
        </g>
      </>
    ),
  },
  'visual-search': {
    lg: () => (
      <>
        <R x={18.5} y={1.5} w={12} h={12} r={1} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Lamp x={24.5} y={7.5} r={3.5} />
        <R x={1.5} y={18.5} w={12} h={12} r={1} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Lamp x={7.5} y={24.5} r={3.5} />
        <Lens x={13} y={13} r={9.5} l={7}>
          <Lamp x={13} y={13} r={5} w={2} />
        </Lens>
      </>
    ),
    sm: () => (
      <>
        <rect x={10} y={0} width={6} height={6} fill={c('blue')} />
        <rect x={0} y={10} width={6} height={6} fill={c('blue')} />
        <Lens x={6.75} y={6.75} r={5} l={4}>
          <Lamp x={6.75} y={6.75} r={2.5} w={1} />
        </Lens>
      </>
    ),
  },
  'export-project': {
    lg: () => (
      <>
        <Folder x={1.5} y={8.5} w={25} h={22} />
        <Arrow from={[13, 21]} to={[30, 2.5]} w={4} head={8.5} />
      </>
    ),
    sm: () => (
      <>
        <Folder x={0.5} y={4.5} w={13} h={11} front={3} />
        <Arrow from={[6, 11.5]} to={[15.25, 1.25]} w={2.25} head={4.5} />
      </>
    ),
  },
  projects: {
    lg: () => (
      <Folder x={1.5} y={7.5} w={29} h={23} front={9}>
        <R x={6.5} y={1.5} w={19} h={20} r={1} hue="blue" />
        <path
          d="M10 18 V5.5 H22 V18 M10 11.5 H14 M18 11.5 H22"
          stroke="#fff"
          strokeWidth={2}
          strokeLinejoin="miter"
        />
      </Folder>
    ),
    sm: () => (
      <Folder x={0.5} y={4.5} w={15} h={11} front={4}>
        <R x={3.5} y={0.5} w={9} h={9} hue="blue" />
        <path d="M6 9 V3 H10 V9" stroke="#fff" strokeWidth={1.25} strokeLinejoin="miter" />
      </Folder>
    ),
  },
  'bring-in-issue': {
    lg: () => (
      <>
        <Drawing x={8.5} y={8.5} w={22} h={15} />
        <Drawing x={1.5} y={14.5} w={23} h={16} />
        <Arrow from={[10.5, 1.5]} to={[10.5, 25.5]} w={4} head={8.5} />
      </>
    ),
    sm: () => (
      <>
        <Drawing x={4.5} y={4.5} w={11} h={8} />
        <Drawing x={0.5} y={7.5} w={12} h={8} />
        <Arrow from={[5, 0.5]} to={[5, 13]} w={2.25} head={4.5} />
      </>
    ),
  },
  'drawing-register': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path d="M1.5 9.5 V3 Q1.5 1.5 3 1.5 H29 Q30.5 1.5 30.5 3 V9.5 Z" {...solid('slate', 3)} />
        <Bars
          t={2.5}
          color={c('paper', 1)}
          rows={[
            [5, 5.5, 8],
            [16, 5.5, 11],
          ]}
        />
        {[12.5, 18.5, 24.5].map((y) => (
          <R key={y} x={5.5} y={y} w={6} h={3} hue="blue" tone={1} stroke={c('blue', 3)} />
        ))}
        <Bars
          t={2}
          rows={[
            [15, 14, 12],
            [15, 20, 9],
            [15, 26, 12],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <R x={0.5} y={0.5} w={15} h={3} hue="slate" tone={3} />
        <path d="M2.5 5.5 h4 v3 h-4 Z M2.5 10.5 h4 v3 h-4 Z" fill={c('blue')} />
        <Bars
          t={1.5}
          rows={[
            [8, 7, 5.5],
            [8, 12, 5.5],
          ]}
        />
      </>
    ),
  },
}
