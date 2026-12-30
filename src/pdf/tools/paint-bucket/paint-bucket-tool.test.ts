/**
 * The Paint bucket: its edges (markups as edges, Fill from, the gap in paper mm), the tool (click,
 * recolor, Alt-click, leaks, drags, bar) and Separate and Merged (pending picks, remove, step back,
 * Enter, double-click, Escape, `M`).
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { PdfHistory, runPdfCommand } from '../../commands/history'
import { addPdfMarkupType, setMarkupsTypeMutation } from '../../commands/markup-types'
import {
  addMarkupsMutation,
  deleteMarkupsMutation,
  updateMarkupsMutation,
} from '../../commands/markups'
import { markupHistory, testMarkup } from '../../commands/test-fixtures'
import { buildFaceMap } from '../../drawing/face-map'
import { DrawnPage } from '../../drawing/test-fixtures'
import type { FaceMapPageData } from '../../jobs/face-map'
import { NO_MARKUP_TYPE, type PdfMarkupTypeMemory } from '../../markup-types/tool-type'
import type { PdfMarkup } from '../../model/markup'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  FILL_OPACITY_FIELD,
  markupFromDraft,
  memoryMarkupStyleDefaults,
  PDF_KEY_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
} from '../common'
import { FILL_READY_FIELD, fillAreaPage, type PdfFillAreaSource } from '../fill/fill-area-tool'
import { bucketGapRealMm, markupEdgeSegments } from './bucket-edges'
import {
  memoryPaintBucketMemory,
  type PaintBucketOptions,
  restorePaintBucketPreference,
} from './paint-bucket-memory'
import {
  BUCKET_LOCKED_MESSAGE,
  BUCKET_OPEN_MESSAGE,
  BUCKET_READING_MESSAGE,
  bucketDroppedMessage,
  createPdfPaintBucketTool,
  PAINT_BUCKET_FILL_FROM_FIELD,
  PAINT_BUCKET_GAP_ATTENTION_CLASS,
  PAINT_BUCKET_GAP_FIELD,
  PAINT_BUCKET_MODE_FIELD,
  PAINT_BUCKET_TYPE_FIELD,
  type PaintBucketState,
  paintBucketPreview,
  paintBucketStatusFields,
  paintBucketStatusRow,
} from './paint-bucket-tool'

/**
 * Rooms A (20..70), B (70..120) and C (120..170) by 20..70 inside a border (5..205 by 5..120) on
 * page 1 (210 by 297); the wall between B and C has a 5 mm gap at y 40..45. Below the border the
 * page is empty (the markup tests draw there).
 */
function pageData(): FaceMapPageData {
  const drawn = new DrawnPage()
  const rect = (x0: number, y0: number, x1: number, y1: number) =>
    drawn.line(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      {},
      true,
    )
  rect(20, 20, 170, 70)
  drawn.segment(70, 20, 70, 70)
  drawn.segment(120, 20, 120, 40).segment(120, 45, 120, 70)
  rect(5, 5, 205, 120)
  return {
    runs: [],
    linework: drawn.linework(),
    titleBlockMm: null,
    views: [],
    scales: { views: [], sheet: 100 },
  }
}

/** A source with the page and every map at once (1 mm cells, keyed as asked). */
function memorySource(): PdfFillAreaSource {
  const page = fillAreaPage('doc-1|page-1', 'page-1', pageData())
  return {
    page: () => page,
    map: (request) => {
      const read = page.read()!
      const map = buildFaceMap({
        read,
        at: request.at,
        gapRealMm: request.gapRealMm,
        boundaries: request.boundaries,
        pageKey: request.pageKey,
        cellMm: 1,
        ...(request.drawing === false ? { drawing: false } : {}),
        ...(request.extent ? { extent: request.extent } : {}),
      })
      return { ...map, key: request.key }
    },
  }
}

const square = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

function fourLines(x0: number, y0: number, x1: number, y1: number, layerId?: string): PdfMarkup[] {
  const corners = square(x0, y0, x1, y1)
  return corners.map((a, i) => {
    const markup = testMarkup('line', {
      start: a,
      end: corners[(i + 1) % 4],
      lineEnds: ['none', 'none'],
    })
    return layerId ? { ...markup, layerId } : markup
  })
}

