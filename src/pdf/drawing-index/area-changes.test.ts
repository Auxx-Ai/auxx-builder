/**
 * Changes inside an area between levels: the pairs of adjacent levels through the fits, the visual
 * diff restricted to the area with its clouds on both pages, each kind of semantic change, and the
 * timeline with its runs, changes, top and places to go to. Over a hand-made grid: lines A–E
 * (horizontal, 6 m apart) and 1–6 (vertical, 6 m apart); each level's plan at 1:100 placed
 * differently on its page.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { similarityAffine } from '../compare/alignment'
import { type CompareBitmap, compareDiffOptions, diffBitmaps, whiteOutside } from '../compare/diff'
import { applySheetTransform, invertSheetTransform } from '../project/sheet-links'
import {
  type AreaGrid,
  type AreaLevelClip,
  type AreaLevelReading,
  areaClouds,
  areaDiffPairs,
  areaLevelPairs,
  areaTimeline,
  compareAreaLevels,
  goToOf,
  gridSpotOf,
  joinWalls,
  similarityOf,
  wallText,
} from './area-changes'
import type { FitTransform } from './view-fits'

const GRID: AreaGrid = {
  families: [
    {
      angleDeg: 0,
      lines: ['A', 'B', 'C', 'D', 'E'].map((name, i) => ({ name, offsetMm: i * 6000 })),
    },
    {
      // Vertical lines: the normal (−1, 0), so a line at x sits at offset −x.
      angleDeg: 90,
      lines: ['1', '2', '3', '4', '5', '6'].map((name, i) => ({ name, offsetMm: -i * 6000 })),
    },
  ],
}

/** The area: 2/B to 5/E's corner, grid mm. */
const AREA: Point2[] = [
  { x: 6000, y: 6000 },
  { x: 24000, y: 6000 },
  { x: 24000, y: 24000 },
  { x: 6000, y: 24000 },
]

/** A view at 1:100 whose grid origin sits at page (ox, oy) mm: page mm → grid mm. */
const fitAt = (ox: number, oy: number): FitTransform => [100, 0, 0, 100, -100 * ox, -100 * oy]

const LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'ROOF']

function clip(order: number, options: Partial<AreaLevelClip> = {}): AreaLevelClip {
  const transform =
    options.transform === undefined ? fitAt(40 + order, 30 + 2 * order) : options.transform
  const back = transform && invertSheetTransform(transform)
  return {
    level: { id: `level-${order}`, name: LEVELS[order], order },
    discipline: 'structural',
    view: {
      documentId: 'pdf-s',
      viewId: `view:${order}`,
      pageId: `p${order}`,
      sheetNumber: `S-1${String(order).padStart(2, '0')}`,
    },
    regionMm: back ? AREA.map((p) => applySheetTransform(back, p)) : [],
    fitQuality: transform ? 'good' : null,
    ...options,
    transform,
  }
}

const reading = (
  c: AreaLevelClip,
  content: Partial<Omit<AreaLevelReading, 'clip' | 'read'>> = {},
  read: Partial<AreaLevelReading['read']> = {},
): AreaLevelReading => ({
  clip: c,
  walls: [],
  slabs: [],
  openings: [],
  steps: [],
  columns: [],
  ...content,
  read: { walls: true, regions: true, columns: true, ...read },
})

const square = (x: number, y: number, side: number): Point2[] => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
]

/** The core: a wall on D (18 m), a slab over the area, a column at 3/C. */
const CORE = {
  walls: [{ a: { x: 7000, y: 18000 }, b: { x: 23000, y: 18000 }, thicknessMm: 300 }],
  slabs: [{ outline: square(0, 0, 30000), thicknessMm: 254, text: '10" SLAB' }],
  columns: [{ at: { x: 12000, y: 12000 }, mark: 'C3', widthMm: 610, depthMm: 610, size: null }],
}

