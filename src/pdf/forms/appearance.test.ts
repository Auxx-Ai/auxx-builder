import { describe, expect, it } from 'vitest'
import type { PdfFormCheckStyle, PdfFormWidgetStyle } from '../model/owned-form'
import {
  FORM_APPEARANCE,
  formAppearanceContent,
  formAppearanceMatrix,
  formTextWidthPt,
  formWidgetAppearance,
  formWidgetDa,
  formWidgetSizePt,
  formWidgetToPage,
  placedFormBox,
  wrapFormText,
  zapfCharacterOf,
} from './appearance'
import type { FormDrawItem, FormDrawList } from './appearance-paint'
import { testOwnedField, testOwnedWidget } from './form-test-fixtures'

const PT = 72 / 25.4

/** Every item of a list, clips opened. */
function flat(items: readonly FormDrawItem[]): FormDrawItem[] {
  return items.flatMap((item) => (item.kind === 'clip' ? [item, ...flat(item.items)] : [item]))
}
const texts = (list: FormDrawList) =>
  flat(list.items).filter(
    (item): item is Extract<FormDrawItem, { kind: 'text' }> => item.kind === 'text',
  )
const paths = (list: FormDrawList) =>
  flat(list.items).filter(
    (item): item is Extract<FormDrawItem, { kind: 'path' }> => item.kind === 'path',
  )

const styled = (style: Partial<PdfFormWidgetStyle>) =>
  testOwnedWidget('w', 'p1', [10, 10, 60, 18], {
    style: { ...testOwnedWidget('x', 'p').style, ...style },
  })

describe('widths and wrapping', () => {
  it('uses the standard fonts AFM widths', () => {
    expect(formTextWidthPt('helvetica', 'A', 1000)).toBe(667)
    expect(formTextWidthPt('times', 'A', 1000)).toBe(722)
    expect(formTextWidthPt('courier', 'Ab c', 10)).toBeCloseTo(24, 9)
    expect(formTextWidthPt('helvetica', '', 10)).toBe(0)
    expect(formTextWidthPt('inter', 'Hello', 10)).toBeGreaterThan(0)
  })

  it('wraps at spaces and breaks long words', () => {
    expect(wrapFormText('aa bb cc', 'courier', 10, 6 * 5)).toEqual(['aa bb', 'cc'])
    expect(wrapFormText('abcdefgh', 'courier', 10, 6 * 3)).toEqual(['abc', 'def', 'gh'])
    expect(wrapFormText('one\ntwo', 'courier', 10, 100)).toEqual(['one', 'two'])
  })
})

describe('placement', () => {
  it('turns the form space with /MK /R', () => {
    const widget = testOwnedWidget('w', 'p', [0, 0, 50, 10], { rotation: 90 })
    const size = formWidgetSizePt(widget)
    expect(size.width).toBeCloseTo(10 * PT, 9)
    expect(size.height).toBeCloseTo(50 * PT, 9)
    expect(formAppearanceMatrix(0, 5, 2)).toEqual([1, 0, 0, 1, 0, 0])
    expect(formAppearanceMatrix(90, 5, 2)).toEqual([0, 1, -1, 0, 2, 0])
    expect(formAppearanceMatrix(180, 5, 2)).toEqual([-1, 0, 0, -1, 5, 2])
    expect(formAppearanceMatrix(270, 5, 2)).toEqual([0, -1, 1, 0, 0, 5])
    for (const rotation of [0, 90, 180, 270] as const) {
      const turned = testOwnedWidget('w', 'p', [10, 20, 60, 28], { rotation })
      const list = formWidgetAppearance(testOwnedField('f', 'a', 'text', [turned]), turned, 'x')
      const box = placedFormBox(list, formWidgetToPage(turned, list))
      expect(box.minX).toBeCloseTo(10, 9)
      expect(box.minY).toBeCloseTo(20, 9)
      expect(box.maxX).toBeCloseTo(60, 9)
      expect(box.maxY).toBeCloseTo(28, 9)
    }
  })
})

