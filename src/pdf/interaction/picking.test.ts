import { describe, expect, it } from 'vitest'
import { markupHistory, testMarkup, testNote } from '../commands/test-fixtures'
import { markupBounds } from '../markups/geometry/hits'
import { withPopupBox, withPopupOpen } from '../markups/geometry/note-popup'
import { createMeasurementMarkup } from '../model/factory'
import { plainNoteGeometry } from '../model/note'
import { defaultMarkupStyle, type PdfMarkup } from '../model/markup'
import { cssPxPerMm, pageToStack, stackPages } from '../view/page-layout'
import {
  markupCandidatesAt,
  markupsByPage,
  markupsInStackMarquee,
  marqueeLabel,
  marqueeRect,
  pageMarqueeRect,
  pagePointAt,
  paneRectToStack,
  stackBoxToPage,
  cycledLengthSegmentOn,
  isLengthSegmentKey,
  lengthStringOfCandidate,
  noteCycledLengthSegment,
  reachableLengthString,
  withLengthStringCandidates,
} from './picking'
import { firstClickable, orderedCandidates } from '../../editor/cursor-candidates'

let counter = 0
function line(
  pageId: string,
  a: { x: number; y: number },
  b: { x: number; y: number },
  extra: Partial<PdfMarkup> = {},
): PdfMarkup {
  counter++
  return {
    id: `m${counter}`,
    pageId,
    kind: 'line',
    geometry: { start: a, end: b, lineEnds: ['none', 'none'] },
    subject: 'Line',
    author: 'A',
    statusId: 'none',
    layerId: 'markups',
    comments: [],
    createdAt: `2026-10-11T00:00:${String(counter).padStart(2, '0')}Z`,
    modifiedAt: '2026-10-11T00:00:00Z',
    locked: false,
    style: defaultMarkupStyle('line'),
    ...extra,
  } as PdfMarkup
}
function rectangle(pageId: string, extra: Partial<PdfMarkup> = {}): PdfMarkup {
  counter++
  return {
    ...line(pageId, { x: 0, y: 0 }, { x: 1, y: 1 }),
    id: `m${counter}`,
    kind: 'rectangle',
    geometry: {
      box: { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 40, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 10,
    },
    style: { ...defaultMarkupStyle('rectangle'), fillColor: '#00ff00' },
    ...extra,
  } as PdfMarkup
}

const pages = [
  { id: 'p0', sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 as const },
  { id: 'p1', sourceIndex: 1, widthMm: 210, heightMm: 297, rotation: 90 as const },
]
const stack = stackPages(pages, 0, undefined, 10)
const mmPerPixel = 0.25

describe('markupCandidatesAt', () => {
  it('finds markups on the page under the cursor, through its rotation', () => {
    const onRotated = line('p1', { x: 20, y: 20 }, { x: 100, y: 20 })
    const pickable = {
      byPage: markupsByPage([line('p0', { x: 20, y: 20 }, { x: 100, y: 20 }), onRotated]),
    }
    const at = pageToStack(stack.byId.get('p1')!, { x: 60, y: 20 })
    const hits = markupCandidatesAt(stack, pickable, at, mmPerPixel)
    expect(hits.map((h) => [h.itemId, h.pageId])).toEqual([[onRotated.id, 'p1']])
  })

  it('orders an edge over a fill and the topmost first', () => {
    const fill = rectangle('p0')
    const over = line('p0', { x: 30, y: 50 }, { x: 70, y: 50 })
    const top = line('p0', { x: 50, y: 30 }, { x: 50, y: 70 })
    const pickable = { byPage: markupsByPage([fill, over, top]) }
    const at = pageToStack(stack.byId.get('p0')!, { x: 50, y: 50 })
    const hits = markupCandidatesAt(stack, pickable, at, mmPerPixel)
    expect(hits.map((h) => h.itemId)).toEqual([top.id, over.id, fill.id])
    expect(hits[2].hit).toBe('fill')
  })

  it('picks an open note popup over every markup, only while popups are shown (N7)', () => {
    // The popup lies over the rectangle; the line crosses both.
    const fill = rectangle('p0')
    const note = withPopupBox(withPopupOpen({ ...testNote('note-1'), pageId: 'p0' }, true), {
      x: 40,
      y: 60,
      widthMm: 30,
      heightMm: 20,
    })
    const over = line('p0', { x: 30, y: 50 }, { x: 80, y: 50 })
    const at = pageToStack(stack.byId.get('p0')!, { x: 50, y: 50 })
    const shown = { byPage: markupsByPage([fill, note, over]), notePopups: true }
    const hits = markupCandidatesAt(stack, shown, at, mmPerPixel)
    expect(hits.map((h) => h.itemId)).toEqual([note.id, over.id, fill.id])
    expect(hits[0].popup).toBe(true)
    const hidden = markupCandidatesAt(stack, { ...shown, notePopups: false }, at, mmPerPixel)
    expect(hidden.map((h) => h.itemId)).toEqual([over.id, fill.id])
    // A closed popup, or one on a hidden layer, is not picked.
    const closed = withPopupOpen(note, false)
    expect(
      markupCandidatesAt(
        stack,
        { byPage: markupsByPage([closed]), notePopups: true },
        at,
        mmPerPixel,
      ),
    ).toEqual([])
    expect(
      markupCandidatesAt(
        stack,
        {
          byPage: markupsByPage([note]),
          notePopups: true,
          hiddenLayerIds: new Set([note.layerId]),
        },
        at,
        mmPerPixel,
      ),
    ).toEqual([])
  })

  describe('a shared edge with a markup selected (takeoff-sloped-and-volumes.md, VF-6)', () => {
    const document = markupHistory().document
    const area = (id: string, x: number) =>
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-area',
          pageId: 'p0',
          geometry: {
            loops: [
              [
                { x, y: 20 },
                { x: x + 40, y: 20 },
                { x: x + 40, y: 60 },
                { x, y: 60 },
              ],
            ],
          },
          author: 'A',
        } as Parameters<typeof createMeasurementMarkup>[1],
        () => id,
      )
    const left = area('left', 20)
    const right = area('right', 60)
    const onEdge = pageToStack(stack.byId.get('p0')!, { x: 60, y: 40 })
    const pick = (markups: PdfMarkup[], selected?: string[], more = {}) =>
      markupCandidatesAt(
        stack,
        {
          byPage: markupsByPage(markups),
          ...(selected ? { selected: new Set(selected) } : {}),
          ...more,
        },
        onEdge,
        mmPerPixel,
      )
    const ids = (hits: { itemId: string }[]) => hits.map((hit) => hit.itemId)

    it('nothing selected, draw order decides, as without the option', () => {
      expect(ids(pick([left, right]))).toEqual(['right', 'left'])
      expect(ids(pick([right, left]))).toEqual(['left', 'right'])
      expect(pick([left, right], [])).toEqual(pick([left, right]))
    })

    it('the selected edge wins in either draw order, and Tab still reaches the other', () => {
      expect(ids(pick([left, right], ['left']))).toEqual(['left', 'right'])
      expect(ids(pick([right, left], ['left']))).toEqual(['left', 'right'])
      expect(ids(pick([left, right], ['right']))).toEqual(['right', 'left'])
      expect(ids(pick([right, left], ['right']))).toEqual(['right', 'left'])
      expect(pick([left, right], ['left']).every((hit) => !hit.cycleOnly)).toBe(true)
    })

    it('keeps its order when the pick registry sorts again', () => {
      const list = pick([left, right], ['left'])
      expect(orderedCandidates([list[1], list[0]]).map((hit) => hit.itemId)).toEqual([
        'left',
        'right',
      ])
    })

    it('holds across kinds, and beats a fill', () => {
      const over = line('p0', { x: 60, y: 10 }, { x: 60, y: 70 })
      expect(ids(pick([left, over], ['left']))).toEqual(['left', over.id])
      expect(ids(pick([left, over], [over.id]))).toEqual([over.id, 'left'])
      const fill = rectangle('p0')
      const picked = pick([over, fill], [over.id])
      expect(picked.map((hit) => [hit.itemId, hit.hit])).toEqual([
        [over.id, 'edge'],
        [fill.id, 'fill'],
      ])
    })

    it('a selected fill changes nothing: only an edge is preferred', () => {
      const fill = rectangle('p0')
      const over = line('p0', { x: 60, y: 10 }, { x: 60, y: 70 })
      expect(ids(pick([over, fill], [fill.id]))).toEqual([over.id, fill.id])
    })

    it('a box over the selected edge stays clickable, and an open popup stays first', () => {
      const noteAt = (x: number, y: number) =>
        ({
          ...testMarkup('note', plainNoteGeometry({ x, y }, 'Check'), 'box'),
          pageId: 'p0',
        }) as PdfMarkup
      // The note's icon centred on the shared edge.
      const icon = markupBounds(noteAt(60, 40))
      const count = noteAt(120 - (icon.minX + icon.maxX) / 2, 80 - (icon.minY + icon.maxY) / 2)
      expect(pick([left, right, count], ['left'])[0].itemId).toBe('box')
      expect(ids(pick([left, right, count], ['left']))).toEqual(['box', 'left', 'right'])
      const note = withPopupBox(withPopupOpen({ ...testNote('open'), pageId: 'p0' }, true), {
        x: 50,
        y: 50,
        widthMm: 30,
        heightMm: 20,
      })
      const popup = pick([left, right, note], ['left'], { notePopups: true })
      expect(popup[0]).toMatchObject({ itemId: 'open', popup: true })
      expect(ids(popup).slice(1, 3)).toEqual(['left', 'right'])
    })

    it('a skipped selected markup takes nothing from a pickable one', () => {
      const skip = { groups: new Set<never>(), locked: false }
      const locked = { ...left, locked: true } as PdfMarkup
      const list = pick([right, locked], ['left'], { skip: { ...skip, locked: true } })
      expect(list.find((hit) => hit.itemId === 'left')?.cycleOnly).toBe(true)
      expect(list.find((hit) => !hit.cycleOnly)?.itemId).toBe('right')
    })

    it('reads the selection at the pick', () => {
      const chosen = new Set(['left'])
      const pickable = { byPage: markupsByPage([left, right]), selected: chosen }
      const now = () => ids(markupCandidatesAt(stack, pickable, onEdge, mmPerPixel))
      expect(now()).toEqual(['left', 'right'])
      chosen.delete('left')
      expect(now()).toEqual(['right', 'left'])
    })
  })

  it('skips hidden layers and empty space', () => {
    const hidden = line('p0', { x: 20, y: 20 }, { x: 100, y: 20 }, { layerId: 'off' })
    const pickable = { byPage: markupsByPage([hidden]), hiddenLayerIds: new Set(['off']) }
    const at = pageToStack(stack.byId.get('p0')!, { x: 60, y: 20 })
    expect(markupCandidatesAt(stack, pickable, at, mmPerPixel)).toEqual([])
    expect(markupCandidatesAt(stack, { byPage: new Map() }, at, mmPerPixel)).toEqual([])
  })

  it('finds and marquees a markup past its page edge, beside the page', () => {
    const past = line('p0', { x: 250, y: 100 }, { x: 300, y: 100 })
    const pickable = { byPage: markupsByPage([past]) }
    const slot = stack.byId.get('p0')!
    const at = pageToStack(slot, { x: 275, y: 100 })
    const hits = markupCandidatesAt(stack, pickable, at, mmPerPixel)
    expect(hits.map((h) => [h.itemId, h.pageId])).toEqual([[past.id, 'p0']])
    const a = pageToStack(slot, { x: 240, y: 90 })
    const b = pageToStack(slot, { x: 310, y: 110 })
    const rect = { minX: a.x, maxX: b.x, minY: a.y, maxY: b.y }
    expect(markupsInStackMarquee(stack, pickable, rect, 'window')).toEqual([past.id])
  })

  it('picks measurements by their measured lines, past the page edge too (PDF-3)', () => {
    const document = markupHistory().document
    const measure = (kind: 'measure-length' | 'measure-area', geometry: object) =>
      createMeasurementMarkup(
        document,
        { kind, pageId: 'p0', geometry, author: 'A' } as Parameters<
          typeof createMeasurementMarkup
        >[1],
        () => `${kind}-${++counter}`,
      )
    const length = measure('measure-length', {
      a: { x: 240, y: 50 },
      b: { x: 320, y: 50 },
      offsetMm: 5,
    })
    const area = measure('measure-area', {
      loops: [
        [
          { x: 20, y: 20 },
          { x: 60, y: 20 },
          { x: 60, y: 60 },
          { x: 20, y: 60 },
        ],
      ],
    })
    const pickable = { byPage: markupsByPage([length, area]) }
    const slot = stack.byId.get('p0')!
    const pick = (x: number, y: number) =>
      markupCandidatesAt(stack, pickable, pageToStack(slot, { x, y }), mmPerPixel).map(
        (h) => h.itemId,
      )
    // The dimension line, 5 mm to the left of a → b, beyond the page's right edge.
    expect(pick(300, 55)).toEqual([length.id])
    expect(pick(300, 70)).toEqual([])
    // An area picks inside its outline.
    expect(pick(40, 40)).toEqual([area.id])
    const a = pageToStack(slot, { x: 230, y: 40 })
    const b = pageToStack(slot, { x: 330, y: 60 })
    const rect = { minX: a.x, maxX: b.x, minY: a.y, maxY: b.y }
    expect(markupsInStackMarquee(stack, pickable, rect, 'window')).toEqual([length.id])
  })
})

