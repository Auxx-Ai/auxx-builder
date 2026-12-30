/**
 * The PDF sketch session in the builder's look: the session's pink pen whatever the markup's style,
 * the selection and offending colours, the light fill of a valid sketch, the measurement for its
 * label only, the nodes and move grips, and a board clip's outline and masks.
 */
import { describe, expect, it } from 'vitest'
import { PDF_SKETCH_LOOK } from '../../../config/editor-policy'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { LIGHT_SCENE } from '../../../scene/scene-theme'
import { markupHistory } from '../../commands/test-fixtures'
import { measurementLook } from '../../markups/render/measurements'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
} from '../../tools/common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { createPdfEditSketchTool, type EditSketchState } from './edit-sketch-tool'
import {
  beginRegionSketch,
  REGION_SKETCH_ROLE_FIELD,
  type RegionSketchState,
  reduceRegionSketch,
  regionSketchPreview,
} from './region-sketch'
import { isMeasurementMarkup } from '../scale'
import {
  PDF_SKETCH_HOVER_DRAFT,
  PDF_SKETCH_INVALID_DRAFT,
  PDF_SKETCH_MEASURE_DRAFT,
  SKETCH_MODE_FIELD,
  SKETCH_MODIFY_FIELD,
} from './sketch-session'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]

/** An area in a green pen with a red fill: none of it may show in the session. */
function coloredArea(): PdfMarkup {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [room] }, author: 'Ann' },
    () => 'm1',
  ) as PdfMarkup
  return { ...markup, style: { ...markup.style, strokeColor: '#00aa00', fillColor: '#ff0000' } }
}

function setup(markup = coloredArea()) {
  const document = markupHistory([markup]).document
  const tool = createPdfEditSketchTool(markup.id)
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  const pointer = (p: Point2) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
  })
  const run = (events: PdfToolEvent[]) => {
    let state: EditSketchState = tool.begin(context)
    for (const event of events) state = tool.reduce(state, event, context).state
    return { state, preview: tool.preview(state, context)! }
  }
  return { context, pointer, run }
}

const typed = (field: string, value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field, value },
})

/** The session's own lines: every draft but the measurement's label and sketch dimensions. */
const lines = (preview: PdfToolPreview) =>
  preview.drafts.filter(
    (d) => d.id !== PDF_SKETCH_MEASURE_DRAFT && !d.id.startsWith('pdf-tool-draft-dimension'),
  )

