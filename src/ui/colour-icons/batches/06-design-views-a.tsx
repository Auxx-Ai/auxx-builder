import {
  Arrow,
  Bars,
  c,
  Face,
  type IconDrawings,
  isoFit,
  Path3,
  Plus,
  type Proj,
  pts,
  R,
  rect,
  Sheet,
  solid,
  Stroke,
} from '../kit'

/**
 * Design views, first half: the views themselves, sheets, match lines, view graphics.
 * Shared: the plan (dark cut walls on paper), the drawing sheet with its title strip, the match
 * line (a heavy blue dash-dot).
 */

const hl = isoFit([-0.8, -0.4, 0, 8.8, 7.8, 9.9])
const hs = isoFit([-0.8, -0.2, 0, 8.8, 7.8, 9.9], 16)

/** The 3D view's house: `roof`'s gable on taller plaster walls, with a door. */
function House({ p, fine }: { p: Proj; fine: boolean }) {
  return (
    <g>
      <Face p={p} at={{ y: 7 }} points={rect(0, 0, 8, 5.2)} {...solid('plaster')} />
      <Face
        p={p}
        at={{ x: 8 }}
        points={[
          [0.2, 0],
          [7, 0],
          [7, 5],
          [3.7, 9.1],
          [0.2, 5],
        ]}
        {...solid('plaster', 3)}
      />
      {fine && (
        <>
          <Face p={p} at={{ y: 7 }} points={rect(1, 0, 3.2, 3.6)} {...solid('wood')} />
          <Face p={p} at={{ y: 7 }} points={rect(4.6, 1.5, 7, 3.6)} {...solid('glass', 1)} />
        </>
      )}
      {fine ? (
        <Face p={p} at={{ x: 8 }} points={rect(2.4, 2.4, 5, 5)} {...solid('glass', 1)} />
      ) : (
        <Face p={p} at={{ y: 7 }} points={rect(2.6, 0, 5.4, 3.2)} fill={c('wood', 3)} />
      )}
      <polygon
        {...solid('roof')}
        points={pts(p(-0.8, 7.8, 4.4), p(8.8, 7.8, 4.4), p(8.8, 3.7, 9.9), p(-0.8, 3.7, 9.9))}
      />
      {fine &&
        [1 / 3, 2 / 3].map((t) => (
          <Path3
            key={t}
            p={p}
            v={[
              [-0.5, 7.8 - 4.1 * t, 4.4 + 5.5 * t],
              [8.6, 7.8 - 4.1 * t, 4.4 + 5.5 * t],
            ]}
            stroke={c('roof', 1)}
            strokeWidth={0.8}
          />
        ))}
      <polygon
        {...solid('roof', 3)}
        points={pts(
          p(8.8, 7.8, 4.4),
          p(8.8, 3.7, 9.9),
          p(8.8, -0.4, 4.4),
          p(8.8, 0.4, 4.4),
          p(8.8, 3.7, 8.7),
          p(8.8, 7, 4.4),
        )}
      />
    </g>
  )
}

/** Cut walls in plan. */
const Walls = ({ d, w }: { d: string; w: number }) => (
  <path d={d} stroke={c('device')} strokeWidth={w} strokeLinecap="butt" strokeLinejoin="miter" />
)

/** The match line, vertical or as `d` runs. */
const Match = ({ d, w, dash }: { d: string; w: number; dash: string }) => (
  <path d={d} stroke={c('blue', 3)} strokeWidth={w} strokeDasharray={dash} strokeLinecap="butt" />
)

/** A drawing sheet: landscape paper, a slate title strip on the right. */
const Drawing = ({ y, h, small }: { y: number; h: number; small?: boolean }) =>
  small ? (
    <>
      <Sheet x={0.5} y={y} w={15} h={h} />
      <rect x={12} y={y + 0.5} width={3} height={h - 1} fill={c('slate')} />
    </>
  ) : (
    <>
      <Sheet x={1.5} y={y} w={29} h={h} />
      <path
        {...solid('slate', 1)}
        d={`M24.5 ${y} H29 Q30.5 ${y} 30.5 ${y + 1.5} V${y + h - 1.5} Q30.5 ${y + h} 29 ${y + h} H24.5 Z`}
      />
      <path
        d={`M26 ${y + h - 7} h3 M26 ${y + h - 4} h3`}
        stroke={c('slate', 3)}
        strokeWidth={1.5}
        strokeLinecap="butt"
      />
    </>
  )

