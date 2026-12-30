import { describe, expect, it } from 'vitest'
import { DrawnPage, run } from '../drawing/test-fixtures'
import { areasCoverViews, areaVariant, shapesEntryOf, spotsEntryOf } from './passes'

const BOX = { minX: 16.2, minY: 8.7, maxX: 744.9, maxY: 1018.1 }
const OLD_BOX = { minX: 19.6, minY: 103.8, maxX: 721.2, maxY: 1018.1 }
const scale = { ratio: 128, source: 'scale-text' as const }

describe('areasCoverViews', () => {
  it('holds when each view has a reading in its box, through the points round trip', () => {
    const near = { ...BOX, minX: BOX.minX + 0.2 }
    const variants = { [areaVariant(null, scale, null)]: {}, [areaVariant(near, scale, null)]: {} }
    expect(areasCoverViews(variants, [{ boxMm: BOX }])).toBe(true)
  })

  it('fails for a view re-read into a box no reading was taken in', () => {
    const variants = {
      [areaVariant(null, scale, null)]: {},
      [areaVariant(OLD_BOX, scale, null)]: {},
    }
    expect(areasCoverViews(variants, [{ boxMm: BOX }])).toBe(false)
  })

  it('fails with no entry, and holds with no views', () => {
    expect(areasCoverViews(undefined, [{ boxMm: BOX }])).toBe(false)
    expect(areasCoverViews(undefined, [])).toBe(true)
  })

  it('leaves out a view with no size, which is never read', () => {
    expect(areasCoverViews({}, [{ boxMm: { ...BOX, maxX: BOX.minX } }])).toBe(true)
  })
})

/* The `spots` pass reads metric elevations and the added prefixes. */

describe('the spots pass', () => {
  it('reads metres written to the millimetre and the added prefixes', () => {
    const page = new DrawnPage()
    const runs = [
      run('+12.500', 10, 10),
      run('RL 45.300', 10, 30),
      run(`T.O.S. 100'-6"`, 10, 50),
      run('-2', 10, 70),
    ]
    const entry = spotsEntryOf(page.linework(), runs, 0, null)
    expect(entry.spots.map((spot) => [spot.text, spot.valueMm])).toEqual([
      ['+12.500', 12500],
      ['RL 45.300', 45300],
      [`T.O.S. 100'-6"`, 30632.4],
    ])
  })
})

describe('shapes pass turn (IL-61)', () => {
  it('reports a shape turn as the long side direction, 0° to 180°', () => {
    const page = new DrawnPage()
    // A 4 × 6 mm column standing north and one lying east, each tagged.
    const rect = (x: number, y: number, w: number, h: number) =>
      page.fill(
        [
          [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
          ],
        ],
        '#c0c0c0',
      )
    rect(20, 20, 4, 6)
    rect(60, 20, 6, 4)
    const tag = (id: string, x: number, y: number) => ({
      id,
      text: id,
      boxMm: { minX: x, minY: y, maxX: x + 3, maxY: y + 2 },
    })
    const entry = shapesEntryOf(page.linework(), [tag('C1', 26, 28), tag('C2', 68, 26)], 0, null)
    const turns = entry.shapes
      .map((shape) => [Math.round(shape.boxMm.minX), shape.rotationDeg])
      .sort((a, b) => a[0] - b[0])
    expect(turns).toEqual([
      [20, 90],
      [60, 0],
    ])
  })
})
