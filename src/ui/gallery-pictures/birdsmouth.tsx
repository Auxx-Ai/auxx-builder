/**
 * Gallery pictures for the roof Birdsmouth modes: a section through the eave, exterior on the left,
 * the rafter over the wall's core and its two top plates. Uses `GalleryPictureFrame` and the
 * theme-aware `gp-*` classes so both light and dark themes read clearly.
 *
 * Keys:
 * - `birdsmouth-none`
 * - `birdsmouth-seat`
 * - `birdsmouth-hap`
 */
import type { ReactNode } from 'react'
import { Band, GalleryPictureFrame } from './frame'

export type BirdsmouthPictureMode = 'none' | 'seat' | 'hap'

/** The wall core's faces (the heel line is its exterior face) and the top of its plates. */
const WALL = { heel: 44, interior: 72, plateTop: 56 } as const
const PLATE = 5
const SLOPE = 0.4
/** The rafter's depth and the roof deck's, measured vertically. */
const RAFTER = 24
const DECK = 3
const TAIL = 12
/** Past the frame's edges, so the wall and the roof run off the picture. */
const OFF_RIGHT = 124
const OFF_BOTTOM = 81
/** The seat's width; the roof drops until its underside meets the plate at the seat's inner end. */
const SEAT = 24

export function BirdsmouthPicture({ mode }: { mode: BirdsmouthPictureMode }) {
  const notched = mode !== 'none'
  const drop = notched ? SEAT * SLOPE : 0
  const under = (x: number) => WALL.plateTop + drop - SLOPE * (x - WALL.heel)
  const top = (x: number) => under(x) - RAFTER
  const seatEnd = WALL.heel + SEAT
  const notch = notched ? `L${seatEnd} ${WALL.plateTop} H${WALL.heel} V${under(WALL.heel)}` : ''
  const hapTop = top(WALL.heel)
  return (
    <GalleryPictureFrame>
      <Band
        x0={WALL.heel}
        x1={WALL.interior}
        y0={WALL.plateTop + 2 * PLATE}
        y1={OFF_BOTTOM}
        className="gp-core gp-edge"
      />
      {[0, 1].map((i) => (
        <Band
          key={i}
          x0={WALL.heel}
          x1={WALL.interior}
          y0={WALL.plateTop + i * PLATE}
          y1={WALL.plateTop + (i + 1) * PLATE}
          className="gp-plate gp-edge"
        />
      ))}
      <path
        d={`M${TAIL} ${top(TAIL) - DECK} L${OFF_RIGHT} ${top(OFF_RIGHT) - DECK} V${top(OFF_RIGHT)} L${TAIL} ${top(TAIL)} Z`}
        className="gp-deck gp-edge"
      />
      <path
        d={`M${TAIL} ${top(TAIL)} L${OFF_RIGHT} ${top(OFF_RIGHT)} V${under(OFF_RIGHT)} ${notch} L${TAIL} ${under(TAIL)} Z`}
        className="gp-host gp-edge"
      />
      {mode === 'seat' && (
        <path d={`M${WALL.heel} ${WALL.plateTop} H${seatEnd}`} className="gp-condition" />
      )}
      {mode === 'hap' && (
        <path
          d={`M${WALL.heel} ${WALL.plateTop} V${hapTop} m-3 4 l3 -4 l3 4 M${WALL.heel - 3} ${WALL.plateTop - 4} l3 4 l3 -4`}
          className="gp-ref-arrow"
        />
      )}
    </GalleryPictureFrame>
  )
}

export const BIRDSMOUTH_PICTURES: Readonly<Record<string, () => ReactNode>> = {
  'birdsmouth-none': () => <BirdsmouthPicture mode="none" />,
  'birdsmouth-seat': () => <BirdsmouthPicture mode="seat" />,
  'birdsmouth-hap': () => <BirdsmouthPicture mode="hap" />,
}
