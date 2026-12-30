import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import { DEFAULT_FORM_WIDGET_STYLE } from '../commands/form-authoring'
import type { PdfFormWidgetRecord, PdfOwnedForm } from '../model/owned-form'
import { documentForm } from './document-form'
import { testFileForm, testFormIndex } from './form-test-fixtures'
import {
  formExportTabOrder,
  sortByColumns,
  sortByRows,
  sortedFormTabOrders,
  sortedPageOrder,
} from './tab-order-sort'

/** A box `[minX, minY, maxX, maxY]` (page mm, y up). */
const item = (id: string, minX: number, minY: number, maxX: number, maxY: number) => ({
  id,
  box: { minX, minY, maxX, maxY },
})

// Two rows: a tall text field with a checkbox beside it slightly lower, then a lower row.
const LAYOUT = [
  item('below-right', 80, 10, 130, 16),
  item('check', 70, 101, 74, 105),
  item('name', 10, 100, 60, 108),
  item('below-left', 10, 10, 60, 16),
  item('far', 140, 99, 190, 107),
]
const ids = (items: { id: string }[]) => items.map((entry) => entry.id)

describe('Sort by rows and Sort by columns (FA33)', () => {
  it('rows run top to bottom, then left to right, with half the smaller height as tolerance', () => {
    expect(ids(sortByRows(LAYOUT))).toEqual(['name', 'check', 'far', 'below-left', 'below-right'])
  })

  it('a box further off than half the smaller height starts a new row', () => {
    // Centres 104 and 98: 6 mm apart, more than half of the 4 mm checkbox.
    const items = [item('text', 10, 100, 60, 108), item('low', 70, 96, 74, 100)]
    expect(ids(sortByRows(items))).toEqual(['text', 'low'])
    expect(ids(sortByRows([items[1], items[0]]))).toEqual(['text', 'low'])
  })

  it('columns run left to right, then top to bottom', () => {
    const items = [
      item('right-low', 100, 10, 150, 16),
      item('left-low', 10, 10, 60, 16),
      item('left-high', 12, 50, 58, 56),
      item('right-high', 100, 50, 150, 56),
    ]
    expect(ids(sortByColumns(items))).toEqual(['left-high', 'left-low', 'right-high', 'right-low'])
  })

  it('sorts a selection into the places it held, the rest staying', () => {
    const boxes = new Map(LAYOUT.map((entry) => [entry.id, entry.box]))
    const order = ['far', 'below-left', 'name', 'check']
    expect(sortedPageOrder(order, (id) => boxes.get(id), 'rows')).toEqual([
      'name',
      'check',
      'far',
      'below-left',
    ])
    expect(sortedPageOrder(order, (id) => boxes.get(id), 'rows', new Set(['far', 'name']))).toEqual(
      ['name', 'below-left', 'far', 'check'],
    )
  })

  it('gives the orders of the pages that change, from the document form', () => {
    const document = markupHistory().document
    const form = documentForm(document, testFormIndex(testFileForm().fields))
    // Page 1 in /Annots order: kind (radio, upper row), project (lower), kind, kind, secret.
    const before = form.pageWidgets('page-1').map((entry) => entry.field.name)
    expect(before).toEqual(['kind', 'project', 'kind', 'kind', 'secret'])
    const [change] = sortedFormTabOrders(form, { pageIds: ['page-1', 'page-2'] }, 'rows')
    expect(change.pageId).toBe('page-1')
    // The hidden box (highest on the page) is left out: adoption drops it.
    expect(change.widgetIds.map((id) => form.widgetById(id)?.field.name)).toEqual([
      'kind',
      'kind',
      'kind',
      'project',
    ])
    // A selection of widgets already in order changes nothing.
    const kinds = form
      .pageWidgets('page-1')
      .filter((entry) => entry.field.name === 'kind')
      .map((entry) => entry.widget.id)
    expect(sortedFormTabOrders(form, { widgetIds: kinds }, 'rows')).toEqual([])
  })
})

describe('the export order (FA33, for FA-c)', () => {
  it('gives each page of an owned form its widgets in Tab order, in page order', () => {
    const document = markupHistory().document
    expect(formExportTabOrder(document)).toEqual([])
    const form: PdfOwnedForm = {
      fields: [
        {
          id: 'f1',
          name: 'a',
          kind: 'checkbox',
          widgets: ['w1', 'w2', 'w3'].map(
            (id, i): PdfFormWidgetRecord => ({
              id,
              pageId: i === 2 ? 'page-1' : 'page-2',
              box: { minX: 0, minY: 0, maxX: 4, maxY: 4 },
              rotation: 0,
              style: { ...DEFAULT_FORM_WIDGET_STYLE },
            }),
          ),
        },
      ],
      tabOrder: { 'page-2': ['w2', 'w1'] },
    }
    document.records.form = form
    expect(formExportTabOrder(document)).toEqual([
      { pageId: 'page-1', widgetIds: ['w3'], tabs: 'S' },
      { pageId: 'page-2', widgetIds: ['w2', 'w1'], tabs: 'S' },
    ])
  })
})
