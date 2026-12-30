/**
 * The photo rule of `PA-0`'s report against pixel buffers made for its table: scans, charts and logos
 * are drawings; color, black-and-white, sepia and high-key photos are photos. Where the rectangles
 * land is checked against the page view's own transform for all four rotations.
 */
import { describe, expect, it } from 'vitest'
import type { PageImagePlacement, PdfRotation } from '../../integrations/pdf'
import { type PageSlot, pageToStack } from '../view/page-layout'
import {
  NO_PAGE_PHOTOS,
  type PagePhoto,
  type PagePixels,
  classifyPage,
  clusterPlacements,
  createTilePhotoArrays,
  pageHeldAtPaper,
  pageToShown,
  readCluster,
  selectTilePhotos,
  shownToPage,
  tileFrame,
  writeTilePhotos,
} from './page-photos'
import { PAGE_TONE_MAX_PHOTOS } from './tone'

const ROTATIONS: readonly PdfRotation[] = [0, 90, 180, 270]

const place = (
  x: number,
  y: number,
  w: number,
  h: number,
  clip: PageImagePlacement['clip'] = null,
) =>
  ({
    origin: { x, y },
    edgeS: { x: w, y: 0 },
    edgeT: { x: 0, y: h },
    clip,
  }) satisfies PageImagePlacement

/** A buffer of `size` squared; `paint` gets the point's place on the page, Y up, row 0 at the bottom. */
function pixels(paint: (x: number, y: number) => readonly number[], size = 400): PagePixels {
  const data = new Uint8ClampedArray(4 * size * size)
  for (let row = 0; row < size; row++)
    for (let column = 0; column < size; column++) {
      const color = paint((column + 0.5) / size, (row + 0.5) / size)
      const at = 4 * (row * size + column)
      data[at] = color[0]
      data[at + 1] = color[1]
      data[at + 2] = color[2]
      data[at + 3] = 255
    }
  return { data, width: size, height: size }
}

/** A value from a position: not random, so a failure repeats. */
const noise = (x: number, y: number) => {
  const v = Math.sin(x * 12.9898 * 400 + y * 78.233 * 400) * 43758.5453
  return v - Math.floor(v)
}
/** A scan: paper with this share of ink strokes. */
const scan = (paper: readonly number[], inkShare: number) => (x: number, y: number) =>
  noise(x, y) < inkShare ? [40, 40, 45] : paper
/** A photo: a smooth spread of levels, colored. */
const colorPhoto = (x: number, y: number) => [
  60 + 150 * noise(x, y),
  50 + 170 * noise(y, x),
  40 + 130 * noise(x + 0.3, y + 0.7),
]
const grayPhoto = (x: number, y: number) => {
  const v = 20 + 210 * noise(x, y)
  return [v, v, v]
}
const sepiaPhoto = (x: number, y: number) => {
  const v = 30 + 190 * noise(x, y)
  return [v, v * 0.85, v * 0.65]
}
/** A share of it blown out white, the rest a photo. */
const highKey =
  (share: number, photo: (x: number, y: number) => readonly number[]) => (x: number, y: number) =>
    noise(y + 0.11, x + 0.37) < share ? [255, 255, 255] : photo(x, y)

const whole = place(0, 0, 1, 1)
const read = (paint: (x: number, y: number) => readonly number[], at = whole) =>
  readCluster(clusterPlacements([at])[0], pixels(paint), 0)

