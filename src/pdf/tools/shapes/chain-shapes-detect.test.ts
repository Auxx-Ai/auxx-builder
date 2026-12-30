/**
 * Detect on the Polyline and Cloud markup tools, run through `PDF_SHAPE_TOOLS` over the real
 * `followPage`, and the tools it must stay out of (DF38): Line, Arrow, and everything else on the
 * chain shapes' reducer.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { DrawnPage } from '../../drawing/test-fixtures'
import type { PdfSnapContent } from '../../snap/content'
import { pageToStack, stackPages } from '../../view/page-layout'
import { PDF_CALIBRATE_TOOL } from '../calibrate/calibrate-tool'
import { PDF_SCALE_REGION_TOOL } from '../calibrate/scale-region-tool'
import {
  memoryMarkupStyleDefaults,
  PDF_MOD_KEY_FIELD,
  PDF_TAB_FIELD,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStatusField,
  type PdfToolStep,
} from '../common'
import { DETECT_OPTION_FIELD, LINEAR_DETECT_FIELD, PDF_LOOK_AHEAD_DRAFT } from '../detect'
import { createPdfFillAreaTool } from '../fill/fill-area-tool'
import { PDF_LINK_TOOL } from '../link/link-tool'
import { followOf } from '../measure/chain/line-follow-fixtures'
import { appLinearDetectMemory } from '../measure/chain/linear-detect'
import { PDF_SNAPSHOT_TOOL } from '../snapshot/snapshot-tool'
import {
  beginChainShape,
  type ChainShapeState,
  reduceChainShape,
  SHAPE_DRAW_FIELD,
} from './chain-shapes'
import { PDF_SHAPE_TOOLS, type PdfShapeKind, type PdfShapeToolState } from './index'

const RING: [number, number][] = [
  [50, 50],
  [60, 50],
  [60, 60],
  [50, 60],
]
const [NW, NE, SE, SW] = RING.map(([x, y]) => ({ x, y })) as [Point2, Point2, Point2, Point2]
const ALONG = { x: 55, y: 60 }

/** A context whose tab has the column's linework ready, as the app's. */
function contextOf(): PdfToolContext {
  const { document } = markupHistory()
  const page = followOf(new DrawnPage().line(RING, { widthMm: 0.5 }, true).fill([RING]).linework())
  const snapContent: PdfSnapContent = {
    linework: () => ({ status: 'ready', index: page.index }) as never,
    snapClasses: () => null,
  }
  let n = 0
  return {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
    snapContent,
  }
}

/** A hosted tool driven by pointer events. */
function driven<S>(tool: PdfHostedTool<S>, context = contextOf()) {
  let state = tool.begin(context)
  const pointer = (p: Point2, mod = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
    ...(mod ? { mod: true } : {}),
  })
  const send = (event: PdfToolEvent): PdfToolStep<S> => {
    const step = tool.reduce(state, event, context)
    state = step.state
    return step
  }
  const move = (p: Point2) => send({ type: 'move', pointer: pointer(p) })
  return {
    context,
    send,
    move,
    state: () => state,
    click: (p: Point2, mod = false) => {
      send({ type: 'move', pointer: pointer(p, mod) })
      return send({ type: 'click', pointer: pointer(p, mod), detail: 1, presses: 1 })
    },
    sweep: (a: Point2, b: Point2, count = 10) => {
      for (let i = 1; i <= count; i++)
        move({ x: a.x + ((b.x - a.x) * i) / count, y: a.y + ((b.y - a.y) * i) / count })
    },
    tab: () => send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: true } }),
    typed: (field: string, value: string | boolean) =>
      send({ type: 'typed', input: { field, value } }),
    bar: () => tool.statusRow!(state, context, null),
    preview: () => tool.preview(state, context) as PdfToolPreview,
  }
}

const shape = (kind: 'polyline' | 'cloud' | 'line' | 'arrow') => {
  const tool = PDF_SHAPE_TOOLS[kind as PdfShapeKind]
  const run = driven<PdfShapeToolState>(tool)
  const chain = () => run.state() as ChainShapeState
  return {
    ...run,
    tool,
    chain,
    line: () => chain().sketch.vertices.map(({ x, y }) => ({ x, y })),
    helper: () => chain().detection.route?.ahead?.points ?? null,
    takesTab: () => !!tool.tab?.(run.state()),
    takesModClick: () => !!tool.modClick?.(run.state()),
  }
}

const detectField = (fields: readonly PdfToolStatusField[] | undefined) =>
  fields?.find((field) => 'field' in field && field.field === LINEAR_DETECT_FIELD)

beforeEach(() => {
  appLinearDetectMemory.set(true)
  appLinearDetectMemory.setOption('line')
})

