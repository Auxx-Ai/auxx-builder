import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../../editor/snap/settings'
import type { Point2 } from '../../../../geometry/vec2'
import { runPdfCommand } from '../../../commands/history'
import { markupHistory } from '../../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../../model/factory'
import type { PdfMarkup } from '../../../model/markup'
import { pageToStack, stackPages } from '../../../view/page-layout'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../../common'
import { memoryMeasureTypeMemory } from '../chain/measure-tool-common'
import type { CountState } from './count-tool'
import {
  CONTINUED_FLOOR_MESSAGE,
  countGripEdit,
  countGrips,
  countStatusRow,
  createPdfCountTool,
  deleteCountPointsMutation,
} from './index'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

function count(points: Point2[], id: string): PdfMarkup {
  return createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-count', pageId: 'page-1', geometry: { points }, author: 'Ann' },
    () => id,
  ) as PdfMarkup
}

function setup(markups: PdfMarkup[] = []) {
  const history = markupHistory(markups)
  const document = history.document
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `c${++n}`,
  }
  const click = (p: Point2, shift = false): PdfToolEvent => ({
    type: 'click',
    pointer: {
      stack: pageToStack(context.stack.byId.get('page-1')!, p),
      mmPerPixel: 0.1,
      snap: FREE,
      ...(shift ? { shift: true } : {}),
    },
  })
  return { history, context, click }
}

function run(events: PdfToolEvent[], context: PdfToolContext, continueId?: string) {
  const tool = createPdfCountTool({
    memory: memoryMeasureTypeMemory(),
    ...(continueId ? { continueId } : {}),
  })
  let state: CountState = tool.begin(context)
  const steps: PdfToolStep<CountState>[] = []
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    steps.push(step)
    state = step.state
  }
  return {
    state,
    steps,
    tool,
    commits: steps.flatMap((s) => s.commit ?? []),
    edits: steps.flatMap((s) => s.edits ?? []),
    done: steps.some((s) => s.done),
  }
}