describe('frames', () => {
  const frame = (style: Partial<PdfFormWidgetStyle>, kind: 'text' | 'radio' = 'text') => {
    const widget = styled(style)
    return formWidgetAppearance(testOwnedField('f', 'a', kind, [widget]), widget, null)
  }

  it('fills and strokes a solid border inside the box', () => {
    const list = frame({ fillColor: '#ffeeaa', borderWidth: 2 })
    const [fill, border] = paths(list)
    expect(fill.fill).toBe('#ffeeaa')
    expect(border).toMatchObject({ stroke: '#000000', lineWidth: 2 })
    expect(border.path[0]).toEqual({ op: 'M', x: 1, y: 1 })
  })

  it('draws no border without a border color or width', () => {
    expect(paths(frame({ borderColor: undefined }))).toEqual([])
    expect(paths(frame({ borderWidth: 0 }))).toEqual([])
  })

  it('dashes, underlines, bevels and insets', () => {
    expect(paths(frame({ borderStyle: 'dashed' }))[0].dash).toEqual([FORM_APPEARANCE.dashPt])
    const underline = paths(frame({ borderStyle: 'underline' }))
    expect(underline).toHaveLength(1)
    expect(underline[0].path).toHaveLength(2)
    const beveled = paths(frame({ borderStyle: 'beveled', fillColor: '#c0c0c0' }))
    expect(beveled.map((p) => p.fill ?? p.stroke)).toEqual([
      '#c0c0c0',
      '#000000',
      '#ffffff',
      '#606060',
    ])
    const inset = paths(frame({ borderStyle: 'inset' }))
    expect(inset.map((p) => p.fill ?? p.stroke)).toEqual([
      '#000000',
      FORM_APPEARANCE.insetDark,
      FORM_APPEARANCE.insetLight,
    ])
  })

  it('draws a radio button round', () => {
    const list = frame({ fillColor: '#ffffff' }, 'radio')
    expect(paths(list).every((p) => p.path.some((step) => step.op === 'C'))).toBe(true)
  })
})