describe('Detect on a polyline (DF33)', () => {
  it('shows the helper with the switch and the prompt, and Tab takes one line, as one undo step', () => {
    const run = shape('polyline')
    expect(detectField(run.bar().row?.fields)).toMatchObject({ on: true })
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.helper()).toEqual([SW, SE])
    expect(run.takesTab()).toBe(true)
    expect(run.takesModClick()).toBe(true)
    expect(run.bar().prompt).toMatch(/^Tab takes the faint line.*Click the next point/)
    const faint = run.preview().drafts.find((draft) => draft.id === PDF_LOOK_AHEAD_DRAFT)
    expect((faint!.geometry as { points: Point2[] }).points).toEqual([SW, SE])
    const tab = run.tab()
    expect(tab.reveal).toEqual({ pageId: 'page-1', point: SE })
    expect(run.line()).toEqual([SW, SE])
    expect(run.helper()).toEqual([SE, NE])
    expect(run.chain().detection.ghost).toBeTruthy()
  })

  it('⌘/Ctrl-click stops on the run’s first point, does not close, and the step back takes it whole', () => {
    const run = shape('polyline')
    run.click(SW)
    run.sweep(SW, ALONG)
    run.tab()
    const step = run.click({ x: 60, y: 55 }, true)
    expect(step.commit).toBeUndefined()
    expect(run.line()).toEqual([SW, SE, NE, NW, SW])
    expect(run.takesTab()).toBe(false)
    run.send({ type: 'step-back' })
    expect(run.line()).toEqual([SW, SE])
    // Enter still finishes what it holds, as a polyline does.
    const done = run.send({ type: 'enter' })
    expect(done.commit?.[0]?.kind).toBe('polyline')
  })

  it('takes no route in Arc mode, and `A` drops a helper showing at once', () => {
    const run = shape('polyline')
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.takesTab()).toBe(true)
    run.typed(SHAPE_DRAW_FIELD, 'arc')
    expect(run.takesTab()).toBe(false)
    expect(run.helper()).toBeNull()
    run.sweep(SW, ALONG)
    expect(run.chain().arc).toBeTruthy()
    expect(run.helper()).toBeNull()
    expect(run.takesTab()).toBe(false)
    run.typed(SHAPE_DRAW_FIELD, 'line')
    run.sweep(SW, ALONG)
    expect(run.helper()).toEqual([SW, SE])
  })

  it('a typed value drops the helper', () => {
    const run = shape('polyline')
    run.click(SW)
    run.sweep(SW, ALONG)
    run.typed('length', '12')
    expect(Object.keys(run.chain().sketch.typed)).toHaveLength(1)
    expect(run.takesTab()).toBe(false)
  })

  it('a finished drawing starts clean, with the switch as it was', () => {
    const run = shape('polyline')
    run.click(SW)
    run.sweep(SW, ALONG)
    run.tab()
    run.send({ type: 'enter' })
    const { detection } = run.chain()
    expect(detection.on).toBe(true)
    expect(detection.route).toBeNull()
    expect(detection.routeCommits).toEqual({})
    expect(run.line()).toEqual([])
  })
})

describe('Detect on a cloud (DF33)', () => {
  it('⌘/Ctrl-click closes through its own close and saves, the scallops on the placed points', () => {
    const run = shape('cloud')
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.bar().prompt).toMatch(/Tab takes the faint line/)
    const step = run.click(ALONG, true)
    expect(step.commit).toHaveLength(1)
    const [draft] = step.commit!
    expect(draft.kind).toBe('cloud')
    const geometry = draft.geometry as { points: Point2[]; arcLengthMm: number }
    expect(geometry.points).toEqual([SW, SE, NE, NW])
    expect(geometry.arcLengthMm).toBeGreaterThan(0)
    expect(run.line()).toEqual([])
    expect(run.chain().pageId).toBeNull()
  })

  it('Tab after Tab closes it on the first point the same way', () => {
    const run = shape('cloud')
    run.click(SW)
    run.sweep(SW, ALONG)
    run.tab()
    run.tab()
    expect(run.line()).toEqual([SW, SE, NE])
    run.tab()
    expect(run.line()).toEqual([SW, SE, NE, NW])
    expect(run.bar().prompt).toMatch(/closes the outline/)
    const closing = run.tab()
    expect(closing.commit?.[0]?.kind).toBe('cloud')
  })

  it('the key held previews what it would close, saving nothing; a step back takes one Tab', () => {
    const run = shape('cloud')
    run.click(SW)
    run.sweep(SW, ALONG)
    run.typed(PDF_MOD_KEY_FIELD, true)
    const preview = run.chain().detection.loopPreview
    expect(preview?.stop).toBe('closes')
    expect(run.bar().prompt).toContain(preview?.text)
    const draftCount = run.preview().drafts.length
    run.typed(PDF_MOD_KEY_FIELD, false)
    expect(run.chain().detection.loopPreview).toBeNull()
    expect(run.preview().drafts.length).toBeLessThan(draftCount)
    // The preview saved nothing and moved nothing.
    expect(run.line()).toEqual([SW])
    run.tab()
    run.tab()
    expect(run.line()).toEqual([SW, SE, NE])
    run.send({ type: 'step-back' })
    expect(run.line()).toEqual([SW, SE])
  })
})

