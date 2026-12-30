import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import { plainText } from '../../../model/rich-text'
import { markupHistory } from '../../commands/test-fixtures'
import { boxCorners } from '../../markups/geometry/box'
import { commitMarkupDrafts, fixedMarkupAuthor, memoryMarkupStyleDefaults } from '../common'
import {
  backgroundColorOf,
  boxRingPoints,
  type PdfTextSelection,
  REPLACE_TEXT,
  REPLACE_TEXT_WHITE,
  replaceTextDrafts,
  replaceTextPlan,
  resolveTextSelection,
  textSelectionHull,
  textSelectionTextBoxDraft,
} from './index'

/** A horizontal run: `text` from `x` on baseline `y`, 1 mm per character, 5 mm high. */
const run = (text: string, x: number, y: number, endsLine = false): PdfTextRun => ({
  text,
  startMm: { x, y },
  endMm: { x: x + text.length, y },
  upMm: { x: 0, y: 5 },
  boxMm: { minX: x, minY: y - 1, maxX: x + text.length, maxY: y + 4 },
  endsLine,
})

const PAGES: Record<string, readonly PdfTextRun[]> = {
  'page-1': [
    run('Fire-rated wall, see', 10, 200, true),
    run('detail 5/A-501', 10, 190, true),
    run('for the assembly.', 10, 180, true),
  ],
  'page-2': [
    run('MARK', 10, 80),
    run('WIDTH', 30, 80, true),
    run('D1', 10, 70),
    run('900', 30, 70, true),
  ],
}
const runsOf = (pageId: string) => PAGES[pageId] ?? null
const resolve = (selection: PdfTextSelection) =>
  resolveTextSelection(selection, runsOf, ['page-1', 'page-2'])
const NOTE = resolve({
  kind: 'range',
  anchor: { pageId: 'page-1', run: 0, char: 0 },
  focus: { pageId: 'page-1', run: 2, char: 17 },
})
const TABLE = resolve({
  kind: 'rect',
  pageId: 'page-2',
  box: { minX: 5, minY: 65, maxX: 60, maxY: 90 },
})
const ACROSS = resolve({
  kind: 'range',
  anchor: { pageId: 'page-1', run: 2, char: 0 },
  focus: { pageId: 'page-2', run: 0, char: 4 },
})

/** A picture `width` × `height` of one color, with `paint` changing pixels. */
function picture(
  width: number,
  height: number,
  color: [number, number, number, number],
  paint: (x: number, y: number) => [number, number, number, number] | null = () => null,
) {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rgba.set(paint(x, y) ?? color, (y * width + x) * 4)
  return rgba
}
const grid = (width: number, height: number): Point2[] =>
  Array.from({ length: width * height }, (_, i) => ({
    x: (i % width) + 0.5,
    y: Math.floor(i / width) + 0.5,
  }))

describe('the background color (PTR-3)', () => {
  it('is the most common color of the samples', () => {
    // Pale yellow paper with a dark line through a third of it.
    const rgba = picture(10, 10, [255, 250, 205, 255], (x) => (x < 3 ? [20, 20, 20, 255] : null))
    expect(backgroundColorOf(rgba, 10, 10, grid(10, 10))).toBe('#fffacd')
  })

  it('averages the samples of the most common step (antialiased paper)', () => {
    const rgba = picture(4, 4, [200, 200, 200, 255], (x) => (x % 2 ? [202, 202, 202, 255] : null))
    expect(backgroundColorOf(rgba, 4, 4, grid(4, 4))).toBe('#c9c9c9')
  })

  it('takes a pixel that is not opaque over white', () => {
    expect(backgroundColorOf(picture(4, 4, [0, 0, 0, 0]), 4, 4, grid(4, 4))).toBe('#ffffff')
    expect(backgroundColorOf(picture(4, 4, [0, 0, 255, 128]), 4, 4, grid(4, 4))).toBe('#7f7fff')
  })

  it('is white when unsure: too few samples, or no color clearly the most common', () => {
    const rgba = picture(10, 10, [0, 128, 0, 255])
    expect(backgroundColorOf(rgba, 10, 10, grid(2, 2))).toBe(REPLACE_TEXT_WHITE)
    // Samples off the picture are skipped.
    expect(
      backgroundColorOf(rgba, 10, 10, [
        { x: -1, y: 0 },
        { x: 10, y: 3 },
      ]),
    ).toBe(REPLACE_TEXT_WHITE)
    // Three colors in equal parts: none holds the share needed.
    const mixed = picture(9, 9, [255, 0, 0, 255], (x) =>
      x < 3 ? [0, 255, 0, 255] : x < 6 ? [0, 0, 255, 255] : null,
    )
    expect(1 / 3).toBeLessThan(REPLACE_TEXT.minShare)
    expect(backgroundColorOf(mixed, 9, 9, grid(9, 9))).toBe(REPLACE_TEXT_WHITE)
  })
})

