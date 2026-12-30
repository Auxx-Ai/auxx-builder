/**
 * Finish of Edit sketch when its markup went by a route that skips the selection: the edits are put
 * back with it as one undo step, or, with its page gone, the session waits. Driven with the real
 * commands on a real history, as the host commits a step.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import { SIDE_SLOPE_FIELD_ID } from '../../../project-records/fixed-fields'
import { type PdfHistory, runPdfCommand } from '../../commands/history'
import { addLayerMutation, deleteLayersMutation } from '../../commands/layers'
import { deleteMarkupsMutation } from '../../commands/markups'
import { deletePagesMutation } from '../../commands/pages'
import { addConditionMutation, deleteConditionMutation } from '../../commands/takeoff'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import { DEFAULT_MARKUP_LAYER_ID, type PdfMarkup } from '../../model/markup'
import type { PdfMeasureAreaGeometry } from '../../model/measurement'
import {
  commitMarkupEdits,
  commitToolMutation,
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../../tools/common'
import { MEASURE_TYPE_FIELD } from '../../tools/measure/chain'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  createPdfEditSketchTool,
  editSketchPageGone,
  editSketchStatusRow,
  type EditSketchState,
  SKETCH_DELETED_CANCEL_MESSAGE,
  SKETCH_DELETED_UNEDITED_MESSAGE,
  SKETCH_PAGE_GONE_LEFT_MESSAGE,
  SKETCH_PAGE_GONE_MESSAGE,
} from './edit-sketch-tool'
import {
  pdfSketchSelectedSegments,
  SKETCH_EDGE_POINTS_FIELD,
  SKETCH_EDGE_SIDE_SLOPE_FIELD,
  SKETCH_EDGE_VARIES_FIELD,
  sketchEdgesInput,
} from './sketch-session'

const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]
const DRAGGED = { x: 130, y: 120 }
const FREE = { ...DEFAULT_SNAP_SETTINGS, master: false }

const ok = (result: { status: string }) => expect(result.status).toBe('committed')

/** A saved area on page 1, its session open: what the host would do with each step. */
function session(prepare?: (history: PdfHistory, area: PdfMarkup) => PdfMarkup) {
  const history = markupHistory()
  const drawn = createMeasurementMarkup(
    history.document,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [room] }, author: 'Ann' },
    () => 'a1',
  ) as PdfMarkup
  const area = prepare?.(history, drawn) ?? drawn
  ok(runPdfCommand(history, (candidate) => void candidate.records.markups.push(area)))
  const stack = () => stackPages(history.document.pages, 0)
  const firstStack = stack()
  let n = 0
  const context = (): PdfToolContext => ({
    document: history.document,
    stack: stack(),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  })
  const given: (readonly string[])[] = []
  const tool = createPdfEditSketchTool(area.id, {
    detectMemory: null,
    detect: null,
    follow: null,
    onSelectionAfter: (ids) => given.push(ids),
  })
  let state = tool.begin(context())
  const refusals: string[] = []
  const send = (event: PdfToolEvent): PdfToolStep<EditSketchState> => {
    const step = tool.reduce(state, event, context())
    state = step.state
    const env = { history: () => history } as never
    const results = [
      ...(step.edits?.length ? [commitMarkupEdits(env, step.edits)] : []),
      ...(step.mutation ? [commitToolMutation(env, step.mutation)] : []),
    ]
    for (const result of results) if (result.status === 'refused') refusals.push(result.message)
    return step
  }
  const pointer = (p: { x: number; y: number }) => ({
    stack: pageToStack(firstStack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
  })
  const drag = () => {
    send({ type: 'drag-start', pointer: pointer({ x: 110, y: 110 }) })
    send({ type: 'drag', pointer: pointer(DRAGGED) })
    send({ type: 'drag-end', pointer: pointer(DRAGGED) })
  }
  const markup = () => history.document.records.markups.find((item) => item.id === area.id)
  const edited = () => (markup()?.geometry as PdfMeasureAreaGeometry | undefined)?.loops[0]
  return {
    history,
    given,
    pointer,
    send,
    drag,
    markup,
    edited,
    refusals,
    tool,
    context,
    state: () => state,
  }
}

