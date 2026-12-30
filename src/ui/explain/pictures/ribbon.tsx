/**
 * Ribbon tools' pictures. Owned by `EC-4`.
 *
 * - `ribbon/join-geometry`, `ribbon/unjoin-geometry`, `ribbon/switch-geometry-join-order`: a wall
 *   and a floor slab crossing it, in section, before and after the tool, an arrow between. The
 *   states: `overlap` (not joined, both outlines run through the shared part), `wall` (joined, the
 *   wall keeps the overlap and the floor stops at its faces: the default order, JK5) and `floor`
 *   (joined, the floor runs through and the wall stops at it). Not shown yet: Join is a selection
 *   bar command, not a ribbon button; kept for the selection bar's cards.
 * - `ribbon/trim`: Trim/Extend to Corner in plan. Before, one wall runs past the corner and the
 *   other stops short of it, a dot on the part of each that is kept (the two clicks); after, one
 *   clean corner.
 *
 * Theme colours only (`gallery-pictures.css`), so light and dark both read; drawn still.
 */
import type { ReactNode } from 'react'
import { Band, GalleryPictureFrame } from '../../gallery-pictures/frame'
import type { ExplainPictureDraw } from './index'

type JoinState = 'overlap' | 'wall' | 'floor'

/** One panel's wall and floor, in panel units from its left edge (48 wide). */
const WALL = { x0: 19, x1: 29, y0: 10, y1: 72 } as const
const FLOOR = { x0: 1, x1: 47, y0: 36, y1: 45 } as const

/** A wall and a floor in section at `x`, in `state`. */
function JoinPanel({ x, state }: { x: number; state: JoinState }): ReactNode {
  const wall = { x0: x + WALL.x0, x1: x + WALL.x1 }
  const floor = { x0: x + FLOOR.x0, x1: x + FLOOR.x1 }
  if (state === 'wall')
    return (
      <g>
        <Band x0={floor.x0} x1={wall.x0} y0={FLOOR.y0} y1={FLOOR.y1} className="gp-host gp-edge" />
        <Band x0={wall.x1} x1={floor.x1} y0={FLOOR.y0} y1={FLOOR.y1} className="gp-host gp-edge" />
        <Band x0={wall.x0} x1={wall.x1} y0={WALL.y0} y1={WALL.y1} className="gp-core gp-edge" />
      </g>
    )
  if (state === 'floor')
    return (
      <g>
        <Band x0={wall.x0} x1={wall.x1} y0={WALL.y0} y1={FLOOR.y0} className="gp-core gp-edge" />
        <Band x0={wall.x0} x1={wall.x1} y0={FLOOR.y1} y1={WALL.y1} className="gp-core gp-edge" />
        <Band x0={floor.x0} x1={floor.x1} y0={FLOOR.y0} y1={FLOOR.y1} className="gp-host gp-edge" />
      </g>
    )
  // Not joined: both shapes whole, the wall's outline drawn again over the floor so the shared
  // part shows every line of both.
  return (
    <g>
      <Band x0={wall.x0} x1={wall.x1} y0={WALL.y0} y1={WALL.y1} className="gp-core gp-edge" />
      <Band x0={floor.x0} x1={floor.x1} y0={FLOOR.y0} y1={FLOOR.y1} className="gp-host gp-edge" />
      <Band x0={wall.x0} x1={wall.x1} y0={WALL.y0} y1={WALL.y1} className="gp-edge" />
    </g>
  )
}

/** Before at the left, after at the right, an arrow between. */
function JoinBeforeAfter({ before, after }: { before: JoinState; after: JoinState }) {
  return (
    <GalleryPictureFrame>
      <JoinPanel x={2} state={before} />
      <path d="M53 40.5 H66 M62 37 L66 40.5 L62 44" className="gp-ref-arrow" />
      <JoinPanel x={70} state={after} />
    </GalleryPictureFrame>
  )
}

/** Trim's walls in plan, panel units (48 wide): A along the top, B down the right, 8 thick. */
const TRIM = { left: 4, top: 16, thick: 8, corner: 34, bottom: 70 } as const

/** Before Trim: A runs past B, B stops short of A; the clicks on the parts to keep. */
function TrimBefore({ x }: { x: number }): ReactNode {
  const { left, top, thick, corner, bottom } = TRIM
  return (
    <g>
      <Band x0={x + left} x1={x + 46} y0={top} y1={top + thick} className="gp-core gp-edge" />
      <Band
        x0={x + corner - thick}
        x1={x + corner}
        y0={top + thick + 9}
        y1={bottom}
        className="gp-core gp-edge"
      />
      <circle cx={x + 13} cy={top + thick / 2} r={2.25} className="gp-vertex" />
      <circle cx={x + corner - thick / 2} cy={58} r={2.25} className="gp-vertex" />
    </g>
  )
}

/** After Trim: the two walls meet in one corner. */
function TrimAfter({ x }: { x: number }): ReactNode {
  const { left, top, thick, corner, bottom } = TRIM
  const outline = `M${x + left} ${top} H${x + corner} V${bottom} H${x + corner - thick} V${top + thick} H${x + left} Z`
  return <path d={outline} className="gp-core gp-edge" />
}

function TrimPicture() {
  return (
    <GalleryPictureFrame>
      <TrimBefore x={2} />
      <path d="M53 40.5 H66 M62 37 L66 40.5 L62 44" className="gp-ref-arrow" />
      <TrimAfter x={70} />
    </GalleryPictureFrame>
  )
}

export const RIBBON_EXPLAIN_PICTURES: Readonly<Record<string, ExplainPictureDraw>> = {
  'ribbon/trim': () => <TrimPicture />,
  'ribbon/join-geometry': () => <JoinBeforeAfter before="overlap" after="wall" />,
  'ribbon/unjoin-geometry': () => <JoinBeforeAfter before="wall" after="overlap" />,
  'ribbon/switch-geometry-join-order': () => <JoinBeforeAfter before="wall" after="floor" />,
}
