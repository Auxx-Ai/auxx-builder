import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { runPdfCommand, type PdfHistory } from '../../commands/history'
import { markupHistory } from '../../commands/test-fixtures'
import { pdfCommandRefusal } from '../../inspector'
import { normalizedTabOrder, type PdfFormFieldRecord } from '../../model/owned-form'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { fixedPageText } from '../../tools/text/page-text'
import { pageToStack, stackPages } from '../../view/page-layout'
import type { PdfFormFieldIndex } from '../field-cache'
import {
  testField,
  testFormIndex,
  testOwnedField,
  testOwnedWidget,
  testWidget,
} from '../form-test-fixtures'
import { createPdfEditFormTool, type EditFormState, FORM_SELECT_FIELD } from './edit-form-tool'
import { setFormClipboard } from './form-clipboard'
import {
  fieldPatchCommand,
  formRenameKind,
  queueFormCommand,
  renameCommand,
} from './session-commands'
import {
  FORM_ARRAY_COUNT_FIELD,
  FORM_BAR_REQUIRED_FIELD,
  FORM_CLIPBOARD_FIELD,
  FORM_COMMAND_FIELD,
  FORM_CYCLE_FIELD,
  FORM_GROUPING_FIELD,
  FORM_KIND_FIELD,
  FORM_MODIFY_FIELD,
  FORM_NAMES_FIELD,
  FORM_NUDGE_FIELD,
  FORM_SELECT_ALL_FIELD,
  formCycleValue,
  formNudgeValue,
  formPasteValue,
  formSelectionBarFields,
} from './session-edit'
import { FORM_TURN_MESSAGE } from './widget-edit'
import { documentForm } from '../document-form'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

