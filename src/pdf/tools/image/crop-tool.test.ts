import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import { markupHistory, testMarkup } from '../../commands/test-fixtures'
import { croppedImageGeometry, uncroppedImageBox } from '../../markups/geometry/image'
import type { PdfMarkup } from '../../model/markup'
import type { PdfImageGeometry } from '../../model/stamp'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../common'
import {
  CROP_RESET_FIELD,
  type CropToolState,
  cropHandleAt,
  cropHandles,
  cropOfShown,
  draggedShownRect,
  pdfImageCropTool,
  shownOfCrop,
} from './crop-tool'

/** 400 × 200 px over a box of 80 × 40 mm at (100, 100): corners (60, 80) … (140, 120). */
const geometry = (extra: Partial<PdfImageGeometry> = {}): PdfImageGeometry => ({
  box: { center: { x: 100, y: 100 }, widthMm: 80, heightMm: 40, rotationDeg: 0 },
  assetId: 'a'.repeat(64),
  mediaType: 'image/png',
  pixelWidth: 400,
  pixelHeight: 200,
  ...extra,
})
const image = (extra: Partial<PdfImageGeometry> = {}) =>
  testMarkup('image', geometry(extra), 'img') as Extract<PdfMarkup, { kind: 'image' }>

function setup() {
  const { document } = markupHistory()
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => 'new',
  }
  const at = (p: Point2) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
  })
  return { context, at }
}

function run(markup: Extract<PdfMarkup, { kind: 'image' }>, events: PdfToolEvent[]) {
  const { context } = setup()
  const tool = pdfImageCropTool(markup)
  let state = tool.begin(context)
  const steps: PdfToolStep<CropToolState>[] = []
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    steps.push(step)
    state = step.state
  }
  return { tool, state, steps, context }
}

