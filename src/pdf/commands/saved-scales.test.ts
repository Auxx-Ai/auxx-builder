import { describe, expect, it } from 'vitest'
import { defaultMeasureFormat } from '../model/factory'
import { RATIO_RANGE_MESSAGE } from './calibrations'
import {
  removePdfSavedScales,
  SAVED_SCALE_GONE_MESSAGE,
  SCALE_ALREADY_SAVED_MESSAGE,
  savePdfScale,
  savedScaleMatching,
} from './saved-scales'
import { markupHistory, testId } from './test-fixtures'

const imperial = defaultMeasureFormat('imperial')
const metric = defaultMeasureFormat('metric')
const at = { newId: testId }

describe('saved scales (pdf-templates.md T6)', () => {
  it('saves a scale with its units in one undo step, a name trimmed', () => {
    const history = markupHistory()
    const calibrations = structuredClone(history.document.records.calibrations)
    expect(
      savePdfScale(history, { ratio: 48, format: imperial, name: '  Plans ' }, at).status,
    ).toBe('committed')
    expect(savePdfScale(history, { ratio: 50, format: metric, name: ' ' }, at).status).toBe(
      'committed',
    )
    const saved = history.document.records.savedScales
    expect(saved).toHaveLength(2)
    expect(saved[0]).toMatchObject({ name: 'Plans', ratio: 48, format: imperial })
    expect(saved[1]).not.toHaveProperty('name')
    // Saving calibrates nothing.
    expect(history.document.records.calibrations).toEqual(calibrations)
    expect(savedScaleMatching(history.document, { ratio: 50, format: metric })?.id).toBe(
      saved[1].id,
    )
    history.undo()
    expect(history.document.records.savedScales).toHaveLength(1)
    history.undo()
    expect(history.document.records.savedScales).toEqual([])
  })

  it('refuses a scale already saved and a ratio out of range', () => {
    const history = markupHistory()
    savePdfScale(history, { ratio: 48, format: imperial }, at)
    const again = savePdfScale(history, { ratio: 48, format: structuredClone(imperial) }, at)
    expect(again).toMatchObject({ status: 'rejected', errors: [SCALE_ALREADY_SAVED_MESSAGE] })
    // The same ratio in other units is another saved scale.
    expect(savePdfScale(history, { ratio: 48, format: metric }, at).status).toBe('committed')
    expect(savePdfScale(history, { ratio: 0, format: imperial }, at)).toMatchObject({
      status: 'rejected',
      errors: [RATIO_RANGE_MESSAGE],
    })
  })

  it('removes saved scales in one undo step and refuses one that is gone', () => {
    const history = markupHistory()
    savePdfScale(history, { ratio: 48, format: imperial }, at)
    savePdfScale(history, { ratio: 96, format: imperial }, at)
    const [first, second] = history.document.records.savedScales
    expect(removePdfSavedScales(history, [first.id]).status).toBe('committed')
    expect(history.document.records.savedScales).toEqual([second])
    expect(removePdfSavedScales(history, [first.id])).toMatchObject({
      status: 'rejected',
      errors: [SAVED_SCALE_GONE_MESSAGE],
    })
    history.undo()
    expect(history.document.records.savedScales).toEqual([first, second])
  })
})
