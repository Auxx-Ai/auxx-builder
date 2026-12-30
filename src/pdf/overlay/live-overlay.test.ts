/**
 * Live overlays: the presets' sources (the other discipline at the level, the level below and above
 * in the discipline, the finest covering plan), chosen sources on one view, the transform through
 * the fits and its fit in words, the notes when nothing shows, the geometry of the tiles on the
 * page (clip, swipe, the source part in view, the tile level), Overlay Pages' grid fit, and the
 * store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAffine } from '../../geometry/affine2'
import { applySimilarity } from '../model/page-alignment'
import type { DocumentIndex, IndexedSheet, IndexedView } from '../drawing-index/index-view'
import { readLevelList } from '../drawing-index/level-list'
import { readViewFits } from '../drawing-index/view-fits'
import { applySheetTransform } from '../project/sheet-links'
import type { PageSlot } from '../view/page-layout'
import type { TileJob } from '../view/tile-schedule'
import {
  DEFAULT_LIVE_OVERLAY,
  LIVE_OVERLAY,
  type LiveOverlaySettings,
  type LiveOverlayState,
  type LiveOverlayView,
  OVERLAY_COLOR_PAIR_COLORS,
  OVERLAY_LEGEND_OVER_NOTE,
  TWO_COLORS_ONE_SOURCE,
  colorOverlayViews,
  liveOverlayLegendTitle,
  liveOverlayOn,
  overlayColorsOf,
  overlayLegend,
  liveOverlayViews,
  overlayChoices,
  overlayFitText,
  overlaySourceLabel,
  overlayUnavailable,
  pageFitBetween,
  placementOf,
  presetLabel,
  similarityOfFit,
} from './live-overlay'
import {
  nearSwipeEdge,
  overlayClip,
  overlaySourcePart,
  overlayStackAffine,
  overlaySwipeAt,
  overlaySwipeEdge,
  overlaySwipeKnob,
  overlayTileLevel,
  overlayTilePatches,
  transformScale,
} from './live-overlay-draw'
import { createLiveOverlayStore, createOverlayPreviewer } from './live-overlay-store'
import { createRevisionOverlayStore, exclusiveOverlays } from './revision-overlay'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

/** The grid, real mm: 1–4 along x, A–C along y. */
const NUMBERS: [string, number][] = [
  ['1', 0],
  ['2', 6000],
  ['3', 12000],
  ['4', 18000],
]
const LETTERS: [string, number][] = [
  ['A', 0],
  ['B', 7000],
  ['C', 14000],
]
const SCALES: Record<number, string> = { 96: '1/8" = 1\'-0"', 192: '1/16" = 1\'-0"' }

/** A plan view drawing the grid at `ratio` with real (0, 0) at `at` on its page. */
function plan(
  id: string,
  title: string,
  ratio: number,
  at: { x: number; y: number },
  numbers?: string[],
): IndexedView {
  const page = (x: number, y: number) => ({ x: at.x + x / ratio, y: at.y + y / ratio })
  const used = NUMBERS.filter(([name]) => !numbers || numbers.includes(name))
  return {
    entryId: `view:${id}`,
    id,
    number: id.replace(/\D/g, '') || null,
    title,
    kind: 'plan',
    planType: 'framing',
    level: /LEVEL (\d+)/.exec(title)?.[0] ?? null,
    scale: SCALES[ratio] ?? null,
    boxMm: box(
      at.x + used[0][1] / ratio - 20,
      at.y - 20,
      at.x + used[used.length - 1][1] / ratio + 20,
      at.y + 14000 / ratio + 20,
    ),
    confidence: 'high',
    grids: {
      names: [...used.map(([n]) => n), ...LETTERS.map(([l]) => l)],
      families: [
        { angleDeg: 90, names: used.map(([n]) => n) },
        { angleDeg: 0, names: LETTERS.map(([l]) => l) },
      ],
      crossings: used.flatMap(([n, x]) =>
        LETTERS.map(([l, y]) => ({ grids: [n, l] as [string, string], point: page(x, y) })),
      ),
      range: null,
    },
  }
}

function sheet(pageId: string, number: string, views: IndexedView[]): IndexedSheet {
  return {
    entryId: `sheet:${pageId}`,
    pageId,
    pageNumber: 1,
    sourceIndex: 0,
    sheetNumber: number,
    title: '',
    discipline: number.startsWith('S') ? 'structural' : 'architectural',
    scale: null,
    confidence: 'high',
    titleBlockMm: null,
    views,
  }
}

