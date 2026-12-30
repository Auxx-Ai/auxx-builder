/**
 * The balcony of pdf-detect-follow.md as a drawn page, for the tests of the walk and the route:
 * `100CD - Structural.pdf` p78, page mm. The depression line is 0.34 mm; the column is a 0.51 mm
 * stroke and a fill repeating it. Below it, the shapes of the three screenshots of
 * pdf-detect-options.md, drawn by hand: not yet read from the sheet.
 */
import { DrawnPage } from '../../../drawing/test-fixtures'
import { createLineworkIndex, type PageLinework } from '../../../view/linework-cache'
import type { DetectFollowOption } from './detect-follow-option'
import { type LineFollowPage, segmentStyleTable } from './line-follow'

export const DEPRESSION = { widthMm: 0.34 }
const COLUMN = { widthMm: 0.51 }

export const COLUMN_CORNERS: [number, number][] = [
  [202.5, 387.6],
  [215.2, 387.6],
  [215.2, 395.6],
  [202.5, 395.6],
]

/** The balcony, moved by (`dx`, `dy`) mm: onto a test document's A4 page, say. */
export function balconyPage(dx = 0, dy = 0): DrawnPage {
  const corners = COLUMN_CORNERS.map(([x, y]): [number, number] => [x + dx, y + dy])
  const at = (x1: number, y1: number, x2: number, y2: number) =>
    [x1 + dx, y1 + dy, x2 + dx, y2 + dy] as const
  return new DrawnPage()
    .segment(...at(177.9, 390.5, 202.5, 390.5), DEPRESSION)
    .line(corners, COLUMN, true)
    .fill([corners])
    .segment(...at(215.2, 387.6, 215.2, 382.3), DEPRESSION)
    .segment(...at(215.2, 382.3, 259.2, 382.3), DEPRESSION)
    .segment(...at(259.2, 382.3, 259.2, 370.2), DEPRESSION)
    .segment(...at(177.9, 370.2, 259.2, 370.2), DEPRESSION)
    .segment(...at(259.2, 370.2, 814.2, 370.2), DEPRESSION)
    .segment(...at(232.3, 374.4, 231.1, 382.3), DEPRESSION)
}

export const followOf = (
  linework: PageLinework,
  classes: Uint8Array | null = null,
  option?: DetectFollowOption,
): LineFollowPage => ({
  index: createLineworkIndex(linework, () => undefined, undefined, { hatch: false }),
  table: segmentStyleTable(linework),
  classes,
  ...(option ? { option } : {}),
})

const WALL = { widthMm: 0.5 }
const HIDDEN = { widthMm: 0.18, dashed: true }

/**
 * Screenshot 1 (the wall face): a wall 3 mm thick along y 0 to -3 from x 0 to 40, its top face one
 * stroke the whole way; an inner wall meeting it from above at x 20 to 23, up to y 20; the walls'
 * grey poché one filled outline turning up there; a dashed hidden line crossing at x 10.
 */
export function wallFacePage(): DrawnPage {
  return new DrawnPage()
    .segment(0, 0, 40, 0, WALL)
    .segment(20, 0, 20, 20, WALL)
    .segment(23, 0, 23, 20, WALL)
    .segment(20, 20, 23, 20, WALL)
    .segment(40, 0, 40, -3, WALL)
    .segment(40, -3, 0, -3, WALL)
    .segment(0, -3, 0, 0, WALL)
    .fill([
      [
        [0, -3],
        [40, -3],
        [40, 0],
        [23, 0],
        [23, 20],
        [20, 20],
        [20, 0],
        [0, 0],
      ],
    ])
    .segment(10, -8, 10, 8, HIDDEN)
}

/**
 * Screenshot 2 (the short rise): a line up x 0 from y 0 to 12, to a heavy dashed line; a face
 * meeting it from the side at y 5; the slab filled from there down to y 0.
 */
export function shortRisePage(): DrawnPage {
  return new DrawnPage()
    .segment(0, 0, 0, 12, WALL)
    .segment(0, 5, 15, 5, WALL)
    .segment(0, 0, 15, 0, WALL)
    .fill([
      [
        [0, 0],
        [15, 0],
        [15, 5],
        [0, 5],
      ],
    ])
    .segment(-10, 12, 10, 12, { widthMm: 0.7, dashed: true })
}

/** Screenshot 3 (beam VB5): the left x of each column under the beam line. */
export const BEAM_COLUMNS = [20, 50, 80]

/**
 * Screenshot 3 (beam VB5): a beam line along y 0 from x 0 to 80, columns 4 mm square touching it
 * from below at `BEAM_COLUMNS` (a 0.51 mm stroke and a fill repeating it), the line ending on the
 * third; a grid line crossing at x 10 and a dashed line at x 65.
 */
export function beamPage(): DrawnPage {
  let page = new DrawnPage().segment(0, 0, 80, 0, { widthMm: 0.35 })
  for (const x of BEAM_COLUMNS) {
    const corners: [number, number][] = [
      [x, 0],
      [x + 4, 0],
      [x + 4, -4],
      [x, -4],
    ]
    page = page.line(corners, COLUMN, true).fill([corners])
  }
  return page.segment(10, -30, 10, 30, { widthMm: 0.18 }).segment(65, -10, 65, 10, HIDDEN)
}

/**
 * DO11 without fill: a wall drawn as two lines along y 0 and -3 from x 0, ending on a cross wall's
 * two lines at x 40 and 43, from y -20 to 20.
 */
export function wallPairPage(): DrawnPage {
  return new DrawnPage()
    .segment(0, 0, 40, 0, WALL)
    .segment(0, -3, 40, -3, WALL)
    .segment(0, 0, 0, -3, WALL)
    .segment(40, -20, 40, 20, WALL)
    .segment(43, -20, 43, 20, WALL)
}
