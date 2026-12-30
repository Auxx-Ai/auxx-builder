/**
 * Placing sized counts: the next point's footprint as a preview, Space and the typed Angle, Align
 * to linework (also for the turn grip), the rotation saved with the placed point, the session
 * memory and the detection hook.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../../editor/snap/settings'
import type { Point2 } from '../../../../geometry/vec2'
import { DEGREES_ERROR } from '../../../../units/angle'
import { runPdfCommand } from '../../../commands/history'
import { addConditionMutation } from '../../../commands/takeoff'
import { markupHistory, T0 } from '../../../commands/test-fixtures'
import type { PdfDocument } from '../../../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  defaultMeasureFormat,
} from '../../../model/factory'
import type { PdfMarkup } from '../../../model/markup'
import { validatePdfDocument } from '../../../model/validation'
import type { PdfSnapContent } from '../../../snap/content'
import {
  createLineworkIndex,
  LINEWORK_END_VERTEX,
  LINEWORK_HATCH,
  LINEWORK_START_VERTEX,
  type LineworkState,
  noJoinedLines,
} from '../../../view/linework-cache'
import { pageToStack, stackPages } from '../../../view/page-layout'
import {
  memoryMarkupStyleDefaults,
  PDF_SPACE_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
} from '../../common'
import { memoryMeasureTypeMemory } from '../chain/measure-tool-common'
import { lineworkAngleNear } from './count-placement'
import { NEXT_POINT_DRAFT_ID } from './count-tool'
import {
  ALIGN_FIELD,
  ANGLE_FIELD,
  type CountState,
  countGripEdit,
  countStatusRow,
  createPdfCountTool,
  memoryCountPlacement,
  type PdfCountDetect,
  type PdfCountPlacementMemory,
} from './index'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const FOOT = 304.8
const DEG = Math.PI / 180
let n = 0
const id = () => `szc3-${++n}`

/** A straight PDF line from `a` to `b` on page 1 as the tab's linework. */
function linework(segments: [Point2, Point2][], hatched: readonly number[] = []): PdfSnapContent {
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
  for (const i of hatched) index.linework.segmentFlags[i] |= LINEWORK_HATCH
  return { linework: (): LineworkState => ({ status: 'ready', index }) }
}

/** A line at 20° through (50, 50), 40 mm long. */
const SKEWED: [Point2, Point2] = [
  { x: 50 - 20 * Math.cos(20 * DEG), y: 50 - 20 * Math.sin(20 * DEG) },
  { x: 50 + 20 * Math.cos(20 * DEG), y: 50 + 20 * Math.sin(20 * DEG) },
]

/** A document with a 12″ × 24″ Rectangular and an 18″ Round condition, page 1 at 1/4″ = 1′. */
function setup(content?: PdfSnapContent) {
  const history = markupHistory()
  const ids: Record<string, string> = {}
  for (const [name, values] of [
    ['rect', { countShape: 'rectangular', countWidthMm: FOOT, countLengthMm: 2 * FOOT }],
    ['round', { countShape: 'round', countDiameterMm: 1.5 * FOOT }],
    ['symbol', {}],
  ] as const) {
    const result = runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-count', name, folderId: null, values: { ...values } },
        { onAdded: (added) => (ids[name] = added) },
      ),
    )
    expect(result.status).toBe('committed')
  }
  const document: PdfDocument = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'quarter' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: id,
    ...(content ? { snapContent: content } : {}),
  }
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
  return { document, context, ids, move, click, typed }
}

function run(
  context: PdfToolContext,
  typeId: string,
  events: PdfToolEvent[],
  options: { placement?: PdfCountPlacementMemory; detect?: PdfCountDetect } = {},
) {
  const tool = createPdfCountTool({
    memory: memoryMeasureTypeMemory(),
    seed: { typeId },
    placement: options.placement ?? memoryCountPlacement(),
    ...(options.detect ? { detect: options.detect } : {}),
  })
  let state: CountState = tool.begin(context)
  const commits = []
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    state = step.state
    commits.push(...(step.commit ?? []))
  }
  return { tool, state, commits }
}

const fieldsOf = (state: CountState, document: PdfDocument) =>
  countStatusRow(state, document).row?.fields ?? []