const removeMarkup = (history: PdfHistory) =>
  ok(runPdfCommand(history, deleteMarkupsMutation(['a1'])))

/** Adds a condition of the area's kind; its id. */
function addSlab(history: PdfHistory, name = 'Slab'): string {
  let id = ''
  ok(
    runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-area', name, folderId: null },
        { onAdded: (added: string) => (id = added) },
      ),
    ),
  )
  return id
}

describe('Finish of Edit sketch with its markup gone', () => {
  it('puts it back with the edits, as one undo step, and says so', () => {
    const run = session()
    run.drag()
    removeMarkup(run.history)
    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(run.refusals).toEqual([])
    expect(run.edited()).toContainEqual(DRAGGED)
    expect(step.notice).toMatch(/put back with your edits/)
    // One step: Undo takes it away again, and the deletion stands.
    expect(run.history.undo()).toBeTruthy()
    expect(run.markup()).toBeUndefined()
    expect(run.history.redo()).toBeTruthy()
    expect(run.edited()).toContainEqual(DRAGGED)
  })

  it('a deleted condition: the markup comes back on the kind’s fallback, named', () => {
    let slab = ''
    const run = session((history, area) => {
      slab = addSlab(history)
      return { ...area, typeId: slab } as PdfMarkup
    })
    run.drag()
    ok(runPdfCommand(run.history, deleteConditionMutation(slab, true)))
    expect(run.markup()).toBeUndefined()
    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(run.refusals).toEqual([])
    expect(run.edited()).toContainEqual(DRAGGED)
    const typeId = (run.markup() as { typeId: string }).typeId
    expect(typeId).toBe('default-measure-area')
    expect(step.notice).toMatch(/put back with your edits, on the condition “.+”/)
    expect(run.history.document.records.measurementTypes.some((t) => t.id === slab)).toBe(false)
  })

  it('takes a condition picked on the bar, when it is still there', () => {
    let other = ''
    const run = session((history, area) => {
      other = addSlab(history, 'Other')
      return area
    })
    run.send({ type: 'typed', input: { field: MEASURE_TYPE_FIELD, value: other } })
    removeMarkup(run.history)
    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect((run.markup() as { typeId: string }).typeId).toBe(other)
    expect(step.notice).not.toMatch(/on the condition/)
  })

  it('a condition picked on the bar and deleted since: the edits are kept on the markup’s own', () => {
    let picked = ''
    const run = session((history, area) => {
      picked = addSlab(history, 'Picked')
      return area
    })
    run.drag()
    run.send({ type: 'typed', input: { field: MEASURE_TYPE_FIELD, value: picked } })
    ok(runPdfCommand(run.history, deleteConditionMutation(picked)))
    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(run.refusals).toEqual([])
    expect(run.edited()).toContainEqual(DRAGGED)
    expect((run.markup() as { typeId: string }).typeId).toBe('default-measure-area')
    expect(step.notice).toMatch(/The condition picked for this markup was deleted/)
  })

  it('a layer deleted after the markup went: it comes back on the default layer', () => {
    let layer = ''
    const run = session((history, area) => {
      ok(runPdfCommand(history, addLayerMutation('Notes', { onAdded: (id) => (layer = id) })))
      return { ...area, layerId: layer }
    })
    run.drag()
    removeMarkup(run.history)
    ok(runPdfCommand(run.history, deleteLayersMutation([layer])))
    expect(run.send({ type: 'enter' }).done).toBe(true)
    expect(run.refusals).toEqual([])
    expect(run.markup()?.layerId).toBe(DEFAULT_MARKUP_LAYER_ID)
    expect(run.edited()).toContainEqual(DRAGGED)
  })

  it('deleting its layer does not remove it: Finish writes as usual, with no notice', () => {
    let layer = ''
    const run = session((history, area) => {
      ok(runPdfCommand(history, addLayerMutation('Notes', { onAdded: (id) => (layer = id) })))
      return { ...area, layerId: layer }
    })
    run.drag()
    ok(runPdfCommand(run.history, deleteLayersMutation([layer])))
    expect(run.markup()?.layerId).toBe(DEFAULT_MARKUP_LAYER_ID)
    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.notice).toBeUndefined()
    expect(run.edited()).toContainEqual(DRAGGED)
  })

  it('returns to the area it put back, with the Inspector’s values on the edge as it now stands', () => {
    const run = session((history, area) => {
      ok(
        runPdfCommand(history, (candidate) => {
          candidate.records.fields = [
            ...(candidate.records.fields ?? []),
            { id: 'depth', name: 'Depth', kind: 'length', order: 0 } as never,
          ]
        }),
      )
      return area
    })
    // The edge that meets the corner `drag` moves: its values must follow that corner.
    run.send({ type: 'click', pointer: run.pointer({ x: 110, y: 60 }) })
    const refs = pdfSketchSelectedSegments(run.state().sketch!)
    expect(refs).toHaveLength(1)
    const typed = (field: string, value: unknown) =>
      run.send({ type: 'typed', input: { field, value: value as never } })
    typed(SKETCH_EDGE_SIDE_SLOPE_FIELD, sketchEdgesInput(refs, 2))
    typed(SKETCH_EDGE_VARIES_FIELD, 'depth')
    typed(
      SKETCH_EDGE_POINTS_FIELD,
      sketchEdgesInput(refs, { fieldId: 'depth', end: 'both', value: 300 }),
    )
    run.drag()
    removeMarkup(run.history)

    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.notice).toMatch(/put back with your edits/)
    expect(run.given).toEqual([['a1']])
    const moved = run.edited()?.find((v) => v.x === DRAGGED.x && v.y === DRAGGED.y)
    expect(moved?.varying?.depth).toBe(300)
    expect(run.edited()?.filter((v) => v.fields?.[SIDE_SLOPE_FIELD_ID] === 2)).toHaveLength(1)
    expect(
      run.history.document.records.fields?.some((field) => field.id === SIDE_SLOPE_FIELD_ID),
    ).toBe(true)
    // One step, the field with it.
    expect(run.history.undo()).toBeTruthy()
    expect(run.markup()).toBeUndefined()
  })

  it('Cancel with the markup gone has nothing to return to', () => {
    const run = session()
    run.drag()
    removeMarkup(run.history)
    expect(run.send({ type: 'cancel' }).done).toBe(true)
    expect(run.given).toEqual([])
  })

  it('with no edits the deletion stands, and that is said', () => {
    const run = session()
    removeMarkup(run.history)
    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.mutation).toBeUndefined()
    expect(step.notice).toBe(SKETCH_DELETED_UNEDITED_MESSAGE)
    expect(run.markup()).toBeUndefined()
    expect(run.given).toEqual([])
  })

  it('a present markup finishes as ever: a plain edit and no notice', () => {
    const run = session()
    run.drag()
    const step = run.send({ type: 'enter' })
    expect(step.edits).toHaveLength(1)
    expect(step.mutation).toBeUndefined()
    expect(step.notice).toBeUndefined()
  })
})

