/**
 * The label of any labelled markup: one command over dimensions, takeoff objects, zones and typed
 * plain markups at once, Reset to type, Value only, and the Label field's state over a selection
 * (Mixed, the override dot, the badges every markup offers with samples, the live result).
 */
import { describe, expect, it } from 'vitest'
import { labelFieldResult, labelFieldState, markupLabelText } from '../measure/label-preview'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { PdfHistory, runPdfCommand } from './history'
import {
  hasOwnMarkupLabel,
  resetMarkupsLabelMutation,
  setMarkupsLabelMutation,
  VALUE_ONLY_MESSAGE,
  valueOnlyLabelMutation,
  valueOnlyLabelReason,
} from './label'
import {
  addMarkupTypeMutation,
  editMarkupTypeMutation,
  setMarkupsTypeMutation,
} from './markup-types'
import { markupHistory, testRectangle, testZone } from './test-fixtures'

const SQUARE = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
]

function setup(options: { locked?: boolean; areaLabel?: string } = {}) {
  const doc = structuredClone(markupHistory().document)
  doc.records.calibrations = [
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'cal-1',
    ),
  ]
  const dimension = createMeasurementMarkup(
    doc,
    {
      kind: 'measure-length',
      pageId: 'page-1',
      geometry: { a: { x: 0, y: 0 }, b: { x: 304.8 / 16, y: 0 }, offsetMm: 5 },
      author: 'Ann',
    },
    () => 'd1',
  ) as PdfMeasurementMarkup
  const area = createMeasurementMarkup(
    doc,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [SQUARE] }, author: 'Ann' },
    () => 'a1',
  ) as PdfMeasurementMarkup
  const rectangle = testRectangle('r1')
  const zone = testZone({ id: 'z1', setId: 'levels', name: 'L3', outline: SQUARE })
  doc.records.fields = [
    { id: 'levels', name: 'Level', kind: 'choice', order: 0, choices: [{ id: 'l3', name: 'L3' }] },
  ]
  rectangle.locked = !!options.locked
  doc.records.markups.push(dimension, area, rectangle, zone)
  if (options.areaLabel !== undefined) {
    const type = doc.records.measurementTypes.find((t) => t.id === area.typeId)!
    type.labelText = options.areaLabel
  }
  return new PdfHistory(doc)
}

const committed = (result: { status: string }) => result.status === 'committed'
const steps = (history: PdfHistory) => history.snapshot().past.length

const markup = (history: ReturnType<typeof setup>, id: string): PdfMarkup =>
  history.document.records.markups.find((item) => item.id === id)!

describe('setMarkupsLabelMutation', () => {
  it('writes one label over dimensions, takeoff objects, zones and plain markups in one step', () => {
    const history = setup()
    const ids = ['d1', 'a1', 'r1', 'z1']
    expect(committed(runPdfCommand(history, setMarkupsLabelMutation(ids, 'TYP [subject]')))).toBe(
      true,
    )
    expect(steps(history)).toBe(1)
    for (const id of ids) expect(markup(history, id).labelText).toBe('TYP [subject]')
    // A dimension label without its value keeps the value it was written at (LB4).
    expect((markup(history, 'd1') as PdfMeasurementMarkup).labelReference).toBeDefined()
    expect(committed(runPdfCommand(history, resetMarkupsLabelMutation(ids)))).toBe(true)
    const doc = history.document
    expect(markupLabelText(doc, markup(history, 'd1'))).toBe('[value]')
    expect(markupLabelText(doc, markup(history, 'a1'))).toBe('[q:1]')
    expect(markupLabelText(doc, markup(history, 'z1'))).toBe('[name]')
    expect(markupLabelText(doc, markup(history, 'r1'))).toBe('')
  })

  it('keeps a typed plain markup’s own label over its type, and Reset to type takes the type’s', () => {
    const history = setup()
    let typeId = ''
    runPdfCommand(
      history,
      addMarkupTypeMutation('rectangle', 'Room', undefined, { onAdded: (id) => (typeId = id) }),
    )
    runPdfCommand(history, editMarkupTypeMutation(typeId, { labelText: '[subject]' }))
    runPdfCommand(history, setMarkupsTypeMutation(['r1'], typeId))
    expect(markup(history, 'r1').labelText).toBe('[subject]')
    expect(hasOwnMarkupLabel(history.document, markup(history, 'r1'))).toBe(false)
    runPdfCommand(history, setMarkupsLabelMutation(['r1'], 'Office'))
    expect(markup(history, 'r1').labelText).toBe('Office')
    expect(markup(history, 'r1').ownStyle).toContain('labelText')
    // A type edit leaves the own label.
    runPdfCommand(history, editMarkupTypeMutation(typeId, { labelText: '[author]' }))
    expect(markup(history, 'r1').labelText).toBe('Office')
    runPdfCommand(history, resetMarkupsLabelMutation(['r1']))
    expect(markup(history, 'r1').labelText).toBe('[author]')
    expect(markup(history, 'r1').ownStyle ?? []).not.toContain('labelText')
  })

  it('refuses markups that take no label and locked markups', () => {
    const history = setup({ locked: true })
    expect(committed(runPdfCommand(history, setMarkupsLabelMutation(['r1'], 'x')))).toBe(false)
    expect(steps(history)).toBe(0)
  })
})