describe('text fields', () => {
  const widget = testOwnedWidget('w', 'p1', [10, 10, 60, 18])

  it('draws one line, vertically centred, aligned and clipped', () => {
    const left = formWidgetAppearance(testOwnedField('f', 'a', 'text', [widget]), widget, 'Ada')
    const [text] = texts(left)
    expect(text).toMatchObject({ text: 'Ada', font: 'helvetica', color: '#000000' })
    expect(text.x).toBeCloseTo(1 + 2, 9)
    expect(flat(left.items).some((item) => item.kind === 'clip')).toBe(true)
    const right = formWidgetAppearance(
      testOwnedField('f', 'a', 'text', [widget], { text: { align: 'right' } }),
      widget,
      'Ada',
    )
    const width = formTextWidthPt('helvetica', 'Ada', texts(right)[0].size)
    expect(texts(right)[0].x + width).toBeCloseTo(right.width - 3, 9)
  })

  it('fits auto size to the height (at most 12 pt) and shrinks to the width', () => {
    const tall = testOwnedWidget('w', 'p1', [0, 0, 200, 40])
    const big = formWidgetAppearance(testOwnedField('f', 'a', 'text', [tall]), tall, 'x')
    expect(texts(big)[0].size).toBe(12)
    const narrow = testOwnedWidget('w', 'p1', [0, 0, 10, 8])
    const small = formWidgetAppearance(
      testOwnedField('f', 'a', 'text', [narrow]),
      narrow,
      'a long value',
    )
    const run = texts(small)[0]
    expect(formTextWidthPt('helvetica', run.text, run.size)).toBeLessThanOrEqual(
      small.width - 6 + 1e-9,
    )
    const fixed = styled({ fontSize: 9 })
    expect(
      texts(formWidgetAppearance(testOwnedField('f', 'a', 'text', [fixed]), fixed, 'x'))[0].size,
    ).toBe(9)
  })

  it('wraps multiline text from the top', () => {
    const box = testOwnedWidget('w', 'p1', [0, 0, 30, 30], {
      style: { ...widget.style, fontSize: 10 },
    })
    const list = formWidgetAppearance(
      testOwnedField('f', 'a', 'text', [box], { text: { align: 'left', multiline: true } }),
      box,
      'one two three four five six',
    )
    const lines = texts(list)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines[0].y).toBeGreaterThan(lines[1].y)
    expect(lines[0].y - lines[1].y).toBeCloseTo(11.5, 9)
  })

  it('places comb characters in cells with dividers', () => {
    const list = formWidgetAppearance(
      testOwnedField('f', 'zip', 'text', [widget], {
        text: { align: 'left', comb: true, maxLength: 5 },
      }),
      widget,
      '1234567',
    )
    const cells = texts(list)
    expect(cells.map((t) => t.text)).toEqual(['1', '2', '3', '4', '5'])
    const cell = list.width / 5
    cells.forEach((t, i) => {
      expect(t.x + formTextWidthPt('helvetica', t.text, t.size) / 2).toBeCloseTo(
        (i + 0.5) * cell,
        9,
      )
    })
    expect(paths(list).filter((p) => p.path.length === 2)).toHaveLength(4)
  })

  it('masks passwords and formats values', () => {
    const secret = formWidgetAppearance(
      testOwnedField('f', 'pin', 'text', [widget], { text: { align: 'left', password: true } }),
      widget,
      'abcd',
    )
    expect(texts(secret)[0].text).toBe('****')
    const field = testOwnedField('f', 'amount', 'text', [widget])
    const formatted = formWidgetAppearance(field, widget, '1234.5', {
      formatValue: (f, text) => `${f.name}:${Number(text).toFixed(2)}`,
    })
    expect(texts(formatted)[0].text).toBe('amount:1234.50')
  })

  it('leaves the value out while it is being edited', () => {
    const list = formWidgetAppearance(testOwnedField('f', 'a', 'text', [widget]), widget, 'Ada', {
      hideValue: true,
    })
    expect(texts(list)).toEqual([])
    expect(paths(list)).toHaveLength(1)
  })

  it('takes the font and the text color', () => {
    const red = styled({ font: 'courier', textColor: '#ff0000' })
    const [text] = texts(formWidgetAppearance(testOwnedField('f', 'a', 'text', [red]), red, 'x'))
    expect(text).toMatchObject({ font: 'courier', color: '#ff0000' })
  })
})

describe('checkboxes and radio buttons', () => {
  const box = testOwnedWidget('w', 'p1', [0, 0, 5, 5], { onValue: 'Yes' })
  const styles: PdfFormCheckStyle[] = ['check', 'circle', 'cross', 'square', 'star', 'diamond']

  it('draws each style only when on', () => {
    for (const checkStyle of styles) {
      const widget = { ...box, style: { ...box.style, checkStyle } }
      const field = testOwnedField('f', 'agree', 'checkbox', [widget])
      const on = formWidgetAppearance(field, widget, true)
      const off = formWidgetAppearance(field, widget, false)
      expect(paths(on).length).toBe(paths(off).length + 1)
      const mark = paths(on).at(-1)!
      if (checkStyle === 'check' || checkStyle === 'cross') expect(mark.stroke).toBe('#000000')
      else expect(mark.fill).toBe('#000000')
      expect(zapfCharacterOf(checkStyle)).toHaveLength(1)
    }
  })

  it('draws the chosen radio button and forced states', () => {
    const a = { ...box, id: 'a', onValue: 'a' }
    const b = { ...box, id: 'b', onValue: 'b' }
    const field = testOwnedField('f', 'pick', 'radio', [a, b])
    const marks = (list: FormDrawList) => paths(list).filter((p) => p.fill).length
    expect(marks(formWidgetAppearance(field, a, { radio: 'a' }))).toBe(1)
    expect(marks(formWidgetAppearance(field, b, { radio: 'a' }))).toBe(0)
    expect(marks(formWidgetAppearance(field, b, { radio: 'a' }, { state: 'on' }))).toBe(1)
    expect(marks(formWidgetAppearance(field, a, { radio: 'a' }, { state: 'off' }))).toBe(0)
  })
})

