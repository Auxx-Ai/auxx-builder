/**
 * Snap relevance in the tools: the Snap to annotation switch read through the content (R6), Tab
 * reaching demoted targets and placing them (R5), picks following the floors (R3), the status
 * suffix (R8) and the tools' roles (R2, R9).
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../editor/snap/settings'
import { EMPTY_CANDIDATE_CYCLE } from '../../editor/snap/cycling'
import type { Point2 } from '../../geometry/vec2'
import { markupHistory } from '../commands/test-fixtures'
import { pdfSketchSessionKind } from '../measure/sketch/chains'
import { createPdfEditSketchTool } from '../measure/sketch/edit-sketch-tool'
import { PDF_CALIBRATE_TOOL, PDF_SCALE_REGION_TOOL } from '../tools/calibrate'
import { memoryMarkupStyleDefaults, pagePointer, type PdfToolContext } from '../tools/common'
import { createPdfFillAreaTool } from '../tools/fill/fill-area-tool'
import { toolSnapRole } from '../tools/host/use-pdf-tool-host'
import { cycledToolPointer } from '../tools/host/use-pdf-tool-snap-assist'
import { createPdfChainMeasureTool } from '../tools/measure/chain'
import { createPdfCountTool } from '../tools/measure/count'
import { createMeasureDimensionTool } from '../tools/measure/dimension'
import { PDF_SHAPE_TOOLS } from '../tools/shapes'
import { createDrawZoneTool } from '../tools/zone/draw-zone-tool'
import {
  createLineworkIndex,
  LINEWORK_END_VERTEX,
  LINEWORK_START_VERTEX,
  type PageLinework,
  noJoinedLines,
} from '../view/linework-cache'
import { pageToStack, stackPages } from '../view/page-layout'
import type { PdfSnapContent } from './content'
import {
  createPdfPointSnap,
  pdfPickFixedLines,
  pdfPickReference,
  pdfSnapCandidates,
  pdfSnapCycleChoice,
  pdfSnapLabel,
  pdfSnapMovingPoints,
  pdfSnapPoint,
  type PdfSnapQuery,
  relevanceModeOf,
  stepPdfSnapCycle,
} from './provider'
import type { PdfSnapRelevanceMode } from './relevance'
import { DEFAULT_PDF_LINEWORK_SNAP_OPTIONS } from './settings'
import { SNAP_CLASS } from './snap-class'

const BOTH = LINEWORK_START_VERTEX | LINEWORK_END_VERTEX

/** A page's linework of straight segments, no joined lines. */
function linework(pieces: { a: Point2; b: Point2 }[]): PageLinework {
  const n = pieces.length
  const coords = new Float64Array(4 * n)
  pieces.forEach((p, i) => coords.set([p.a.x, p.a.y, p.b.x, p.b.y], 4 * i))
  return {
    pageIndex: 0,
    segmentCount: n,
    coords,
    segmentGroups: new Int32Array(n).fill(-1),
    segmentArcs: new Int32Array(n).fill(-1),
    segmentFlags: new Uint8Array(n).fill(BOTH),
    arcs: [],
    groups: [],
    ...noJoinedLines(n),
    lineCount: 0,
    lines: new Float64Array(0),
    lineGroups: new Int32Array(0),
    lineFlags: new Uint8Array(0),
    segmentLines: new Int32Array(n).fill(-1),
    tooDense: false,
  }
}

// An 8 mm leader (annotation) and, apart, an 8 mm dimension line and a long wall (structure).
const LEADER = { a: { x: 100, y: 100 }, b: { x: 108, y: 100 } }
const DIMENSION = { a: { x: 100, y: 150 }, b: { x: 108, y: 150 } }
const WALL = { a: { x: 20, y: 200 }, b: { x: 180, y: 200 } }
const index = createLineworkIndex(linework([LEADER, DIMENSION, WALL]), () => undefined)
const CLASSES = Uint8Array.from([SNAP_CLASS.annotation, SNAP_CLASS.dimension, SNAP_CLASS.structure])

