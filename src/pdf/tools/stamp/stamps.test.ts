/**
 * Stamps, images and Snapshot: placement, the three tools, picture files, the snapshot cut and the
 * stamps' drawing, picking and grips.
 */
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { MM_PER_POINT } from '../../../units/paper'
import { markupHistory } from '../../commands/test-fixtures'
import { markupGripEdit, markupGrips } from '../../edit/grips'
import { markupDrawing } from '../../markups/geometry/drawing'
import { markupHit } from '../../markups/geometry/hits'
import { standardStampSizeMm } from '../../markups/geometry/stamp'
import { markupPicture } from '../../markups/render/markup-pictures'
import type { PdfDocument } from '../../model/document'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  type PdfMarkup,
} from '../../model/markup'
import { pdfMarkupErrors } from '../../model/markup-validation'
import type { PdfSignatureStampSource } from '../../model/stamp'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  commitMarkupDrafts,
  fixedMarkupAuthor,
  markupFromDraft,
  memoryMarkupStyleDefaults,
  PDF_SPACE_FIELD,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
} from '../common'
import {
  IMAGE_SKIP_FIELD,
  imagePixelSize,
  imageSizeMm,
  type PdfImageInput,
  pdfImageTool,
  pictureMediaType,
  placedImageDrafts,
  storeImageFile,
} from '../image'
import { sharpImageCodec, webpFile } from '../image/test-fixtures'
import {
  cutSnapshotPdf,
  PDF_SNAPSHOT_TOOL,
  type PdfSnapshotRegion,
  SNAPSHOT_SHAPE_FIELD,
  snapshotRegion,
  snapshotStampDraft,
  withSnapshotRequests,
} from '../snapshot'
import {
  cascadedBoxes,
  clickedBox,
  draggedBox,
  fittedSize,
  pdfStampTool,
  STAMP_STANDARD_FIELD,
  storeStampFile,
} from './index'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

function setup(document: PdfDocument = markupHistory().document) {
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
  }
  const at = (p: Point2, pageId = 'page-1', mmPerPixel = 0.1) => ({
    stack: pageToStack(context.stack.byId.get(pageId)!, p),
    mmPerPixel,
    snap: FREE,
  })
  return { context, at }
}

/** Runs events through a tool; returns the last state, every step and the commits. */
function run<S>(
  tool: {
    begin(c: PdfToolContext): S
    reduce(s: S, e: PdfToolEvent, c: PdfToolContext): { state: S; commit?: PdfMarkupDraft[] }
  },
  events: PdfToolEvent[],
  context: PdfToolContext,
) {
  let state = tool.begin(context)
  const steps: ReturnType<typeof tool.reduce>[] = []
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    steps.push(step)
    state = step.state
  }
  return { state, steps, commits: steps.flatMap((s) => s.commit ?? []) }
}

const ASSET = 'a'.repeat(64)
/** A PNG header of 400 × 200 pixels (signature and IHDR only). */
const png = (w = 400, h = 200) => {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, w)
  new DataView(b.buffer).setUint32(20, h)
  return b
}
/** A JPEG with an APP0 segment and a baseline frame header of 300 × 150. */
const jpeg = () =>
  new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x96, 0x01,
    0x2c, 0x03,
  ])

/** An asset port in memory. */
function memoryPort() {
  const stored = new Map<string, { bytes: Uint8Array; mime: string }>()
  let n = 0
  return {
    stored,
    async putAsset(bytes: Uint8Array, mime: string) {
      const id = String(++n).padStart(64, '0')
      stored.set(id, { bytes, mime })
      return { id }
    },
  }
}

/** Validation errors of a markup on the test document's first page. */
const markupErrors = (markup: PdfMarkup) =>
  pdfMarkupErrors(markup, {
    pageIds: new Set(['page-1']),
    statusIds: new Set([DEFAULT_MARKUP_STATUS_ID]),
    layerIds: new Set([DEFAULT_MARKUP_LAYER_ID]),
    measurementTypeKinds: new Map(),
  })
const markupOf = (draft: PdfMarkupDraft, id = 'm1'): PdfMarkup =>
  markupFromDraft(draft, { id, author: 'A', now: '2026-10-12T10:00:00.000Z' })

