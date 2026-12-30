/**
 * Detect from drawing in the Count tool: a click inside an outline places the point on its center
 * at its angle, the preview stands there, the Detect switch, and a size the condition lacks: the
 * prompt's request and the move of the point to the chosen condition (Use, Create condition), saved
 * once and undone in one step.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../../editor/snap/settings'
import type { Point2 } from '../../../../geometry/vec2'
import { runPdfCommand } from '../../../commands/history'
import { addConditionMutation, addSizedCountConditionMutation } from '../../../commands/takeoff'
import { markupHistory, T0 } from '../../../commands/test-fixtures'
import { countFootprintOf } from '../../../measure/count-footprint'
import { fillIndex } from '../../../measure/fill-test-fixtures'
import type { PdfDocument } from '../../../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  defaultMeasureFormat,
} from '../../../model/factory'
import type { PdfMarkup } from '../../../model/markup'
import type { PdfSnapContent } from '../../../snap/content'
import {
  createLineworkIndex,
  LINEWORK_END_VERTEX,
  LINEWORK_START_VERTEX,
  type LineworkState,
  noJoinedLines,
} from '../../../view/linework-cache'
import { pageToStack, stackPages } from '../../../view/page-layout'
import {
  commitMarkupDrafts,
  memoryMarkupStyleDefaults,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
} from '../../common'
import { memoryMeasureTypeMemory } from '../chain/measure-tool-common'
import { NEXT_POINT_DRAFT_ID } from './count-tool'
import {
  COUNT_CONDITION_FIELD,
  type CountState,
  countConditionChoice,
  countStatusRow,
  createPdfCountTool,
  DETECT_FIELD,
  MISMATCH_GONE_MESSAGE,
  memoryCountPlacement,
  type PdfCountRequest,
  type PdfCountToolStep,
} from './index'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const FOOT = 304.8
const DEG = Math.PI / 180
/** 1/4″ = 1′: real mm per paper mm. */
const RATIO = 48
let n = 0
const id = () => `szc4-${++n}`

/** A rectangle's corners: `w` along `deg`, `l` square to it, centered on `c` (paper mm). */
function corners(c: Point2, w: number, l: number, deg = 0): Point2[] {
  const cos = Math.cos(deg * DEG)
  const sin = Math.sin(deg * DEG)
  const at = (u: number, v: number) => ({ x: c.x + u * cos - v * sin, y: c.y + u * sin + v * cos })
  return [at(-w / 2, -l / 2), at(w / 2, -l / 2), at(w / 2, l / 2), at(-w / 2, l / 2)]
}

/** Page 1's linework: closed rectangles. */
function linework(rectangles: Point2[][]): PdfSnapContent {
  const segments = rectangles.flatMap((r) => r.map((p, i) => [p, r[(i + 1) % r.length]] as const))
  const count = segments.length
  const coords = new Float64Array(4 * count)
  segments.forEach(([a, b], i) => coords.set([a.x, a.y, b.x, b.y], 4 * i))
  const index = createLineworkIndex(
    {
      pageIndex: 0,
      segmentCount: count,
      coords,
      segmentGroups: new Int32Array(count).fill(-1),
      segmentArcs: new Int32Array(count).fill(-1),
      segmentFlags: new Uint8Array(count).fill(LINEWORK_START_VERTEX | LINEWORK_END_VERTEX),
      arcs: [],
      groups: [],
      tooDense: false,
      ...noJoinedLines(count),
    },
    () => undefined,
  )
  return { linework: (): LineworkState => ({ status: 'ready', index }) }
}

/** A 12″ × 24″ column turned 30° at (50, 50); a 24″ square at (100, 50); a 3′ square at (150, 50). */
const COLUMN = corners({ x: 50, y: 50 }, FOOT / RATIO, (2 * FOOT) / RATIO, 30)
const SQUARE = corners({ x: 100, y: 50 }, (2 * FOOT) / RATIO, (2 * FOOT) / RATIO)
const BIG = corners({ x: 150, y: 50 }, (3 * FOOT) / RATIO, (3 * FOOT) / RATIO)

