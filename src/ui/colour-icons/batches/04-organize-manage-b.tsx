import {
  ArcArrow,
  Bars,
  Box,
  c,
  Face,
  type IconDrawings,
  isoFit,
  type Proj,
  pts,
  R,
  rect,
  Sheet,
  solid,
  Stroke,
  useSmall,
} from '../kit'

/** Organize and manage, second half: the Manage tab and links. */

/* ------------------------------------------------------------------ buildings */

const pl = isoFit([-0.8, -6.5, 0.4, 9.5, 7.8, 12])
const ps = isoFit([-0.8, -6, 0.4, 9, 7.8, 12], 16)

/** The gabled house of `roof`; the ridge runs along x. */
function House({ p }: { p: Proj }) {
  const small = useSmall()
  return (
    <g>
      <Face p={p} at={{ y: 7 }} points={rect(0, 0.4, 8, 3.6)} {...solid('plaster')} />
      <Face
        p={p}
        at={{ x: 8 }}
        points={[
          [0.2, 0.4],
          [7, 0.4],
          [7, 3.6],
          [3.7, 7.6],
          [0.2, 3.6],
        ]}
        {...solid('plaster', 3)}
      />
      {!small && <Face p={p} at={{ x: 8 }} points={rect(2.4, 1.8, 5, 4.4)} fill={c('glass', 1)} />}
      <polygon
        {...solid('roof')}
        points={pts(p(-0.8, 7.8, 2.9), p(8.8, 7.8, 2.9), p(8.8, 3.7, 8.4), p(-0.8, 3.7, 8.4))}
      />
      <polygon
        {...solid('roof', 3)}
        points={pts(
          p(8.8, 7.8, 2.9),
          p(8.8, 3.7, 8.4),
          p(8.8, -0.4, 2.9),
          p(8.8, 0.4, 2.9),
          p(8.8, 3.7, 7.2),
          p(8.8, 7, 2.9),
        )}
      />
    </g>
  )
}

const fl = isoFit([0, 0, 0, 11, 6, 9])
const fs = isoFit([0, 0, 0, 11, 6, 9], 16)

/** The three states of a phase: existing slate, new blue on top, demolished red beside it. */
const phases = (p: Proj) => (
  <>
    <Box p={p} b={[0, 0, 0, 6, 6, 4.5]} hue="slate" />
    <Box p={p} b={[0, 0, 4.5, 6, 6, 9]} hue="blue" />
    <Face p={p} at={{ z: 4 }} points={rect(6, 0, 11, 6)} fill={c('red', 0)} />
    <Face p={p} at={{ y: 6 }} points={rect(6, 0, 11, 4)} fill={c('red', 1)} />
    <Face p={p} at={{ x: 11 }} points={rect(0, 0, 6, 4)} fill={c('red', 1)} />
    <g stroke={c('red', 3)} strokeDasharray="2 1.25" strokeLinecap="butt">
      <polygon
        points={pts(p(6, 0, 4), p(11, 0, 4), p(11, 0, 0), p(11, 6, 0), p(6, 6, 0), p(6, 6, 4))}
      />
      <polyline points={pts(p(6, 6, 4), p(11, 6, 4), p(11, 0, 4))} />
      <polyline points={pts(p(11, 6, 4), p(11, 6, 0))} />
    </g>
  </>
)

/* ------------------------------------------------------------------ links */

/** Two interlocked chain links on the rising diagonal, centred on (x, y), `l` long over all. */
export function Chain({ x, y, l }: { x: number; y: number; l: number }) {
  const small = useSmall()
  const w = small ? 1.5 : 2.4
  const len = l * 0.6 - w
  const r = l * (small ? 0.16 : 0.145)
  const off = l * 0.2
  const ring = (at: number) =>
    `M${at - len / 2 + r} ${-r} H${at + len / 2 - r} A${r} ${r} 0 0 1 ${at + len / 2 - r} ${r} H${at - len / 2 + r} A${r} ${r} 0 0 1 ${at - len / 2 + r} ${-r} Z`
  const tone = small ? 3 : 1
  return (
    <g transform={`translate(${x} ${y}) rotate(-45)`}>
      <Stroke hue="steel" tone={tone} w={w} d={ring(-off)} />
      <Stroke hue="steel" tone={small ? 3 : 2} w={w} d={ring(off)} />
      {!small && (
        <g strokeLinecap="butt">
          <path
            d={`M${-off} ${-r} H${off * 0.45}`}
            stroke={c('steel', 'e')}
            strokeWidth={w + 1.8}
          />
          <path
            d={`M${-off - 0.5} ${-r} H${off * 0.45 + 0.2}`}
            stroke={c('steel', 1)}
            strokeWidth={w}
          />
        </g>
      )}
    </g>
  )
}

