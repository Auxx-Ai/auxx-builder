import { Arrow, Bars, c, Dim, type IconDrawings, type Pt, R, solid, useSmall } from '../kit'

/**
 * Text, tags, spots and dimensions. The object is slate and the annotation blue: a tag is a pale
 * blue label on a leader from a dot on its element (batch 33 uses it too), a dimension the kit's
 * line with slash ticks.
 */

const BLUE = c('blue', 3)

/** A tag's label with its text as bars. */
export function TagLabel({
  x,
  y,
  w,
  h,
  rows = 1,
}: {
  x: number
  y: number
  w: number
  h: number
  rows?: number
}) {
  const small = useSmall()
  const pad = small ? 2.5 : 3.5
  const t = small ? 1.5 : 2.5
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={small ? 1.25 : 2.5}
        fill={c('blue', 1)}
        stroke={BLUE}
        strokeWidth={small ? 1 : 1.5}
      />
      {Array.from({ length: rows }, (_, i) => (
        <path
          key={(i + 1) / (rows + 1)}
          d={`M${x + pad} ${y + (h * (i + 1)) / (rows + 1)} h${(w - 2 * pad) * (i ? 0.6 : 1)}`}
          stroke={BLUE}
          strokeWidth={t}
          strokeLinecap="butt"
        />
      ))}
    </g>
  )
}
/** The leader from the dot on the element to the label. */
export function Leader({ from, to, color = BLUE }: { from: Pt; to: string; color?: string }) {
  const small = useSmall()
  return (
    <g>
      <path d={`M${from[0]} ${from[1]} L${to}`} stroke={color} strokeWidth={small ? 1 : 1.5} />
      <circle cx={from[0]} cy={from[1]} r={small ? 1.5 : 2.5} fill={color} />
    </g>
  )
}

const rad = (deg: number) => (deg * Math.PI) / 180
/** A dimension line along a circle, from angle a0 to a1 (clockwise on screen), with slash ticks. */
function ArcDim({
  cx,
  cy,
  r,
  a0,
  a1,
}: {
  cx: number
  cy: number
  r: number
  a0: number
  a1: number
}) {
  const small = useSmall()
  const at = (deg: number): Pt => [cx + r * Math.cos(rad(deg)), cy + r * Math.sin(rad(deg))]
  const f = ([x, y]: Pt) => `${x.toFixed(2)} ${y.toFixed(2)}`
  const l = small ? 1.75 : 3.2
  const tick = (deg: number) => {
    const [x, y] = at(deg)
    const [ux, uy] = [Math.cos(rad(deg + 45)) * l, Math.sin(rad(deg + 45)) * l]
    return `M${f([x - ux, y - uy])} L${f([x + ux, y + uy])}`
  }
  return (
    <g stroke={BLUE}>
      <path
        strokeWidth={small ? 1.25 : 1.5}
        d={`M${f(at(a0))} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f(at(a1))}`}
      />
      <path strokeWidth={small ? 1.5 : 2} d={`${tick(a0)} ${tick(a1)}`} />
    </g>
  )
}
/** A ring segment with its two cut ends. */
const band = (cx: number, cy: number, ro: number, ri: number, a0: number, a1: number) => {
  const at = (r: number, a: number) =>
    `${(cx + r * Math.cos(rad(a))).toFixed(2)} ${(cy + r * Math.sin(rad(a))).toFixed(2)}`
  const big = a1 - a0 > 180 ? 1 : 0
  return `M${at(ro, a0)} A${ro} ${ro} 0 ${big} 1 ${at(ro, a1)} L${at(ri, a1)} A${ri} ${ri} 0 ${big} 0 ${at(ri, a0)} Z`
}

