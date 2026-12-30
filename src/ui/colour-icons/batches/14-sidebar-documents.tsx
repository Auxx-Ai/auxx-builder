import {
  ArcArrow,
  Bars,
  Box,
  c,
  ghost,
  type Hue,
  type IconDrawings,
  iso,
  R,
  Sheet,
  Stroke,
  solid,
  useSmall,
} from '../kit'

/**
 * Sidebar rows: 14 to 16 px beside gray text, so the small drawing is the icon. Every document is
 * the same portrait page (4.5 to 27.5 large, 2.5 to 13.5 small) and differs by one bold cue.
 */

/** The dollar of the reference cost book, for a coin of radius 6 around the origin. */
const DOLLAR =
  'M2.5 -2.4 Q1.7 -3.4 0 -3.4 Q-2.3 -3.4 -2.3 -1.7 Q-2.3 -0.2 0 0 Q2.4 0.2 2.4 1.8 Q2.4 3.5 0 3.5 Q-1.8 3.5 -2.6 2.4 M0 -4.6 V4.7'

/** The reference set's gold coin on its own; small, the dollar is one bar. */
export function Coin({ x, y, r, hue = 'gold' }: { x: number; y: number; r: number; hue?: Hue }) {
  const small = useSmall()
  const k = r / 6
  return (
    <g>
      <circle cx={x} cy={y} r={r} {...solid(hue, 1)} />
      {small ? (
        <path d={`M${x} ${y - r / 2} V${y + r / 2}`} stroke={c(hue, 'e')} strokeWidth={1.5} />
      ) : (
        <path
          d={DOLLAR}
          transform={`translate(${x} ${y}) scale(${k})`}
          stroke={c(hue, 'e')}
          strokeWidth={1.35 / Math.sqrt(k)}
        />
      )}
    </g>
  )
}

/** A hard hat from the front: `x` its left end, `y` the underside of its brim, `w` its width. */
export function Hat({ x, y, w, hue = 'gold' }: { x: number; y: number; w: number; hue?: Hue }) {
  const small = useSmall()
  const brim = small ? 2 : w * 0.14
  const inset = small ? 1.5 : w * 0.11
  const r = w / 2 - inset
  const top = y - brim
  const cx = x + w / 2
  const rib = w * 0.11
  return (
    <g>
      <path
        {...solid(hue, small ? 1 : 2)}
        d={`M${cx - r} ${top} A${r} ${r} 0 0 1 ${cx + r} ${top} Z`}
      />
      {!small && (
        <path
          {...solid(hue, 1)}
          d={`M${cx - rib} ${top} V${top - r + 0.4} Q${cx - rib} ${top - r - 1.2} ${cx} ${top - r - 1.2} Q${cx + rib} ${top - r - 1.2} ${cx + rib} ${top - r + 0.4} V${top} Z`}
        />
      )}
      <R x={x} y={top} w={w} h={brim} r={brim / 2} hue={hue} tone={small ? 2 : 1} />
    </g>
  )
}

/** A house from the front, `w` wide, its ridge at (cx, y): the Design document and Home. */
export function FrontHouse({ cx, y, w, h }: { cx: number; y: number; w: number; h: number }) {
  const small = useSmall()
  const eave = y + h * 0.5
  const wall = w * 0.38
  const door = w * 0.12
  return (
    <g>
      <path
        {...solid('plaster', small ? 2 : 1)}
        d={`M${cx - wall} ${eave - 1} H${cx + wall} V${y + h} H${cx - wall} Z`}
      />
      <path
        {...solid('wood')}
        d={`M${cx - door} ${y + h} V${y + h * 0.66} H${cx + door} V${y + h} Z`}
      />
      <path {...solid('roof')} d={`M${cx} ${y} L${cx + w / 2} ${eave} H${cx - w / 2} Z`} />
    </g>
  )
}