describe('Count tool', () => {
  it('adds every click to one count; Enter finishes it as one markup', () => {
    const { context, click } = setup()
    const { commits, state, steps } = run(
      [click({ x: 10, y: 10 }), click({ x: 20, y: 10 }), click({ x: 30, y: 10 })],
      context,
    )
    expect(commits).toHaveLength(0)
    expect(countStatusRow(state, context.document).prompt).toMatch(/^3 points/)
    const finished = run(
      [click({ x: 10, y: 10 }), click({ x: 20, y: 10 }), { type: 'enter' }],
      context,
    )
    expect(finished.commits).toHaveLength(1)
    expect(finished.commits[0]).toMatchObject({
      kind: 'measure-count',
      geometry: {
        points: [
          { x: 10, y: 10 },
          { x: 20, y: 10 },
        ],
      },
      measurement: { typeId: 'default-measure-count' },
    })
    void steps
  })

  it('Escape finishes, then ends the tool when nothing is placed', () => {
    const { context, click } = setup()
    const { commits, done } = run(
      [click({ x: 10, y: 10 }), { type: 'escape' }, { type: 'escape' }],
      context,
    )
    expect(commits).toHaveLength(1)
    expect(done).toBe(true)
  })

  it('Shift-click starts a new count; the running one is committed', () => {
    const { context, click } = setup()
    const { commits, state } = run(
      [
        click({ x: 10, y: 10 }),
        click({ x: 20, y: 10 }),
        click({ x: 50, y: 50 }, true),
        { type: 'enter' },
      ],
      context,
    )
    expect(commits.map((c) => (c.geometry as { points: Point2[] }).points.length)).toEqual([2, 1])
    expect(state.points).toHaveLength(0)
  })

  it('a click on an existing count of the type continues it as one edit', () => {
    const existing = count([{ x: 100, y: 100 }], 'k1')
    const { context, click } = setup([existing])
    const { commits, edits } = run(
      [click({ x: 100.2, y: 100 }), click({ x: 110, y: 100 }), { type: 'enter' }],
      context,
    )
    expect(commits).toHaveLength(0)
    expect(edits).toEqual([
      {
        id: 'k1',
        geometry: {
          points: [
            { x: 100, y: 100 },
            { x: 110, y: 100 },
          ],
        },
      },
    ])
  })

  it('a count of another type is not continued', () => {
    const existing = count([{ x: 100, y: 100 }], 'k1')
    ;(existing as PdfMarkup & { typeId: string }).typeId = 'other'
    const { context, click } = setup()
    context.document.records.measurementTypes.push({
      ...structuredClone(
        context.document.records.measurementTypes.find((t) => t.kind === 'measure-count')!,
      ),
      id: 'other',
      name: 'Other',
    })
    context.document.records.markups.push(existing)
    const { commits, edits } = run([click({ x: 100, y: 100 }), { type: 'enter' }], context)
    expect(edits).toHaveLength(0)
    expect(commits).toHaveLength(1)
  })

  it('continues a selected count from the start (continueId)', () => {
    const existing = count([{ x: 100, y: 100 }], 'k1')
    const { context, click } = setup([existing])
    const { edits } = run([click({ x: 5, y: 5 }), { type: 'enter' }], context, 'k1')
    expect(edits[0].geometry).toEqual({
      points: [
        { x: 100, y: 100 },
        { x: 5, y: 5 },
      ],
    })
  })

  it('continues a count keeping its item groups, a new point on the count’s values (CNT-2)', () => {
    const existing = count([{ x: 100, y: 100 }], 'k3') as Extract<
      PdfMarkup,
      { kind: 'measure-count' }
    >
    const itemGroups = [{ id: 'g', quantities: { heightMm: 4000 } }]
    existing.geometry.itemGroupIds = ['g']
    existing.geometry.itemGroups = itemGroups
    const { context, click } = setup([existing])
    const { edits } = run([click({ x: 5, y: 5 }), { type: 'enter' }], context, 'k3')
    expect(edits[0].geometry).toMatchObject({ itemGroupIds: ['g', ''], itemGroups })
  })

  it('continues a count keeping its rotations and marks aligned (SZC-2)', () => {
    const existing = count([{ x: 100, y: 100 }], 'k2') as Extract<
      PdfMarkup,
      { kind: 'measure-count' }
    >
    existing.geometry.rotations = [0.5]
    existing.geometry.marks = ['C1']
    const { context, click } = setup([existing])
    const { edits } = run([click({ x: 5, y: 5 }), { type: 'enter' }], context, 'k2')
    expect(edits[0].geometry).toEqual({
      points: [
        { x: 100, y: 100 },
        { x: 5, y: 5 },
      ],
      rotations: [0.5, 0],
      marks: ['C1', ''],
    })
  })

  it('sets the symbol for the run as an own value', () => {
    const { context, click } = setup()
    const { commits } = run(
      [
        { type: 'typed', input: { field: 'measure.countSymbol', value: 'diamond' } },
        click({ x: 10, y: 10 }),
        { type: 'enter' },
      ],
      context,
    )
    expect(commits[0].measurement?.overrides).toEqual({ countSymbol: 'diamond' })
  })
})