const hl = isoFit([0, 0, 0, 11, 9, 6])
const hs = isoFit([0, 0, 0, 10, 9, 6], 16)
/** A linked design: a whole flat-roofed building. */
const building = (p: Proj, l: number, fine: boolean) => (
  <>
    <Box p={p} b={[0, 0, 0, l, 9, 6]} hue="plaster" />
    <Face p={p} at={{ z: 6 }} points={rect(1.2, 1.2, l - 1.2, 7.8)} fill={c('plaster', 2)} />
    {(fine ? [1.2, 4.4, 7.6] : [1.5]).map((x) => (
      <Face
        key={x}
        p={p}
        at={{ y: 9 }}
        points={rect(x, 2, x + (fine ? 2.2 : 3.4), 4.4)}
        {...(fine ? solid('glass', 1) : { fill: c('glass', 3) })}
      />
    ))}
  </>
)

/* ------------------------------------------------------------------ the gear */

/** A gear's outline: `n` teeth between radii `ri` and `ro`, with a round hole. */
function gear(cx: number, cy: number, ro: number, ri: number, hole: number, n: number) {
  const step = (2 * Math.PI) / n
  const at = (a: number, r: number) =>
    `${(cx + r * Math.sin(a)).toFixed(2)} ${(cy - r * Math.cos(a)).toFixed(2)}`
  const teeth = Array.from({ length: n }, (_, i) => {
    const a = i * step
    return `${at(a - step * 0.27, ri)} L${at(a - step * 0.17, ro)} L${at(a + step * 0.17, ro)} L${at(a + step * 0.27, ri)}`
  })
  return `M${teeth.join(' L')} Z M${cx - hole} ${cy} a${hole} ${hole} 0 1 0 ${2 * hole} 0 a${hole} ${hole} 0 1 0 ${-2 * hole} 0 Z`
}

/** One family (a door) in three types: solid, half glazed, fully glazed. */
function DoorTypes() {
  const small = useSmall()
  return small ? (
    <g>
      {[0, 6, 12].map((x, i) => (
        <g key={x}>
          <rect x={x} y={1} width={4} height={14} fill={c('wood', i === 0 ? 2 : 3)} />
          {i > 0 && (
            <rect x={x + 1} y={2} width={2} height={i === 1 ? 5 : 12} fill={c('glass', 1)} />
          )}
          {i === 0 && <rect x={x + 2} y={8} width={1} height={2} fill={c('wood', 'e')} />}
        </g>
      ))}
    </g>
  ) : (
    <g>
      {[1.5, 12, 22.5].map((x, i) => (
        <g key={x}>
          <R x={x} y={2.5} w={8} h={27} r={0.5} hue="wood" />
          {i === 0 && (
            <path d={`M${x + 2} 5 h4 v8 h-4 Z M${x + 2} 19 h4 v8 h-4 Z`} fill={c('wood', 1)} />
          )}
          {i > 0 && (
            <R
              x={x + 2}
              y={5}
              w={4}
              h={i === 1 ? 9 : 22}
              hue="glass"
              tone={1}
              stroke={c('wood', 'e')}
            />
          )}
          {i === 1 && <path d={`M${x + 2} 19 h4 v8 h-4 Z`} fill={c('wood', 1)} />}
          <circle cx={x + (i === 2 ? 7 : 6.25)} cy={16.25} r={0.8} fill={c('wood', 'e')} />
        </g>
      ))}
    </g>
  )
}

