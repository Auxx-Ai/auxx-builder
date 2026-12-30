import { chordsOf } from '../../../shell/actions/keys'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfTextRun } from '../../../integrations/pdf'
import { runPdfCommand, type PdfHistory } from '../../commands/history'
import { markupHistory } from '../../commands/test-fixtures'
import { PDF_ACTION_DEFINITIONS, pdfActionProblems } from '../../app/actions'
import { formSessionChordRoute, PDF_FORM_ACTIONS } from '../../app/form-actions'
import { pdfCommandRefusal } from '../../inspector'
import type { PdfSnapContent } from '../../snap/content'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
  PDF_SPACE_FIELD,
} from '../../tools/common'
import { fixedPageText } from '../../tools/text/page-text'
import type { LineworkIndex } from '../../view/linework-cache'
import { pageToStack, stackPages } from '../../view/page-layout'
import { documentForm } from '../document-form'
import {
  createPdfEditFormTool,
  type EditFormEnv,
  type EditFormState,
  FORM_CHEST_FIELD,
  FORM_DELETE_FIELD,
  FORM_GROUP_FIELD,
  FORM_RENAME_FIELD,
  FORM_REQUIRED_FIELD,
  FORM_TOOL_FIELD,
  formRenameValue,
} from './edit-form-tool'
import { FORM_TOOL_ROWS, formToolOfChord } from './form-tools'
import { testOwnedField, testOwnedWidget } from '../form-test-fixtures'
import { formClipboardHasFields, setFormClipboard, subscribeFormClipboard } from './form-clipboard'
import { cleanLabel, formFieldLabel, nameFromLabel } from './naming'

/** No snapping: points land where the cursor is. */
const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

const textRun = (
  text: string,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): PdfTextRun => ({
  text,
  startMm: { x: minX, y: minY },
  endMm: { x: maxX, y: minY },
  upMm: { x: 0, y: 1 },
  boxMm: { minX, minY, maxX, maxY },
  endsLine: false,
})

/** Linework of page-1 as the snap content gives it: segments `[ax, ay, bx, by]`. */
function linework(
  segments: readonly (readonly [number, number, number, number])[],
): PdfSnapContent {
  const coords = new Float64Array(segments.flat())
  const index = {
    pageIndex: 0,
    linework: { coords },
    visible: new Uint8Array(segments.length).fill(1),
    segmentsInBox: () => segments.map((_, i) => i),
    nearestSegments: () => [],
    nearestLines: () => [],
    visibleArcs: [],
  } as unknown as LineworkIndex
  return { linework: (pageId) => (pageId === 'page-1' ? { status: 'ready', index } : null) }
}

/**
 * A session over a history: the session's commands run on it inside one history session, as the
 * app runs them (`PdfSession.beginEditSession`), and the context follows the document.
 */