describe('choices, signatures and buttons', () => {
  const widget = testOwnedWidget('w', 'p1', [0, 0, 40, 20])
  const options = [
    { value: 'r', label: 'Red' },
    { value: 'g', label: 'Green' },
    { value: 'b', label: 'Blue' },
  ]

  it('shows a dropdown option label or typed text', () => {
    const field = testOwnedField('f', 'color', 'dropdown', [widget], { choice: { options } })
    expect(texts(formWidgetAppearance(field, widget, 'g'))[0].text).toBe('Green')
    expect(texts(formWidgetAppearance(field, widget, 'Teal'))[0].text).toBe('Teal')
  })

  it('lists a list box with the chosen rows highlighted', () => {
    const field = testOwnedField('f', 'sizes', 'listbox', [widget], { choice: { options } })
    const list = formWidgetAppearance(field, widget, ['r', 'b'])
    expect(texts(list).map((t) => t.text)).toEqual(['Red', 'Green', 'Blue'])
    expect(paths(list).filter((p) => p.fill === FORM_APPEARANCE.listHighlight)).toHaveLength(2)
    const rows = texts(list)
    expect(rows[0].y).toBeGreaterThan(rows[1].y)
  })

  it('draws an empty signature box and a labelled button', () => {
    const signature = formWidgetAppearance(
      testOwnedField('f', 'sign', 'signature', [widget]),
      widget,
      null,
    )
    expect(texts(signature)).toEqual([])
    expect(paths(signature)).toHaveLength(1)
    const button = testOwnedField('f', 'reset', 'button', [widget], {
      button: { label: 'Reset', action: { kind: 'reset' } },
    })
    const [label] = texts(formWidgetAppearance(button, widget, null))
    expect(label.text).toBe('Reset')
    const width = formTextWidthPt('helvetica', 'Reset', label.size)
    expect(label.x + width / 2).toBeCloseTo((40 * PT) / 2, 9)
  })
})

describe('content stream', () => {
  it('writes paths, clips and encoded text with the fonts used', () => {
    const widget = styled({ fillColor: '#ff0000', borderStyle: 'dashed', fontSize: 10 })
    const list = formWidgetAppearance(testOwnedField('f', 'a', 'text', [widget]), widget, 'Hi')
    const { content, resources } = formAppearanceContent(
      list,
      (font, text) => ({
        resource: font === 'helvetica' ? 'Helv' : 'X',
        hex: Buffer.from(text).toString('hex'),
      }),
      true,
    )
    expect([...resources]).toEqual(['Helv'])
    const lines = content.split('\n')
    expect(lines[0]).toBe('/Tx BMC')
    expect(lines.at(-1)).toBe('EMC')
    expect(content).toContain('1 0 0 rg')
    expect(content).toContain('[3] 0 d')
    expect(content).toContain(' re W n')
    expect(content).toContain('/Helv 10 Tf')
    expect(content).toContain('<4869> Tj')
  })

  it('writes /DA', () => {
    expect(formWidgetDa({ font: 'times', fontSize: 'auto', textColor: '#0000ff' })).toBe(
      '/TiRo 0 Tf 0 0 1 rg',
    )
    expect(formWidgetDa({ font: 'helvetica', fontSize: 9, textColor: '#000000' })).toBe(
      '/Helv 9 Tf 0 0 0 rg',
    )
  })
})