describe('Value only (LB26)', () => {
  it('sets dimensions to their value and takeoff objects to their first quantity, one step', () => {
    const history = setup()
    runPdfCommand(history, setMarkupsLabelMutation(['d1', 'a1'], 'Wall [value]'))
    expect(
      committed(runPdfCommand(history, valueOnlyLabelMutation(['d1', 'a1', 'r1', 'z1']))),
    ).toBe(true)
    expect(steps(history)).toBe(2)
    // Equal to the type's: the type's is followed again rather than copied.
    expect(markup(history, 'd1').labelText).toBeUndefined()
    expect(markup(history, 'a1').labelText).toBeUndefined()
    expect(markupLabelText(history.document, markup(history, 'd1'))).toBe('[value]')
    // Plain markups and zones are left as they are.
    expect(markup(history, 'r1').labelText).toBeUndefined()
  })

  it('writes an own label where the type says more, and is refused without a dimension or takeoff', () => {
    const history = setup({ areaLabel: '[name]: [q:1]' })
    runPdfCommand(history, valueOnlyLabelMutation(['a1']))
    expect(markup(history, 'a1').labelText).toBe('[q:1]')
    const refused = runPdfCommand(history, valueOnlyLabelMutation(['r1', 'z1']))
    expect(committed(refused)).toBe(false)
    expect(valueOnlyLabelReason([markup(history, 'r1')])).toBe(VALUE_ONLY_MESSAGE)
    expect(valueOnlyLabelReason([markup(history, 'd1')])).toBeNull()
  })
})

describe('labelFieldState', () => {
  it('shows one label or Mixed, the override dot, and the badges all of them offer', () => {
    const history = setup()
    const doc = history.document
    const one = labelFieldState(doc, [markup(history, 'd1')])!
    expect(one.text).toEqual({ value: '[value]', mixed: false })
    expect(one.own).toEqual({ state: 'none', from: 'type' })
    expect(one.valueOnly).toBe(true)
    const value = one.badges.find((badge) => badge.key === 'value')!
    expect(value.sample).toBe('3′-0″')
    expect(labelFieldResult(doc, [markup(history, 'd1')], 'Wall [value]\nU.N.O.')).toBe(
      'Wall 3′-0″ · U.N.O.',
    )
    runPdfCommand(history, setMarkupsLabelMutation(['d1'], 'EQ'))
    const both = labelFieldState(history.document, [markup(history, 'd1'), markup(history, 'a1')])!
    expect(both.text).toEqual({ value: undefined, mixed: true })
    expect(both.own?.state).toBe('some')
    // A dimension's Value and a takeoff object's Name are not shared: only the common badges.
    expect(both.badges.map((badge) => badge.key)).toEqual(['page'])
    expect(labelFieldState(doc, [markup(history, 'z1')])?.own).toEqual({
      state: 'none',
      from: 'default',
    })
    // An untyped plain markup has nothing to follow: no dot.
    expect(labelFieldState(doc, [markup(history, 'r1')])?.own).toBeNull()
  })
})
