/**
 * Gallery pictures of the rebar tools' Placement dropdown: keyed `rebar-placement/<value>`, the
 * three orientations (`RebarPlacementOrientation`) and the three placement planes
 * (`RebarPlacementPlane`), whose values do not overlap.
 *
 * Every picture is a host section with the face the user clicks at the bottom (an accent edge and
 * a chevron pointing at it) and its cover drawn dashed. The orientations show a bar lying in the
 * work plane (a closed tie along the cover), along the cover face, or standing off it; the planes
 * show a row of bars cut in section at the near cover, the far cover or mid-depth, the other two
 * planes faint.
 */
import type { ReactNode } from 'react'
import type { RebarPlacementOrientation, RebarPlacementPlane } from '../../model/picture-options'
import { Band, GalleryPictureFrame } from './frame'
import './gallery-pictures.css'
import './tier2-inspector.css'

/** The `galleryPicture` key of a Placement dropdown tile. */
export const rebarPlacementGalleryKey = (
  value: RebarPlacementOrientation | RebarPlacementPlane,
): string => `rebar-placement/${value}`

/** The host section; the clicked (near) face is the bottom edge. */
const HOST = { x0: 12, x1: 108, y0: 10, y1: 62 } as const
/** The cover inset from each face. */
const COVER = 7
const NEAR_Y = HOST.y1 - COVER
const FAR_Y = HOST.y0 + COVER
const CENTER_Y = (HOST.y0 + HOST.y1) / 2

/** The host's section, its clicked face in the accent and a chevron pointing at it. */
function Host({ children }: { children: ReactNode }) {
  return (
    <GalleryPictureFrame>
      <Band x0={HOST.x0} x1={HOST.x1} y0={HOST.y0} y1={HOST.y1} className="gp-host gp-edge" />
      {children}
      <line
        x1={HOST.x0}
        x2={HOST.x1}
        y1={HOST.y1}
        y2={HOST.y1}
        className="gp-condition"
        strokeWidth={1.5}
      />
      <path
        d={`M54 ${HOST.y1 + 13} L60 ${HOST.y1 + 5} L66 ${HOST.y1 + 13}`}
        className="gp-ref-arrow"
      />
    </GalleryPictureFrame>
  )
}

/** A dashed cover line across the host at `y`. */
const CoverLine = ({ y }: { y: number }) => (
  <line x1={HOST.x0 + 2} x2={HOST.x1 - 2} y1={y} y2={y} className="gp-empty" />
)

/** A bar drawn along its length (an accent rod with round ends). */
const Rod = ({ d }: { d: string }) => (
  <path d={d} className="gp-condition" strokeWidth={3.5} strokeLinejoin="round" />
)

/** Parallel to work plane: a closed tie lying in the section, along the cover on every side. */
function WorkPlanePicture() {
  const x0 = HOST.x0 + COVER
  const x1 = HOST.x1 - COVER
  const r = 4
  return (
    <Host>
      <rect x={x0} y={FAR_Y} width={x1 - x0} height={NEAR_Y - FAR_Y} rx={r} className="gp-empty" />
      <Rod
        d={`M${x0 + r} ${FAR_Y} H${x1 - r} Q${x1} ${FAR_Y} ${x1} ${FAR_Y + r} V${NEAR_Y - r} Q${x1} ${NEAR_Y} ${x1 - r} ${NEAR_Y} H${x0 + r} Q${x0} ${NEAR_Y} ${x0} ${NEAR_Y - r} V${FAR_Y + r} Q${x0} ${FAR_Y} ${x0 + r} ${FAR_Y} Z`}
      />
      {/* The tie's hook tails at its closing corner. */}
      <Rod d={`M${x0 + r} ${FAR_Y} L${x0 + 12} ${FAR_Y + 8}`} />
    </Host>
  )
}

/** Parallel to cover: the bar runs along the clicked face's cover line. */
function ParallelCoverPicture() {
  return (
    <Host>
      <CoverLine y={NEAR_Y} />
      <CoverLine y={FAR_Y} />
      <Rod d={`M${HOST.x0 + COVER + 3} ${NEAR_Y} H${HOST.x1 - COVER - 3}`} />
    </Host>
  )
}

/** Perpendicular to cover: the bar stands off the clicked face, from cover to cover. */
function PerpendicularCoverPicture() {
  return (
    <Host>
      <CoverLine y={NEAR_Y} />
      <CoverLine y={FAR_Y} />
      <Rod d={`M60 ${NEAR_Y} V${FAR_Y}`} />
    </Host>
  )
}

const PLANE_Y: Readonly<Record<RebarPlacementPlane, number>> = {
  'near-cover': NEAR_Y,
  'far-cover': FAR_Y,
  center: CENTER_Y,
}

const BAR_XS = [24, 42, 60, 78, 96] as const

/** A placement plane: bars cut in section on the chosen plane through the depth, the others faint. */
function PlanePicture({ plane }: { plane: RebarPlacementPlane }) {
  const y = PLANE_Y[plane]
  return (
    <Host>
      {Object.entries(PLANE_Y)
        .filter(([other]) => other !== plane)
        .map(([other, at]) => (
          <CoverLine key={other} y={at} />
        ))}
      <line x1={HOST.x0 + 2} x2={HOST.x1 - 2} y1={y} y2={y} className="gp-ref-line" />
      {BAR_XS.map((x) => (
        <circle key={x} cx={x} cy={y} r={3.6} className="gp-t2i-chosen" />
      ))}
    </Host>
  )
}

/** Registry entries keyed `rebar-placement/<orientation | plane>`. */
export const REBAR_PLACEMENT_GALLERY_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'rebar-placement/work-plane': () => <WorkPlanePicture />,
  'rebar-placement/parallel-cover': () => <ParallelCoverPicture />,
  'rebar-placement/perpendicular-cover': () => <PerpendicularCoverPicture />,
  'rebar-placement/near-cover': () => <PlanePicture plane="near-cover" />,
  'rebar-placement/far-cover': () => <PlanePicture plane="far-cover" />,
  'rebar-placement/center': () => <PlanePicture plane="center" />,
}
