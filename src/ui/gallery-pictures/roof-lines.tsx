/**
 * Gallery pictures for the roof sketch bar's line kind picker: the roof of the slope shapes
 * (`slope-shapes.tsx`) with the line each kind draws in the sketch accent of the ribbon's icons.
 * Keys: `roof-line/<RoofLineKind>`.
 */
import type { ReactNode } from 'react'
import type { RoofLineKind } from '../../editor/sketch/roof-lines'
import { GalleryPictureFrame } from './frame'
import { L, poly, W, type P3 } from './slope-shapes'

/** Eave and ridge height of the roofs. */
const EAVE = 14
const RIDGE = 30

const Face = ({ look, of }: { look: string; of: readonly P3[] }) => (
  <polygon points={poly(of)} className={`gp-${look} gp-edge`} />
)
const Line = ({ of, closed = false }: { of: readonly P3[]; closed?: boolean }) =>
  closed ? (
    <polygon points={poly(of)} className="gp-sketch-line" />
  ) : (
    <polyline points={poly(of)} className="gp-sketch-line" />
  )
/** The rectangle `inset` inside the eaves at height `z`: northwest, northeast, southeast, southwest. */
const ring = (inset: number, z: number): [P3, P3, P3, P3] => [
  [inset, inset, z],
  [L - inset, inset, z],
  [L - inset, W - inset, z],
  [inset, W - inset, z],
]

/** The walls under the roof that face the viewer. */
const Walls = () => (
  <>
    <Face
      look="host"
      of={[
        [0, W, 0],
        [L, W, 0],
        [L, W, EAVE],
        [0, W, EAVE],
      ]}
    />
    <Face
      look="finish"
      of={[
        [L, W, 0],
        [L, 0, 0],
        [L, 0, EAVE],
        [L, W, EAVE],
      ]}
    />
  </>
)

/** The four slopes between two rings, the ones behind first. */
function Slopes({
  from,
  to,
  back = null,
}: {
  from: readonly P3[]
  to: readonly P3[]
  /** Drawn between the slopes behind and the ones in front. */
  back?: ReactNode
}) {
  const slope = (i: number, look: string) => (
    <Face look={look} of={[from[i]!, from[(i + 1) % 4]!, to[(i + 1) % 4]!, to[i]!]} />
  )
  return (
    <>
      {slope(0, 'plate')}
      {slope(3, 'sheathing')}
      {back}
      {slope(2, 'core')}
      {slope(1, 'plate')}
    </>
  )
}

const HIP_TOP: readonly P3[] = [
  [W / 2, W / 2, RIDGE],
  [L - W / 2, W / 2, RIDGE],
  [L - W / 2, W / 2, RIDGE],
  [W / 2, W / 2, RIDGE],
]

const Outline = () => (
  <GalleryPictureFrame>
    <Walls />
    <Slopes from={ring(0, EAVE)} to={HIP_TOP} />
    <Line of={[ring(0, EAVE)[3], ring(0, EAVE)[2], ring(0, EAVE)[1]]} />
  </GalleryPictureFrame>
)

function Opening() {
  // A hole in the front slope.
  const on = (x: number, y: number): P3 => [x, y, EAVE + ((W - y) / (W / 2)) * (RIDGE - EAVE)]
  const hole = [on(22, 23), on(37, 23), on(37, 31), on(22, 31)]
  return (
    <GalleryPictureFrame>
      <Walls />
      <Slopes from={ring(0, EAVE)} to={HIP_TOP} />
      <Face look="deck" of={hole} />
      <Line of={hole} closed />
    </GalleryPictureFrame>
  )
}

function Courtyard() {
  const top = ring(6, EAVE + 5)
  const eaves = ring(12, EAVE)
  return (
    <GalleryPictureFrame>
      <Walls />
      <Slopes
        from={ring(0, EAVE)}
        to={top}
        back={<Slopes from={top} to={eaves} back={<Face look="deck" of={eaves} />} />}
      />
      <Line of={eaves} closed />
    </GalleryPictureFrame>
  )
}

function WallLine() {
  // A lean-to against the wall of a second story.
  const wallY = 14
  const meets = 25
  const top = 34
  return (
    <GalleryPictureFrame>
      <Face
        look="finish"
        of={[
          [L, W, 0],
          [L, 0, 0],
          [L, 0, top],
          [L, wallY, top],
          [L, wallY, meets],
          [L, W, EAVE],
        ]}
      />
      <Face
        look="host"
        of={[
          [0, wallY, meets],
          [L, wallY, meets],
          [L, wallY, top],
          [0, wallY, top],
        ]}
      />
      <Face
        look="finish"
        of={[
          [0, 0, top],
          [L, 0, top],
          [L, wallY, top],
          [0, wallY, top],
        ]}
      />
      <Face
        look="host"
        of={[
          [0, W, 0],
          [L, W, 0],
          [L, W, EAVE],
          [0, W, EAVE],
        ]}
      />
      <Face
        look="core"
        of={[
          [0, W, EAVE],
          [L, W, EAVE],
          [L, wallY, meets],
          [0, wallY, meets],
        ]}
      />
      <Line
        of={[
          [0, wallY, meets],
          [L, wallY, meets],
        ]}
      />
    </GalleryPictureFrame>
  )
}

function Break() {
  const flat = ring(9, (EAVE + RIDGE) / 2)
  return (
    <GalleryPictureFrame>
      <Walls />
      <Slopes from={ring(0, EAVE)} to={flat} />
      <Face look="finish" of={flat} />
      <Line of={flat} closed />
    </GalleryPictureFrame>
  )
}

export const ROOF_LINE_PICTURES = {
  'roof-line/outline': () => <Outline />,
  'roof-line/opening': () => <Opening />,
  'roof-line/courtyard': () => <Courtyard />,
  'roof-line/wall-line': () => <WallLine />,
  'roof-line/break': () => <Break />,
} satisfies Record<`roof-line/${RoofLineKind}`, () => ReactNode>