describe('the crop session (PIM-2)', () => {
  const { at } = setup()
  const drag = (from: Point2, to: Point2): PdfToolEvent[] => [
    { type: 'drag-start', pointer: at(from) },
    { type: 'drag', pointer: at(to) },
    { type: 'drag-end', pointer: at(to) },
  ]

  it('cuts by a side and a corner and commits one edit that keeps the picture in place', () => {
    // The right side from x = 140 to 120 (a quarter off), then the lower-left corner in and up.
    const { steps, state } = run(image(), [
      ...drag({ x: 140, y: 100 }, { x: 120, y: 100 }),
      ...drag({ x: 60, y: 80 }, { x: 80, y: 90 }),
      { type: 'enter' },
    ])
    expect(state.kept).toEqual({ left: 0.25, top: 0, right: 0.75, bottom: 0.75 })
    const last = steps.at(-1)
    expect(last).toMatchObject({ done: true })
    const [edit] = last?.edits ?? []
    expect(edit.id).toBe('img')
    const cropped = edit.geometry as PdfImageGeometry
    expect(cropped.crop).toEqual({ x: 0.25, y: 0, width: 0.5, height: 0.75 })
    expect(cropped.box).toMatchObject({ widthMm: 40, heightMm: 30, center: { x: 100, y: 105 } })
    expect(uncroppedImageBox(cropped)).toMatchObject({ center: { x: 100, y: 100 }, widthMm: 80 })
  })

  it('moves the kept part over the picture, inside its edges', () => {
    const start = image(croppedImageGeometry(geometry(), { x: 0, y: 0, width: 0.5, height: 1 }))
    // The kept left half dragged far right stops at the picture's right edge.
    const { state } = run(start, drag({ x: 80, y: 100 }, { x: 300, y: 130 }))
    expect(state.kept).toEqual({ left: 0.5, top: 0, right: 1, bottom: 1 })
  })

  it('keeps a least size, and a press off the kept part takes nothing', () => {
    expect(
      draggedShownRect(
        geometry().box,
        { left: 0, top: 0, right: 1, bottom: 1 },
        'e',
        { x: 140, y: 100 },
        { x: 0, y: 100 },
      ),
    ).toMatchObject({ left: 0, right: 0.01 })
    const { box } = geometry()
    const full = { left: 0, top: 0, right: 1, bottom: 1 }
    expect(cropHandleAt(box, full, { x: 140.5, y: 120.5 }, 0.1)).toBe('ne')
    expect(cropHandleAt(box, full, { x: 100, y: 80.4 }, 0.1)).toBe('s')
    expect(cropHandleAt(box, full, { x: 100, y: 100 }, 0.1)).toBe('move')
    expect(cropHandleAt(box, full, { x: 10, y: 10 }, 0.1)).toBeNull()
    expect(cropHandles(box, full).map((handle) => handle.at)[0]).toEqual({ x: 60, y: 120 })
    const { state, steps } = run(image(), drag({ x: 10, y: 10 }, { x: 50, y: 50 }))
    expect(state.kept).toEqual(full)
    expect(steps.every((step) => !step.edits)).toBe(true)
  })

  it('cancels without a change, steps back from a drag, and commits nothing when nothing changed', () => {
    const cancelled = run(image(), [
      ...drag({ x: 140, y: 100 }, { x: 120, y: 100 }),
      { type: 'escape' },
    ])
    expect(cancelled.steps.at(-1)).toMatchObject({ done: true })
    expect(cancelled.steps.at(-1)?.edits).toBeUndefined()
    const during = run(image(), [
      { type: 'drag-start', pointer: at({ x: 140, y: 100 }) },
      { type: 'drag', pointer: at({ x: 120, y: 100 }) },
      { type: 'escape' },
    ])
    expect(during.steps.at(-1)?.done).toBeUndefined()
    expect(during.state.kept.right).toBe(1)
    const same = run(image(), [{ type: 'enter' }])
    expect(same.steps[0]).toMatchObject({ done: true })
    expect(same.steps[0].edits).toBeUndefined()
  })

  it('opens a cropped image on its kept part and resets to the whole picture', () => {
    const start = image(croppedImageGeometry(geometry(), { x: 0.5, y: 0, width: 0.5, height: 1 }))
    const { tool, state, steps, context } = run(start, [
      { type: 'typed', input: { field: CROP_RESET_FIELD, value: true } },
      { type: 'enter' },
    ])
    const begun = tool.begin(context)
    expect(begun.kept).toEqual({ left: 0.5, top: 0, right: 1, bottom: 1 })
    expect(begun.whole).toMatchObject({ center: { x: 100, y: 100 }, widthMm: 80, heightMm: 40 })
    expect(tool.statusRow?.(begun, context, null)?.row?.fields).toHaveLength(1)
    expect(tool.statusRow?.(state, context, null)?.row?.fields).toHaveLength(0)
    const [edit] = steps.at(-1)?.edits ?? []
    expect((edit.geometry as PdfImageGeometry).crop).toBeUndefined()
    expect((edit.geometry as PdfImageGeometry).box).toMatchObject({ widthMm: 80, heightMm: 40 })
  })

  it('previews the whole picture dimmed, the kept part clear and eight handles', () => {
    const { tool, state, context } = run(image(), drag({ x: 140, y: 100 }, { x: 120, y: 100 }))
    const preview = tool.preview(state, context)
    expect(preview?.drafts.map((draft) => draft.style.opacity)).toEqual([0.3, 1])
    const [whole, kept] = preview?.drafts.map((draft) => draft.geometry as PdfImageGeometry) ?? []
    expect(whole.box.widthMm).toBe(80)
    expect(whole.crop).toBeUndefined()
    expect(kept.box.widthMm).toBe(60)
    expect(preview?.markers).toHaveLength(8)
    expect(preview?.guides).toHaveLength(4)
  })

  it('reads a flipped picture mirrored: its shown left is the stored right', () => {
    const flips = { flipX: true as const }
    const shown = { left: 0, top: 0, right: 0.25, bottom: 1 }
    expect(cropOfShown(shown, flips)).toEqual({ x: 0.75, y: 0, width: 0.25, height: 1 })
    expect(shownOfCrop(cropOfShown(shown, flips), flips)).toEqual(shown)
    // Cutting the shown right side of a flipped image keeps the stored right part.
    const { steps } = run(image({ flipX: true }), [
      ...drag({ x: 140, y: 100 }, { x: 100, y: 100 }),
      { type: 'enter' },
    ])
    const cropped = steps.at(-1)?.edits?.[0].geometry as PdfImageGeometry
    expect(cropped.crop).toEqual({ x: 0.5, y: 0, width: 0.5, height: 1 })
    expect(cropped.box.center).toEqual({ x: 80, y: 100 })
  })
})
