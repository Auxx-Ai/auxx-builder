/**
 * Detail level pictures: a wall under a joist floor, after the mockup's `DetailThumb`. Coarse draws
 * one solid poché; Medium the layers; Fine the layers with hatching (the insulated stud core, the
 * joists) and the finishes (the ceiling under the joists).
 */
import type { ReactNode } from 'react'
import type { DetailLevel } from '../../model/view-presentation'
import { Band, GalleryPictureFrame, usePatternId } from './frame'

/** The wall's faces, exterior to interior, and the floor's. */
const WALL = { cladding: 16, sheathing: 19, core: 22, finish: 40, interior: 43 } as const
const FLOOR = { top: 10, structureTop: 14, structureBottom: 28, ceiling: 31 } as const
const JOISTS = [52, 72, 92, 112] as const
const JOIST_WIDTH = 5
const BOTTOM = 81
const RIGHT = 121

function Coarse() {
  return (
    <GalleryPictureFrame>
      <path
        d={`M${WALL.cladding} ${FLOOR.top} H${RIGHT} V${FLOOR.structureBottom} H${WALL.interior} V${BOTTOM} H${WALL.cladding} Z`}
        className="gp-poche gp-edge"
      />
    </GalleryPictureFrame>
  )
}

/** Medium and Fine: the layers; Fine adds hatching and the ceiling finish. */
function Layered({ fine }: { fine: boolean }) {
  const hatch = usePatternId('hatch')
  const insulation = usePatternId('insulation')
  const floorBottom = fine ? FLOOR.ceiling : FLOOR.structureBottom
  return (
    <GalleryPictureFrame>
      {fine && (
        <defs>
          <pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse">
            <path d="M0 4 L4 0" className="gp-hatch" />
          </pattern>
          <pattern id={insulation} width="18" height="8" patternUnits="userSpaceOnUse">
            <path d="M0 4 Q2.25 0 4.5 4 T9 4 T13.5 4 T18 4" className="gp-hatch" />
          </pattern>
        </defs>
      )}
      {/* The floor: the deck, the joists between, the rim on the core */}
      <Band
        x0={WALL.core}
        x1={RIGHT}
        y0={FLOOR.top}
        y1={FLOOR.structureTop}
        className="gp-deck gp-edge"
      />
      <Band
        x0={WALL.core}
        x1={WALL.core + 4}
        y0={FLOOR.structureTop}
        y1={FLOOR.structureBottom}
        className="gp-core gp-edge"
      />
      {JOISTS.map((x) => (
        <g key={x}>
          <Band
            x0={x}
            x1={x + JOIST_WIDTH}
            y0={FLOOR.structureTop}
            y1={FLOOR.structureBottom}
            className="gp-core gp-edge"
          />
          {fine && (
            <rect
              x={x}
              y={FLOOR.structureTop}
              width={JOIST_WIDTH}
              height={FLOOR.structureBottom - FLOOR.structureTop}
              fill={`url(#${hatch})`}
            />
          )}
        </g>
      ))}
      {fine && (
        <Band
          x0={WALL.interior}
          x1={RIGHT}
          y0={FLOOR.structureBottom}
          y1={FLOOR.ceiling}
          className="gp-finish gp-edge"
        />
      )}
      {/* The wall: cladding and sheathing up the rim, the core and the finish under the floor */}
      <Band
        x0={WALL.cladding}
        x1={WALL.sheathing}
        y0={FLOOR.top}
        y1={BOTTOM}
        className="gp-cladding gp-edge"
      />
      <Band
        x0={WALL.sheathing}
        x1={WALL.core}
        y0={FLOOR.top}
        y1={BOTTOM}
        className="gp-sheathing gp-edge"
      />
      <Band
        x0={WALL.core}
        x1={WALL.finish}
        y0={FLOOR.structureBottom}
        y1={BOTTOM}
        className="gp-core gp-edge"
      />
      {fine && (
        <rect
          x={WALL.core}
          y={FLOOR.structureBottom}
          width={WALL.finish - WALL.core}
          height={BOTTOM - FLOOR.structureBottom}
          fill={`url(#${insulation})`}
        />
      )}
      <Band
        x0={WALL.finish}
        x1={WALL.interior}
        y0={fine ? floorBottom : FLOOR.structureBottom}
        y1={BOTTOM}
        className="gp-finish gp-edge"
      />
    </GalleryPictureFrame>
  )
}

/** Detail level pictures by key (`detail-level/<DetailLevel>`). */
export const DETAIL_LEVEL_PICTURES: Readonly<
  Record<`detail-level/${DetailLevel}`, () => ReactNode>
> = {
  'detail-level/Coarse': () => <Coarse />,
  'detail-level/Medium': () => <Layered fine={false} />,
  'detail-level/Fine': () => <Layered fine />,
}