function index(documentId: string, sheets: IndexedSheet[]): DocumentIndex {
  return {
    documentId,
    name: documentId,
    pageCount: sheets.length,
    indexedPages: sheets.length,
    state: 'current',
    sheets,
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [],
    shapes: [],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    counts: [],
  }
}

/** Structural L3–L5 at 1/16" (L4 also its east part at 1/8"), architectural L4 at 1/8". */
function tower(): DocumentIndex[] {
  return [
    index('pdf-s', [
      sheet('s3', 'S-103', [plan('v3', 'LEVEL 3 FRAMING PLAN', 192, { x: 60, y: 60 })]),
      sheet('s4', 'S-104', [plan('v4', 'LEVEL 4 FRAMING PLAN', 192, { x: 100, y: 100 })]),
      sheet('s4a', 'S-104A', [
        plan('v41', 'LEVEL 4 FRAMING PLAN - AREA B', 96, { x: 50, y: 50 }, ['3', '4']),
      ]),
      sheet('s5', 'S-105', [plan('v5', 'LEVEL 5 FRAMING PLAN', 192, { x: 80, y: 120 })]),
    ]),
    index('pdf-a', [
      sheet('a4', 'A-104', [plan('v1', 'LEVEL 4 FLOOR PLAN', 96, { x: 40, y: 30 })]),
    ]),
  ]
}

function inputs(indexes = tower()) {
  return {
    list: readLevelList(indexes),
    fits: readViewFits(indexes),
    links: [],
  }
}

const preset = (name: LiveOverlayState['settings']['preset']): LiveOverlayState => ({
  ...DEFAULT_LIVE_OVERLAY,
  settings: { ...DEFAULT_LIVE_OVERLAY.settings, preset: name },
})

/** Where real crossing (x, y) lands on a plan at `ratio` placed at `at`. */
const onPage = (ratio: number, at: { x: number; y: number }, x: number, y: number) => ({
  x: at.x + x / ratio,
  y: at.y + y / ratio,
})

