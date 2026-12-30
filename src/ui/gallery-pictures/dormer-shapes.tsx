/**
 * Gallery pictures for the Dormer tool's and the Inspector's Shape picker (mockup 6.1): one dormer
 * on the front slope of a house, in the projection and the colors of the slope shapes
 * (`slope-shapes.tsx`). Keys: `dormer-shape/<DormerShape>`.
 */
import type { ReactNode } from 'react'
import type { DormerShape } from '../../model/picture-options'
import { GalleryPictureFrame } from './frame'
import { L, poly, W, type P3 } from './slope-shapes'

/** The house: its eave, and its ridge behind the middle so the front slope shows large. */
const EAVE = 12
const RIDGE = 34
const RIDGE_Y = 8
const SLOPE = (RIDGE - EAVE) / (W - RIDGE_Y)
/** The front slope's height at `y`, and where it has the height `z`. */
const roofZ = (y: number) => EAVE + (W - y) * SLOPE
const roofY = (z: number) => W - (z - EAVE) / SLOPE

/** The dormer's sides and middle along the house, and its front's `y` (a wall dormer's is `W`). */
const A = 16
const B = 40
const M = (A + B) / 2
const FRONT = 29
/** The rise of a gable's or hip's roof, and of a shed's per unit of depth. */
const RISE = 8
const SHED_SLOPE = 0.25

const Face = ({ look, of }: { look: string; of: readonly P3[] }) => (
  <polygon points={poly(of)} className={`gp-${look} gp-edge`} />
)

/** The house under the dormer; `front`: its front wall with a wall dormer's on top. */
const House = ({ front = [] }: { front?: readonly P3[] }) => (
  <>
    <Face
      look="finish"
      of={[
        [L, W, 0],
        [L, 0, 0],
        [L, 0, 22],
        [L, RIDGE_Y, RIDGE],
        [L, W, EAVE],
      ]}
    />
    <Face
      look="core"
      of={[
        [0, W, EAVE],
        [L, W, EAVE],
        [L, RIDGE_Y, RIDGE],
        [0, RIDGE_Y, RIDGE],
      ]}
    />
    <Face look="host" of={[[0, W, 0], [L, W, 0], [L, W, EAVE], ...front, [0, W, EAVE]]} />
  </>
)

/** The window in a front wall at `y` between the heights `from` and `to`. */
const Window = ({ y, from, to }: { y: number; from: number; to: number }) => (
  <Face
    look="sheathing"
    of={[
      [M - 5, y, from],
      [M + 5, y, from],
      [M + 5, y, to],
      [M - 5, y, to],
    ]}
  />
)

/** A dormer with a ridge: a gable, or a hip whose front slopes back too. */
function Ridged({ hip = false }: { hip?: boolean }) {
  const foot = roofZ(FRONT)
  const eave = foot + 8
  const ridge = eave + RISE
  const start: P3 = [M, hip ? FRONT - 8 : FRONT, ridge]
  const end: P3 = [M, roofY(ridge), ridge]
  return (
    <GalleryPictureFrame>
      <House />
      <Face
        look="finish"
        of={[
          [B, FRONT, foot],
          [B, FRONT, eave],
          [B, roofY(eave), eave],
        ]}
      />
      <Face look="plate" of={[[A, FRONT, eave], start, end, [A, roofY(eave), eave]]} />
      <Face look="plate" of={[[B, FRONT, eave], start, end, [B, roofY(eave), eave]]} />
      <Face
        look="host"
        of={[
          [A, FRONT, foot],
          [B, FRONT, foot],
          [B, FRONT, eave],
          ...(hip ? [] : [start]),
          [A, FRONT, eave],
        ]}
      />
      {hip && <Face look="plate" of={[[A, FRONT, eave], [B, FRONT, eave], start]} />}
      <Window y={FRONT} from={foot + 2.5} to={eave - 0.5} />
    </GalleryPictureFrame>
  )
}

function Shed() {
  const foot = roofZ(FRONT)
  const eave = foot + 10
  // Where the flatter roof runs into the house's.
  const back = FRONT - (eave - foot) / (SLOPE - SHED_SLOPE)
  const top = roofZ(back)
  return (
    <GalleryPictureFrame>
      <House />
      <Face
        look="finish"
        of={[
          [B, FRONT, foot],
          [B, FRONT, eave],
          [B, back, top],
        ]}
      />
      <Face
        look="plate"
        of={[
          [A, FRONT, eave],
          [B, FRONT, eave],
          [B, back, top],
          [A, back, top],
        ]}
      />
      <Face
        look="host"
        of={[
          [A, FRONT, foot],
          [B, FRONT, foot],
          [B, FRONT, eave],
          [A, FRONT, eave],
        ]}
      />
      <Window y={FRONT} from={foot + 2.5} to={eave - 2} />
    </GalleryPictureFrame>
  )
}

/** The front carries the house's wall up through the eave. */
function WallDormer() {
  const eave = EAVE + 10
  const ridge = eave + RISE
  const start: P3 = [M, W, ridge]
  const end: P3 = [M, roofY(ridge), ridge]
  return (
    <GalleryPictureFrame>
      <House front={[[B, W, EAVE], [B, W, eave], start, [A, W, eave], [A, W, EAVE]]} />
      <Face
        look="finish"
        of={[
          [B, W, EAVE],
          [B, W, eave],
          [B, roofY(eave), eave],
        ]}
      />
      <Face look="plate" of={[[A, W, eave], start, end, [A, roofY(eave), eave]]} />
      <Face look="plate" of={[[B, W, eave], start, end, [B, roofY(eave), eave]]} />
      <Window y={W} from={8} to={eave - 1} />
    </GalleryPictureFrame>
  )
}

export const DORMER_SHAPE_PICTURES = {
  'dormer-shape/gable': () => <Ridged />,
  'dormer-shape/hip': () => <Ridged hip />,
  'dormer-shape/shed': () => <Shed />,
  'dormer-shape/wall': () => <WallDormer />,
} satisfies Record<`dormer-shape/${DormerShape}`, () => ReactNode>