function setup(markups: PdfMarkup[] = [], hiddenLayerIds: Set<string> = new Set()) {
  const doc = structuredClone(markupHistory().document)
  doc.records.markups = markups
  for (const id of hiddenLayerIds) doc.layers.push({ ...doc.layers[0], id, name: `Layer ${id}` })
  const history = new PdfHistory(doc)
  const context = (): PdfToolContext => ({
    document: history.document,
    stack: stackPages(history.document.pages, 0),
    hiddenLayerIds,
    styles: memoryMarkupStyleDefaults(),
  })
  const pointer = (
    p: Point2,
    modifiers: { shift?: boolean; alt?: boolean } = {},
    pageId = 'page-1',
  ) => ({
    stack: pageToStack(context().stack.byId.get(pageId)!, p),
    mmPerPixel: 0.1,
    ...modifiers,
  })
  return { history, context, pointer }
}

/** A type memory of its own (tests). */
function memoryTypeMemory(): PdfMarkupTypeMemory & { saved: Map<string, string | null> } {
  const saved = new Map<string, string | null>()
  return {
    saved,
    read: (documentId, kind) => saved.get(`${documentId}|${kind}`) ?? null,
    write: (documentId, kind, typeId) => {
      saved.set(`${documentId}|${kind}`, typeId)
    },
  }
}

function tool(
  env: ReturnType<typeof setup>,
  options: Partial<PaintBucketOptions> = {},
  typeId: string | null = null,
  source: PdfFillAreaSource = memorySource(),
) {
  const memory = memoryPaintBucketMemory(options)
  const typeMemory = memoryTypeMemory()
  const bucket = createPdfPaintBucketTool({ source, memory, typeMemory, typeId })
  let state = bucket.begin(env.context())
  const send = (event: PdfToolEvent) => {
    const step = bucket.reduce(state, event, env.context())
    state = step.state
    return step
  }
  const click = (p: Point2, modifiers: { alt?: boolean } = {}) => {
    send({ type: 'move', pointer: env.pointer(p, modifiers) })
    return send({ type: 'click', pointer: env.pointer(p, modifiers) })
  }
  const drag = (points: Point2[]) => {
    send({ type: 'move', pointer: env.pointer(points[0]) })
    send({ type: 'drag-start', pointer: env.pointer(points[0]) })
    for (const p of points.slice(1, -1)) send({ type: 'drag', pointer: env.pointer(p) })
    return send({ type: 'drag-end', pointer: env.pointer(points[points.length - 1]) })
  }
  return {
    bucket,
    send,
    click,
    drag,
    memory,
    typeMemory,
    state: () => state as PaintBucketState,
  }
}

const boxOf = (points: readonly Point2[]) => ({
  minX: Math.min(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)),
  maxX: Math.max(...points.map((p) => p.x)),
  maxY: Math.max(...points.map((p) => p.y)),
})

const polygonBoxes = (step: { commit?: { kind: string; geometry: unknown }[] }) =>
  (step.commit ?? []).map((draft) => {
    expect(draft.kind).toBe('polygon')
    return boxOf((draft.geometry as { points: Point2[] }).points)
  })

const near = (box: ReturnType<typeof boxOf>, expected: [number, number, number, number]) => {
  expect(box.minX).toBeCloseTo(expected[0], 0)
  expect(box.minY).toBeCloseTo(expected[1], 0)
  expect(box.maxX).toBeCloseTo(expected[2], 0)
  expect(box.maxY).toBeCloseTo(expected[3], 0)
}

