import { describe, expect, it } from 'vitest'
import { type PdfReader, hiddenMaskOf } from '../../integrations/pdf'
import { CSS_PX_PER_PAPER_MM } from '../../units/paper'
import type { PageContent } from '../store/types'
import { type PageSlot, stackPages, windowStack } from './page-layout'
import {
  type FormRevisionOf,
  type HiddenOf,
  PREVIEW_PX_PER_MM,
  formFallback,
  keptTileLevel,
  nextTileLevel,
  pageTiles,
  previewFallback,
  previewJob,
  scheduleTiles,
  sheetPreviewPxPerMm,
  staleKeys,
  type TileJob,
  tileCapacity,
  tileLevel,
  tileRegions,
} from './tile-schedule'

const pages = Array.from({ length: 5 }, (_, i) => ({
  id: `p${i}`,
  sourceIndex: i,
  widthMm: 210,
  heightMm: 297,
  rotation: 0 as const,
}))
const stack = stackPages(pages, 0, undefined, 10)
const viewport = { width: 800, height: 600 }
const reader = {} as PdfReader
/** A single PDF's content: every page from one reader at its own index. */
const contentAt = (slot: PageSlot): PageContent => ({
  reader,
  sourceIndex: slot.sourceIndex,
  fileKey: 'file',
})
const contentOf = (pageId: string): PageContent | null => {
  const slot = stack.byId.get(pageId)
  return slot ? contentAt(slot) : null
}

describe('tileLevel', () => {
  it('is a power of two at or above the need, none below the preview', () => {
    expect(tileLevel(0.1, 1)).toBeNull()
    expect(PREVIEW_PX_PER_MM).toBeGreaterThan(0.1 * CSS_PX_PER_PAPER_MM)
    const level = tileLevel(1, 2)
    expect(level).toBe(8)
    expect(tileLevel(4, 1)).toBe(16)
    // Zooming within one level keeps it.
    expect(tileLevel(0.6, 2)).toBe(tileLevel(0.55, 2))
  })
})

describe('sheetPreviewPxPerMm', () => {
  const sheet = { widthMm: 1066.8, heightMm: 762 }
  const stored = 1280 / 1066.8

  it('is the stored picture’s resolution when the page is shown at it or finer', () => {
    expect(sheetPreviewPxPerMm(sheet, 1280, 2)).toBeCloseTo(stored)
    expect(sheetPreviewPxPerMm(sheet, 1280, 8)).toBeCloseTo(stored)
  })

  it('is the power of two at or below what is shown, never under the usual resolution', () => {
    expect(sheetPreviewPxPerMm(sheet, 1280, 1.1)).toBe(1)
    expect(sheetPreviewPxPerMm(sheet, 1280, 0.2)).toBe(PREVIEW_PX_PER_MM)
  })

  it('is the usual resolution without a stored picture', () => {
    expect(sheetPreviewPxPerMm(sheet, null, 4)).toBe(PREVIEW_PX_PER_MM)
    expect(sheetPreviewPxPerMm(sheet, 0, 4)).toBe(PREVIEW_PX_PER_MM)
  })
})