describe('live overlay presets (LG-5)', () => {
  it('draws nothing while off', () => {
    expect(liveOverlayOn(DEFAULT_LIVE_OVERLAY)).toBe(false)
    expect(liveOverlayViews(inputs(), DEFAULT_LIVE_OVERLAY, 'pdf-s')).toEqual([])
  })

  it('puts the structural plan of the level under the architectural one, through the fits', () => {
    const [view] = liveOverlayViews(inputs(), preset('discipline'), 'pdf-a')
    expect(view).toMatchObject({ sheetNumber: 'A-104', levelName: 'LEVEL 4', note: null })
    expect(view.sources).toHaveLength(1)
    const [source] = view.sources
    // The finest structural plan covering A-104's centre: S-104A (grids 3–4) does not reach it.
    expect(source).toMatchObject({ sheetNumber: 'S-104', color: LIVE_OVERLAY.colors.discipline })
    // Crossing 3/B of S-104 lands on 3/B of A-104 (1/16" onto 1/8": twice the size).
    const from = onPage(192, { x: 100, y: 100 }, 12000, 7000)
    const to = onPage(96, { x: 40, y: 30 }, 12000, 7000)
    const mapped = applySheetTransform(source.transform, from)
    expect(mapped.x).toBeCloseTo(to.x, 3)
    expect(mapped.y).toBeCloseTo(to.y, 3)
    expect(source.scale).toBeCloseTo(2, 6)
    expect(source.fit).toBe('fit 0 mm')
    expect(overlaySourceLabel(source)).toBe('S-104 LEVEL 4 FRAMING PLAN · fit 0 mm')
    // And the reverse on a structural plan: the architectural plan.
    const s104 = liveOverlayViews(inputs(), preset('discipline'), 'pdf-s').find(
      (each) => each.sheetNumber === 'S-104',
    )!
    expect(s104.sources.map((each) => each.sheetNumber)).toEqual(['A-104'])
    // OV1, OV2: the button names the discipline or the level only; Placement says under or over.
    expect(presetLabel('discipline', 'architectural')).toBe('Architectural')
    expect(presetLabel('discipline')).toBe('Discipline')
    expect(presetLabel('level-below')).toBe('Level below')
    expect(presetLabel('level-above')).toBe('Level above')
  })

  it('steps to the level below and above in the discipline, and says when there is none', () => {
    const below = liveOverlayViews(inputs(), preset('level-below'), 'pdf-s')
    const sheets = (sheetNumber: string, views = below) =>
      views.find((view) => view.sheetNumber === sheetNumber)!
    expect(sheets('S-105').sources.map((each) => each.sheetNumber)).toEqual(['S-104'])
    expect(sheets('S-104').sources.map((each) => each.sheetNumber)).toEqual(['S-103'])
    expect(sheets('S-103').sources).toEqual([])
    expect(sheets('S-103').note).toBe('No level below LEVEL 3.')
    const above = liveOverlayViews(inputs(), preset('level-above'), 'pdf-s')
    expect(sheets('S-103', above).sources.map((each) => each.sheetNumber)).toEqual(['S-104'])
    expect(sheets('S-105', above).note).toBe('No level above LEVEL 5.')
    // The architectural plan has no architectural plan at LEVEL 3.
    const [arch] = liveOverlayViews(inputs(), preset('level-below'), 'pdf-a')
    expect(arch.note).toBe('No architectural plan below LEVEL 4.')
    expect(placementOf(preset('level-below'))).toBe('under')
    expect(placementOf(preset('level-above'))).toBe('over')
  })

  it('shows chosen sources on the one view named, and an unaligned source as a note', () => {
    const state: LiveOverlayState = {
      settings: { ...DEFAULT_LIVE_OVERLAY.settings, placement: 'over' },
      custom: {
        target: { documentId: 'pdf-s', viewId: 'view:v5' },
        sources: [
          { documentId: 'pdf-a', viewId: 'view:v1' },
          { documentId: 'pdf-s', viewId: 'view:missing' },
        ],
      },
    }
    const views = liveOverlayViews(inputs(), state, 'pdf-s')
    expect(views.map((view) => view.sheetNumber)).toEqual(['S-105'])
    expect(views[0].sources.map((each) => each.sheetNumber)).toEqual(['A-104'])
    expect(views[0].sources[0].color).toBe(LIVE_OVERLAY.sourceColors[0])
    expect(views[0].note).toMatch(/unaligned/)
    expect(placementOf(state)).toBe('over')
    expect(liveOverlayViews(inputs(), state, 'pdf-a')).toEqual([])
  })

  it('says before a click when a choice does not line up, and why nothing is drawn', () => {
    const indexes = tower()
    // S-103 read no grids: nothing joins it to S-104.
    indexes[0].sheets![0].views![0].grids = null
    const unaligned = inputs(indexes)
    const s104 = unaligned.list.view('pdf-s', 'view:v4')!
    const { below, above } = overlayChoices(unaligned, s104, {})
    expect(below.target).toBe('S-103 · LEVEL 3')
    expect(below.reason).toMatch(/S-103 .* does not line up with S-104 .*Pick fit/)
    expect(above).toEqual({ target: 'S-105 · LEVEL 5', reason: null })
    const lined = overlayChoices(inputs(), inputs().list.view('pdf-s', 'view:v4')!, {})
    expect(lined.below.reason).toBeNull()
    expect(lined.disciplines.map((each) => each.reason)).toEqual([null])

    const views = (state: LiveOverlayState, sheetNumber: string) =>
      liveOverlayViews(unaligned, state, 'pdf-s').filter((view) => view.sheetNumber === sheetNumber)
    expect(overlayUnavailable(views(preset('level-below'), 'S-104'))).toMatch(/unaligned/)
    expect(overlayUnavailable(views(preset('level-below'), 'S-105'))).toBeNull()
    expect(overlayUnavailable([])).toBe('No plan view on this page')
  })

  it('reads a fit in words', () => {
    expect(overlayFitText({ residualMm: 12.4, quality: 'good', source: 'fits' })).toBe('fit 12 mm')
    expect(overlayFitText({ residualMm: 80, quality: 'poor', source: 'fits' })).toBe(
      'fit 80 mm · poor',
    )
    expect(overlayFitText({ residualMm: null, quality: null, source: 'link' })).toBe(
      'linked not checked',
    )
  })
})

describe('Overlay Pages’ default alignment (LG9)', () => {
  it('aligns two pages by their plans’ grid fits', () => {
    const { fits } = inputs()
    const fit = pageFitBetween(
      fits,
      [],
      { documentId: 'pdf-s', pageId: 's4' },
      { documentId: 'pdf-a', pageId: 'a4' },
    )!
    expect(fit.text).toBe('Grid fit 0 mm')
    expect(fit.transform.scale).toBeCloseTo(2, 6)
    const mapped = applySimilarity(fit.transform, onPage(192, { x: 100, y: 100 }, 6000, 14000))
    const want = onPage(96, { x: 40, y: 30 }, 6000, 14000)
    expect(mapped.x).toBeCloseTo(want.x, 3)
    expect(mapped.y).toBeCloseTo(want.y, 3)
    expect(
      pageFitBetween(
        fits,
        [],
        { documentId: 'pdf-s', pageId: 'nope' },
        { documentId: 'pdf-a', pageId: 'a4' },
      ),
    ).toBeNull()
    expect(similarityOfFit([0, 2, -2, 0, 5, 6])).toEqual({
      scale: 2,
      rotationDeg: 90,
      translateMm: { x: 5, y: 6 },
    })
  })
})

