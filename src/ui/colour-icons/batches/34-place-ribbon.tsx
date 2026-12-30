import { Arrow, Bars, c, Check, ghost, type IconDrawings, R, solid, useSmall } from '../kit'

/**
 * The placement tabs. The pipe is one flat steel pipe with a collar at each end; how it runs against
 * the blue level line, and the arrow along it, tell the slopes apart.
 */

/** A pipe from the side, `w` long and centred on (x, y), turned by `turn` degrees. */
function Pipe({ x, y, w, turn = 0 }: { x: number; y: number; w: number; turn?: number }) {
  const small = useSmall()
  const [h, collar, over] = small ? [4, 2, 1] : [7, 4, 1.5]
  const l = -w / 2
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <R x={l} y={-h / 2} w={w} h={h} hue="steel" tone={2} />
      {!small && (
        <path
          d={`M${l + 4} ${-h / 2 + 2} H${-l - 4}`}
          stroke={c('steel', 0)}
          strokeWidth={1.75}
          strokeLinecap="butt"
        />
      )}
      <R x={l} y={-h / 2 - over} w={collar} h={h + 2 * over} hue="steel" tone={3} />
      <R x={-l - collar} y={-h / 2 - over} w={collar} h={h + 2 * over} hue="steel" tone={3} />
    </g>
  )
}
const LevelL = <path d="M1.5 29.5 H30.5" stroke={c('blue', 3)} strokeWidth={2} />
const LevelS = <path d="M0.5 15 H15.5" stroke={c('blue', 3)} strokeWidth={1.5} />