describe('pageTiles', () => {
  it('covers the visible part of the page with clipped edge tiles', () => {
    const slot = stack.slots[0]
    const whole = { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 }
    const tiles = pageTiles(slot, contentAt(slot), whole, 4, {}, 512)
    // 210 × 297 mm at 4 px/mm: 840 × 1188 px → 2 × 3 tiles.
    expect(tiles).toHaveLength(6)
    expect(tiles.at(-1)?.regionPx).toEqual({ x: 512, y: 1024, width: 328, height: 164 })
    expect(tiles[0].rect.maxY).toBe(slot.top)
    expect(tiles[0].rect.minX).toBe(slot.left)
    const part = pageTiles(
      slot,
      contentAt(slot),
      { minX: -105, maxX: -100, minY: -10, maxY: 0 },
      4,
      {},
      512,
    )
    expect(part.map((t) => t.key)).toEqual([tiles[0].key])
  })

  it('names the layer visibility and rotation in the key', () => {
    const slot = stack.slots[0]
    const rect = { minX: -1, maxX: 1, minY: -2, maxY: -1 }
    const a = pageTiles(slot, contentAt(slot), rect, 4, {})[0].key
    const b = pageTiles(slot, contentAt(slot), rect, 4, { '12R': false })[0].key
    const turned = pageTiles(
      stackPages(pages, 90, undefined, 10).slots[0],
      contentAt(stackPages(pages, 90, undefined, 10).slots[0]),
      rect,
      4,
      {},
    )[0].key
    expect(new Set([a, b, turned]).size).toBe(3)
    expect(previewJob(slot, contentAt(slot), {}).key).not.toBe(
      previewJob(slot, contentAt(slot), { '12R': false }).key,
    )
  })

  it('names the page size its tiles are cut for: a stand-in size never fills the page’s own', () => {
    const slot = stack.slots[0]
    const other = { ...slot, pageSize: { widthMm: 914.4, heightMm: 609.6 } }
    const rect = { minX: -1, maxX: 1, minY: -2, maxY: -1 }
    expect(pageTiles(other, contentAt(other), rect, 4, {})[0].key).not.toBe(
      pageTiles(slot, contentAt(slot), rect, 4, {})[0].key,
    )
    expect(previewJob(other, contentAt(other), {}).key).not.toBe(
      previewJob(slot, contentAt(slot), {}).key,
    )
  })
})

describe('content per page (project-sheets.md, Seam 2)', () => {
  const camera = { zoom: 1, pan: { x: 0, y: stack.slots[1].top } }
  const sheets = new Map(
    pages.map((page, i) => [
      page.id,
      { reader: {} as PdfReader, sourceIndex: 0, fileKey: `s${i}` },
    ]),
  )
  it('keys images by file and page in it: sheet files, each page 0, never collide', () => {
    const { jobs } = scheduleTiles({
      stack,
      camera,
      viewport,
      level: 8,
      layerVisibility: {},
      contentOf: (pageId) => sheets.get(pageId) ?? null,
    })
    const previews = jobs.filter((job) => job.kind === 'preview')
    expect(previews.length).toBeGreaterThan(1)
    expect(new Set(previews.map((job) => job.key)).size).toBe(previews.length)
    for (const job of jobs) {
      const content = sheets.get(job.pageId)!
      expect(job.sourceIndex).toBe(0)
      expect(job.fileKey).toBe(content.fileKey)
      expect(job.reader).toBe(content.reader)
    }
    // Tiles of two files are never drawn as one region.
    const regions = tileRegions(
      jobs.filter((job) => job.kind === 'tile'),
      1e9,
    )
    for (const region of regions) expect(new Set(region.jobs.map((j) => j.fileKey)).size).toBe(1)
  })

  it('asks nothing for a page without content (its file not open yet)', () => {
    const { jobs } = scheduleTiles({
      stack,
      camera,
      viewport,
      level: 8,
      layerVisibility: {},
      contentOf: (pageId) => (pageId === 'p1' ? null : contentOf(pageId)),
    })
    expect(jobs.length).toBeGreaterThan(0)
    expect(jobs.some((job) => job.pageId === 'p1')).toBe(false)
  })
})

