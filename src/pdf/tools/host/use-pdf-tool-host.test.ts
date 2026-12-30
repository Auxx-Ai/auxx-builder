import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { runPdfCommand } from '../../commands/history'
import { markupHistory } from '../../commands/test-fixtures'
import {
  type PdfMarkupTypeMemory,
  pinnedMarkupTypes,
  toolMarkupTypeId,
  typedMarkupStyles,
  withNewMarkupLabel,
  withNewMarkupTypes,
} from '../../markup-types/tool-type'
import type { PdfMarkupKind } from '../../model/markup'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  commitMarkupDrafts,
  fixedMarkupAuthor,
  memoryMarkupStyleDefaults,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolCommitEnv,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolStep,
} from '../common'
import { PDF_SHAPE_TOOLS } from '../shapes'
import {
  pointOnStack,
  clickEvents,
  pointerTypeOf,
  pressCount,
  recordedRunOptions,
  runLeaveOptions,
  toolClaimedKey,
  toolHistoryEvent,
  toolKeyEvent,
  toolLeaveSteps,
  toolSteps,
  toolStepUnchanged,
} from './use-pdf-tool-host'

describe('pointOnStack (the cursor from the pages drawn to the tool’s frame)', () => {
  const pages = (heights: number[]) =>
    heights.map((heightMm, index) => ({
      id: `page-${index}`,
      sourceIndex: index,
      widthMm: 400,
      heightMm,
      rotation: 0 as const,
    }))
  const before = stackPages(pages([300, 300, 300]), 0)
  // A sheet above takes its real size: the page under the cursor moves down the stack.
  const after = stackPages(pages([500, 300, 300]), 0)
  const onPage = { x: 40, y: 120 }

  it('keeps the place on the page when a sheet above changes size', () => {
    const shown = pageToStack(before.byId.get('page-2')!, onPage)
    const moved = pointOnStack(shown, before, after)
    expect(moved).not.toEqual(shown)
    const slot = after.byId.get('page-2')!
    expect(pageToStack(slot, onPage)).toEqual(moved)
  })

  it('is the point itself on one stack', () => {
    const shown = pageToStack(before.byId.get('page-1')!, onPage)
    expect(pointOnStack(shown, before, before)).toBe(shown)
  })

  it('leaves it where the page is gone from the other stack', () => {
    const shown = pageToStack(before.byId.get('page-2')!, onPage)
    expect(pointOnStack(shown, before, stackPages(pages([300, 300]), 0))).toEqual(shown)
  })
})

describe('toolStepUnchanged (the host skips its update)', () => {
  const state = { points: 1 }
  const current = { state, error: null }

  it('is true when the tool returns the state it was given and asks for nothing', () => {
    expect(toolStepUnchanged(current, { state })).toBe(true)
    expect(toolStepUnchanged(current, { state, commit: [], edits: [] })).toBe(true)
    expect(
      toolStepUnchanged({ state, error: 'No text here.' }, { state, error: 'No text here.' }),
    ).toBe(true)
  })

  it('is false for a new state object, also an equal one (a tool that follows the pointer)', () => {
    expect(toolStepUnchanged(current, { state: { points: 1 } })).toBe(false)
  })

  it('is false when the step commits, edits or ends the tool', () => {
    expect(toolStepUnchanged(current, { state, done: true })).toBe(false)
    expect(toolStepUnchanged(current, { state, commit: [{} as PdfMarkupDraft] })).toBe(false)
    expect(toolStepUnchanged(current, { state, edits: [{ id: 'a', geometry: {} } as never] })).toBe(
      false,
    )
  })

  it('is false when the bar’s error appears or goes', () => {
    expect(toolStepUnchanged(current, { state, error: 'Refused.' })).toBe(false)
    expect(toolStepUnchanged({ state, error: 'Refused.' }, { state })).toBe(false)
  })
})

describe('pressCount (the host counts presses itself)', () => {
  const first = { time: 1000, screen: { x: 10, y: 10 }, count: 1 }

  it('starts at 1 and grows for a press close in time and place', () => {
    expect(pressCount(null, 0, { x: 0, y: 0 })).toBe(1)
    expect(pressCount(first, 1300, { x: 12, y: 11 })).toBe(2)
    expect(pressCount({ ...first, count: 2 }, 1400, { x: 10, y: 10 })).toBe(3)
  })

  it('starts again after a pause or away from the last press', () => {
    expect(pressCount(first, 1501, { x: 10, y: 10 })).toBe(1)
    expect(pressCount(first, 1100, { x: 16, y: 10 })).toBe(1)
  })
})