describe('the session look (PSL-1)', () => {
  it('takes the light scene values, on paper in both themes (Q2)', () => {
    expect(PDF_SKETCH_LOOK.line).toBe(LIGHT_SCENE.sketchEdit)
    expect(PDF_SKETCH_LOOK.fill).toBe(LIGHT_SCENE.sketchEdit)
    expect(PDF_SKETCH_LOOK.selection).toBe(LIGHT_SCENE.selection)
    expect(PDF_SKETCH_LOOK.warning).toBe(LIGHT_SCENE.warning)
    expect(PDF_SKETCH_LOOK.fillOpacity).toBe(0.14)
  })

  it("draws the working chains in the session's pen, whatever the markup's style", () => {
    const { run } = setup()
    const { preview } = run([])
    const drawn = lines(preview)
    expect(drawn.length).toBeGreaterThan(0)
    for (const draft of drawn) {
      expect(draft.style.strokeColor).toBe(PDF_SKETCH_LOOK.line)
      expect(draft.style.fillColor).toBeNull()
      expect(draft.style.opacity).toBe(1)
      expect(draft.style.linePattern).toBe('solid')
    }
  })

  it('draws the rubber band in the pen too, and the modify overlay as marks, not drafts (TG5)', () => {
    const { pointer, run } = setup()
    const band = run([
      typed(SKETCH_MODE_FIELD, 'chain'),
      { type: 'click', pointer: pointer({ x: 130, y: 20 }) },
      { type: 'move', pointer: pointer({ x: 160, y: 40 }) },
    ]).preview
    expect(lines(band).length).toBeGreaterThan(1)
    for (const draft of lines(band)) expect(draft.style.strokeColor).toBe(PDF_SKETCH_LOOK.line)
    const moving = run([
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      typed(SKETCH_MODIFY_FIELD, 'move'),
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      { type: 'move', pointer: pointer({ x: 130, y: 40 }) },
    ]).preview
    expect(moving.modifyMarks?.lines).toHaveLength(1)
    for (const draft of lines(moving)) expect(draft.style.linePattern).not.toBe('dashed')
  })

  it('draws a selected segment in the selection colour and offending ones in the warning colour', () => {
    const { pointer, run } = setup()
    // Selected, the pointer moved off it (over it, it is selected and hovered).
    const selected = run([
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      { type: 'move', pointer: pointer({ x: 60, y: 60 }) },
    ]).preview
    const chosen = selected.drafts.filter((d) => d.style.strokeColor === PDF_SKETCH_LOOK.selection)
    expect(chosen).toHaveLength(1)
    expect(chosen[0].style.lineWidthMm).toBeCloseTo(
      PDF_SKETCH_LOOK.lineWidthMm * PDF_SKETCH_LOOK.activeWidth,
    )
    const crossing = run([
      typed(SKETCH_MODE_FIELD, 'rectangle'),
      { type: 'click', pointer: pointer({ x: 100, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 130, y: 50 }) },
      typed(SKETCH_MODE_FIELD, 'modify'),
    ]).preview
    const invalid = crossing.drafts.filter((d) => d.id.startsWith(PDF_SKETCH_INVALID_DRAFT))
    expect(invalid.length).toBeGreaterThan(0)
    for (const draft of invalid) expect(draft.style.strokeColor).toBe(PDF_SKETCH_LOOK.warning)
  })

  it('fills a valid sketch in the light pink, and nothing while it is invalid', () => {
    const { pointer, run } = setup()
    const valid = run([]).preview
    expect(valid.fills).toEqual([
      {
        rings: [expect.any(Array)],
        color: PDF_SKETCH_LOOK.fill,
        opacity: PDF_SKETCH_LOOK.fillOpacity,
      },
    ])
    const crossing = run([
      typed(SKETCH_MODE_FIELD, 'rectangle'),
      { type: 'click', pointer: pointer({ x: 100, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 130, y: 50 }) },
    ]).preview
    expect(crossing.fills).toBeUndefined()
  })

  it('keeps the measurement for its label, without its pen and fill (Q3)', () => {
    const { context, run } = setup()
    const measure = run([]).preview.drafts.find((d) => d.id === PDF_SKETCH_MEASURE_DRAFT)!
    expect(isMeasurementMarkup(measure)).toBe(true)
    if (!isMeasurementMarkup(measure)) return
    const look = measurementLook(context.document, measure)
    expect(look.strokeColor).toBeNull()
    expect(look.fillColor).toBeNull()
    expect(look.lines).not.toEqual([])
  })

  it("marks vertices with the builder's round handles, a selected one in the selection colour", () => {
    const { pointer, run } = setup()
    const roles = (preview: PdfToolPreview) => preview.markers.map((m) => m.role)
    const rest = run([]).preview
    expect(roles(rest).filter((r) => r === 'edit')).toHaveLength(4)
    const selected = run([
      { type: 'click', pointer: pointer({ x: 110, y: 110 }) },
      { type: 'escape' },
      { type: 'move', pointer: pointer({ x: 60, y: 60 }) },
    ]).preview
    expect(roles(selected).filter((r) => r === 'selected')).toHaveLength(1)
    expect(roles(selected).filter((r) => r === 'edit')).toHaveLength(3)
    expect(selected.markers.find((m) => m.role === 'selected')!.at).toEqual({ x: 110, y: 110 })
  })

  it('shows the move grip of a selected line, a hovered one faintly, in Modify only', () => {
    const { pointer, run } = setup()
    const grips = (preview: PdfToolPreview) => preview.moveGrips?.(0.1) ?? []
    expect(grips(run([]).preview)).toEqual([])
    const onTop = { type: 'click', pointer: pointer({ x: 30, y: 10 }) } as const
    expect(grips(run([onTop]).preview)).toEqual([{ at: { x: 60, y: 10 }, state: 'rest' }])
    expect(
      grips(run([onTop, { type: 'move', pointer: pointer({ x: 110, y: 35 }) }]).preview),
    ).toContainEqual({ at: { x: 110, y: 60 }, state: 'faint' })
    expect(grips(run([onTop, typed(SKETCH_MODE_FIELD, 'chain')]).preview)).toEqual([])
  })

  it('draws the lines at least the builder session line wide on screen', () => {
    const { run } = setup()
    expect(run([]).preview.minLinePx).toBe(PDF_SKETCH_LOOK.minLinePx)
  })
})

