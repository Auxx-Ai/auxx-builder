/**
 * The filters on a revision's changes: regions wholly inside the grown title block dropped and
 * those wholly in the margin outside the drawing frame.
 */
import { describe, expect, it } from 'vitest'
import {
  FRAME_MARGIN_MM,
  insideFrame,
  insideTitleBlock,
  outsideFrame,
  outsideTitleBlock,
  storedRevisionRegions,
  TITLE_BLOCK_MARGIN_MM,
} from './title-block'

const titleBlock = { minX: 780, minY: 480, maxX: 890, maxY: 590 }
const at = (minX: number, minY: number, maxX: number, maxY: number) => ({
  newerMm: { minX, minY, maxX, maxY },
})

describe('the title block filter', () => {
  it('drops regions inside the title block grown by the margin, keeps the rest', () => {
    const date = at(840, 570, 870, 575)
    const onEdge = at(780 - TITLE_BLOCK_MARGIN_MM, 480, 890 + TITLE_BLOCK_MARGIN_MM, 590)
    const straddling = at(770, 500, 800, 520)
    const outside = at(100, 100, 120, 110)
    const justOut = at(780 - TITLE_BLOCK_MARGIN_MM - 0.5, 500, 800, 520)
    expect(outsideTitleBlock([date, onEdge, straddling, outside, justOut], titleBlock)).toEqual([
      straddling,
      outside,
      justOut,
    ])
    expect(insideTitleBlock(date.newerMm, titleBlock)).toBe(true)
    expect(insideTitleBlock(straddling.newerMm, titleBlock)).toBe(false)
  })

  it('keeps every region of a sheet without a readable title block', () => {
    const regions = [at(840, 570, 870, 575)]
    expect(outsideTitleBlock(regions, null)).toEqual(regions)
    expect(outsideTitleBlock(regions, undefined)).toEqual(regions)
  })
})

describe('the margin filter', () => {
  const frame = { minX: 10, minY: 10, maxX: 890, maxY: 590 }

  it('drops regions wholly outside the frame (a plot stamp, a file path), keeps the rest', () => {
    const plotStamp = at(20, 2, 140, 6)
    const filePath = at(893, 100, 897, 300)
    const onFrameLine = at(20, 2, 140, 10 + FRAME_MARGIN_MM)
    const straddling = at(20, 4, 60, 30)
    const inside = at(300, 100, 340, 140)
    expect(insideFrame([plotStamp, filePath, onFrameLine, straddling, inside], frame)).toEqual([
      straddling,
      inside,
    ])
    expect(outsideFrame(plotStamp.newerMm, frame)).toBe(true)
    expect(outsideFrame(straddling.newerMm, frame)).toBe(false)
  })

  it('keeps every region of a sheet with no frame found', () => {
    const regions = [at(20, 2, 140, 6)]
    expect(insideFrame(regions, null)).toEqual(regions)
    expect(insideFrame(regions, undefined)).toEqual(regions)
  })

  it('stores what neither the title block nor the margin holds', () => {
    const date = at(840, 570, 870, 575)
    const plotStamp = at(20, 2, 140, 6)
    const inside = at(300, 100, 340, 140)
    expect(
      storedRevisionRegions([date, plotStamp, inside], {
        titleBlockMm: titleBlock,
        frameMm: frame,
      }),
    ).toEqual([inside])
    expect(storedRevisionRegions([date, plotStamp], {})).toEqual([date, plotStamp])
  })
})
