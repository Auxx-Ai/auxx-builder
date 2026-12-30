import { describe, expect, it, vi } from 'vitest'
import { PDF_VIEW } from '../../config/pdf-policy'
import { CSS_PX_PER_PAPER_MM } from '../../units/paper'
import {
  cameraFrame,
  clampPan,
  constrainCamera,
  cssPxPerMm,
  currentPageId,
  fitPageBoxCamera,
  fitPageCamera,
  fitWidthCamera,
  goToPageCamera,
  pageBoxToStack,
  pageIndexAt,
  pageQuadsToStackTriangles,
  pagesInRect,
  pageToStack,
  pagedScroll,
  refoldedCamera,
  relaidCamera,
  resizedPagesCamera,
  rowGroups,
  rowIndexAt,
  sameSlotGeometry,
  screenToStack,
  shownStack,
  stackPages,
  stackToScreen,
  stackToPageMm,
  steppedPageId,
  visibleRect,
  windowStack,
  zoomAbout,
  easedZoom,
  ghostRowId,
  handoverCamera,
  handoverRotation,
  isGhostRowId,
  type PageGhostPlace,
  type PageHandover,
  typingCamera,
} from './page-layout'
import type { PdfCamera } from '../workspace/contracts'
import type { PdfReader } from '../../integrations/pdf'
import {
  type PdfRegionImage,
  regionDrawerOf,
  releaseRegionImage,
  setRegionDrawer,
} from './region-drawer'

const page = (id: string, widthMm: number, heightMm: number, rotation: 0 | 90 | 180 | 270 = 0) => ({
  id,
  sourceIndex: Number(id.slice(1)),
  widthMm,
  heightMm,
  rotation,
})

// A4 portrait, A3 landscape (by its own /Rotate), A4 portrait.
const pages = [page('p0', 210, 297), page('p1', 297, 420, 90), page('p2', 210, 297)]
const viewport = { width: 800, height: 600 }

describe('stackPages', () => {
  it('stacks pages top to bottom with the gap, centred on x = 0', () => {
    const stack = stackPages(pages, 0, undefined, 10)
    expect(stack.slots.map((s) => [s.left, s.right, s.top, s.bottom])).toEqual([
      [-105, 105, 0, -297],
      [-210, 210, -307, -604],
      [-105, 105, -614, -911],
    ])
    expect(stack.bounds).toEqual({ minX: -210, maxX: 210, minY: -911, maxY: 0 })
    expect(stack.byId.get('p1')?.rotation).toBe(90)
  })

  it('turns every page in place with the view rotation', () => {
    const stack = stackPages(pages, 90, undefined, 10)
    expect(stack.slots.map((s) => [s.widthMm, s.heightMm, s.rotation])).toEqual([
      [297, 210, 90],
      [297, 420, 180],
      [297, 210, 90],
    ])
  })

  it('has empty bounds without pages', () => {
    const stack = stackPages([], 0)
    expect(stack.slots).toEqual([])
    expect(pageIndexAt(stack, { x: 0, y: 0 })).toBe(-1)
    expect(currentPageId(stack, { zoom: 1, pan: { x: 0, y: 0 } })).toBeNull()
  })
})

describe('current page', () => {
  const stack = stackPages(pages, 0, undefined, 10)
  it('is the page at the pane centre, the nearer one in a gap, clamped at the ends', () => {
    expect(pageIndexAt(stack, { x: 0, y: 50 })).toBe(0)
    expect(pageIndexAt(stack, { x: 0, y: -100 })).toBe(0)
    expect(pageIndexAt(stack, { x: 0, y: -299 })).toBe(0)
    expect(pageIndexAt(stack, { x: 0, y: -305 })).toBe(1)
    expect(pageIndexAt(stack, { x: 0, y: -500 })).toBe(1)
    expect(pageIndexAt(stack, { x: 0, y: -700 })).toBe(2)
    expect(pageIndexAt(stack, { x: 0, y: -5000 })).toBe(2)
    expect(currentPageId(stack, { zoom: 1, pan: { x: 0, y: -400 } })).toBe('p1')
  })

  it('lists the visible pages and the ones around them', () => {
    const rect = { minX: -10, maxX: 10, minY: -400, maxY: -200 }
    expect(pagesInRect(stack, rect)).toEqual([0, 1])
    expect(pagesInRect(stack, rect, 1)).toEqual([0, 1, 2])
    // Inside the gap only: the nearer neighbour.
    expect(pagesInRect(stack, { minX: 0, maxX: 1, minY: -306, maxY: -298 })).toHaveLength(1)
  })

  it('steps pages within the document', () => {
    expect(steppedPageId(stack, 'p0', 1)).toBe('p1')
    expect(steppedPageId(stack, 'p2', 1)).toBe('p2')
    expect(steppedPageId(stack, 'p1', -5)).toBe('p0')
    expect(steppedPageId(stack, null, 1)).toBe('p1')
  })
})

describe('coordinates', () => {
  it('converts page mm to stack mm and back for every rotation', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const stack = stackPages(pages, rotation, undefined, 10)
      for (const slot of stack.slots) {
        const point = { x: 20, y: 30 }
        const back = stackToPageMm(slot, pageToStack(slot, point))
        expect(back.x).toBeCloseTo(20)
        expect(back.y).toBeCloseTo(30)
      }
    }
  })

  it('places the page origin at the lower-left of an unturned page', () => {
    const slot = stackPages(pages, 0, undefined, 10).slots[0]
    expect(pageToStack(slot, { x: 0, y: 0 })).toEqual({ x: -105, y: -297 })
    expect(pageBoxToStack(slot, { minX: 0, minY: 287, maxX: 10, maxY: 297 })).toEqual({
      minX: -105,
      maxX: -95,
      minY: -10,
      maxY: 0,
    })
  })

  it('turns quads into two triangles each in stack mm, with the page', () => {
    const slot = stackPages(pages, 0, undefined, 10).slots[0]
    // A quad of text set at an angle: not a box.
    const quad = [
      { x: 0, y: 0 },
      { x: 10, y: 5 },
      { x: 8, y: 9 },
      { x: -2, y: 4 },
    ]
    const corners = quad.map((corner) => pageToStack(slot, corner))
    const triangles = pageQuadsToStackTriangles(slot, [quad, quad])
    expect(triangles).toHaveLength(36)
    const vertex = (i: number) => ({ x: triangles[i * 3], y: triangles[i * 3 + 1] })
    expect([0, 1, 2, 3, 4, 5].map(vertex)).toEqual(
      [0, 1, 2, 0, 2, 3].map((corner) => corners[corner]),
    )
    expect(vertex(6)).toEqual(corners[0])
    expect([...triangles].filter((_, i) => i % 3 === 2).every((z) => z === 0)).toBe(true)
    const turned = stackPages([page('a', 210, 297, 90)], 0, undefined, 10).slots[0]
    const moved = pageQuadsToStackTriangles(turned, [quad])
    const at = pageToStack(turned, quad[1])
    expect(moved[3]).toBeCloseTo(at.x)
    expect(moved[4]).toBeCloseTo(at.y)
    expect(pageQuadsToStackTriangles(slot, [])).toHaveLength(0)
  })

  it('reads pane pixels and the visible area from the camera', () => {
    const camera = { zoom: 1, pan: { x: 0, y: -100 } }
    const rect = visibleRect(camera, viewport)
    expect(rect.maxX - rect.minX).toBeCloseTo(800 / CSS_PX_PER_PAPER_MM)
    const corner = screenToStack(camera, viewport, { x: 0, y: 0 })
    expect(corner.x).toBeCloseTo(rect.minX)
    expect(corner.y).toBeCloseTo(rect.maxY)
  })
})