describe('clickEvents (double-click from the press count)', () => {
  const pointer: PdfToolPointer = { stack: { x: 1, y: 2 }, mmPerPixel: 0.5 }

  it('sends a click alone for a first press', () => {
    expect(clickEvents(pointer, 1, 1)).toEqual([{ type: 'click', pointer, detail: 1, presses: 1 }])
  })

  it('sends double-click after the second press where the event carries no click count', () => {
    // Chromium: a `pointerup` has `detail` 0.
    expect(clickEvents(pointer, 0, 2)).toEqual([
      { type: 'click', pointer, detail: 2, presses: 2 },
      { type: 'double-click' },
    ])
  })

  it('does not send it for a third press, nor for a click count the host did not count', () => {
    expect(clickEvents(pointer, 0, 3)).toEqual([{ type: 'click', pointer, detail: 3, presses: 3 }])
    expect(clickEvents(pointer, 2, 1)).toEqual([{ type: 'click', pointer, detail: 2, presses: 1 }])
  })
})

describe('toolSteps and what follows them', () => {
  it('reads the tool’s slot, and neither step without it or without a tool', () => {
    const steps = (state: { points: number }) => ({ back: state.points > 0, forward: false })
    expect(toolSteps({ steps }, { points: 1 })).toEqual({ back: true, forward: false })
    expect(toolSteps({ steps }, { points: 0 })).toEqual({ back: false, forward: false })
    expect(toolSteps({}, { points: 1 })).toEqual({ back: false, forward: false })
    expect(toolSteps(null, null)).toEqual({ back: false, forward: false })
  })

  it('sends Backspace and Delete as step-back only while the run steps back', () => {
    expect(toolKeyEvent('Backspace', true)).toEqual({ type: 'step-back' })
    expect(toolKeyEvent('Delete', true)).toEqual({ type: 'step-back' })
    expect(toolKeyEvent('Backspace', false)).toBeNull()
    expect(toolKeyEvent('Delete', false)).toBeNull()
  })

  it('keeps Enter and Escape for the tool and leaves other keys alone', () => {
    expect(toolKeyEvent('Enter', false)).toEqual({ type: 'enter' })
    expect(toolKeyEvent('Escape', false)).toEqual({ type: 'escape' })
    expect(toolKeyEvent('a', true)).toBeNull()
  })

  it('routes Undo and Redo to the run only for the step it takes', () => {
    expect(toolHistoryEvent('undo', { back: true, forward: false })).toEqual({ type: 'step-back' })
    expect(toolHistoryEvent('redo', { back: true, forward: false })).toBeNull()
    expect(toolHistoryEvent('redo', { back: false, forward: true })).toEqual({
      type: 'step-forward',
    })
    expect(toolHistoryEvent('undo', { back: false, forward: true })).toBeNull()
    expect(toolHistoryEvent('undo', null)).toBeNull()
    expect(toolHistoryEvent('delete', { back: true, forward: true })).toBeNull()
  })
})

describe('toolClaimedKey (letters a running tool takes ahead of the chords)', () => {
  const plain = { key: 'm', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }

  it('claims a plain key the tool names, in lower case (Caps Lock too)', () => {
    expect(toolClaimedKey(plain, ['m'])).toBe('m')
    expect(toolClaimedKey({ ...plain, key: 'M' }, ['m'])).toBe('m')
  })

  it('leaves keys it does not name, and every key with no claims', () => {
    expect(toolClaimedKey({ ...plain, key: 'p' }, ['m'])).toBeNull()
    expect(toolClaimedKey(plain, [])).toBeNull()
    expect(toolClaimedKey({ ...plain, key: 'Enter' }, ['m', 'e'])).toBeNull()
  })

  it('leaves a key pressed with ⌘/Ctrl, Alt or Shift, or while composing', () => {
    expect(toolClaimedKey({ ...plain, metaKey: true }, ['m'])).toBeNull()
    expect(toolClaimedKey({ ...plain, ctrlKey: true }, ['m'])).toBeNull()
    expect(toolClaimedKey({ ...plain, altKey: true }, ['m'])).toBeNull()
    expect(toolClaimedKey({ ...plain, key: 'M', shiftKey: true }, ['m'])).toBeNull()
    expect(toolClaimedKey({ ...plain, isComposing: true }, ['m'])).toBeNull()
  })
})