describe('Count tool: step back, step forward and double-click (DSB-3)', () => {
  const back: PdfToolEvent = { type: 'step-back' }
  const forward: PdfToolEvent = { type: 'step-forward' }
  const aligned = (state: CountState) =>
    expect([state.rotations.length, state.marks.length]).toEqual([
      state.points.length,
      state.points.length,
    ])

  it('takes no step with nothing placed, so Undo reaches the document', () => {
    const { context } = setup()
    const { state, tool } = run([back, forward], context)
    expect(tool.steps!(state)).toEqual({ back: false, forward: false })
    expect(state.points).toHaveLength(0)
  })

  it('removes the last point and puts it back, the three arrays aligned', () => {
    const { context, click } = setup()
    const placed = [click({ x: 10, y: 10 }), click({ x: 20, y: 10 }), click({ x: 30, y: 10 })]
    const removed = run([...placed, back], context)
    expect(removed.state.points).toEqual([
      { x: 10, y: 10 },
      { x: 20, y: 10 },
    ])
    aligned(removed.state)
    expect(removed.tool.steps!(removed.state)).toEqual({ back: true, forward: true })
    expect(countStatusRow(removed.state, context.document).prompt).toBe(
      '2 points. Click to add a point; Enter or double-click finishes; Backspace removes the last point; ⇧ click starts a new count.',
    )
    const restored = run([...placed, back, back, forward, forward], context)
    expect(restored.state.points).toEqual(run(placed, context).state.points)
    aligned(restored.state)
    expect(restored.tool.steps!(restored.state)).toEqual({ back: true, forward: false })
    expect(run([...placed, back, { type: 'enter' }], context).commits[0].geometry).toEqual({
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
      ],
    })
  })

  it('forgets the removed points at the next placed point and at the end of the run', () => {
    const { context, click } = setup()
    const placed = [click({ x: 10, y: 10 }), click({ x: 20, y: 10 }), back]
    const next = run([...placed, click({ x: 40, y: 40 }), forward], context)
    expect(next.state.points).toEqual([
      { x: 10, y: 10 },
      { x: 40, y: 40 },
    ])
    expect(next.tool.steps!(next.state).forward).toBe(false)
    const ended = run([...placed, { type: 'enter' }, forward], context)
    expect(ended.state.points).toHaveLength(0)
    expect(ended.tool.steps!(ended.state)).toEqual({ back: false, forward: false })
  })

  it('removing the only point empties the run and frees the page; the tool stays armed', () => {
    const { context, click } = setup()
    const { state, tool, done, commits } = run([click({ x: 10, y: 10 }), back], context)
    expect(done).toBe(false)
    expect(state.points).toHaveLength(0)
    expect(state.pageId).toBeNull()
    expect(tool.busy!(state)).toBe(false)
    expect(tool.steps!(state)).toEqual({ back: false, forward: true })
    // Nothing is saved from an emptied run; Redo brings the point back on its page.
    expect(tool.reduce(state, { type: 'enter' }, context).commit).toBeUndefined()
    const again = tool.reduce(state, forward, context).state
    expect(again.pageId).toBe('page-1')
    expect(again.points).toEqual([{ x: 10, y: 10 }])
    expect(commits).toHaveLength(0)
  })

  it('stops at the points a continued count had, with a message', () => {
    const existing = count([{ x: 100, y: 100 }], 'k3') as Extract<
      PdfMarkup,
      { kind: 'measure-count' }
    >
    existing.geometry.rotations = [0.5]
    existing.geometry.marks = ['C1']
    const { context, click } = setup([existing])
    const { state, steps, tool } = run([click({ x: 5, y: 5 }), back, back], context, 'k3')
    expect(state.points).toEqual([{ x: 100, y: 100 }])
    expect(state.rotations).toEqual([0.5])
    expect(state.marks).toEqual(['C1'])
    expect(state.pageId).toBe('page-1')
    expect(steps[1].error).toBeUndefined()
    expect(steps[2].error).toBe(CONTINUED_FLOOR_MESSAGE)
    expect(countStatusRow(state, context.document).error).toBe(CONTINUED_FLOOR_MESSAGE)
    expect(countStatusRow(state, context.document).prompt).not.toMatch(/Backspace/)
    // The run still takes the step (the message), and Redo returns the point of this run.
    expect(tool.steps!(state)).toEqual({ back: true, forward: true })
    const restored = tool.reduce(state, forward, context)
    expect(tool.reduce(restored.state, { type: 'enter' }, context).edits?.[0].geometry).toEqual({
      points: [
        { x: 100, y: 100 },
        { x: 5, y: 5 },
      ],
      rotations: [0.5, 0],
      marks: ['C1', ''],
    })
    // Stepped back to its own points, the count is left as it was.
    expect(tool.reduce(state, { type: 'enter' }, context).edits).toBeUndefined()
  })

  it('steps back within a count started by Shift-click, the one before already saved', () => {
    const { context, click } = setup()
    const { state, commits } = run(
      [click({ x: 10, y: 10 }), click({ x: 50, y: 50 }, true), back, back],
      context,
    )
    expect(commits).toHaveLength(1)
    expect(state.points).toHaveLength(0)
    expect(state.pageId).toBeNull()
  })

  it('the second press of a double-click adds no point and the double-click finishes', () => {
    const { context, click } = setup()
    const second: PdfToolEvent = {
      type: 'click',
      pointer: (click({ x: 20, y: 10 }) as Extract<PdfToolEvent, { type: 'click' }>).pointer,
      detail: 2,
      presses: 2,
    }
    const events = [click({ x: 10, y: 10 }), click({ x: 20, y: 10 }), second]
    const pressed = run(events, context)
    expect(pressed.state.points).toHaveLength(2)
    expect(pressed.commits).toHaveLength(0)
    const finished = run([...events, { type: 'double-click' }], context)
    const entered = run([...events.slice(0, 2), { type: 'enter' }], context)
    expect(finished.commits).toEqual(entered.commits)
    expect(finished.commits[0].geometry).toEqual({
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
      ],
    })
    expect(finished.state.points).toHaveLength(0)
    expect(finished.done).toBe(false)
  })
})