describe('scheduleTiles', () => {
  const camera = { zoom: 1, pan: { x: 0, y: -307 } }
  it('asks for visible previews, then tiles nearest the centre, then the pages around', () => {
    const level = tileLevel(1, 1)
    const { pages: shown, jobs } = scheduleTiles({
      contentOf,
      stack,
      camera,
      viewport,
      level,
      layerVisibility: {},
      around: 1,
    })
    expect(shown).toEqual([0, 1, 2])
    const kinds = jobs.map((job) => job.kind)
    const firstTile = kinds.indexOf('tile')
    expect(kinds.slice(0, firstTile).every((k) => k === 'preview')).toBe(true)
    // p1's centre is nearer the pane centre (its top edge) than p0's.
    expect(jobs.slice(0, firstTile).map((j) => j.pageId)).toEqual(['p1', 'p0'])
    expect(jobs.at(-1)).toMatchObject({ kind: 'preview', pageId: 'p2' })
    const tiles = jobs.filter((job) => job.kind === 'tile')
    const distance = (job: (typeof tiles)[number]) =>
      Math.hypot(
        (job.rect.minX + job.rect.maxX) / 2 - camera.pan.x,
        (job.rect.minY + job.rect.maxY) / 2 - camera.pan.y,
      )
    for (let i = 1; i < tiles.length; i++)
      expect(distance(tiles[i])).toBeGreaterThanOrEqual(distance(tiles[i - 1]))
    expect(new Set(jobs.map((job) => job.key)).size).toBe(jobs.length)
  })

  it('asks only for previews at a small zoom', () => {
    const { jobs } = scheduleTiles({
      contentOf,
      stack,
      camera: { zoom: 0.1, pan: { x: 0, y: -600 } },
      viewport,
      level: tileLevel(0.1, 1),
      layerVisibility: {},
    })
    expect(jobs.every((job) => job.kind === 'preview')).toBe(true)
    expect(jobs).toHaveLength(5)
  })

  it('cancels what scrolled away', () => {
    const before = scheduleTiles({
      contentOf,
      stack,
      camera,
      viewport,
      level: 4,
      layerVisibility: {},
    })
    const after = scheduleTiles({
      contentOf,
      stack,
      camera: { zoom: 1, pan: { x: 0, y: -1400 } },
      viewport,
      level: 4,
      layerVisibility: {},
    })
    const stale = staleKeys(
      before.jobs.map((j) => j.key),
      after.jobs.map((j) => j.key),
    )
    expect(stale.length).toBeGreaterThan(0)
    expect(stale.every((key) => !after.jobs.some((job) => job.key === key))).toBe(true)
  })

  it('lists the previous level over the visible pages as a fallback it never asks for', () => {
    const input = { stack, camera, viewport, level: 8, layerVisibility: {} }
    const { jobs, fallback } = scheduleTiles({ contentOf, ...input, fallbackLevel: 4 })
    const shown = scheduleTiles({ contentOf, ...input, level: 4 }).jobs.filter(
      (job) => job.kind === 'tile',
    )
    expect(fallback.map((job) => job.key).sort()).toEqual(shown.map((job) => job.key).sort())
    expect(fallback.every((job) => job.pxPerMm === 4)).toBe(true)
    expect(jobs.some((job) => job.pxPerMm === 4)).toBe(false)
    expect(scheduleTiles({ contentOf, ...input, fallbackLevel: 8 }).fallback).toEqual([])
    expect(scheduleTiles({ contentOf, ...input, fallbackLevel: null }).fallback).toEqual([])
    // Zooming out to previews only keeps the sharper tiles over the visible pages.
    expect(
      scheduleTiles({ contentOf, ...input, level: null, fallbackLevel: 4 }).fallback,
    ).toHaveLength(shown.length)
  })
})

describe('tileCapacity', () => {
  it('fits the byte budget', () => {
    expect(tileCapacity(256 * 1024 * 1024, 512)).toBe(256)
    expect(tileCapacity(10, 512)).toBe(1)
  })
})

