/**
 * Gallery pictures for the Roof and Floor sketch bar's Slope mode picker (mockup 1.4): isometric
 * forms in `GalleryPictureFrame` using theme-aware `gp-*` classes.
 *
 * Keys:
 * - `slope-shape/roof-gable`, `slope-shape/roof-gambrel`, `slope-shape/roof-hip`,
 *   `slope-shape/roof-mansard`, `slope-shape/roof-shed`, `slope-shape/roof-flat`
 * - `slope-shape/floor-flat`, `slope-shape/floor-shed`, `slope-shape/floor-slope-arrow`
 */
import type { ReactNode } from 'react'
import { GalleryPictureFrame } from './frame'

export type P3 = readonly [number, number, number]
type P2 = readonly [number, number]

/** The length and width of the drawn building. */
export const L = 56
export const W = 36

function iso(x: number, y: number, z: number, baseY = 56): P2 {
  return [
    60 + (x - L / 2) * 0.82 - (y - W / 2) * 0.62,
    baseY + (x - L / 2) * 0.34 + (y - W / 2) * 0.44 - z,
  ]
}

const pt = ([x, y]: P2) => `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`
export const poly = (points: readonly P3[], baseY = 56) =>
  points.map((p) => pt(iso(p[0], p[1], p[2], baseY))).join(' ')

function RoofGable() {
  const h = 14
  const r = 30
  return (
    <GalleryPictureFrame>
      <polygon
        points={poly([
          [0, W, 0],
          [L, W, 0],
          [L, W, h],
          [0, W, h],
        ])}
        className="gp-host gp-edge"
      />
      <polygon
        points={poly([
          [L, W, 0],
          [L, 0, 0],
          [L, 0, h],
          [L, W / 2, r],
          [L, W, h],
        ])}
        className="gp-finish gp-edge"
      />
      <polygon
        points={poly([
          [0, 0, h],
          [L, 0, h],
          [L, W / 2, r],
          [0, W / 2, r],
        ])}
        className="gp-plate gp-edge"
      />
      <polygon
        points={poly([
          [0, W, h],
          [L, W, h],
          [L, W / 2, r],
          [0, W / 2, r],
        ])}
        className="gp-core gp-edge"
      />
    </GalleryPictureFrame>
  )
}

function RoofShed() {
  const low = 14
  const high = 28
  return (
    <GalleryPictureFrame>
      <polygon
        points={poly([
          [0, W, 0],
          [L, W, 0],
          [L, W, low],
          [0, W, low],
        ])}
        className="gp-host gp-edge"
      />
      <polygon
        points={poly([
          [L, W, 0],
          [L, 0, 0],
          [L, 0, high],
          [L, W, low],
        ])}
        className="gp-finish gp-edge"
      />
      <polygon
        points={poly([
          [0, W, low],
          [L, W, low],
          [L, 0, high],
          [0, 0, high],
        ])}
        className="gp-core gp-edge"
      />
    </GalleryPictureFrame>
  )
}

function RoofHip() {
  const h = 14
  const r = 30
  const inset = W / 2
  return (
    <GalleryPictureFrame>
      <polygon
        points={poly([
          [0, W, 0],
          [L, W, 0],
          [L, W, h],
          [0, W, h],
        ])}
        className="gp-host gp-edge"
      />
      <polygon
        points={poly([
          [L, W, 0],
          [L, 0, 0],
          [L, 0, h],
          [L, W, h],
        ])}
        className="gp-finish gp-edge"
      />
      <polygon
        points={poly([
          [0, 0, h],
          [0, W, h],
          [inset, W / 2, r],
        ])}
        className="gp-sheathing gp-edge"
      />
      <polygon
        points={poly([
          [0, 0, h],
          [L, 0, h],
          [L - inset, W / 2, r],
          [inset, W / 2, r],
        ])}
        className="gp-plate gp-edge"
      />
      <polygon
        points={poly([
          [0, W, h],
          [L, W, h],
          [L - inset, W / 2, r],
          [inset, W / 2, r],
        ])}
        className="gp-core gp-edge"
      />
      <polygon
        points={poly([
          [L, W, h],
          [L, 0, h],
          [L - inset, W / 2, r],
        ])}
        className="gp-plate gp-edge"
      />
    </GalleryPictureFrame>
  )
}