function session(
  options: {
    runs?: PdfTextRun[]
    snapContent?: PdfSnapContent
    ports?: Pick<EditFormEnv, 'tableFill' | 'chestTool'>
  } = {},
) {
  const history: PdfHistory = markupHistory()
  let n = 0
  const ended = vi.fn()
  const tool = createPdfEditFormTool({
    fileFields: () => null,
    pageText: () => fixedPageText({ 'page-1': options.runs ?? [] }),
    ...options.ports,
    run: (mutation) => {
      if (!history.sessionOpen) history.beginSession()
      return pdfCommandRefusal(runPdfCommand(history, mutation))
    },
    onEnd: (how) => {
      ended(how)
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
    ...(options.snapContent ? { snapContent: options.snapContent } : {}),
  })
  let state: EditFormState = tool.begin(context())
  const send = (event: PdfToolEvent) => {
    const step = tool.reduce(state, event, context())
    state = step.state
    return step
  }
  const at = (p: Point2, extra: { shift?: boolean; alt?: boolean } = {}) => ({
    stack: pageToStack(context().stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
    ...extra,
  })
  const arm = (value: string) => send({ type: 'typed', input: { field: FORM_TOOL_FIELD, value } })
  const click = (p: Point2, extra: { shift?: boolean; alt?: boolean } = {}) =>
    send({ type: 'click', pointer: at(p, extra) })
  const drag = (a: Point2, b: Point2) => {
    send({ type: 'drag-start', pointer: at(a) })
    send({ type: 'drag', pointer: at(b) })
    return send({ type: 'drag-end', pointer: at(b) })
  }
  const fields = () => history.document.records.form?.fields ?? []
  return { history, send, arm, click, drag, fields, ended, state: () => state }
}

describe('Edit form session (pdf-form-authoring.md, FA-d)', () => {
  it('places a text field at a click with its default size, named from the label on its left', () => {
    const s = session({ runs: [textRun('Applicant name:', 20, 199, 48, 204)] })
    s.arm('text')
    s.click({ x: 50, y: 204 })
    const [field] = s.fields()
    expect(field).toMatchObject({ name: 'applicant_name', kind: 'text', tooltip: 'Applicant name' })
    expect(field.widgets[0].box).toEqual({ minX: 50, minY: 198, maxX: 100, maxY: 204 })
    // The badge opens on the placed box, which is selected.
    expect(s.state().badge).toEqual({ widgetId: field.widgets[0].id })
    expect(s.state().selection).toEqual([field.widgets[0].id])
  })

  it('places a dragged rectangle and numbers names without a label', () => {
    const s = session()
    s.arm('checkbox')
    s.drag({ x: 10, y: 10 }, { x: 15, y: 15 })
    s.drag({ x: 20, y: 10 }, { x: 25, y: 15 })
    expect(s.fields().map((f) => [f.name, f.kind])).toEqual([
      ['Check1', 'checkbox'],
      ['Check2', 'checkbox'],
    ])
    expect(s.fields()[0].widgets[0].box).toEqual({ minX: 10, minY: 10, maxX: 15, maxY: 15 })
  })

  it('fills a closed box of the linework inset, and Space turns the Text tool into a checkbox', () => {
    const square: [number, number, number, number][] = [
      [10, 10, 15, 10],
      [15, 10, 15, 15],
      [15, 15, 10, 15],
      [10, 15, 10, 10],
    ]
    const s = session({ snapContent: linework(square) })
    s.arm('text')
    s.send({
      type: 'move',
      pointer: {
        stack: pageToStack(stackPages(s.history.document.pages, 0).byId.get('page-1')!, {
          x: 12,
          y: 12,
        }),
        mmPerPixel: 0.1,
        snap: FREE,
      },
    })
    expect(s.state().hover?.placement.offersCheckbox).toBe(true)
    s.send({ type: 'typed', input: { field: PDF_SPACE_FIELD, value: true } })
    expect(s.state().tool).toBe('checkbox')
    s.click({ x: 12, y: 12 })
    expect(s.fields()[0]).toMatchObject({ kind: 'checkbox' })
    expect(s.fields()[0].widgets[0].box).toEqual({ minX: 10.5, minY: 10.5, maxX: 14.5, maxY: 14.5 })
  })

  it('gives Date and Number fields their format and takes the bar’s Required', () => {
    const s = session()
    s.arm('date')
    s.send({ type: 'typed', input: { field: FORM_REQUIRED_FIELD, value: true } })
    s.click({ x: 10, y: 100 })
    s.arm('number')
    s.click({ x: 10, y: 50 })
    const [date, number] = s.fields()
    expect(date).toMatchObject({
      name: 'Date1',
      kind: 'text',
      required: true,
      format: { kind: 'date' },
    })
    expect(number).toMatchObject({ name: 'Number1', kind: 'text', format: { kind: 'number' } })
    expect(number.required).toBeUndefined()
  })

  it('places radio buttons into one group until Enter, values from their labels', () => {
    const s = session({
      runs: [
        textRun('Payment', 20, 103, 40, 107),
        textRun('Cash', 26, 98, 36, 102),
        textRun('Card', 46, 98, 56, 102),
      ],
    })
    s.arm('radio')
    s.click({ x: 22, y: 100 })
    s.click({ x: 42, y: 100 })
    expect(s.state().radio).toMatchObject({ name: 'payment', count: 2 })
    s.send({ type: 'enter' })
    expect(s.state().radio).toBeNull()
    s.click({ x: 150, y: 50 })
    expect(s.fields().map((f) => [f.name, f.widgets.map((w) => w.onValue)])).toEqual([
      ['payment', ['Cash', 'Card']],
      ['Group1', ['Choice1']],
    ])
  })

  it('names a radio group from the bar’s Group', () => {
    const s = session()
    s.arm('radio')
    s.send({ type: 'typed', input: { field: FORM_GROUP_FIELD, value: 'size' } })
    s.click({ x: 22, y: 100 })
    s.click({ x: 42, y: 100 })
    expect(s.fields().map((f) => [f.name, f.widgets.map((w) => w.onValue)])).toEqual([
      ['size', ['Choice1', 'Choice2']],
    ])
  })

  it('renames through the badge, joins a same-kind field, refuses another kind', () => {
    const s = session()
    s.arm('text')
    s.click({ x: 10, y: 100 })
    const first = s.fields()[0].widgets[0].id
    s.send({
      type: 'typed',
      input: { field: FORM_RENAME_FIELD, value: formRenameValue(first, 'owner') },
    })
    expect(s.fields().map((f) => f.name)).toEqual(['owner'])
    expect(s.state().badge).toBeNull()
    s.click({ x: 10, y: 50 })
    const second = s.fields()[1].widgets[0].id
    s.send({
      type: 'typed',
      input: { field: FORM_RENAME_FIELD, value: formRenameValue(second, 'owner') },
    })
    expect(s.fields().map((f) => [f.name, f.widgets.length])).toEqual([['owner', 2]])
    s.arm('checkbox')
    s.click({ x: 10, y: 30 })
    const check = s.fields()[1].widgets[0].id
    const step = s.send({
      type: 'typed',
      input: { field: FORM_RENAME_FIELD, value: formRenameValue(check, 'owner') },
    })
    expect(step.error).toBe('"owner" is a field of another kind.')
  })

  it('selects boxes in Select, Shift adds, Delete deletes them', () => {
    const s = session()
    s.arm('text')
    s.click({ x: 10, y: 100 })
    s.click({ x: 10, y: 50 })
    s.arm('select')
    const [a, b] = s.fields().map((f) => f.widgets[0].id)
    s.click({ x: 20, y: 97 })
    expect(s.state().selection).toEqual([a])
    s.click({ x: 20, y: 47 }, { shift: true })
    expect(s.state().selection).toEqual([a, b])
    s.click({ x: 150, y: 250 })
    expect(s.state().selection).toEqual([])
    s.click({ x: 20, y: 47 })
    s.send({ type: 'typed', input: { field: FORM_DELETE_FIELD, value: true } })
    expect(s.fields().map((f) => f.widgets[0].id)).toEqual([a])
  })

  it('Finish keeps the session as one undo step', () => {
    const s = session()
    s.arm('text')
    s.click({ x: 10, y: 100 })
    s.click({ x: 10, y: 50 })
    s.send({ type: 'escape' })
    s.send({ type: 'escape' })
    const step = s.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(s.ended).toHaveBeenCalledWith('finish')
    expect(s.fields()).toHaveLength(2)
    expect(s.history.undo()).not.toBeNull()
    expect(s.history.document.records.form).toBeUndefined()
  })

  it('Escape steps back to Select, then clears the selection, then Cancels everything', () => {
    const s = session()
    s.arm('text')
    s.click({ x: 10, y: 100 })
    s.send({ type: 'escape' }) // the badge
    s.send({ type: 'escape' }) // the tool
    expect(s.state().tool).toBeNull()
    s.send({ type: 'escape' }) // the selection
    expect(s.ended).not.toHaveBeenCalled()
    const step = s.send({ type: 'escape' })
    expect(step.done).toBe(true)
    expect(s.ended).toHaveBeenCalledWith('cancel')
    expect(s.history.document.records.form).toBeUndefined()
    expect(s.history.canUndo).toBe(false)
  })
})

describe('Edit form chords (FA41)', () => {
  it('maps the field chords to their tools and keeps the action table consistent', () => {
    expect(FORM_TOOL_ROWS.map((row) => row.chord)).toEqual([
      'ft',
      'fc',
      'fr',
      'fd',
      'fl',
      'fa',
      'fn',
      'fs',
      'fb',
    ])
    expect(formToolOfChord('fr')).toBe('radio')
    expect(formToolOfChord('zz')).toBeNull()
    const chords = PDF_FORM_ACTIONS.flatMap((action) =>
      chordsOf(action)[0] ? [[action.id, chordsOf(action)[0]]] : [],
    )
    expect(chords).toContainEqual(['edit-form', 'fe'])
    // `FA` outside Edit form is Fill area; `FS` is Filter selection; inside the session both route
    // to their field tools, as `FL`.
    expect(chords).not.toContainEqual(['form-tool-date', 'fa'])
    expect(chords).not.toContainEqual(['form-tool-signature', 'fs'])
    const filterAction = PDF_ACTION_DEFINITIONS.find((action) => action.id === 'filter-selection')
    expect(filterAction && chordsOf(filterAction)).toContain('fs')
    const routedTool = vi.fn()
    formSessionChordRoute(
      'filter-selection',
      'fs',
    )?.({
      form: { tool: routedTool, togglePreview: vi.fn() },
    })
    expect(routedTool).toHaveBeenCalledWith('signature')
    expect(pdfActionProblems(PDF_ACTION_DEFINITIONS)).toEqual([])
  })

  it('arms the chord’s tool inside the session and starts Edit form with it outside', () => {
    const tool = vi.fn()
    const runtime = {
      form: { editForm: vi.fn(), tool, toggleTabOrder: vi.fn(), togglePreview: vi.fn() },
    }
    const action = PDF_FORM_ACTIONS.find((candidate) => chordsOf(candidate).includes('fc'))!
    action.run(runtime as never)
    expect(tool).toHaveBeenCalledWith('checkbox')
  })

  it('reads documentForm of the placed fields in Tab order', () => {
    const s = session()
    s.arm('text')
    s.click({ x: 10, y: 100 })
    s.click({ x: 10, y: 50 })
    const form = documentForm(s.history.document, null)
    expect(form.pageWidgets('page-1').map(({ field }) => field.name)).toEqual(['Text1', 'Text2'])
  })
})

describe('Edit form with Detect, Table fill and the Tool Chest (integration)', () => {
  it('asks the app for Table fill on Alt-click with a field tool armed', () => {
    const tableFill = vi.fn()
    const s = session({ ports: { tableFill } })
    s.arm('text')
    s.click({ x: 40, y: 50 }, { alt: true })
    expect(tableFill).toHaveBeenCalledWith('page-1', { x: 40, y: 50 })
    expect(s.fields()).toEqual([])
  })

  it('places and draws an armed Tool Chest form fields tool', () => {
    const place = vi.fn((_pageId: string, _center: Point2) => () => {})
    const draw = vi.fn((_pageId: string, _box: unknown, _name?: string) => () => {})
    let use: 'place' | 'draw' = 'place'
    const s = session({ ports: { chestTool: () => ({ use, place, draw }) } })
    s.arm('select')
    s.send({
      type: 'typed',
      input: { field: FORM_CHEST_FIELD, value: JSON.stringify({ name: 'Qty', use: 'place' }) },
    })
    expect(s.state().chest).toEqual({ name: 'Qty', use: 'place' })
    s.click({ x: 40, y: 50 })
    expect(place).toHaveBeenCalledWith('page-1', { x: 40, y: 50 })
    use = 'draw'
    s.arm('text')
    expect(s.state().chest).toBeNull()
    s.send({
      type: 'typed',
      input: { field: FORM_CHEST_FIELD, value: JSON.stringify({ name: 'Qty', use: 'draw' }) },
    })
    s.drag({ x: 20, y: 20 }, { x: 60, y: 28 })
    expect(draw).toHaveBeenCalledTimes(1)
    expect(draw.mock.calls[0][0]).toBe('page-1')
    expect(s.fields()).toEqual([])
  })
})

describe('form-clipboard', () => {
  const content = () => {
    const widget = testOwnedWidget('w1', 'page-1')
    return {
      pageId: 'page-1',
      entries: [{ field: testOwnedField('f1', 'qty', 'text', [widget]), widget }],
    }
  }

  describe('subscribeFormClipboard', () => {
    afterEach(() => setFormClipboard(null))

    it('notifies on each write and clear, with the new value readable', () => {
      const seen: boolean[] = []
      const stop = subscribeFormClipboard(() => seen.push(formClipboardHasFields()))
      setFormClipboard(content())
      setFormClipboard(null)
      stop()
      expect(seen).toEqual([true, false])
    })

    it('stops notifying after the unsubscribe', () => {
      const listener = vi.fn()
      const stop = subscribeFormClipboard(listener)
      stop()
      setFormClipboard(content())
      expect(listener).not.toHaveBeenCalled()
    })
  })
})

describe('naming', () => {
  /** A text run with its box in page mm. */
  const textRun = (
    text: string,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  ): PdfTextRun => ({
    text,
    startMm: { x: minX, y: minY },
    endMm: { x: maxX, y: minY },
    upMm: { x: 0, y: 1 },
    boxMm: { minX, minY, maxX, maxY },
    endsLine: false,
  })

  /**
   * What placing adds to Detect's label finder and name maker (`label-names.test.ts` covers those):
   * its own label cleaning and a checkbox's label looked for on its right first.
   */
  describe('names from label text (pdf-form-authoring.md, FA7, FA24)', () => {
    it('cleans a label and turns it into a name', () => {
      expect(cleanLabel('Applicant name:')).toBe('Applicant name')
      expect(cleanLabel('3. Date of birth ____')).toBe('Date of birth')
      expect(cleanLabel('(a) Phone')).toBe('Phone')
      expect(nameFromLabel('Applicant name:')).toBe('applicant_name')
      expect(nameFromLabel('E-mail / Fax')).toBe('e_mail_fax')
      expect(nameFromLabel('___')).toBeNull()
    })

    it('reads a checkbox label on its right first', () => {
      const check = { minX: 20, minY: 100, maxX: 24, maxY: 104 }
      const runs = [textRun('Left', 5, 100, 15, 104), textRun('I agree', 26, 100, 40, 104)]
      expect(formFieldLabel(check, runs, { mark: true })).toBe('I agree')
      expect(formFieldLabel(check, runs)).toBe('Left')
    })
  })
})