const Print = ({ x, y, r, k = 1 }: { x: number; y: number; r: number; k?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${r}) scale(${k})`}>
    <path
      {...solid('slate', 3)}
      d="M0 -11 C4.6 -11 5.8 -7 5.3 -3 C4.9 0 3.7 1.5 3.4 3.5 H-3.4 C-3.6 1 -5.2 -1 -5.2 -4.5 C-5.2 -8.5 -3.4 -11 0 -11 Z"
    />
    <path {...solid('slate', 3)} d="M-3.2 6 H3.2 V8.3 A3.2 3.2 0 0 1 -3.2 8.3 Z" />
    <path d="M-2.8 -7 H2.9 M-3 -3.8 H3 M-2 -0.6 H2.2" stroke={c('slate', 1)} strokeWidth={1.1} />
  </g>
)
const PrintS = ({ x, y }: { x: number; y: number }) => (
  <path
    transform={`translate(${x} ${y})`}
    fill={c('slate', 3)}
    d="M0 3.5 C0 1.25 1.25 0 3 0 C4.75 0 6 1.25 6 3.5 C6 5.25 5.25 6 5.25 7.25 H0.75 C0.75 6 0 5.25 0 3.5 Z M0.75 8.25 H5.25 V9 A2.25 2.25 0 0 1 0.75 9 Z"
  />
)

export const ICONS: IconDrawings = {
  'ceiling-view': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <rect x={7} y={7} width={18} height={18} fill={c('tile', 1)} />
        <rect x={7.5} y={7.5} width={5.5} height={5.5} fill={c('gold', 2)} />
        <rect x={19} y={19} width={5.5} height={5.5} fill={c('gold', 2)} />
        <path d="M13 7 V25 M19 7 V25 M7 13 H25 M7 19 H25" stroke={c('tile', 3)} strokeWidth={1} />
        <Walls d="M6 6 H26 V26 H6 Z" w={3} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={4} y={4} width={8} height={8} fill={c('tile', 2)} />
        <rect x={4} y={4} width={3.5} height={3.5} fill={c('gold', 2)} />
        <rect x={8.5} y={8.5} width={3.5} height={3.5} fill={c('gold', 2)} />
        <path d="M8 4 V12 M4 8 H12" stroke={c('tile', 'e')} strokeWidth={0.75} />
        <Walls d="M3 3 H13 V13 H3 Z" w={2} />
      </>
    ),
  },
  'iso-view': { lg: () => <House p={hl} fine />, sm: () => <House p={hs} fine={false} /> },
  'sections-view': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path
          {...solid('soil', 2)}
          d="M1.5 23.5 H30.5 V29 Q30.5 30.5 29 30.5 H3 Q1.5 30.5 1.5 29 Z"
        />
        <path d="M8 14 L16 7.5 L24 14 V22 H8 Z" fill={c('plaster', 2)} />
        <Walls d="M8 13 V22 H24 V13" w={3} />
        <Stroke hue="roof" w={3} d="M5 15 L16 6 L27 15" />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={1} y={11} width={14} height={4} fill={c('soil')} />
        <path d="M4 7 L8 4 L12 7 V10 H4 Z" fill={c('plaster', 2)} />
        <Walls d="M4 7 V10.5 H12 V7" w={1.75} />
        <path d="M2.75 7.5 L8 3.25 L13.25 7.5" stroke={c('roof')} strokeWidth={2} />
      </>
    ),
  },
  'elevations-view': {
    lg: () => (
      <>
        <path d="M16 1.5 L30.5 16 L16 30.5 L1.5 16 Z" fill={c('blue', 3)} stroke={c('blue', 'e')} />
        <circle cx={16} cy={16} r={8.5} fill={c('blue', 0)} stroke={c('blue', 'e')} />
        <path d="M10 10 L22 22 M22 10 L10 22" stroke={c('blue', 3)} strokeWidth={1.5} />
      </>
    ),
    sm: () => (
      <>
        <path d="M8 0.25 L15.75 8 L8 15.75 L0.25 8 Z" fill={c('blue', 3)} />
        <circle cx={8} cy={8} r={4} fill={c('blue', 0)} />
        <path d="M8 5 V11 M5 8 H11" stroke={c('blue', 3)} strokeWidth={1} />
      </>
    ),
  },
  walk: {
    lg: () => (
      <>
        <Print x={8.5} y={18.7} r={-6} />
        <Print x={23.5} y={12.8} r={6} />
      </>
    ),
    sm: () => (
      <>
        <PrintS x={1} y={4.5} />
        <PrintS x={9} y={0.25} />
      </>
    ),
  },
  'new-sheet': {
    lg: () => (
      <>
        <Drawing y={4.5} h={23} />
        <Plus x={13} y={16} r={8} />
      </>
    ),
    sm: () => (
      <>
        <Drawing y={2.5} h={11} small />
        <Plus x={6.25} y={8} r={3.75} />
      </>
    ),
  },
  'place-view': {
    lg: () => (
      <>
        <Drawing y={9.5} h={21} />
        <R
          x={4.5}
          y={13.5}
          w={17}
          h={14}
          hue="blue"
          tone={1}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <Arrow from={[13, 1.5]} to={[13, 21.5]} w={4} head={8} />
      </>
    ),
    sm: () => (
      <>
        <Drawing y={5.5} h={10} small />
        <R x={2.5} y={7.5} w={8} h={6} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Arrow from={[6.5, 0.5]} to={[6.5, 12]} w={2} head={4} />
      </>
    ),
  },
  'match-line': {
    lg: () => (
      <>
        <rect x={3} y={5} width={26} height={22} fill={c('paper', 1)} />
        <Walls d="M3 5.5 H29 V26.5 H3 Z M3 16 H9 M23 16 H29" w={3} />
        <rect x={13} y={0.5} width={6} height={31} fill={c('blue', 1)} />
        <Match d="M16 0.5 V31.5" w={3} dash="8 2.5 2 2.5" />
      </>
    ),
    sm: () => (
      <>
        <rect x={1.5} y={3} width={13} height={10} fill={c('paper', 1)} />
        <Walls d="M1.5 3 H14.5 V13 H1.5 Z" w={2} />
        <rect x={6} y={0.5} width={4} height={15} fill={c('blue', 1)} />
        <Match d="M8 0.5 V15.5" w={2} dash="4 1.5 2 1.5" />
      </>
    ),
  },
  'view-reference': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={24} h={24} />
        <Walls d="M16 6 H6 V21 H12" w={3} />
        <Match d="M20.5 2 V16" w={2} dash="6 2 1.5 2" />
        <R x={8.5} y={14.5} w={22} h={14} r={2} hue="blue" tone={2} stroke={c('blue', 'e')} />
        <path d="M21.5 17.5 L17.5 25.5" stroke={c('paper', 1)} strokeWidth={2} />
        <Bars
          color={c('paper', 1)}
          t={3}
          rows={[
            [11.5, 21.5, 4.5],
            [23, 21.5, 4.5],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={12} h={12} />
        <Walls d="M9 3 H3 V10" w={2} />
        <R x={4.5} y={7.5} w={11} h={7} r={1} hue="blue" tone={2} stroke={c('blue', 3)} />
        <path d="M10.75 9 L9.25 13" stroke={c('paper', 1)} strokeWidth={1.25} />
        <Bars
          color={c('paper', 1)}
          t={2}
          rows={[
            [6, 11, 2],
            [12, 11, 2],
          ]}
        />
      </>
    ),
  },
  elevation: {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={6} hue="slate" tone={3} />
        <path d="M16 9 L22.3 17.1 V22 H9.7 V17.1 Z" fill={c('blue', 3)} stroke={c('blue', 'e')} />
        <circle
          cx={16}
          cy={22}
          r={7.75}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.75}
        />
        <circle cx={16} cy={22} r={2.5} fill={c('blue', 3)} />
      </>
    ),
    sm: () => (
      <>
        <rect x={0.5} y={0.5} width={15} height={3} fill={c('slate', 3)} />
        <path d="M8 4.25 L11.6 9 V11 H4.4 V9 Z" fill={c('blue', 3)} />
        <circle
          cx={8}
          cy={11.25}
          r={3.75}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.25}
        />
        <circle cx={8} cy={11.25} r={1.25} fill={c('blue', 3)} />
      </>
    ),
  },
  'split-at-match-lines': {
    lg: () => (
      <>
        <path d="M3 3 H12 V19 H3 Z M20 3 H29 V19 H20 Z" fill={c('paper', 1)} />
        <Walls d="M12 3 H3 V19 H12 M20 3 H29 V19 H20" w={3} />
        <Match d="M12 0.5 V21.5 M20 0.5 V21.5" w={2.5} dash="6 2 1.5 2" />
        <Arrow from={[14, 26.5]} to={[1.5, 26.5]} head={7} />
        <Arrow from={[18, 26.5]} to={[30.5, 26.5]} head={7} />
      </>
    ),
    sm: () => (
      <>
        <path d="M1.5 1.5 H6 V9 H1.5 Z M10 1.5 H14.5 V9 H10 Z" fill={c('paper', 1)} />
        <Walls d="M5 1.5 H1.5 V9 H5 M11 1.5 H14.5 V9 H11" w={2} />
        <Match d="M6 0 V10.5 M10 0 V10.5" w={1.5} dash="3 1" />
        <Arrow from={[7, 13.25]} to={[0.5, 13.25]} head={3.5} />
        <Arrow from={[9, 13.25]} to={[15.5, 13.25]} head={3.5} />
      </>
    ),
  },
  'visibility-graphics': {
    lg: () => (
      <>
        <Sheet x={2.5} y={1.5} w={27} h={29} />
        <path {...solid('blue')} d="M2.5 8.5 V3 Q2.5 1.5 4 1.5 H28 Q29.5 1.5 29.5 3 V8.5 Z" />
        {[14, 20, 26].map((y, i) => (
          <g key={y}>
            <rect
              x={5.5}
              y={y - 2}
              width={4}
              height={4}
              fill={i === 2 ? c('paper', 1) : c('blue')}
              stroke={c('blue', 3)}
            />
            {i < 2 && (
              <path d={`M6.3 ${y} l1 1.1 l1.6 -2.2`} stroke={c('paper', 1)} strokeWidth={1} />
            )}
            <path
              d={`M13 ${y} H26.5`}
              stroke={i === 0 ? c('roof') : i === 1 ? c('core') : c('slate')}
              strokeWidth={4}
              strokeLinecap="butt"
              strokeDasharray={i === 2 ? '3 2.25' : undefined}
            />
          </g>
        ))}
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={0.5} y={0.5} width={15} height={3.5} fill={c('blue', 3)} />
        <rect x={2} y={6} width={3} height={3} fill={c('blue', 3)} />
        <rect x={2.5} y={11.5} width={2} height={2} stroke={c('blue', 3)} />
        <path d="M7 7.5 H14" stroke={c('roof')} strokeWidth={3} strokeLinecap="butt" />
        <path
          d="M7 12.5 H14"
          stroke={c('slate')}
          strokeWidth={3}
          strokeLinecap="butt"
          strokeDasharray="3 1"
        />
      </>
    ),
  },
  'view-range': {
    lg: () => (
      <>
        <rect x={4} y={10} width={18} height={12} fill={c('blue', 1)} />
        <R x={1.5} y={1.5} w={22} h={5} hue="slate" tone={3} />
        <R x={1.5} y={25.5} w={22} h={5} hue="slate" tone={3} />
        <path d="M2 10 H25 M2 22 H25" stroke={c('blue', 3)} strokeWidth={2} strokeLinecap="butt" />
        <path
          d="M2 16 H24"
          stroke={c('blue', 3)}
          strokeWidth={2}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
        {[10, 22].map((y) => (
          <path key={y} d={`M23.5 ${y} L30.5 ${y - 4} V${y + 4} Z`} fill={c('blue', 3)} />
        ))}
      </>
    ),
    sm: () => (
      <>
        <rect x={0.5} y={0.5} width={11} height={3} fill={c('slate', 3)} />
        <rect x={0.5} y={12.5} width={11} height={3} fill={c('slate', 3)} />
        <rect x={0.5} y={5} width={11} height={6} fill={c('blue', 1)} />
        <path d="M0.5 5.5 H12 M0.5 10.5 H12" stroke={c('blue', 3)} strokeLinecap="butt" />
        <path d="M11 5.5 L15.5 3 V8 Z M11 10.5 L15.5 8 V13 Z" fill={c('blue', 3)} />
      </>
    ),
  },
  'view-templates': {
    lg: () => (
      <>
        <R x={9.5} y={1.5} w={21} h={21} r={1.5} hue="paper" tone={3} />
        <R x={5.5} y={5.5} w={21} h={21} r={1.5} hue="paper" tone={2} />
        <Sheet x={1.5} y={9.5} w={21} h={21} />
        <path {...solid('blue')} d="M1.5 14.5 V11 Q1.5 9.5 3 9.5 H21 Q22.5 9.5 22.5 11 V14.5 Z" />
        <Walls d="M9 26.5 H5.5 V18.5 H18.5 V26.5 H14 M12 18.5 V22.5" w={2} />
      </>
    ),
    sm: () => (
      <>
        <R x={4.5} y={0.5} w={11} h={11} r={0.75} hue="paper" tone={3} />
        <Sheet x={0.5} y={3.5} w={12} h={12} />
        <rect x={0.5} y={3.5} width={12} height={3} fill={c('blue', 3)} />
        <Walls d="M5 13 H3 V9 H10 V13 H8" w={1.5} />
      </>
    ),
  },
}
