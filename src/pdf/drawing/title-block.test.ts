import { describe, expect, it } from 'vitest'
import { SHEET, textRun, titleBlockRuns } from './test-fixtures'
import { findTitleBlock, listSheets, scaleOfText, type SheetPageText } from './title-block'

/*
 * The sheet index over synthetic sheets: a title block strip on the right whose labels repeat, the
 * sheet number, a title of one or two lines and the scale on each page.
 */

const page = (
  n: number,
  runs: SheetPageText['runs'],
  size: { widthMm: number; heightMm: number } = SHEET,
): SheetPageText => ({
  pageId: `p${n}`,
  number: n,
  widthMm: size.widthMm,
  heightMm: size.heightMm,
  runs,
})

const drawing = (n: number) => [
  textRun(`PLAN NOTE ${n}`, 100 + n * 7, 300 + n * 11, 3),
  textRun(`${n * 3}' - 0"`, 200 + n * 5, 400, 3),
]

const set = (): SheetPageText[] => [
  page(1, [...titleBlockRuns({ number: 'S0.01', title: ['GENERAL NOTES'] }), ...drawing(1)]),
  page(2, [
    ...titleBlockRuns({
      number: 'S2.09',
      title: ['LEVEL 9-17', 'FRAMING PLAN'],
      scale: '1/8" = 1\'-0"',
    }),
    ...drawing(2),
  ]),
  page(3, [
    ...titleBlockRuns({ number: 'S4.01', title: ['TYPICAL DETAILS'], scale: 'As indicated' }),
    ...drawing(3),
  ]),
  page(4, [
    ...titleBlockRuns({ number: 'S5.03', title: ['SECTIONS'], scale: '1 : 50' }),
    ...drawing(4),
  ]),
]