describe('toolLeaveSteps (a run ended from outside)', () => {
  interface Pending {
    pending: number
    finished?: boolean
  }
  const context = {} as PdfToolContext
  const received: PdfToolEvent['type'][] = []
  const reduce = (state: Pending, event: PdfToolEvent): PdfToolStep<Pending> => {
    received.push(event.type)
    if (event.type === 'enter')
      return {
        state: { pending: 0 },
        ...(state.pending ? { commit: [{} as PdfMarkupDraft] } : {}),
      }
    return { state: { ...state, finished: true }, done: true }
  }

  it('sends finish alone when the tool keeps nothing on leave (or has no slot)', () => {
    received.length = 0
    const steps = toolLeaveSteps({ reduce }, { pending: 2 }, context)
    expect(received).toEqual(['finish'])
    expect(steps).toHaveLength(1)
    toolLeaveSteps({ reduce, finishesOnLeave: () => false }, { pending: 2 }, context)
    expect(received).toEqual(['finish', 'finish'])
  })

  it('sends enter first while it does, its commit kept, then finish on what enter left', () => {
    received.length = 0
    const steps = toolLeaveSteps(
      { reduce, finishesOnLeave: (state) => state.pending > 0 },
      { pending: 2 },
      context,
    )
    expect(received).toEqual(['enter', 'finish'])
    expect(steps[0]?.commit).toHaveLength(1)
    expect(steps[1]?.state).toEqual({ pending: 0, finished: true })
  })

  it('does not send finish when enter ended the run', () => {
    received.length = 0
    const ends = (_state: Pending, event: PdfToolEvent): PdfToolStep<Pending> => {
      received.push(event.type)
      return { state: { pending: 0 }, done: true }
    }
    expect(
      toolLeaveSteps({ reduce: ends, finishesOnLeave: () => true }, { pending: 1 }, context),
    ).toHaveLength(1)
    expect(received).toEqual(['enter'])
  })
})

describe('runLeaveOptions (a left run commits on its own document)', () => {
  const on = (documentId: string | null, name: string) => ({
    name,
    commit: { document: () => (documentId ? ({ documentId } as never) : null) },
  })

  it('takes the latest render whose commit still writes to the run’s document', () => {
    expect(runLeaveOptions([on('a', 'older'), on('a', 'newer')], 'a')?.name).toBe('newer')
  })

  it('passes over a render already bound to the new document (the old context shown)', () => {
    expect(runLeaveOptions([on('a', 'before'), on('b', 'switched')], 'a')?.name).toBe('before')
    expect(runLeaveOptions([on('b', 'switched')], 'a')).toBeUndefined()
  })

  it('trusts a commit that names no document', () => {
    expect(runLeaveOptions([{ name: 'plain', commit: {} }], 'a')?.name).toBe('plain')
  })
})

describe('recordedRunOptions (the renders a left run may finish with)', () => {
  const tool = { id: 'a' }
  const on = (documentId: string, shown: unknown = tool) => ({
    tool: shown,
    context: { document: { documentId } },
  })
  const running = { tool, documentId: 'a' }

  it('keeps the last two renders of the running tool on its document', () => {
    const [first, second, third] = [on('a'), on('a'), on('a')]
    const recorded = [first, second].reduce(
      (list, options) => recordedRunOptions(list, options, running),
      [] as ReturnType<typeof on>[],
    )
    expect(recorded).toEqual([first, second])
    expect(recordedRunOptions(recorded, third, running)).toEqual([second, third])
  })

  it('passes over another document, another tool, and a render with no run', () => {
    const recorded = [on('a')]
    expect(recordedRunOptions(recorded, on('b'), running)).toBe(recorded)
    expect(recordedRunOptions(recorded, on('a', { id: 'b' }), running)).toBe(recorded)
    // A re-pick of the Type runs a copy of the same tool: a new run.
    expect(recordedRunOptions(recorded, on('a', { ...tool }), running)).toBe(recorded)
    expect(recordedRunOptions(recorded, on('a', null), running)).toBe(recorded)
    expect(recordedRunOptions(recorded, on('a'), null)).toBe(recorded)
  })
})

/**
 * The leave path of `usePdfToolHost` over a polyline run, step for step: `show` is a render (what
 * the app's `startTool` sets shows in the options of the same render that ends the run), and the
 * app's `commitEnv` and `runStyles` are built as it builds them, one set per render.
 */