describe('Paint bucket edges (PB-1)', () => {
  it('fills a rectangle of four lines, on the lines', () => {
    const env = setup(fourLines(100, 150, 150, 200))
    const bucket = tool(env, { fillFrom: 'markups' })
    const [box] = polygonBoxes(bucket.click({ x: 125, y: 175 }))
    near(box, [100, 150, 150, 200])
  })

  it('fills a triangle of three lines out to its sharp tips', () => {
    // The cells stop short of a narrow tip; the outline still ends at the lines' crossing.
    const corners = [
      { x: 100, y: 150 },
      { x: 180, y: 160 },
      { x: 110, y: 200 },
    ]
    const lines = corners.map((a, i) =>
      testMarkup('line', { start: a, end: corners[(i + 1) % 3], lineEnds: ['none', 'none'] }),
    )
    const bucket = tool(setup(lines), { fillFrom: 'markups' })
    const step = bucket.click({ x: 130, y: 170 })
    const points = (step.commit![0].geometry as { points: Point2[] }).points
    expect(points).toHaveLength(3)
    for (const corner of corners)
      expect(points.some((p) => Math.hypot(p.x - corner.x, p.y - corner.y) < 0.01)).toBe(true)
  })

  it('takes a click made before the drawing is read once it is, and Escape drops it', () => {
    for (const escape of [false, true]) {
      const full = memorySource()
      let arrived = false
      const source: PdfFillAreaSource = { ...full, map: (r) => (arrived ? full.map(r) : null) }
      const bucket = tool(setup(), {}, null, source)
      expect(bucket.click({ x: 45, y: 45 }).commit).toBeUndefined()
      expect(bucket.state().error).toBe(BUCKET_READING_MESSAGE)
      if (escape) bucket.send({ type: 'escape' })
      arrived = true
      const step = bucket.send({ type: 'typed', input: { field: FILL_READY_FIELD, value: true } })
      expect(bucket.state().error).toBe('')
      if (escape) expect(step.commit).toBeUndefined()
      else near(polygonBoxes(step)[0], [20, 20, 70, 70])
    }
  })

  it('fills a pen loop', () => {
    const loop = Array.from({ length: 25 }, (_, i) => {
      const t = (2 * Math.PI * i) / 24
      return { x: 120 + 20 * Math.cos(t), y: 200 + 20 * Math.sin(t) }
    })
    const env = setup([testMarkup('pen', { strokes: [loop] })])
    const bucket = tool(env)
    const [box] = polygonBoxes(bucket.click({ x: 120, y: 200 }))
    expect(box.minX).toBeGreaterThan(98)
    expect(box.maxX).toBeLessThan(142)
    expect(box.maxX - box.minX).toBeGreaterThan(36)
  })

  it('leaves markups of a hidden layer out', () => {
    const env = setup(fourLines(100, 150, 150, 200, 'off'), new Set(['off']))
    const bucket = tool(env, { fillFrom: 'markups' })
    const step = bucket.click({ x: 125, y: 175 })
    expect(step.commit).toBeUndefined()
    expect(step.error).toBe(BUCKET_OPEN_MESSAGE)
  })

  it('stops a fill at an earlier fill', () => {
    // A fill over the left half of room A (no border): the next fill in A stops at its edge.
    const fill = testMarkup('polygon', { points: square(20, 20, 45, 70) })
    fill.style = { ...fill.style, strokeColor: null, fillColor: '#ff0000' }
    const env = setup([fill])
    const bucket = tool(env)
    const [box] = polygonBoxes(bucket.click({ x: 60, y: 45 }))
    near(box, [45, 20, 70, 70])
  })

  it('takes the visible lines of shapes only', () => {
    const text = testMarkup('text-box', {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
    } as never)
    expect(markupEdgeSegments(text)).toEqual([])
    const highlighter = testMarkup('highlighter', { strokes: [square(0, 0, 10, 10)] })
    expect(markupEdgeSegments(highlighter)).toEqual([])
    const bare = testMarkup('polygon', { points: square(0, 0, 10, 10) })
    bare.style = { ...bare.style, strokeColor: null, fillColor: null }
    expect(markupEdgeSegments(bare)).toEqual([])
    const filled = { ...bare, style: { ...bare.style, fillColor: '#00ff00' } }
    expect(markupEdgeSegments(filled)).toHaveLength(4)
  })

  it('reads the gap as paper mm whatever the scale', () => {
    expect(bucketGapRealMm(2, 100)).toBe(200)
    expect(bucketGapRealMm(2, 48)).toBe(96)
    expect(bucketGapRealMm(2, null)).toBe(200)
    expect(bucketGapRealMm(0, 100)).toBeNull()
  })
})