describe('marquee', () => {
  it('maps a stack box to page mm and back on a rotated page', () => {
    const slot = stack.byId.get('p1')!
    const a = pageToStack(slot, { x: 10, y: 20 })
    const b = pageToStack(slot, { x: 30, y: 60 })
    const box = {
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    }
    const page = stackBoxToPage(slot, box)
    expect(page.minX).toBeCloseTo(10)
    expect(page.maxX).toBeCloseTo(30)
    expect(page.minY).toBeCloseTo(20)
    expect(page.maxY).toBeCloseTo(60)
  })

  it('window takes wholly inside markups, crossing touching ones, across pages', () => {
    const inside0 = line('p0', { x: 20, y: 20 }, { x: 40, y: 20 })
    const partly0 = line('p0', { x: 20, y: 10 }, { x: 200, y: 10 })
    const inside1 = line('p1', { x: 20, y: 20 }, { x: 40, y: 20 })
    const pickable = { byPage: markupsByPage([inside0, partly0, inside1]) }
    // From the lower part of page 0 to the upper part of page 1, across the gap.
    const top = pageToStack(stack.byId.get('p0')!, { x: 0, y: 60 })
    const p1 = stack.byId.get('p1')!
    const rect = { minX: p1.left, maxX: top.x + 100, minY: p1.bottom, maxY: top.y }
    expect(markupsInStackMarquee(stack, pickable, rect, 'window')).toEqual([inside0.id, inside1.id])
    expect(markupsInStackMarquee(stack, pickable, rect, 'crossing')).toEqual([
      inside0.id,
      partly0.id,
      inside1.id,
    ])
  })

  it('a drag to the left is a crossing; pane pixels map to stack mm', () => {
    expect(marqueeRect({ x: 50, y: 10 }, { x: 20, y: 40 })).toEqual({
      left: 20,
      right: 50,
      top: 10,
      bottom: 40,
      crossing: true,
    })
    expect(marqueeRect({ x: 20, y: 10 }, { x: 50, y: 40 }).crossing).toBe(false)
    const camera = { zoom: 1, pan: { x: 0, y: 0 } }
    const box = paneRectToStack(
      camera,
      { width: 200, height: 100 },
      { left: 100, right: 200, top: 0, bottom: 50, crossing: false },
    )
    expect(box.minX).toBeCloseTo(0)
    expect(box.minY).toBeCloseTo(0)
    expect(box.maxX).toBeGreaterThan(0)
    expect(box.maxY).toBeGreaterThan(0)
  })
})

