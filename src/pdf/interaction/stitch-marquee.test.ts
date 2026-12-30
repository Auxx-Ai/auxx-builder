import { describe, expect, it } from 'vitest'
import { testMarkup } from '../commands/test-fixtures'
import type { FitTransform } from '../drawing-index/view-fits'
import { applySheetTransform } from '../project/sheet-links'
import {
  type StitchMarqueeMember,
  setStitchMarquee,
  stitchMarqueeAt,
  stitchMarqueeIds,
} from './stitch-marquee'

/** A 40 mm square at `center` of its page. */
const square = (id: string, pageId: string, center: { x: number; y: number }) =>
  testMarkup(
    'rectangle',
    {
      box: { center, widthMm: 40, heightMm: 40, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 10,
    },
    id,
    pageId,
  )

/** Neighbour page mm → active page mm: turned by `deg`, then moved by `by`. */
const turned = (deg: number, by: { x: number; y: number }, scale = 1): FitTransform => {
  const r = (deg * Math.PI) / 180
  const cos = Math.cos(r) * scale
  const sin = Math.sin(r) * scale
  return [cos, sin, -sin, cos, by.x, by.y]
}

/** The box around `center` on the active page, `half` each way. */
const around = (center: { x: number; y: number }, half: number) => ({
  minX: center.x - half,
  minY: center.y - half,
  maxX: center.x + half,
  maxY: center.y + half,
})

describe('stitchMarqueeIds', () => {
  const east: StitchMarqueeMember = {
    pageId: 'east',
    transform: turned(0, { x: 500, y: 0 }),
    markups: [square('e1', 'east', { x: 50, y: 50 }), square('e2', 'east', { x: 300, y: 50 })],
  }
  const north: StitchMarqueeMember = {
    pageId: 'north',
    // A quarter turn and another scale: still an upright box there.
    transform: turned(90, { x: 0, y: 800 }, 2),
    markups: [square('n1', 'north', { x: 100, y: 100 })],
  }

  it('selects on every member the window covers, each tested in its own page mm', () => {
    const onActive = applySheetTransform(east.transform, { x: 50, y: 50 })
    expect(stitchMarqueeIds([east, north], around(onActive, 30), 'window')).toEqual(['e1'])
    const northOnActive = applySheetTransform(north.transform, { x: 100, y: 100 })
    // Drawn at twice its size there: 80 mm across on the active page.
    expect(stitchMarqueeIds([east, north], around(northOnActive, 30), 'window')).toEqual([])
    expect(stitchMarqueeIds([east, north], around(northOnActive, 45), 'window')).toEqual(['n1'])
  })

  it('takes a markup a crossing touches that a window leaves out', () => {
    const corner = applySheetTransform(east.transform, { x: 70, y: 70 })
    const box = around(corner, 5)
    expect(stitchMarqueeIds([east], box, 'window')).toEqual([])
    expect(stitchMarqueeIds([east], box, 'crossing')).toEqual(['e1'])
  })

  it('reads a member turned off the right angle back on the active page', () => {
    const askew: StitchMarqueeMember = {
      pageId: 'askew',
      transform: turned(30, { x: 0, y: -600 }),
      markups: [square('a1', 'askew', { x: 0, y: 0 })],
    }
    const middle = applySheetTransform(askew.transform, { x: 0, y: 0 })
    // The square's turned bounds reach 20·(cos 30° + sin 30°) ≈ 27.3 mm from its middle.
    expect(stitchMarqueeIds([askew], around(middle, 25), 'window')).toEqual([])
    expect(stitchMarqueeIds([askew], around(middle, 30), 'window')).toEqual(['a1'])
  })

  it('leaves out what the picks skip and what a hidden layer holds', () => {
    const onActive = applySheetTransform(east.transform, { x: 50, y: 50 })
    const skip = { groups: new Set<never>(), locked: false, ids: new Set(['e1']) }
    expect(stitchMarqueeIds([east], around(onActive, 30), 'window', skip)).toEqual([])
    const hidden = { ...east, hiddenLayerIds: new Set([east.markups[0]!.layerId]) }
    expect(stitchMarqueeIds([hidden], around(onActive, 30), 'window')).toEqual([])
  })
})

describe('setStitchMarquee', () => {
  it('answers for its canvas until taken off', () => {
    const canvas = {} as HTMLCanvasElement
    const box = { minX: 0, minY: 0, maxX: 1, maxY: 1 }
    expect(stitchMarqueeAt(canvas, box, 'window')).toEqual([])
    const off = setStitchMarquee(canvas, (_, mode) => [mode])
    expect(stitchMarqueeAt(canvas, box, 'crossing')).toEqual(['crossing'])
    off()
    expect(stitchMarqueeAt(canvas, box, 'window')).toEqual([])
  })
})