/** A page alone in its stack, unrotated (as `clipSlot` makes it). */
const slot = (pageId: string, widthMm: number, heightMm: number, left = 0): PageSlot => ({
  pageId,
  index: 0,
  sourceIndex: 0,
  rotation: 0,
  pageSize: { widthMm, heightMm },
  widthMm,
  heightMm,
  left,
  right: left + widthMm,
  top: heightMm,
  bottom: 0,
})

describe('the overlay on the page', () => {
  const target = slot('t', 900, 600, 1000)
  const source = slot('s', 900, 600)
  /** Source page mm → target page mm: twice the size, moved by (10, 20). */
  const transform = [2, 0, 0, 2, 10, 20] as const

  it('maps the source stack onto the target stack through the fit', () => {
    const affine = overlayStackAffine(target, transform, source)
    // Source page (5, 5) is source stack (5, 5) and lands on target page (20, 30).
    const at = applyAffine(affine, { x: 5, y: 5 })
    expect(at.x).toBeCloseTo(1000 + 20, 6)
    expect(at.y).toBeCloseTo(30, 6)
    expect(transformScale(transform)).toBeCloseTo(2, 9)
  })

  it('clips to the view box in view, the swipe’s share, and asks the source part inside', () => {
    const view = box(100, 100, 300, 200)
    const visible = box(1000, 0, 1250, 600)
    const clip = overlayClip(target, view, visible)!
    expect(clip).toEqual(box(1100, 100, 1250, 200))
    expect(overlayClip(target, view, visible, 0.25)).toEqual(box(1100, 100, 1150, 200))
    expect(overlayClip(target, view, box(0, 0, 10, 10))).toBeNull()
    const part = overlaySourcePart(target, transform, clip)!
    expect(part.x).toBeCloseTo(45, 6)
    expect(part.y).toBeCloseTo(40, 6)
    expect(part.width).toBeCloseTo(75, 6)
    expect(part.height).toBeCloseTo(50, 6)
  })

  it('places the swipe’s edge on the view box and reads a swipe back from a point', () => {
    const view = box(100, 100, 300, 200)
    const visible = box(1000, 0, 1250, 600)
    expect(overlaySwipeEdge(target, view, 0.25)).toEqual({
      from: { x: 1150, y: 100 },
      to: { x: 1150, y: 200 },
    })
    expect(overlaySwipeAt(target, view, { x: 1150, y: 0 })).toBeCloseTo(0.25, 9)
    // Past the box's sides: all or nothing.
    expect(overlaySwipeAt(target, view, { x: 900, y: 0 })).toBe(0)
    expect(overlaySwipeAt(target, view, { x: 1400, y: 0 })).toBe(1)
    // Top to bottom: the overlay from the box's top, the edge across it.
    expect(overlayClip(target, view, visible, 0.25, 'y')).toEqual(box(1100, 175, 1250, 200))
    expect(overlaySwipeEdge(target, view, 0.25, 'y')).toEqual({
      from: { x: 1100, y: 175 },
      to: { x: 1300, y: 175 },
    })
    expect(overlaySwipeAt(target, view, { x: 0, y: 175 }, 'y')).toBeCloseTo(0.25, 9)
    // The knob in the middle of the part in view.
    const edge = { from: { x: 0, y: 0 }, to: { x: 0, y: 100 } }
    expect(overlaySwipeKnob(edge, box(-10, 60, 10, 200))).toEqual({ x: 0, y: 80 })
    expect(overlaySwipeKnob(edge, box(50, 500, 60, 600))).toEqual({ x: 0, y: 50 })
    expect(nearSwipeEdge({ from: { x: 0, y: 0 }, to: { x: 0, y: 10 } }, { x: 1, y: 5 }, 2)).toBe(
      true,
    )
    expect(nearSwipeEdge({ from: { x: 0, y: 0 }, to: { x: 0, y: 10 } }, { x: 3, y: 5 }, 2)).toBe(
      false,
    )
  })

  it('asks finer tiles of a source drawn larger', () => {
    const one = overlayTileLevel(4, 2, [1, 0, 0, 1, 0, 0])
    const two = overlayTileLevel(4, 2, transform)
    expect(one).not.toBeNull()
    expect(two).toBe(one! * 2)
    expect(overlayTileLevel(0.05, 1, [1, 0, 0, 1, 0, 0])).toBeNull()
  })
})

