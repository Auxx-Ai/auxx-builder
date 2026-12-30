/**
 * What Edit sketch gives back as it ends: every Finish and Cancel returns to the object, however
 * the session opened; leaving for another tool, tab or workspace gives nothing back.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import {
  memoryMarkupStyleDefaults,
  PDF_FINISH_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { stackPages } from '../../view/page-layout'
import {
  createPdfEditSketchTool,
  editSketchSelectionAfter,
  type EditSketchState,
} from './edit-sketch-tool'

const state = (markupId: string | null = 'area') =>
  ({ sketch: markupId === null ? null : { markupId } }) as EditSketchState
const ENTER: PdfToolEvent = { type: 'enter' }
const BAR_FINISH: PdfToolEvent = {
  type: 'typed',
  input: { field: PDF_FINISH_FIELD, value: true },
}
const CANCEL: PdfToolEvent = { type: 'cancel' }
const ESCAPE: PdfToolEvent = { type: 'escape' }
const LEAVE: PdfToolEvent = { type: 'finish' }

describe('editSketchSelectionAfter', () => {
  it('gives nothing back when the object went and this end does not put it back', () => {
    expect(editSketchSelectionAfter(state(), CANCEL, false)).toBeNull()
    expect(editSketchSelectionAfter(state(), BAR_FINISH, false)).toBeNull()
  })

  it.each([
    ['Enter', ENTER],
    ['the bar’s Finish', BAR_FINISH],
    ['Cancel', CANCEL],
    ['Esc', ESCAPE],
  ] as const)('%s returns to the object', (_name, event) => {
    expect(editSketchSelectionAfter(state(), event)).toEqual(['area'])
  })

  it('leaving for another tool, tab or workspace restores nothing', () => {
    expect(editSketchSelectionAfter(state(), LEAVE)).toBeNull()
  })

  it('a session that did not open gives nothing', () => {
    expect(editSketchSelectionAfter(state(null), CANCEL)).toBeNull()
  })
})

describe('the tool, per way in', () => {
  const document = markupHistory().document
  document.records.markups.push(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: {
          loops: [
            [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
              { x: 100, y: 100 },
            ],
          ],
        },
        author: 'Ann',
      },
      () => 'area',
    ),
  )
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  const ended = (options: Parameters<typeof createPdfEditSketchTool>[1], event: PdfToolEvent) => {
    const given: (readonly string[])[] = []
    const tool = createPdfEditSketchTool('area', {
      ...options,
      onSelectionAfter: (ids) => given.push(ids),
    })
    const step = tool.reduce(tool.begin(context), event, context)
    return { given, done: step.done }
  }

  it.each([
    ['a plain session', {}],
    ['a session opened for a fold', { startFold: true }],
    ['a session opened for an arrow', { startArrow: 'depth' }],
    ['a session opened on an arrow', { openArrow: 'depth' }],
  ] as const)('%s returns to the object on Cancel and on Finish', (_name, options) => {
    for (const event of [CANCEL, BAR_FINISH]) {
      const { given, done } = ended(options, event)
      expect(done).toBe(true)
      expect(given).toEqual([['area']])
    }
  })

  it('a plain session returns to the object on Esc and Enter too', () => {
    for (const event of [ESCAPE, ENTER]) expect(ended({}, event).given).toEqual([['area']])
  })

  it('Esc that only steps out of a running fold ends nothing, so gives nothing yet', () => {
    const { given, done } = ended({ startFold: true }, ESCAPE)
    expect(done).toBeUndefined()
    expect(given).toEqual([])
  })

  it('leaving gives nothing back, whatever the way in', () => {
    for (const options of [{}, { startFold: true }, { startArrow: 'depth' }])
      expect(ended(options, LEAVE).given).toEqual([])
  })
})