/** Content over the page, with the snap menu's Snap to annotation `mode` (absent: the default). */
const contentOf = (mode?: PdfSnapRelevanceMode): PdfSnapContent => ({
  linework: () => ({ status: 'ready', index }),
  snapClasses: () => CLASSES,
  ...(mode
    ? { lineworkOptions: () => ({ ...DEFAULT_PDF_LINEWORK_SNAP_OPTIONS, snapToAnnotation: mode }) }
    : {}),
})

const document = markupHistory().document
const query = (
  point: Point2,
  mmPerPixel: number,
  content: PdfSnapContent = contentOf(),
  extra: Partial<PdfSnapQuery> = {},
): PdfSnapQuery => ({ document, pageId: 'page-1', point, mmPerPixel, content, ...extra })

// Zoomed out the 8 mm leader is 16 px (nearest only, and Low is gone); zoomed in it is 160 px.
const OUT = 0.5
const IN = 0.05
const NEAR_LEADER = { x: 100.1, y: 100.1 }

describe('Snap to annotation (R6) through the content', () => {
  it('by zoom: the leader snaps zoomed in, named as annotation, and not zoomed out', () => {
    const zoomedIn = pdfSnapPoint(query(NEAR_LEADER, IN))
    expect(zoomedIn.glyph).toBe('endpoint')
    expect(zoomedIn.point).toEqual(LEADER.a)
    expect(zoomedIn.label).toBe('Endpoint · annotation')
    expect(pdfSnapPoint(query(NEAR_LEADER, OUT)).glyph).toBeNull()
  })

  it('Never leaves annotation out at every zoom; Always offers it zoomed out (short stroke rules stay)', () => {
    expect(relevanceModeOf(query(NEAR_LEADER, IN, contentOf('never')))).toBe('never')
    expect(pdfSnapPoint(query(NEAR_LEADER, IN, contentOf('never'))).glyph).toBeNull()
    expect(
      pdfSnapPoint(query(NEAR_LEADER, IN, contentOf('never'), { role: 'takeoff' })).glyph,
    ).toBeNull()
    // Count stays exempt (R12): the leader snaps zoomed out too, as under By zoom.
    expect(
      pdfSnapPoint(query(NEAR_LEADER, IN, contentOf('never'), { role: 'count' })).point,
    ).toEqual(LEADER.a)
    expect(pdfSnapPoint(query(NEAR_LEADER, OUT, contentOf('never'), { role: 'count' })).glyph).toBe(
      pdfSnapPoint(query(NEAR_LEADER, OUT, contentOf(), { role: 'count' })).glyph,
    )
    const always = pdfSnapPoint(query(NEAR_LEADER, OUT, contentOf('always')))
    // 16 px on screen: its nearest point only.
    expect(always.glyph).toBe('nearest')
    expect(always.label).toBe('Nearest · annotation')
    // The query's own mode wins over the menu's.
    expect(
      pdfSnapPoint(query(NEAR_LEADER, IN, contentOf('never'), { relevance: 'by-zoom' })).glyph,
    ).toBe('endpoint')
  })

  it('names no suffix on structure or unclassified lines', () => {
    expect(pdfSnapPoint(query({ x: 20.1, y: 200.1 }, OUT)).label).toBe('Endpoint')
    expect(pdfSnapLabel('endpoint', SNAP_CLASS.shx)).toBe('Endpoint · text')
    expect(pdfSnapLabel('midpoint', SNAP_CLASS.dimension)).toBe('Midpoint · dimension')
    expect(pdfSnapLabel('midpoint', SNAP_CLASS.line)).toBe('Midpoint')
    expect(pdfSnapLabel('midpoint', null)).toBe('Midpoint')
  })

  it('moved points follow the same rules and name the class', () => {
    const at = { x: 99.9, y: 99.9 }
    const moved = pdfSnapMovingPoints(query(at, IN), [{ key: 'p', point: at }], { x: 0, y: 0 })
    expect(moved.glyph).toBe('endpoint')
    expect(moved.label).toBe('Endpoint · annotation')
    expect(
      pdfSnapMovingPoints(query(at, OUT), [{ key: 'p', point: at }], { x: 0, y: 0 }).glyph,
    ).toBeNull()
    expect(
      pdfSnapMovingPoints(query(at, IN, contentOf('never')), [{ key: 'p', point: at }], {
        x: 0,
        y: 0,
      }).glyph,
    ).toBeNull()
  })
})

