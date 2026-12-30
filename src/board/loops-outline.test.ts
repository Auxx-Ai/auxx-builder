/**
 * The saved shape (loops, masks, outlineEdited), the board's version chain, the loops of a region
 * (arcs, holes, bounds, point-in-region), the outline checks Finish and the agent run, and
 * `withRegion` keeping the page in place on the board (DB24).
 */
import { describe, expect, it } from 'vitest'
import { applyAffine } from '../geometry/affine2'
import {
  BOARD_SCHEMA_VERSION,
  boardDocumentErrors,
  createBoardDocument,
  readBoardDocument,
} from './document'
import { clipContains, clipOutlines, pageToBoard, withRegion } from './geometry'
import {
  arcOfBulge,
  flattenLoop,
  regionArea,
  regionBounds,
  regionContains,
  regionLoops,
  regionOuterRings,
} from './loops'
import type { BoardClip, BoardLoop, BoardMask, BoardRegion } from './model'
import { loopsRegionOf, outlineIssues, withOutline } from './outline'

const square = (x: number, y: number, side: number): BoardLoop => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
]
/** A circle of radius `r` about `c`: two half-circle arcs (as the PDF sketch's Circle saves it). */
const circle = (c: { x: number; y: number }, r: number): BoardLoop => [
  { x: c.x - r, y: c.y, bulge: -1 },
  { x: c.x + r, y: c.y, bulge: -1 },
]
const box: BoardRegion = { kind: 'box', box: { x: 100, y: 50, width: 200, height: 100 } }
/** A plan with a hole, and a legend apart from it. */
const pieces: BoardRegion = {
  kind: 'loops',
  loops: [square(0, 0, 100), square(40, 40, 20), square(200, 0, 50)],
}

const clip = (changes: Partial<BoardClip> = {}): BoardClip => ({
  kind: 'clip',
  id: 'c1',
  source: { documentId: 'pdf-1', pageId: 'p1', region: box },
  placement: { x: 500, y: -200, rotationDeg: 30, zoom: 2.5 },
  showMarkups: true,
  ...changes,
})

