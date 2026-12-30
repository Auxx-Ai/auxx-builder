import { describe, expect, it } from 'vitest'
import { testField, testFormIndex, testWidget } from '../forms/form-test-fixtures'
import { pageToStack, stackPages } from '../view/page-layout'
import { formFieldAt, formWidgetAt, GRID_FROM } from './form-picking'

const PAGES = [
  { id: 'p1', sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 as const },
  { id: 'p2', sourceIndex: 1, widthMm: 210, heightMm: 297, rotation: 0 as const },
]

describe('formWidgetAt (pdf-forms.md F5)', () => {
  it('picks the topmost drawn widget under the point, in /Annots order', () => {
    const fields = testFormIndex([
      testField('under', 'text', [testWidget(0, 0, [0, 0, 100, 20])]),
      testField('over', 'checkbox', [testWidget(0, 3, [40, 5, 50, 15])]),
      testField('hidden', 'text', [testWidget(0, 5, [0, 0, 100, 20], { hidden: true })]),
    ])
    const widgets = fields.pageWidgets(0)
    expect(formWidgetAt(widgets, { x: 45, y: 10 })?.field.name).toBe('over')
    expect(formWidgetAt(widgets, { x: 10, y: 10 })?.field.name).toBe('under')
    expect(formWidgetAt(widgets, { x: 150, y: 10 })).toBeNull()
  })

  it('uses a grid on large pages with the same answers', () => {
    const many = Array.from({ length: GRID_FROM * 3 }, (_, i) =>
      testField(`f${i}`, 'text', [
        testWidget(0, i, [
          (i % 10) * 20,
          Math.floor(i / 10) * 10,
          (i % 10) * 20 + 18,
          Math.floor(i / 10) * 10 + 8,
        ]),
      ]),
    )
    many.push(testField('big', 'text', [testWidget(0, 999, [0, 0, 200, 4])]))
    const widgets = testFormIndex(many).pageWidgets(0)
    expect(formWidgetAt(widgets, { x: 25, y: 15 })?.field.name).toBe('f11')
    expect(formWidgetAt(widgets, { x: 21, y: 2 })?.field.name).toBe('big')
    expect(formWidgetAt(widgets, { x: 19, y: 5 })).toBeNull()
    expect(formWidgetAt(widgets, { x: 199, y: 3 })?.field.name).toBe('big')
  })
})

describe('formFieldAt', () => {
  it('finds the widget on the page under a stack point, with view rotation', () => {
    const fields = testFormIndex([
      testField('one', 'text', [testWidget(0, 0, [10, 10, 60, 20])]),
      testField('two', 'text', [testWidget(1, 0, [10, 10, 60, 20])]),
    ])
    for (const rotation of [0, 90, 180, 270] as const) {
      const stack = stackPages(PAGES, rotation)
      const second = stack.byId.get('p2')!
      const pick = formFieldAt(stack, fields, pageToStack(second, { x: 30, y: 15 }))
      expect(pick?.field.name).toBe('two')
      expect(pick?.pageId).toBe('p2')
      expect(pick?.point.x).toBeCloseTo(30)
      expect(formFieldAt(stack, fields, pageToStack(second, { x: 100, y: 100 }))).toBeNull()
    }
    expect(formFieldAt(stackPages(PAGES, 0), null, { x: 0, y: 0 })).toBeNull()
  })
})