describe('camera', () => {
  const stack = stackPages(pages, 0, undefined, 10)
  const slot = stack.slots[0]

  it('fits the page whole, centred', () => {
    const camera = fitPageCamera(slot, viewport, 24)
    expect(camera.zoom * CSS_PX_PER_PAPER_MM * 297).toBeCloseTo(600 - 48)
    expect(camera.pan).toEqual({ x: 0, y: -148.5 })
  })

  it('fits the width with the page top below the pane top', () => {
    const camera = fitWidthCamera(slot, viewport, 24)
    const scale = camera.zoom * CSS_PX_PER_PAPER_MM
    expect(scale * 210).toBeCloseTo(800 - 48)
    expect(screenToStack(camera, viewport, { x: 0, y: 24 }).y).toBeCloseTo(0)
  })

  it('goes to a page from its top, or to a point at the centre', () => {
    const camera = { zoom: 2, pan: { x: 80, y: -10 } }
    const next = stack.slots[2]
    const top = goToPageCamera(next, camera, viewport, 24)
    expect(top.zoom).toBe(2)
    expect(top.pan.x).toBe(80)
    expect(screenToStack(top, viewport, { x: 0, y: 24 }).y).toBeCloseTo(next.top)
    const point = goToPageCamera(next, camera, viewport, 24, { x: 10, y: 10 })
    expect(point.pan).toEqual(pageToStack(next, { x: 10, y: 10 }))
  })

  it('puts a bookmark destination at the upper left, and centres a page narrower than the pane', () => {
    const wide = { zoom: 2, pan: { x: 80, y: -10 } }
    const next = stack.slots[2]
    const destination = { x: 20, y: next.heightMm - 30 }
    const camera = goToPageCamera(next, wide, viewport, 24, destination, 'top-left')
    const corner = screenToStack(camera, viewport, { x: 24, y: 24 })
    const expected = pageToStack(next, destination)
    expect(corner.x).toBeCloseTo(expected.x)
    expect(corner.y).toBeCloseTo(expected.y)
    const narrow = { zoom: 0.5, pan: { x: next.left, y: -10 } }
    expect(goToPageCamera(next, narrow, viewport, 24).pan.x).toBeCloseTo(
      (next.left + next.right) / 2,
    )
    const marked = goToPageCamera(next, narrow, viewport, 24, destination, 'top-left')
    expect(marked.pan.x).toBeCloseTo((next.left + next.right) / 2)
    expect(screenToStack(marked, viewport, { x: 0, y: 24 }).y).toBeCloseTo(expected.y)
  })

  it('zooms about a point that stays where it is on screen', () => {
    const camera = { zoom: 1, pan: { x: 0, y: 0 } }
    const anchor = screenToStack(camera, viewport, { x: 700, y: 100 })
    const next = zoomAbout(camera, 3, anchor)
    const after = screenToStack(next, viewport, { x: 700, y: 100 })
    expect(after.x).toBeCloseTo(anchor.x)
    expect(after.y).toBeCloseTo(anchor.y)
  })

  it('keeps the centre point on its page when the view turns', () => {
    const camera = { zoom: 1, pan: pageToStack(stack.slots[1], { x: 50, y: 60 }) }
    const turned = stackPages(pages, 270, undefined, 10)
    const next = relaidCamera(stack, turned, camera)
    const back = stackToPageMm(turned.slots[1], next.pan)
    expect(back.x).toBeCloseTo(50)
    expect(back.y).toBeCloseTo(60)
  })

  it('clamps the pan to the stack', () => {
    expect(clampPan(stack, { x: 500, y: 50 })).toEqual({ x: 210, y: 0 })
    expect(clampPan(stack, { x: -10, y: -2000 })).toEqual({ x: -10, y: -911 })
  })
})