const Face = ({ look, of }: { look: string; of: readonly P3[] }) => (
  <polygon points={poly(of)} className={`gp-${look} gp-edge`} />
)

/** Eave, break and ridge height of the roofs with two slopes, and how far in the break lies. */
const EAVE = 14
const BREAK = 23
const RIDGE = 30
const IN = 5

/** The two walls that face the viewer, the one on the right up to the eave or the gable's outline. */
const Walls = ({ gable = [] }: { gable?: readonly P3[] }) => (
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
    <Face look="finish" of={[[L, W, 0], [L, 0, 0], [L, 0, EAVE], ...gable, [L, W, EAVE]]} />
  </>
)

function RoofGambrel() {
  /** The slope between two lines along the roof, each at its distance from the back and height. */
  const slope = (look: string, [y1, z1]: P2, [y2, z2]: P2) => (
    <Face
      look={look}
      of={[
        [0, y1, z1],
        [L, y1, z1],
        [L, y2, z2],
        [0, y2, z2],
      ]}
    />
  )
  return (
    <GalleryPictureFrame>
      {slope('plate', [0, EAVE], [IN, BREAK])}
      {slope('plate', [IN, BREAK], [W / 2, RIDGE])}
      <Walls
        gable={[
          [L, IN, BREAK],
          [L, W / 2, RIDGE],
          [L, W - IN, BREAK],
        ]}
      />
      {slope('core', [W, EAVE], [W - IN, BREAK])}
      {slope('core', [W - IN, BREAK], [W / 2, RIDGE])}
    </GalleryPictureFrame>
  )
}

function RoofMansard() {
  /** The corners `inset` from the eaves at height `z`: northwest, northeast, southeast, southwest. */
  const ring = (inset: number, z: number): readonly P3[] => [
    [inset, inset, z],
    [L - inset, inset, z],
    [L - inset, W - inset, z],
    [inset, W - inset, z],
  ]
  const [eaves, line, ridge] = [ring(0, EAVE), ring(IN, BREAK), ring(W / 2, RIDGE)]
  /** Side `i` of the roof from one ring up to the next. */
  const slope = (look: string, i: number, from: readonly P3[], to: readonly P3[]) => (
    <Face look={look} of={[from[i]!, from[(i + 1) % 4]!, to[(i + 1) % 4]!, to[i]!]} />
  )
  return (
    <GalleryPictureFrame>
      <Walls />
      {slope('plate', 0, eaves, line)}
      {slope('sheathing', 3, eaves, line)}
      {slope('plate', 0, line, ridge)}
      {slope('sheathing', 3, line, ridge)}
      {slope('core', 2, eaves, line)}
      {slope('plate', 1, eaves, line)}
      {slope('core', 2, line, ridge)}
      {slope('plate', 1, line, ridge)}
    </GalleryPictureFrame>
  )
}

function RoofFlat() {
  const h = 16
  return (
    <GalleryPictureFrame>
      <polygon
        points={poly([
          [0, W, 0],
          [L, W, 0],
          [L, W, h],
          [0, W, h],
        ])}
        className="gp-host gp-edge"
      />
      <polygon
        points={poly([
          [L, W, 0],
          [L, 0, 0],
          [L, 0, h],
          [L, W, h],
        ])}
        className="gp-finish gp-edge"
      />
      <polygon
        points={poly([
          [0, 0, h],
          [L, 0, h],
          [L, W, h],
          [0, W, h],
        ])}
        className="gp-core gp-edge"
      />
    </GalleryPictureFrame>
  )
}