describe('board document (DB-9a)', () => {
  it('reads a current board and refuses an older or newer one, the input unchanged', () => {
    const current = createBoardDocument({ name: 'Plan', items: [clip()] })
    const read = readBoardDocument(current)
    expect(read).toEqual({ status: 'read', document: current })
    if (read.status === 'read') expect(read.document).not.toBe(current)
    for (const version of [BOARD_SCHEMA_VERSION - 1, BOARD_SCHEMA_VERSION + 1]) {
      const other = { ...structuredClone(current), boardSchemaVersion: version }
      const before = structuredClone(other)
      expect(readBoardDocument(other)).toMatchObject({ status: 'refused', code: 'unsupported' })
      expect(other).toEqual(before)
    }
  })

  it('accepts loops with arcs, masks and outlineEdited; refuses what breaks them', () => {
    const mask: BoardMask = {
      id: 'm1',
      loops: [square(10, 10, 10)],
      outline: { color: '#000000', widthMm: 0.3, dash: 'dashed' },
    }
    const good = clip({
      source: {
        documentId: 'pdf-1',
        pageId: 'p1',
        region: { kind: 'loops', loops: [...pieces.loops, circle({ x: 400, y: 50 }, 30)] },
      },
      masks: [mask, { id: 'm2', loops: [square(70, 70, 5)], outline: null }],
      outlineEdited: true,
    })
    const board = createBoardDocument({ name: 'Plan', items: [good] })
    expect(boardDocumentErrors(board)).toEqual([])
    const bad = (changes: Partial<BoardClip>) =>
      readBoardDocument(createBoardDocument({ name: 'Plan', items: [clip(changes)] }))
    const region = (loops: unknown) =>
      ({ source: { ...good.source, region: { kind: 'loops', loops } } }) as Partial<BoardClip>
    const cases: [string, Partial<BoardClip>][] = [
      ['no loops', region([])],
      [
        'two points, no arc',
        region([
          [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
          ],
        ]),
      ],
      [
        'zero bulge',
        region([
          [
            { x: 0, y: 0, bulge: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
          ],
        ]),
      ],
      ['infinite bulge', region([[{ x: 0, y: 0, bulge: Infinity }, ...square(0, 0, 1)]])],
      [
        'extra key',
        region([
          [
            { x: 0, y: 0, z: 1 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
          ],
        ]),
      ],
      ['empty masks', { masks: [] }],
      ['mask without loops', { masks: [{ id: 'm', loops: [] }] }],
      ['duplicate mask ids', { masks: [mask, mask] }],
      ['outlineEdited false', { outlineEdited: false } as unknown as Partial<BoardClip>],
    ]
    for (const [label, changes] of cases)
      expect(bad(changes), label).toMatchObject({ status: 'refused', code: 'invalid' })
  })
})

describe('loops of a region (DB22)', () => {
  it('maps box and polygon to one loop; loops as saved', () => {
    expect(regionLoops(box)).toEqual([
      [
        { x: 100, y: 50 },
        { x: 300, y: 50 },
        { x: 300, y: 150 },
        { x: 100, y: 150 },
      ],
    ])
    const polygon: BoardRegion = { kind: 'polygon', points: square(0, 0, 5) }
    expect(regionLoops(polygon)).toEqual([square(0, 0, 5)])
    expect(loopsRegionOf(box)).toEqual({ kind: 'loops', loops: regionLoops(box) })
    expect(regionLoops(pieces)).toEqual(pieces.loops)
  })

  it('reads arcs from bulges as the PDF sketch does', () => {
    // A quarter circle counterclockwise from (10, 0) to (0, 10) about the origin.
    const bulge = Math.tan(Math.PI / 8)
    const arc = arcOfBulge({ x: 10, y: 0 }, { x: 0, y: 10 }, bulge)!
    expect(arc.center.x).toBeCloseTo(0, 9)
    expect(arc.center.y).toBeCloseTo(0, 9)
    expect(arc.radius).toBeCloseTo(10, 9)
    expect(arc.sweep).toBeCloseTo(Math.PI / 2, 9)
    expect(arcOfBulge({ x: 0, y: 0 }, { x: 1, y: 0 }, undefined)).toBeNull()
    // Flattened within the tolerance, every point on the circle.
    const ring = flattenLoop(circle({ x: 0, y: 0 }, 10), 0.01)
    expect(ring.length).toBeGreaterThan(40)
    for (const p of ring) expect(Math.hypot(p.x, p.y)).toBeCloseTo(10, 6)
  })

  it('bounds arcs exactly, and holes do not change the bounds', () => {
    const disc: BoardRegion = { kind: 'loops', loops: [circle({ x: 50, y: 20 }, 10)] }
    const bounds = regionBounds(disc)
    expect(bounds.x).toBeCloseTo(40, 9)
    expect(bounds.y).toBeCloseTo(10, 9)
    expect(bounds.width).toBeCloseTo(20, 9)
    expect(bounds.height).toBeCloseTo(20, 9)
    expect(regionBounds(pieces)).toEqual({ x: 0, y: 0, width: 250, height: 100 })
    // A bulging side: the arc reaches past its ends (a half circle out of the bottom edge).
    const arched: BoardRegion = {
      kind: 'loops',
      loops: [
        [
          { x: 0, y: 0, bulge: 1 },
          { x: 20, y: 0 },
          { x: 20, y: 20 },
          { x: 0, y: 20 },
        ],
      ],
    }
    expect(regionBounds(arched).y).toBeCloseTo(-10, 9)
  })

  it('finds points inside with holes even-odd and arcs; outer rings and area', () => {
    expect(regionContains(pieces, { x: 10, y: 10 })).toBe(true)
    expect(regionContains(pieces, { x: 50, y: 50 })).toBe(false)
    expect(regionContains(pieces, { x: 220, y: 20 })).toBe(true)
    expect(regionContains(pieces, { x: 150, y: 20 })).toBe(false)
    const disc: BoardRegion = { kind: 'loops', loops: [circle({ x: 0, y: 0 }, 10)] }
    expect(regionContains(disc, { x: 9.9, y: 0 })).toBe(true)
    expect(regionContains(disc, { x: 7.2, y: 7.2 })).toBe(false)
    expect(regionContains(box, { x: 200, y: 100 })).toBe(true)
    expect(regionOuterRings(pieces).map((ring) => ring[0])).toEqual([
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ])
    expect(regionArea(pieces)).toBeCloseTo(100 * 100 - 20 * 20 + 50 * 50, 6)
    expect(regionArea(disc, 0.001) / (Math.PI * 100)).toBeCloseTo(1, 3)
  })

  it('hit-tests a placed clip: a click in a hole falls through', () => {
    const placed = clip({ source: { ...clip().source, region: pieces } })
    const m = pageToBoard(pieces, placed.placement, 90)
    expect(clipContains(pieces, placed.placement, applyAffine(m, { x: 10, y: 10 }), 90)).toBe(true)
    expect(clipContains(pieces, placed.placement, applyAffine(m, { x: 50, y: 50 }), 90)).toBe(false)
    expect(clipOutlines(pieces, placed.placement, 90)).toHaveLength(3)
  })
})

describe('outline checks (DB22, DB23)', () => {
  const issues = (region: BoardRegion, masks?: BoardMask[]) =>
    outlineIssues({ region, ...(masks && { masks }) }).map((issue) => [issue.code, issue.part])
  const loops = (...list: BoardLoop[]): BoardRegion => ({ kind: 'loops', loops: list })
  const outline = { kind: 'outline' }

  it('takes closed simple loops apart from each other, holes and islands, arcs and masks inside', () => {
    expect(issues(pieces)).toEqual([])
    expect(issues(box)).toEqual([])
    expect(
      issues(loops(square(0, 0, 100), circle({ x: 50, y: 50 }, 20), square(45, 45, 10)), [
        { id: 'm', loops: [square(5, 5, 10)] },
        { id: 'n', loops: [square(8, 8, 10)] },
      ]),
    ).toEqual([])
  })

  it('says why an outline is refused', () => {
    expect(issues(loops())).toEqual([['no-loops', outline]])
    expect(
      issues(
        loops([
          { x: 0, y: 0 },
          { x: 0.01, y: 0 },
          { x: 0, y: 0.01 },
        ]),
      ),
    ).toEqual([['loop-too-small', outline]])
    // Points on one line fold back over themselves.
    expect(
      issues(
        loops([
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: 0 },
        ]),
      ),
    ).toEqual([['loop-crosses-itself', outline]])
    const bowTie: BoardLoop = [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ]
    expect(issues(loops(bowTie))).toEqual([['loop-crosses-itself', outline]])
    expect(issues(loops(square(0, 0, 10), square(5, 5, 10)))).toEqual([['loops-cross', outline]])
    // Touching at a corner is refused too.
    expect(issues(loops(square(0, 0, 10), square(10, 10, 10)))).toEqual([['loops-cross', outline]])
    // An arc swelling into the next loop crosses it.
    expect(
      issues(
        loops(
          [
            { x: 0, y: 0, bulge: 1 },
            { x: 20, y: 0 },
            { x: 20, y: 20 },
            { x: 0, y: 20 },
          ],
          square(5, -15, 10),
        ),
      ),
    ).toEqual([['loops-cross', outline]])
  })

  it('refuses masks across the edge, in a hole, outside, crossing themselves, or ids twice', () => {
    const mask = (id: string, ...list: BoardLoop[]): BoardMask => ({ id, loops: list })
    const part = (maskId: string) => ({ kind: 'mask', maskId })
    expect(issues(pieces, [mask('across', square(90, 10, 20))])).toEqual([
      ['mask-outside', part('across')],
    ])
    expect(issues(pieces, [mask('hole', square(45, 45, 5))])).toEqual([
      ['mask-outside', part('hole')],
    ])
    expect(issues(pieces, [mask('out', square(120, 10, 5))])).toEqual([
      ['mask-outside', part('out')],
    ])
    expect(issues(pieces, [mask('self', square(5, 5, 10), square(8, 8, 10))])).toEqual([
      ['loops-cross', part('self')],
    ])
    expect(issues(pieces, [mask('m', square(5, 5, 5)), mask('m', square(20, 5, 5))])).toEqual([
      ['mask-ids', part('m')],
    ])
    const [first] = outlineIssues({ region: pieces, masks: [mask('x', square(90, 10, 20))] })
    expect(first.message).toBe(
      'A mask must lie inside the outline, not across its edge or in a hole.',
    )
  })
})

describe('withRegion keeps the page in place (DB24)', () => {
  const pagePoints = [
    { x: 0, y: 0 },
    { x: 123.4, y: 56.7 },
    { x: -40, y: 300 },
    { x: 250, y: 25 },
  ]
  const regions: BoardRegion[] = [
    pieces,
    { kind: 'loops', loops: [circle({ x: 400, y: 300 }, 60)] },
    { kind: 'polygon', points: square(-50, -50, 20) },
  ]

  it('maps page points to the same board points before and after, any turn, zoom and /Rotate', () => {
    for (const rotationDeg of [0, 30, 90, 211.5])
      for (const zoom of [0.25, 1, 3.7])
        for (const pageRotation of [0, 90, 180, 270])
          for (const region of regions) {
            const before = clip({ placement: { x: -120, y: 75, rotationDeg, zoom } })
            const after = withRegion(before, region, pageRotation)
            const a = pageToBoard(before.source.region, before.placement, pageRotation)
            const b = pageToBoard(after.source.region, after.placement, pageRotation)
            for (const p of pagePoints) {
              const pa = applyAffine(a, p)
              const pb = applyAffine(b, p)
              expect(pb.x).toBeCloseTo(pa.x, 9)
              expect(pb.y).toBeCloseTo(pa.y, 9)
            }
            expect(after.placement.rotationDeg).toBe(rotationDeg)
            expect(after.placement.zoom).toBe(zoom)
            expect(after.source.region).toEqual(region)
          }
  })

  it('withOutline sets the masks and outlineEdited; the input is not changed', () => {
    const before = clip({ masks: [{ id: 'old', loops: [square(110, 60, 5)] }] })
    const masks: BoardMask[] = [{ id: 'm', loops: [square(10, 10, 5)] }]
    const after = withOutline(before, { region: pieces, masks }, 90)
    expect(after).toMatchObject({ masks, outlineEdited: true, source: { region: pieces } })
    expect(before.outlineEdited).toBeUndefined()
    expect(before.source.region).toBe(box)
    expect(withOutline(before, { region: pieces }, 90).masks).toBeUndefined()
    expect(boardDocumentErrors(createBoardDocument({ name: 'B', items: [after] }))).toEqual([])
  })
})

describe('level-stack boards (LG-6)', () => {
  it('holds level-stack boards naming an area', () => {
    const stack = createBoardDocument({
      name: 'Core level stack',
      type: 'level-stack',
      subject: { kind: 'area', projectId: 'project-1', areaId: 'area-1', name: 'Core' },
      items: [
        clip({
          source: {
            documentId: 'pdf-1',
            pageId: 'p1',
            region: box,
            area: { areaId: 'area-1', levelId: 'level-4', discipline: 'structural' },
          },
        }),
      ],
    })
    expect(readBoardDocument(stack)).toMatchObject({ status: 'read' })
    const bad = structuredClone(stack)
    ;(bad.items[0] as BoardClip).source.area = { areaId: 'area-1' } as never
    expect(readBoardDocument(bad)).toMatchObject({ status: 'refused', code: 'invalid' })
  })
})