describe('Finish of Edit sketch with its page gone', () => {
  const pageGone = () => {
    const run = session()
    run.drag()
    ok(runPdfCommand(run.history, deletePagesMutation(['page-1'])))
    return run
  }

  it('waits, saying why, with the work and the document as they are', () => {
    const run = pageGone()
    const before = structuredClone(run.history.document)
    const step = run.send({ type: 'enter' })
    expect(step.done).toBeFalsy()
    expect(step.error).toBe(SKETCH_PAGE_GONE_MESSAGE)
    expect(step.mutation).toBeUndefined()
    expect(step.edits).toBeUndefined()
    expect(run.history.document).toEqual(before)
    expect(run.state().sketch).not.toBeNull()
  })

  it('the bar says it and Finish is disabled, and the session draws and takes events', () => {
    const run = pageGone()
    expect(editSketchPageGone(run.state(), run.history.document)).toBe(true)
    const row = editSketchStatusRow(run.state(), run.history.document)
    expect(row.error).toBe(SKETCH_PAGE_GONE_MESSAGE)
    expect(row.accept?.disabledReason).toBe(SKETCH_PAGE_GONE_MESSAGE)
    expect(() => run.tool.preview(run.state(), run.context())).not.toThrow()
    expect(() => run.drag()).not.toThrow()
  })

  it('Undo of the delete brings the page and the markup back, and Finish then writes', () => {
    const run = pageGone()
    run.send({ type: 'enter' })
    expect(run.history.undo()).toBeTruthy()
    expect(editSketchPageGone(run.state(), run.history.document)).toBe(false)
    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.notice).toBeUndefined()
    expect(run.refusals).toEqual([])
    expect(run.edited()).toContainEqual(DRAGGED)
  })

  it('leaving for another tool cannot wait: it ends and says what was not kept', () => {
    const run = pageGone()
    const step = run.send({ type: 'finish' })
    expect(step.done).toBe(true)
    expect(step.error).toBe(SKETCH_PAGE_GONE_LEFT_MESSAGE)
    expect(step.mutation).toBeUndefined()
  })

  it('with no edits it ends as any deletion with nothing to keep', () => {
    const run = session()
    ok(runPdfCommand(run.history, deletePagesMutation(['page-1'])))
    const step = run.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.notice).toBe(SKETCH_DELETED_UNEDITED_MESSAGE)
  })
})

