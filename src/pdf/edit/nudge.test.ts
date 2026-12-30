/**
 * The arrow-key nudge of selected markups: direction on rotated pages and in a rotated view, the
 * step from the zoom and Shift, markups on two pages in one press, one undo step per run, a locked
 * markup refusing the press.
 */
import { describe, expect, it } from 'vitest'
import { NUDGE } from '../../config/editor-policy'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { markupHistory, T1, testLine, testRectangle } from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import type { PdfMarkup } from '../model/markup'
import { cssPxPerMm } from '../view/page-layout'
import { nudgeSelectedMarkups, pdfMmPerPixel, pdfNudgeDelta } from './nudge'
import type { NudgeRun } from '../../shell/tools/selection-nudge'

const RIGHT = { x: 1, y: 0 }
const UP = { x: 0, y: 1 }
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9)
  expect(a.y).toBeCloseTo(b.y, 9)
}

describe('pdfNudgeDelta: the screen direction in page mm (Q12)', () => {
  it('is the screen direction on an unrotated page', () => {
    near(pdfNudgeDelta(RIGHT, 2, 0), { x: 2, y: 0 })
    near(pdfNudgeDelta(UP, 2, 0), { x: 0, y: 2 })
  })

  it('turns with a page rotated clockwise (screen right is page up at 90°)', () => {
    near(pdfNudgeDelta(RIGHT, 1, 90), { x: 0, y: 1 })
    near(pdfNudgeDelta(UP, 1, 90), { x: -1, y: 0 })
    near(pdfNudgeDelta(RIGHT, 1, 180), { x: -1, y: 0 })
    near(pdfNudgeDelta(UP, 1, 180), { x: 0, y: -1 })
    near(pdfNudgeDelta(RIGHT, 1, 270), { x: 0, y: -1 })
    near(pdfNudgeDelta(UP, 1, 270), { x: 1, y: 0 })
  })

  it('adds the view rotation to the page’s', () => {
    near(pdfNudgeDelta(RIGHT, 1, 90 + 270), pdfNudgeDelta(RIGHT, 1, 0))
    near(pdfNudgeDelta(UP, 1, 180 + 90), pdfNudgeDelta(UP, 1, 270))
  })
})

const box = (id: string, pageId = 'page-1', locked = false): PdfMarkup => {
  const markup = testRectangle(id)
  // Page 2 is 100 mm square: the box sits in its middle.
  if (pageId === 'page-2')
    (markup.geometry as { box: { center: { x: number; y: number } } }).box.center = { x: 50, y: 50 }
  return { ...markup, pageId, locked }
}
const centerOf = (history: PdfHistory, id: string) =>
  (
    history.document.records.markups.find((m) => m.id === id)!.geometry as {
      box: { center: { x: number; y: number } }
    }
  ).box.center

function press(
  history: PdfHistory,
  ids: string[],
  options: {
    direction?: { x: number; y: number }
    large?: boolean
    zoom?: number
    viewRotation?: number
    previous?: NudgeRun | null
    now?: number
  } = {},
) {
  let tags = 0
  return nudgeSelectedMarkups({
    document: history.document,
    ids,
    direction: options.direction ?? RIGHT,
    large: options.large ?? false,
    zoom: options.zoom ?? 1,
    viewRotation: options.viewRotation ?? 0,
    previous: options.previous ?? null,
    now: options.now ?? 0,
    newTag: () => `tag-${++tags}-${options.now ?? 0}`,
    run: (mutate, commit) => pdfCommandRefusal(runPdfCommand(history, mutate, commit)),
    commandOptions: { now: T1 },
  })
}

describe('nudgeSelectedMarkups (Q11, Q13)', () => {
  it('steps by the zoom’s rounded pixels, ten times with Shift', () => {
    const zoom = 1
    const step = Math.round(pdfMmPerPixel(zoom) * NUDGE.stepPx * 1e6) / 1e6
    expect(pdfMmPerPixel(zoom)).toBeCloseTo(1 / cssPxPerMm(zoom), 12)
    expect(step).toBeGreaterThan(0)
    const history = markupHistory([box('a')])
    press(history, ['a'], { zoom: 1 })
    // 2 px at actual size (~0.53 mm) rounds to 0.5 mm.
    near(centerOf(history, 'a'), { x: 100.5, y: 100 })
    press(history, ['a'], { zoom: 1, large: true, now: 5000 })
    near(centerOf(history, 'a'), { x: 105.5, y: 100 })
    press(history, ['a'], { zoom: 4, direction: UP, now: 10000 })
    // 2 px at 400% (~0.13 mm) rounds to 0.1 mm.
    near(centerOf(history, 'a'), { x: 105.5, y: 100.1 })
  })

  it('moves markups on two pages in one press, each through its page’s rotation', () => {
    const document = structuredClone(markupHistory([box('a'), box('b', 'page-2')]).document)
    document.pages[1].rotation = 90
    const history = new PdfHistory(document)
    const result = press(history, ['a', 'b'])
    expect(result.refusal).toBeNull()
    near(centerOf(history, 'a'), { x: 100.5, y: 100 })
    near(centerOf(history, 'b'), { x: 50, y: 50.5 })
    expect(history.canUndo).toBe(true)
    history.undo()
    near(centerOf(history, 'a'), { x: 100, y: 100 })
    near(centerOf(history, 'b'), { x: 50, y: 50 })
  })

  it('goes the screen direction in a rotated view', () => {
    const history = markupHistory([box('a')])
    press(history, ['a'], { viewRotation: 180 })
    near(centerOf(history, 'a'), { x: 99.5, y: 100 })
  })

  it('undoes a run of presses as one step, and a later press as another', () => {
    const history = markupHistory([box('a'), testLine('l')])
    let run = press(history, ['a']).run
    run = press(history, ['a'], { previous: run, now: 300 }).run
    run = press(history, ['a'], { previous: run, now: 600, direction: UP }).run
    near(centerOf(history, 'a'), { x: 101, y: 100.5 })
    // More than the run gap later: a new step.
    press(history, ['a'], { previous: run, now: 600 + NUDGE.runGapMs + 1 })
    near(centerOf(history, 'a'), { x: 101.5, y: 100.5 })
    history.undo()
    near(centerOf(history, 'a'), { x: 101, y: 100.5 })
    history.undo()
    near(centerOf(history, 'a'), { x: 100, y: 100 })
    expect(history.canUndo).toBe(false)
  })

  it('starts a new step for another selection', () => {
    const history = markupHistory([box('a'), box('b')])
    const run = press(history, ['a']).run
    press(history, ['a', 'b'], { previous: run, now: 100 })
    history.undo()
    near(centerOf(history, 'a'), { x: 100.5, y: 100 })
  })

  it('refuses the whole press when a selected markup is locked', () => {
    const history = markupHistory([box('a'), box('b', 'page-1', true)])
    const result = press(history, ['a', 'b'])
    expect(result.refusal).toBe(LOCKED_MARKUP_MESSAGE)
    expect(result.run).toBeNull()
    expect(history.canUndo).toBe(false)
    near(centerOf(history, 'a'), { x: 100, y: 100 })
  })

  it('moves a line’s both ends', () => {
    const history = markupHistory([testLine('l')])
    press(history, ['l'], { direction: UP })
    const geometry = history.document.records.markups[0].geometry as {
      start: { x: number; y: number }
      end: { x: number; y: number }
    }
    near(geometry.start, { x: 10, y: 10.5 })
    near(geometry.end, { x: 50, y: 10.5 })
  })
})