describe('classification, the table of the report', () => {
  it('classifies scans on various paper colors and densities as drawings', () => {
    const cases: readonly [string, (x: number, y: number) => readonly number[], number][] = [
      ['white paper', scan([250, 250, 250], 0.09), 0.91],
      ['yellow paper', scan([235, 225, 170], 0.09), 0.91],
      ['gray paper', scan([200, 200, 200], 0.08), 0.92],
      ['the repo scan, less paper', scan([236, 236, 230], 0.16), 0.84],
      ['the densest real sheet', scan([250, 250, 250], 0.34), 0.66],
    ]
    for (const [name, paint, share] of cases) {
      const reading = read(paint)
      expect(reading.kind, name).toBe('drawing')
      expect(reading.paperShare, name).toBeCloseTo(share, 1)
    }
  })

  it('classifies color, B&W, sepia and high-key photos as photos, full page or part of it', () => {
    const cases: readonly [string, (x: number, y: number) => readonly number[]][] = [
      ['color', colorPhoto],
      ['black and white', grayPhoto],
      ['sepia', sepiaPhoto],
      ['high-key color', highKey(0.44, colorPhoto)],
      ['high-key black and white', highKey(0.44, grayPhoto)],
    ]
    for (const [name, paint] of cases) {
      expect(read(paint).kind, name).toBe('photo')
      expect(read(paint, place(0.1, 0.1, 0.5, 0.5)).kind, `${name} partial`).toBe('photo')
    }
  })

  it('reads a chart or a logo on white as a drawing', () => {
    const chart = (x: number, y: number) =>
      x > 0.2 && x < 0.4 && y < 0.5 ? [200, 40, 40] : [255, 255, 255]
    expect(read(chart, place(0, 0, 1, 0.6)).kind).toBe('drawing')
  })

  it('reads an image under a wipeout as paper: pixels decide', () => {
    expect(read(() => [255, 255, 255], place(0.2, 0.2, 0.3, 0.3)).kind).toBe('drawing')
  })

  it('sends a cluster filling under half its box to the drawing, whatever its pixels', () => {
    const strips = Array.from({ length: 20 }, (_, i) => place(0.1, 0.1 + i * 0.002, 0.05, 0.0005))
    const [cluster] = clusterPlacements(strips)
    expect(cluster.merged).toBe(true)
    expect(cluster.fill).toBeLessThan(0.5)
    expect(readCluster(cluster, pixels(colorPhoto), 0).kind).toBe('drawing')
  })

  it('keeps the threshold between the high-key photo and the densest sheet', () => {
    expect(read(highKey(0.49, grayPhoto)).paperShare).toBeLessThan(0.6)
    expect(read(scan([250, 250, 250], 0.34)).paperShare).toBeGreaterThanOrEqual(0.6)
  })
})

describe('keying', () => {
  it('keys a photo with white corners, not one with its own to the corner', () => {
    const inEllipse = (x: number, y: number) =>
      Math.hypot((x - 0.5) / 0.4, (y - 0.5) / 0.4) < 1 ? colorPhoto(x, y) : [255, 255, 255]
    const keyed = classifyPage(clusterPlacements([place(0.1, 0.1, 0.8, 0.8)]), pixels(inEllipse), 0)
    expect(keyed.photos[0].keyed).toBe(true)
    const square = classifyPage(clusterPlacements([whole]), pixels(colorPhoto), 0)
    expect(square.photos[0].keyed).toBe(false)
  })

  it('keys a merged cluster with gaps', () => {
    const parts = [place(0.1, 0.1, 0.3, 0.3), place(0.401, 0.1, 0.3, 0.2)]
    const page = classifyPage(clusterPlacements(parts), pixels(colorPhoto), 0)
    expect(page.photos).toHaveLength(1)
    expect(page.photos[0].keyed).toBe(true)
  })

  it('reads what shows of a clipped photo, not the corners cut off', () => {
    // White outside the clip, a photo inside: the visible corners are the photo's.
    const inClip = (x: number, y: number) =>
      x > 0.3 && x < 0.7 && y > 0.3 && y < 0.7 ? colorPhoto(x, y) : [255, 255, 255]
    const clip = { minX: 0.3, minY: 0.3, maxX: 0.7, maxY: 0.7 }
    const page = classifyPage(clusterPlacements([place(0, 0, 1, 1, clip)]), pixels(inClip), 0)
    expect(page.photos[0].keyed).toBe(false)
    expect(page.photos[0].clip).toEqual(clip)
  })
})

describe('the page white point', () => {
  it('takes the scan’s paper on a page mostly scan', () => {
    const page = classifyPage(clusterPlacements([whole]), pixels(scan([235, 225, 170], 0.09)), 0)
    expect(page.photos).toEqual([])
    expect(page.white[0]).toBeCloseTo(235 / 255, 2)
    expect(page.white[2]).toBeCloseTo(170 / 255, 2)
  })

  it('stays white under a small drawing, or a scan under half the page', () => {
    const small = place(0.1, 0.1, 0.3, 0.3)
    const page = classifyPage(clusterPlacements([small]), pixels(scan([200, 200, 200], 0.05)), 0)
    expect(page).toBe(NO_PAGE_PHOTOS)
  })

  it('stays white on a page with a photo only', () => {
    expect(classifyPage(clusterPlacements([whole]), pixels(colorPhoto), 0).white).toEqual([1, 1, 1])
  })
})