describe('count points', () => {
  it('has one grip per point and moves that point', () => {
    const markup = count(
      [
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ],
      'k1',
    )
    expect(countGrips(markup).map((g) => g.key)).toEqual(['point-0', 'point-1'])
    expect(countGripEdit(markup, 'point-1', { x: 5, y: 5 })).toEqual({
      points: [
        { x: 1, y: 1 },
        { x: 5, y: 5 },
      ],
    })
    expect(countGripEdit(markup, 'point-7', { x: 5, y: 5 })).toBeNull()
  })

  it('deletes selected points only; deleting the last point deletes the markup', () => {
    const { history } = setup([
      count(
        [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
          { x: 3, y: 3 },
        ],
        'k1',
      ),
    ])
    const first = runPdfCommand(
      history,
      deleteCountPointsMutation({ markupId: 'k1', indexes: [1] }),
    )
    expect(first.status).toBe('committed')
    expect(history.document.records.markups[0].geometry).toEqual({
      points: [
        { x: 1, y: 1 },
        { x: 3, y: 3 },
      ],
    })
    runPdfCommand(history, deleteCountPointsMutation({ markupId: 'k1', indexes: [0, 1] }))
    expect(history.document.records.markups).toHaveLength(0)
  })

  it('refuses a locked count', () => {
    const locked = {
      ...count(
        [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
        ],
        'k1',
      ),
      locked: true,
    }
    const { history } = setup([locked])
    const result = runPdfCommand(
      history,
      deleteCountPointsMutation({ markupId: 'k1', indexes: [0] }),
    )
    expect(result.status).toBe('rejected')
  })
})

