import { Box, c, type IconDrawings, iso, pts, solid } from '../kit'

const l = iso(10, 20, 1)
const s = iso(5, 10.5, 1)

/** The sun: a disc and its eight rays. */
const Sun = ({ x, y, r, ray }: { x: number; y: number; r: number; ray: number }) => (
  <g>
    {Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4).map((a) => (
      <line
        key={a}
        x1={x + Math.cos(a) * (r + ray * 0.6)}
        y1={y + Math.sin(a) * (r + ray * 0.6)}
        x2={x + Math.cos(a) * (r + ray * 1.6)}
        y2={y + Math.sin(a) * (r + ray * 1.6)}
        stroke={c('gold', 3)}
        strokeWidth={ray * 0.8}
        strokeLinecap="round"
      />
    ))}
    <circle cx={x} cy={y} r={r} {...solid('gold', 1)} />
  </g>
)

export const ICONS: IconDrawings = {
  // A box in the sun with the shadow it casts, away from the light.
  sun: {
    lg: () => (
      <>
        <polygon points={pts([10, 30], [18.5, 25.8], [29, 27], [19, 31])} fill={c('slate', 2)} />
        <Box p={l} b={[-4.2, -4.2, 0, 4.2, 4.2, 9.5]} hue="plaster" />
        <Sun x={22.5} y={9} r={4.2} ray={2.2} />
      </>
    ),
    sm: () => (
      <>
        <polygon points={pts([5, 15.5], [9, 13], [15.5, 14], [10, 15.5])} fill={c('slate', 2)} />
        <Box p={s} b={[-2.2, -2.2, 0, 2.2, 2.2, 5]} hue="plaster" />
        <Sun x={11} y={5} r={2.4} ray={1.4} />
      </>
    ),
  },
  // A compass on the ground: the dial and its needle, turned from the sheet's top.
  'place-north': {
    lg: () => (
      <>
        <circle cx={16} cy={16} r={14} {...solid('paper', 1)} />
        <path d="M16 2.5v4M16 25.5v4M2.5 16h4M25.5 16h4" stroke={c('slate', 3)} strokeWidth={1.5} />
        <path d="M21 6.5L20 18L12 14Z" {...solid('red', 2)} />
        <path d="M11 25.5L12 14L20 18Z" {...solid('slate', 1)} />
      </>
    ),
    sm: () => (
      <>
        <circle cx={8} cy={8} r={7} {...solid('paper', 1)} />
        <path d="M11 2.5L10.5 9.2L5.5 6.8Z" fill={c('red', 2)} />
        <path d="M5 13.5L5.5 6.8L10.5 9.2Z" fill={c('slate', 2)} />
      </>
    ),
  },
}
