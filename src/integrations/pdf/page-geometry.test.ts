import { describe, expect, it } from 'vitest'
import { MM_PER_POINT } from '../../units/paper'
import {
  type PdfRotation,
  normalizeRotation,
  pageBoxToShownBox,
  pageLabel,
  pageMmToShownMm,
  pageMmToUserSpace,
  pageSizeMm,
  shownMmToPageMm,
  shownSizeMm,
  userSpaceToPageMm,
} from './page-geometry'

const ROTATIONS: PdfRotation[] = [0, 90, 180, 270]

describe('page geometry', () => {
  it('normalizes rotations to quarter turns', () => {
    expect(normalizeRotation(0)).toBe(0)
    expect(normalizeRotation(450)).toBe(90)
    expect(normalizeRotation(-90)).toBe(270)
    expect(normalizeRotation(540)).toBe(180)
    expect(normalizeRotation(45)).toBe(0)
    expect(normalizeRotation(Number.NaN)).toBe(0)
  })

  it('measures the page box in millimetres with UserUnit', () => {
    expect(pageSizeMm({ view: [0, 0, 612, 792], userUnit: 1 })).toEqual({
      widthMm: 612 * MM_PER_POINT,
      heightMm: 792 * MM_PER_POINT,
    })
    const big = pageSizeMm({ view: [10, 20, 82, 92], userUnit: 10 })
    expect(big.widthMm).toBeCloseTo(254)
    expect(big.heightMm).toBeCloseTo(254)
    expect(shownSizeMm({ widthMm: 1, heightMm: 2 }, 90)).toEqual({ widthMm: 2, heightMm: 1 })
    expect(shownSizeMm({ widthMm: 1, heightMm: 2 }, 180)).toEqual({ widthMm: 1, heightMm: 2 })
  })

  it('converts user space to page millimetres from the box corner', () => {
    const frame = { view: [10, 20, 82, 92], userUnit: 2 }
    const mm = userSpaceToPageMm(frame, { x: 46, y: 20 })
    expect(mm.x).toBeCloseTo(36 * 2 * MM_PER_POINT)
    expect(mm.y).toBeCloseTo(0)
    const back = pageMmToUserSpace(frame, mm)
    expect(back.x).toBeCloseTo(46)
    expect(back.y).toBeCloseTo(20)
  })

  it('turns page corners clockwise, and round-trips', () => {
    const size = { widthMm: 300, heightMm: 200 }
    // The page's top-left corner (0, 200) as shown, per rotation: it moves clockwise.
    const topLeft = { x: 0, y: 200 }
    expect(pageMmToShownMm(size, 0, topLeft)).toEqual({ x: 0, y: 0 })
    expect(pageMmToShownMm(size, 90, topLeft)).toEqual({ x: 200, y: 0 })
    expect(pageMmToShownMm(size, 180, topLeft)).toEqual({ x: 300, y: 200 })
    expect(pageMmToShownMm(size, 270, topLeft)).toEqual({ x: 0, y: 300 })
    for (const rotation of ROTATIONS) {
      for (const point of [
        { x: 0, y: 0 },
        { x: 40, y: 170 },
        { x: 300, y: 200 },
      ]) {
        expect(shownMmToPageMm(size, rotation, pageMmToShownMm(size, rotation, point))).toEqual(
          point,
        )
      }
    }
  })

  it('turns boxes onto the shown page', () => {
    const size = { widthMm: 100, heightMm: 50 }
    expect(pageBoxToShownBox(size, 0, { minX: 10, minY: 5, maxX: 20, maxY: 15 })).toEqual({
      minX: 10,
      minY: 35,
      maxX: 20,
      maxY: 45,
    })
    expect(pageBoxToShownBox(size, 90, { minX: 10, minY: 5, maxX: 20, maxY: 15 })).toEqual({
      minX: 5,
      minY: 10,
      maxX: 15,
      maxY: 20,
    })
  })

  it('labels pages from the file or by number', () => {
    expect(pageLabel(null, 0)).toBe('1')
    expect(pageLabel(['i', 'ii', ''], 1)).toBe('ii')
    expect(pageLabel(['i', 'ii', ''], 2)).toBe('3')
    expect(pageLabel(['i'], 4)).toBe('5')
  })
})
