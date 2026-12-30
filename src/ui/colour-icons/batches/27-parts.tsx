import { Box, c, type IconDrawings, isoFit, type Proj } from '../kit'

const l = isoFit([0, 0, 0, 14, 2.6, 7])
const s = isoFit([0, 0, 0, 13, 2.8, 7], 16)

/** A wall layer divided into three panels, one of them picked. */
const panels = (p: Proj, len: number, w: number, gap: number) =>
  [0, 1, 2].map((i) => {
    const step = (len + gap) / 3
    return (
      <Box
        key={i}
        p={p}
        b={[i * step, 0, 0, (i + 1) * step - gap, w, 7]}
        hue={i === 1 ? 'blue' : 'concrete'}
        edge={i === 1 ? c('blue', 'e') : undefined}
      />
    )
  })

export const ICONS: IconDrawings = {
  parts: {
    lg: () => panels(l, 14, 2.6, 1),
    sm: () => panels(s, 13, 2.8, 1.3),
  },
}