describe('page modes (decision 21)', () => {
  const five = ['p0', 'p1', 'p2', 'p3', 'p4'].map((id) => page(id, 200, 300))
  const twoUp = { mode: 'side-by-side', coverPage: false } as const
  const cover = { mode: 'continuous-side-by-side', coverPage: true } as const

  it('groups pages into rows: one each, spreads, or spreads after a cover page', () => {
    expect(rowGroups(5, { mode: 'single', coverPage: true })).toEqual([[0], [1], [2], [3], [4]])
    expect(rowGroups(5, twoUp)).toEqual([[0, 1], [2, 3], [4]])
    expect(rowGroups(5, cover)).toEqual([[0], [1, 2], [3, 4]])
    expect(rowGroups(0, cover)).toEqual([])
  })

  it('lays spreads at a spine on x = 0, a cover right of it and a lone last page left of it', () => {
    const stack = stackPages(five, 0, twoUp, 10)
    expect(stack.rows.map((row) => [row.left, row.right, row.top, row.bottom])).toEqual([
      [-205, 205, 0, -300],
      [-205, 205, -310, -610],
      [-205, -5, -620, -920],
    ])
    expect(stack.slots.map((s) => s.left)).toEqual([-205, 5, -205, 5, -205])
    const covered = stackPages(five, 0, cover, 10)
    expect(covered.slots[0]).toMatchObject({ left: 5, right: 205, top: 0 })
    expect(covered.rowOf.get('p2')).toBe(1)
    expect(covered.bounds).toEqual({ minX: -205, maxX: 205, minY: -920, maxY: 0 })
  })

  it('centres pages of different heights on their row', () => {
    const stack = stackPages([page('p0', 200, 300), page('p1', 300, 200)], 0, twoUp, 10)
    expect(stack.slots[1]).toMatchObject({ top: -50, bottom: -250 })
    expect(stack.rows[0]).toMatchObject({ top: 0, bottom: -300 })
  })

  it('finds the page at a point by row, then by the nearer side of the spine', () => {
    const stack = stackPages(five, 0, twoUp, 10)
    expect(pageIndexAt(stack, { x: -100, y: -400 })).toBe(2)
    expect(pageIndexAt(stack, { x: 100, y: -400 })).toBe(3)
    expect(pageIndexAt(stack, { x: 0, y: -400 })).toBe(2)
    expect(pageIndexAt(stack, { x: 500, y: -800 })).toBe(4)
    expect(pagesInRect(stack, { minX: -10, maxX: 10, minY: -400, maxY: -350 })).toEqual([2, 3])
    expect(pagesInRect(stack, { minX: -10, maxX: 10, minY: -400, maxY: -350 }, 1)).toEqual([
      0, 1, 2, 3, 4,
    ])
  })

  it('reports the page that fills most of the pane, keeping the page gone to on a tie', () => {
    const stack = stackPages(five, 0, twoUp, 10)
    const whole = { zoom: 0.3, pan: { x: 0, y: -460 } }
    expect(currentPageId(stack, whole, viewport)).toBe('p2')
    expect(currentPageId(stack, whole, viewport, 'p3')).toBe('p3')
    expect(currentPageId(stack, whole, viewport, 'p0')).toBe('p2')
    expect(currentPageId(stack, { zoom: 1, pan: { x: -100, y: -460 } }, viewport, 'p3')).toBe('p2')
    // Without a viewport: the page at the centre.
    expect(currentPageId(stack, { zoom: 1, pan: { x: 100, y: -460 } })).toBe('p3')
    // Continuous: End shows the last page whole at the stack's bottom; it stays current.
    const column = stackPages(five, 0, undefined, 10)
    const end = constrainCamera(
      cameraFrame(column, 'p4'),
      { zoom: 0.3, pan: { x: 0, y: column.slots[4].top } },
      viewport,
      24,
    )
    expect(currentPageId(column, end, viewport, 'p4')).toBe('p4')
    // Scrolled so most of the pane shows page 2: page 2.
    const middle = { zoom: 1, pan: { x: 0, y: (column.slots[2].top + column.slots[2].bottom) / 2 } }
    expect(currentPageId(column, middle, viewport, 'p4')).toBe('p2')
  })

  it('keeps the camera over the shown pages: centred when they fit, edges at the margin', () => {
    const frame = { left: -100, right: 100, top: 0, bottom: -300 }
    const view = { width: 400, height: 400 }
    const scale = (zoom: number) => zoom * CSS_PX_PER_PAPER_MM
    // Zoomed out: centred on both axes wherever the pan was.
    expect(constrainCamera(frame, { zoom: 0.2, pan: { x: 500, y: 500 } }, view, 24).pan).toEqual({
      x: 0,
      y: -150,
    })
    // Zoomed in: no more than the margin of empty pane beyond an edge.
    const zoom = 2
    const reach = (200 - 24) / scale(zoom)
    const kept = constrainCamera(frame, { zoom, pan: { x: 500, y: 500 } }, view, 24).pan
    expect(kept.x).toBeCloseTo(100 - reach)
    expect(kept.y).toBeCloseTo(0 - reach)
    const inside = { x: 10, y: -150 }
    expect(constrainCamera(frame, { zoom, pan: inside }, view, 24).pan).toEqual(inside)
    // A top margin lets the top scroll further down, clear of an action bar; the bottom keeps 24.
    const roomy = constrainCamera(frame, { zoom, pan: { x: 0, y: 500 } }, view, 24, 96).pan
    expect(roomy.y).toBeCloseTo(0 - (200 - 96) / scale(zoom))
    const low = constrainCamera(frame, { zoom, pan: { x: 0, y: -900 } }, view, 24, 96).pan
    expect(low.y).toBeCloseTo(-300 + reach)
    // The frame of a paged mode is the shown row; of a continuous mode every page.
    const layout = stackPages(five, 0, twoUp, 10)
    expect(cameraFrame(layout, 'p3')).toBe(layout.rows[1])
    expect(cameraFrame(stackPages(five, 0, cover, 10), 'p3')).toEqual({
      left: -205,
      right: 205,
      top: 0,
      bottom: -920,
    })
  })

  it('steps by spreads and fits the spread', () => {
    const stack = stackPages(five, 0, twoUp, 10)
    expect(steppedPageId(stack, 'p1', 1)).toBe('p2')
    expect(steppedPageId(stack, 'p2', 1)).toBe('p4')
    expect(steppedPageId(stack, 'p4', 1)).toBe('p4')
    expect(steppedPageId(stack, 'p3', -1)).toBe('p0')
    const fit = fitPageCamera(stack.rows[1], viewport, 0)
    expect(fit.pan).toEqual({ x: 0, y: -460 })
    expect(fit.zoom).toBeCloseTo(Math.min(800 / 410, 600 / 300) / CSS_PX_PER_PAPER_MM)
  })

  it('shows one row in the paged modes, at its place in the whole layout', () => {
    const layout = stackPages(five, 0, twoUp, 10)
    const shown = shownStack(layout, 'p3')
    expect(shown.windowed).toBe(true)
    expect(shown.slots.map((s) => s.pageId)).toEqual(['p2', 'p3'])
    expect(shown.slots[1]).toBe(layout.slots[3])
    expect(shown.bounds).toEqual({ minX: -205, maxX: 205, minY: -610, maxY: -310 })
    // A point below the spread finds a page of the spread, never a hidden neighbour.
    expect(shown.slots[pageIndexAt(shown, { x: -100, y: -900 })].pageId).toBe('p2')
    expect(shownStack(stackPages(five, 0, cover, 10), 'p3')).toMatchObject({ windowed: false })
    expect(windowStack(layout, null).slots.map((s) => s.pageId)).toEqual(['p0', 'p1'])
  })

  it('scrolls a paged row to its edge and reports the scroll past it', () => {
    const scale = CSS_PX_PER_PAPER_MM
    const tall = { left: -100, right: 100, top: 0, bottom: -1000 }
    const view = { width: 400, height: 400 }
    const half = 200 / scale
    const atTop = { zoom: 1, pan: { x: 0, y: -half } }
    const up = pagedScroll(tall, atTop, view, 0, -50)
    expect(up.y).toBe(-half)
    expect(up.overflowPx).toBeCloseTo(-50)
    const down = pagedScroll(tall, atTop, view, 0, 100)
    expect(down.y).toBeCloseTo(-half - 100 / scale)
    expect(down.overflowPx).toBeCloseTo(0)
    const atBottom = { zoom: 1, pan: { x: 0, y: -1000 + half } }
    expect(pagedScroll(tall, atBottom, view, 0, 30).overflowPx).toBeCloseTo(30)
    // A row that fits the pane does not scroll: every scroll is past an edge.
    const small = { zoom: 0.1, pan: { x: 0, y: -500 } }
    const still = pagedScroll(tall, small, view, 0, 40)
    expect(still.y).toBe(-500)
    expect(still.overflowPx).toBeCloseTo(40)
  })

  it('goes to a row from its bottom when turning back', () => {
    const tall = stackPages([page('p0', 200, 1000), page('p1', 200, 1000)], 0, undefined, 10)
    const slot = tall.slots[0]
    const camera = goToPageCamera(
      slot,
      { zoom: 1, pan: { x: 0, y: 0 } },
      viewport,
      0,
      undefined,
      'centre',
      slot,
      'bottom',
    )
    expect(camera.pan.y).toBeCloseTo(-1000 + 300 / CSS_PX_PER_PAPER_MM)
  })

  it('keeps the current page and its point when the mode changes', () => {
    const continuous = stackPages(five, 0, undefined, 10)
    const spreads = stackPages(five, 0, twoUp, 10)
    const point = { x: 50, y: 60 }
    const camera = { zoom: 1, pan: pageToStack(continuous.slots[3], point) }
    const next = relaidCamera(continuous, spreads, camera, 'p3')
    expect(stackToPageMm(spreads.slots[3], next.pan).x).toBeCloseTo(50)
    expect(currentPageId(spreads, next, viewport, 'p3')).toBe('p3')
    // A centre on the spine stays over the page gone to.
    const back = relaidCamera(spreads, continuous, { zoom: 1, pan: { x: 0, y: -460 } }, 'p3')
    expect(currentPageId(continuous, back, viewport, 'p3')).toBe('p3')
  })
})