describe('picture placement', () => {
  it('fits a click to 90 % of the page and keeps the aspect ratio of a drag', () => {
    expect(fittedSize({ widthMm: 50, heightMm: 20 }, { widthMm: 210, heightMm: 297 })).toEqual({
      widthMm: 50,
      heightMm: 20,
    })
    const big = fittedSize({ widthMm: 1000, heightMm: 500 }, { widthMm: 200, heightMm: 300 })
    expect(big.widthMm).toBeCloseTo(180)
    expect(big.heightMm).toBeCloseTo(90)
    expect(
      clickedBox({ widthMm: 10, heightMm: 5 }, { widthMm: 100, heightMm: 100 }, { x: 3, y: 4 }),
    ).toEqual({ center: { x: 3, y: 4 }, widthMm: 10, heightMm: 5, rotationDeg: 0 })
    // A 2:1 picture dragged over 40 × 40 down-left: 40 × 20 from the press toward the release.
    expect(draggedBox({ widthMm: 2, heightMm: 1 }, { x: 100, y: 100 }, { x: 60, y: 60 })).toEqual({
      center: { x: 80, y: 90 },
      widthMm: 40,
      heightMm: 20,
      rotationDeg: 0,
    })
    expect(draggedBox({ widthMm: 2, heightMm: 1 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toMatchObject({
      widthMm: 10,
      heightMm: 5,
    })
    expect(draggedBox({ widthMm: 2, heightMm: 1 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeNull()
  })
})

describe('Stamp tool', () => {
  it('places a standard stamp at its size by a click, stays armed, and changes stamp in the bar', () => {
    const { context, at } = setup()
    const tool = pdfStampTool()
    const { commits, steps } = run(
      tool,
      [
        { type: 'move', pointer: at({ x: 50, y: 50 }) },
        { type: 'click', pointer: at({ x: 50, y: 50 }) },
        { type: 'typed', input: { field: STAMP_STANDARD_FIELD, value: 'rejected', commit: true } },
        { type: 'click', pointer: at({ x: 100, y: 150 }) },
      ],
      context,
    )
    expect(steps.every((step) => !('done' in step && step.done))).toBe(true)
    expect(commits).toHaveLength(2)
    const [approved, rejected] = commits
    if (approved.kind !== 'stamp' || rejected.kind !== 'stamp') throw new Error('not stamps')
    expect(approved.geometry.source).toEqual({ kind: 'standard', standardId: 'approved' })
    expect(approved.style.strokeColor).toBe('#008000')
    const size = standardStampSizeMm('approved')
    expect(approved.geometry.box.widthMm).toBeCloseTo(size.widthMm)
    expect(approved.geometry.box.center.x).toBeCloseTo(50)
    expect(rejected.geometry.source).toEqual({ kind: 'standard', standardId: 'rejected' })
    expect(rejected.style.strokeColor).toBe('#ff0000')
    expect(markupErrors(markupOf(rejected))).toEqual([])
  })

  it('Space turns the stamp 90°, shown in the preview and kept for the next one', () => {
    const { context, at } = setup()
    const tool = pdfStampTool()
    const space: PdfToolEvent = { type: 'typed', input: { field: PDF_SPACE_FIELD, value: true } }
    expect(tool.space?.(tool.begin(context))).toBe(true)
    const { commits, state } = run(
      tool,
      [
        { type: 'move', pointer: at({ x: 50, y: 50 }) },
        space,
        { type: 'click', pointer: at({ x: 50, y: 50 }) },
        { type: 'click', pointer: at({ x: 100, y: 150 }) },
        space,
        space,
        space,
        { type: 'click', pointer: at({ x: 100, y: 100 }) },
      ],
      context,
    )
    const size = standardStampSizeMm('approved')
    const box = (draft: PdfMarkupDraft) => {
      if (draft.kind !== 'stamp') throw new Error('not a stamp')
      return draft.geometry.box
    }
    expect(box(commits[0])).toEqual({ center: { x: 50, y: 50 }, ...size, rotationDeg: 90 })
    expect(box(commits[1]).rotationDeg).toBe(90)
    expect(box(commits[2]).rotationDeg).toBe(0)
    const turned = tool.reduce(state, space, context).state
    const [ghost] = tool.preview(turned, context)?.drafts ?? []
    expect(ghost).toMatchObject({ geometry: { box: { rotationDeg: 90 } } })
  })

  it('a turned stamp drags and fits by the sides it shows on the page', () => {
    const { context, at } = setup()
    const tool = pdfStampTool({
      source: { kind: 'snapshot', assetId: ASSET, mediaType: 'application/pdf' },
      naturalSizeMm: { widthMm: 30, heightMm: 10 },
    })
    const { commits } = run(
      tool,
      [
        { type: 'typed', input: { field: PDF_SPACE_FIELD, value: true } },
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 70, y: 70 }) },
        { type: 'drag-end', pointer: at({ x: 70, y: 70 }) },
      ],
      context,
    )
    // 20 × 60 mm on the page from the drag's corner: the box's own sides are 60 × 20.
    expect(commits[0]).toMatchObject({
      geometry: {
        box: { center: { x: 20, y: 40 }, widthMm: 60, heightMm: 20, rotationDeg: 90 },
      },
    })
    // Fitted to the page's sides swapped: 135 wide and 270 tall on a 200 × 300 page.
    expect(
      clickedBox(
        { widthMm: 1000, heightMm: 500 },
        { widthMm: 200, heightMm: 300 },
        { x: 0, y: 0 },
        90,
      ),
    ).toMatchObject({ widthMm: 270, heightMm: 135, rotationDeg: 90 })
  })

  it('places a snapshot stamp by a drag, with Bluebeam’s subject, and commits it', async () => {
    const history = markupHistory()
    const { context, at } = setup(history.document)
    const tool = pdfStampTool({
      source: { kind: 'snapshot', assetId: ASSET, mediaType: 'application/pdf' },
      naturalSizeMm: { widthMm: 30, heightMm: 10 },
    })
    const { commits } = run(
      tool,
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 70, y: 70 }) },
        { type: 'drag-end', pointer: at({ x: 70, y: 70 }) },
      ],
      context,
    )
    expect(commits).toHaveLength(1)
    const [draft] = commits
    if (draft.kind !== 'stamp') throw new Error('not a stamp')
    expect(draft.subject).toBe('Snapshot')
    expect(draft.geometry.box).toEqual({
      center: { x: 40, y: 20 },
      widthMm: 60,
      heightMm: 20,
      rotationDeg: 0,
    })
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('A'),
        styles: context.styles,
      },
      commits,
    )
    expect(result.status).toBe('committed')
    expect(history.document.records.markups[0].kind).toBe('stamp')
  })

  it('places a signature with its subject and offers Color for vector art only', () => {
    const { context, at } = setup()
    const signature = (art: PdfSignatureStampSource['art']) =>
      pdfStampTool({
        source: { kind: 'signature', name: 'Ann Lee', mark: 'initials', art },
        naturalSizeMm: { widthMm: 24, heightMm: 8 },
      })
    const drawn = signature({
      paint: 'stroke',
      width: 30,
      height: 10,
      strokeWidth: 1,
      paths: [[1, 1, 29, 9]],
    })
    const { commits, state } = run(
      drawn,
      [{ type: 'click', pointer: at({ x: 50, y: 50 }) }],
      context,
    )
    expect(commits).toHaveLength(1)
    const [draft] = commits
    if (draft.kind !== 'stamp') throw new Error('not a stamp')
    expect(draft.subject).toBe('Initials')
    expect(draft.geometry.box).toMatchObject({ widthMm: 24, heightMm: 8 })
    expect(markupErrors(markupOf(draft))).toEqual([])
    const fieldsOf = (row: ReturnType<NonNullable<typeof drawn.statusRow>> | undefined) =>
      row?.row?.fields.map((field) => ('field' in field ? field.field : field.kind))
    const row = drawn.statusRow?.(state, context, null)
    expect(row?.title).toBe('Initials')
    expect(fieldsOf(row)).toEqual(['style.line', 'style.opacityPct'])
    // A picture keeps its colors: no Color, as a custom stamp.
    const picture = signature({ assetId: ASSET, mediaType: 'image/png' })
    const pictureRow = picture.statusRow?.(picture.begin(context), context, null)
    expect(pictureRow?.title).toBe('Initials')
    expect(fieldsOf(pictureRow)).toEqual(['style.opacityPct'])
  })

  it('Escape ends a run; a drag in progress is dropped first', () => {
    const { context, at } = setup()
    const tool = pdfStampTool()
    const { steps } = run(
      tool,
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'escape' },
        { type: 'escape' },
      ],
      context,
    )
    expect(steps[1]).not.toHaveProperty('done')
    expect(steps[2]).toMatchObject({ done: true })
  })
})

