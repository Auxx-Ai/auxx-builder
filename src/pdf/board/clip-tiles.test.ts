import type { Texture } from 'three'
import { describe, expect, it, vi } from 'vitest'
import type { PdfReader } from '../../integrations/pdf/reader'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import type { PageTileCache } from '../view/page-tile-cache'
import { PREVIEW_PX_PER_MM, type TileJob } from '../view/tile-schedule'
import { type Affine2, invertAffine, multiplyAffine } from '../../geometry/affine2'
import {
  CLIP_TILES,
  ClipTileLayer,
  type ClipTileContext,
  type ClipTileRequest,
  clipSlot,
  clipTileJobs,
  clipTileLevel,
  imageToStack,
  paintClipMarkups,
} from './clip-tiles'
import { defaultMarkupStyle, defaultMarkupSubject, type PdfMarkup } from '../model/markup'
import { pageToStackAffine } from '../markups/render/page-transform'

const SHEET = { widthMm: 841, heightMm: 594 }

const pdf = (rotation: 0 | 90 = 0, pages = 1): PdfDocument => {
  const document = createPdfDocument({
    assetId: 'a'.repeat(64),
    fileName: 'S.pdf',
    byteLength: 10,
    pageCount: pages,
    pages: Array.from({ length: pages }, (_, sourceIndex) => ({ sourceIndex, ...SHEET, rotation })),
    documentId: 'pdf-1',
  })
  document.pages.forEach((page, i) => {
    page.id = `p${i + 1}`
  })
  return document
}

/** A single PDF's content of a clip's page. */
const contentOf = (slot: { sourceIndex: number }) => ({
  reader: {} as PdfReader,
  sourceIndex: slot.sourceIndex,
  fileKey: 'a'.repeat(64),
})

const apply = (m: Affine2, x: number, y: number) => ({
  x: m[0] * x + m[2] * y + m[4],
  y: m[1] * x + m[3] * y + m[5],
})