describe('board clips (PSL-2)', () => {
  const square = (x: number, y: number, size: number) => [
    { x, y },
    { x: x + size, y },
    { x: x + size, y: y + size },
    { x, y: y + size },
  ]

  function clip(): { state: RegionSketchState; context: PdfToolContext } {
    const { context } = setup()
    const state = beginRegionSketch({
      pageId: 'page-1',
      outline: { loops: [square(0, 0, 100)], masks: [{ id: 'k1', loops: [square(20, 20, 20)] }] },
    })
    return { state, context }
  }

  it('draws the outline solid pink without fill, and masks dashed pink with the light fill', () => {
    const { state, context } = clip()
    const preview = regionSketchPreview(state, context)!
    const loops = preview.drafts.filter((d) => d.kind === 'polygon')
    expect(loops).toHaveLength(2)
    const [outline, mask] = loops
    expect(outline.style).toMatchObject({
      strokeColor: PDF_SKETCH_LOOK.line,
      fillColor: null,
      linePattern: 'solid',
    })
    expect(mask.style).toMatchObject({
      strokeColor: PDF_SKETCH_LOOK.line,
      fillColor: null,
      linePattern: 'dashed',
    })
    // Only the mask is filled: the outline's loop is not (Q4).
    expect(preview.fills).toEqual([
      {
        rings: [square(20, 20, 20)],
        color: PDF_SKETCH_LOOK.fill,
        opacity: PDF_SKETCH_LOOK.fillOpacity,
      },
    ])
  })

  it('fills a mask drawn in the session', () => {
    const { state, context } = clip()
    const slot = context.stack.byId.get('page-1')!
    const pointer = (p: Point2) => ({ stack: pageToStack(slot, p), mmPerPixel: 0.1, snap: FREE })
    let next = state
    for (const event of [
      typed(REGION_SKETCH_ROLE_FIELD, 'mask'),
      typed(SKETCH_MODE_FIELD, 'rectangle'),
      { type: 'click', pointer: pointer({ x: 60, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 80, y: 80 }) },
    ] as PdfToolEvent[])
      next = reduceRegionSketch(next, event, { ...context, newId: next.newId }).state
    const fills = regionSketchPreview(next, context)!.fills!
    expect(fills).toHaveLength(1)
    expect(fills[0].rings).toHaveLength(2)
  })
})