describe('clustering', () => {
  it('merges strips that touch, leaves others apart, and sums their area', () => {
    const strips = Array.from({ length: 100 }, (_, i) => place(0.1, 0.1 + i * 0.001, 0.2, 0.001))
    const clusters = clusterPlacements([...strips, place(0.7, 0.7, 0.1, 0.1)])
    expect(clusters).toHaveLength(2)
    const merged = clusters.find((c) => c.merged)!
    expect(merged.bounds.minX).toBeCloseTo(0.1)
    expect(merged.bounds.maxY).toBeCloseTo(0.2)
    expect(merged.fill).toBeCloseTo(1, 5)
    expect(merged.edgeS).toEqual({ x: expect.closeTo(0.2), y: 0 })
  })

  it('merges across gaps of 0.002 of the page only', () => {
    expect(clusterPlacements([place(0, 0, 0.1, 0.1), place(0.1019, 0, 0.1, 0.1)])).toHaveLength(1)
    expect(clusterPlacements([place(0, 0, 0.1, 0.1), place(0.1021, 0, 0.1, 0.1)])).toHaveLength(2)
  })

  it('merges a chain that only joins on a later pass', () => {
    // Sorted by left edge, the last joins the first two only once they are one box.
    const clusters = clusterPlacements([
      place(0, 0, 0.1, 0.1),
      place(0.3, 0.3, 0.1, 0.1),
      place(0.05, 0.05, 0.1, 0.3),
      place(0.14, 0.34, 0.2, 0.02),
    ])
    expect(clusters).toHaveLength(1)
  })

  it('leaves a rotated placement alone and whole', () => {
    const rotated = {
      origin: { x: 0.4, y: 0.3 },
      edgeS: { x: 0.2, y: 0.1 },
      edgeT: { x: -0.1, y: 0.2 },
      clip: null,
    }
    const clusters = clusterPlacements([rotated, place(0.35, 0.35, 0.1, 0.1)])
    expect(clusters).toHaveLength(2)
    const alone = clusters.find((c) => c.edgeS.y !== 0)!
    expect(alone.merged).toBe(false)
    expect(alone.cover).toBeCloseTo(0.05)
  })

  it('drops what lies off the page or under an empty clip', () => {
    const off = place(1.2, 0.2, 0.1, 0.1)
    const empty = place(0.2, 0.2, 0.1, 0.1, { minX: 0.5, minY: 0.5, maxX: 0.6, maxY: 0.6 })
    expect(clusterPlacements([off, empty])).toEqual([])
  })

  it('merges 6,776 strips into one photo', () => {
    const strips = Array.from({ length: 6776 }, (_, i) =>
      place(0.8, 0.1 + i * 0.00001, 0.1, 0.00001),
    )
    expect(clusterPlacements(strips)).toHaveLength(1)
  })
})