describe('a run left mid-drawing commits through its own render', () => {
  const FREE = { ...DEFAULT_SNAP_SETTINGS, master: false }

  interface Render {
    tool: PdfHostedTool<unknown>
    context: PdfToolContext
    commit: PdfToolCommitEnv
  }

  function app() {
    const history = markupHistory()
    runPdfCommand(history, (candidate) => {
      candidate.records.markupTypes = [
        { id: 't', kind: 'polyline', name: 'T', style: { strokeColor: '#00ff00' } },
        { id: 'u', kind: 'polyline', name: 'U', style: { strokeColor: '#0000ff' } },
      ]
    })
    const remembered = memoryMarkupStyleDefaults()
    const kept = new Map<string, string | null>()
    const memory: PdfMarkupTypeMemory = {
      read: (_, kind) => kept.get(kind) ?? null,
      write: (_, kind, typeId) => void kept.set(kind, typeId),
    }
    let n = 0
    /** What the app gives the host at one render of `tool`. */
    const render = (kind: PdfMarkupKind, labelText?: string): Render => {
      const document = history.document
      const typeFor = pinnedMarkupTypes((each) => toolMarkupTypeId(document, each, memory))
      const styles = typedMarkupStyles(remembered, document, typeFor)
      return {
        tool: { ...PDF_SHAPE_TOOLS[kind as 'polyline'] } as unknown as PdfHostedTool<unknown>,
        context: {
          document,
          stack: stackPages(document.pages, 0),
          hiddenLayerIds: new Set(),
          styles,
          newId: () => `new-${++n}`,
        },
        commit: {
          history: () => history,
          run: (mutate) =>
            runPdfCommand(
              history,
              withNewMarkupTypes(withNewMarkupLabel(mutate, labelText), typeFor),
            ),
          document: () => history.document,
          author: fixedMarkupAuthor('Ann'),
          styles,
        },
      }
    }

    let recorded: Render[] = []
    let live: { tool: PdfHostedTool<unknown>; state: unknown; documentId: string } | null = null
    const start = (options: Render) => {
      live = {
        tool: options.tool,
        state: options.tool.begin(options.context),
        documentId: history.document.documentId,
      }
      recorded = [options]
    }
    const show = (options: Render) => {
      recorded = recordedRunOptions(recorded, options, live)
    }
    const click = ({ x, y }: Point2) => {
      const { context } = recorded.at(-1)!
      const pointer = {
        stack: pageToStack(context.stack.byId.get('page-1')!, { x, y }),
        mmPerPixel: 0.25,
        snap: FREE,
      }
      live!.state = live!.tool.reduce(live!.state, { type: 'click', pointer }, context).state
    }
    /** The effect's cleanup, then the new tool's start. */
    const leaveFor = async (next: Render) => {
      show(next)
      const { context, commit } = runLeaveOptions(recorded, live!.documentId) ?? next
      for (const step of toolLeaveSteps(live!.tool, live!.state, context))
        if (step.commit?.length) await commitMarkupDrafts(commit, step.commit, step.commitOptions)
      start(next)
    }
    const drawn = () => history.document.records.markups.at(-1)!
    return { render, start, show, click, leaveFor, drawn, memory, remembered, history }
  }

  const POINTS = [
    { x: 20, y: 20 },
    { x: 80, y: 20 },
    { x: 80, y: 80 },
  ]

  it('keeps its Label when another tool is picked, which clears the run’s text', async () => {
    const { render, start, show, click, leaveFor, drawn } = app()
    const run = render('polyline')
    start(run)
    // Label typed in the bar: a render of the same run.
    show({ ...run, commit: render('polyline', 'A').commit })
    POINTS.forEach(click)
    await leaveFor(render('rectangle'))
    expect(drawn()).toMatchObject({ kind: 'polyline', labelText: 'A' })
  })

  it('takes no label from a Tool Chest run armed next', async () => {
    const { render, start, click, leaveFor, drawn } = app()
    start(render('polyline'))
    POINTS.forEach(click)
    await leaveFor(render('polyline', 'B'))
    expect(drawn().kind).toBe('polyline')
    expect(drawn().labelText).toBeUndefined()
  })

  it('stays of its Type, and leaves the untyped style alone, when None is picked (MT7)', async () => {
    const { render, start, click, leaveFor, drawn, memory, remembered, history } = app()
    const before = remembered.read('polyline')
    memory.write(history.document.documentId, 'polyline', 't')
    start(render('polyline'))
    POINTS.slice(0, 2).forEach(click)
    // `pickRunMarkupType` writes the memory, then the render that ends the run follows.
    memory.write(history.document.documentId, 'polyline', null)
    await leaveFor(render('polyline'))
    expect(drawn()).toMatchObject({ kind: 'polyline', markupTypeId: 't' })
    expect(drawn().style.strokeColor).toBe('#00ff00')
    expect(remembered.read('polyline')).toEqual(before)
  })

  it('commits with the old run’s Type when another is picked', async () => {
    const { render, start, click, leaveFor, drawn, memory, history } = app()
    memory.write(history.document.documentId, 'polyline', 't')
    start(render('polyline'))
    POINTS.slice(0, 2).forEach(click)
    memory.write(history.document.documentId, 'polyline', 'u')
    await leaveFor(render('polyline'))
    expect(drawn()).toMatchObject({ kind: 'polyline', markupTypeId: 't' })
    expect(drawn().ownStyle ?? []).toEqual([])
  })
})

describe('pointerTypeOf (pdf-pen-smoothing.md, PS10)', () => {
  it('gives a stylus or finger its type and a mouse none', () => {
    expect(pointerTypeOf('pen')).toEqual({ pointerType: 'pen' })
    expect(pointerTypeOf('touch')).toEqual({ pointerType: 'touch' })
    expect(pointerTypeOf('mouse')).toEqual({})
    expect(pointerTypeOf('')).toEqual({})
  })
})