describe('Image tool and picture files', () => {
  it('reads PNG and JPEG sizes and types from their headers', () => {
    expect(imagePixelSize(png())).toEqual({
      mediaType: 'image/png',
      pixelWidth: 400,
      pixelHeight: 200,
    })
    expect(imagePixelSize(jpeg())).toEqual({
      mediaType: 'image/jpeg',
      pixelWidth: 300,
      pixelHeight: 150,
    })
    expect(imagePixelSize(new Uint8Array([1, 2, 3]))).toBeNull()
    expect(pictureMediaType(new TextEncoder().encode('%PDF-1.4'))).toBe('application/pdf')
    expect(imageSizeMm({ pixelWidth: 96, pixelHeight: 48 })).toEqual({
      widthMm: 25.4,
      heightMm: 12.7,
    })
  })

  it('stores an image and places it once at its size', async () => {
    const port = memoryPort()
    const stored = await storeImageFile(port, png(), 'plan.png', sharpImageCodec)
    if (stored.status !== 'ok') throw new Error(stored.status)
    expect(port.stored.get(stored.image.assetId)?.mime).toBe('image/png')
    expect(await storeImageFile(port, new Uint8Array([1]), 'x.bin', sharpImageCodec)).toMatchObject(
      { status: 'refused' },
    )
    const { context, at } = setup()
    const { commits, steps } = run(
      pdfImageTool(stored.image),
      [{ type: 'click', pointer: at({ x: 100, y: 100 }) }],
      context,
    )
    expect(steps[0]).toMatchObject({ done: true })
    const [draft] = commits
    if (draft.kind !== 'image') throw new Error('not an image')
    expect(draft.geometry.box.widthMm).toBeCloseTo((400 / 96) * 25.4)
    expect(draft.geometry).toMatchObject({ pixelWidth: 400, pixelHeight: 200 })
    expect(markupErrors(markupOf(draft))).toEqual([])
  })

  const queued = (n: number): PdfImageInput[] =>
    Array.from({ length: n }, (_, i) => ({
      assetId: String(i + 1).padStart(64, 'b'),
      mediaType: 'image/png',
      pixelWidth: 96 * (i + 1),
      pixelHeight: 96,
      sizeMm: { widthMm: 25.4 * (i + 1), heightMm: 25.4 },
    }))

  it('places a queue of images one per click, with Skip, and ends after the last', () => {
    const { context, at } = setup()
    const tool = pdfImageTool(queued(4))
    const skip: PdfToolEvent = { type: 'typed', input: { field: IMAGE_SKIP_FIELD, value: true } }
    const click: PdfToolEvent = { type: 'click', pointer: at({ x: 100, y: 100 }) }
    const { commits, steps, state } = run(tool, [click, skip, click, click], context)
    // The first and third are placed, the second skipped, the fourth ends the run.
    expect(commits.map((draft) => draft.kind === 'image' && draft.geometry.pixelWidth)).toEqual([
      96,
      96 * 3,
      96 * 4,
    ])
    expect(steps.map((step) => 'done' in step && step.done)).toEqual([false, false, false, true])
    expect(commits[1].kind === 'image' && commits[1].geometry.box.widthMm).toBeCloseTo(25.4 * 3)
    expect(tool.statusRow?.(tool.begin(context), context, null)?.prompt).toMatch(/^Image 1 of 4\. /)
    expect(state.index).toBe(3)
    // Skip on the last image ends the run; Escape ends it at any image.
    expect(run(pdfImageTool(queued(1)), [skip], context).steps[0]).toMatchObject({ done: true })
    expect(run(tool, [click, { type: 'escape' }], context).steps[1]).toMatchObject({ done: true })
    // One image shows no queue.
    const single = pdfImageTool(queued(1))
    expect(single.statusRow?.(single.begin(context), context, null)?.prompt).toMatch(
      /^Click to place/,
    )
  })

  it('cascades several dropped images from the drop point, each fitted to the page', () => {
    const page = { id: 'page-1', widthMm: 200, heightMm: 100 }
    const boxes = cascadedBoxes(
      [
        { widthMm: 40, heightMm: 20 },
        { widthMm: 400, heightMm: 100 },
      ],
      page,
      { x: 50, y: 60 },
      8,
    )
    expect(boxes[0]).toEqual({
      center: { x: 50, y: 60 },
      widthMm: 40,
      heightMm: 20,
      rotationDeg: 0,
    })
    // Right and down (page mm has Y up), and no larger than 90 % of the page.
    expect(boxes[1].center).toEqual({ x: 58, y: 52 })
    expect(boxes[1].widthMm).toBeCloseTo(180)
    expect(boxes[1].heightMm).toBeCloseTo(45)
    const style = memoryMarkupStyleDefaults().read('image')
    const drafts = placedImageDrafts(queued(3), page, null, style)
    expect(drafts.map((draft) => draft.kind === 'image' && draft.geometry.box.center)).toEqual([
      { x: 100, y: 50 },
      { x: 108, y: 42 },
      { x: 116, y: 34 },
    ])
    expect(drafts.every((draft) => draft.pageId === 'page-1')).toBe(true)
  })

  it('stores a custom stamp from a PDF at its first page size, or from an image', async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage([144, 72])
    const port = memoryPort()
    const fromPdf = await storeStampFile(port, await pdf.save(), 'Our logo.pdf', sharpImageCodec)
    if (fromPdf.status !== 'ok' || 'standardId' in fromPdf.run) throw new Error('refused')
    expect(fromPdf.run.source).toMatchObject({
      kind: 'custom',
      name: 'Our logo',
      mediaType: 'application/pdf',
    })
    expect(fromPdf.run.naturalSizeMm.widthMm).toBeCloseTo(144 * MM_PER_POINT)
    const fromPng = await storeStampFile(port, png(), 'seal.png', sharpImageCodec)
    expect(fromPng).toMatchObject({ status: 'ok', run: { source: { mediaType: 'image/png' } } })
    expect(await storeStampFile(port, new Uint8Array([7]), 'x.txt', sharpImageCodec)).toMatchObject(
      { status: 'refused' },
    )
    // The same intake as an image markup: a WebP becomes a stamp of a stored JPEG.
    const fromWebp = await storeStampFile(port, await webpFile(false), 'seal.webp', sharpImageCodec)
    expect(fromWebp).toMatchObject({
      status: 'ok',
      run: { source: { name: 'seal', mediaType: 'image/jpeg' } },
    })
  })
})