describe('form revisions', () => {
  // Across the gap between the first two pages: both have tiles.
  const camera = { pan: { x: 0, y: stack.slots[1].top }, zoom: 1 }
  const schedule = (formRevision?: FormRevisionOf) =>
    scheduleTiles({
      contentOf,
      stack,
      camera,
      viewport,
      level: 8,
      layerVisibility: {},
      ...(formRevision ? { formRevision } : {}),
    })

  it('keys only the pages with a changed value anew', () => {
    const before = schedule()
    // No revision is the file's own values: the same keys as without revisions.
    expect(schedule(() => '').jobs.map((job) => job.key)).toEqual(before.jobs.map((j) => j.key))
    const after = schedule((content) => (content.sourceIndex === 1 ? 'f3' : ''))
    expect(after.jobs.map((job) => job.pageId)).toEqual(before.jobs.map((job) => job.pageId))
    after.jobs.forEach((job, i) => {
      const old = before.jobs[i]
      if (job.sourceIndex === 1) {
        expect(job.key).not.toBe(old.key)
        expect(job.formRevision).toBe('f3')
      } else {
        expect(job.key).toBe(old.key)
        expect(job.formRevision).toBeUndefined()
      }
    })
    expect(after.jobs.some((job) => job.sourceIndex === 1 && job.kind === 'tile')).toBe(true)
    expect(after.jobs.some((job) => job.sourceIndex === 1 && job.kind === 'preview')).toBe(true)
  })

  it('keeps the earlier images of a changed page as a fallback', () => {
    const before = schedule()
    const after = schedule((content) => (content.sourceIndex === 1 ? 'f3' : ''))
    const kept = formFallback(before.jobs, after.jobs)
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.every((job) => job.sourceIndex === 1)).toBe(true)
    expect(kept).toEqual(before.jobs.filter((job) => job.sourceIndex === 1))
    // Nothing when nothing changed, and not for another rotation of the page.
    expect(formFallback(before.jobs, before.jobs)).toEqual([])
    const turned = before.jobs.map((job) => ({
      ...job,
      rotation: 90 as const,
      key: `${job.key}r`,
    }))
    expect(formFallback(turned, after.jobs)).toEqual([])
  })
})

describe('hidden drawing items', () => {
  const camera = { pan: { x: 0, y: stack.slots[1].top }, zoom: 1 }
  const schedule = (hiddenOf?: HiddenOf) =>
    scheduleTiles({
      contentOf,
      stack,
      camera,
      viewport,
      level: 8,
      layerVisibility: {},
      ...(hiddenOf ? { hiddenOf } : {}),
    })
  const onPage = (mask: ReturnType<typeof hiddenMaskOf>, page = 1): HiddenOf => {
    return (content) => (content.sourceIndex === page ? mask : null)
  }
  const mask = hiddenMaskOf([1, 2, 40], 64)
  const keys = (jobs: readonly TileJob[]) => jobs.map((job) => job.key)

  it('an empty mask changes nothing: the same keys and jobs as without one', () => {
    const before = schedule()
    expect(schedule(() => null).jobs).toEqual(before.jobs)
    expect(schedule(onPage(hiddenMaskOf([], 64))).jobs).toEqual(before.jobs)
    expect(before.jobs.every((job) => !('hidden' in job))).toBe(true)
  })

  it('keys only the page with a mask anew, its tiles and its low-resolution image', () => {
    const before = schedule()
    const after = schedule(onPage(mask))
    expect(after.jobs.map((job) => job.pageId)).toEqual(before.jobs.map((job) => job.pageId))
    after.jobs.forEach((job, i) => {
      const old = before.jobs[i]
      if (job.sourceIndex === 1) {
        expect(job.key).not.toBe(old.key)
        expect(job.hidden).toBe(mask)
      } else {
        expect(job).toEqual(old)
      }
    })
    expect(after.jobs.some((job) => job.sourceIndex === 1 && job.kind === 'tile')).toBe(true)
    expect(after.jobs.some((job) => job.sourceIndex === 1 && job.kind === 'preview')).toBe(true)
  })

  it('another mask is another key, the same mask the same', () => {
    const one = schedule(onPage(mask))
    expect(keys(schedule(onPage(hiddenMaskOf([40, 2, 1], 64))).jobs)).toEqual(keys(one.jobs))
    const other = schedule(onPage(hiddenMaskOf([1, 2, 41], 64)))
    expect(keys(other.jobs)).not.toEqual(keys(one.jobs))
  })

  it('keeps form revisions and masks apart in the key', () => {
    const job = (formRevision?: FormRevisionOf, hiddenOf?: HiddenOf) =>
      previewJob(stack.slots[1], contentAt(stack.slots[1]), {}, formRevision, undefined, hiddenOf)
    const revised = () => 'f3'
    const keyed = [job(), job(revised), job(undefined, onPage(mask)), job(revised, onPage(mask))]
    expect(new Set(keyed.map((one) => one.key)).size).toBe(4)
  })

  it('draws a page’s mask with its regions: one mask to a region', () => {
    const whole = { minX: -1000, maxX: 1000, minY: -10000, maxY: 1000 }
    const tiles = (hiddenOf?: HiddenOf) =>
      pageTiles(stack.slots[1], contentAt(stack.slots[1]), whole, 8, {}, 512, undefined, hiddenOf)
    const regions = tileRegions([...tiles(), ...tiles(onPage(mask))], 1e9)
    expect(regions).toHaveLength(2)
    expect(regions[1].jobs.every((job) => job.hidden === mask)).toBe(true)
  })

  it('keeps the earlier images of a page while its mask changes, both ways', () => {
    const before = schedule()
    const after = schedule(onPage(mask))
    const page = (jobs: readonly TileJob[]) => jobs.filter((job) => job.sourceIndex === 1)
    expect(formFallback(before.jobs, after.jobs)).toEqual(page(before.jobs))
    expect(formFallback(after.jobs, before.jobs)).toEqual(page(after.jobs))
    expect(formFallback(after.jobs, after.jobs)).toEqual([])
  })

  it('never mixes masks in a low-resolution image’s fallback', () => {
    const slot = stack.slots[1]
    const content = contentAt(slot)
    const shown = previewJob(slot, content, {}, undefined, 8)
    const finer = previewJob(slot, content, {}, undefined, 16)
    const hidden = previewJob(slot, content, {}, undefined, 16, onPage(mask))
    expect(previewFallback([shown], [finer])).toEqual([shown])
    expect(previewFallback([shown], [hidden])).toEqual([])
  })
})