describe('placing sized counts (SZC-3)', () => {
  it('Space turns the next Rectangular point by 90°; the rotation is saved with the point', () => {
    const { context, ids, move, click } = setup()
    const space: PdfToolEvent = { type: 'typed', input: { field: PDF_SPACE_FIELD, value: true } }
    const placement = memoryCountPlacement()
    const { tool, state, commits } = run(
      context,
      ids.rect,
      [
        click({ x: 20, y: 20 }),
        move({ x: 40, y: 20 }),
        space,
        click({ x: 40, y: 20 }),
        { type: 'enter' },
      ],
      { placement },
    )
    expect(tool.space?.(state)).toBe(true)
    expect(commits).toHaveLength(1)
    const geometry = commits[0].geometry as { points: Point2[]; rotations?: number[] }
    expect(geometry.points).toHaveLength(2)
    expect(geometry.rotations?.[0]).toBe(0)
    expect(geometry.rotations?.[1]).toBeCloseTo(Math.PI / 2, 12)
    // The Angle is kept for the session, and shows in the bar.
    expect(placement.get().angleRad).toBeCloseTo(Math.PI / 2, 12)
    const angle = fieldsOf(state, context.document).find(
      (f) => 'field' in f && f.field === ANGLE_FIELD,
    )
    expect(angle && 'value' in angle ? angle.value : null).toBe('90°')
    expect(countStatusRow(state, context.document).prompt).toMatch(/Space turns it by 90°/)
    // A committed count with its rotations is valid.
    const document = structuredClone(context.document)
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-count',
          pageId: 'page-1',
          typeId: ids.rect,
          geometry: geometry,
          author: 'Ann',
          at: T0,
        },
        id,
      ) as PdfMarkup,
    )
    expect(validatePdfDocument(document)).toEqual([])
  })

  it('takes a typed Angle in degrees, counterclockwise and normalized; refuses another text', () => {
    const { context, ids, click, typed } = setup()
    const { state, commits } = run(context, ids.rect, [
      typed(ANGLE_FIELD, '30'),
      click({ x: 20, y: 20 }),
      typed(ANGLE_FIELD, '-90°'),
      click({ x: 40, y: 20 }),
      { type: 'enter' },
      typed(ANGLE_FIELD, 'abc'),
    ])
    const rotations = (commits[0].geometry as { rotations?: number[] }).rotations
    expect(rotations?.[0]).toBeCloseTo(30 * DEG, 12)
    expect(rotations?.[1]).toBeCloseTo(270 * DEG, 12)
    expect(state.error).toBe(DEGREES_ERROR)
    expect(state.angleRad).toBeCloseTo(270 * DEG, 12)
  })

  it('aligns to the nearest skewed PDF line, keeping the Angle’s quarter turn', () => {
    const { context, ids, move, click, typed } = setup(linework([SKEWED]))
    const space: PdfToolEvent = { type: 'typed', input: { field: PDF_SPACE_FIELD, value: true } }
    const placement = memoryCountPlacement()
    const { state, commits } = run(
      context,
      ids.rect,
      [
        typed(ALIGN_FIELD, true),
        move({ x: 50, y: 53 }),
        click({ x: 50, y: 53 }),
        space,
        click({ x: 52, y: 47 }),
        // Far from every line: the bar's Angle.
        click({ x: 120, y: 200 }),
        { type: 'enter' },
      ],
      { placement },
    )
    const rotations = (commits[0].geometry as { rotations?: number[] }).rotations ?? []
    expect(rotations[0]).toBeCloseTo(20 * DEG, 9)
    expect(rotations[1]).toBeCloseTo(110 * DEG, 9)
    expect(rotations[2]).toBeCloseTo(90 * DEG, 9)
    expect(placement.get().align).toBe(true)
    const align = fieldsOf(state, context.document).find(
      (f) => 'field' in f && f.field === ALIGN_FIELD,
    )
    expect(align && 'on' in align ? align.on : null).toBe(true)
  })

  it('previews the next footprint at the cursor with its rotation and no label', () => {
    const { context, ids, move, typed } = setup()
    const { tool, state } = run(context, ids.rect, [
      typed(ANGLE_FIELD, '45'),
      move({ x: 30, y: 30 }),
    ])
    const ghost = tool.preview(state, context)?.drafts.find((d) => d.id === NEXT_POINT_DRAFT_ID)
    expect(ghost?.kind).toBe('measure-count')
    const geometry = ghost?.geometry as { points: Point2[]; rotations?: number[] }
    expect(geometry.points[0].x).toBeCloseTo(30, 9)
    expect(geometry.points[0].y).toBeCloseTo(30, 9)
    expect(geometry.rotations?.[0]).toBeCloseTo(45 * DEG, 12)
    // An empty own label: no label.
    expect((ghost as { labelText?: string }).labelText).toBe('')
  })

  it('a Round count has a preview but no Angle, Align or Space; a Symbol count has neither', () => {
    const { context, ids, move, click } = setup()
    const round = run(context, ids.round, [move({ x: 30, y: 30 }), click({ x: 30, y: 30 })])
    expect(round.tool.space?.(round.state)).toBe(false)
    expect(
      fieldsOf(round.state, context.document).some(
        (f) => 'field' in f && (f.field === ANGLE_FIELD || f.field === ALIGN_FIELD),
      ),
    ).toBe(false)
    expect(round.state.rotations).toEqual([0])
    expect(
      round.tool.preview(round.state, context)?.drafts.some((d) => d.id === NEXT_POINT_DRAFT_ID),
    ).toBe(true)
    const symbol = run(context, ids.symbol, [move({ x: 30, y: 30 })])
    expect(symbol.tool.space?.(symbol.state)).toBe(false)
    expect(
      symbol.tool.preview(symbol.state, context)?.drafts.some((d) => d.id === NEXT_POINT_DRAFT_ID),
    ).toBe(false)
  })

  it('starts with the session’s Angle and Align', () => {
    const { context, ids } = setup()
    const placement = memoryCountPlacement({ angleRad: Math.PI / 2, align: true })
    const { state } = run(context, ids.rect, [], { placement })
    expect(state.angleRad).toBeCloseTo(Math.PI / 2, 12)
    expect(state.align).toBe(true)
  })

  it('a detect hook places the point on the outline’s center with its angle', () => {
    const { context, ids, click } = setup()
    const detect: PdfCountDetect = (query) => ({
      center: { x: query.point.x + 1, y: query.point.y + 2 },
      rotationRad: 15 * DEG,
      footprint: query.footprint,
    })
    const { commits } = run(context, ids.rect, [click({ x: 20, y: 20 }), { type: 'enter' }], {
      detect,
    })
    const geometry = commits[0].geometry as { points: Point2[]; rotations?: number[] }
    expect(geometry.points[0].x).toBeCloseTo(21, 9)
    expect(geometry.points[0].y).toBeCloseTo(22, 9)
    expect(geometry.rotations?.[0]).toBeCloseTo(15 * DEG, 12)
  })

  it('the turn grip snaps to the line’s quarters with Align on', () => {
    const { document, ids } = setup()
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        typeId: ids.rect,
        geometry: { points: [{ x: 50, y: 50 }] },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as PdfMarkup
    // A grip dragged to 104° with a line at 20°: within 10° of 110°, so it snaps there; 130° does not.
    const toward = (deg: number): Point2 => ({
      x: 50 + 10 * Math.cos((deg + 90) * DEG),
      y: 50 + 10 * Math.sin((deg + 90) * DEG),
    })
    const snapped = countGripEdit(markup, 'turn-0', toward(104), false, 20 * DEG) as {
      rotations?: number[]
    }
    expect(snapped.rotations?.[0]).toBeCloseTo(110 * DEG, 9)
    const free = countGripEdit(markup, 'turn-0', toward(130), false, 20 * DEG) as {
      rotations?: number[]
    }
    expect(free.rotations?.[0]).toBeCloseTo(130 * DEG, 9)
  })

  it('takes no angle from hatching: a 45° hatch stroke nearer than the column side is passed over', () => {
    const hatch: [Point2, Point2] = [
      { x: 45, y: 45 },
      { x: 55, y: 55 },
    ]
    const side: [Point2, Point2] = [
      { x: 40, y: 54 },
      { x: 60, y: 54 },
    ]
    const at = { x: 50, y: 50 }
    expect(lineworkAngleNear(linework([hatch, side]), 'p1', at, 10)).toBeCloseTo(Math.PI / 4, 9)
    expect(lineworkAngleNear(linework([hatch, side], [0]), 'p1', at, 10)).toBe(0)
  })
})