function setup(options: { square?: boolean } = {}) {
  const history = markupHistory()
  const ids: Record<string, string> = {}
  const conditions = [
    ['rect', { countShape: 'rectangular', countWidthMm: FOOT, countLengthMm: 2 * FOOT }],
    ['round', { countShape: 'round', countDiameterMm: 1.5 * FOOT }],
    ...(options.square
      ? ([
          ['C2', { countShape: 'rectangular', countWidthMm: 2 * FOOT, countLengthMm: 2 * FOOT }],
        ] as const)
      : []),
  ] as const
  for (const [name, values] of conditions) {
    const result = runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-count', name, folderId: null, values: { ...values } },
        { onAdded: (added) => (ids[name] = added) },
      ),
    )
    expect(result.status).toBe('committed')
  }
  runPdfCommand(history, (candidate) => {
    candidate.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio: RATIO,
          source: { kind: 'preset', presetId: 'quarter' },
          format: defaultMeasureFormat('imperial'),
        },
        id,
      ),
    )
  })
  const contextOf = (document: PdfDocument): PdfToolContext => ({
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: id,
    snapContent: linework([COLUMN, SQUARE, BIG]),
  })
  const context = contextOf(history.document)
  const pointer = (p: Point2): PdfToolPointer => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
  })
  const move = (p: Point2): PdfToolEvent => ({ type: 'move', pointer: pointer(p) })
  const click = (p: Point2): PdfToolEvent => ({ type: 'click', pointer: pointer(p) })
  const typed = (field: string, value: string | boolean): PdfToolEvent => ({
    type: 'typed',
    input: { field, value },
  })
  return { history, context, contextOf, ids, move, click, typed }
}

/** Runs events through a fresh Count tool, collecting commits, edits and requests. */
function runner(context: PdfToolContext, typeId: string) {
  const tool = createPdfCountTool({
    memory: memoryMeasureTypeMemory(),
    seed: { typeId },
    placement: memoryCountPlacement(),
  })
  let state: CountState = tool.begin(context)
  const commits: PdfMarkupDraft[] = []
  const edits: { id: string; geometry: unknown }[] = []
  const requests: PdfCountRequest[] = []
  let error: string | undefined
  const send = (...events: PdfToolEvent[]) => {
    for (const event of events) {
      const step = tool.reduce(state, event, context) as PdfCountToolStep<CountState>
      state = step.state
      commits.push(...(step.commit ?? []))
      edits.push(...(step.edits ?? []))
      if (step.request) requests.push(step.request)
      error = step.error
    }
  }
  return {
    tool,
    send,
    commits,
    edits,
    requests,
    get state() {
      return state
    },
    get error() {
      return error
    },
  }
}

const geometryOf = (draft: PdfMarkupDraft) =>
  draft.geometry as { points: Point2[]; rotations?: number[] }
const typeOf = (draft: PdfMarkupDraft) =>
  (draft as { measurement?: { typeId: string } }).measurement?.typeId