describe('adjacent levels through the fits', () => {
  it('pairs each level with the one below, per discipline, in level order', () => {
    const clips = [clip(2), clip(0), clip(1), { ...clip(0), discipline: 'architectural' }]
    const pairs = areaLevelPairs(clips)
    expect(pairs.map((p) => [p.discipline, p.lower.level.name, p.upper.level.name])).toEqual([
      ['structural', 'L1', 'L2'],
      ['structural', 'L2', 'L3'],
    ])
    // The lower page's point of a grid spot lands on the upper page's point of it.
    const [first] = pairs
    const spot = { x: 12000, y: 18000 }
    const onLower = applySheetTransform(invertSheetTransform(first.lower.transform!)!, spot)
    const onUpper = applySheetTransform(invertSheetTransform(first.upper.transform!)!, spot)
    const mapped = applySheetTransform(first.lowerToUpperMm!, onLower)
    expect(mapped.x).toBeCloseTo(onUpper.x, 6)
    expect(mapped.y).toBeCloseTo(onUpper.y, 6)
    expect(first.quality).toBe('good')
  })

  it('lists a pair with an unaligned view without a transform', () => {
    const pairs = areaLevelPairs([clip(0), clip(1, { transform: null })])
    expect(pairs[0].lowerToUpperMm).toBeNull()
    expect(pairs[0].quality).toBeNull()
    expect(areaDiffPairs(pairs)).toEqual([])
  })

  it('reads a fit as Compare’s similarity and back', () => {
    const affine: FitTransform = [0.8, 0.6, -0.6, 0.8, 12, -4]
    const similarity = similarityOf(affine)!
    expect(similarity.scale).toBeCloseTo(1, 9)
    expect(similarity.rotationDeg).toBeCloseTo(36.8699, 3)
    similarityAffine(similarity).forEach((value, i) => expect(value).toBeCloseTo(affine[i], 9))
    // A mirror is no similarity.
    expect(similarityOf([1, 0, 0, -1, 0, 0])).toBeNull()
  })
})

