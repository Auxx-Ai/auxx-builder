import { describe, expect, it } from 'vitest'
import { MM_PER_INCH } from './length'
import { MeasurementDraft } from './measurement-draft'
import { formatPaperLength, parsePaperLength } from './paper'

const paperDraft = (mm: number) => {
  const text = formatPaperLength(mm, 'in')
  return new MeasurementDraft('r1', mm, text, 'in', (typed) => parsePaperLength(typed, 'in'))
}

describe('MeasurementDraft parse override (paper lengths, PU9)', () => {
  it('reads typed text with the given parser, not parseLength in the default unit', () => {
    const draft = new MeasurementDraft('r1', 2.5, '2.5 mm', 'mm', (typed) =>
      parsePaperLength(typed, 'in'),
    )
    draft.setText('6')
    expect(draft.evaluate('r1')).toEqual({
      status: 'ready',
      millimeters: expect.closeTo(6 * MM_PER_INCH, 9),
    })
    draft.setText('10 pt')
    expect(draft.evaluate('r1')).toEqual({
      status: 'ready',
      millimeters: expect.closeTo((10 * MM_PER_INCH) / 72, 9),
    })
  })

  it('keeps the saved value when the shown text is left untouched', () => {
    // 0.953 mm shows as decimal inches that read back as a slightly different length.
    const draft = paperDraft(0.953)
    const shown = parsePaperLength(draft.initialText, 'in')
    expect(shown.ok && Math.abs(shown.millimeters - 0.953)).toBeGreaterThan(0.001)
    let applied: number | null = null
    const result = draft.commit('r1', (mm) => {
      applied = mm
      return null
    })
    expect(result.status).toBe('no-change')
    expect(applied).toBeNull()
  })

  it('applies a typed inch fraction in millimeters', () => {
    const draft = paperDraft(2.5)
    draft.setText('1/8"')
    let applied: number | null = null
    draft.commit('r1', (mm) => {
      applied = mm
      return null
    })
    expect(applied).toBeCloseTo(3.175, 9)
  })

  it('marks text its parser rejects as invalid', () => {
    const draft = paperDraft(2.5)
    draft.setText('abc')
    expect(draft.evaluate('r1').status).toBe('invalid')
  })
})