describe('detect from drawing (SZC-4)', () => {
  it('places a click inside a column on its center at its angle, without a prompt', () => {
    const { context, ids, click } = setup()
    const run = runner(context, ids.rect)
    run.send(click({ x: 50.8, y: 51.5 }), { type: 'enter' })
    expect(run.requests).toEqual([])
    const geometry = geometryOf(run.commits[0])
    expect(geometry.points[0].x).toBeCloseTo(50, 9)
    expect(geometry.points[0].y).toBeCloseTo(50, 9)
    expect(geometry.rotations?.[0]).toBeCloseTo(30 * DEG, 9)
  })

  it('previews on the outline under the cursor, drawing it; Detect off places where clicked', () => {
    const { context, ids, move, click, typed } = setup()
    const run = runner(context, ids.rect)
    run.send(move({ x: 51, y: 49 }))
    const preview = run.tool.preview(run.state, context)
    const ghost = preview?.drafts.find((d) => d.id === NEXT_POINT_DRAFT_ID)
    const at = (ghost?.geometry as { points: Point2[] } | undefined)?.points[0] ?? {
      x: NaN,
      y: NaN,
    }
    expect(at.x).toBeCloseTo(50, 9)
    expect(at.y).toBeCloseTo(50, 9)
    expect(preview?.guides).toHaveLength(4)
    const detect = countStatusRow(run.state, context.document).row?.fields.find(
      (f) => 'field' in f && f.field === DETECT_FIELD,
    )
    expect(detect && 'on' in detect ? detect.on : null).toBe(true)
    run.send(typed(DETECT_FIELD, false), click({ x: 51, y: 49 }), { type: 'enter' })
    expect(geometryOf(run.commits[0]).points[0]).toEqual({ x: 51, y: 49 })
  })

  it('a size without a condition: the point keeps the active size, the prompt offers Create', () => {
    const { context, ids, click } = setup()
    const run = runner(context, ids.rect)
    run.send(click({ x: 101, y: 51 }))
    expect(run.state.points).toEqual([{ x: 100, y: 50 }])
    expect(run.requests).toHaveLength(1)
    const request = run.requests[0]
    if (request.kind !== 'mismatch') throw new Error('expected a mismatch')
    expect(request.mismatch.matchTypeId).toBeNull()
    expect(request.mismatch.actionLabel).toBe('Create condition')
    expect(request.mismatch.message).toMatch(/The outline is 2′-0″ × 2′-0″; rect is 1′-0″ × 2′-0″/)
    // A click on no outline drops the prompt.
    run.send(click({ x: 20, y: 120 }))
    expect(run.requests.at(-1)).toEqual({ kind: 'mismatch-gone' })
  })

  it('Use moves the point to the matching condition: saved once, with it, one undo step', () => {
    const { history, context, ids, click, typed } = setup({ square: true })
    const run = runner(context, ids.rect)
    run.send(click({ x: 50, y: 50 }), click({ x: 99, y: 49 }))
    const request = run.requests[0]
    if (request?.kind !== 'mismatch') throw new Error('expected a mismatch')
    expect(request.mismatch.matchTypeId).toBe(ids.C2)
    expect(request.mismatch.actionLabel).toBe('Use C2 – 2′-0″ × 2′-0″')
    run.send(typed(COUNT_CONDITION_FIELD, countConditionChoice(request.mismatch.seq, ids.C2)))
    // The run so far (one column) is finished with the active condition.
    expect(run.commits).toHaveLength(1)
    expect(typeOf(run.commits[0])).toBe(ids.rect)
    expect(geometryOf(run.commits[0]).points).toHaveLength(1)
    expect(run.state.setup.typeId).toBe(ids.C2)
    expect(run.requests.at(-1)).toEqual({ kind: 'mismatch-gone' })
    // An old answer is refused.
    run.send(typed(COUNT_CONDITION_FIELD, countConditionChoice(request.mismatch.seq, ids.C2)))
    expect(run.error).toBe(MISMATCH_GONE_MESSAGE)
    run.send({ type: 'enter' })
    expect(run.commits).toHaveLength(2)
    expect(typeOf(run.commits[1])).toBe(ids.C2)
    expect(geometryOf(run.commits[1]).points).toEqual([{ x: 100, y: 50 }])
    // Committed as the app does, the point's count is one undo step.
    const env = {
      history: () => history,
      author: { request: async () => 'Ann' },
      styles: context.styles,
      now: () => T0,
    }
    return commitMarkupDrafts(env, [run.commits[1]]).then((result) => {
      expect(result.status).toBe('committed')
      expect(history.document.records.markups).toHaveLength(1)
      history.undo()
      expect(history.document.records.markups).toHaveLength(0)
    })
  })

  it('Use continues a count of that condition on the page', () => {
    const { context, contextOf, ids, click, typed } = setup({ square: true })
    const document = structuredClone(context.document)
    const existing = createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        typeId: ids.C2,
        geometry: { points: [{ x: 120, y: 120 }] },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as PdfMarkup
    document.records.markups.push(existing)
    const run = runner(contextOf(document), ids.rect)
    run.send(click({ x: 101, y: 50 }))
    const request = run.requests[0]
    if (request?.kind !== 'mismatch') throw new Error('expected a mismatch')
    run.send(typed(COUNT_CONDITION_FIELD, countConditionChoice(request.mismatch.seq, ids.C2)))
    expect(run.commits).toHaveLength(0)
    expect(run.state.continuing?.markupId).toBe(existing.id)
    run.send({ type: 'enter' })
    expect(run.edits).toHaveLength(1)
    expect((run.edits[0].geometry as { points: Point2[] }).points).toEqual([
      { x: 120, y: 120 },
      { x: 100, y: 50 },
    ])
  })

  it('Create condition: a copy with the found size (one undo step), then the point moves to it', () => {
    const { history, contextOf, ids, click, typed } = setup()
    const run = runner(contextOf(history.document), ids.rect)
    run.send(click({ x: 100, y: 50 }))
    const request = run.requests[0]
    if (request?.kind !== 'mismatch') throw new Error('expected a mismatch')
    let added = ''
    const result = runPdfCommand(
      history,
      addSizedCountConditionMutation(
        request.mismatch.activeTypeId,
        request.mismatch.detection.footprint,
        request.mismatch.newName,
        { onAdded: (copy) => (added = copy) },
      ),
    )
    expect(result.status).toBe('committed')
    const copy = history.document.records.measurementTypes.find((t) => t.id === added)!
    expect(copy.name).toBe('2′-0″ × 2′-0″ rectangular')
    const footprint = countFootprintOf(copy)
    expect(footprint?.shape === 'rectangular' && footprint.widthMm).toBeCloseTo(2 * FOOT, 6)
    // The tool reads the document holding it (the app sends the answer once it does).
    const moved = runner(contextOf(history.document), ids.rect)
    moved.send(click({ x: 100, y: 50 }))
    const again = moved.requests[0]
    if (again?.kind !== 'mismatch') throw new Error('expected a mismatch')
    // The copy now matches: Use it.
    expect(again.mismatch.matchTypeId).toBe(added)
    moved.send(typed(COUNT_CONDITION_FIELD, countConditionChoice(again.mismatch.seq, added)))
    moved.send({ type: 'enter' })
    expect(typeOf(moved.commits[0])).toBe(added)
    history.undo()
    expect(history.document.records.measurementTypes.some((t) => t.id === added)).toBe(false)
  })
})