describe('Tab reaches demoted targets (R5)', () => {
  const zoomedOut = query(NEAR_LEADER, OUT)

  it('lists the demoted snaps after the offered ones, named', () => {
    expect(pdfSnapCandidates(zoomedOut)).toEqual([])
    const listed = pdfSnapCandidates(zoomedOut, { demoted: true })
    expect(listed[0]).toMatchObject({
      glyph: 'endpoint',
      point: LEADER.a,
      demoted: true,
      label: 'Endpoint · annotation',
    })
  })

  it('the first Tab takes a demoted first candidate instead of skipping it', () => {
    const collect = () => pdfSnapCandidates(zoomedOut, { demoted: true })
    const cycle = stepPdfSnapCycle(EMPTY_CANDIDATE_CYCLE, { x: 0, y: 0 }, 1, collect)
    expect(cycle.index).toBe(0)
    expect(pdfSnapCycleChoice(cycle)?.point).toEqual(LEADER.a)
    // An offered first candidate is the cursor's own snap: no choice until the next Tab.
    const offered = () => pdfSnapCandidates(query(NEAR_LEADER, IN), { demoted: true })
    const fresh = stepPdfSnapCycle(EMPTY_CANDIDATE_CYCLE, { x: 0, y: 0 }, 1, offered)
    expect(fresh.index).toBe(1)
    expect(pdfSnapCycleChoice({ ...fresh, index: 0 })).toBeNull()
  })

  it('the point snap port places the demoted Tab choice', () => {
    const snap = createPdfPointSnap({ content: () => contentOf() })
    expect(snap({ ...zoomedOut, cycle: 0 }).glyph).toBeNull()
    const tabbed = snap({ ...zoomedOut, cycle: 1 })
    expect(tabbed).toMatchObject({ point: LEADER.a, glyph: 'endpoint', cycled: true })
    expect(tabbed.label).toBe('Endpoint · annotation')
    expect(snap.cycling()).toBe(true)
  })

  it('a tool sent onto a demoted choice snaps through every target and lands on it', () => {
    const context: PdfToolContext = {
      document,
      stack: stackPages(document.pages, 0),
      hiddenLayerIds: new Set(),
      styles: memoryMarkupStyleDefaults(),
      snapContent: contentOf(),
    }
    const slot = context.stack.byId.get('page-1')!
    const [choice] = pdfSnapCandidates(zoomedOut, { demoted: true })
    const pointer = cycledToolPointer(
      { stack: pageToStack(slot, NEAR_LEADER), mmPerPixel: OUT },
      choice!,
      slot,
      DEFAULT_SNAP_SETTINGS,
    )
    expect(pointer.unfiltered).toBe(true)
    const has = (sample: ReturnType<typeof pagePointer>) =>
      !!sample?.targets.points.some(
        (p) => Math.hypot(p.point.x - LEADER.a.x, p.point.y - LEADER.a.y) < 1e-6,
      )
    expect(has(pagePointer(pointer, context, null))).toBe(true)
    expect(has(pagePointer({ ...pointer, unfiltered: false }, context, null))).toBe(false)
    // The engine at the chosen point with the choice's settings lands on it.
    const landed = pdfSnapPoint(
      { ...zoomedOut, point: choice!.point, unfiltered: true },
      { settings: pointer.snap },
    )
    expect(landed.point).toEqual(LEADER.a)
    expect(landed.label).toBe('Endpoint · annotation')
  })
})