describe('previewFallback', () => {
  // A stored picture asked at another resolution (the view starts or stops moving).
  const camera = { pan: { x: 0, y: stack.slots[1].top }, zoom: 1 }
  const schedule = (pxPerMm: number) =>
    scheduleTiles({
      contentOf,
      stack,
      camera,
      viewport,
      level: 8,
      layerVisibility: {},
      previewPxPerMm: () => pxPerMm,
    })
  const previews = (jobs: readonly TileJob[]) => jobs.filter((job) => job.kind === 'preview')

  it("keeps a page's low-resolution image until its image at the new resolution is drawn", () => {
    const resting = schedule(4)
    const moving = schedule(2)
    expect(previews(moving.jobs).map((job) => job.key)).not.toEqual(
      previews(resting.jobs).map((job) => job.key),
    )
    expect(previewFallback(resting.jobs, moving.jobs)).toEqual(previews(resting.jobs))
    // Nothing when the resolution is the same, and never a tile.
    expect(previewFallback(resting.jobs, resting.jobs)).toEqual([])
    expect(previewFallback(resting.jobs, moving.jobs).every((job) => job.kind === 'preview')).toBe(
      true,
    )
  })

  it('keeps none for a page no longer shown or turned', () => {
    const resting = schedule(4)
    const moving = schedule(2)
    const shown = moving.jobs.filter((job) => job.pageId !== stack.slots[1].pageId)
    expect(previewFallback(resting.jobs, shown).map((job) => job.pageId)).not.toContain(
      stack.slots[1].pageId,
    )
    const turned = resting.jobs.map((job) => ({
      ...job,
      rotation: 90 as const,
      key: `${job.key}r`,
    }))
    expect(previewFallback(turned, moving.jobs)).toEqual([])
  })
})