describe('list_sheets reader', () => {
  it('writes a scale whose hyphen reads as a digit with its hyphen', () => {
    expect(scaleOfText('1/8" = 1\'80"')).toMatchObject({ text: '1/8" = 1\'-0"', ratio: 96 })
  })

  it('reads the issue line of the title block, the latest of a revision list (RY14)', () => {
    const issued = (n: number, extra: SheetPageText['runs']) =>
      page(n, [
        ...titleBlockRuns({ number: `S2.0${n}`, title: ['FRAMING PLAN'] }),
        textRun('ISSUE 1 10/20/26 100% DD', 830, 140, 2.5),
        textRun('NOT FOR CONSTRUCTION', 830, 135, 2.5),
        ...extra,
        ...drawing(n),
      ])
    const { sheets } = listSheets([
      issued(1, []),
      issued(2, []),
      issued(3, [textRun('ISSUE 2 11/30/26 50% CD', 830, 130, 2.5)]),
      page(4, [...titleBlockRuns({ number: 'S2.04', title: ['DETAILS'] }), ...drawing(4)]),
    ])
    expect(sheets.map((sheet) => sheet.issue?.text ?? null)).toEqual([
      'ISSUE 1 10/20/26 100% DD',
      'ISSUE 1 10/20/26 100% DD',
      'ISSUE 2 11/30/26 50% CD',
      null,
    ])
  })

  it('finds the title block from the text repeated on most pages', () => {
    const layout = findTitleBlock(set())
    expect(layout?.source).toBe('repeated')
    // Out to the right edge, and over the whole height since it runs most of it.
    expect(layout?.boxMm.maxX).toBe(SHEET.widthMm)
    expect(layout?.boxMm.minX).toBeGreaterThan(800)
    expect(layout?.boxMm.minX).toBeLessThan(830)
  })

  it('reads each sheet number, title and scale', () => {
    const { sheets, layouts } = listSheets(set())
    expect(layouts).toHaveLength(1)
    expect(sheets.map((sheet) => sheet.sheetNumber?.text)).toEqual([
      'S0.01',
      'S2.09',
      'S4.01',
      'S5.03',
    ])
    expect(sheets.map((sheet) => sheet.title?.text)).toEqual([
      'GENERAL NOTES',
      'LEVEL 9-17 FRAMING PLAN',
      'TYPICAL DETAILS',
      'SECTIONS',
    ])
    expect(sheets[0].scale).toBeNull()
    expect(sheets[1].scale).toMatchObject({ ratio: 96, family: 'imperial' })
    expect(sheets[2].scale).toMatchObject({ text: 'As indicated', ratio: null })
    expect(sheets[3].scale).toMatchObject({ ratio: 50, family: 'metric' })
    expect(sheets.every((sheet) => sheet.confidence === 'high')).toBe(true)
    // Evidence: the number's box is where it was written.
    expect(sheets[1].sheetNumber?.boxMm.minX).toBeCloseTo(862, 0)
  })

  it('reads a given region on every page, and a page with nothing as none', () => {
    const pages = [...set(), page(5, drawing(5))]
    const region = { boxMm: { minX: 820, minY: 80, maxX: 914, maxY: 180 }, ...SHEET }
    const { sheets, layouts } = listSheets(pages, region)
    expect(layouts[0].source).toBe('given')
    expect(sheets[1].title?.text).toBe('LEVEL 9-17 FRAMING PLAN')
    expect(sheets[4]).toMatchObject({ sheetNumber: null, title: null, confidence: 'none' })
  })

  it('falls back to the labels for a single page, and keeps page sizes apart', () => {
    const single = listSheets([page(1, titleBlockRuns({ number: 'A2.20', title: ['FLOOR PLAN'] }))])
    expect(single.layouts[0].source).toBe('labels')
    expect(single.sheets[0].sheetNumber?.text).toBe('A2.20')
    const small = { widthMm: 432, heightMm: 279 }
    const mixed = listSheets([...set(), page(5, [textRun('NOTES', 20, 20)], small)])
    expect(mixed.sheets[4].titleBlockMm).toBeNull()
    expect(mixed.sheets[1].sheetNumber?.text).toBe('S2.09')
  })

  it('reads scale text, not slopes or plain numbers', () => {
    expect(scaleOfText('1/4" = 1\'-0"')).toMatchObject({ ratio: 48 })
    expect(scaleOfText('SCALE: 1:100')).toMatchObject({ ratio: 100 })
    expect(scaleOfText('NTS')).toMatchObject({ ratio: null })
    expect(scaleOfText('12')).toBeNull()
  })

  it('reads repeated titles beside a Drawing: label in a rotated shop-drawing title block over 2-letter OCR noise', () => {
    const shopPage = (n: number, sheetNo: string, noise: string) =>
      page(n, [
        textRun('ACME FORMWORK', 850, 260, 4, 90),
        textRun('PROJECT', 850, 200, 2.5, 90),
        textRun('100 N. 1ST STREET', 856, 200, 3, 90),
        textRun('Drawing:', 850, 130, 3, 90),
        textRun('SHEAR WALLS', 858, 130, 5, 90),
        textRun('SHEET NUMBER', 850, 60, 2.5, 90),
        textRun(sheetNo, 860, 60, 10, 90),
        // Non-repeated 2-letter OCR jitter inside the title block.
        textRun(noise, 875, 210 + n * 5, 3, 90),
        ...drawing(n),
      ])
    const { sheets } = listSheets([
      shopPage(1, 'SW-01', 'PA'),
      shopPage(2, 'SW-02', 'Vd'),
      shopPage(3, 'SW-03', 'QX'),
    ])
    expect(sheets.map((sheet) => sheet.sheetNumber?.text)).toEqual(['SW-01', 'SW-02', 'SW-03'])
    expect(sheets.map((sheet) => sheet.title?.text)).toEqual([
      'SHEAR WALLS',
      'SHEAR WALLS',
      'SHEAR WALLS',
    ])
  })
})
