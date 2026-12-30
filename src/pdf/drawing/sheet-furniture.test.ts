import { describe, expect, it } from 'vitest'
import { PDF_SHEET_FURNITURE } from '../../config/pdf-policy'
import { furnitureMask, readSheetFurniture } from './sheet-furniture'
import { DrawnPage } from './test-fixtures'

/** The set's frame and a stamp in the margin, a drawing inside that changes, walled by its tags. */
function sheet(n: number, plan?: (page: DrawnPage) => void) {
  const page = new DrawnPage()
  page.line(
    [
      [5, 5],
      [595, 5],
      [595, 795],
      [5, 795],
    ],
    {},
    true,
  )
  for (let i = 0; i < 20; i++) page.segment(300 + i, 20, 300.5 + i, 20.5)
  plan?.(page)
  // A ring of ink that differs on each sheet around the drawing.
  for (let k = 0; k < 40; k++) {
    const t = 100 + k * 10 + n * 0.3
    page.segment(t, 100, t + 3, 100)
    page.segment(t, 500, t + 3, 500)
    page.segment(100, t + 0.1, 100, t + 3)
    page.segment(500, t + 0.1, 500, t + 3)
  }
  page.segment(150 + n * 7, 150, 150 + n * 7, 450)
  return page.linework()
}
const sheets = (plan?: (page: DrawnPage) => void, count = 6) =>
  Array.from({ length: count }, (_, n) => sheet(n, plan))

describe('readSheetFurniture', () => {
  it('finds what every sheet repeats in the margin', () => {
    const pages = sheets()
    const furniture = readSheetFurniture(pages)!
    expect(furniture.keys.length).toBe(24)
    expect(furnitureMask(pages[0], furniture.keys).reduce((a, b) => a + b, 0)).toBe(24)
  })
  it('leaves out what stacked plans repeat inside their drawing', () => {
    const wall = (page: DrawnPage) => {
      page.segment(200, 200, 400, 200)
      page.segment(200, 203, 400, 203)
    }
    const pages = sheets(wall)
    const furniture = readSheetFurniture(pages)!
    const mask = furnitureMask(pages[0], furniture.keys)
    expect(mask.reduce((a, b) => a + b, 0)).toBe(24)
  })
  it('finds nothing with too few sheets', () => {
    expect(readSheetFurniture(sheets(undefined, PDF_SHEET_FURNITURE.minSheets - 1))).toBeNull()
  })
  it('tolerates a sheet without the furniture', () => {
    const pages = [...sheets(), new DrawnPage().segment(10, 10, 20, 20).linework()]
    expect(readSheetFurniture(pages)?.keys.length).toBe(24)
  })
  it('matches a segment drawn the other way, and names the furniture by its content', () => {
    const pages = sheets()
    const furniture = readSheetFurniture(pages)!
    const reversed = new DrawnPage().segment(300.5, 20.5, 300, 20).linework()
    expect(furnitureMask(reversed, furniture.keys)[0]).toBe(1)
    expect(readSheetFurniture(sheets())!.basis).toBe(furniture.basis)
  })
})