describe('tileRegions', () => {
  const whole = { minX: -1000, maxX: 1000, minY: -10000, maxY: 1000 }
  // 210 × 297 mm at 8 px/mm: 1680 × 2376 px, 4 × 5 tiles of 512 px.
  const grid = pageTiles(stack.slots[0], contentAt(stack.slots[0]), whole, 8, {}, 512)
  const at = (tx: number, ty: number) =>
    grid.find((job) => job.regionPx?.x === tx * 512 && job.regionPx?.y === ty * 512) as TileJob
  const keys = (jobs: readonly TileJob[]) => jobs.map((job) => job.key).sort()

  it('draws the wanted tiles of one page and level as one region', () => {
    const regions = tileRegions(grid, 1e9)
    expect(regions).toHaveLength(1)
    expect(regions[0].regionPx).toEqual({ x: 0, y: 0, width: 1680, height: 2376 })
    expect(keys(regions[0].jobs)).toEqual(keys(grid))
  })

  it('keeps pages, levels, layers and previews apart', () => {
    const other = pageTiles(stack.slots[1], contentAt(stack.slots[1]), whole, 8, {}, 512).slice(
      0,
      2,
    )
    const coarser = pageTiles(stack.slots[0], contentAt(stack.slots[0]), whole, 4, {}, 512).slice(
      0,
      2,
    )
    const layered = pageTiles(
      stack.slots[0],
      contentAt(stack.slots[0]),
      whole,
      8,
      { a: false },
      512,
    ).slice(0, 2)
    const preview = previewJob(stack.slots[0], contentAt(stack.slots[0]), {})
    const regions = tileRegions(
      [preview, at(0, 0), at(1, 0), ...other, ...coarser, ...layered],
      1e9,
    )
    expect(regions.map((region) => region.jobs.length)).toEqual([1, 2, 2, 2, 2])
    expect(regions[0]).toEqual({ jobs: [preview] })
    expect(new Set(regions.slice(1).map((region) => region.jobs[0].pxPerMm))).toEqual(
      new Set([8, 4]),
    )
  })

  it('cuts an L of new tiles into a row and a column, not their bounding box', () => {
    // Scrolled down and right: the bottom row and the right column are new.
    const wanted = [at(3, 0), at(3, 1), at(3, 2), at(0, 3), at(1, 3), at(2, 3), at(3, 3)]
    const regions = tileRegions(wanted, 1e9)
    expect(
      regions.map((region) => region.regionPx).sort((a, b) => (a?.y ?? 0) - (b?.y ?? 0)),
    ).toEqual([
      { x: 1536, y: 0, width: 144, height: 1536 },
      { x: 0, y: 1536, width: 1680, height: 512 },
    ])
    expect(regions.flatMap((region) => region.jobs)).toHaveLength(wanted.length)
  })

  it('splits a region over the size limit into strips of rows, a too wide row into pieces', () => {
    // Two rows of the page fit (1680 × 1024 px); the fifth row is 328 px high.
    const strips = tileRegions(grid, 1680 * 1024)
    expect(strips.map((region) => region.regionPx)).toEqual([
      { x: 0, y: 0, width: 1680, height: 1024 },
      { x: 0, y: 1024, width: 1680, height: 1024 },
      { x: 0, y: 2048, width: 1680, height: 328 },
    ])
    const pieces = tileRegions([at(0, 0), at(1, 0), at(2, 0), at(3, 0)], 1024 * 512)
    expect(pieces.map((region) => region.regionPx)).toEqual([
      { x: 0, y: 0, width: 1024, height: 512 },
      { x: 1024, y: 0, width: 656, height: 512 },
    ])
    for (const region of [...strips, ...pieces]) {
      const px = region.regionPx as NonNullable<TileJob['regionPx']>
      expect(px.width * px.height).toBeLessThanOrEqual(1680 * 1024)
      expect(
        region.jobs.reduce(
          (sum, job) => sum + (job.regionPx?.width ?? 0) * (job.regionPx?.height ?? 0),
          0,
        ),
      ).toBe(px.width * px.height)
    }
  })
})

