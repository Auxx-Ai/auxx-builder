import { describe, expect, it } from 'vitest'
import { rectangleOf } from './polygon'

const deg = (rad: number) => Math.round(((rad * 180) / Math.PI) * 1000) / 1000

/** The corners of a w × l rectangle centred on 0, 0 with its long side turned `turnDeg`. */
const corners = (w: number, l: number, turnDeg: number, start = 0) => {
  const t = (turnDeg * Math.PI) / 180
  const along = { x: Math.cos(t), y: Math.sin(t) }
  const across = { x: -Math.sin(t), y: Math.cos(t) }
  const at = (u: number, v: number) => ({
    x: along.x * u + across.x * v,
    y: along.y * u + across.y * v,
  })
  const ring = [at(-l / 2, -w / 2), at(l / 2, -w / 2), at(l / 2, w / 2), at(-l / 2, w / 2)]
  return [...ring.slice(start), ...ring.slice(0, start)]
}

describe('rectangle turn (IL-61)', () => {
  it('tells a column standing north from one lying east by its long side', () => {
    const east = rectangleOf(corners(24, 48, 0))!
    const north = rectangleOf(corners(24, 48, 90))!
    expect(deg(east.directionRad)).toBe(0)
    expect(deg(north.directionRad)).toBe(90)
    // The old turn reads both alike.
    expect(deg(east.rotationRad)).toBe(deg(north.rotationRad))
    expect([north.widthMm, north.lengthMm].map(Math.round)).toEqual([24, 48])
  })

  it('reads 0° to 180° whichever corner the outline starts at', () => {
    for (const start of [0, 1, 2, 3]) {
      expect(deg(rectangleOf(corners(10, 30, 30, start))!.directionRad)).toBe(30)
      expect(deg(rectangleOf(corners(10, 30, 150, start))!.directionRad)).toBe(150)
    }
  })

  it('gives a square its turn', () => {
    expect(deg(rectangleOf(corners(20, 20, 100))!.directionRad)).toBe(10)
  })
})
