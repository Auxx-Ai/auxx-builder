/** Moving labels and Reset label position. */
import { describe, expect, it } from 'vitest'
import { mirrorAcross, rotationAbout } from '../../editor/actions/transform'
import type { PdfMarkup } from '../model/markup'
import type { PdfHistory } from './history'
import {
  hasMovedLabel,
  LABEL_POSITION_ONLY_MESSAGE,
  resetPdfLabelPositions,
  setPdfLabelOffsets,
} from './label-position'
import { LOCKED_MARKUP_MESSAGE, transformedMarkup } from './markups'
import {
  markupHistory,
  T0,
  T1,
  testLine,
  testMarkup,
  testNote,
  testRectangle,
} from './test-fixtures'

const options = { now: T1 }
const byId = (history: PdfHistory, id: string): PdfMarkup => {
  const markup = history.document.records.markups.find((m) => m.id === id)
  if (!markup) throw new Error(`no markup ${id}`)
  return markup
}
const setup = () => markupHistory([testRectangle('r'), testLine('l'), testNote('n')])

describe('setLabelOffsetMutation', () => {
  it('sets several labels in one undo step', () => {
    const history = setup()
    const result = setPdfLabelOffsets(
      history,
      [
        { id: 'r', offset: { alongMm: 5, acrossMm: 2 } },
        { id: 'l', offset: { alongMm: -3, acrossMm: 1 } },
      ],
      options,
    )
    expect(result.status).toBe('committed')
    expect(byId(history, 'r').labelOffset).toEqual({ alongMm: 5, acrossMm: 2 })
    expect(byId(history, 'l').labelOffset).toEqual({ alongMm: -3, acrossMm: 1 })
    expect(byId(history, 'r').modifiedAt).toBe(T1)
    expect(hasMovedLabel(history.document.records.markups)).toBe(true)
    history.undo()
    expect(byId(history, 'r').labelOffset).toBeUndefined()
    expect(byId(history, 'l').labelOffset).toBeUndefined()
    expect(byId(history, 'r').modifiedAt).toBe(T0)
  })

  it('a null offset puts the label home; the same offset again changes nothing', () => {
    const history = setup()
    setPdfLabelOffsets(history, [{ id: 'r', offset: { alongMm: 5, acrossMm: 2 } }], options)
    expect(
      setPdfLabelOffsets(history, [{ id: 'r', offset: { alongMm: 5, acrossMm: 2 } }], options)
        .status,
    ).not.toBe('committed')
    setPdfLabelOffsets(history, [{ id: 'r', offset: null }], options)
    expect('labelOffset' in byId(history, 'r')).toBe(false)
    expect(hasMovedLabel(history.document.records.markups)).toBe(false)
  })

  it('refuses locked markups, kinds without a label and non-finite offsets', () => {
    const locked = testRectangle('r')
    locked.locked = true
    const one = { alongMm: 1, acrossMm: 1 }
    const refused = setPdfLabelOffsets(markupHistory([locked]), [{ id: 'r', offset: one }])
    expect(JSON.stringify(refused)).toContain(LOCKED_MARKUP_MESSAGE)
    const note = setPdfLabelOffsets(setup(), [
      { id: 'r', offset: one },
      { id: 'n', offset: one },
    ])
    expect(JSON.stringify(note)).toContain(LABEL_POSITION_ONLY_MESSAGE)
    const nan = setPdfLabelOffsets(setup(), [
      { id: 'r', offset: { alongMm: Number.NaN, acrossMm: 1 } },
    ])
    expect(nan.status).toBe('rejected')
  })
})

describe('resetLabelPositionMutation', () => {
  it('puts every named label home in one step, leaving unmoved ones untouched', () => {
    const history = setup()
    setPdfLabelOffsets(history, [{ id: 'r', offset: { alongMm: 5, acrossMm: 2 } }], {
      now: '2026-10-11T08:30:00.000Z',
    })
    expect(resetPdfLabelPositions(history, ['r', 'l'], options).status).toBe('committed')
    expect(byId(history, 'r').labelOffset).toBeUndefined()
    expect(byId(history, 'r').modifiedAt).toBe(T1)
    expect(byId(history, 'l').modifiedAt).toBe(T0)
    history.undo()
    expect(byId(history, 'r').labelOffset).toEqual({ alongMm: 5, acrossMm: 2 })
  })

  it('refuses a locked markup', () => {
    const locked = testLine('l')
    locked.locked = true
    const result = resetPdfLabelPositions(markupHistory([testRectangle('r'), locked]), ['r', 'l'])
    expect(JSON.stringify(result)).toContain(LOCKED_MARKUP_MESSAGE)
  })
})

describe('transforms carry the label offset (LB17)', () => {
  it('an Area’s page offset turns with a rotation', () => {
    const area = testMarkup('measure-area', {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 },
        ],
      ],
    })
    area.labelOffset = { alongMm: 4, acrossMm: 0 }
    const turned = transformedMarkup(area, rotationAbout({ x: 0, y: 0 }, Math.PI / 2))
    expect(turned.labelOffset?.alongMm).toBeCloseTo(0)
    expect(turned.labelOffset?.acrossMm).toBeCloseTo(4)
  })

  it('a Linear dimension’s offset flips its side in a mirror', () => {
    const length = testMarkup('measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 10, y: 0 },
      offsetMm: 5,
    })
    length.labelOffset = { alongMm: 2, acrossMm: 3 }
    const mirrored = transformedMarkup(length, mirrorAcross({ x: 0, y: 0 }, Math.PI / 2))
    expect(mirrored.labelOffset).toEqual({ alongMm: 2, acrossMm: -3 })
  })
})