describe('Paint bucket tool (PB-2, PB-3)', () => {
  it('fills a room of the drawing on its lines', () => {
    const bucket = tool(setup())
    const step = bucket.click({ x: 45, y: 45 })
    near(polygonBoxes(step)[0], [20, 20, 70, 70])
    expect(step.commitOptions).toEqual({ rememberStyles: false })
    const draft = step.commit![0]
    expect(draft.style.fillColor).toBe('#4c9be8')
    expect(draft.style.strokeColor).toBeNull()
    expect(draft.style.opacity).toBeCloseTo(0.4)
  })

  it('closes gaps up to the gap on paper', () => {
    expect(
      polygonBoxes(tool(setup(), { gapPaperMm: 6 }).click({ x: 95, y: 30 }))[0].maxX,
    ).toBeCloseTo(120, 0)
    expect(
      polygonBoxes(tool(setup(), { gapPaperMm: 0 }).click({ x: 95, y: 30 }))[0].maxX,
    ).toBeCloseTo(170, 0)
  })

  it('refuses an open face with its leaks and the gap field highlighted', () => {
    const bucket = tool(setup())
    const step = bucket.click({ x: 100, y: 200 })
    expect(step.commit).toBeUndefined()
    expect(step.error).toBe(BUCKET_OPEN_MESSAGE)
    expect(paintBucketPreview(bucket.state())!.markers.length).toBeGreaterThan(0)
    const gap = paintBucketStatusFields(bucket.state()).find(
      (f) => 'field' in f && f.field === PAINT_BUCKET_GAP_FIELD,
    )
    expect(gap && 'className' in gap ? gap.className : '').toBe(PAINT_BUCKET_GAP_ATTENTION_CLASS)
  })

  it('recolors a closed markup clicked inside, one undo step; a locked one refuses', () => {
    const shape = testMarkup('rectangle', {
      box: { center: { x: 45, y: 45 }, widthMm: 20, heightMm: 20, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 5,
    } as never)
    const env = setup([shape])
    const bucket = tool(env, {
      style: { ...memoryPaintBucketMemory().read().style, fillColor: '#123456' },
    })
    const step = bucket.click({ x: 45, y: 45 })
    expect(step.commit).toBeUndefined()
    runPdfCommand(env.history, step.mutation!)
    const after = env.history.document.records.markups[0]
    expect(after.style.fillColor).toBe('#123456')
    // The fill's opacity; the line keeps its own.
    expect(after.style.fillOpacity).toBeCloseTo(0.4)
    expect(after.style.opacity).toBe(1)

    const locked = setup([{ ...shape, locked: true }])
    expect(tool(locked).click({ x: 45, y: 45 }).error).toBe(BUCKET_LOCKED_MESSAGE)
  })

  it('fills each part of a closed markup a line splits instead of recoloring it', () => {
    const shape = testMarkup('rectangle', {
      box: { center: { x: 45, y: 155 }, widthMm: 30, heightMm: 30, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 5,
    } as never)
    const across = testMarkup('line', {
      start: { x: 45, y: 140 },
      end: { x: 45, y: 170 },
      lineEnds: ['none', 'none'],
    })
    const bucket = tool(setup([shape, across]))
    near(polygonBoxes(bucket.click({ x: 38, y: 155 }))[0], [30, 140, 45, 170])
    near(polygonBoxes(bucket.click({ x: 52, y: 155 }))[0], [45, 140, 60, 170])
    const boxes = polygonBoxes(
      tool(setup([shape, across])).drag([
        { x: 38, y: 155 },
        { x: 52, y: 155 },
      ]),
    )
    expect(boxes).toHaveLength(2)

    // A line ending inside, or a shape wholly inside, splits nothing: the click recolors.
    const dangling = testMarkup('line', {
      start: { x: 45, y: 140 },
      end: { x: 45, y: 155 },
      lineEnds: ['none', 'none'],
    })
    const inner = testMarkup('polygon', { points: square(35, 145, 40, 150) })
    for (const other of [dangling, inner]) {
      const step = tool(setup([shape, other])).click({ x: 52, y: 162 })
      expect(step.commit).toBeUndefined()
      expect(step.mutation).toBeDefined()
    }
  })

  it('fills the face behind a markup with Alt', () => {
    const shape = testMarkup('polygon', { points: square(35, 35, 55, 55) })
    const bucket = tool(setup([shape]))
    near(polygonBoxes(bucket.click({ x: 45, y: 45 }, { alt: true }))[0], [20, 20, 70, 70])
  })

  it('ignores markups with Fill from Drawing only', () => {
    const bucket = tool(setup(fourLines(30, 30, 60, 60)), { fillFrom: 'drawing' })
    near(polygonBoxes(bucket.click({ x: 45, y: 45 }))[0], [20, 20, 70, 70])
  })

  it('fills each face a drag crosses at once in Separate', () => {
    const each = tool(setup(), { mode: 'separate', gapPaperMm: 6 })
    const boxes = polygonBoxes(
      each.drag([
        { x: 45, y: 45 },
        { x: 80, y: 45 },
        { x: 95, y: 45 },
      ]),
    )
    expect(boxes).toHaveLength(2)
    near(boxes[0], [20, 20, 70, 70])
    near(boxes[1], [70, 20, 120, 70])
  })

  it('remembers the bar', () => {
    const env = setup()
    const bucket = tool(env)
    bucket.send({ type: 'typed', input: { field: PAINT_BUCKET_MODE_FIELD, value: 'merged' } })
    bucket.send({ type: 'typed', input: { field: PAINT_BUCKET_FILL_FROM_FIELD, value: 'markups' } })
    bucket.send({ type: 'typed', input: { field: PAINT_BUCKET_GAP_FIELD, value: 1.5 } })
    bucket.send({ type: 'typed', input: { field: 'style.fillColor', value: '#00aa00' } })
    bucket.send({ type: 'typed', input: { field: 'style.fillColor', value: 'none' } })
    bucket.send({ type: 'typed', input: { field: FILL_OPACITY_FIELD, value: 35 } })
    const saved = bucket.memory.read()
    expect(saved.style.fillOpacity).toBe(0.35)
    expect(saved.mode).toBe('merged')
    expect(saved.fillFrom).toBe('markups')
    expect(saved.gapPaperMm).toBe(1.5)
    expect(saved.style.fillColor).toBe('#00aa00')
    const styled = paintBucketStatusFields(bucket.state()).some(
      (f) => 'field' in f && f.field === 'style.fillColor',
    )
    expect(styled).toBe(true)
    // A type that is not in the document is not taken.
    bucket.send({ type: 'typed', input: { field: PAINT_BUCKET_TYPE_FIELD, value: 'type-1' } })
    expect(bucket.state().typeId).toBeNull()
  })

  it('drops a drag on Escape, then leaves', () => {
    const env = setup()
    const bucket = tool(env)
    bucket.send({ type: 'move', pointer: env.pointer({ x: 45, y: 45 }) })
    bucket.send({ type: 'drag-start', pointer: env.pointer({ x: 45, y: 45 }) })
    expect(bucket.bucket.busy(bucket.state())).toBe(true)
    expect(bucket.send({ type: 'escape' }).done).toBeUndefined()
    expect(bucket.state().stroke).toBeNull()
    expect(bucket.send({ type: 'escape' }).done).toBe(true)
  })
})

describe('Paint bucket Separate and Merged (PB-5)', () => {
  const A = { x: 45, y: 45 }
  const B = { x: 95, y: 45 }
  const C = { x: 145, y: 45 }
  /** Merged with the B–C gap closed: A, B and C three rooms, A and B touching, C apart from A. */
  const merged = (markups: PdfMarkup[] = []) => {
    const env = setup(markups)
    return { env, bucket: tool(env, { mode: 'merged', gapPaperMm: 6 }) }
  }
  const picked = (bucket: ReturnType<typeof tool>) => bucket.state().pending?.labels.length ?? 0

  it('creates at once in Separate, a click and a drag each one step', () => {
    const bucket = tool(setup(), { gapPaperMm: 6 })
    expect(bucket.state().options.mode).toBe('separate')
    expect(polygonBoxes(bucket.click(A))).toHaveLength(1)
    expect(bucket.state().pending).toBeNull()
    expect(polygonBoxes(bucket.drag([B, C]))).toHaveLength(2)
  })

  it('keeps clicks and drags pending, then Enter fills them as one polygon', () => {
    const { bucket } = merged()
    expect(bucket.click(A).commit).toBeUndefined()
    expect(bucket.click(B).commit).toBeUndefined()
    expect(picked(bucket)).toBe(2)
    expect(bucket.bucket.finishesOnLeave!(bucket.state())).toBe(true)
    expect(bucket.bucket.busy(bucket.state())).toBe(true)
    const step = bucket.send({ type: 'enter' })
    const boxes = polygonBoxes(step)
    expect(boxes).toHaveLength(1)
    near(boxes[0], [20, 20, 120, 70])
    expect(step.commitOptions).toEqual({ rememberStyles: false })
    expect(bucket.state().pending).toBeNull()
    expect(bucket.bucket.finishesOnLeave!(bucket.state())).toBe(false)

    const dragged = merged().bucket
    expect(dragged.drag([A, { x: 80, y: 45 }, B]).commit).toBeUndefined()
    expect(picked(dragged)).toBe(2)
    near(polygonBoxes(dragged.send({ type: 'enter' }))[0], [20, 20, 120, 70])
  })

  it('removes a picked face on a click, with step back and redo inside the run', () => {
    const { env, bucket } = merged()
    bucket.click(A)
    bucket.click(B)
    // Over a picked face the cursor shows the remove badge.
    bucket.send({ type: 'move', pointer: env.pointer(A) })
    expect(bucket.bucket.toolCursor!(bucket.state())).toBe('select-remove')
    bucket.send({ type: 'move', pointer: env.pointer(C) })
    expect(bucket.bucket.toolCursor!(bucket.state())).toBe('fill')
    bucket.click(A)
    expect(picked(bucket)).toBe(1)
    expect(bucket.bucket.steps!(bucket.state())).toEqual({ back: true, forward: false })
    bucket.send({ type: 'step-back' })
    expect(picked(bucket)).toBe(2)
    expect(bucket.bucket.steps!(bucket.state())).toEqual({ back: true, forward: true })
    bucket.send({ type: 'step-forward' })
    expect(picked(bucket)).toBe(1)
    near(polygonBoxes(bucket.send({ type: 'enter' }))[0], [70, 20, 120, 70])
  })

  it('finishes on a double-click, its second click no pick', () => {
    const { env, bucket } = merged()
    bucket.click(A)
    bucket.click(B)
    // The double-click's second press on B: no toggle, then the double-click fills A and B.
    expect(
      bucket.send({ type: 'click', pointer: env.pointer(B), presses: 2 }).commit,
    ).toBeUndefined()
    expect(picked(bucket)).toBe(2)
    near(polygonBoxes(bucket.send({ type: 'double-click' }))[0], [20, 20, 120, 70])

    // A double-click on a picked face keeps it: its first click's removal is taken back.
    const again = merged().bucket
    again.click(A)
    again.click(B)
    again.click(B)
    expect(picked(again)).toBe(1)
    again.send({ type: 'click', pointer: env.pointer(B), presses: 2 })
    near(polygonBoxes(again.send({ type: 'double-click' }))[0], [20, 20, 120, 70])
  })

  it('drops the picks on Escape and stays armed; a second Escape leaves', () => {
    const { bucket } = merged()
    bucket.click(A)
    const step = bucket.send({ type: 'escape' })
    expect(step.done).toBeUndefined()
    expect(step.commit).toBeUndefined()
    expect(bucket.state().pending).toBeNull()
    expect(bucket.send({ type: 'escape' }).done).toBe(true)
  })

  it('makes two polygons in one step for two groups that do not touch', () => {
    const { bucket } = merged()
    bucket.click(A)
    bucket.click(C)
    const boxes = polygonBoxes(bucket.send({ type: 'enter' }))
    expect(boxes).toHaveLength(2)
    near(boxes[0], [20, 20, 70, 70])
    near(boxes[1], [120, 20, 170, 70])
  })

  it('finishes the picks when the tool is left or a press lands on another page', () => {
    const { env, bucket } = merged()
    bucket.click(A)
    const left = bucket.send({ type: 'finish' })
    expect(left.done).toBe(true)
    expect(polygonBoxes(left)).toHaveLength(1)

    const paged = merged().bucket
    paged.click(A)
    const away = paged.send({
      type: 'click',
      pointer: env.pointer({ x: 45, y: 45 }, {}, 'page-2'),
    })
    expect(away.commit?.map((draft) => draft.pageId)).toEqual(['page-1'])
    expect(paged.state().pageId).toBe('page-2')
  })

  it('does not pick on a recolor in Merged', () => {
    const shape = testMarkup('rectangle', {
      box: { center: { x: 145, y: 45 }, widthMm: 20, heightMm: 20, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 5,
    } as never)
    const { bucket } = merged([shape])
    bucket.click(A)
    const step = bucket.click(C)
    expect(step.mutation).toBeDefined()
    expect(step.commit).toBeUndefined()
    expect(picked(bucket)).toBe(1)
  })

  it('picks the faces behind a markup on Alt-click in Merged', () => {
    const shape = testMarkup('polygon', { points: square(35, 35, 55, 55) })
    const { env, bucket } = merged([shape])
    const step = bucket.click(A, { alt: true })
    expect(step.commit).toBeUndefined()
    expect(step.mutation).toBeUndefined()
    expect(picked(bucket)).toBeGreaterThan(0)
    bucket.send({ type: 'move', pointer: env.pointer(B) })
    near(polygonBoxes(bucket.send({ type: 'enter' }))[0], [20, 20, 70, 70])
  })

  it('toggles the mode on M and finishes picks pending first', () => {
    const { bucket } = merged()
    expect(bucket.bucket.keys!(bucket.state())).toEqual(['m'])
    bucket.click(A)
    bucket.click(B)
    const step = bucket.send({ type: 'typed', input: { field: PDF_KEY_FIELD, value: 'm' } })
    expect(polygonBoxes(step)).toHaveLength(1)
    expect(bucket.state().options.mode).toBe('separate')
    expect(bucket.memory.read().mode).toBe('separate')
    bucket.send({ type: 'typed', input: { field: PDF_KEY_FIELD, value: 'm' } })
    expect(bucket.state().options.mode).toBe('merged')
  })

  it('finds picks again on a new map and drops a shape no longer closed', () => {
    const lines = fourLines(100, 150, 150, 200)
    const { env, bucket } = merged(lines)
    bucket.click(A)
    bucket.click({ x: 125, y: 175 })
    expect(picked(bucket)).toBe(2)
    // Another gap: a new map, the picks found again by their points.
    bucket.send({ type: 'typed', input: { field: PAINT_BUCKET_GAP_FIELD, value: 5.5 } })
    expect(bucket.state().pending!.map.key).toBe(bucket.state().map!.key)
    expect(picked(bucket)).toBe(2)
    // One edge deleted: the four lines' square leaks and drops out.
    runPdfCommand(env.history, deleteMarkupsMutation([lines[0].id]))
    bucket.send({ type: 'move', pointer: env.pointer(A) })
    expect(picked(bucket)).toBe(1)
    expect(bucket.state().error).toBe(bucketDroppedMessage(1))
  })

  it('fills with the style picked while the picks wait, and shows Fill picks', () => {
    const { bucket } = merged()
    bucket.click(A)
    bucket.send({ type: 'typed', input: { field: 'style.fillColor', value: '#00aa00' } })
    expect(paintBucketPreview(bucket.state())!.drafts[0].style.fillColor).toBe('#00aa00')
    const row = paintBucketStatusRow(bucket.state())
    expect(row.prompt).toContain('Enter to fill (1)')
    expect(row.accept?.text).toBe('Fill picks')
    expect(bucket.send({ type: 'enter' }).commit![0].style.fillColor).toBe('#00aa00')
  })

  it('reads Cancel and Done, then Fill picks and Discard picks (tool-finish-button.md, TF-4)', () => {
    const { bucket } = merged()
    const idle = paintBucketStatusRow(bucket.state())
    expect([idle.cancel?.text, idle.cancel?.command]).toEqual(['Cancel', { run: 'end' }])
    expect([idle.accept?.text, idle.accept?.command]).toEqual(['Done', { run: 'end' }])
    bucket.click(A)
    const row = paintBucketStatusRow(bucket.state())
    expect([row.cancel?.text, row.cancel?.command]).toEqual([
      'Discard picks',
      { run: 'reset-draft' },
    ])
    expect([row.accept?.text, row.accept?.command.run]).toEqual(['Fill picks', 'enter'])
    expect(row.accept?.disabledReason).toBeUndefined()
    // The drop by its other name: the picks go, nothing is filled, the tool stays.
    const dropped = bucket.send({ type: 'drop-draft' })
    expect(dropped.done).toBeFalsy()
    expect(dropped.commit).toBeUndefined()
    expect(picked(bucket)).toBe(0)
    expect(paintBucketStatusRow(bucket.state()).accept?.text).toBe('Done')
  })

  it('ends on Enter with nothing picked (TF5)', () => {
    const { bucket } = merged()
    const step = bucket.send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.commit).toBeUndefined()
  })

  it('reads a version 1 preference: Click and Drag each as Separate, Drag merged as Merged', () => {
    const v1 = (mode: string) => restorePaintBucketPreference({ version: 1, mode, gapPaperMm: 3 })
    expect(v1('click').mode).toBe('separate')
    expect(v1('drag-each').mode).toBe('separate')
    expect(v1('drag-merged').mode).toBe('merged')
    expect(v1('drag-merged').gapPaperMm).toBe(3)
    expect(restorePaintBucketPreference({ version: 2, mode: 'merged' }).mode).toBe('merged')
    expect(restorePaintBucketPreference({ version: 3, mode: 'merged' }).mode).toBe('separate')
  })
})

describe('Paint bucket Type field (PB8, PB9)', () => {
  /** A polygon type "Wet area" (green, 25 %) and a cloud type in the document. */
  function typed(markups: PdfMarkup[] = []) {
    const env = setup(markups)
    const wet = addPdfMarkupType(env.history, 'polygon', 'Wet area', {
      style: {
        strokeColor: null,
        fillColor: '#00aa00',
        opacity: 0.25,
        fillOpacity: 0.25,
        lineWidthMm: 0.35,
        linePattern: 'solid',
      },
    }).typeId!
    addPdfMarkupType(env.history, 'cloud', 'Cloud type')
    return { env, wet }
  }

  it('lists polygon types after None and hides the style row while one is picked', () => {
    const { env, wet } = typed()
    const bucket = tool(env)
    const fields = () => paintBucketStatusFields(bucket.state(), env.history.document)
    const type = fields().find(
      (f) => 'field' in f && f.field === PAINT_BUCKET_TYPE_FIELD,
    ) as unknown as {
      value: string
      options: { value: string; label: string }[]
    }
    expect(type.value).toBe(NO_MARKUP_TYPE)
    expect(type.options.map((o) => o.label)).toEqual(['None', 'Wet area'])
    expect(fields().some((f) => 'field' in f && f.field === 'style.fillColor')).toBe(true)
    bucket.send({ type: 'typed', input: { field: PAINT_BUCKET_TYPE_FIELD, value: wet } })
    expect(bucket.state().typeId).toBe(wet)
    expect(fields().some((f) => 'field' in f && f.field === 'style.fillColor')).toBe(false)
    // Remembered per document (MT9), None too.
    expect(bucket.typeMemory.read(env.history.document.documentId, 'polygon')).toBe(wet)
    bucket.send({ type: 'typed', input: { field: PAINT_BUCKET_TYPE_FIELD, value: NO_MARKUP_TYPE } })
    expect(bucket.state().typeId).toBeNull()
    expect(bucket.typeMemory.saved.get(`${env.history.document.documentId}|polygon`)).toBeNull()
  })

  it('fills with the type and the fill follows it', () => {
    const { env, wet } = typed()
    const bucket = tool(env, {}, wet)
    const step = bucket.click({ x: 45, y: 45 })
    const draft = step.commit![0]
    expect(draft.markupTypeId).toBe(wet)
    expect(draft.style.fillColor).toBe('#00aa00')
    expect(draft.style.opacity).toBeCloseTo(0.25)
    const markup = markupFromDraft(draft, {
      id: 'fill-1',
      author: 'Me',
      now: '2026-10-25T00:00:00.000Z',
    })
    expect(runPdfCommand(env.history, addMarkupsMutation([markup]))).toMatchObject({
      status: 'committed',
    })
    const added = env.history.document.records.markups.find((m) => m.id === 'fill-1')!
    expect(added.markupTypeId).toBe(wet)
    expect(added.ownStyle).toBeUndefined()
    expect(added.subject).toBe('Wet area')
  })

  it('reads a type deleted since as None', () => {
    const { env } = typed()
    const bucket = tool(env, {}, 'gone')
    const draft = bucket.click({ x: 45, y: 45 }).commit![0]
    expect(draft.markupTypeId).toBeUndefined()
    expect(draft.style.fillColor).toBe('#4c9be8')
  })

  it('makes a clicked polygon follow the type, its own fill given up', () => {
    const shape = testMarkup('polygon', { points: square(35, 35, 55, 55) })
    shape.style = { ...shape.style, fillColor: '#ff0000', opacity: 1 }
    const { env, wet } = typed([shape])
    const bucket = tool(env, {}, wet)
    const step = bucket.click({ x: 45, y: 45 })
    expect(step.commit).toBeUndefined()
    runPdfCommand(env.history, step.mutation!)
    const after = env.history.document.records.markups.find((m) => m.id === shape.id)!
    expect(after.markupTypeId).toBe(wet)
    expect(after.style.fillColor).toBe('#00aa00')
    expect(after.ownStyle ?? []).not.toContain('fillColor')
    // Clicked again: nothing to do.
    expect(tool(env, {}, wet).click({ x: 45, y: 45 }).mutation).toBeUndefined()
  })

  it('gives up a polygon’s own fill opacity and keeps its line’s', () => {
    const shape = testMarkup('polygon', { points: square(35, 35, 55, 55) })
    const { env, wet } = typed([shape])
    runPdfCommand(env.history, setMarkupsTypeMutation([shape.id], wet))
    runPdfCommand(
      env.history,
      updateMarkupsMutation([shape.id], { style: { opacity: 0.7, fillOpacity: 0.9 } }),
    )
    const step = tool(env, {}, wet).click({ x: 45, y: 45 })
    runPdfCommand(env.history, step.mutation!)
    const after = env.history.document.records.markups.find((m) => m.id === shape.id)!
    expect(after.ownStyle).toEqual(['opacity'])
    expect(after.style).toMatchObject({ opacity: 0.7, fillOpacity: 0.25 })
  })

  it("gives another closed kind the type's fill as its own value", () => {
    const shape = testMarkup('rectangle', {
      box: { center: { x: 45, y: 45 }, widthMm: 20, heightMm: 20, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 5,
    } as never)
    const { env, wet } = typed([shape])
    const step = tool(env, {}, wet).click({ x: 45, y: 45 })
    runPdfCommand(env.history, step.mutation!)
    const after = env.history.document.records.markups.find((m) => m.id === shape.id)!
    expect(after.markupTypeId).toBeUndefined()
    expect(after.style.fillColor).toBe('#00aa00')
    expect(after.style.fillOpacity).toBeCloseTo(0.25)
    expect(after.style.opacity).toBe(1)
  })

  it("tints the hover in the type's fill", () => {
    const { env, wet } = typed()
    const bucket = tool(env, {}, wet)
    bucket.send({ type: 'move', pointer: env.pointer({ x: 45, y: 45 }) })
    const preview = paintBucketPreview(bucket.state(), env.history.document)!
    expect(preview.drafts[0].style.fillColor).toBe('#00aa00')
  })
})