describe('resizedPagesCamera (real sizes read in place of placeholders)', () => {
  // A project's sheets start at the placeholder size; real sizes arrive for a window of pages.
  const placeholder = Array.from({ length: 20 }, (_, i) => page(`p${i}`, 914.4, 609.6))
  const real = placeholder.map((p, i) => (i >= 7 && i <= 13 ? page(p.id, 1066.8, 762) : p))
  const pane = { width: 1200, height: 900 }

  it('keeps the current page on screen where the bare camera drifts off it', () => {
    const before = stackPages(placeholder, 0)
    const after = stackPages(real, 0)
    const camera = goToPageCamera(
      before.byId.get('p10')!,
      { zoom: 0.3, pan: { x: 0, y: 0 } },
      pane,
      24,
    )
    expect(currentPageId(before, camera, pane)).toBe('p10')
    // The drift: the same camera over the new sizes shows another page.
    expect(currentPageId(after, camera, pane)).not.toBe('p10')
    const kept = resizedPagesCamera(before, after, camera, 'p10')
    expect(currentPageId(after, kept, pane, 'p10')).toBe('p10')
    // The page's top edge stays where it was on screen.
    const top = (stack: typeof before, cam: typeof camera) =>
      stackToScreen(cam, pane, { x: 0, y: stack.byId.get('p10')!.top }).y
    expect(top(after, kept)).toBeCloseTo(top(before, camera))
  })

  it('leaves the camera alone when no page moved', () => {
    const before = stackPages(placeholder, 0)
    const same = stackPages(
      placeholder.map((p) => ({ ...p })),
      0,
    )
    const camera = { zoom: 0.2, pan: { x: 30, y: -5000 } }
    expect(sameSlotGeometry(before, same)).toBe(true)
    expect(resizedPagesCamera(before, same, camera, 'p8')).toBe(camera)
    // Pages resized below the current page do not move it.
    const below = stackPages(
      placeholder.map((p, i) => (i > 15 ? page(p.id, 420, 297) : p)),
      0,
    )
    expect(sameSlotGeometry(before, below)).toBe(false)
    expect(resizedPagesCamera(before, below, camera, 'p8')).toBe(camera)
  })
})

describe('easedZoom', () => {
  it('moves part of the way per frame, the same in and out, and lands on the target', () => {
    const inStep = easedZoom(1, 2, 16, 45)
    expect(inStep).toBeGreaterThan(1)
    expect(inStep).toBeLessThan(2)
    // Symmetric in log zoom: zooming out by the same factor takes the same share.
    expect(easedZoom(2, 1, 16, 45)).toBeCloseTo(2 / inStep, 10)
    let zoom = 1
    for (let frame = 0; frame < 30 && zoom !== 2; frame++) zoom = easedZoom(zoom, 2, 16, 45)
    expect(zoom).toBe(2)
    expect(easedZoom(1, 2, 16, 0)).toBe(2)
  })
})