function FloorFlat() {
  const t = 6
  const baseY = 48
  return (
    <GalleryPictureFrame>
      <polygon
        points={poly(
          [
            [0, W, 0],
            [L, W, 0],
            [L, W, t],
            [0, W, t],
          ],
          baseY,
        )}
        className="gp-host gp-edge"
      />
      <polygon
        points={poly(
          [
            [L, W, 0],
            [L, 0, 0],
            [L, 0, t],
            [L, W, t],
          ],
          baseY,
        )}
        className="gp-deck gp-edge"
      />
      <polygon
        points={poly(
          [
            [0, 0, t],
            [L, 0, t],
            [L, W, t],
            [0, W, t],
          ],
          baseY,
        )}
        className="gp-core gp-edge"
      />
    </GalleryPictureFrame>
  )
}

function FloorShed() {
  const t = 6
  const rise = 12
  const baseY = 52
  return (
    <GalleryPictureFrame>
      <polygon
        points={poly(
          [
            [0, W, 0],
            [L, W, 0],
            [L, W, t],
            [0, W, t],
          ],
          baseY,
        )}
        className="gp-host gp-edge"
      />
      <polygon
        points={poly(
          [
            [L, W, 0],
            [L, 0, rise],
            [L, 0, rise + t],
            [L, W, t],
          ],
          baseY,
        )}
        className="gp-deck gp-edge"
      />
      <polygon
        points={poly(
          [
            [0, 0, rise + t],
            [L, 0, rise + t],
            [L, W, t],
            [0, W, t],
          ],
          baseY,
        )}
        className="gp-core gp-edge"
      />
    </GalleryPictureFrame>
  )
}

function FloorSlopeArrow() {
  const t = 6
  const rise = 12
  const baseY = 52
  const tail = iso(14, W - 8, t + 1.5, baseY)
  const head = iso(L - 12, 8, rise + t - 1.5, baseY)
  const dx = head[0] - tail[0]
  const dy = head[1] - tail[1]
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const left: P2 = [head[0] - ux * 7 - uy * 3.5, head[1] - uy * 7 + ux * 3.5]
  const right: P2 = [head[0] - ux * 7 + uy * 3.5, head[1] - uy * 7 - ux * 3.5]
  return (
    <GalleryPictureFrame>
      <polygon
        points={poly(
          [
            [0, W, 0],
            [L, W, 0],
            [L, W, t],
            [0, W, t],
          ],
          baseY,
        )}
        className="gp-host gp-edge"
      />
      <polygon
        points={poly(
          [
            [L, W, 0],
            [L, 0, rise],
            [L, 0, rise + t],
            [L, W, t],
          ],
          baseY,
        )}
        className="gp-deck gp-edge"
      />
      <polygon
        points={poly(
          [
            [0, 0, rise + t],
            [L, 0, rise + t],
            [L, W, t],
            [0, W, t],
          ],
          baseY,
        )}
        className="gp-core gp-edge"
      />
      <line x1={tail[0]} y1={tail[1]} x2={head[0]} y2={head[1]} className="gp-symbol-mark" />
      <polyline points={`${pt(left)} ${pt(head)} ${pt(right)}`} className="gp-symbol-mark" />
      <circle cx={tail[0]} cy={tail[1]} r={2} className="gp-symbol" />
    </GalleryPictureFrame>
  )
}

export const SLOPE_SHAPE_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'slope-shape/roof-gable': () => <RoofGable />,
  'slope-shape/roof-gambrel': () => <RoofGambrel />,
  'slope-shape/roof-shed': () => <RoofShed />,
  'slope-shape/roof-hip': () => <RoofHip />,
  'slope-shape/roof-mansard': () => <RoofMansard />,
  'slope-shape/roof-flat': () => <RoofFlat />,
  'slope-shape/floor-flat': () => <FloorFlat />,
  'slope-shape/floor-shed': () => <FloorShed />,
  'slope-shape/floor-slope-arrow': () => <FloorSlopeArrow />,
}