describe('rotation', () => {
  /** The view's own transform: a page 200 by 100 mm shown at a slot, rotated. */
  const slotOf = (rotation: PdfRotation): PageSlot => {
    const turned = rotation === 90 || rotation === 270
    const widthMm = turned ? 100 : 200
    const heightMm = turned ? 200 : 100
    return {
      pageId: 'p',
      index: 0,
      sourceIndex: 0,
      rotation,
      pageSize: { widthMm: 200, heightMm: 100 },
      widthMm,
      heightMm,
      left: 1000,
      right: 1000 + widthMm,
      top: 500,
      bottom: 500 - heightMm,
    } as PageSlot
  }

  it('maps page to shown as the page view does at every rotation', () => {
    for (const rotation of ROTATIONS) {
      const slot = slotOf(rotation)
      for (const page of [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: 0.25, y: 0.6 },
      ]) {
        const stack = pageToStack(slot, { x: page.x * 200, y: page.y * 100 })
        const shown = pageToShown(rotation, page)
        expect(shown.x, `${rotation}°`).toBeCloseTo((stack.x - slot.left) / slot.widthMm)
        expect(shown.y, `${rotation}°`).toBeCloseTo((stack.y - slot.bottom) / slot.heightMm)
        expect(shownToPage(rotation, shown).x, `${rotation}°`).toBeCloseTo(page.x)
        expect(shownToPage(rotation, shown).y, `${rotation}°`).toBeCloseTo(page.y)
      }
    }
  })

  it('finds a photo in a preview drawn at every rotation', () => {
    for (const rotation of ROTATIONS) {
      // A photo at a corner of the page, drawn into the rotated (and flipped) buffer.
      const box = { minX: 0.1, minY: 0.6, maxX: 0.4, maxY: 0.9 }
      const inPhoto = (x: number, y: number) => {
        const page = shownToPage(rotation, { x, y })
        return page.x > box.minX && page.x < box.maxX && page.y > box.minY && page.y < box.maxY
      }
      const paint = (x: number, y: number) => (inPhoto(x, y) ? colorPhoto(x, y) : [255, 255, 255])
      const cluster = clusterPlacements([place(0.1, 0.6, 0.3, 0.3)])
      const page = classifyPage(cluster, pixels(paint), rotation)
      expect(page.photos, `${rotation}°`).toHaveLength(1)
      // The same placement read at the wrong rotation sees white paper.
      const wrong = classifyPage(cluster, pixels(paint), ((rotation + 180) % 360) as PdfRotation)
      expect(wrong.photos, `${rotation}° wrong`).toHaveLength(0)
    }
  })

  /** The material's own arithmetic on the arrays. */
  const unitPoint = (
    out: ReturnType<typeof createTilePhotoArrays>,
    i: number,
    p: number,
    q: number,
  ) => ({
    s: out.s[4 * i] * p + out.s[4 * i + 1] * q + out.s[4 * i + 2],
    t: out.t[3 * i] * p + out.t[3 * i + 1] * q + out.t[3 * i + 2],
  })
  const photo = (over: Partial<PagePhoto> = {}): PagePhoto => ({
    origin: { x: 0.2, y: 0.3 },
    edgeS: { x: 0.4, y: 0 },
    edgeT: { x: 0, y: 0.2 },
    clip: null,
    bounds: { minX: 0.2, minY: 0.3, maxX: 0.6, maxY: 0.5 },
    keyed: false,
    cover: 0.08,
    ...over,
  })

  it('takes a tile’s uv to the photo’s square at every rotation', () => {
    for (const rotation of ROTATIONS) {
      const out = createTilePhotoArrays()
      const whole = { x0: 0, y0: 0, dx: 1, dy: 1 }
      expect(writeTilePhotos(out, [photo()], whole, rotation), `${rotation}°`).toBe(1)
      for (const [s, t] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [0.5, 0.25],
      ]) {
        const shown = pageToShown(rotation, { x: 0.2 + s * 0.4, y: 0.3 + t * 0.2 })
        const at = unitPoint(out, 0, shown.x, shown.y)
        expect(at.s, `${rotation}°`).toBeCloseTo(s, 5)
        expect(at.t, `${rotation}°`).toBeCloseTo(t, 5)
      }
    }
  })

  it('maps a part of the page, rotated photo and clip at every rotation', () => {
    for (const rotation of ROTATIONS) {
      const out = createTilePhotoArrays()
      const rotated = photo({
        origin: { x: 0.4, y: 0.3 },
        edgeS: { x: 0.2, y: 0.1 },
        edgeT: { x: -0.1, y: 0.2 },
        clip: { minX: 0.35, minY: 0.35, maxX: 0.5, maxY: 0.45 },
        bounds: { minX: 0.35, minY: 0.35, maxX: 0.5, maxY: 0.45 },
      })
      const tile = { x0: 0.25, y0: 0.25, dx: 0.5, dy: 0.5 }
      expect(writeTilePhotos(out, [rotated], tile, rotation), `${rotation}°`).toBe(1)
      const page = { x: 0.4 + 0.5 * 0.2 + 0.25 * -0.1, y: 0.3 + 0.5 * 0.1 + 0.25 * 0.2 }
      const shown = pageToShown(rotation, page)
      const p = (shown.x - tile.x0) / tile.dx
      const q = (shown.y - tile.y0) / tile.dy
      const at = unitPoint(out, 0, p, q)
      expect(at.s, `${rotation}°`).toBeCloseTo(0.5, 5)
      expect(at.t, `${rotation}°`).toBeCloseTo(0.25, 5)
      const a = pageToShown(rotation, { x: 0.35, y: 0.35 })
      const b = pageToShown(rotation, { x: 0.5, y: 0.45 })
      expect(out.clip[0], `${rotation}°`).toBeCloseTo((Math.min(a.x, b.x) - tile.x0) / tile.dx, 5)
      expect(out.clip[1], `${rotation}°`).toBeCloseTo((Math.min(a.y, b.y) - tile.y0) / tile.dy, 5)
      expect(out.clip[2], `${rotation}°`).toBeCloseTo((Math.max(a.x, b.x) - tile.x0) / tile.dx, 5)
      expect(out.clip[3], `${rotation}°`).toBeCloseTo((Math.max(a.y, b.y) - tile.y0) / tile.dy, 5)
    }
  })
})