export const ICONS: IconDrawings = {
  text: {
    lg: () => (
      <path
        fillRule="evenodd"
        {...solid('blue')}
        d="M11.5 1.5 H20.5 L30.5 30.5 H22.8 L21 24.5 H11 L9.2 30.5 H1.5 Z M16 8 L12.9 18.5 H19.1 Z"
      />
    ),
    sm: () => (
      <path
        fillRule="evenodd"
        fill={BLUE}
        d="M5.75 1 H10.25 L15.25 15 H11.9 L11 12 H5 L4.1 15 H0.75 Z M8 4 L5.8 9.5 H10.2 Z"
      />
    ),
  },
  label: {
    lg: () => (
      <>
        <Leader from={[4.5, 27.5]} to="13 19.5 H30" />
        <Bars
          rows={[
            [13, 6, 17],
            [13, 13, 12],
          ]}
          t={4.5}
          color={c('blue')}
        />
      </>
    ),
    sm: () => (
      <>
        <Leader from={[2.25, 13.75]} to="6 9.5 H15" />
        <Bars
          rows={[
            [6, 3, 9],
            [6, 6.5, 6],
          ]}
          t={2}
          color={c('blue')}
        />
      </>
    ),
  },
  'frame-label': {
    lg: () => (
      <>
        <Leader from={[4.5, 27.5]} to="12 20" color={c('slate', 3)} />
        <rect
          x={8.5}
          y={1.5}
          width={22}
          height={18}
          fill={c('blue', 0)}
          stroke={BLUE}
          strokeWidth={2.5}
        />
        <Bars
          rows={[
            [12.5, 7.5, 14],
            [12.5, 13.5, 9],
          ]}
          t={3.5}
        />
      </>
    ),
    sm: () => (
      <>
        <Leader from={[2.25, 13.75]} to="6 10" color={c('slate', 3)} />
        <rect
          x={4.75}
          y={1.25}
          width={10}
          height={8.5}
          fill={c('blue', 0)}
          stroke={BLUE}
          strokeWidth={1.5}
        />
        <Bars
          rows={[
            [7, 4.5, 6],
            [7, 6.5, 4],
          ]}
          t={1}
        />
      </>
    ),
  },
  tag: {
    lg: () => (
      <>
        <R x={1.5} y={20.5} w={23} h={10} r={1} hue="slate" tone={1} />
        <Leader from={[9, 25.5]} to="17 13" />
        <TagLabel x={8.5} y={2} w={22} h={12} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={10.5} w={12} h={5} hue="slate" tone={1} />
        <Leader from={[4.5, 13]} to="8 7" />
        <TagLabel x={4.5} y={1.5} w={11} h={6} />
      </>
    ),
  },
  'tag-all-demolished': {
    lg: () => (
      <>
        <rect
          x={2}
          y={20}
          width={24}
          height={10}
          fill={c('red', 0)}
          stroke={c('red')}
          strokeWidth={1.75}
          strokeDasharray="3.5 2"
          strokeLinecap="butt"
        />
        <path d="M3.5 21 L24.5 29 M24.5 21 L3.5 29" stroke={c('red')} strokeWidth={1.25} />
        <R x={13.5} y={1.5} w={17} h={10} r={2.5} hue="blue" tone={3} />
        <Leader from={[9, 25]} to="13 15" />
        <TagLabel x={6.5} y={5} w={18.5} h={11} />
      </>
    ),
    sm: () => (
      <>
        <rect
          x={0.75}
          y={10.75}
          width={12.5}
          height={4.5}
          fill={c('red', 1)}
          stroke={c('red')}
          strokeWidth={1.25}
          strokeDasharray="2 1"
          strokeLinecap="butt"
        />
        <rect x={6} y={0.5} width={9.5} height={6} rx={1.25} fill={BLUE} />
        <Leader from={[4, 13]} to="6 7" />
        <TagLabel x={2.5} y={2.5} w={10} h={5.5} />
      </>
    ),
  },
  coordinate: {
    lg: () => (
      <>
        <circle cx={10} cy={22} r={6} fill={c('blue', 0)} stroke={BLUE} strokeWidth={2} />
        <path d="M1.5 22 H18.5 M10 13.5 V30.5" stroke={BLUE} strokeWidth={1.5} />
        <path d="M14.5 17.5 L18 14.5 H30" stroke={BLUE} strokeWidth={1.5} />
        <Bars
          rows={[
            [17, 3.5, 13],
            [17, 9.5, 13],
          ]}
          t={3.5}
          color={c('blue')}
        />
      </>
    ),
    sm: () => (
      <>
        <circle cx={5} cy={11} r={3} fill={c('blue', 0)} stroke={BLUE} strokeWidth={1.25} />
        <path d="M0.5 11 H9.5 M5 6.5 V15.5" stroke={BLUE} />
        <Bars
          rows={[
            [7, 2, 8.5],
            [7, 5, 8.5],
          ]}
          t={2}
          color={c('blue')}
        />
      </>
    ),
  },
  'spot-elevation': {
    lg: () => (
      <>
        <R x={1.5} y={22.5} w={29} h={8} hue="slate" tone={1} />
        <path d="M2.5 11.5 H16.5 L9.5 21.5 Z" fill={c('blue', 0)} />
        <path d="M2.5 11.5 H9.5 V21.5 Z" fill={BLUE} />
        <path d="M2.5 11.5 H16.5 L9.5 21.5 Z M16 11.5 H30" stroke={BLUE} strokeWidth={1.75} />
        <Bars rows={[[15, 5.5, 15]]} t={4.5} color={c('blue')} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={11.5} w={15} h={4} hue="slate" tone={1} />
        <path d="M1 5.5 H8 L4.5 10.5 Z" fill={BLUE} />
        <path d="M1 5.5 H15.5" stroke={BLUE} strokeWidth={1.25} strokeLinecap="butt" />
        <Bars rows={[[7.5, 2.5, 8]]} t={2} color={c('blue')} />
      </>
    ),
  },
  'spot-slope': {
    lg: () => (
      <>
        <path d="M1.5 30.5 L30.5 13.5 V30.5 Z" {...solid('slate', 1)} />
        <Arrow from={[29, 7.5]} to={[4, 22.2]} hue="blue" w={2.5} head={8} />
        <path d="M9.5 11.5 L20 5.3" stroke={c('blue')} strokeWidth={4.5} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <path d="M0.75 15.5 L15.5 7.5 V15.5 Z" {...solid('slate', 1)} />
        <Arrow from={[14.5, 3]} to={[1, 10.3]} hue="blue" w={2} head={5} />
      </>
    ),
  },
  'span-direction': {
    lg: () => (
      <>
        <R x={1.5} y={4.5} w={29} h={23} r={1} hue="slate" tone={1} />
        <path d="M5 16 H27" stroke={BLUE} strokeWidth={2.5} />
        <path d="M4.5 16 H14 V24 Z M27.5 16 H18 V8 Z" {...solid('blue')} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={2.5} w={15} h={11} hue="slate" tone={1} />
        <path d="M2.5 8 H13.5" stroke={BLUE} strokeWidth={1.5} />
        <path d="M2 7.5 H7 V12.5 Z M14 8.5 H9 V3.5 Z" fill={BLUE} />
      </>
    ),
  },
  dimension: {
    lg: () => (
      <>
        <g transform="rotate(-18 16 22)">
          <R x={3} y={19.5} w={26} h={6.5} r={1} hue="slate" tone={1} />
        </g>
        <path d="M3.5 4 V22.5 M28.5 4 V14.5" stroke={BLUE} strokeWidth={1.25} />
        <Dim a={[3.5, 5.5]} b={[28.5, 5.5]} />
      </>
    ),
    sm: () => (
      <>
        <g transform="rotate(-18 8 11)">
          <R x={1.5} y={9.5} w={13} h={3.5} hue="slate" tone={1} />
        </g>
        <path d="M2.5 2.5 V10.5 M13.5 2.5 V6.5" stroke={BLUE} />
        <Dim a={[2.5, 2.5]} b={[13.5, 2.5]} />
      </>
    ),
  },
  'angular-dimension': {
    lg: () => (
      <>
        <g transform="rotate(-58 4.5 27.5)">
          <R x={5} y={24.75} w={26.5} h={5.5} r={1} hue="slate" tone={1} />
        </g>
        <R x={1.5} y={24.5} w={29} h={6} r={1} hue="slate" tone={1} />
        <ArcDim cx={4.5} cy={27.5} r={20} a0={-50} a1={-9} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M15.5 14 H2 L11 2.5"
          stroke={c('slate', 3)}
          strokeWidth={2.25}
          strokeLinecap="butt"
        />
        <ArcDim cx={2} cy={14} r={11} a0={-52} a1={0} />
      </>
    ),
  },
  'arc-length-dimension': {
    lg: () => (
      <>
        <path d={band(16, 18.5, 10.5, 4.5, 150, 390)} {...solid('slate', 1)} />
        <ArcDim cx={16} cy={18.5} r={14.5} a0={155} a1={385} />
      </>
    ),
    sm: () => (
      <>
        <path d={band(8, 9.5, 5, 2, 150, 390)} {...solid('slate', 1)} />
        <ArcDim cx={8} cy={9.5} r={7.25} a0={160} a1={380} />
      </>
    ),
  },
  'diameter-dimension': {
    lg: () => (
      <>
        <circle cx={16} cy={16} r={14.5} {...solid('slate', 1)} />
        <Arrow from={[16, 16]} to={[26, 6]} hue="blue" w={2.5} head={7} />
        <Arrow from={[16, 16]} to={[6, 26]} hue="blue" w={2.5} head={7} />
        <path d="M12 20 L20 12" stroke={c('blue')} strokeWidth={1.6} strokeLinecap="butt" />
      </>
    ),
    sm: () => (
      <>
        <circle cx={8} cy={8} r={7.25} {...solid('slate', 1)} />
        <Arrow from={[7, 9]} to={[13, 3]} hue="blue" head={4} />
        <Arrow from={[9, 7]} to={[3, 13]} hue="blue" head={4} />
      </>
    ),
  },
  'radius-dimension': {
    lg: () => (
      <>
        <circle cx={16} cy={16} r={14.5} {...solid('slate', 1)} />
        <Arrow from={[16, 16]} to={[26, 6]} hue="blue" w={2.5} head={7} />
        <circle cx={16} cy={16} r={3} {...solid('blue')} />
      </>
    ),
    sm: () => (
      <>
        <circle cx={8} cy={8} r={7.25} {...solid('slate', 1)} />
        <Arrow from={[7, 9]} to={[13, 3]} hue="blue" head={4} />
        <circle cx={7} cy={9} r={2} fill={BLUE} />
      </>
    ),
  },
}