describe('snapping to filled shapes while placing (IL-76)', () => {
  /** The column of the condition's size filled (turned 30°) and a filled 24″ square, nothing stroked. */
  const filled = (context: PdfToolContext): PdfToolContext => {
    const index = fillIndex([{ points: COLUMN }, { points: SQUARE }])
    return { ...context, snapContent: { linework: () => ({ status: 'ready', index }) } }
  }

  it('a click beside a filled column of the condition’s size takes its center and angle', () => {
    const { context, ids, click } = setup()
    const run = runner(filled(context), ids.rect)
    // 0.8 mm beyond the column's long side (8 px at 0.1 mm per px): within the reach.
    const side = {
      x: 50 + Math.cos(30 * DEG) * (FOOT / RATIO / 2 + 0.8),
      y: 50 + Math.sin(30 * DEG) * (FOOT / RATIO / 2 + 0.8),
    }
    run.send(click(side), { type: 'enter' })
    expect(run.requests).toEqual([])
    const geometry = geometryOf(run.commits[0])
    expect(geometry.points[0].x).toBeCloseTo(50, 9)
    expect(geometry.points[0].y).toBeCloseTo(50, 9)
    expect(geometry.rotations?.[0]).toBeCloseTo(30 * DEG, 9)
  })

  it('a filled shape of another size beside the cursor does not take it; one under it does', () => {
    const { context, ids, click } = setup()
    const run = runner(filled(context), ids.rect)
    const half = FOOT / RATIO
    run.send(click({ x: 100 + half + 0.5, y: 50 }))
    expect(run.state.points).toEqual([{ x: 100 + half + 0.5, y: 50 }])
    expect(run.requests).toEqual([])
    // Inside the square: its center, with the mismatch prompt as for an outline.
    run.send(click({ x: 101, y: 51 }))
    expect(run.state.points.at(-1)).toEqual({ x: 100, y: 50 })
    expect(run.requests.at(-1)?.kind).toBe('mismatch')
  })

  it('too far from any shape, the point goes where clicked', () => {
    const { context, ids, click } = setup()
    const run = runner(filled(context), ids.rect)
    run.send(click({ x: 75, y: 50 }))
    expect(run.state.points).toEqual([{ x: 75, y: 50 }])
  })
})