describe('folds (hidden-sheets.md, HS9)', () => {
  const fold = PDF_VIEW.foldGapMm
  const a4s = (count: number) => Array.from({ length: count }, (_, n) => page(`p${n}`, 210, 297))
  const tops = (stack: ReturnType<typeof stackPages>) => stack.rows.map((row) => row.top)

  it('widens the gap at a fold and leaves every other gap and row as it is', () => {
    const stack = stackPages(a4s(4), 0, undefined, 10, [{ id: 'f', beforePage: 2 }], fold)
    expect(tops(stack)).toEqual([0, -307, -604 - fold, -911 - fold])
    expect(stack.folds).toEqual([
      {
        id: 'f',
        beforePage: 2,
        afterRow: 1,
        left: -105,
        right: 105,
        top: -604,
        bottom: -604 - fold,
      },
    ])
    expect(stack.bounds).toEqual({ minX: -105, maxX: 105, minY: -1208 - fold, maxY: 0 })
    // The rows' arithmetic: a point in the fold's gap reads as the nearer row.
    expect(rowIndexAt(stack, -604 - fold / 4)).toBe(1)
    expect(rowIndexAt(stack, -604 - (3 * fold) / 4)).toBe(2)
    expect(stackPages(a4s(4), 0, undefined, 10)).toMatchObject({ folds: [] })
  })

  it('puts a first fold above the first row and a last one below the last, inside the bounds', () => {
    const stack = stackPages(
      a4s(2),
      0,
      undefined,
      10,
      [
        { id: 'first', beforePage: 0 },
        { id: 'last', beforePage: 2 },
      ],
      fold,
    )
    expect(stack.folds.map((f) => [f.id, f.afterRow, f.top, f.bottom])).toEqual([
      ['first', -1, 0, -fold],
      ['last', 1, -fold - 604, -2 * fold - 604],
    ])
    expect(tops(stack)).toEqual([-fold, -fold - 307])
    expect(stack.bounds).toMatchObject({ minY: -2 * fold - 604, maxY: 0 })
    // Out-of-range places are kept within the pages; several at one place take one gap each.
    const twice = stackPages(
      a4s(2),
      0,
      undefined,
      10,
      [
        { id: 'a', beforePage: 1 },
        { id: 'b', beforePage: 1 },
        { id: 'c', beforePage: 9 },
      ],
      fold,
    )
    expect(twice.folds.map((f) => [f.id, f.beforePage, f.top])).toEqual([
      ['a', 1, -297],
      ['b', 1, -297 - fold],
      ['c', 2, -594 - 2 * fold],
    ])
    expect(tops(twice)).toEqual([0, -297 - 2 * fold])
    // Without pages the folds still have their gaps.
    expect(stackPages([], 0, undefined, 10, [{ id: 'x', beforePage: 3 }], fold)).toMatchObject({
      folds: [{ id: 'x', beforePage: 0, afterRow: -1, top: 0, bottom: -fold }],
      bounds: { minY: -fold, maxY: 0 },
    })
  })

  it('takes whole rows side by side: the pairing starts again after a fold', () => {
    const arrangement = { mode: 'continuous-side-by-side', coverPage: false } as const
    expect(rowGroups(5, arrangement, [1])).toEqual([[0], [1, 2], [3, 4]])
    expect(rowGroups(5, { ...arrangement, coverPage: true }, [3])).toEqual([[0], [1, 2], [3, 4]])
    expect(rowGroups(6, arrangement, [0, 3, 6])).toEqual([[0, 1], [2], [3, 4], [5]])
    const stack = stackPages(a4s(5), 0, arrangement, 10, [{ id: 'f', beforePage: 3 }], fold)
    expect(stack.rows.map((row) => row.slots.map((slot) => slot.pageId))).toEqual([
      ['p0', 'p1'],
      ['p2'],
      ['p3', 'p4'],
    ])
    // The fold is as wide as the spreads beside it.
    expect(stack.folds[0]).toMatchObject({ afterRow: 1, left: -215, right: 215 })
  })

  it('lays out the folds in the paged modes as in the continuous ones and shows none', () => {
    const folds = [{ id: 'f', beforePage: 1 }]
    const paged = stackPages(a4s(3), 0, { mode: 'single', coverPage: false }, 10, folds, fold)
    const continuous = stackPages(a4s(3), 0, undefined, 10, folds, fold)
    expect(paged.slots.map((slot) => slot.top)).toEqual(continuous.slots.map((slot) => slot.top))
    expect(windowStack(paged, 'p0').folds).toEqual([])
    expect(shownStack(paged, 'p1').folds).toEqual([])
    expect(shownStack(continuous, 'p1').folds).toHaveLength(1)
  })

  it('keeps an opened fold a gap with its line, above its run', () => {
    // G-003 and G-004 (p3, p4) opened: the line before them, the pages after it.
    const opened = stackPages(a4s(6), 0, undefined, 10, [{ id: 'p3', beforePage: 3 }], fold)
    expect(opened.folds[0]).toMatchObject({ afterRow: 2, top: -911, bottom: -911 - fold })
    expect(opened.rows[3].top).toBe(-911 - fold)
  })

  it('keeps the page being read where it is on screen when a fold opens or closes', () => {
    const closedPages = [page('p0', 210, 297), page('p1', 210, 297), page('p4', 210, 297)]
    const closed = stackPages(closedPages, 0, undefined, 10, [{ id: 'p2', beforePage: 2 }], fold)
    const opened = stackPages(a4s(5), 0, undefined, 10, [{ id: 'p2', beforePage: 2 }], fold)
    // Reading p4, below the fold: opening it puts two pages above p4, and the camera follows.
    const reading = { zoom: 0.5, pan: { x: 12, y: closed.byId.get('p4')!.top - 100 } }
    const next = refoldedCamera(closed, opened, reading, { pageId: 'p4' })
    expect(next.zoom).toBe(0.5)
    expect(next.pan.x).toBe(12)
    expect(next.pan.y - opened.byId.get('p4')!.top).toBeCloseTo(-100, 9)
    expect(currentPageId(opened, next)).toBe('p4')
    // Reading p0, above it: nothing moves.
    const above = { zoom: 0.5, pan: { x: 0, y: -100 } }
    expect(refoldedCamera(closed, opened, above, { pageId: 'p0' })).toBe(above)
    // The line clicked stays put: the opened run appears under it, a collapsed one closes under it.
    const line = { zoom: 0.5, pan: { x: 0, y: closed.folds[0].top - 40 } }
    expect(refoldedCamera(closed, opened, line, { pageId: 'p4', foldId: 'p2' })).toBe(line)
    expect(refoldedCamera(opened, closed, line, { foldId: 'p2' })).toBe(line)
    // A line that moves (a fold above it opened too) takes the camera along.
    const moved = stackPages(
      a4s(5),
      0,
      undefined,
      10,
      [
        { id: 'p0', beforePage: 0 },
        { id: 'p2', beforePage: 2 },
      ],
      fold,
    )
    expect(refoldedCamera(closed, moved, line, { foldId: 'p2' }).pan.y).toBe(line.pan.y - fold)
    // A page that left the stack and no fold: the camera as it was.
    expect(refoldedCamera(opened, closed, reading, { pageId: 'p3' })).toBe(reading)
  })
})

