import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { markupHistory } from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import {
  AUTO_FONT_MAX_PT,
  clickedFormValue,
  commitFormValue,
  fieldFontSizePt,
  fitBoxInRect,
  formWidgetFillable,
  shownFormValue,
  signatureFieldBoxAt,
  steppedOption,
  steppedRadioWidget,
} from './field-values'
import { testField, testFormIndex, testWidget } from './form-test-fixtures'

const text = testField('name', 'text', [testWidget(0, 0)], { value: 'From file' })
const box = testField('agree', 'checkbox', [testWidget(0, 1)], { value: true })
const radio = testField('kind', 'radio', [
  testWidget(0, 2, undefined, { onValue: 'new' }),
  testWidget(0, 3, undefined, { onValue: 'old' }),
  testWidget(1, 0, undefined, { onValue: 'other' }),
])
const choice = testField('trade', 'dropdown', [testWidget(0, 4)], {
  value: 'b',
  options: [
    { exportValue: 'a', label: 'Alpha' },
    { exportValue: 'b', label: 'Bravo' },
    { exportValue: 'c', label: 'Charlie' },
  ],
})

describe('form field values (pdf-forms.md F1, F3)', () => {
  it('shows the override, else the file value', () => {
    expect(shownFormValue(text, undefined)).toBe('From file')
    expect(shownFormValue(text, { name: '' })).toBe('')
    expect(shownFormValue(box, undefined)).toBe(true)
    expect(shownFormValue(radio, undefined)).toBeNull()
    expect(shownFormValue(testField('l', 'listbox', [], { value: 'x' }), undefined)).toEqual(['x'])
  })

  it('fills only editable, drawn widgets', () => {
    expect(formWidgetFillable(text, text.widgets[0])).toBe(true)
    expect(formWidgetFillable({ ...text, readOnly: true }, text.widgets[0])).toBe(false)
    expect(formWidgetFillable(text, { ...text.widgets[0], hidden: true })).toBe(false)
    for (const kind of ['signature', 'button'] as const)
      expect(formWidgetFillable(testField('s', kind, [testWidget(0, 0)]), testWidget(0, 0))).toBe(
        false,
      )
  })

  it('a click ticks a checkbox and chooses a radio button', () => {
    expect(clickedFormValue(box, box.widgets[0], undefined)).toBe(false)
    expect(clickedFormValue(box, box.widgets[0], { agree: false })).toBe(true)
    expect(clickedFormValue(radio, radio.widgets[1], undefined)).toEqual({ radio: 'old' })
    expect(clickedFormValue(text, text.widgets[0], undefined)).toBeNull()
  })

  it('steps through radio buttons and dropdown choices', () => {
    expect(steppedRadioWidget(radio, radio.widgets[0], 1)?.onValue).toBe('old')
    expect(steppedRadioWidget(radio, radio.widgets[2], 1)?.onValue).toBe('new')
    expect(steppedRadioWidget(radio, radio.widgets[0], -1)?.onValue).toBe('other')
    expect(steppedOption(choice, undefined, 1)).toBe('c')
    expect(steppedOption(choice, undefined, -1)).toBe('a')
    expect(steppedOption(choice, { trade: 'c' }, 1)).toBeNull()
  })
})

describe('commitFormValue (F2)', () => {
  it('is one undo step per changed value, and nothing when the field shows it', () => {
    const history = markupHistory()
    const run = (mutate: Parameters<typeof runPdfCommand>[1]) =>
      pdfCommandRefusal(runPdfCommand(history, mutate))
    const values = () => history.document.records.formValues
    // The file's own value: nothing to commit.
    expect(commitFormValue(run, text, values(), 'From file')).toBeNull()
    expect(values()).toBeUndefined()
    expect(commitFormValue(run, text, values(), 'Ann')).toBeNull()
    expect(commitFormValue(run, text, values(), 'Ann')).toBeNull()
    expect(commitFormValue(run, box, values(), false)).toBeNull()
    expect(commitFormValue(run, radio, values(), { radio: 'old' })).toBeNull()
    expect(values()).toEqual({ name: 'Ann', agree: false, kind: { radio: 'old' } })
    history.undo()
    expect(values()).toEqual({ name: 'Ann', agree: false })
    history.undo()
    history.undo()
    expect(values()).toBeUndefined()
    // A read-only field is never written.
    expect(commitFormValue(run, { ...text, readOnly: true }, values(), 'X')).toBeNull()
    expect(values()).toBeUndefined()
  })
})

describe('fieldFontSizePt', () => {
  it('takes /DA, or fits the box up to 12 pt', () => {
    expect(fieldFontSizePt(text, testWidget(0, 0, undefined, { fontSizePt: 9 }))).toBe(9)
    // 8 mm high: 22.7 pt, fits more than 12.
    expect(fieldFontSizePt(text, testWidget(0, 0, [0, 0, 50, 8]))).toBe(AUTO_FONT_MAX_PT)
    // 4 mm high: (11.34 − 4) / 1.15.
    expect(fieldFontSizePt(text, testWidget(0, 0, [0, 0, 50, 4]))).toBeCloseTo(6.38, 1)
    // A widget turned a quarter: its height is the box's width.
    expect(fieldFontSizePt(text, testWidget(0, 0, [0, 0, 4, 50], { rotation: 90 }))).toBeCloseTo(
      6.38,
      1,
    )
  })
})

describe('the Signature tool in a signature field (F12)', () => {
  it('fits the mark into the field with its aspect, centred', () => {
    const rect = { minX: 10, minY: 20, maxX: 110, maxY: 40 }
    expect(fitBoxInRect(4, rect)).toEqual({
      center: { x: 60, y: 30 },
      widthMm: 80,
      heightMm: 20,
      rotationDeg: 0,
    })
    const tall = fitBoxInRect(10, rect)
    expect(tall.widthMm).toBeCloseTo(100)
    expect(tall.heightMm).toBeCloseTo(10)
    expect(tall.center).toEqual({ x: 60, y: 30 })
  })

  it('finds the signature field under a point of a page', () => {
    const fields = testFormIndex([
      testField('sig', 'signature', [testWidget(1, 0, [10, 20, 110, 40])]),
      text,
    ])
    const pages = [
      { id: 'p1', sourceIndex: 0 },
      { id: 'p2', sourceIndex: 1 },
    ]
    expect(signatureFieldBoxAt(fields, pages, 'p2', { x: 50, y: 30 })).toEqual({
      minX: 10,
      minY: 20,
      maxX: 110,
      maxY: 40,
    })
    expect(signatureFieldBoxAt(fields, pages, 'p1', { x: 20, y: 15 })).toBeNull()
    expect(signatureFieldBoxAt(fields, pages, 'p2', { x: 5, y: 5 })).toBeNull()
  })
})