export const ICONS: IconDrawings = {
  'design-options': {
    lg: () => (
      <>
        <Box p={pl} b={[3.5, -6.5, 0, 9.5, -0.8, 12]} hue="slate" />
        {[3.4, 6.2, 9].map((z) => (
          <Face
            key={z}
            p={pl}
            at={{ x: 9.5 }}
            points={rect(-5.4, z, -1.9, z + 1.5)}
            fill={c('glass', 1)}
          />
        ))}
        <House p={pl} />
      </>
    ),
    sm: () => (
      <>
        <Box p={ps} b={[3, -6, 0, 9, -0.6, 12]} hue="slate" />
        <House p={ps} />
      </>
    ),
  },
  phases: { lg: () => phases(fl), sm: () => phases(fs) },
  worksets: {
    lg: () => (
      <>
        <R x={11.5} y={1.5} w={19} h={16} r={1.5} hue="slate" tone={3} />
        <R x={6.5} y={6.5} w={19} h={16} r={1.5} hue="slate" tone={1} />
        <R
          x={1.5}
          y={11.5}
          w={20}
          h={19}
          r={1.5}
          hue="paper"
          tone={1}
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
        <R x={5.5} y={16.5} w={12} h={10} hue="brick" />
        <path
          d="M6 20 H17 M6 23 H17 M9.5 17 V20 M14 17 V20 M7.5 20 V23 M9.5 23 V26"
          stroke={c('brick', 1)}
          strokeWidth={0.8}
          strokeLinecap="butt"
        />
        <R x={11.5} y={20.5} w={4} h={6} hue="wood" tone={1} stroke={c('brick', 'e')} />
      </>
    ),
    sm: () => (
      <>
        <R x={5.5} y={0.5} w={10} h={8} r={0.75} hue="slate" tone={3} />
        <R x={3.5} y={2.5} w={9} h={8} r={0.75} hue="slate" tone={1} />
        <R x={0.5} y={5.5} w={10} h={10} r={0.75} hue="paper" tone={1} stroke={c('blue', 3)} />
        <path d="M2 14 V8 H9 V14 H7 V11 H5 V14 Z" fill={c('brick')} />
      </>
    ),
  },
  'rooms-recovery': {
    lg: () => (
      <>
        <rect x={4} y={4} width={24} height={24} fill={c('blue', 1)} />
        <path
          d="M4 4 L28 28 M28 4 L4 28"
          stroke={c('blue')}
          strokeWidth={1.5}
          strokeLinecap="butt"
        />
        <path
          d="M17 29 H3 V3 H29 V29 H25"
          stroke={c('device')}
          strokeWidth={4}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <path d="M17 28.5 H25" stroke={c('blue', 3)} strokeWidth={1.25} strokeLinecap="butt" />
        <R x={8.5} y={11.5} w={15} h={9} r={1} hue="paper" tone={1} stroke={c('blue', 3)} />
        <Bars
          t={2}
          color={c('blue', 3)}
          rows={[
            [11.5, 14.5, 9],
            [13.5, 17.75, 5],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <rect x={2} y={2} width={12} height={12} fill={c('blue', 1)} />
        <path
          d="M2 2 L14 14 M14 2 L2 14"
          stroke={c('blue')}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
        <path
          d="M8 15 H1 V1 H15 V15 H12"
          stroke={c('device')}
          strokeWidth={2}
          strokeLinecap="butt"
          strokeLinejoin="miter"
        />
        <rect x={4} y={6} width={8} height={4} fill={c('blue', 3)} />
        <rect x={5} y={7} width={6} height={2} fill={c('paper', 1)} />
      </>
    ),
  },
  settings: {
    lg: () => (
      <>
        <path {...solid('slate')} fillRule="evenodd" d={gear(16, 16, 14.75, 10.75, 4.75, 8)} />
        <circle cx={16} cy={16} r={7.4} stroke={c('slate', 1)} strokeWidth={2} />
      </>
    ),
    sm: () => <path fill={c('slate', 3)} fillRule="evenodd" d={gear(8, 8, 7.6, 5.4, 2.4, 8)} />,
  },
  'link-design': {
    lg: () => (
      <>
        <g transform="translate(0 -3)">{building(hl, 11, true)}</g>
        <Chain x={22} y={22} l={20} />
      </>
    ),
    sm: () => (
      <>
        <g transform="translate(-0.25 -2)">{building(hs, 10, false)}</g>
        <Chain x={10.75} y={10.75} l={11} />
      </>
    ),
  },
  'manage-links': {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={24} h={26} r={1.5} hue="paper" tone={1} />
        <path d="M2 3 Q2 2 3 2 H24 Q25 2 25 3 V8 H2 Z" fill={c('blue', 3)} />
        {[12.5, 17.5, 22.5].map((y) => (
          <rect key={y} x={5} y={y - 1.5} width={3} height={3} fill={c('blue')} />
        ))}
        <Bars
          rows={[
            [10.5, 12.5, 11],
            [10.5, 17.5, 11],
            [10.5, 22.5, 6],
          ]}
        />
        <Chain x={22} y={22} l={20} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={12} h={13} />
        <rect x={1} y={1} width={11} height={3} fill={c('blue', 3)} />
        <Bars
          rows={[
            [3, 6.5, 7],
            [3, 9.5, 4],
          ]}
        />
        <Chain x={10.75} y={10.75} l={11} />
      </>
    ),
  },
  'reload-links': {
    lg: () => (
      <>
        <ArcArrow cx={16} cy={16} r={12} a0={195} a1={345} />
        <ArcArrow cx={16} cy={16} r={12} a0={15} a1={165} />
        <Chain x={16} y={16} l={18} />
      </>
    ),
    sm: () => (
      <>
        <ArcArrow cx={8} cy={8} r={6.25} a0={190} a1={345} w={1.5} />
        <ArcArrow cx={8} cy={8} r={6.25} a0={10} a1={165} w={1.5} />
        <Chain x={8} y={8} l={9} />
      </>
    ),
  },
  materials: {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={14} h={14} hue="brick" />
        <path
          d="M2 6 H15 M2 11 H15 M6 2 V6 M11.5 6 V11 M6 11 V15"
          stroke={c('brick', 1)}
          strokeLinecap="butt"
        />
        <R x={15.5} y={1.5} w={15} h={14} hue="wood" />
        <path
          d="M16 5 Q23 3 30 6 M16 9 Q23 6.5 30 10 M16 13 Q22 10.5 30 13.5"
          stroke={c('wood', 1)}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
        <R x={1.5} y={15.5} w={14} h={15} hue="concrete" />
        <path
          d="M5 20 h1 M9 25 h1 M5 27 h.5 M10 19 h.5"
          stroke={c('concrete', 'e')}
          strokeWidth={1.5}
        />
        <circle cx={21.25} cy={21.25} r={9.25} {...solid('glass')} />
        <path
          d="M28.6 16.6 A8.7 8.7 0 1 1 14.6 26.8 A10.5 10.5 0 0 0 28.6 16.6 Z"
          fill={c('glass', 3)}
        />
        <circle cx={18.3} cy={17.8} r={2.6} fill={c('glass', 0)} />
      </>
    ),
    sm: () => (
      <>
        <rect x={0.5} y={0.5} width={7} height={7} fill={c('brick')} />
        <rect x={8.5} y={0.5} width={7} height={7} fill={c('wood')} />
        <rect x={0.5} y={8.5} width={7} height={7} fill={c('concrete', 3)} />
        <circle cx={10.5} cy={10.5} r={4.75} {...solid('glass')} />
        <circle cx={9} cy={9} r={1.25} fill={c('glass', 0)} />
      </>
    ),
  },
  parameters: {
    lg: () => (
      <>
        <R x={1.5} y={1.5} w={29} h={29} r={1.5} hue="paper" tone={1} />
        <path d="M2 3 Q2 2 3 2 H29 Q30 2 30 3 V8 H2 Z" fill={c('blue', 3)} />
        {[10.5, 17.5, 24.5].map((y) => (
          <g key={y}>
            <rect x={5} y={y + 1} width={8} height={2} fill={c('slate', 3)} />
            <R
              x={15.5}
              y={y - 0.5}
              w={12}
              h={4.5}
              r={0.5}
              hue="blue"
              tone={0}
              stroke={c('blue', 3)}
            />
          </g>
        ))}
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <rect x={1} y={1} width={14} height={3} fill={c('blue', 3)} />
        {[6, 10.5].map((y) => (
          <g key={y}>
            <rect x={2.5} y={y + 1} width={3.5} height={1.5} fill={c('slate', 3)} />
            <rect
              x={7.5}
              y={y + 0.5}
              width={6}
              height={3}
              fill={c('blue', 1)}
              stroke={c('blue', 3)}
            />
          </g>
        ))}
      </>
    ),
  },
  'review-type-updates': {
    lg: () => (
      <>
        <g transform="translate(1.25 0.75)">
          <Box p={isoFit([0, 0, 0, 6, 6, 6], 16, 0.5)} b={[0, 0, 0, 6, 6, 6]} hue="slate" />
        </g>
        <g transform="translate(12 12.5)">
          <Box p={isoFit([0, 0, 0, 6, 6, 6], 16, -1.25)} b={[0, 0, 0, 6, 6, 6]} hue="blue" />
        </g>
        <ArcArrow cx={14} cy={13} r={10} a0={-65} a1={5} w={3} head={6} />
      </>
    ),
    sm: () => (
      <>
        <polygon
          {...solid('slate')}
          points="4.5,0.75 8.25,2.5 8.25,6.5 4.5,8.5 0.75,6.5 0.75,2.5"
        />
        <g transform="translate(2.25 2.25)">
          <Box p={isoFit([0, 0, 0, 6, 6, 6], 16, 3)} b={[0, 0, 0, 6, 6, 6]} hue="blue" />
        </g>
        <ArcArrow cx={7.5} cy={7} r={5.5} a0={-65} a1={5} w={1.75} head={3.25} />
      </>
    ),
  },
  types: {
    lg: () => <DoorTypes />,
    sm: () => <DoorTypes />,
  },
}