describe('hover and selection states (owner, October 23)', () => {
  const hoverDraft = (preview: PdfToolPreview) =>
    preview.drafts.find((d) => d.id === PDF_SKETCH_HOVER_DRAFT)
  const at = (preview: PdfToolPreview, role: string) =>
    preview.markers.filter((m) => m.role === role).map((m) => m.at)

  it('takes the scene’s light hover and darker selection-hover blues', () => {
    expect(PDF_SKETCH_LOOK.hover).toBe(LIGHT_SCENE.hover)
    expect(PDF_SKETCH_LOOK.selectionHover).toBe(LIGHT_SCENE.selectionHover)
    expect(LIGHT_SCENE.selectionHover).toBe('#2875cc')
  })

  it('draws a line normal pink, hovered light blue and wider, selected blue, selected and hovered darker blue', () => {
    const { pointer, run } = setup()
    const onLine = pointer({ x: 110, y: 30 })
    const away = pointer({ x: 60, y: 60 })
    const width = PDF_SKETCH_LOOK.lineWidthMm * PDF_SKETCH_LOOK.activeWidth
    // Normal: no hover draft, every line pink.
    const normal = run([{ type: 'move', pointer: away }]).preview
    expect(hoverDraft(normal)).toBeUndefined()
    for (const d of lines(normal)) expect(d.style.strokeColor).toBe(PDF_SKETCH_LOOK.line)
    // Hovered.
    const hovered = run([{ type: 'move', pointer: onLine }]).preview
    expect(hoverDraft(hovered)?.style.strokeColor).toBe(PDF_SKETCH_LOOK.hover)
    expect(hoverDraft(hovered)?.style.lineWidthMm).toBeCloseTo(width)
    // Selected (the pointer away).
    const selected = run([
      { type: 'click', pointer: onLine },
      { type: 'move', pointer: away },
    ]).preview
    expect(hoverDraft(selected)).toBeUndefined()
    expect(
      lines(selected).filter((d) => d.style.strokeColor === PDF_SKETCH_LOOK.selection),
    ).toHaveLength(1)
    // Selected and hovered: one line, in the darker blue (not also in the selection blue).
    const both = run([
      { type: 'click', pointer: onLine },
      { type: 'move', pointer: onLine },
    ]).preview
    expect(hoverDraft(both)?.style.strokeColor).toBe(PDF_SKETCH_LOOK.selectionHover)
    expect(
      lines(both).filter((d) => d.style.strokeColor === PDF_SKETCH_LOOK.selection),
    ).toHaveLength(0)
  })

  it('hovers what a press takes: a vertex before its lines, a selected line’s move grip before the line', () => {
    const { pointer, run } = setup()
    // On the corner: the vertex is hovered, no line.
    const corner = run([{ type: 'move', pointer: pointer({ x: 110.3, y: 10.3 }) }]).preview
    expect(hoverDraft(corner)).toBeUndefined()
    expect(at(corner, 'hovered')).toEqual([{ x: 110, y: 10 }])
    // On the middle: the line, until it is selected and its grip takes the press.
    const middle = { type: 'move', pointer: pointer({ x: 60, y: 10.3 }) } as const
    expect(hoverDraft(run([middle]).preview)).toBeDefined()
    const gripped = run([{ type: 'click', pointer: pointer({ x: 30, y: 10 }) }, middle]).preview
    expect(gripped.moveGrips?.(0.1)).toEqual([{ at: { x: 60, y: 10 }, state: 'hover' }])
    // A selected vertex under the pointer: the darker blue.
    const both = run([
      { type: 'click', pointer: pointer({ x: 110, y: 10 }) },
      { type: 'escape' },
      { type: 'move', pointer: pointer({ x: 110.2, y: 10 }) },
    ]).preview
    expect(at(both, 'selected-hovered')).toEqual([{ x: 110, y: 10 }])
    expect(at(both, 'selected')).toHaveLength(0)
  })

  it('hovers nothing while a drawing tool is armed, and the line in a modify tool’s selection step', () => {
    const { pointer, run } = setup()
    const drawing = run([
      typed(SKETCH_MODE_FIELD, 'chain'),
      { type: 'move', pointer: pointer({ x: 110, y: 30 }) },
    ]).preview
    expect(hoverDraft(drawing)).toBeUndefined()
    // Move's selection step: the line under the pointer, even at its midpoint (a press selects it).
    const picking = run([
      typed(SKETCH_MODIFY_FIELD, 'move'),
      { type: 'move', pointer: pointer({ x: 60, y: 10.3 }) },
    ]).preview
    expect(hoverDraft(picking)?.style.strokeColor).toBe(PDF_SKETCH_LOOK.hover)
  })

  it('clears the hover when the pointer leaves the view', () => {
    const { pointer, run } = setup()
    const left = run([
      { type: 'move', pointer: pointer({ x: 110, y: 30 }) },
      { type: 'move', pointer: { ...pointer({ x: 110, y: 30 }), left: true } },
    ]).preview
    expect(hoverDraft(left)).toBeUndefined()
  })

  it('clears the hover off the pages', () => {
    const { pointer, run } = setup()
    const off = run([
      { type: 'move', pointer: pointer({ x: 110, y: 30 }) },
      { type: 'move', pointer: pointer({ x: -5000, y: -5000 }) },
    ]).preview
    expect(off === null || hoverDraft(off) === undefined).toBe(true)
  })
})
