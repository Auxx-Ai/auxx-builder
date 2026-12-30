import { Bars, c, type IconDrawings } from '../kit'

/** A view title: the numbered bubble, its line, the view's name over it and the scale under it. */
export const ICONS: IconDrawings = {
  'view-title': {
    lg: () => (
      <>
        <path d="M21 16 H30.5" stroke={c('blue', 3)} strokeWidth={2} strokeLinecap="butt" />
        <Bars rows={[[22.5, 9, 8]]} t={6} />
        <Bars rows={[[22.5, 22, 5.5]]} t={4} />
        <circle
          cx={11.5}
          cy={16}
          r={10}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={2}
        />
        <path d="M8.5 12.5 L12.25 9.75 V22" stroke={c('blue', 3)} strokeWidth={3} />
      </>
    ),
    sm: () => (
      <>
        <path d="M10 8.5 H15.5" stroke={c('blue', 3)} strokeLinecap="butt" />
        <Bars rows={[[12, 5.5, 3.5]]} t={3} />
        <Bars rows={[[12, 11, 2.5]]} t={2} />
        <circle
          cx={5.75}
          cy={8.5}
          r={5}
          fill={c('blue', 0)}
          stroke={c('blue', 3)}
          strokeWidth={1.25}
        />
        <path d="M4.5 7 L6.25 5.75 V11.5" stroke={c('blue', 3)} strokeWidth={1.5} />
      </>
    ),
  },
}