describe('pagePointAt', () => {
  it('names the page and its page-mm point; null in the gap', () => {
    const slot = stack.byId.get('p1')!
    const hit = pagePointAt(stack, pageToStack(slot, { x: 12, y: 34 }))
    expect(hit?.pageId).toBe('p1')
    expect(hit?.point.x).toBeCloseTo(12)
    expect(hit?.point.y).toBeCloseTo(34)
    expect(pagePointAt(stack, { x: 0, y: -302 })).toBeNull()
  })
})

describe('a click takes the whole string, Tab the segment (dimension-string-selection.md, DL5)', () => {
  const TYPES = markupHistory([]).document
  const dimension = (id: string, ax: number, bx: number, extra: Partial<PdfMarkup> = {}) =>
    ({
      ...createMeasurementMarkup(
        TYPES,
        {
          kind: 'measure-length',
          pageId: 'p0',
          author: 'A',
          geometry: { a: { x: ax, y: 50 }, b: { x: bx, y: 50 }, offsetMm: 0 },
        },
        () => id,
      ),
      ...extra,
    }) as PdfMarkup
  const stack = stackPages(pages, 0)
  const at = (x: number, y: number) => pageToStack(stack.byId.get('p0')!, { x, y })
  const candidates = (markups: PdfMarkup[], takes = (_id: string) => true, more = {}) => {
    const pickable = { byPage: markupsByPage(markups), ...more }
    return withLengthStringCandidates(
      markupCandidatesAt(stack, pickable, at(15, 50), 0.1),
      pickable,
      takes,
    )
  }

  it("puts the string in the segment's place and the segment behind it, Tab-only", () => {
    const list = candidates([dimension('a', 10, 20), dimension('b', 20, 30)])
    expect(list.map((c) => c.key)).toEqual(['a', 'a#segment'])
    expect(list[0].cycleOnly).toBeUndefined()
    expect(list[1].cycleOnly).toBe(true)
    expect(list.every((c) => c.itemId === 'a')).toBe(true)
    // The clicked segment first, so its grips are shown.
    expect(lengthStringOfCandidate(list[0])).toEqual(['a', 'b'])
    expect(lengthStringOfCandidate(list[1])).toBeNull()
    expect(isLengthSegmentKey(list[1].key)).toBe(true)
    expect(isLengthSegmentKey(list[0].key)).toBe(false)
    // The pick registry orders the candidates again: the string stays first.
    const reordered = orderedCandidates([list[1], list[0]])
    expect(reordered.map((c) => c.key)).toEqual(['a', 'a#segment'])
    expect(firstClickable(reordered)).toBe(list[0])
  })

  it('leaves a lone Length, another kind, or what `takesString` refuses as it was', () => {
    const lone = candidates([dimension('a', 10, 20)])
    expect(lone.map((c) => c.key)).toEqual(['a'])
    expect(lengthStringOfCandidate(lone[0])).toBeNull()
    expect(
      candidates([dimension('a', 10, 20), dimension('b', 20, 30)], () => false).map((c) => c.key),
    ).toEqual(['a'])
    const page = markupsByPage([line('p0', { x: 10, y: 50 }, { x: 20, y: 50 })])
    const list = withLengthStringCandidates(
      markupCandidatesAt(stack, { byPage: page }, at(15, 50), 0.1),
      { byPage: page },
      () => true,
    )
    expect(list).toHaveLength(1)
  })

  it('leaves out segments a pick cannot reach', () => {
    const hidden = dimension('b', 20, 30, { layerId: 'off' })
    expect(
      candidates([dimension('a', 10, 20), hidden], undefined, {
        hiddenLayerIds: new Set(['off']),
      }).map((c) => c.key),
    ).toEqual(['a'])
    const three = candidates([dimension('a', 10, 20), hidden, dimension('c', 30, 40)], undefined, {
      hiddenLayerIds: new Set(['off']),
    })
    // The string is geometry; the hidden middle is not selected.
    expect(lengthStringOfCandidate(three[0])).toEqual(['a', 'c'])
  })

  it('gives the string of a pressed segment, as the drag and right-click read it', () => {
    const pickable = {
      byPage: markupsByPage([
        dimension('a', 10, 20),
        dimension('b', 20, 30),
        dimension('c', 30, 40),
      ]),
    }
    expect(reachableLengthString(pickable, 'p0', 'b', () => true)).toEqual(['b', 'a', 'c'])
    expect(reachableLengthString(pickable, 'p0', 'b', () => false)).toBeNull()
    expect(reachableLengthString(pickable, 'p1', 'b', () => true)).toBeNull()
  })

  it("remembers per canvas when Tab made a string's segment current", () => {
    // Only its identity is read.
    const canvas = {} as HTMLCanvasElement
    noteCycledLengthSegment(canvas, 'a', 'a#segment')
    expect(cycledLengthSegmentOn(canvas)).toBe('a')
    // Tab on to the string (its plain key), or the cycle dropped.
    noteCycledLengthSegment(canvas, 'a', 'a')
    expect(cycledLengthSegmentOn(canvas)).toBeNull()
    noteCycledLengthSegment(canvas, 'a', 'a#segment')
    noteCycledLengthSegment(canvas, null, undefined)
    expect(cycledLengthSegmentOn(canvas)).toBeNull()
  })
})