export const ICONS: IconDrawings = {
  'tag-on-placement': {
    lg: () => (
      <>
        <path d="M16 12 L8 25" stroke={c('blue', 3)} strokeWidth={2} />
        <R x={1.5} y={1.5} w={29} h={12} r={3} hue="blue" tone={1} stroke={c('blue', 3)} />
        <Bars rows={[[6, 7.5, 20]]} t={3} color={c('blue', 3)} />
        <R x={1.5} y={20.5} w={13} h={10} r={1} hue="slate" tone={1} />
        <circle cx={8} cy={25} r={2.25} fill={c('blue', 3)} />
        <Check x={22.5} y={25} k={1.4} />
      </>
    ),
    sm: () => (
      <>
        <path d="M7 6 L4 12" stroke={c('blue', 3)} strokeWidth={1.25} />
        <R x={0.5} y={0.5} w={15} h={6} r={1.5} hue="blue" tone={1} stroke={c('blue', 3)} />
        <path d="M3 3.5 H13" stroke={c('blue', 3)} strokeWidth={2} strokeLinecap="butt" />
        <R x={0.5} y={10.5} w={6} h={5} hue="slate" tone={1} />
        <path d="M8.5 12 L11 14.5 L15 9.5" stroke={c('green', 3)} strokeWidth={2} />
      </>
    ),
  },
  'on-grids': {
    lg: () => (
      <>
        <path
          d="M13 8 V30.5 M25 8 V30.5 M8 13 H30.5 M8 25 H30.5"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeLinecap="butt"
        />
        {[
          [13, 4.5],
          [25, 4.5],
          [4.5, 13],
          [4.5, 25],
        ].map(([x, y]) => (
          <circle
            key={`${x} ${y}`}
            cx={x}
            cy={y}
            r={3.5}
            {...solid('blue', 0)}
            stroke={c('blue', 3)}
            strokeWidth={1.25}
          />
        ))}
        {[
          [13, 13],
          [25, 13],
          [13, 25],
          [25, 25],
        ].map(([x, y]) => (
          <R key={`${x} ${y}`} x={x! - 3} y={y! - 3} w={6} h={6} hue="device" tone={2} />
        ))}
      </>
    ),
    sm: () => (
      <>
        <path
          d="M5 3 V16 M12 3 V16 M0 7 H16 M0 13 H16"
          stroke={c('blue', 3)}
          strokeLinecap="butt"
        />
        <circle cx={5} cy={2.25} r={1.75} fill={c('blue', 0)} stroke={c('blue', 3)} />
        <circle cx={12} cy={2.25} r={1.75} fill={c('blue', 0)} stroke={c('blue', 3)} />
        <path
          d="M3 5 h4 v4 h-4 Z M10 5 h4 v4 h-4 Z M3 11 h4 v4 h-4 Z M10 11 h4 v4 h-4 Z"
          fill={c('device')}
        />
      </>
    ),
  },
  'inherit-elevation': {
    lg: () => (
      <>
        <R x={1.5} y={8.5} w={14} h={8} hue="steel" />
        <path d="M2.5 11 H15" stroke={c('steel', 0)} strokeWidth={1.75} strokeLinecap="butt" />
        <rect x={16.5} y={22.5} width={14} height={8} {...ghost()} />
        <R x={16.5} y={8.5} w={14} h={8} hue="blue" tone={1} stroke={c('blue', 3)} />
        <path d="M17.5 11 H30" stroke={c('blue', 0)} strokeWidth={1.75} strokeLinecap="butt" />
        <Arrow from={[23.5, 29]} to={[23.5, 17.5]} />
        <path d="M4 1.5 H13 L8.5 7 Z" {...solid('blue')} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={4.5} w={7} h={4} hue="steel" />
        <R x={8.5} y={4.5} w={7} h={4} hue="blue" tone={1} stroke={c('blue', 3)} />
        <path d="M8.5 12 V15.5 H15.5 V12" {...ghost()} />
        <Arrow from={[12, 15]} to={[12, 9]} />
        <path d="M1 0.5 H7 L4 3.75 Z" fill={c('blue', 3)} />
      </>
    ),
  },
  'slope-off': {
    lg: () => (
      <>
        <R x={4.5} y={2.5} w={23} h={8} r={4} hue="blue" tone={1} stroke={c('blue', 3)} />
        <path d="M11.5 3 V10 M20.5 3 V10" stroke={c('blue', 3)} strokeWidth={1.5} />
        <circle cx={16} cy={6.5} r={2.5} fill={c('blue', 3)} />
        <Pipe x={16} y={20} w={29} />
        {LevelL}
      </>
    ),
    sm: () => (
      <>
        <R x={1.5} y={1.5} w={13} h={4} r={2} hue="blue" tone={1} stroke={c('blue', 3)} />
        <circle cx={8} cy={3.5} r={1.5} fill={c('blue', 3)} />
        <Pipe x={8} y={10} w={15} />
        {LevelS}
      </>
    ),
  },
  'slope-down': {
    lg: () => (
      <>
        <Pipe x={15} y={17.5} w={28} turn={24} />
        <Arrow from={[10.5, 3.5]} to={[28.5, 11.5]} />
        {LevelL}
      </>
    ),
    sm: () => (
      <>
        <Pipe x={7.5} y={8.75} w={14} turn={25} />
        <Arrow from={[5.5, 1.5]} to={[15, 6]} />
        {LevelS}
      </>
    ),
  },
  'slope-up': {
    lg: () => (
      <>
        <Pipe x={17} y={17.5} w={28} turn={-24} />
        <Arrow from={[3.5, 11.5]} to={[21.5, 3.5]} />
        {LevelL}
      </>
    ),
    sm: () => (
      <>
        <Pipe x={8.5} y={8.75} w={14} turn={-25} />
        <Arrow from={[1, 6]} to={[10.5, 1.5]} />
        {LevelS}
      </>
    ),
  },
  'offset-connections': {
    lg: () => (
      <>
        <path
          d="M12 26 H30.5"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="3 2"
          strokeLinecap="butt"
        />
        <path {...solid('steel')} d="M3.5 22.5 H8 L18 5.5 H28.5 V12.5 H22 L12 29.5 H3.5 Z" />
        <path
          d="M5 24.5 H9.1 L19.1 7.5 H27"
          stroke={c('steel', 0)}
          strokeWidth={1.75}
          strokeLinecap="butt"
        />
        <R x={1.5} y={20.5} w={4} h={10} hue="steel" tone={3} />
        <R x={26.5} y={3.5} w={4} h={11} hue="steel" tone={3} />
        <Arrow from={[24.5, 26]} to={[24.5, 15.5]} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('steel')} d="M1.5 11.5 H4 L8.5 2.5 H14.5 V6.5 H11 L6.5 15.5 H1.5 Z" />
        <R x={0.5} y={10.5} w={2} h={5} hue="steel" tone={3} />
        <R x={13.5} y={1.5} w={2} h={6} hue="steel" tone={3} />
        <Arrow from={[12.5, 15.5]} to={[12.5, 9]} />
      </>
    ),
  },
}