describe('Snapshot', () => {
  it('hands the dragged region, clipped to the page, to the app and ends', () => {
    const { context, at } = setup()
    const requests: PdfSnapshotRegion[] = []
    const tool = withSnapshotRequests(PDF_SNAPSHOT_TOOL, (region) => requests.push(region))
    const { steps } = run(
      tool,
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 20 }) },
        { type: 'drag', pointer: at({ x: 250, y: 60 }) },
        { type: 'drag-end', pointer: at({ x: 250, y: 60 }) },
      ],
      context,
    )
    expect(requests).toEqual([{ pageId: 'page-1', x: 10, y: 20, widthMm: 200, heightMm: 40 }])
    expect(steps[2]).toMatchObject({ done: true })
    expect(
      snapshotRegion({ pageId: 'p', widthMm: 10, heightMm: 10 }, [
        { x: 1, y: 1 },
        { x: 1, y: 5 },
      ]),
    ).toBeNull()
  })

  it('draws a polygon region corner by corner and hands it over with its outline (owner, October 20)', () => {
    const { context, at } = setup()
    const requests: PdfSnapshotRegion[] = []
    const tool = withSnapshotRequests(PDF_SNAPSHOT_TOOL, (region) => requests.push(region))
    const { steps } = run(
      tool,
      [
        { type: 'typed', input: { field: SNAPSHOT_SHAPE_FIELD, value: 'polygon' } },
        { type: 'click', pointer: at({ x: 20, y: 20 }) },
        { type: 'click', pointer: at({ x: 80, y: 20 }) },
        { type: 'click', pointer: at({ x: 50, y: 70 }) },
        { type: 'enter' },
      ],
      context,
    )
    expect(requests).toEqual([
      {
        pageId: 'page-1',
        x: 20,
        y: 20,
        widthMm: 60,
        heightMm: 50,
        outline: [
          { x: 20, y: 20 },
          { x: 80, y: 20 },
          { x: 50, y: 70 },
        ],
      },
    ])
    expect(steps.at(-1)).toMatchObject({ done: true })
  })

  it('cuts the region into a one-page PDF of its size and drafts a snapshot stamp over it', async () => {
    const source = await PDFDocument.create()
    const page = source.addPage([595, 842])
    page.drawRectangle({ x: 10, y: 10, width: 100, height: 50 })
    const bytes = await source.save()
    const cut = await cutSnapshotPdf(bytes, 0, { x: 5, y: 5, widthMm: 60, heightMm: 30 })
    const read = await PDFDocument.load(cut)
    expect(read.getPageCount()).toBe(1)
    expect(read.getPage(0).getWidth()).toBeCloseTo(60 / MM_PER_POINT)
    expect(read.getPage(0).getHeight()).toBeCloseTo(30 / MM_PER_POINT)
    await expect(cutSnapshotPdf(bytes, 3, { x: 0, y: 0, widthMm: 1, heightMm: 1 })).rejects.toThrow(
      'not in this PDF',
    )

    // A polygon region clips the content to its outline, in the snapshot page's points.
    const content = async (pdf: Uint8Array) => {
      const doc = await PDFDocument.load(pdf)
      const contents = doc.getPage(0).node.Contents()
      const streams = contents instanceof PDFArray ? contents.asArray() : [contents]
      return streams
        .map((ref) => doc.context.lookup(ref as never))
        .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
        .map((stream) => new TextDecoder().decode(decodePDFRawStream(stream).decode()))
        .join('\n')
    }
    expect(await content(cut)).not.toMatch(/\bW\b/)
    const clipped = await content(
      await cutSnapshotPdf(bytes, 0, {
        x: 5,
        y: 5,
        widthMm: 60,
        heightMm: 30,
        outline: [
          { x: 5, y: 5 },
          { x: 65, y: 5 },
          { x: 35, y: 35 },
        ],
      }),
    )
    expect(clipped).toMatch(/^q\s+0 0 m\s+[\d.]+ 0 l\s+[\d.]+ [\d.]+ l\s+h\s+W\s+n/m)

    // A blank page (no `/Contents`) gives an empty snapshot that can itself be embedded.
    const blank = await PDFDocument.create()
    blank.addPage([595, 842])
    const empty = await cutSnapshotPdf(await blank.save(), 0, {
      x: 5,
      y: 5,
      widthMm: 60,
      heightMm: 30,
    })
    const host = await PDFDocument.create()
    const [embedded] = await host.embedPdf(empty, [0])
    expect(embedded.width).toBeCloseTo(60 / MM_PER_POINT)

    const document = markupHistory().document
    const port = memoryPort()
    const draft = await snapshotStampDraft({
      document,
      sourceBytes: bytes,
      region: { pageId: 'page-1', x: 5, y: 5, widthMm: 60, heightMm: 30 },
      port,
      styles: memoryMarkupStyleDefaults(),
    })
    if (draft.kind !== 'stamp') throw new Error('not a stamp')
    expect(draft.geometry.source).toMatchObject({ kind: 'snapshot', mediaType: 'application/pdf' })
    expect(draft.geometry.box).toEqual({
      center: { x: 35, y: 20 },
      widthMm: 60,
      heightMm: 30,
      rotationDeg: 0,
    })
    expect(draft.subject).toBe('Snapshot')
    expect([...port.stored.values()][0].mime).toBe('application/pdf')

    // `pageBytes` (the page with its markups flattened) is cut instead of the source file.
    const flattened = await snapshotStampDraft({
      document,
      sourceBytes: new Uint8Array(),
      pageBytes: bytes,
      region: { pageId: 'page-1', x: 5, y: 5, widthMm: 60, heightMm: 30 },
      port,
      styles: memoryMarkupStyleDefaults(),
    })
    expect(flattened.kind).toBe('stamp')

    // A polygon region saves its outline in box fractions (schema 51), clamped to the box; the
    // Snapshot tool's Type is written on the draft.
    const polygon = await snapshotStampDraft({
      document,
      sourceBytes: bytes,
      region: {
        pageId: 'page-1',
        x: 5,
        y: 5,
        widthMm: 60,
        heightMm: 30,
        outline: [
          { x: 5, y: 5 },
          { x: 65, y: 5 },
          { x: 35, y: 36 },
        ],
      },
      port,
      styles: memoryMarkupStyleDefaults(),
      markupTypeId: 'type-1',
    })
    if (polygon.kind !== 'stamp') throw new Error('not a stamp')
    expect(polygon.geometry.outline).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0.5, y: 1 },
    ])
    expect(polygon.markupTypeId).toBe('type-1')
    expect(draft.geometry.outline).toBeUndefined()

    // A new snapshot is white transparent unless its Type sets a color mode.
    expect(draft.geometry.colors).toEqual({ mode: 'none', whiteTransparent: true })
    const red = { mode: 'colorize', color: '#ff0000', whiteTransparent: true } as const
    const typed = await snapshotStampDraft({
      document,
      sourceBytes: bytes,
      region: { pageId: 'page-1', x: 5, y: 5, widthMm: 60, heightMm: 30 },
      port,
      styles: memoryMarkupStyleDefaults(),
      colors: red,
    })
    if (typed.kind !== 'stamp') throw new Error('not a stamp')
    expect(typed.geometry.colors).toEqual(red)
  })
})