describe('picks follow the floors (R3)', () => {
  const onLeader = { x: 104, y: 100.1 }

  it('a short annotation stroke is no reference zoomed out, and one zoomed in', () => {
    expect(pdfPickReference(query(onLeader, OUT))).toBeNull()
    expect(pdfPickReference(query(onLeader, IN))?.reference).toMatchObject({
      kind: 'segment',
      source: 'linework',
    })
    expect(pdfPickFixedLines(query(onLeader, OUT))).toEqual([])
    expect(pdfPickFixedLines(query(onLeader, IN))[0]).toMatchObject({ source: 'linework' })
    // Never: not even zoomed in.
    expect(pdfPickReference(query(onLeader, IN, contentOf('never')))).toBeNull()
  })

  it('the modify tools’ line picks and Mirror axis read the same', () => {
    const snap = createPdfPointSnap({ content: () => contentOf() })
    expect(snap.fixedLines(query(onLeader, OUT))).toEqual([])
    expect(snap.fixedLines(query(onLeader, IN))).toHaveLength(1)
    expect(snap.axis(query(onLeader, IN))?.source).toBe('linework')
    // Zoomed out the page edge is far: no axis.
    expect(snap.axis(query(onLeader, OUT))).toBeNull()
  })
})

describe('tool roles (R2, R9)', () => {
  it('each tool that snaps takes its role', () => {
    const role = (tool: Parameters<typeof toolSnapRole>[0], state: unknown = null) =>
      toolSnapRole(tool as never, state as never)
    expect(role(createPdfChainMeasureTool('measure-area'))).toBe('takeoff')
    expect(role(createPdfChainMeasureTool('measure-polylength'))).toBe('takeoff')
    expect(role(createPdfChainMeasureTool('measure-perimeter'))).toBe('takeoff')
    expect(role(createPdfCountTool())).toBe('count')
    expect(role(createPdfFillAreaTool())).toBe('takeoff')
    expect(role(createMeasureDimensionTool())).toBe('markup')
    expect(role(PDF_CALIBRATE_TOOL)).toBe('markup')
    expect(role(PDF_SCALE_REGION_TOOL)).toBe('markup')
    expect(role(PDF_SHAPE_TOOLS.polygon)).toBe('markup')
    expect(role(PDF_SHAPE_TOOLS.rectangle)).toBe('markup')
    // Zones are takeoff (R13): Draw zone and a zone's Edit sketch.
    expect(role(createDrawZoneTool())).toBe('takeoff')
    const editSketch = createPdfEditSketchTool('m')
    expect(role(editSketch, { sketch: { kind: 'measure-area' } })).toBe('takeoff')
    expect(role(editSketch, { sketch: { kind: 'polygon' } })).toBe('markup')
    expect(role(editSketch, { sketch: { kind: pdfSketchSessionKind('zone') } })).toBe('takeoff')
  })

  it('the page pointer takes the host’s role; a tool’s own wins', () => {
    const context: PdfToolContext = {
      document,
      stack: stackPages(document.pages, 0),
      hiddenLayerIds: new Set(),
      styles: memoryMarkupStyleDefaults(),
      snapContent: contentOf(),
    }
    const slot = context.stack.byId.get('page-1')!
    const at = { stack: pageToStack(slot, { x: 100.1, y: 150.1 }), mmPerPixel: IN }
    const onDimension = (sample: ReturnType<typeof pagePointer>) =>
      !!sample?.targets.points.some((p) => p.point.x === 100 && p.point.y === 150)
    expect(onDimension(pagePointer(at, context, null))).toBe(true)
    expect(onDimension(pagePointer({ ...at, role: 'takeoff' }, context, null))).toBe(false)
    expect(
      onDimension(pagePointer({ ...at, role: 'takeoff' }, context, null, null, 'markup')),
    ).toBe(true)
  })
})
