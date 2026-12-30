import { Box, c, type IconDrawings, isoFit, onFace, type Proj, type Pt } from '../kit'
import { disc, Prism, step } from './01-build-site-a'
import { Member } from './31-member-cuts'

const bl = isoFit([0, 0, 0, 10, 4.6, 9])
const bs = isoFit([0, 0, 0, 9, 4.8, 9], 16)
const pl = isoFit([0, 0, 0, 9, 1.8, 10])
const ps = isoFit([0, 0, 0, 9, 2, 10], 16)

/** Plates standing across the member between its flanges. */
function Stiffened({
  p,
  l,
  w,
  at,
  t,
}: {
  p: Proj
  l: number
  w: number
  at: readonly number[]
  t: number
}) {
  return (
    <Member p={p} l={l} w={w} web={2.1}>
      {at.map((x) => (
        <Box key={x} p={p} b={[x, 2.1, 1.3, x + t, w - 0.3, 7.7]} hue="blue" shine={false} />
      ))}
    </Member>
  )
}

const PLATE: readonly Pt[] = [
  [0, 0],
  [9, 0],
  [9, 5],
  [4, 10],
  [0, 10],
]

/** A cut plate standing on its own, its corner off, with its bolt holes. */
function Plate({ p, y, holes, r }: { p: Proj; y: number; r: number; holes: readonly Pt[] }) {
  return (
    <Prism
      front={onFace(p, { y }, PLATE)}
      holes={holes.map(([x, z]) => disc(p, { y }, x, z, r))}
      d={step(p, 0, -y, 0)}
      hue="blue"
      face={1}
      edge={c('blue', 'e')}
    />
  )
}

export const ICONS: IconDrawings = {
  stiffener: {
    lg: () => <Stiffened p={bl} l={10} w={4.6} at={[2.2, 5.9]} t={0.8} />,
    sm: () => <Stiffened p={bs} l={9} w={4.8} at={[3]} t={1.4} />,
  },
  'steel-plate': {
    lg: () => (
      <Plate
        p={pl}
        y={1.8}
        r={0.8}
        holes={[
          [2.4, 7.2],
          [2.4, 2.6],
          [6.6, 2.6],
          [5.4, 5.6],
        ]}
      />
    ),
    sm: () => (
      <Plate
        p={ps}
        y={2}
        r={1}
        holes={[
          [2.6, 6.8],
          [2.6, 2.8],
          [6.4, 2.8],
        ]}
      />
    ),
  },
}