describe('drawing, picking and grips of stamps and images', () => {
  const box = { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 20, rotationDeg: 0 }
  const standard = markupOf({
    kind: 'stamp',
    pageId: 'page-1',
    style: defaultStyle(),
    geometry: { box, source: { kind: 'standard', standardId: 'draft' } },
  })
  const image = markupOf({
    kind: 'image',
    pageId: 'page-1',
    style: defaultStyle(),
    geometry: { box, assetId: ASSET, mediaType: 'image/png', pixelWidth: 2, pixelHeight: 1 },
  })

  it('draws a standard stamp’s borders and word; a picture is only its box', () => {
    const drawing = markupDrawing(standard)
    expect(drawing.strokes).toHaveLength(2)
    expect(drawing.richText?.layout.glyphRuns.map((run) => run.text).join('')).toBe('DRAFT')
    expect(drawing.richText?.layout.overflow).toBe(false)
    expect(drawing.boxes).toHaveLength(1)
    expect(markupPicture(standard)).toBeNull()
    const picture = markupDrawing(image)
    expect(picture.strokes).toHaveLength(0)
    expect(picture.outline).toHaveLength(1)
    expect(markupPicture(image)).toEqual({ assetId: ASSET, mediaType: 'image/png' })
  })

  it('picks anywhere inside and resizes and moves with the box grips', () => {
    expect(markupHit(image, { x: 50, y: 50 }, 0.5)).not.toBeNull()
    expect(markupHit(image, { x: 200, y: 200 }, 0.5)).toBeNull()
    const grips = markupGrips(image, 0.1).map((grip) => grip.key)
    expect(grips).toContain('rotate')
    expect(grips).toContain('corner-2')
    const moved = markupGripEdit(image, 'move', { x: 60, y: 55 }, { mmPerPixel: 0.1 })
    expect(moved).toMatchObject({ box: { center: { x: 60, y: 55 } }, assetId: ASSET })
  })

  it('frames a snapshot as a rectangle, on a polygon snapshot’s outline (PSA-2)', () => {
    const source = { kind: 'snapshot', assetId: ASSET, mediaType: 'application/pdf' } as const
    const framed = (outline?: Point2[]) =>
      markupOf({
        kind: 'stamp',
        pageId: 'page-1',
        style: { ...defaultStyle(), fillColor: '#00ff00', lineWidthMm: 0.5 },
        geometry: { box, source, ...(outline ? { outline } : {}) },
      })
    const rectangle = markupDrawing(framed())
    expect(rectangle.fills).toHaveLength(1)
    expect(rectangle.strokes).toHaveLength(1)
    const triangle = framed([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0.5, y: 1 },
    ])
    const drawing = markupDrawing(triangle)
    expect(drawing.fills[0].ring).toEqual([
      { x: 30, y: 40 },
      { x: 70, y: 40 },
      { x: 50, y: 60 },
    ])
    expect(markupHit(triangle, { x: 50, y: 45 }, 0.1)).not.toBeNull()
    expect(markupHit(triangle, { x: 32, y: 58 }, 0.1)).toBeNull()
    // A custom stamp takes no fill.
    const custom = markupOf({
      kind: 'stamp',
      pageId: 'page-1',
      style: { ...defaultStyle(), fillColor: '#00ff00' },
      geometry: { box, source: { ...source, kind: 'custom', name: 'Logo' } },
    })
    expect(markupDrawing(custom).fills).toHaveLength(0)
  })
})

function defaultStyle() {
  return {
    strokeColor: '#ff0000',
    fillColor: null,
    opacity: 1,
    fillOpacity: 1,
    lineWidthMm: 0,
    linePattern: 'solid' as const,
  }
}
