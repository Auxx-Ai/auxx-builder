/**
 * Layer end pictures (gallery-picker.md GR-E): the five faces a wall layer can end on, drawn for a
 * top end (a floor or roof above the wall) and a base end (one below). A vertical section, exterior
 * on the left: the floor/roof band with its top finish, structure and underside finish, the wall's
 * own end dashed a little short of it, and the exterior layer drawn to the face the tile names (the
 * face marked in the accent on the right); the other layers keep the wall's end. Schematic, not to
 * scale.
 *
 * Keys: `layer-end/<end>/<face>`, `end` `top` or `base`, `face` a `LayerEndFace`
 * (`layerEndPictureKey` in `wall-joint-model.ts`).
 */
import type { ReactNode } from 'react'
import { LAYER_END_FACES, type LayerEndFace, type WallJointEnd } from '../../model/wall-joints'
import { Band, GalleryPictureFrame } from './frame'

/** The layer faces across the wall, exterior to interior. */
const X = { exterior: 38, core: 47, finish: 68, interior: 73 } as const
const OFF_LEFT = -1
const OFF_RIGHT = 121
const OFF_TOP = -1
const OFF_BOTTOM = 81

/** Where each face lies, by end: the host's faces and the wall's own end, a gap short of it. */
const FACE_Y: Readonly<Record<WallJointEnd, Record<LayerEndFace, number>>> = {
  top: {
    'host-top': 10,
    'host-structure-top': 15,
    'host-structure-bottom': 32,
    'host-bottom': 37,
    wall: 46,
  },
  base: {
    wall: 34,
    'host-top': 43,
    'host-structure-top': 48,
    'host-structure-bottom': 65,
    'host-bottom': 70,
  },
}

/** One face's picture at one end. */
function LayerEnd({ end, face }: { end: WallJointEnd; face: LayerEndFace }) {
  const y = FACE_Y[end]
  const wallEnd = y.wall
  /** A layer from the wall's far side to `to`. */
  const span = (to: number): [number, number] => (end === 'top' ? [to, OFF_BOTTOM] : [OFF_TOP, to])
  const [coreFrom, coreTo] = span(wallEnd)
  const [layerFrom, layerTo] = span(y[face])
  const markY = y[face]
  return (
    <GalleryPictureFrame>
      {/* The floor or roof: top finish, structure, underside finish */}
      <Band
        x0={OFF_LEFT}
        x1={OFF_RIGHT}
        y0={y['host-top']}
        y1={y['host-structure-top']}
        className="gp-deck gp-edge"
      />
      <Band
        x0={OFF_LEFT}
        x1={OFF_RIGHT}
        y0={y['host-structure-top']}
        y1={y['host-structure-bottom']}
        className="gp-host gp-edge"
      />
      <Band
        x0={OFF_LEFT}
        x1={OFF_RIGHT}
        y0={y['host-structure-bottom']}
        y1={y['host-bottom']}
        className="gp-deck gp-edge"
      />
      {/* The wall's other layers end with the wall */}
      <Band x0={X.core} x1={X.finish} y0={coreFrom} y1={coreTo} className="gp-core gp-edge" />
      <Band x0={X.finish} x1={X.interior} y0={coreFrom} y1={coreTo} className="gp-finish gp-edge" />
      {/* The layer the field sets, to the chosen face */}
      <Band
        x0={X.exterior}
        x1={X.core}
        y0={layerFrom}
        y1={layerTo}
        className="gp-cladding gp-edge"
      />
      <line
        x1={X.exterior - 5}
        x2={X.interior + 5}
        y1={wallEnd}
        y2={wallEnd}
        className="gp-wall-end"
      />
      {/* The chosen face, marked beside the wall */}
      <line x1={X.interior + 12} x2={114} y1={markY} y2={markY} className="gp-condition" />
      <path d={`M${X.interior + 7} ${markY} l5 -3.5 v7 Z`} className="gp-level-head-active" />
    </GalleryPictureFrame>
  )
}

/** Layer end pictures by key (`layer-end/<end>/<face>`). */
export const LAYER_END_PICTURES: Readonly<Record<string, () => ReactNode>> = Object.fromEntries(
  (['top', 'base'] as const).flatMap((end) =>
    LAYER_END_FACES.map((face) => [
      `layer-end/${end}/${face}`,
      () => <LayerEnd end={end} face={face} />,
    ]),
  ),
)
