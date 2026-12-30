import { Bars, c, type IconDrawings, R, Sheet } from '../kit'

/** Styles: a sample card with the three kinds of style, an arrowed line, a dashed line, a hatch. */
export const ICONS: IconDrawings = {
  styles: {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <Bars rows={[[5, 8, 14]]} t={2.5} color={c('device', 3)} />
        <path d="M18 3.5 L27.5 8 L18 12.5 Z" fill={c('device', 3)} />
        <path
          d="M5 15.5 H27"
          stroke={c('blue')}
          strokeWidth={3}
          strokeDasharray="4 2"
          strokeLinecap="butt"
        />
        <rect x={5} y={19} width={22} height={8} fill={c('blue', 0)} />
        <path
          d="M5.5 23.5 L9.5 19.5 M6.5 26.5 L13.5 19.5 M11.5 26.5 L18.5 19.5 M16.5 26.5 L23.5 19.5 M21.5 26.5 L26.5 21.5"
          stroke={c('blue')}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
        <R
          x={5.5}
          y={19.5}
          w={21}
          h={7}
          hue="blue"
          fill="none"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path d="M2.5 4 H9" stroke={c('device', 3)} strokeWidth={1.5} strokeLinecap="butt" />
        <path d="M8.5 1.75 L13.5 4 L8.5 6.25 Z" fill={c('device', 3)} />
        <path
          d="M2 8 H14"
          stroke={c('blue', 3)}
          strokeWidth={1.5}
          strokeDasharray="3 1.5"
          strokeLinecap="butt"
        />
        <rect x={2} y={10} width={12} height={4} fill={c('blue', 1)} />
        <path
          d="M3 14 L7 10 M7 14 L11 10 M11 14 L14 11"
          stroke={c('blue', 3)}
          strokeLinecap="butt"
        />
      </>
    ),
  },
}
