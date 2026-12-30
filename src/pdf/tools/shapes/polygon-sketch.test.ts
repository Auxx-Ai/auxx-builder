/**
 * Detect in the Polygon tool (`MG`). The walk's own rules are `../detect/detect.test.ts`; here the
 * tool's wiring, through the tool as the host runs it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { DrawnPage } from '../../drawing/test-fixtures'
import type { PdfSnapContent } from '../../snap/content'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  memoryMarkupStyleDefaults,
  PDF_MOD_KEY_FIELD,
  PDF_TAB_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../common'
import { followOf } from '../measure/chain/line-follow-fixtures'
import { appLinearDetectMemory } from '../measure/chain/linear-detect'
import { DETECT_OPTION_FIELD, LINEAR_DETECT_FIELD, PDF_LOOK_AHEAD_DRAFT } from '../detect'
import { createPolygonSketchTool, type PolygonSketchState } from './polygon-sketch'

const RING: [number, number][] = [
  [50, 50],
  [60, 50],
  [60, 60],
  [50, 60],
]
const [NW, NE, SE, SW] = RING.map(([x, y]) => ({ x, y }))
const ALONG = { x: 55, y: 60 }
const closedRing = () => new DrawnPage().line(RING, { widthMm: 0.5 }, true).linework()
/** The same corners, not closed: a walk from `SW` ends at `NW`. */
const openRun = () =>
  new DrawnPage()
    .line(
      [
        [50, 60],
        [60, 60],
        [60, 50],
        [50, 50],
      ],
      { widthMm: 0.5 },
    )
    .linework()

function running(linework = closedRing()) {
  const { index } = followOf(linework)
  const snapContent = {
    linework: () => ({ status: 'ready', index }),
  } as unknown as PdfSnapContent
  const document = structuredClone(markupHistory().document)
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
    snapContent,
  }
  const tool = createPolygonSketchTool()
  let state = tool.begin(context)
  const pointer = (p: Point2, mod = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
    ...(mod ? { mod: true } : {}),
  })
  const send = (event: PdfToolEvent): PdfToolStep<PolygonSketchState> => {
    const step = tool.reduce(state, event, context)
    state = step.state
    return step
  }
  const toolState = () => {
    const held = state.sketch.machine.toolState
    return held?.tool === 'chain' ? held : null
  }
  return {
    tool,
    context,
    send,
    state: () => state,
    line: () => (toolState()?.vertices ?? []).map(({ x, y }) => ({ x, y })),
    helper: () => state.detection.route?.ahead?.points ?? null,
    click: (p: Point2, mod = false) => {
      send({ type: 'move', pointer: pointer(p, mod) })
      return send({ type: 'click', pointer: pointer(p, mod), detail: 1, presses: 1 })
    },
    sweep: (a: Point2, b: Point2, count = 10) => {
      for (let i = 1; i <= count; i++)
        send({
          type: 'move',
          pointer: pointer({
            x: a.x + ((b.x - a.x) * i) / count,
            y: a.y + ((b.y - a.y) * i) / count,
          }),
        })
    },
    tab: () => send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: true } }),
    modKey: (value: boolean) => send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value } }),
    prompt: () => tool.statusRow!(state, context, null).prompt ?? '',
    fields: () =>
      tool.statusRow!(state, context, null).row!.fields.map((field) =>
        'field' in field ? field.field : field.kind,
      ),
    draftIds: () => (tool.preview?.(state, context)?.drafts ?? []).map((draft) => draft.id),
  }
}

afterEach(() => {
  appLinearDetectMemory.set(true)
  appLinearDetectMemory.setOption('line')
})