describe('which images draw the overlay', () => {
  const job = (
    key: string,
    kind: TileJob['kind'],
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  ) => ({ key, kind, rect: { minX, minY, maxX, maxY } }) as TileJob
  const preview = job('p', 'preview', 0, 0, 100, 100)
  const a = job('a', 'tile', 0, 0, 50, 50)
  const b = job('b', 'tile', 50, 0, 100, 50)
  const drawn =
    (...keys: string[]) =>
    (each: TileJob) =>
      keys.includes(each.key)
  const summary = (patches: ReturnType<typeof overlayTilePatches>) =>
    patches.map((patch) => [patch.job.key, patch.rect])

  it('draws the low-resolution image alone without tiles', () => {
    expect(summary(overlayTilePatches(preview, [], [], drawn('p')))).toEqual([['p', preview.rect]])
    expect(overlayTilePatches(preview, [], [], drawn())).toEqual([])
  })

  it('fills only a tile not drawn yet from the low-resolution image, the drawn ones whole', () => {
    expect(summary(overlayTilePatches(preview, [a, b], [], drawn('p', 'a')))).toEqual([
      ['a', a.rect],
      ['p', b.rect],
    ])
    expect(summary(overlayTilePatches(preview, [a, b], [], drawn('p', 'a', 'b')))).toEqual([
      ['a', a.rect],
      ['b', b.rect],
    ])
  })

  it('fills a tile not drawn yet from the earlier level’s drawn tiles when they cover it', () => {
    const coarse = job('c', 'tile', 0, 0, 100, 100)
    const half = job('h', 'tile', 0, 0, 75, 50)
    expect(summary(overlayTilePatches(preview, [a, b], [coarse], drawn('p', 'a', 'c')))).toEqual([
      ['a', a.rect],
      ['c', b.rect],
    ])
    // Covering only part of it: the low-resolution image, never both.
    expect(summary(overlayTilePatches(preview, [a, b], [half], drawn('p', 'h')))).toEqual([
      ['h', a.rect],
      ['p', b.rect],
    ])
  })
})

describe('the overlay store', () => {
  it('keeps the look, drops chosen sources when a preset is chosen, and wants the index once', () => {
    const store = createLiveOverlayStore()
    let changes = 0
    store.subscribe(() => changes++)
    store.choose(
      { target: { documentId: 'd', viewId: 'v' }, sources: [{ documentId: 'd', viewId: 'w' }] },
      { opacity: 0.25 },
    )
    expect(liveOverlayOn(store.get())).toBe(true)
    store.set({ compare: 'flicker' })
    expect(store.get().custom).not.toBeNull()
    store.set({ preset: 'level-below' })
    expect(store.get()).toMatchObject({
      custom: null,
      settings: { preset: 'level-below', opacity: 0.25, compare: 'flicker' },
    })
    expect(store.wanted()).toBe(false)
    store.want()
    store.want()
    expect(store.wanted()).toBe(true)
    expect(changes).toBe(4)
    store.reset()
    expect(store.get()).toBe(DEFAULT_LIVE_OVERLAY)
  })
})