describe('ghost rows (issued-sets-and-synced-scrolling.md, IS12)', () => {
  const a4s = (count: number) => Array.from({ length: count }, (_, n) => page(`p${n}`, 210, 297))
  const ghost = (
    key: string,
    afterPageId: string | null,
    widthMm = 297,
    heightMm = 210,
  ): PageGhostPlace => ({ id: ghostRowId(key), afterPageId, widthMm, heightMm, rotation: 0 })

  it("lays a ghost as a row of its own with the pages' gaps, out of the slots and rows", () => {
    const stack = stackPages(a4s(2), 0, undefined, 10, [], undefined, [ghost('s9', 'p0')])
    expect(stack.rows.map((row) => row.top)).toEqual([0, -297 - 10 - 210 - 10])
    expect(stack.ghosts).toEqual([
      expect.objectContaining({
        id: 'ghost:s9',
        beforePage: 1,
        afterRow: 0,
        left: -148.5,
        right: 148.5,
        top: -307,
        bottom: -517,
      }),
    ])
    expect(stack.slots.map((slot) => slot.pageId)).toEqual(['p0', 'p1'])
    expect(stack.byId.has('ghost:s9')).toBe(false)
    expect(stack.bounds).toEqual({ minX: -148.5, maxX: 148.5, minY: -527 - 297, maxY: 0 })
    expect(isGhostRowId('ghost:s9')).toBe(true)
    expect(isGhostRowId('p0')).toBe(false)
    // Hit tests never see it: a point on the ghost reads as the nearer page.
    expect(pagesInRect(stack, { minX: -10, maxX: 10, minY: -450, maxY: -400 })).toEqual([1])
  })

  it('puts ghosts before the first page, after the last, and with no pages at all', () => {
    const stack = stackPages(a4s(1), 0, undefined, 10, [], undefined, [
      ghost('a', null),
      ghost('b', 'p0'),
      ghost('c', 'missing'),
    ])
    expect(stack.ghosts!.map((g) => [g.id, g.top, g.bottom])).toEqual([
      ['ghost:a', 0, -210],
      ['ghost:b', -220 - 297 - 10, -220 - 297 - 10 - 210],
      ['ghost:c', -220 - 297 - 10 - 220, -220 - 297 - 10 - 220 - 210],
    ])
    expect(stack.rows[0].top).toBe(-220)
    expect(stack.bounds.minY).toBe(-220 - 297 - 10 - 220 - 210)
    const empty = stackPages([], 0, undefined, 10, [], undefined, [
      ghost('a', null),
      ghost('b', null),
    ])
    expect(empty.ghosts!.map((g) => g.top)).toEqual([0, -220])
    expect(empty.bounds.minY).toBe(-430)
  })

  it("keeps folds as they are, the ghost after the fold's gap, and turns with the view", () => {
    const fold = PDF_VIEW.foldGapMm
    const stack = stackPages(a4s(2), 0, undefined, 10, [{ id: 'f', beforePage: 1 }], fold, [
      ghost('g', 'p0'),
    ])
    expect(stack.folds[0]).toMatchObject({ top: -297, bottom: -297 - fold })
    expect(stack.ghosts![0]).toMatchObject({ top: -297 - fold, bottom: -297 - fold - 210 })
    expect(stack.rows[1].top).toBe(-297 - fold - 220)
    const turned = stackPages(a4s(1), 90, undefined, 10, [], undefined, [ghost('g', 'p0')])
    expect(turned.ghosts![0]).toMatchObject({ widthMm: 210, heightMm: 297, rotation: 90 })
  })

  it('ends a spread in the side-by-side modes', () => {
    const stack = stackPages(
      a4s(4),
      0,
      { mode: 'continuous-side-by-side', coverPage: false },
      10,
      [],
      undefined,
      [ghost('g', 'p0')],
    )
    expect(stack.rows.map((row) => row.slots.map((slot) => slot.pageId))).toEqual([
      ['p0'],
      ['p1', 'p2'],
      ['p3'],
    ])
  })

  it('lands the current page on a ghost only when asked', () => {
    const stack = stackPages(a4s(2), 0, undefined, 10, [], undefined, [ghost('s9', 'p0')])
    const onGhost = { zoom: 1, pan: { x: 0, y: -412 } }
    expect(currentPageId(stack, onGhost, viewport)).not.toBe('ghost:s9')
    expect(currentPageId(stack, onGhost, viewport, null, { ghosts: true })).toBe('ghost:s9')
    expect(currentPageId(stack, onGhost, undefined, null, { ghosts: true })).toBe('ghost:s9')
    expect(
      currentPageId(stack, { zoom: 1, pan: { x: 0, y: -100 } }, viewport, null, { ghosts: true }),
    ).toBe('p0')
  })

  it('pages onto a ghost: a paged window and camera frame on its row', () => {
    const layout = stackPages(a4s(2), 0, { mode: 'single', coverPage: false }, 10, [], undefined, [
      ghost('s9', 'p0'),
    ])
    const window = windowStack(layout, 'ghost:s9')
    expect(window.slots).toEqual([])
    expect(window.rows).toEqual([])
    expect(window.ghosts!.map((g) => g.id)).toEqual(['ghost:s9'])
    expect(window.bounds).toEqual({ minX: -148.5, maxX: 148.5, minY: -517, maxY: -307 })
    expect(cameraFrame(layout, 'ghost:s9')).toMatchObject({ top: -307, bottom: -517 })
    expect(shownStack(layout, 'p1').ghosts).toEqual([])
    // A ghost frame converts page mm as a page does.
    const placed = layout.ghosts![0]
    expect(pageToStack(placed, { x: 0, y: 0 })).toEqual({ x: -148.5, y: -517 })
    expect(stackToPageMm(placed, { x: 0, y: -412 })).toEqual({ x: 148.5, y: 105 })
  })
})

describe('fitPageBoxCamera beside a covered part of the pane', () => {
  const stack = stackPages([page('p1', 400, 300)], 0, undefined, 10)
  const slot = stack.byId.get('p1')!
  const box = { minX: 0, minY: 0, maxX: 400, maxY: 300 }
  const viewport = { width: 1000, height: 600 }

  it('fits the box in what stays free and centres it there', () => {
    const camera = fitPageBoxCamera(slot, box, viewport, 10, 340)
    const scale = CSS_PX_PER_PAPER_MM * camera.zoom
    const left = stackToScreen(camera, viewport, pageToStack(slot, { x: 0, y: 0 })).x
    const right = left + 400 * scale
    expect(left).toBeGreaterThanOrEqual(340)
    expect(right).toBeLessThanOrEqual(1000)
    expect((left + right) / 2).toBeCloseTo((340 + 1000) / 2)
  })

  it('fits a page and its width beside the cover too', () => {
    for (const fit of [fitPageCamera, fitWidthCamera]) {
      const camera = fit(slot, viewport, 10, 40)
      const left = stackToScreen(camera, viewport, { x: slot.left, y: 0 }).x
      const right = stackToScreen(camera, viewport, { x: slot.right, y: 0 }).x
      expect(left, fit.name).toBeGreaterThanOrEqual(50 - 1e-6)
      expect((left + right) / 2, fit.name).toBeCloseTo((40 + 1000) / 2)
    }
  })

  it('without a cover is the plain fit', () => {
    expect(fitPageBoxCamera(slot, box, viewport, 10)).toEqual(
      fitPageBoxCamera(slot, box, viewport, 10, 0),
    )
  })
})