describe('the tile level while the view moves', () => {
  it('drops to pixel ratio 1 while moving and takes the screen ratio at rest', () => {
    // At rest on a ratio 2 screen at 100 %: level 8; moving: 4.
    expect(nextTileLevel(8, 1, 2, false)).toBe(8)
    expect(nextTileLevel(8, 1, 2, true)).toBe(4)
    expect(nextTileLevel(4, 1, 2, false)).toBe(8)
    // Zooming in while moving keeps the current level; zooming out takes the coarser one at once.
    expect(nextTileLevel(4, 4, 2, true)).toBe(4)
    expect(nextTileLevel(16, 0.5, 2, true)).toBe(tileLevel(0.5, 1))
    // A preview-only zoom while moving waits for the rest to ask tiles.
    expect(nextTileLevel(null, 1, 1, true)).toBeNull()
    expect(nextTileLevel(null, 1, 1, false)).toBe(4)
  })

  it('keeps the tiles of the last rest while moving, unless a zoom out passed them', () => {
    expect(keptTileLevel(8, 4, 8, true)).toBe(8)
    // A zoom in while moving keeps them too (magnified until the rest).
    expect(keptTileLevel(8, 4, 32, true)).toBe(8)
    expect(keptTileLevel(8, null, 8, true)).toBe(8)
    expect(keptTileLevel(8, 4, 8, false)).toBeNull()
    expect(keptTileLevel(8, 8, 8, true)).toBeNull()
    expect(keptTileLevel(16, 4, 8, true)).toBeNull()
    expect(keptTileLevel(null, 4, 8, true)).toBeNull()
  })

  it('shows the kept tiles and asks coarser tiles only where they do not cover the page', () => {
    const camera = { zoom: 1, pan: { x: 0, y: -148 } }
    const input = { stack, camera, viewport, layerVisibility: {}, tileSizePx: 512 }
    const sharp = scheduleTiles({ contentOf, ...input, level: 8 }).jobs.filter(
      (job) => job.kind === 'tile',
    )
    // The sharp tiles under the first coarse column drawn (sharp columns end at x = -41 and 23 mm,
    // the first coarse one at 23 mm).
    const drawn = new Set(sharp.filter((job) => job.rect.maxX < 30).map((job) => job.key))
    const moving = scheduleTiles({
      contentOf,
      ...input,
      level: 4,
      fallbackLevel: 8,
      keepLevel: 8,
      isReady: (key) => drawn.has(key),
    })
    expect(keys(moving.kept)).toEqual([...drawn].sort())
    expect(moving.fallback).toEqual([])
    const coarse = moving.jobs.filter((job) => job.kind === 'tile')
    const all = scheduleTiles({ contentOf, ...input, level: 4 }).jobs.filter(
      (job) => job.kind === 'tile',
    )
    expect(coarse.length).toBeGreaterThan(0)
    expect(coarse.length).toBeLessThan(all.length)
    // Every coarse tile left out lies inside the drawn sharp tiles.
    for (const job of all.filter((tile) => !coarse.some((c) => c.key === tile.key)))
      expect(job.rect.maxX).toBeLessThan(30)
    // Nothing drawn: nothing kept, every coarse tile asked.
    const none = scheduleTiles({
      contentOf,
      ...input,
      level: 4,
      keepLevel: 8,
      isReady: () => false,
    })
    expect(none.kept).toEqual([])
    expect(none.jobs.filter((job) => job.kind === 'tile')).toHaveLength(all.length)
  })

  it('keeps tiles on a later page of a paged window (slot index is the document place)', () => {
    const single = stackPages(pages, 0, { mode: 'single', coverPage: false }, 10)
    const shown = windowStack(single, 'p3')
    const slot = shown.slots[0]
    const camera = { zoom: 1, pan: { x: 0, y: (slot.top + slot.bottom) / 2 } }
    const input = { stack: shown, camera, viewport, layerVisibility: {}, tileSizePx: 512 }
    const sharp = scheduleTiles({ contentOf, ...input, level: 8 }).jobs.filter(
      (job) => job.kind === 'tile',
    )
    expect(sharp.length).toBeGreaterThan(0)
    const drawn = new Set(sharp.map((job) => job.key))
    const moving = scheduleTiles({
      contentOf,
      ...input,
      level: 4,
      keepLevel: 8,
      isReady: (key) => drawn.has(key),
    })
    expect(keys(moving.kept)).toEqual([...drawn].sort())
    const all = scheduleTiles({ contentOf, ...input, level: 4 }).jobs.filter(
      (job) => job.kind === 'tile',
    )
    expect(moving.jobs.filter((job) => job.kind === 'tile').length).toBeLessThan(all.length)
    // The shown page's preview is asked first, as a visible one.
    expect(moving.jobs[0]).toMatchObject({ kind: 'preview', pageId: 'p3' })
  })
})

const keys = (jobs: readonly TileJob[]) => jobs.map((job) => job.key).sort()