describe('tile uniforms', () => {
  const photoAt = (x: number, y: number, size: number, keyed = false): PagePhoto => ({
    origin: { x, y },
    edgeS: { x: size, y: 0 },
    edgeT: { x: 0, y: size },
    clip: null,
    bounds: { minX: x, minY: y, maxX: x + size, maxY: y + size },
    keyed,
    cover: size * size,
  })
  const whole = { x0: 0, y0: 0, dx: 1, dy: 1 }

  it('frames a tile from its rectangle on the page', () => {
    const frame = tileFrame(
      { minX: 110, maxX: 120, minY: 40, maxY: 60 },
      { left: 100, right: 200, bottom: 0, top: 100 },
    )
    expect(frame).toEqual({ x0: 0.1, y0: 0.4, dx: 0.1, dy: 0.2 })
  })

  it('selects those reaching the tile, in the page’s order', () => {
    const photos = [photoAt(0, 0, 0.3), photoAt(0.7, 0.7, 0.2), photoAt(0.1, 0.1, 0.1)]
    const tile = { x0: 0, y0: 0, dx: 0.5, dy: 0.5 }
    expect(selectTilePhotos(photos, tile, 0)).toEqual([photos[0], photos[2]])
    // At 180° that tile shows the other corner.
    expect(selectTilePhotos(photos, tile, 180)).toEqual([photos[1]])
  })

  it('caps at 24: the largest stay, the smallest follow the tone', () => {
    const photos = Array.from({ length: 30 }, (_, i) => photoAt(0.01 * i, 0, 0.5 - 0.01 * i))
    const chosen = selectTilePhotos(photos, whole, 0)
    expect(chosen).toHaveLength(PAGE_TONE_MAX_PHOTOS)
    expect(chosen).toEqual(photos.slice(0, 24))
    const out = createTilePhotoArrays()
    expect(writeTilePhotos(out, photos, whole, 0)).toBe(24)
    expect(out.s).toHaveLength(96)
    expect(out.t).toHaveLength(72)
    expect(out.clip).toHaveLength(96)
  })

  it('marks keyed in w, and a photo with no clip with a box that means none', () => {
    const out = createTilePhotoArrays()
    writeTilePhotos(out, [photoAt(0, 0, 0.2, true), photoAt(0.5, 0.5, 0.1)], whole, 0)
    expect(out.s[3]).toBe(1)
    expect(out.s[7]).toBe(0)
    expect([...out.clip.slice(0, 4)]).toEqual([-1e6, -1e6, 1e6, 1e6])
  })

  it('classifies photos largest first', () => {
    const paint = colorPhoto
    const page = classifyPage(
      clusterPlacements([
        place(0, 0, 0.1, 0.1),
        place(0.5, 0.5, 0.4, 0.4),
        place(0.2, 0.2, 0.2, 0.2),
      ]),
      pixels(paint),
      0,
    )
    expect(page.photos.map((p) => p.cover.toFixed(2))).toEqual(['0.16', '0.04', '0.01'])
  })
})

describe('the hold at the paper', () => {
  const held = (over: Partial<Parameters<typeof pageHeldAtPaper>[0]> = {}) =>
    pageHeldAtPaper({
      mode: 'dark',
      classified: false,
      capped: false,
      imagesRead: false,
      previewReady: false,
      ...over,
    })

  it('never holds in Original, or with an answer', () => {
    expect(held({ mode: 'original' })).toBe(false)
    expect(held({ classified: true })).toBe(false)
  })

  it('holds in Dim and Dark until the cap', () => {
    expect(held()).toBe(true)
    expect(held({ mode: 'dim', imagesRead: true })).toBe(true)
    expect(held({ capped: true })).toBe(false)
    expect(held({ capped: true, imagesRead: true })).toBe(false)
  })

  it('past the cap holds only for a read of pixels already here', () => {
    expect(held({ capped: true, imagesRead: true, previewReady: true })).toBe(true)
    expect(held({ capped: true, previewReady: true })).toBe(false)
  })
})