describe('the linework diff inside the area', () => {
  /** A white page of `w` × `h` mm at 2 px/mm with dark boxes (page mm). */
  function page(w: number, h: number, boxes: [number, number, number, number][]): CompareBitmap {
    const pxPerMm = 2
    const widthPx = w * pxPerMm
    const heightPx = h * pxPerMm
    const pixels = new Uint8Array(widthPx * heightPx).fill(255)
    for (const [x0, y0, x1, y1] of boxes)
      for (let y = Math.round((h - y1) * pxPerMm); y < Math.round((h - y0) * pxPerMm); y++)
        for (let x = Math.round(x0 * pxPerMm); x < Math.round(x1 * pxPerMm); x++)
          pixels[y * widthPx + x] = 0
    return { widthPx, heightPx, pixels, pxPerMm, heightMm: h }
  }

  it('whites out what lies outside a polygon', () => {
    const bitmap = page(20, 10, [[0, 0, 20, 10]])
    whiteOutside(bitmap, [
      { x: 5, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 5, y: 10 },
    ])
    const dark = [...bitmap.pixels].filter((v) => v === 0).length
    expect(dark).toBe(10 * 20)
    expect(bitmap.pixels[0]).toBe(255)
    expect(bitmap.pixels[2 * 20 * 2 + 12]).toBe(0)
  })

  it('clouds what changed inside the area on both levels’ pages, nothing outside', () => {
    const lower = clip(0)
    const upper = clip(1)
    const [pair] = areaLevelPairs([lower, upper])
    // Grid mm → each page's mm.
    const onPage = (c: AreaLevelClip, p: Point2) =>
      applySheetTransform(invertSheetTransform(c.transform!)!, p)
    const boxAt = (c: AreaLevelClip, x0: number, y0: number, x1: number, y1: number) => {
      const a = onPage(c, { x: x0, y: y0 })
      const b = onPage(c, { x: x1, y: y1 })
      return [a.x, a.y, b.x, b.y] as [number, number, number, number]
    }
    // Both levels: the wall on D. The upper adds a wall inside the area (on C, 12 m) and one
    // outside it (on A, 0 m).
    const wallD = (c: AreaLevelClip) => boxAt(c, 7000, 17850, 23000, 18150)
    const older = page(400, 300, [wallD(lower)])
    const newer = page(400, 300, [
      wallD(upper),
      boxAt(upper, 8000, 11850, 20000, 12150),
      boxAt(upper, 8000, -150, 20000, 150),
    ])
    const [diff] = areaDiffPairs([pair])
    whiteOutside(older, diff.olderClipMm)
    whiteOutside(newer, diff.newerClipMm)
    const regions = diffBitmaps(
      older,
      newer,
      similarityAffine(diff.transform),
      compareDiffOptions('medium', 1),
    )
    expect(regions).toHaveLength(1)
    expect(regions[0].change).toBe('added')
    const clouds = areaClouds(pair, regions)
    expect(clouds.map((c) => [c.side, c.levelId, c.pageId, c.change])).toEqual([
      ['upper', 'level-1', 'p1', 'added'],
      ['lower', 'level-0', 'p0', 'added'],
    ])
    // On each page the cloud is round the new wall's place there (12 m, from 8 m to 20 m).
    for (const cloud of clouds) {
      const c = cloud.side === 'upper' ? upper : lower
      const centre = onPage(c, { x: 14000, y: 12000 })
      expect((cloud.boxMm.minX + cloud.boxMm.maxX) / 2).toBeCloseTo(centre.x, 0)
      expect((cloud.boxMm.minY + cloud.boxMm.maxY) / 2).toBeCloseTo(centre.y, 0)
      expect(cloud.loopMm).toHaveLength(4)
      expect(cloud.color).toMatch(/^#[0-9a-f]{6}$/)
    }
  })
})

describe('what changed between two levels', () => {
  const below = clip(0)
  const above = clip(1)
  const compare = (
    lower: Partial<Omit<AreaLevelReading, 'clip' | 'read'>>,
    upper: Partial<Omit<AreaLevelReading, 'clip' | 'read'>>,
    read: Partial<AreaLevelReading['read']> = {},
  ) => compareAreaLevels(AREA, reading(below, lower, read), reading(above, upper, read), GRID)

  it('names places by the grid', () => {
    expect(gridSpotOf(GRID, { x: 12100, y: 17800 })).toBe('D/3')
    expect(gridSpotOf(null, { x: 0, y: 0 })).toBeNull()
    expect(wallText(GRID, { a: { x: 7000, y: 18200 }, b: { x: 23000, y: 18200 } })).toBe(
      'wall on D',
    )
    expect(wallText(GRID, { a: { x: 16900, y: 7000 }, b: { x: 17100, y: 16000 } })).toBe(
      'wall at C/4',
    )
  })

  it('finds nothing where nothing changed, within the fits’ slack', () => {
    const moved = {
      walls: [{ a: { x: 7100, y: 18080 }, b: { x: 22900, y: 18080 }, thicknessMm: 310 }],
      slabs: CORE.slabs,
      columns: [{ ...CORE.columns[0], at: { x: 12100, y: 11950 } }],
    }
    expect(compare(CORE, moved)).toEqual([])
  })

  it('joins wall pieces in one line into one wall', () => {
    const pieces = [
      { a: { x: 7000, y: 18000 }, b: { x: 12000, y: 18000 }, thicknessMm: 300 },
      { a: { x: 13000, y: 18020 }, b: { x: 23000, y: 18020 }, thicknessMm: 300 },
      { a: { x: 7000, y: 6000 }, b: { x: 7000, y: 12000 }, thicknessMm: 200 },
    ]
    const joined = joinWalls(pieces)
    expect(joined).toHaveLength(2)
    expect(Math.hypot(joined[0].b.x - joined[0].a.x, joined[0].b.y - joined[0].a.y)).toBeCloseTo(
      16000,
      -2,
    )
    expect(compare({ walls: CORE.walls }, { walls: pieces.slice(0, 2) })).toEqual([])
  })

  it('reads walls ending, starting, moved and thinner', () => {
    const wallOn3 = { a: { x: 12000, y: 7000 }, b: { x: 12000, y: 16000 }, thicknessMm: 200 }
    const ended = compare({ walls: CORE.walls }, { walls: [] })
    expect(ended).toMatchObject([{ kind: 'wall-ends', text: 'wall on D ends' }])
    expect(ended[0].gridMm).toEqual({ x: 15000, y: 18000 })
    expect(compare({ walls: [] }, { walls: [wallOn3] })).toMatchObject([
      { kind: 'wall-starts', text: 'wall on 3 starts' },
    ])
    const moved = compare(
      { walls: CORE.walls },
      { walls: [{ ...CORE.walls[0], a: { x: 7000, y: 18500 }, b: { x: 23000, y: 18500 } }] },
    )
    expect(moved).toMatchObject([{ kind: 'wall-moved' }])
    expect(moved[0].text).toBe('wall on D moves 19 5/8″')
    const thinner = compare(
      { walls: CORE.walls },
      { walls: [{ ...CORE.walls[0], thicknessMm: 200 }] },
    )
    expect(thinner).toMatchObject([{ kind: 'wall-thinner' }])
    expect(thinner[0].text).toMatch(/^wall on D thinner \(11 3\/4″ → 7 7\/8″\)$/)
  })

  it('reads the slab outline and its thickness changing inside the area only', () => {
    // A notch of 6 × 6 m at the area's corner (2/B), and a change outside the area (none).
    const notched = [
      { x: 0, y: 0 },
      { x: 30000, y: 0 },
      { x: 30000, y: 30000 },
      { x: 0, y: 30000 },
      { x: 0, y: 12000 },
      { x: 12000, y: 12000 },
      { x: 12000, y: 0 },
    ]
    const outline = compare(
      { slabs: CORE.slabs },
      { slabs: [{ outline: notched, thicknessMm: 254, text: null }] },
    )
    expect(outline).toHaveLength(1)
    expect(outline[0]).toMatchObject({ kind: 'slab-outline' })
    expect(outline[0].text).toMatch(/^slab outline changed \(3[4-8]\.\d m² less\)$/)
    expect(outline[0].gridMm.x).toBeCloseTo(9000, -3)
    const outside = compare(
      { slabs: CORE.slabs },
      {
        slabs: [
          {
            outline: square(0, 0, 30000).map((p) => ({ x: p.x, y: p.y === 0 ? 3000 : p.y })),
            thicknessMm: 254,
            text: null,
          },
        ],
      },
    )
    expect(outside).toEqual([])
    expect(
      compare({ slabs: CORE.slabs }, { slabs: [{ ...CORE.slabs[0], thicknessMm: 203.2 }] }),
    ).toMatchObject([{ kind: 'slab-thickness', text: 'slab 10″ → 8″' }])
  })

  it('reads openings added, closed and resized, and steps', () => {
    const shaft = { outline: square(17000, 7000, 2000), text: null }
    expect(compare({}, { openings: [shaft] })).toMatchObject([
      { kind: 'opening-added', text: 'opening added (B/4)' },
    ])
    expect(compare({ openings: [shaft] }, {})).toMatchObject([
      { kind: 'opening-removed', text: 'opening (B/4) closed' },
    ])
    expect(
      compare(
        { openings: [shaft] },
        { openings: [{ outline: square(17000, 7000, 3000), text: null }] },
      ),
    ).toMatchObject([{ kind: 'opening-changed', text: 'opening (B/4) larger' }])
    const step = { a: { x: 6000, y: 15000 }, b: { x: 24000, y: 15000 }, depthMm: 50 }
    expect(compare({}, { steps: [step] })).toMatchObject([{ kind: 'step-added' }])
    expect(compare({ steps: [step] }, { steps: [{ ...step, a: { x: 6000, y: 15100 } }] })).toEqual(
      [],
    )
    expect(compare({ steps: [step] }, {})).toMatchObject([{ kind: 'step-removed' }])
  })

  it('reads columns that do not stack or change size', () => {
    const c3 = CORE.columns[0]
    expect(compare({ columns: [c3] }, {})).toMatchObject([
      { kind: 'column-stops', text: 'column C3 at C/3 stops' },
    ])
    expect(
      compare({ columns: [c3] }, { columns: [{ ...c3, at: { x: 13000, y: 12000 } }] }),
    ).toMatchObject([
      { kind: 'column-stops' },
      { kind: 'column-starts', text: 'column C3 at C/3 starts (not on one below)' },
    ])
    expect(
      compare({ columns: [c3] }, { columns: [{ ...c3, widthMm: 457.2, depthMm: 457.2 }] }),
    ).toMatchObject([{ kind: 'column-size', text: 'column C3 at C/3 24″ → 18″' }])
    // The schedule's sizes as written.
    expect(
      compare(
        { columns: [{ ...c3, size: '24"x24"' }] },
        { columns: [{ ...c3, widthMm: 457.2, depthMm: 457.2, size: '18"x18"' }] },
      ),
    ).toMatchObject([{ text: 'column C3 at C/3 24"x24" → 18"x18"' }])
  })

  it('compares only the kinds both levels read', () => {
    expect(compare({ ...CORE }, {}, { walls: false, regions: false, columns: false })).toEqual([])
    expect(
      compareAreaLevels(
        AREA,
        reading(below, CORE),
        reading(above, {}, { walls: false, columns: false }),
        GRID,
      ),
    ).toMatchObject([{ kind: 'slab-outline' }])
  })
})

describe('the timeline of an area', () => {
  /** L1 to ROOF: the core as below to L8, its wall on D gone at L9, an opening at L10. */
  function stack(options: { unalignedAt?: number } = {}) {
    const shaft = { outline: square(17000, 7000, 2000), text: null }
    return LEVELS.map((_, order) => {
      const c = clip(order, order === options.unalignedAt ? { transform: null } : {})
      return reading(c, {
        walls: order < 8 ? CORE.walls : [],
        slabs: CORE.slabs,
        columns: CORE.columns,
        openings: order >= 9 ? [shaft] : [],
      })
    })
  }

  it('reads runs with no change, the changed levels and the top', () => {
    const [timeline] = areaTimeline({ name: 'Core', polygon: AREA }, stack(), GRID)
    expect(timeline.discipline).toBe('structural')
    expect(timeline.text).toBe(
      'Core: as below L1–L8, wall on D ends at L9, opening added (B/4) at L10, ends at ROOF',
    )
    expect(timeline.steps.map((step) => [step.kind, step.level.name])).toEqual([
      ['same', 'L8'],
      ['changes', 'L9'],
      ['changes', 'L10'],
      ['top', 'ROOF'],
    ])
    expect(timeline.steps[0].fromLevel).toEqual({ id: 'level-0', name: 'L1' })
    expect(timeline.steps[3].fromLevel).toEqual({ id: 'level-9', name: 'L10' })
  })

  it('gives each step a place to go to on its level’s page', () => {
    const [timeline] = areaTimeline({ name: 'Core', polygon: AREA }, stack(), GRID)
    const wall = timeline.steps[1]
    expect(wall.goTo).toMatchObject({
      levelId: 'level-8',
      documentId: 'pdf-s',
      pageId: 'p8',
      viewId: 'view:8',
      sheetNumber: 'S-108',
      gridMm: { x: 15000, y: 18000 },
    })
    // Page mm of L9's view: 15 m and 18 m at 1:100 from its origin at (48, 46) mm.
    expect(wall.goTo!.pageMm.x).toBeCloseTo(48 + 150, 6)
    expect(wall.goTo!.pageMm.y).toBeCloseTo(46 + 180, 6)
    expect(goToOf(clip(0, { transform: null }), { x: 0, y: 0 })).toBeNull()
  })

  it('names a level not compared where a view is unaligned', () => {
    const [timeline] = areaTimeline(
      { name: 'Core', polygon: AREA },
      stack({ unalignedAt: 4 }),
      GRID,
    )
    expect(timeline.text).toBe(
      'Core: as below L1–L4, L5 not compared (S-104 unaligned), L6 not compared (S-104 unaligned), as below L6–L8, wall on D ends at L9, opening added (B/4) at L10, ends at ROOF',
    )
  })

  it('keeps one timeline per discipline', () => {
    const readings = [
      ...stack().slice(0, 3),
      ...[0, 1].map((order) => reading({ ...clip(order), discipline: 'architectural' })),
    ]
    const timelines = areaTimeline({ name: 'Core', polygon: AREA }, readings, GRID)
    expect(timelines.map((t) => [t.discipline, t.text])).toEqual([
      ['structural', 'Core: as below L1–L3, ends at L3'],
      ['architectural', 'Core: as below L1–L2, ends at L2'],
    ])
  })
})