describe('Count tool: a saved run reopens on undo (B17 to B22)', () => {
  const back: PdfToolEvent = { type: 'step-back' }
  const forward: PdfToolEvent = { type: 'step-forward' }
  const enter: PdfToolEvent = { type: 'enter' }
  const P1 = { x: 10, y: 10 }
  const P2 = { x: 20, y: 10 }
  const P3 = { x: 30, y: 10 }

  const withMarkups = (context: PdfToolContext, markups: PdfMarkup[]): PdfToolContext => ({
    ...context,
    document: {
      ...context.document,
      records: { ...context.document.records, markups },
    },
  })

  /** A tool that has saved one run of `points`, and the document with that run on it. */
  function saved(points: Point2[]) {
    const { context, click } = setup()
    const { state, tool } = run([...points.map((p) => click(p)), enter], context)
    const before = withMarkups(context, [count(points, 'saved')]).document
    return { context, click, state, tool, before }
  }

  const apply = (
    tool: ReturnType<typeof createPdfCountTool>,
    state: CountState,
    events: PdfToolEvent[],
    context: PdfToolContext,
  ) => {
    let now = state
    const steps: PdfToolStep<CountState>[] = []
    for (const event of events) {
      const step = tool.reduce(now, event, context)
      steps.push(step)
      now = step.state
    }
    return { state: now, steps }
  }

  it('brings the undone run back live, less its last point, with nothing saved', () => {
    const { context, state, tool, before } = saved([P1, P2, P3])
    const reopened = tool.documentUndone!(state, before, context)
    expect(reopened.points).toEqual([P1, P2])
    expect([reopened.rotations.length, reopened.marks.length]).toEqual([2, 2])
    expect(reopened.pageId).toBe('page-1')
    expect(tool.steps!(reopened)).toEqual({ back: true, forward: true })
    expect(apply(tool, reopened, [enter], context).steps[0].commit?.[0].geometry).toEqual({
      points: [P1, P2],
    })
  })

  it('knows its run on the document though the save rounded its points', () => {
    const { context, click } = setup()
    const placed = { x: 12.34001496, y: 10.00001247 }
    const { state, tool } = run([click(placed), click(P2), enter], context)
    const before = withMarkups(context, [
      count(
        [
          { x: 12.34, y: 10 },
          { x: 20, y: 10 },
        ],
        'saved',
      ),
    ]).document
    expect(tool.documentUndone!(state, before, context).points).toHaveLength(1)
  })

  it('leaves the tool alone when the undo did not take the run off', () => {
    const { context, state, tool, before } = saved([P1, P2])
    // Another edit was undone: the count is still on the document.
    expect(
      tool.documentUndone!(
        state,
        before,
        withMarkups(context, before.records.markups as PdfMarkup[]),
      ),
    ).toBe(state)
    // Another count of other points went.
    const other = withMarkups(context, [count([P3], 'other')]).document
    expect(tool.documentUndone!(state, other, context)).toBe(state)
    // A count from before this tool started: nothing of this tool's was saved.
    const fresh = run([], context)
    expect(fresh.tool.documentUndone!(fresh.state, before, context)).toBe(fresh.state)
  })

  it('does not reopen over a run that holds points', () => {
    const { context, click, state, tool, before } = saved([P1, P2])
    const busy = apply(tool, state, [click(P3)], context).state
    expect(tool.documentUndone!(busy, before, context)).toBe(busy)
  })

  it('Redo returns the points, then gives the document its step back', () => {
    const { context, state, tool, before } = saved([P1, P2, P3])
    const reopened = tool.documentUndone!(state, before, context)
    const restored = apply(tool, reopened, [forward], context)
    expect(restored.state.points).toEqual([P1, P2, P3])
    expect(restored.steps[0].redoDocument).toBeUndefined()
    const redone = apply(tool, restored.state, [forward], context)
    expect(redone.steps[0].redoDocument).toBe(true)
    expect(redone.steps[0].commit).toBeUndefined()
    expect(redone.state.points).toHaveLength(0)
    expect(tool.steps!(redone.state)).toEqual({ back: false, forward: false })
    // The run is the tool's own again: Undo reopens it as before.
    expect(tool.documentUndone!(redone.state, before, context).points).toEqual([P1, P2])
  })

  it('a run changed since it reopened is saved by Redo, not replaced by the old step', () => {
    const { context, click, state, tool, before } = saved([P1, P2])
    const reopened = tool.documentUndone!(state, before, context)
    const changed = apply(tool, reopened, [click(P3), forward], context)
    expect(changed.steps[1].redoDocument).toBeUndefined()
    expect(changed.steps[1].commit?.[0].geometry).toEqual({ points: [P1, P3] })
    expect(tool.steps!(changed.state).forward).toBe(false)
  })

  it('undoing the only point leaves an empty armed run, and steps on to the run before', () => {
    const { context, click } = setup()
    const first = run([click(P1), enter, click(P2), enter], context)
    const { tool } = first
    const second = withMarkups(context, [count([P1], 'one'), count([P2], 'two')])
    const onlyFirst = withMarkups(context, [count([P1], 'one')])
    const emptied = tool.documentUndone!(first.state, second.document, onlyFirst)
    expect(emptied.points).toHaveLength(0)
    expect(emptied.pageId).toBeNull()
    expect(tool.steps!(emptied)).toEqual({ back: false, forward: true })
    expect(apply(tool, emptied, [enter], onlyFirst).steps[0].commit).toBeUndefined()
    // Undo goes on to the document: the count before takes its place.
    const previous = tool.documentUndone!(emptied, onlyFirst.document, context)
    expect(previous.reopened?.points).toEqual([P1])
    expect(previous.points).toHaveLength(0)
    expect(previous.finished).toHaveLength(0)
  })

  it('a continued run reopens at its added points and keeps the floor', () => {
    const before = count([P1], 'kept')
    const { context, click } = setup([before])
    const { state, tool, edits } = run([click(P2), click(P3), enter], context, 'kept')
    expect(edits[0].geometry).toMatchObject({ points: [P1, P2, P3] })
    const saved = withMarkups(context, [count([P1, P2, P3], 'kept')]).document
    const reopened = tool.documentUndone!(state, saved, context)
    expect(reopened.points).toEqual([P1, P2])
    expect(reopened.continuing?.markupId).toBe('kept')
    const atFloor = apply(tool, reopened, [back, back], context)
    expect(atFloor.state.points).toEqual([P1])
    expect(atFloor.state.error).toBe(CONTINUED_FLOOR_MESSAGE)
    expect(apply(tool, reopened, [enter], context).steps[0].edits?.[0].geometry).toMatchObject({
      points: [P1, P2],
    })
  })
})