describe('what Replace text covers (PTR-3)', () => {
  it('puts a mask over each line of a range, a margin past the text', () => {
    const plan = replaceTextPlan(NOTE, runsOf)!
    expect(plan.pageId).toBe('page-1')
    expect(plan.masks).toHaveLength(3)
    const margin = REPLACE_TEXT.maskMarginShare * 5
    // The first line: x 10 to 30, from a descent below the baseline 200 to the top of the text.
    const [first] = plan.masks
    expect(first.rotationDeg).toBe(0)
    expect(first.widthMm).toBeCloseTo(20 + 2 * margin, 9)
    expect(first.center.x - first.widthMm / 2).toBeCloseTo(10 - margin, 9)
    expect(first.heightMm).toBeCloseTo(5 + 2 * margin, 9)
  })

  it('samples a ring outside the masks, none inside one', () => {
    const plan = replaceTextPlan(NOTE, runsOf)!
    expect(plan.samples.length).toBeGreaterThan(REPLACE_TEXT.minSamples)
    for (const point of plan.samples) {
      expect(point.x).toBeGreaterThanOrEqual(plan.regionMm.minX)
      expect(point.x).toBeLessThanOrEqual(plan.regionMm.maxX)
      expect(point.y).toBeGreaterThanOrEqual(plan.regionMm.minY)
      expect(point.y).toBeLessThanOrEqual(plan.regionMm.maxY)
      for (const mask of plan.masks) {
        const [lowerLeft, , upperRight] = boxCorners(mask)
        const inside =
          point.x > lowerLeft.x &&
          point.x < upperRight.x &&
          point.y > lowerLeft.y &&
          point.y < upperRight.y
        expect(inside).toBe(false)
      }
    }
  })

  it('covers a rectangle’s rows with one mask', () => {
    const plan = replaceTextPlan(TABLE, runsOf)!
    const hull = textSelectionHull(TABLE)!
    expect(plan.masks).toHaveLength(1)
    expect(plan.masks[0].widthMm).toBeCloseTo(
      hull.widthMm + 2 * REPLACE_TEXT.maskMarginShare * 5,
      9,
    )
  })

  it('refuses a selection across pages and an empty one', () => {
    expect(ACROSS).toHaveLength(2)
    expect(replaceTextPlan(ACROSS, runsOf)).toBeNull()
    expect(replaceTextPlan([], runsOf)).toBeNull()
  })

  it('walks a ring around a box with its corners', () => {
    const box = { center: { x: 0, y: 0 }, widthMm: 2, heightMm: 2, rotationDeg: 0 }
    const ring = boxRingPoints(box, 1, 2)
    expect(ring).toHaveLength(8)
    expect(ring[0]).toEqual({ x: -2, y: -2 })
    expect(ring).toContainEqual({ x: 2, y: 2 })
  })
})

describe('Replace text’s markups (PTR-3)', () => {
  const style = memoryMarkupStyleDefaults().read('text-box')

  it('are the masks in the background color, then the text box in place with no fill', () => {
    const plan = replaceTextPlan(NOTE, runsOf)!
    const drafts = replaceTextDrafts(NOTE, runsOf, plan, '#fffacd', {
      ...style,
      fillColor: '#ffffff',
    })!
    expect(drafts.map((draft) => draft.kind)).toEqual([
      'rectangle',
      'rectangle',
      'rectangle',
      'text-box',
    ])
    for (const mask of drafts.slice(0, 3))
      expect(mask.style).toEqual({
        strokeColor: null,
        fillColor: '#fffacd',
        opacity: 1,
        fillOpacity: 1,
        lineWidthMm: 0,
        linePattern: 'solid',
      })
    const textBox = drafts[3]
    const copied = textSelectionTextBoxDraft(NOTE, runsOf, style)!
    if (textBox.kind !== 'text-box' || copied.kind !== 'text-box') throw new Error('kind')
    expect(textBox.style.fillColor).toBeNull()
    expect(textBox.geometry.box).toEqual(copied.geometry.box)
    expect(plainText(textBox.geometry.content)).toBe(
      'Fire-rated wall, see detail 5/A-501 for the assembly.',
    )
  })

  it('give a rectangle its tab-stop text box (PTR-2)', () => {
    const plan = replaceTextPlan(TABLE, runsOf)!
    const drafts = replaceTextDrafts(TABLE, runsOf, plan, '#ffffff', style)!
    const textBox = drafts.at(-1)!
    if (textBox.kind !== 'text-box') throw new Error('kind')
    expect(textBox.geometry.content.paragraphs.map((p) => p.tabStopsMm)).toEqual([[20], [20]])
  })

  it('commit as one group named “Replaced text” in one undo step', async () => {
    const history = markupHistory()
    const pages = resolveTextSelection(
      {
        kind: 'range',
        anchor: { pageId: 'page-1', run: 0, char: 0 },
        focus: { pageId: 'page-1', run: 1, char: 14 },
      },
      runsOf,
      history.document.pages.map((page) => page.id),
    )
    const plan = replaceTextPlan(pages, runsOf)!
    const drafts = replaceTextDrafts(pages, runsOf, plan, '#ffffff', style)!
    const before = history.document.records.markups.length
    const styles = memoryMarkupStyleDefaults()
    const result = await commitMarkupDrafts(
      { history: () => history, author: fixedMarkupAuthor('Ann'), styles },
      drafts,
      { group: { name: REPLACE_TEXT.groupName }, rememberStyles: false },
    )
    if (result.status !== 'committed') throw new Error(result.status)
    const group = history.document.records.groups.find((item) => item.id === result.groupId)
    expect(group).toMatchObject({ name: 'Replaced text', pageId: 'page-1' })
    const added = history.document.records.markups.filter((markup) =>
      result.ids.includes(markup.id),
    )
    expect(added.map((markup) => [markup.kind, markup.groupId])).toEqual([
      ['rectangle', group!.id],
      ['rectangle', group!.id],
      ['text-box', group!.id],
    ])
    // The rectangle tool's look is not changed by the masks.
    expect(styles.read('rectangle').strokeColor).not.toBeNull()
    history.undo()
    expect(history.document.records.markups).toHaveLength(before)
    expect(history.document.records.groups.some((item) => item.id === group!.id)).toBe(false)
  })
})