const page = <Sheet x={4.5} y={1.5} w={23} h={29} fold={7} />
const pageS = <Sheet x={2.5} y={0.5} w={11} h={15} fold={4} />

/** `PDF` in strokes, 6 high, in the reference band of the large page. */
const PDF_LETTERS =
  'M7 23 V17 H9.25 A1.75 1.75 0 0 1 9.25 20.5 H7 M14 17 V23 H15.25 A3 3 0 0 0 15.25 17 Z M22 23 V17 H26 M22 20 H25.2'

/** The drawing sheet: landscape, a slate title strip on the right, blue line work. */
function Drawing({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const small = useSmall()
  const strip = small ? 3 : 5
  const m = small ? 2 : 3.5
  const [l, t, r, b] = [x + m, y + m, x + w - strip - (small ? 1 : 3), y + h - m]
  const mid = small ? Math.floor((l + r) / 2) + 0.5 : l + (r - l) * 0.55
  return (
    <g>
      <Sheet x={x} y={y} w={w} h={h} />
      <rect x={x + w - strip} y={y} width={strip} height={h} {...solid('slate', small ? 2 : 1)} />
      <path
        stroke={c('blue', 3)}
        strokeWidth={small ? 1 : 2}
        strokeLinejoin="miter"
        d={
          small
            ? `M${l} ${t} H${r} V${b} H${l} Z M${mid} ${t} V${b}`
            : `M${l} ${t} H${r} V${b} H${l} Z M${mid} ${t} V${(t + b) / 2} H${r}`
        }
      />
    </g>
  )
}

/** Part of a ring, from a0 to a1 degrees clockwise on screen, 0 to the right. */
const sector = (cx: number, cy: number, ri: number, ro: number, a0: number, a1: number) => {
  const at = (a: number, r: number) =>
    `${(cx + r * Math.cos((a * Math.PI) / 180)).toFixed(2)} ${(cy + r * Math.sin((a * Math.PI) / 180)).toFixed(2)}`
  return `M${at(a0, ro)} A${ro} ${ro} 0 0 1 ${at(a1, ro)} L${at(a1, ri)} A${ri} ${ri} 0 0 0 ${at(a0, ri)} Z`
}

export const ICONS: IconDrawings = {
  'doc-project': {
    lg: () => (
      <>
        <Sheet x={9.5} y={1.5} w={20} h={24} />
        <Sheet x={2.5} y={6.5} w={20} h={24} />
        <R x={2.5} y={6.5} w={20} h={6} r={1} hue="blue" />
        <Bars
          rows={[
            [6, 17.5, 13],
            [6, 21.5, 13],
            [6, 25.5, 8],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={5.5} y={0.5} w={9} h={12} />
        <Sheet x={1.5} y={3.5} w={10} h={12} />
        <R x={1.5} y={3.5} w={10} h={3} hue="blue" />
        <Bars
          rows={[
            [3, 9.5, 7],
            [3, 12.5, 5],
          ]}
        />
      </>
    ),
  },
  'doc-folder-open': {
    lg: () => (
      <>
        <path
          {...solid('gold', 3)}
          d="M1.5 26 V6 Q1.5 4.5 3 4.5 H10.5 L13.5 7.5 H24 Q25.5 7.5 25.5 9 V26 Z"
        />
        <R x={5.5} y={10.5} w={17} h={12} hue="paper" tone={1} />
        <path
          {...solid('gold', 1)}
          d="M2 27.5 L6.8 15.5 Q7.2 14.5 8.3 14.5 H29.6 Q30.9 14.5 30.4 15.7 L26.1 26.5 Q25.7 27.5 24.6 27.5 Z"
        />
        <path d="M8 16 H29" stroke={c('gold', 0)} strokeWidth={1.25} />
        <path d="M3.6 25 H26" stroke={c('gold')} strokeWidth={3} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('gold', 3)} d="M1.5 13.5 V2.5 H5.5 L7 4 H12.5 V13.5 Z" />
        <rect x={3.5} y={5} width={7.5} height={4} fill={c('paper', 1)} />
        <path {...solid('gold', 1)} d="M1.5 13.5 L4.5 7.5 H15.5 L12.5 13.5 Z" />
      </>
    ),
  },
  'doc-pdf': {
    lg: () => (
      <>
        {page}
        <Bars
          rows={[
            [8.5, 7, 8],
            [8.5, 11, 12],
          ]}
        />
        <R x={1.5} y={14.5} w={29} h={11} r={1.5} hue="red" />
        <path d={PDF_LETTERS} stroke={c('paper', 0)} strokeWidth={1.9} />
      </>
    ),
    sm: () => (
      <>
        {pageS}
        <R x={0.5} y={6.5} w={15} h={6} r={0.75} hue="red" />
        <path d="M3 9.5 H13" stroke={c('red', 0)} strokeWidth={1} strokeLinecap="butt" />
      </>
    ),
  },
  'doc-sheet': {
    lg: () => <Drawing x={1.5} y={4.5} w={29} h={23} />,
    sm: () => <Drawing x={0.5} y={2.5} w={15} h={11} />,
  },
  'doc-sheets': {
    lg: () => (
      <>
        <Sheet x={7.5} y={2.5} w={23} h={18} />
        <Sheet x={4.5} y={6.5} w={23} h={18} />
        <Drawing x={1.5} y={10.5} w={23} h={18} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={3.5} y={1.5} w={12} h={9} />
        <Drawing x={0.5} y={4.5} w={13} h={10} />
      </>
    ),
  },
  'doc-design': {
    lg: () => (
      <>
        {page}
        <FrontHouse cx={16} y={9} w={19} h={18} />
      </>
    ),
    sm: () => (
      <>
        {pageS}
        <path d="M5 8.5 H11 V13.5 H5 Z" fill={c('plaster', 3)} />
        <path d="M7 10.5 H9 V13.5 H7 Z" fill={c('roof', 'e')} />
        <path d="M8 4.5 L12.5 9 H3.5 Z" fill={c('roof')} />
      </>
    ),
  },
  'doc-estimate': {
    lg: () => (
      <>
        {page}
        <R x={7.5} y={10.5} w={17} h={16} hue="paper" tone={1} stroke={c('slate', 3)} />
        <R x={7.5} y={10.5} w={17} h={5} hue="green" />
        <path d="M8 21 H24 M18 16 V26" stroke={c('slate', 3)} />
        <Bars rows={[[8.5, 6, 8]]} />
      </>
    ),
    sm: () => (
      <>
        {pageS}
        <rect x={4} y={5.5} width={8} height={3} fill={c('green')} />
        <Bars
          t={1.25}
          rows={[
            [4, 10.6, 4],
            [9, 10.6, 3],
            [4, 13, 4],
            [9, 13, 3],
          ]}
        />
      </>
    ),
  },
  'doc-board': {
    lg: () => (
      <>
        <R x={1.5} y={2.5} w={29} h={27} r={1.5} hue="wood" />
        <R x={5.5} y={6.5} w={21} h={19} hue="card" tone={1} stroke={c('wood', 'e')} />
        <R x={8.5} y={9.5} w={8} h={11} hue="paper" tone={1} />
        <R x={17.5} y={13.5} w={7} h={8} hue="gold" tone={1} />
        <circle cx={12.5} cy={10} r={2} {...solid('red')} />
        <circle cx={21} cy={14} r={2} {...solid('red')} />
        <Bars
          t={1.25}
          rows={[
            [10, 14.5, 5],
            [10, 17.5, 5],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={15} h={13} r={0.75} hue="wood" />
        <rect x={3} y={4} width={10} height={8} fill={c('card', 3)} />
        <rect x={4} y={5} width={4} height={6} fill={c('paper', 1)} />
        <rect x={9} y={6} width={3} height={5} fill={c('gold', 1)} />
        <rect x={5} y={4} width={2} height={2} fill={c('red')} />
        <rect x={10} y={5} width={2} height={2} fill={c('red')} />
      </>
    ),
  },
  'doc-missing': {
    lg: () => (
      <>
        <path
          {...ghost()}
          strokeDasharray="3 2"
          d="M4.5 1.5 H20.5 L27.5 8.5 V30.5 H4.5 Z"
          strokeWidth={1.25}
        />
        <path
          d="M11.5 13.5 Q11.5 9 16 9 Q20.5 9 20.5 13 Q20.5 15.5 18 17 Q16 18.3 16 20.5"
          stroke={c('slate', 3)}
          strokeWidth={3.25}
        />
        <circle cx={16} cy={25.5} r={2.1} fill={c('slate', 3)} />
      </>
    ),
    sm: () => (
      <>
        <path {...ghost()} d="M2.5 0.5 H9.5 L13.5 4.5 V15.5 H2.5 Z" />
        <path
          d="M5.75 6.5 Q5.75 4.25 8 4.25 Q10.25 4.25 10.25 6.25 Q10.25 7.75 8 9 V9.75"
          stroke={c('slate', 3)}
          strokeWidth={1.75}
        />
        <circle cx={8} cy={12.6} r={1.15} fill={c('slate', 3)} />
      </>
    ),
  },
  recent: {
    lg: () => (
      <>
        <circle cx={16.5} cy={16} r={8.5} {...solid('paper', 1)} />
        <path d="M16.5 11 V16 L20.5 18.5" stroke={c('blue', 3)} strokeWidth={2.25} />
        <ArcArrow cx={16.5} cy={16} r={12.25} a0={60} a1={-205} w={3} head={6.5} />
      </>
    ),
    sm: () => (
      <>
        <circle cx={8.5} cy={8} r={5} fill={c('paper', 1)} />
        <ArcArrow cx={8.5} cy={8} r={5.75} a0={90} a1={-215} head={4} />
        <path d="M8.5 5 V8.25 L10.75 9.75" stroke={c('blue', 3)} strokeWidth={1.5} />
      </>
    ),
  },
  'est-outline': {
    lg: () => (
      <>
        <path d="M6 8 V26 H13 M6 16.5 H13" stroke={c('slate', 3)} strokeWidth={1.5} />
        <R x={2.5} y={2.5} w={7} h={7} r={1} hue="blue" />
        <R x={11.5} y={13.5} w={6} h={6} r={1} hue="blue" tone={1} />
        <R x={11.5} y={23.5} w={6} h={6} r={1} hue="blue" tone={1} />
        <Bars
          t={3}
          rows={[
            [13, 6, 17],
            [21, 16.5, 9],
            [21, 26.5, 9],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <path d="M2 3 V14 H6 M2 8 H6" stroke={c('slate')} strokeWidth={2} strokeLinejoin="miter" />
        <rect x={0} y={0} width={5} height={4} fill={c('blue', 3)} />
        <rect x={5} y={6} width={4} height={4} fill={c('blue')} />
        <rect x={5} y={12} width={4} height={4} fill={c('blue')} />
        <Bars
          t={2}
          rows={[
            [7, 2, 9],
            [11, 8, 5],
            [11, 14, 5],
          ]}
        />
      </>
    ),
  },
  'est-view': {
    lg: () => (
      <>
        <path {...solid('blue', 1)} d="M2.5 9 V4 Q2.5 2.5 4 2.5 H12 Q13.5 2.5 13.5 4 V9 Z" />
        <R x={1.5} y={7.5} w={29} h={22} r={1} hue="paper" tone={1} />
        <rect x={2} y={19} width={28} height={5} fill={c('blue', 1)} />
        <path d="M2 19 H30 M2 24 H30 M11.5 13 V29 M21 13 V29" stroke={c('slate', 2)} />
        <R x={1.5} y={7.5} w={29} h={6} r={1} hue="blue" />
        <rect x={1.5} y={7.5} width={29} height={22} rx={1} stroke={c('paper', 'e')} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('blue', 1)} d="M1.5 4.5 V1.5 H6.5 V4.5 Z" />
        <R x={0.5} y={4.5} w={15} h={10} hue="paper" tone={1} />
        <rect x={1} y={9} width={14} height={3} fill={c('blue', 1)} />
        <path d="M5.5 7 V14 M10.5 7 V14" stroke={c('slate', 2)} />
        <R x={0.5} y={4.5} w={15} h={3} hue="blue" />
      </>
    ),
  },
  'est-rates': {
    lg: () => (
      <>
        <Hat x={1.5} y={20} w={27} />
        <Coin x={22.75} y={22.75} r={7.75} hue="green" />
      </>
    ),
    sm: () => (
      <>
        <Hat x={0.5} y={10.5} w={13} />
        <circle cx={11.25} cy={11} r={4.25} {...solid('green')} />
        <path d="M11.25 9 V13" stroke={c('green', 0)} strokeWidth={1.5} />
      </>
    ),
  },
  'est-variables': {
    lg: () => (
      <path
        {...solid('blue')}
        d="M4.5 1.5 H26.5 V10.5 H22.5 L21.2 7 H13 L20 16 L13 25 H22 L23.5 21 H27.5 V30.5 H4.5 V26.5 L12.3 16 L4.5 5.5 Z"
      />
    ),
    sm: () => (
      <path
        fill={c('blue', 3)}
        d="M2 1 H13.5 V5.5 H11.25 L10.75 3.5 H6.5 L10 8 L6.5 12.5 H11 L11.5 10.5 H14 V15 H2 V12.75 L5.75 8 L2 3.25 Z"
      />
    ),
  },
  'est-quantities': {
    lg: () => (
      <>
        <path
          {...solid('green', 1)}
          stroke={c('green', 3)}
          strokeWidth={2}
          d="M4 4 H18 V14 H28 V28 H4 Z"
        />
        <path
          d="M5.5 14 L14 5.5 M5.5 24 L16.5 13 M11.5 26.5 L22.5 15.5 M21 26.5 L26.5 21"
          stroke={c('green')}
          strokeWidth={1.25}
        />
        {[
          [4, 4],
          [18, 4],
          [28, 28],
          [4, 28],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r={2.6} {...solid('violet')} />
        ))}
      </>
    ),
    sm: () => (
      <>
        <path
          fill={c('green', 1)}
          stroke={c('green', 3)}
          strokeWidth={1.25}
          d="M2.5 2.5 H9 V7 H13.5 V13.5 H2.5 Z"
        />
        {[
          [2.5, 2.5],
          [9, 2.5],
          [13.5, 13.5],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r={2} fill={c('violet', 3)} />
        ))}
      </>
    ),
  },
  'est-specifications': {
    lg: () => (
      <>
        <R x={4.5} y={1.5} w={24} h={29} r={1.5} hue="blue" />
        <path
          {...solid('blue', 3)}
          d="M6 1.5 H11.5 V30.5 H6 Q4.5 30.5 4.5 29 V3 Q4.5 1.5 6 1.5 Z"
        />
        <R x={14.5} y={6.5} w={11} h={9} hue="paper" tone={1} stroke={c('blue', 'e')} />
        <Bars
          t={1.5}
          rows={[
            [16.5, 9.5, 7],
            [16.5, 12.5, 5],
          ]}
        />
        {[7, 16, 25].map((y) => (
          <circle key={y} cx={8} cy={y} r={1.6} fill={c('paper', 0)} />
        ))}
      </>
    ),
    sm: () => (
      <>
        <R x={1.5} y={0.5} w={13} h={15} r={0.75} hue="blue" />
        <rect x={2} y={1} width={3.5} height={14} fill={c('blue', 'e')} />
        <rect x={7} y={3} width={6} height={4.5} fill={c('paper', 1)} />
        {[3, 7, 11].map((y) => (
          <rect key={y} x={3} y={y} width={1.5} height={2} fill={c('paper', 0)} />
        ))}
      </>
    ),
  },
  'est-sources': {
    lg: () => (
      <g
        transform="translate(16 16) rotate(-45) scale(0.86) translate(-16 -16)"
        strokeLinecap="butt"
      >
        <Stroke
          hue="slate"
          tone={3}
          w={3.25}
          d="M2.5 11 H13 A5 5 0 0 1 13 21 H2.5 A5 5 0 0 1 2.5 11 Z"
        />
        <Stroke hue="blue" w={3.25} d="M19 11 H29.5 A5 5 0 0 1 29.5 21 H19 A5 5 0 0 1 19 11 Z" />
        <Stroke hue="slate" tone={3} w={3.25} d="M10 21 H13 A5 5 0 0 0 18 16" />
      </g>
    ),
    sm: () => (
      <g
        transform="translate(8 8) rotate(-45) scale(0.87) translate(-8 -8)"
        strokeLinecap="butt"
        strokeWidth={2}
      >
        <path
          stroke={c('slate', 3)}
          d="M1 5.25 H6.25 A2.75 2.75 0 0 1 6.25 10.75 H1 A2.75 2.75 0 0 1 1 5.25 Z"
        />
        <path
          stroke={c('blue', 3)}
          d="M9.75 5.25 H15 A2.75 2.75 0 0 1 15 10.75 H9.75 A2.75 2.75 0 0 1 9.75 5.25 Z"
        />
        <path stroke={c('slate', 3)} d="M5 10.75 H6.25 A2.75 2.75 0 0 0 9 8" />
      </g>
    ),
  },
  'est-variants': {
    lg: () => (
      <>
        <path
          d="M5.5 11 V14 Q5.5 18.5 10 18.5 H22 Q26.5 18.5 26.5 14 V11 M16 11 V24"
          stroke={c('slate', 3)}
          strokeWidth={2}
        />
        <R x={1.5} y={2.5} w={8} h={9} r={1} hue="slate" tone={1} />
        <R x={12} y={2.5} w={8} h={9} r={1} hue="blue" />
        <R x={22.5} y={2.5} w={8} h={9} r={1} hue="slate" tone={1} />
        <circle cx={16} cy={26} r={4} {...solid('slate', 3)} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M3 5 V9 H13 V5 M8 5 V12"
          stroke={c('slate')}
          strokeWidth={2}
          strokeLinejoin="miter"
        />
        <rect x={1} y={1} width={4} height={5} fill={c('slate', 3)} />
        <rect x={6} y={1} width={4} height={5} fill={c('blue')} />
        <rect x={11} y={1} width={4} height={5} fill={c('slate', 3)} />
        <circle cx={8} cy={13} r={2.5} fill={c('slate', 3)} />
      </>
    ),
  },
  'est-scenarios': {
    lg: () => (
      <>
        <R x={14.5} y={1.5} w={4} h={29} r={1} hue="wood" />
        <path {...solid('gold')} d="M4.5 4.5 H25 L30.5 9 L25 13.5 H4.5 Z" />
        <path {...solid('blue')} d="M27.5 16.5 H7 L1.5 21 L7 25.5 H27.5 Z" />
        <path d="M8.5 9 H22" stroke={c('gold', 0)} strokeWidth={2} />
        <path d="M10 21 H23.5" stroke={c('blue', 0)} strokeWidth={2} />
      </>
    ),
    sm: () => (
      <>
        <rect x={7} y={0.5} width={2} height={15} fill={c('wood', 3)} />
        <path {...solid('gold')} d="M2.5 1.5 H12.5 L15 4 L12.5 6.5 H2.5 Z" />
        <path {...solid('blue')} d="M13.5 8 H3.5 L1 10.5 L3.5 13 H13.5 Z" />
      </>
    ),
  },
  'est-scope': {
    lg: () => (
      <>
        <path {...solid('gold', 1)} d="M2.5 2.5 H29.5 V21.5 L21.5 29.5 H2.5 Z" />
        <path {...solid('gold', 3)} d="M29.5 21.5 H21.5 V29.5 Z" />
        <Bars
          t={2.25}
          color={c('gold', 3)}
          rows={[
            [7, 9, 18],
            [7, 14.5, 18],
            [7, 20, 11],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('gold', 1)} d="M1.5 1.5 H14.5 V10.5 L10.5 14.5 H1.5 Z" />
        <path {...solid('gold', 3)} d="M14.5 10.5 H10.5 V14.5 Z" />
        <Bars
          t={1.5}
          color={c('gold', 3)}
          rows={[
            [4, 5, 8],
            [4, 8.5, 5],
          ]}
        />
      </>
    ),
  },
  'est-budget': {
    lg: () => (
      <>
        <path {...solid('green')} d={sector(16, 19, 7.5, 14.5, 150, 230)} />
        <path {...solid('gold')} d={sector(16, 19, 7.5, 14.5, 230, 310)} />
        <path {...solid('red')} d={sector(16, 19, 7.5, 14.5, 310, 390)} />
        <Stroke hue="device" w={2.25} d="M16 19 L22.5 11" />
        <circle cx={16} cy={19} r={3.25} {...solid('device')} />
      </>
    ),
    sm: () => (
      <>
        <path fill={c('green')} d={sector(8, 9.5, 4, 7.5, 150, 226)} />
        <path fill={c('gold')} d={sector(8, 9.5, 4, 7.5, 234, 306)} />
        <path fill={c('red')} d={sector(8, 9.5, 4, 7.5, 314, 390)} />
        <path d="M8 9.75 L10.75 6" stroke={c('device', 2)} strokeWidth={1.75} />
        <circle cx={8} cy={9.75} r={2} fill={c('device', 2)} />
      </>
    ),
  },
  'est-next-step': {
    lg: () => (
      <>
        <path {...solid('green')} d="M7.5 3.5 H30 L24.5 11 L30 18.5 H7.5 Z" />
        <path d="M9 5 H26.5" stroke={c('green', 1)} strokeWidth={1.25} />
        <R x={4.5} y={1.5} w={4} h={28} r={1} hue="slate" tone={3} />
        <R x={1.5} y={27.5} w={10} h={3} r={1} hue="slate" />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('green')} d="M4 1.5 H14.5 L12 5.25 L14.5 9 H4 Z" />
        <rect x={2} y={0.5} width={2} height={15} fill={c('slate', 'e')} />
      </>
    ),
  },
  'est-left-out': {
    lg: () => (
      <>
        <Box p={iso(12.9, 11.2, 1.14)} b={[0, 0, 0, 10, 10, 8.5]} hue="slate" />
        <circle cx={22.25} cy={22.25} r={6.5} fill={c('paper', 1)} />
        <Stroke
          hue="red"
          w={2.75}
          d="M17.65 17.65 L26.85 26.85 M28.75 22.25 A6.5 6.5 0 1 1 15.75 22.25 A6.5 6.5 0 1 1 28.75 22.25"
        />
      </>
    ),
    sm: () => (
      <>
        <Box p={iso(6.5, 5.6, 0.57)} b={[0, 0, 0, 10, 10, 8.5]} hue="slate" />
        <circle cx={11} cy={11} r={3.6} fill={c('paper', 1)} stroke={c('red')} strokeWidth={1.75} />
        <path d="M8.6 8.6 L13.4 13.4" stroke={c('red')} strokeWidth={1.75} />
      </>
    ),
  },
}