describe('pageMarqueeRect (a session marquee on screen)', () => {
  const size = { width: 800, height: 600 }
  const camera = { pan: { x: 100, y: 100 }, zoom: 1 }
  const frame = (rotation: 0 | 90 | 180 | 270) => ({
    left: 0,
    top: 200,
    rotation,
    pageSize: { widthMm: 200, heightMm: 200 },
  })
  const from = { x: 80, y: 90 }
  const to = { x: 120, y: 130 }

  it('places the page mm rectangle in pane pixels and follows the camera', () => {
    const rect = pageMarqueeRect(frame(0), camera, size, { from, to, crossing: false })
    const scale = cssPxPerMm(1)
    expect(rect.left).toBeCloseTo(400 - 20 * scale)
    expect(rect.right).toBeCloseTo(400 + 20 * scale)
    expect(rect.bottom).toBeCloseTo(300 + 10 * scale)
    expect(rect.top).toBeCloseTo(300 - 30 * scale)
    const panned = pageMarqueeRect(frame(0), { ...camera, pan: { x: 110, y: 100 } }, size, {
      from,
      to,
      crossing: false,
    })
    expect(panned.left).toBeCloseTo(rect.left - 10 * scale)
  })

  it('stays square to the pane on every quarter turn, keeping the crossing it is given', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const rect = pageMarqueeRect(frame(rotation), camera, size, { from, to, crossing: true })
      expect(rect.crossing).toBe(true)
      expect(rect.right).toBeGreaterThan(rect.left)
      expect(rect.bottom).toBeGreaterThan(rect.top)
    }
  })
})

describe('marqueeLabel', () => {
  it('names each direction', () => {
    expect(marqueeLabel(false)).toBe('Window')
    expect(marqueeLabel(true)).toBe('Crossing')
  })
})