describe('a stitched outline (pdf-stitch-view.md, `STV-2`)', () => {
  const pages = [
    { id: 'p1', sourceIndex: 0, widthMm: 100, heightMm: 200, rotation: 0 as const },
    { id: 'p2', sourceIndex: 1, widthMm: 100, heightMm: 200, rotation: 0 as const },
  ]
  const layout = stackPages(pages, 0, { mode: 'single', coverPage: false })
  const outline = { pageId: 'p1', boxMm: { minX: 0, minY: 50, maxX: 300, maxY: 200 } }

  it('sets only the window bounds: slots and rows stay one page', () => {
    const plain = windowStack(layout, 'p1')
    const shown = windowStack(layout, 'p1', outline)
    expect(shown.slots).toEqual(plain.slots)
    expect(shown.rows).toEqual(plain.rows)
    const slot = plain.slots[0]
    expect(shown.bounds).toEqual({
      minX: slot.left,
      maxX: slot.left + 300,
      minY: slot.bottom + 50,
      maxY: slot.top,
    })
  })

  it('lets clampPan and the camera frame reach the whole plan', () => {
    const slot = windowStack(layout, 'p1').slots[0]
    const far = { x: slot.left + 280, y: slot.top - 20 }
    expect(clampPan(windowStack(layout, 'p1'), far).x).toBe(slot.right)
    expect(clampPan(windowStack(layout, 'p1', outline), far)).toEqual(far)
    expect(cameraFrame(layout, 'p1', outline).right).toBe(slot.left + 300)
  })

  it('is ignored on another page and outside a paged mode', () => {
    expect(windowStack(layout, 'p2', outline).bounds).toEqual(windowStack(layout, 'p2').bounds)
    expect(cameraFrame(layout, 'p2', outline)).toEqual(cameraFrame(layout, 'p2'))
    const continuous = stackPages(pages, 0, { mode: 'continuous', coverPage: false })
    expect(shownStack(continuous, 'p1', outline)).toBe(continuous)
    expect(cameraFrame(continuous, 'p1', outline)).toEqual(cameraFrame(continuous, 'p1'))
  })

  it('takes page mm through a turned view', () => {
    const turned = stackPages(pages, 90, { mode: 'single', coverPage: false })
    const box = { minX: 0, minY: 0, maxX: 100, maxY: 400 }
    const slot = windowStack(turned, 'p1').slots[0]
    const shown = windowStack(turned, 'p1', { pageId: 'p1', boxMm: box })
    expect(shown.bounds.maxX - shown.bounds.minX).toBeCloseTo(400)
    expect(shown.bounds.maxY - shown.bounds.minY).toBeCloseTo(slot.heightMm)
  })
})

describe('a change of active sheet (pdf-stitch-view.md, `STV-3`)', () => {
  const viewport = { width: 1000, height: 700 }
  const pageOf = (id: string, rotation: 0 | 90 | 180 | 270 = 0) => ({
    id,
    sourceIndex: 0,
    widthMm: 840,
    heightMm: 594,
    rotation,
  })
  /** Where a stack point lands on screen. */
  const onScreen = (camera: PdfCamera, point: { x: number; y: number }) =>
    stackToScreen(camera, viewport, point)
  /** A turn by `deg` about the origin, then a move and a scale: page mm of A to page mm of B. */
  const similarity = (deg: number, dx: number, dy: number, scale = 1): PageHandover => {
    const c = Math.cos((deg * Math.PI) / 180) * scale
    const s = Math.sin((deg * Math.PI) / 180) * scale
    return { scale, map: (p) => ({ x: c * p.x - s * p.y + dx, y: s * p.x + c * p.y + dy }) }
  }
  /** Plan points in A's page mm stay where they were: seen on A before, on B after. */
  function expectStill(
    layout: ReturnType<typeof stackPages>,
    nextLayout: ReturnType<typeof stackPages>,
    handover: PageHandover,
    camera: PdfCamera,
  ) {
    const from = layout.byId.get('a')!
    const to = nextLayout.byId.get('b')!
    const after = handoverCamera(from, to, camera, handover)
    for (const point of [
      { x: 100, y: 100 },
      { x: 525, y: 300 },
      { x: 800, y: 40 },
      { x: 1100, y: 500 },
    ]) {
      const before = onScreen(camera, pageToStack(from, point))
      const later = onScreen(after, pageToStack(to, handover.map(point)))
      expect(later.x).toBeCloseTo(before.x, 6)
      expect(later.y).toBeCloseTo(before.y, 6)
    }
    return after
  }
  const single = { mode: 'single', coverPage: false } as const

  it('keeps every point of the plan still between sheets of one size and scale', () => {
    const layout = stackPages([pageOf('a'), pageOf('b')], 0, single)
    const camera = { zoom: 0.8, pan: { x: 620, y: layout.byId.get('a')!.top - 300 } }
    expectStill(layout, layout, similarity(0, -300, 0), camera)
  })

  it('keeps it still in a turned view', () => {
    const layout = stackPages([pageOf('a'), pageOf('b')], 90, single)
    const from = layout.byId.get('a')!
    const camera = { zoom: 0.5, pan: { x: from.left + 200, y: from.top - 400 } }
    expectStill(layout, layout, similarity(0, -300, 0), camera)
  })

  it('takes up a difference of scale in the zoom', () => {
    const layout = stackPages([pageOf('a'), pageOf('b')], 0, single)
    const camera = { zoom: 1, pan: { x: 500, y: layout.byId.get('a')!.top - 300 } }
    const after = expectStill(layout, layout, similarity(0, -300, 0, 1.04), camera)
    expect(after.zoom).toBeCloseTo(1 / 1.04)
  })

  it('takes up a sheet drawn at a right angle in the view rotation', () => {
    const layout = stackPages([pageOf('a'), pageOf('b')], 0, single)
    const camera = { zoom: 0.8, pan: { x: 620, y: layout.byId.get('a')!.top - 300 } }
    for (const deg of [90, 180, 270]) {
      const handover = similarity(deg, 700, 50)
      const { rotation, offDeg } = handoverRotation(
        layout.byId.get('a')!,
        { rotation: 0, pageSize: layout.byId.get('b')!.pageSize },
        handover,
      )
      expect(offDeg).toBeCloseTo(0)
      expect(rotation).not.toBe(0)
      const next = stackPages([pageOf('a'), pageOf('b')], rotation, single)
      expectStill(layout, next, handover, camera)
    }
  })

  it('takes up a page with another rotation of its own, a drawing that is not turned', () => {
    const pages = [pageOf('a'), pageOf('b', 90)]
    const layout = stackPages(pages, 0, single)
    const handover = similarity(0, -300, 0)
    const { rotation, offDeg } = handoverRotation(
      layout.byId.get('a')!,
      { rotation: 90, pageSize: layout.byId.get('b')!.pageSize },
      handover,
    )
    expect(offDeg).toBeCloseTo(0)
    expect(rotation).toBe(270)
    const camera = { zoom: 0.8, pan: { x: 620, y: layout.byId.get('a')!.top - 300 } }
    expectStill(layout, stackPages(pages, rotation, single), handover, camera)
  })

  it('leaves another angle to the plan turning, about the point clicked', () => {
    const layout = stackPages([pageOf('a'), pageOf('b')], 0, single)
    const from = layout.byId.get('a')!
    const to = layout.byId.get('b')!
    const handover = similarity(30, -300, 0)
    const { rotation, offDeg } = handoverRotation(
      from,
      { rotation: 0, pageSize: to.pageSize },
      handover,
    )
    expect(rotation).toBe(0)
    expect(Math.abs(offDeg)).toBeCloseTo(30)
    const camera = { zoom: 0.8, pan: { x: 620, y: from.top - 300 } }
    const clicked = pageToStack(from, { x: 900, y: 200 })
    const after = handoverCamera(from, to, camera, handover, clicked)
    const before = onScreen(camera, clicked)
    const later = onScreen(after, pageToStack(to, handover.map({ x: 900, y: 200 })))
    expect(later.x).toBeCloseTo(before.x, 6)
    expect(later.y).toBeCloseTo(before.y, 6)
  })

  it('frames the plan by its outline alone, the same plan seen from either sheet', () => {
    const layout = stackPages([pageOf('a'), pageOf('b')], 0, single)
    const a = layout.byId.get('a')!
    const b = layout.byId.get('b')!
    // The outline runs from x = 150 on A to x = 900 past it; B sits 300 mm along.
    const onA = cameraFrame(layout, 'a', {
      pageId: 'a',
      boxMm: { minX: 150, minY: 200, maxX: 900, maxY: 500 },
    })
    const onB = cameraFrame(layout, 'b', {
      pageId: 'b',
      boxMm: { minX: -150, minY: 200, maxX: 600, maxY: 500 },
    })
    expect(onA.right - onA.left).toBeCloseTo(750)
    expect(onB.right - onB.left).toBeCloseTo(750)
    const size = { width: 2000, height: 1600 }
    const camera = { zoom: 1, pan: { x: a.left + 400, y: a.top - 300 } }
    const kept = constrainCamera(onA, camera, size, 16)
    const handover = similarity(0, -300, 0)
    const after = handoverCamera(a, b, kept, handover)
    // A fitted plan is centred: the same place on it from either sheet, so nothing moves.
    expect(constrainCamera(onB, after, size, 16).pan.x).toBeCloseTo(after.pan.x)
    expect(constrainCamera(onB, after, size, 16).pan.y).toBeCloseTo(after.pan.y)
  })

  it('relays a stitched camera past the page when asked', () => {
    const layout = stackPages([pageOf('a')], 0, single)
    const turned = stackPages([pageOf('a')], 90, single)
    const slot = layout.byId.get('a')!
    const camera = { zoom: 1, pan: { x: slot.right + 200, y: slot.top - 100 } }
    const clamped = relaidCamera(layout, turned, camera, 'a')
    const free = relaidCamera(layout, turned, camera, 'a', true)
    const point = stackToPageMm(turned.byId.get('a')!, free.pan)
    expect(point.x).toBeCloseTo(840 + 200)
    expect(clamped.pan).not.toEqual(free.pan)
  })
})