describe('Cancel of Edit sketch', () => {
  it.each([
    ['Cancel', { type: 'cancel' }],
    ['Esc', { type: 'escape' }],
  ] as const)('%s with the markup gone leaves it gone and says so', (_name, event) => {
    const run = session()
    removeMarkup(run.history)
    const step = run.send(event)
    expect(step.done).toBe(true)
    expect(step.notice).toBe(SKETCH_DELETED_CANCEL_MESSAGE)
    expect(step.mutation).toBeUndefined()
    expect(run.markup()).toBeUndefined()
  })

  it('with the markup there says nothing', () => {
    const run = session()
    expect(run.send({ type: 'cancel' }).notice).toBeUndefined()
  })

  it('with edits and the markup gone leaves it gone', () => {
    const run = session()
    run.drag()
    removeMarkup(run.history)
    const step = run.send({ type: 'cancel' })
    expect(step.done).toBe(true)
    expect(step.notice).toBe(SKETCH_DELETED_CANCEL_MESSAGE)
    expect(run.markup()).toBeUndefined()
  })
})

// Escape accepts a changed session through Finish, so it keeps the edits as Finish does, where
// Cancel leaves the deletion standing.
describe('Escape of Edit sketch with edits and its markup gone', () => {
  /** Escape until the session has nothing left to step back: a drag leaves its selection first. */
  const escapeToEnd = (run: ReturnType<typeof session>) => {
    let step = run.send({ type: 'escape' })
    for (let n = 0; n < 3 && !step.done && !step.error; n++) step = run.send({ type: 'escape' })
    return step
  }

  it('puts it back with the edits and says so, as Finish', () => {
    const run = session()
    run.drag()
    removeMarkup(run.history)
    const step = escapeToEnd(run)
    expect(step.done).toBe(true)
    expect(step.notice).toMatch(/put back with your edits/)
    expect(run.edited()).toContainEqual(DRAGGED)
  })

  it('its page gone: waits with the reason, discarding nothing, and Undo lets it save', () => {
    const run = session()
    run.drag()
    ok(runPdfCommand(run.history, deletePagesMutation(['page-1'])))
    const step = escapeToEnd(run)
    expect(step.done).toBeFalsy()
    expect(step.error).toBe(SKETCH_PAGE_GONE_MESSAGE)
    expect(run.state().sketch).not.toBeNull()

    expect(run.history.undo()).toBeTruthy()
    expect(escapeToEnd(run).done).toBe(true)
    expect(run.edited()).toContainEqual(DRAGGED)
  })
})