describe('Count tool: the red and green buttons (tool-finish-button.md, TF-2)', () => {
  const buttons = (state: CountState, context: PdfToolContext) => {
    const row = countStatusRow(state, context.document)
    return {
      red: { text: row.cancel?.text, command: row.cancel?.command },
      green: { text: row.accept?.text, command: row.accept?.command },
    }
  }

  it('reads Cancel and Done with nothing counted; Enter ends the tool, saving nothing', () => {
    const { context } = setup()
    const { state } = run([], context)
    expect(buttons(state, context)).toEqual({
      red: { text: 'Cancel', command: { run: 'end' } },
      green: { text: 'Done', command: { run: 'end' } },
    })
    const entered = run([{ type: 'enter' }], context)
    expect(entered.done).toBe(true)
    expect(entered.commits).toHaveLength(0)
  })

  it('reads Save count (n) and Discard points with points placed; the green saves and stays', () => {
    const { context, click } = setup()
    const placed = run(
      [click({ x: 10, y: 10 }), click({ x: 20, y: 10 }), click({ x: 30, y: 10 })],
      context,
    )
    expect(buttons(placed.state, context)).toEqual({
      red: { text: 'Discard points', command: { run: 'drop-draft' } },
      green: { text: 'Save count (3)', command: { run: 'enter', focus: true } },
    })
    const saved = placed.tool.reduce(placed.state, { type: 'enter' }, context)
    expect(saved.commit).toHaveLength(1)
    expect(saved.done).toBeUndefined()
    expect(buttons(saved.state, context).green.text).toBe('Done')
  })

  it('drops the run unsaved and stays armed, where Escape saves it', () => {
    const { context, click } = setup()
    const placed = run([click({ x: 10, y: 10 }), click({ x: 20, y: 10 })], context)
    const dropped = placed.tool.reduce(placed.state, { type: 'drop-draft' }, context)
    expect(dropped.commit).toBeUndefined()
    expect(dropped.done).toBeUndefined()
    expect(placed.tool.busy(dropped.state)).toBe(false)
    expect(buttons(dropped.state, context).red.text).toBe('Cancel')
    expect(placed.tool.reduce(placed.state, { type: 'escape' }, context).commit).toHaveLength(1)
  })

  it('a continued count counts its saved points; dropping keeps them saved', () => {
    const existing = count([{ x: 100, y: 100 }], 'k9')
    const { context, click } = setup([existing])
    const opened = run([], context, 'k9')
    // No point of the run's own yet: nothing to save or drop.
    expect(buttons(opened.state, context).green.text).toBe('Done')
    const added = run([click({ x: 5, y: 5 })], context, 'k9')
    expect(buttons(added.state, context).green.text).toBe('Save count (2)')
    const dropped = added.tool.reduce(added.state, { type: 'drop-draft' }, context)
    expect(dropped.edits).toBeUndefined()
    expect(dropped.commit).toBeUndefined()
    expect(dropped.state.points).toEqual([])
  })
})