describe('region-drawer', () => {
  const canvas = { width: 4, height: 4 } as unknown as HTMLCanvasElement
  const readerDrawing = () =>
    ({ renderTile: vi.fn(async () => canvas) }) as unknown as PdfReader & {
      renderTile: ReturnType<typeof vi.fn>
    }

  describe('region drawer registry', () => {
    it('draws on the main thread until a drawer is registered, and again after it is removed', async () => {
      const reader = readerDrawing()
      const request = { pageIndex: 0, pxPerMm: 4 }
      expect(await regionDrawerOf(reader)(request)).toBe(canvas)
      expect(reader.renderTile).toHaveBeenCalledWith(request)
      const bitmap = { width: 4, height: 4, close: vi.fn() } as unknown as PdfRegionImage
      const drawer = vi.fn(async () => bitmap)
      setRegionDrawer(reader, drawer)
      expect(await regionDrawerOf(reader)(request)).toBe(bitmap)
      expect(regionDrawerOf(readerDrawing())).not.toBe(drawer)
      setRegionDrawer(reader, null)
      await regionDrawerOf(reader)(request)
      expect(reader.renderTile).toHaveBeenCalledTimes(2)
      expect(drawer).toHaveBeenCalledTimes(1)
    })

    it('closes a bitmap and empties a canvas', () => {
      const bitmap = { width: 4, height: 4, close: vi.fn() }
      releaseRegionImage(bitmap as unknown as ImageBitmap)
      expect(bitmap.close).toHaveBeenCalled()
      const drawn = { width: 4, height: 4 } as unknown as HTMLCanvasElement
      releaseRegionImage(drawn)
      expect([drawn.width, drawn.height]).toEqual([0, 0])
    })
  })
})

describe('typingCamera', () => {
  const viewport = { width: 390, height: 700 }
  const at = { x: 100, y: -200 }
  const onScreen = (camera: PdfCamera) => {
    const scale = cssPxPerMm(camera.zoom)
    return {
      x: viewport.width / 2 + (at.x - camera.pan.x) * scale,
      y: viewport.height / 2 - (at.y - camera.pan.y) * scale,
    }
  }
  const far = { zoom: 0.2, pan: { x: 100, y: -200 } }

  it('brings the text to the asked size near the top of the pane', () => {
    const wide = typingCamera(far, viewport, at, 500, 5)!
    expect(cssPxPerMm(wide.zoom)).toBeCloseTo(5)
    expect(onScreen(wide).x).toBeGreaterThan(0)
    expect(onScreen(wide).x).toBeLessThan(viewport.width / 8)
    expect(onScreen(wide).y).toBeLessThan(viewport.height / 3)
    // A box that fits is centred.
    expect(onScreen(typingCamera(far, viewport, at, 20, 5)!).x).toBeCloseTo((390 - 100) / 2)
  })

  it('leaves a view that shows it well, and never zooms out', () => {
    const near = typingCamera(far, viewport, at, 500, 5)!
    expect(typingCamera(near, viewport, at, 500, 5)).toBeNull()
    const low = { ...near, pan: { x: near.pan.x, y: near.pan.y + 80 } }
    expect(typingCamera(low, viewport, at, 500, 1)!.zoom).toBe(near.zoom)
  })
})