describe('a row previewed from Other view… (pdf-sheet-picker.md, SPK3, SPK10)', () => {
  const target = { documentId: 'd', viewId: 'v' }
  const previewOf = (viewId: string) => ({
    target,
    sources: [{ documentId: 'd', viewId }],
  })

  it('is drawn without being chosen, and goes back to what was there, even none', () => {
    const store = createLiveOverlayStore()
    expect(store.shown()).toBe(store.get())
    store.preview(previewOf('a'))
    expect(store.shown().custom).toEqual(previewOf('a'))
    expect(liveOverlayOn(store.shown())).toBe(true)
    expect(store.get()).toBe(DEFAULT_LIVE_OVERLAY)
    store.preview(null)
    expect(store.shown()).toBe(DEFAULT_LIVE_OVERLAY)
    expect(liveOverlayOn(store.shown())).toBe(false)

    store.set({ preset: 'level-below' })
    const chosen = store.get()
    store.preview(previewOf('a'))
    expect(store.shown().settings.preset).toBe('level-below')
    expect(store.get()).toBe(chosen)
    store.preview(null)
    expect(store.shown()).toBe(chosen)
  })

  it('becomes the choice in one step when chosen, as an ordinary choice', () => {
    const store = createLiveOverlayStore()
    store.preview(previewOf('a'))
    let changes = 0
    store.subscribe(() => changes++)
    store.choose(previewOf('b'))
    expect(changes).toBe(1)
    expect(store.get().custom).toEqual(previewOf('b'))
    expect(store.shown()).toBe(store.get())
  })

  it('takes the look in force, and a preset chosen meanwhile ends it', () => {
    const store = createLiveOverlayStore()
    store.preview(previewOf('a'))
    store.set({ opacity: 0.25 })
    expect(store.shown()).toMatchObject({ custom: previewOf('a'), settings: { opacity: 0.25 } })
    expect(store.get().custom).toBeNull()
    store.set({ preset: 'level-above' })
    expect(store.shown()).toBe(store.get())
    store.preview(previewOf('a'))
    store.reset()
    expect(store.shown()).toBe(DEFAULT_LIVE_OVERLAY)
  })

  it('says nothing for the same row again, and keeps `shown` stable between changes', () => {
    const store = createLiveOverlayStore()
    store.preview(previewOf('a'))
    const shown = store.shown()
    let changes = 0
    store.subscribe(() => changes++)
    store.preview(previewOf('a'))
    expect(changes).toBe(0)
    expect(store.shown()).toBe(shown)
  })

  it('leaves a revision overlay on until a row is chosen', () => {
    const revision = createRevisionOverlayStore()
    const live = createLiveOverlayStore()
    const stop = exclusiveOverlays(revision, live)
    const state = { documentId: 'd' } as unknown as Parameters<typeof revision.set>[0]
    revision.set(state)
    live.preview(previewOf('a'))
    expect(revision.get()).toBe(state)
    live.preview(null)
    expect(revision.get()).toBe(state)
    live.preview(previewOf('a'))
    live.choose(previewOf('a'))
    expect(revision.get()).toBeNull()
    stop()
  })

  describe('pointing', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('arrowing through rows previews only the one that holds, once', () => {
      const store = createLiveOverlayStore()
      const preview = vi.spyOn(store, 'preview')
      const previewer = createOverlayPreviewer(store)
      previewer.point(previewOf('a'))
      vi.advanceTimersByTime(LIVE_OVERLAY.previewDelayMs - 1)
      previewer.point(previewOf('b'))
      vi.advanceTimersByTime(LIVE_OVERLAY.previewDelayMs - 1)
      previewer.point(previewOf('c'))
      expect(preview).not.toHaveBeenCalled()
      expect(store.shown()).toBe(store.get())
      vi.advanceTimersByTime(LIVE_OVERLAY.previewDelayMs)
      expect(preview).toHaveBeenCalledTimes(1)
      expect(store.shown().custom).toEqual(previewOf('c'))
    })

    it('leaving or closing restores at once and cancels the row waiting', () => {
      const store = createLiveOverlayStore()
      const previewer = createOverlayPreviewer(store)
      previewer.point(previewOf('a'))
      vi.advanceTimersByTime(LIVE_OVERLAY.previewDelayMs)
      previewer.point(previewOf('b'))
      previewer.point(null)
      expect(store.shown()).toBe(store.get())
      vi.advanceTimersByTime(LIVE_OVERLAY.previewDelayMs * 2)
      expect(store.shown()).toBe(store.get())
    })

    it('a row that is no overlay keeps what is drawn and cancels the row waiting', () => {
      const store = createLiveOverlayStore()
      const previewer = createOverlayPreviewer(store)
      previewer.point(previewOf('a'))
      vi.advanceTimersByTime(LIVE_OVERLAY.previewDelayMs)
      previewer.point(previewOf('b'))
      previewer.keep()
      vi.advanceTimersByTime(LIVE_OVERLAY.previewDelayMs * 2)
      expect(store.shown().custom).toEqual(previewOf('a'))
    })

    it('choosing a row leaves no preview to arrive afterwards', () => {
      const store = createLiveOverlayStore()
      const previewer = createOverlayPreviewer(store)
      previewer.point(previewOf('a'))
      store.choose(previewOf('b'))
      previewer.point(null)
      vi.advanceTimersByTime(LIVE_OVERLAY.previewDelayMs * 2)
      expect(store.get().custom).toEqual(previewOf('b'))
      expect(store.shown()).toBe(store.get())
    })
  })
})