/** A session over a history holding `fields` as the owned form (or the file's `file`). */
function session(fields: PdfFormFieldRecord[], file: PdfFormFieldIndex | null = null) {
  const history: PdfHistory = markupHistory()
  if (fields.length) {
    const refusal = pdfCommandRefusal(
      runPdfCommand(history, (candidate) => {
        const form = { fields: structuredClone(fields), tabOrder: {} }
        form.tabOrder = normalizedTabOrder(form)
        candidate.records.form = form
      }),
    )
    if (refusal) throw new Error(refusal)
  }
  let n = 0
  const tool = createPdfEditFormTool({
    fileFields: () => file,
    pageText: () => fixedPageText({}),
    document: () => history.document,
    run: (mutation) => {
      if (!history.sessionOpen) history.beginSession()
      return pdfCommandRefusal(runPdfCommand(history, mutation))
    },
    onEnd: (how) => {
      if (how === 'cancel') history.cancelSession()
      else history.acceptSession()
    },
  })
  const context = (): PdfToolContext => ({
    document: history.document,
    stack: stackPages(history.document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `id${++n}`,
  })
  let state: EditFormState = tool.begin(context())
  let error: string | undefined
  const send = (event: PdfToolEvent) => {
    const step = tool.reduce(state, event, context())
    state = step.state
    error = step.error
    return step
  }
  const at = (p: Point2, extra: { shift?: boolean } = {}) => ({
    stack: pageToStack(context().stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
    ...extra,
  })
  const typed = (field: string, value: string | number | boolean | null) =>
    send({ type: 'typed', input: { field, value } })
  const click = (p: Point2, extra: { shift?: boolean } = {}) =>
    send({ type: 'click', pointer: at(p, extra) })
  const drag = (a: Point2, b: Point2, extra: { shift?: boolean } = {}) => {
    send({ type: 'drag-start', pointer: at(a, extra) })
    send({ type: 'drag', pointer: at(b, extra) })
    return send({ type: 'drag-end', pointer: at(b, extra) })
  }
  const form = () => history.document.records.form?.fields ?? []
  const box = (name: string, i = 0) => form().find((f) => f.name === name)?.widgets[i].box
  return {
    history,
    send,
    typed,
    click,
    drag,
    form,
    box,
    state: () => state,
    error: () => error,
    select: (...ids: string[]) => typed(FORM_SELECT_FIELD, ids.join('\n')),
  }
}

const text = (id: string, name: string, box: [number, number, number, number]) =>
  testOwnedField(`f-${id}`, name, 'text', [testOwnedWidget(id, 'page-1', box)])

describe('field boxes as items in Edit form (pdf-form-authoring.md, FA21, FA-e)', () => {
  it('moves the selection by a drag from a selected box, resizes by a grip, selects by marquee', () => {
    const s = session([text('w1', 'qty', [10, 10, 60, 16]), text('w2', 'price', [10, 30, 60, 36])])
    s.click({ x: 20, y: 12 })
    expect(s.state().selection).toEqual(['w1'])
    s.drag({ x: 20, y: 12 }, { x: 30, y: 22 })
    expect(s.box('qty')).toEqual({ minX: 20, minY: 20, maxX: 70, maxY: 26 })
    // The top-right grip of the single selected box.
    s.drag({ x: 70, y: 26 }, { x: 80, y: 28 })
    expect(s.box('qty')).toEqual({ minX: 20, minY: 20, maxX: 80, maxY: 28 })
    // Left to right: boxes inside only.
    s.drag({ x: 5, y: 5 }, { x: 65, y: 40 })
    expect(s.state().selection).toEqual(['w2'])
    // Right to left: boxes touched.
    s.drag({ x: 65, y: 40 }, { x: 5, y: 25 })
    expect(new Set(s.state().selection)).toEqual(new Set(['w1', 'w2']))
  })

  it('selects all boxes of a page, steps with Tab and nudges', () => {
    const s = session([text('w1', 'a', [10, 10, 20, 16]), text('w2', 'b', [10, 30, 20, 36])])
    s.typed(FORM_SELECT_ALL_FIELD, 'page-1')
    expect(s.state().selection).toEqual(['w1', 'w2'])
    s.select('w1')
    s.typed(FORM_CYCLE_FIELD, formCycleValue(1, 'page-1'))
    expect(s.state().selection).toEqual(['w2'])
    s.typed(FORM_CYCLE_FIELD, formCycleValue(1, 'page-1'))
    expect(s.state().selection).toEqual(['w1'])
    s.typed(FORM_NUDGE_FIELD, formNudgeValue({ x: 1, y: -2 }))
    expect(s.box('a')).toEqual({ minX: 11, minY: 8, maxX: 21, maxY: 14 })
  })

  it('copies with numbered names by default and with the same name on request (FA22)', () => {
    const s = session([text('w1', 'qty', [10, 10, 30, 16])])
    s.select('w1')
    s.typed(FORM_MODIFY_FIELD, 'copy')
    expect(s.state().modify?.tool).toBe('copy')
    s.click({ x: 10, y: 10 })
    s.click({ x: 10, y: 20 })
    expect(s.form().map((f) => f.name)).toEqual(['qty', 'qty_1'])
    expect(s.box('qty_1')).toEqual({ minX: 10, minY: 20, maxX: 30, maxY: 26 })
    // Copy keeps placing from the last copy until Escape.
    s.click({ x: 10, y: 30 })
    expect(s.form().map((f) => f.name)).toEqual(['qty', 'qty_1', 'qty_2'])
    s.send({ type: 'escape' })
    s.send({ type: 'escape' })
    expect(s.state().modify).toBeNull()
    s.select('w1')
    s.typed(FORM_NAMES_FIELD, 'same')
    s.typed(FORM_MODIFY_FIELD, 'copy')
    s.click({ x: 10, y: 10 })
    s.click({ x: 50, y: 10 })
    expect(s.form()[0].widgets.map((w) => w.box.minX)).toEqual([10, 50])
  })

  it('arrays boxes with numbered names, and a copied radio button stays in its group', () => {
    const s = session([
      text('w1', 'line_3', [10, 10, 30, 16]),
      testOwnedField('f-r', 'pay', 'radio', [
        testOwnedWidget('r1', 'page-1', [50, 10, 54, 14], { onValue: 'cash' }),
      ]),
    ])
    s.select('w1')
    s.typed(FORM_MODIFY_FIELD, 'array')
    s.typed(FORM_ARRAY_COUNT_FIELD, 3)
    s.click({ x: 10, y: 10 })
    s.click({ x: 10, y: 20 })
    expect(s.form().map((f) => f.name)).toEqual(['line_3', 'pay', 'line_4', 'line_5'])
    s.select('r1')
    s.typed(FORM_MODIFY_FIELD, 'copy')
    s.click({ x: 50, y: 10 })
    s.click({ x: 60, y: 10 })
    const pay = s.form().find((f) => f.name === 'pay')!
    expect(pay.widgets.map((w) => w.onValue)).toEqual(['cash', 'cash_1'])
  })

  it('rotates by quarter turns only, and refuses other angles', () => {
    const s = session([text('w1', 'a', [10, 10, 30, 16])])
    s.select('w1')
    s.typed(FORM_MODIFY_FIELD, 'rotate')
    s.click({ x: 10, y: 10 })
    s.click({ x: 20, y: 10 })
    s.click({ x: 10, y: 20 })
    const widget = s.form()[0].widgets[0]
    expect(widget.rotation).toBe(90)
    expect(widget.box.minX).toBeCloseTo(4)
    expect(widget.box.maxY).toBeCloseTo(30)
    s.typed(FORM_MODIFY_FIELD, 'rotate')
    s.click({ x: 10, y: 10 })
    s.click({ x: 20, y: 10 })
    s.click({ x: 20, y: 20 })
    expect(s.state().error).toBe(FORM_TURN_MESSAGE)
    expect(s.form()[0].widgets[0].rotation).toBe(90)
  })

  it('copies, cuts and pastes at the cursor with numbered names', () => {
    setFormClipboard(null)
    const s = session([text('w1', 'qty', [10, 10, 30, 16])])
    s.select('w1')
    s.typed(FORM_CLIPBOARD_FIELD, 'copy')
    s.typed(FORM_CLIPBOARD_FIELD, formPasteValue('page-1', { x: 100, y: 100 }))
    expect(s.form().map((f) => f.name)).toEqual(['qty', 'qty_1'])
    expect(s.box('qty_1')).toEqual({ minX: 90, minY: 97, maxX: 110, maxY: 103 })
    expect(s.state().selection).toHaveLength(1)
    s.select('w1')
    s.typed(FORM_CLIPBOARD_FIELD, 'cut')
    expect(s.form().map((f) => f.name)).toEqual(['qty_1'])
  })

  it('aligns a box edge onto another box’s edge, and matches properties', () => {
    const a = text('w1', 'a', [10, 10, 30, 16])
    const b = text('w2', 'b', [40, 30, 60, 36])
    b.widgets[0].style = { ...b.widgets[0].style, fillColor: '#ffee00', borderWidth: 2 }
    const s = session([a, b])
    s.typed(FORM_MODIFY_FIELD, 'align')
    s.click({ x: 20, y: 10 }) // the bottom edge of a
    s.click({ x: 50, y: 30.2 }) // near the bottom edge of b
    expect(s.box('b')).toEqual({ minX: 40, minY: 10, maxX: 60, maxY: 16 })
    s.send({ type: 'escape' })
    s.send({ type: 'escape' })
    s.select('w2')
    s.typed(FORM_MODIFY_FIELD, 'match')
    s.click({ x: 20, y: 12 })
    expect(s.form()[0].widgets[0].style).toMatchObject({ fillColor: '#ffee00', borderWidth: 2 })
  })

  it('runs queued commands and the bar’s fields (Kind, Required, Group)', () => {
    const s = session([
      text('w1', 'a', [10, 10, 30, 16]),
      testOwnedField('f-c1', 'c1', 'checkbox', [testOwnedWidget('c1', 'page-1', [50, 10, 54, 14])]),
      testOwnedField('f-c2', 'c2', 'checkbox', [testOwnedWidget('c2', 'page-1', [60, 10, 64, 14])]),
    ])
    s.select('w1')
    let refusal: string | null | undefined
    s.typed(
      FORM_COMMAND_FIELD,
      queueFormCommand({
        build: fieldPatchCommand(['w1'], { tooltip: 'Quantity' }),
        onResult: (r) => {
          refusal = r
        },
      }),
    )
    expect(refusal).toBeNull()
    expect(s.form()[0].tooltip).toBe('Quantity')
    s.typed(FORM_KIND_FIELD, 'date')
    expect(s.form()[0].format).toMatchObject({ kind: 'date' })
    s.typed(FORM_BAR_REQUIRED_FIELD, true)
    expect(s.form()[0].required).toBe(true)
    s.select('c1', 'c2')
    const bar = formSelectionBarFields(s.state(), documentForm(s.history.document, null))
    expect(bar.map((f) => ('field' in f ? f.field : ''))).toContain(FORM_GROUPING_FIELD)
    s.typed(FORM_GROUPING_FIELD, 'group')
    const groups = s.form().filter((f) => f.kind === 'radio')
    expect(groups).toHaveLength(1)
    expect(groups[0].widgets.map((w) => w.id)).toEqual(['c1', 'c2'])
  })

  it('renames to another kind’s name only when converting (FA20)', () => {
    const s = session([
      text('w1', 'a', [10, 10, 30, 16]),
      testOwnedField('f-c', 'agree', 'checkbox', [
        testOwnedWidget('c1', 'page-1', [50, 10, 54, 14]),
      ]),
    ])
    const form = documentForm(s.history.document, null)
    expect(formRenameKind(form, 'w1', 'agree')).toEqual({
      kind: 'convert',
      fromKind: 'text',
      otherKind: 'checkbox',
    })
    expect(renameCommand('w1', 'agree')(form, {})).toHaveProperty('error')
    s.typed(FORM_COMMAND_FIELD, queueFormCommand({ build: renameCommand('w1', 'agree', true) }))
    expect(s.form().map((f) => [f.name, f.kind, f.widgets.length])).toEqual([
      ['agree', 'checkbox', 2],
    ])
  })

  it('adopts the file’s form on the first move and keeps the selection on the new records', () => {
    const file = testFormIndex([testField('project', 'text', [testWidget(0, 0, [10, 10, 60, 16])])])
    const s = session([], file)
    s.click({ x: 20, y: 12 })
    const [fileId] = s.state().selection
    expect(fileId).toMatch(/^file:/)
    s.drag({ x: 20, y: 12 }, { x: 20, y: 22 })
    expect(s.box('project')).toEqual({ minX: 10, minY: 20, maxX: 60, maxY: 26 })
    expect(s.state().selection).toEqual([s.form()[0].widgets[0].id])
    // Copy of a file field after adoption.
    s.typed(FORM_MODIFY_FIELD, 'copy')
    s.click({ x: 10, y: 20 })
    s.click({ x: 10, y: 40 })
    expect(s.form().map((f) => f.name)).toEqual(['project', 'project_1'])
  })
})