/** A tile cache whose images are ready when `ready` names them; records what is held. */
function fakeCache() {
  const ready = new Set<string>()
  const held: TileJob[][] = []
  const listeners = new Set<() => void>()
  let disposed = 0
  const cache: PageTileCache<Texture> = {
    state: (key) =>
      ready.has(key)
        ? { status: 'ready', texture: { image: { width: 512, height: 256 } } as Texture }
        : { status: 'loading' },
    client: () => ({
      hold: (jobs) => void held.push([...jobs]),
      dispose: () => void disposed++,
    }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    clear() {},
    dropTiles: () => 0,
    drop: () => 0,
  }
  return {
    cache,
    ready,
    held,
    disposed: () => disposed,
    arrive(key: string) {
      ready.add(key)
      for (const listener of listeners) listener()
    },
  }
}

function recordingContext() {
  const images: { transform: number[] }[] = []
  let transform = [1, 0, 0, 1, 0, 0]
  const ctx = {
    setTransform: (...m: number[]) => {
      transform = m
    },
    drawImage: () => void images.push({ transform }),
  } as unknown as ClipTileContext
  return { ctx, images }
}

function layerOver(document: PdfDocument | string, clock = { now: 0 }) {
  const fake = fakeCache()
  const release = vi.fn()
  const readerOf = vi.fn(() => ({ reader: Promise.resolve({} as PdfReader), release }))
  const layer = new ClipTileLayer({
    source: (id) =>
      id !== 'pdf-1'
        ? 'Not in the library.'
        : typeof document === 'string'
          ? document
          : {
              document,
              reader: async () => ({}) as PdfReader,
              contentOf: () => Promise.reject(new Error('No content in this test.')),
            },
    readerOf,
    cache: fake.cache,
    now: () => clock.now,
  })
  return { layer, fake, release, readerOf, clock }
}

const request = (extra: Partial<ClipTileRequest> = {}): ClipTileRequest => ({
  clipId: 'c1',
  documentId: 'pdf-1',
  pageId: 'p1',
  bounds: { x: 0, y: 0, width: 400, height: 300 },
  visible: { x: 0, y: 0, width: 400, height: 300 },
  toDevice: [1, 0, 0, -1, 0, 600],
  devicePxPerMm: 3,
  markups: false,
  ...extra,
})

async function frame(layer: ClipTileLayer, ...requests: ClipTileRequest[]) {
  const { ctx, images } = recordingContext()
  layer.beginFrame()
  const results = requests.map((r) => layer.drawClip(ctx, r))
  layer.endFrame()
  await Promise.resolve()
  return { results, images }
}

describe('clip tiles: the jobs (detail boards render)', () => {
  it('asks the tabs’ tile levels, or the low-resolution image alone when it suffices', () => {
    expect(clipTileLevel(PREVIEW_PX_PER_MM)).toBeNull()
    expect(clipTileLevel(3)).toBe(4)
    expect(clipTileLevel(4)).toBe(4)
    expect(clipTileLevel(1e6)).toBe(CLIP_TILES.maxLevel)
  })

  it('asks only the tiles of the clip’s part in view', () => {
    const slot = clipSlot(pdf().pages[0])
    const bounds = { x: 0, y: 0, width: 841, height: 594 }
    const all = clipTileJobs(slot, contentOf(slot), bounds, bounds, 4)
    const part = clipTileJobs(
      slot,
      contentOf(slot),
      bounds,
      { x: 10, y: 10, width: 20, height: 20 },
      4,
    )
    expect(part.length).toBe(1)
    expect(all.length).toBeGreaterThan(30)
    expect(clipTileJobs(slot, contentOf(slot), bounds, null, 4)).toEqual([])
    expect(
      clipTileJobs(slot, contentOf(slot), bounds, { x: 900, y: 0, width: 10, height: 10 }, 4),
    ).toEqual([])
  })

  it('puts a tile image where its part of the page is, turned pages too', () => {
    for (const rotation of [0, 90] as const) {
      const page = pdf(rotation).pages[0]
      const slot = clipSlot(page)
      const point = { x: 100, y: 50, width: 1, height: 1 }
      const [job] = clipTileJobs(
        slot,
        contentOf(slot),
        { x: 0, y: 0, width: 841, height: 594 },
        point,
        2,
      )
      const width = job.regionPx!.width
      const height = job.regionPx!.height
      // Image px → page mm: the four corners of the image are the tile rect's (stack mm) corners.
      const toPage = multiplyAffine(
        invertAffine(pageToStackAffine(slot)),
        imageToStack(job, width, height),
      )
      const corners = [apply(toPage, 0, 0), apply(toPage, width, height)]
      const xs = corners.map((c) => c.x)
      const ys = corners.map((c) => c.y)
      expect(Math.min(...xs)).toBeLessThanOrEqual(100)
      expect(Math.max(...xs)).toBeGreaterThanOrEqual(101)
      expect(Math.min(...ys)).toBeLessThanOrEqual(50)
      expect(Math.max(...ys)).toBeGreaterThanOrEqual(51)
      // Uniform scale: one level's pixels per page mm.
      expect(Math.hypot(toPage[0], toPage[1])).toBeCloseTo(1 / 2)
    }
  })
})

describe('clip tiles: the layer (detail boards render)', () => {
  it('reports a missing PDF or page and waits for its source', async () => {
    const { layer } = layerOver(pdf())
    const { results } = await frame(
      layer,
      request({ documentId: 'gone' }),
      request({ pageId: 'x', clipId: 'c2' }),
    )
    expect(results[0].error).toBe('Not in the library.')
    expect(results[1].error).toMatch(/no longer/)
    const refused = layerOver('Cannot read.')
    expect((await frame(refused.layer, request())).results[0].error).toBe('Cannot read.')
  })

  it('holds the low-resolution image first, then the visible tiles; draws them as they arrive', async () => {
    const { layer, fake, readerOf } = layerOver(pdf())
    const changed = vi.fn()
    layer.subscribe(changed)
    await frame(layer, request())
    await vi.waitFor(() => expect(changed).toHaveBeenCalled())
    const { results } = await frame(layer, request())
    const held = fake.held.at(-1)!
    expect(held[0].kind).toBe('preview')
    expect(held.slice(1).every((job) => job.kind === 'tile' && job.pxPerMm === 4)).toBe(true)
    expect(results[0]).toEqual({ drawn: false, complete: false, error: null })
    fake.arrive(held[0].key)
    expect(changed.mock.calls.length).toBeGreaterThanOrEqual(2)
    for (const job of held.slice(1)) fake.arrive(job.key)
    const done = await frame(layer, request())
    expect(done.results[0]).toEqual({ drawn: true, complete: true, error: null })
    expect(done.images.length).toBe(held.length)
    expect(layer.frameStats()).toMatchObject({ wanted: held.length, ready: held.length })
    // One reader per PDF, shared by its clips.
    await frame(layer, request(), request({ clipId: 'c2' }))
    expect(readerOf).toHaveBeenCalledTimes(1)
  })

  it('draws a superseded version from its own place in the file', async () => {
    const document = pdf(0, 2)
    document.pageVersions = [{ ...document.pages[1], supersededBy: 'p1' }]
    document.pages = [document.pages[0]]
    const { layer, fake } = layerOver(document)
    await frame(layer, request({ pageId: 'p2' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await frame(layer, request({ pageId: 'p2' }))
    expect(fake.held.at(-1)!.every((job) => job.sourceIndex === 1)).toBe(true)
  })

  it('waits for the zoom to rest before a finer level and keeps the shown level under it', async () => {
    const clock = { now: 0 }
    const { layer, fake } = layerOver(pdf(), clock)
    await frame(layer, request())
    await new Promise((resolve) => setTimeout(resolve, 0))
    await frame(layer, request())
    for (const job of fake.held.at(-1)!) fake.arrive(job.key)
    expect((await frame(layer, request())).results[0].complete).toBe(true)
    // Zoomed in: level 8 is wanted but waits; level 4 stays.
    clock.now = 10
    await frame(layer, request({ devicePxPerMm: 6 }))
    expect(
      fake.held
        .at(-1)!
        .filter((job) => job.kind === 'tile')
        .every((j) => j.pxPerMm === 4),
    ).toBe(true)
    // At rest: level 8 is asked, level 4's drawn tiles still held and drawn under it.
    clock.now = 10 + CLIP_TILES.settleMs
    const rested = await frame(layer, request({ devicePxPerMm: 6 }))
    const levels = new Set(fake.held.at(-1)!.map((job) => job.pxPerMm))
    expect(levels.has(8)).toBe(true)
    expect(levels.has(4)).toBe(true)
    expect(rested.results[0]).toMatchObject({ drawn: true, complete: false })
    layer.dispose()
  })

  it('asks for a frame when an image arrives after StrictMode disposed and resumed it', async () => {
    const { layer, fake } = layerOver(pdf())
    layer.dispose()
    layer.resume()
    // The canvas subscribes again when StrictMode mounts it again.
    const changed = vi.fn()
    layer.subscribe(changed)
    await frame(layer, request())
    // The reader opened: a frame is asked.
    await vi.waitFor(() => expect(changed).toHaveBeenCalled())
    await frame(layer, request())
    changed.mockClear()
    fake.arrive(fake.held.at(-1)![0].key)
    expect(changed).toHaveBeenCalled()
    layer.dispose()
  })

  it('lets go of its reader when disposed', async () => {
    const { layer, release } = layerOver(pdf())
    await frame(layer, request())
    await new Promise((resolve) => setTimeout(resolve, 0))
    layer.dispose()
    expect(release).toHaveBeenCalledTimes(1)
  })
})

describe('clip tiles: markups over the tiles (detail boards render)', () => {
  const rectangle = (id: string, x: number, pageId = 'p1'): PdfMarkup =>
    ({
      id,
      pageId,
      kind: 'rectangle',
      geometry: {
        box: { center: { x, y: 80 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
        cloudy: false,
        arcLengthMm: 10,
      },
      subject: defaultMarkupSubject('rectangle'),
      author: 'A',
      statusId: 'none',
      layerId: 'markups',
      comments: [],
      createdAt: '2026-10-21T00:00:00.000Z',
      modifiedAt: '2026-10-21T00:00:00.000Z',
      locked: false,
      style: defaultMarkupStyle('rectangle'),
    }) as PdfMarkup

  it('paints only the page’s markups that meet the clip’s region', () => {
    const document = pdf(0, 2)
    document.records.markups = [
      rectangle('in', 100),
      rectangle('out', 700),
      rectangle('other-page', 100, 'p2'),
    ]
    const calls: string[] = []
    const ctx = new Proxy(
      {},
      {
        get: (_, key) =>
          typeof key === 'string' ? (..._args: unknown[]) => calls.push(key) : undefined,
        set: () => true,
      },
    ) as unknown as ClipTileContext
    const bounds = { x: 0, y: 0, width: 400, height: 300 }
    expect(paintClipMarkups(ctx, document, 'p1', bounds, [1, 0, 0, -1, 0, 600])).toBe(1)
    expect(calls).toContain('stroke')
    expect(
      paintClipMarkups(ctx, document, 'p1', { ...bounds, x: 2000 }, [1, 0, 0, -1, 0, 600]),
    ).toBe(0)
  })
})
