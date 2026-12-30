import { describe, expect, it } from 'vitest'
import { pageToBoard } from '../../../board/geometry'
import { applyAffine } from '../../../geometry/affine2'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import {
  beginRegionSketch,
  REGION_SKETCH_ROLE_FIELD,
  type RegionSketchOutline,
  type RegionSketchState,
  reduceRegionSketch,
  regionSketchPreview,
  regionSketchRoles,
  regionSketchValid,
} from '../../measure/sketch/region-sketch'
import { SKETCH_MODE_FIELD } from '../../measure/sketch/sketch-session'
import type { PdfToolEvent } from '../../tools/common'
import { pageToStack } from '../../view/page-layout'
import { clipSketchContext, clipSketchPointer, clipSketchScreenRight } from './clip-sketch-session'

const FREE = { ...DEFAULT_SNAP_SETTINGS, master: false }
const square = (x: number, y: number, size: number) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
]

function setup(outline: RegionSketchOutline, reasons?: (o: RegionSketchOutline) => string[]) {
  const document = markupHistory().document
  let n = 0
  const newId = () => `t${++n}`
  const context = clipSketchContext(document, 'page-1', undefined, newId)!
  const slot = context.stack.byId.get('page-1')!
  const pointer = (p: Point2) => ({ stack: pageToStack(slot, p), mmPerPixel: 0.1, snap: FREE })
  let state: RegionSketchState = beginRegionSketch({
    pageId: 'page-1',
    outline,
    newId,
    ...(reasons ? { reasons } : {}),
  })
  let finished: ReturnType<typeof reduceRegionSketch>['finished']
  let error: string | undefined
  const send = (...events: PdfToolEvent[]) => {
    for (const event of events) {
      const step = reduceRegionSketch(state, event, context)
      state = step.state
      if (step.finished) finished = step.finished
      error = step.error
    }
  }
  return {
    context,
    pointer,
    send,
    state: () => state,
    finished: () => finished,
    error: () => error,
  }
}

const typed = (field: string, value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field, value },
})

describe('Edit sketch on a clip (DB-9b)', () => {
  it.each([0, 30, 90, 200])(
    'knows the page direction that runs right on screen, a clip at %i degrees',
    (degrees) => {
      const toBoard = pageToBoard(
        {
          kind: 'polygon',
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 },
          ],
        },
        { x: 40, y: 70, zoom: 2, rotationDeg: degrees } as never,
      )
      const right = clipSketchScreenRight(toBoard)
      // A step along it moves furthest right on the board, and not up or down.
      const origin = applyAffine(toBoard, { x: 0, y: 0 })
      const step = applyAffine(toBoard, right)
      expect(step.x).toBeGreaterThan(origin.x)
      expect(step.y).toBeCloseTo(origin.y)
    },
  )

  it('opens on the outline and masks and gives them back on Enter, mask values kept', () => {
    const run = setup({
      loops: [square(0, 0, 100)],
      masks: [{ id: 'm1', loops: [square(20, 20, 20)], outline: { color: '#ff0000' } } as never],
    })
    expect(Object.values(regionSketchRoles(run.state()))).toEqual(['outline', 'mask'])
    expect(regionSketchValid(run.state())).toBe(true)
    expect(regionSketchPreview(run.state(), run.context)?.drafts.length).toBeGreaterThan(1)
    run.send({ type: 'enter' })
    const done = run.finished()!
    expect(done.loops).toHaveLength(1)
    expect(done.masks).toEqual([
      { id: 'm1', loops: [square(20, 20, 20)], outline: { color: '#ff0000' } },
    ])
  })

  it('draws a new mask with the role switch on Mask', () => {
    const run = setup({ loops: [square(0, 0, 100)], masks: [] })
    const click = (p: Point2): PdfToolEvent => ({ type: 'click', pointer: run.pointer(p) })
    run.send(
      typed(REGION_SKETCH_ROLE_FIELD, 'mask'),
      typed(SKETCH_MODE_FIELD, 'rectangle'),
      click({ x: 50, y: 50 }),
      click({ x: 70, y: 70 }),
      typed(SKETCH_MODE_FIELD, 'modify'),
      { type: 'enter' },
    )
    const done = run.finished()!
    expect(done.loops).toHaveLength(1)
    expect(done.masks).toHaveLength(1)
    expect(done.masks[0].loops[0]).toHaveLength(4)
  })

  it('refuses Finish with the caller’s reasons', () => {
    const run = setup(
      { loops: [square(0, 0, 100)], masks: [{ id: 'm1', loops: [square(200, 0, 10)] }] },
      (outline) => (outline.masks.length ? ['A mask lies outside the outline.'] : []),
    )
    expect(regionSketchValid(run.state())).toBe(false)
    run.send({ type: 'enter' })
    expect(run.finished()).toBeUndefined()
    expect(run.error()).toBe('A mask lies outside the outline.')
  })

  it('takes a board point back to the page through the clip placement', () => {
    const document = markupHistory().document
    const context = clipSketchContext(document, 'page-1', undefined, () => 'x')!
    const region = { kind: 'box' as const, box: { x: 10, y: 20, width: 50, height: 40 } }
    const toBoard = pageToBoard(region, { x: 300, y: -40, rotationDeg: 30, zoom: 2 }, 90)
    const page = { x: 33, y: 41 }
    const pointer = clipSketchPointer(toBoard, context.stack, applyAffine(toBoard, page), 0.5)
    const slot = context.stack.byId.get('page-1')!
    const back = pageToStack(slot, page)
    expect(pointer.stack.x).toBeCloseTo(back.x)
    expect(pointer.stack.y).toBeCloseTo(back.y)
    expect(pointer.mmPerPixel).toBeCloseTo(0.25)
  })
})