describe('overlay colors (pdf-overlay-colors.md OC1, OC5; OC-1)', () => {
  const settings = (change: Partial<LiveOverlaySettings> = {}) => ({
    ...DEFAULT_LIVE_OVERLAY.settings,
    ...change,
  })

  it('draws Two colors for a revision and Black + color otherwise until chosen', () => {
    const revision = overlayColorsOf(settings(), {
      kind: 'revision',
      sources: 1,
      pair: 'red-green',
    })
    expect(revision).toMatchObject({
      choice: 'red-green',
      look: 'two-colors',
      page: '#00A000',
      other: '#FF0000',
      multiply: true,
      opacity: 1,
    })
    const live = overlayColorsOf(settings(), { kind: 'live', sources: 1, pair: 'red-green' })
    expect(live).toMatchObject({
      choice: 'black-color',
      look: 'black-color',
      page: null,
      other: '#FF0000',
      multiply: false,
      opacity: LIVE_OVERLAY.defaultOpacity,
    })
  })

  it('follows the preferred pair and a choice, keeping a chosen opacity', () => {
    const magenta = overlayColorsOf(settings(), {
      kind: 'revision',
      sources: 1,
      pair: 'magenta-green',
    })
    expect([magenta.page, magenta.other]).toEqual(['#00A000', '#FF00FF'])
    const cyan = overlayColorsOf(settings({ colors: 'red-cyan', opacity: 0.5 }), {
      kind: 'live',
      sources: 1,
      pair: 'red-green',
    })
    expect(cyan).toMatchObject({ look: 'two-colors', page: '#00A0C0', other: '#FF0000' })
    expect(cyan.opacity).toBe(0.5)
    const own = overlayColorsOf(settings({ colors: 'own' }), {
      kind: 'revision',
      sources: 1,
      pair: 'red-green',
    })
    expect(own).toMatchObject({ look: 'own', page: null, other: null, multiply: false })
  })

  it('every pair shares no channel, so a line on both multiplies to black', () => {
    for (const { thisSheet, other } of Object.values(OVERLAY_COLOR_PAIR_COLORS)) {
      const channels = (hex: string) =>
        [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
      const a = channels(thisSheet)
      const b = channels(other)
      expect(a.map((value, i) => value * b[i])).toEqual([0, 0, 0])
    }
  })

  it('greys Two colors with several sources, which keep their own tints', () => {
    const several = overlayColorsOf(settings({ colors: 'red-green' }), {
      kind: 'live',
      sources: 2,
      pair: 'red-green',
    })
    expect(several).toMatchObject({
      choice: 'black-color',
      look: 'black-color',
      other: null,
      twoColorsReason: TWO_COLORS_ONE_SOURCE,
    })
  })

  it('colors every source in the colors in force, the same views when nothing changes', () => {
    const view = {
      sources: [{ color: '#0000FF' }],
    } as unknown as LiveOverlayView
    const colored = colorOverlayViews([view], { other: '#FF0000' })
    expect(colored[0].sources[0].color).toBe('#FF0000')
    const same = [view]
    expect(colorOverlayViews(same, { other: null })).toBe(same)
    expect(colorOverlayViews(colored, { other: '#FF0000' })).toBe(colored)
  })
})

describe('the overlay legend (pdf-overlay-colors.md OC3, OC4; OC-3)', () => {
  const settings = (change: Partial<LiveOverlaySettings> = {}) => ({
    ...DEFAULT_LIVE_OVERLAY.settings,
    ...change,
  })
  const source = (
    sheetNumber: string,
    change: Partial<LiveOverlayView['sources'][number]> = {},
  ): LiveOverlayView['sources'][number] =>
    ({
      documentId: 'doc',
      viewId: `view-${sheetNumber}`,
      sheetNumber,
      levelName: 'LEVEL B8',
      color: '#0000FF',
      residualMm: 15.2,
      quality: 'good',
      ...change,
    }) as LiveOverlayView['sources'][number]
  const view = (sources: LiveOverlayView['sources']): LiveOverlayView =>
    ({ sheetNumber: 'S2.B7AR', discipline: 'structural', sources }) as unknown as LiveOverlayView
  const live = (sources: number, change: Partial<LiveOverlaySettings> = {}) =>
    overlayColorsOf(settings(change), { kind: 'live', sources, pair: 'red-green' })
  const revisionColors = (pair: 'red-green' | 'magenta-green' | 'red-cyan') =>
    overlayColorsOf(settings(), { kind: 'revision', sources: 1, pair })

  it('says what a newer revision shown added and removed, naming the revisions', () => {
    const legend = overlayLegend({
      views: [view([source('S2.B7AR Rev 2', { color: '#FF0000' })])],
      colors: revisionColors('red-green'),
      placement: 'under',
      title: 'Overlay: Rev 2',
      revision: { shown: 'Rev 3', overlaid: 'Rev 2', overlaidNewer: false },
    })
    expect(legend).toEqual({
      title: 'Overlay: Rev 2',
      rows: [
        { color: '#00A000', label: 'Added in Rev 3' },
        { color: '#FF0000', label: 'Removed (only in Rev 2)' },
        { color: '#000000', label: 'Unchanged' },
      ],
    })
  })

  it('moves the words, not the colors, with a newer revision overlaid on an older one (OC4)', () => {
    const legend = overlayLegend({
      views: [view([source('S2.B7AR Rev 3')])],
      colors: revisionColors('red-green'),
      placement: 'under',
      title: 'Overlay: Rev 3',
      revision: { shown: 'Rev 2', overlaid: 'Rev 3', overlaidNewer: true },
    })!
    expect(legend.rows).toEqual([
      { color: '#FF0000', label: 'Added in Rev 3' },
      { color: '#00A000', label: 'Removed (only in Rev 2)' },
      { color: '#000000', label: 'Unchanged' },
    ])
  })

  it('names the sheets of a level in Two colors, and notes markups darkened when over', () => {
    const colors = live(1, { colors: 'red-green' })
    const under = overlayLegend({
      views: [view([source('S2.B8A')])],
      colors,
      placement: 'under',
      title: liveOverlayLegendTitle(
        { settings: settings({ preset: 'level-below' }), custom: null },
        [],
      ),
    })
    expect(under).toEqual({
      title: 'Overlay: Level below',
      rows: [
        { color: '#00A000', label: 'Only on S2.B7AR (this sheet)' },
        { color: '#FF0000', label: 'Only on S2.B8A · LEVEL B8' },
        { color: '#000000', label: 'On both' },
      ],
    })
    const over = overlayLegend({
      views: [view([source('S2.B8A')])],
      colors,
      placement: 'over',
      title: 'Overlay: Level below',
    })
    expect(over?.note).toBe(OVERLAY_LEGEND_OVER_NOTE)
    // Black + color placed over darkens nothing it names.
    expect(
      overlayLegend({
        views: [view([source('S2.B8A')])],
        colors: live(1),
        placement: 'over',
        title: 'Overlay: Level below',
      })?.note,
    ).toBeUndefined()
  })

  it('draws each pair’s colors as its swatches', () => {
    for (const pair of ['red-green', 'magenta-green', 'red-cyan'] as const) {
      const legend = overlayLegend({
        views: [view([source('S2.B8A')])],
        colors: overlayColorsOf(settings({ colors: pair }), {
          kind: 'live',
          sources: 1,
          pair: 'red-green',
        }),
        placement: 'under',
        title: 'Overlay: Level below',
      })!
      const { thisSheet, other } = OVERLAY_COLOR_PAIR_COLORS[pair]
      expect(legend.rows.map((row) => row.color)).toEqual([thisSheet, other, '#000000'])
    }
  })

  it('names this sheet in black and each source with its fit in Black + color, no “On both”', () => {
    const legend = overlayLegend({
      views: [view([source('S2.B8A', { color: '#FF0000' })])],
      colors: live(1),
      placement: 'under',
      title: 'Overlay: Level below',
    })!
    expect(legend.rows).toEqual([
      { color: '#000000', label: 'S2.B7AR (this sheet)' },
      { color: '#FF0000', label: 'S2.B8A · LEVEL B8 · fit 15 mm' },
    ])
  })

  it('lists several sources once each, a poor fit marked, titled by their count', () => {
    const blue = source('A2.B7', { levelName: 'LEVEL B7', color: '#0000FF', residualMm: 22 })
    const green = source('M2.B7', {
      levelName: 'LEVEL B7',
      color: '#00FF00',
      residualMm: 80,
      quality: 'poor',
    })
    const views = [view([blue, green]), view([blue])]
    const state: LiveOverlayState = {
      settings: settings(),
      custom: { target: { documentId: 'doc', viewId: 'target' }, sources: [blue, green] },
    }
    const legend = overlayLegend({
      views,
      colors: live(2),
      placement: 'under',
      title: liveOverlayLegendTitle(state, views),
    })!
    expect(legend.title).toBe('Overlay: 2 views')
    expect(legend.rows).toEqual([
      { color: '#000000', label: 'S2.B7AR (this sheet)' },
      { color: '#0000FF', label: 'A2.B7 · LEVEL B7 · fit 22 mm' },
      { color: '#00FF00', label: 'M2.B7 · LEVEL B7 · poor fit ⚠' },
    ])
  })

  it('says each sheet keeps its own colors in Own colors, and lists nothing with no source', () => {
    const legend = overlayLegend({
      views: [view([source('S2.B8A')])],
      colors: live(1, { colors: 'own' }),
      placement: 'under',
      title: 'Overlay: Level below',
    })!
    expect(legend.rows).toEqual([
      { color: null, label: 'S2.B7AR (this sheet) as drawn' },
      { color: null, label: 'S2.B8A · LEVEL B8 in its own colors' },
    ])
    expect(
      overlayLegend({ views: [view([])], colors: live(1), placement: 'under', title: 'x' }),
    ).toBeNull()
  })
})