describe('Detect in the Polygon tool (DF33, DF37)', () => {
  it('shows the helper in the Line with the switch in the bar; Tab takes one line, its end revealed', () => {
    const run = running()
    expect(run.fields()).toContain(LINEAR_DETECT_FIELD)
    run.click(SW)
    expect(run.tool.tab?.(run.state())).toBe(false)
    run.sweep(SW, ALONG)
    expect(run.helper()).toEqual([SW, SE])
    expect(run.tool.tab?.(run.state())).toBe(true)
    expect(run.tool.modClick?.(run.state())).toBe(true)
    expect(run.prompt()).toMatch(/^Tab takes the faint line/)
    expect(run.draftIds()).toContain(PDF_LOOK_AHEAD_DRAFT)
    const step = run.tab()
    expect(step.reveal).toEqual({ pageId: 'page-1', point: SE })
    expect(run.line()).toEqual([SW, SE])
    expect(run.helper()).toEqual([SE, NE])
  })

  it('a ⌘/Ctrl-click that closes the outline saves the polygon, and the tool stays armed on a fresh line', () => {
    const run = running()
    run.click(SW)
    run.sweep(SW, ALONG)
    const step = run.click(ALONG, true)
    expect(step.done).toBeFalsy()
    expect(step.commit).toHaveLength(1)
    expect(step.commit?.[0]).toMatchObject({
      kind: 'polygon',
      pageId: 'page-1',
      geometry: { points: [SW, SE, NE, NW] },
    })
    const { sketch, detection } = run.state()
    expect(sketch.machine.session?.chains).toEqual([])
    expect(sketch.machine.tool).toBe('chain')
    expect(detection).toMatchObject({ route: null, beam: null, routeCommits: {}, press: null })
    expect(detection.on).toBe(true)
    // The next polygon's Line shows its helper in the same way.
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.helper()).toEqual([SW, SE])
  })

  it('Tab after Tab closes through the same save (S6)', () => {
    const run = running()
    run.click(SW)
    run.sweep(SW, ALONG)
    run.tab()
    run.tab()
    run.tab()
    expect(run.line()).toEqual([SW, SE, NE, NW])
    const step = run.tab()
    expect(step.commit).toHaveLength(1)
    expect(step.reveal).toEqual({ pageId: 'page-1', point: SW })
  })

  it('a step back takes a ⌘/Ctrl-click’s commit whole (DF25)', () => {
    const run = running(openRun())
    run.click(SW)
    run.sweep(SW, ALONG)
    const step = run.click(ALONG, true)
    expect(step.commit).toBeUndefined()
    expect(run.line()).toEqual([SW, SE, NE, NW])
    run.send({ type: 'step-back' })
    expect(run.line()).toEqual([SW])
  })

  it('the switch turns it off, here and for the next start, and a click is a plain point', () => {
    const run = running()
    run.send({ type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } })
    expect(appLinearDetectMemory.get()).toBe(false)
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.helper()).toBeNull()
    expect(run.tool.tab?.(run.state())).toBe(false)
    expect(run.tool.modClick?.(run.state())).toBe(false)
    expect(running().state().detection.on).toBe(false)
  })

  it('the option picked turns Detect on and is kept for the next start (DO7)', () => {
    const run = running()
    run.send({ type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } })
    run.send({ type: 'typed', input: { field: DETECT_OPTION_FIELD, value: 'outline' } })
    expect(run.state().detection).toMatchObject({ on: true, option: 'outline' })
    expect(appLinearDetectMemory.option()).toBe('outline')
    expect(running().state().detection).toMatchObject({ on: true, option: 'outline' })
  })

  it('a fresh session clears the routes: Cancel with a commit noted', () => {
    const run = running(openRun())
    run.click(SW)
    run.sweep(SW, ALONG)
    run.click(ALONG, true)
    expect(Object.keys(run.state().detection.routeCommits ?? {})).toHaveLength(1)
    const step = run.send({ type: 'cancel' })
    expect(step.done).toBe(true)
    expect(step.commit).toBeUndefined()
    expect(run.state().detection).toMatchObject({ route: null, routeCommits: {} })
    expect(run.state().sketch.machine.toolState?.tool).toBe('chain')
    expect(run.line()).toEqual([])
  })

  it('Finish and Escape with nothing behave as before', () => {
    const run = running()
    expect(run.send({ type: 'escape' }).done).toBe(true)
    const finish = running().send({ type: 'finish' })
    expect(finish.done).toBe(true)
    expect(finish.error).toBeUndefined()
  })

  it('shows what the click would take while ⌘/Ctrl is held, with no rest, and hides it on release (DF39)', () => {
    const run = running()
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.tool.modKey?.(run.state())).toBe(true)
    expect(run.state().detection.loopPreview ?? null).toBeNull()
    run.modKey(true)
    const preview = run.state().detection.loopPreview
    expect(preview?.stop).toBe('closes')
    expect(run.prompt()).toContain(preview?.text ?? 'none')
    // Worked out on a copy: nothing placed, nothing saved.
    expect(run.line()).toEqual([SW])
    run.modKey(false)
    expect(run.state().detection.loopPreview ?? null).toBeNull()
  })
})