describe('the Detect switch (DF37)', () => {
  it('off: no helper, Tab and ⌘/Ctrl-click are not its, and every run remembers it', () => {
    const run = shape('polyline')
    run.click(SW)
    run.typed(LINEAR_DETECT_FIELD, false)
    run.sweep(SW, ALONG)
    expect(run.helper()).toBeNull()
    expect(run.takesTab()).toBe(false)
    expect(run.takesModClick()).toBe(false)
    expect(detectField(run.bar().row?.fields)).toMatchObject({ on: false })
    expect(appLinearDetectMemory.get()).toBe(false)
    const next = shape('cloud')
    expect(next.chain().detection.on).toBe(false)
    next.click(SW)
    next.sweep(SW, ALONG)
    expect(next.helper()).toBeNull()
  })

  it('the option picked on a polyline is the next cloud’s too (DO7)', () => {
    const run = shape('polyline')
    expect(detectField(run.bar().row?.fields)).toMatchObject({ kind: 'detect', option: 'line' })
    run.typed(DETECT_OPTION_FIELD, 'junction')
    expect(detectField(run.bar().row?.fields)).toMatchObject({ on: true, option: 'junction' })
    expect(appLinearDetectMemory.option()).toBe('junction')
    const next = shape('cloud')
    expect(next.chain().detection.option).toBe('junction')
  })

  it('has no switch where there is no linework (a detail board)', () => {
    const context = { ...contextOf(), snapContent: undefined }
    const run = driven<PdfShapeToolState>(PDF_SHAPE_TOOLS.polyline, context)
    expect(detectField(run.bar().row?.fields)).toBeUndefined()
  })
})

describe('the tools Detect stays out of (DF38)', () => {
  it.each(['line', 'arrow'] as const)('%s: no switch, helper or keys', (kind) => {
    const run = shape(kind)
    expect(run.tool.tab).toBeUndefined()
    expect(run.tool.modClick).toBeUndefined()
    expect(run.tool.modKey).toBeUndefined()
    expect(detectField(run.bar().row?.fields)).toBeUndefined()
    run.click(SW)
    run.sweep(SW, ALONG)
    expect(run.chain().detection.on).toBe(false)
    expect(run.chain().detection.route ?? null).toBeNull()
    expect(run.bar().prompt).not.toMatch(/Tab/)
    expect(run.preview().drafts.some((draft) => draft.id === PDF_LOOK_AHEAD_DRAFT)).toBe(false)
  })

  it('the other tools on this reducer give no key of Detect’s and no switch', () => {
    const context = contextOf()
    const tools: PdfHostedTool<never>[] = [
      PDF_CALIBRATE_TOOL,
      PDF_SCALE_REGION_TOOL,
      PDF_LINK_TOOL,
      PDF_SNAPSHOT_TOOL,
      createPdfFillAreaTool(),
    ] as unknown as PdfHostedTool<never>[]
    for (const tool of tools) {
      expect(tool.tab, tool.id).toBeUndefined()
      expect(tool.modKey, tool.id).toBeUndefined()
      const row = tool.statusRow?.(tool.begin(context), context, null)
      expect(detectField(row?.row?.fields), tool.id).toBeUndefined()
    }
  })

  // Polygon: Scale region, Link region, Snapshot, Fill area's pen. Polyline: Fill area's Boundary
  // pen. Line: Calibrate. All of them call the plain reducer, whatever the kind.
  it.each(['polygon', 'polyline', 'line'] as const)(
    'the plain reducer on a %s stays off, follows nothing and ignores Tab and the key',
    (kind) => {
      const context = contextOf()
      let state = beginChainShape(kind, context)
      expect(state.detection.on).toBe(false)
      const pointer = (p: Point2) => ({
        stack: pageToStack(context.stack.byId.get('page-1')!, p),
        mmPerPixel: 0.1,
        snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
      })
      const send = (event: PdfToolEvent) => {
        state = reduceChainShape(state, event, context).state
      }
      send({ type: 'move', pointer: pointer(SW) })
      send({ type: 'click', pointer: pointer(SW), detail: 1, presses: 1 })
      send({ type: 'move', pointer: pointer(ALONG) })
      send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: true } })
      send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value: true } })
      expect(state.sketch.vertices).toHaveLength(1)
      expect(state.detection.route ?? null).toBeNull()
      expect(state.detection.loopPreview ?? null).toBeNull()
    },
  )
})
