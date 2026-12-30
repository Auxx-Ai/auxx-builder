/**
 * The edit tools across the sheets of one stitched plan: the per-page transform through the grid,
 * the stitched members, the refusal with Stitch off, and a drag of a linked area across the seam.
 * Linked-item cutting itself: `commands/seam-items.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import {
  applyPoint,
  isMirror,
  isRigid,
  mirrorAcross,
  rotationAbout,
  scaleAbout,
  scaleOf,
  type Transform2D,
  translation,
  translationOf,
} from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import { propertySeeds } from '../../test-support/property-seeds'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addMarkupsMutation } from '../commands/markups'
import { SEAM_REFUSALS, seamCutMutation, seamRecutMutation } from '../commands/seam-items'
import { markupHistory, T0, T1, testRectangle } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureRegionGeometry } from '../model/measurement'
import type { SeamCell, SeamFrame } from '../takeoff/seam-cut'
import { markupDragDrop } from './drag'
import { MARKUP_MODIFY_REFUSALS, MARKUP_MOVE_TARGET, markupMembers } from './modify-target'
import { seamPageTransform } from './stitch-modify'

/** Mulberry32: the same seed, the same run. */
function randoms(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Random = () => number
const between = (random: Random, low: number, high: number) => low + (high - low) * random()

/** A similarity fit: page mm to grid mm by `ratio`, a turn and an offset. */
function fitCell(
  key: string,
  pageId: string,
  ratio: number,
  turn: number,
  at: Point2,
  polygon: Point2[] = [],
): SeamCell {
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  return {
    key,
    documentId: 'd',
    pageId,
    sheetNumber: pageId.toUpperCase(),
    polygon,
    holes: [],
    toGrid: (p) => ({
      x: ratio * (p.x * cos - p.y * sin) + at.x,
      y: ratio * (p.x * sin + p.y * cos) + at.y,
    }),
    toPage: (p) => {
      const dx = (p.x - at.x) / ratio
      const dy = (p.y - at.y) / ratio
      return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos }
    },
  }
}

const close = (a: Point2, b: Point2, tolerance: number) =>
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(tolerance)

describe('the per-page transform of a stitched edit', () => {
  /** A frame page A and a page P turned a quarter (a page rotation), a hair more, at twice the scale. */
  function frameOf(random: Random) {
    const a = fitCell('a', 'page-a', 96, between(random, -0.01, 0.01), {
      x: between(random, -500, 500),
      y: between(random, -500, 500),
    })
    const p = fitCell('p', 'page-p', 192, Math.PI / 2 + between(random, -3e-4, 3e-4), {
      x: 30_000 + between(random, -500, 500),
      y: between(random, -500, 500),
    })
    return { a, p, frame: { groupId: 'g', activeKey: 'a', cells: [a, p] } as SeamFrame }
  }

  const transforms = (random: Random): [string, Transform2D][] => {
    const pivot = { x: between(random, 0, 400), y: between(random, 0, 300) }
    return [
      ['translation', translation({ x: between(random, -50, 50), y: between(random, -50, 50) })],
      ['rotation', rotationAbout(pivot, between(random, -Math.PI, Math.PI))],
      ['scale', scaleAbout(pivot, between(random, 0.5, 3))],
      ['mirror', mirrorAcross(pivot, between(random, 0, Math.PI))],
    ]
  }

  for (const seed of propertySeeds())
    it(`moves a grid point to the same grid point from either page, and keeps its kind (seed ${seed})`, () => {
      const random = randoms(seed)
      const { a, p, frame } = frameOf(random)
      for (const [kind, transform] of transforms(random)) {
        const onP = seamPageTransform(frame, 'page-a', 'page-p', transform)!
        for (let k = 0; k < 4; k++) {
          const point = { x: between(random, 0, 400), y: between(random, 0, 300) }
          const grid = p.toGrid(point)
          const expected = a.toGrid(applyPoint(transform, a.toPage(grid)))
          // Grid mm at 1:96 to 1:192: a micrometre of paper is a tenth of a millimetre of grid.
          close(p.toGrid(applyPoint(onP, point)), expected, 1e-6 * 192)
        }
        if (kind === 'translation') expect(translationOf(onP)).not.toBeNull()
        if (kind === 'rotation') expect(isRigid(onP) && !isMirror(onP)).toBe(true)
        if (kind === 'scale') expect(scaleOf(onP)).toBeCloseTo(scaleOf(transform)!, 9)
        if (kind === 'mirror') expect(isRigid(onP) && isMirror(onP)).toBe(true)
      }
    })

  it('leaves the frame page its own transform, and has none for a page outside the plan', () => {
    const { frame } = frameOf(randoms(1))
    const move = translation({ x: 3, y: 4 })
    expect(seamPageTransform(frame, 'page-a', 'page-a', move)).toBe(move)
    expect(seamPageTransform(frame, 'page-a', 'elsewhere', move)).toBeNull()
  })
})

// page-1 is grid x 0 to 100 at its own x; page-2 is grid x 100 to 300 at x − 100.
const strip = (minX: number, maxX: number) => [
  { x: minX, y: 0 },
  { x: maxX, y: 0 },
  { x: maxX, y: 200 },
  { x: minX, y: 200 },
]
const left = fitCell('a', 'page-1', 1, 0, { x: 0, y: 0 }, strip(0, 100))
const right = fitCell('b', 'page-2', 1, 0, { x: 100, y: 0 }, strip(100, 300))
const frame: SeamFrame = { groupId: 'g', activeKey: 'a', cells: [left, right] }
/** A third sheet in the plan whose page is in another PDF of the set. */
const away = fitCell('c', 'page-x', 1, 0, { x: 300, y: 0 }, strip(300, 500))
const wider: SeamFrame = { ...frame, cells: [left, right, away] }

const counter = (prefix = 'id') => {
  let n = 0
  return () => `${prefix}-${++n}`
}

function scaled(): PdfHistory {
  const document: PdfDocument = structuredClone(markupHistory().document)
  for (const pageId of ['page-1', 'page-2'])
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio: pageId === 'page-1' ? 10 : 20,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('metric'),
        },
        () => `scale-${pageId}`,
      ),
    )
  return new PdfHistory(document)
}

const box = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

/** An area drawn on page-1 from grid x 60 to 160: two linked pieces. */
function linkedArea(): PdfHistory {
  const history = scaled()
  const markup = createMeasurementMarkup(
    history.document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: { loops: [box(60, 10, 160, 50)] },
      author: 'Ann',
      at: T0,
    } as never,
    () => 'drawn',
  ) as PdfMarkup
  runPdfCommand(history, seamCutMutation(addMarkupsMutation([markup]), frame, { newId: counter() }))
  return history
}

const linked = (document: PdfDocument) =>
  document.records.markups.filter((markup) => markup.kind === 'measure-area')

/** A piece's x extent in grid mm. */
function gridSpan(markup: PdfMarkup): [number, number] {
  const shift = markup.pageId === 'page-2' ? 100 : 0
  const xs = (markup.geometry as PdfMeasureRegionGeometry).loops[0].map((v) => v.x + shift)
  return [Math.min(...xs), Math.max(...xs)]
}

const stitched = (
  document: PdfDocument,
  ids: readonly string[],
  pageId = 'page-1',
  on = frame,
) => ({
  document,
  ids,
  stitch: { frame: on, pageId },
  commandOptions: { now: T0, newId: counter('new') },
})

describe('stitched members', () => {
  it('takes a selection over the plan’s sheets, by page, read in the frame page', () => {
    const history = linkedArea()
    const ids = linked(history.document).map((m) => m.id)
    const result = markupMembers(stitched(history.document, ids, 'page-2'), false)
    if ('refusal' in result) throw new Error(result.refusal)
    expect(result.members.pageId).toBe('page-2')
    expect(result.members.pages?.map((page) => page.pageId).sort()).toEqual(['page-1', 'page-2'])
  })

  it('refuses a page outside the plan, a locked piece, and a guide line off the frame page', () => {
    const history = linkedArea()
    const ids = linked(history.document).map((m) => m.id)
    const onlyLeft: SeamFrame = { ...frame, cells: [left] }
    expect(markupMembers(stitched(history.document, ids, 'page-1', onlyLeft), false)).toEqual({
      refusal: MARKUP_MODIFY_REFUSALS.onePage,
    })
    const locked = structuredClone(history.document)
    locked.records.markups.find((m) => m.pageId === 'page-2')!.locked = true
    expect(markupMembers(stitched(locked, ids), false)).toEqual({
      refusal: MARKUP_MODIFY_REFUSALS.locked,
    })
    // Copy may copy a locked piece.
    expect('members' in markupMembers(stitched(locked, ids), true)).toBe(true)
    const guided = structuredClone(history.document)
    guided.records.guideLines = [
      {
        id: 'guide',
        pageId: 'page-2',
        point: { x: 0, y: 20 },
        direction: 'horizontal',
        locked: false,
        name: null,
        color: null,
      },
    ]
    expect(markupMembers(stitched(guided, [...ids, 'guide']), false)).toEqual({
      refusal: MARKUP_MODIFY_REFUSALS.onePage,
    })
  })

  it('says, with Stitch off, that a linked takeoff continues on another sheet', () => {
    const history = linkedArea()
    const ids = linked(history.document).map((m) => m.id)
    expect(markupMembers({ document: history.document, ids }, false)).toEqual({
      refusal: MARKUP_MODIFY_REFUSALS.linkedItem,
    })
    // Unlinked markups on two pages keep the one-page refusal.
    const document = structuredClone(history.document)
    const other = { ...testRectangle('r2'), pageId: 'page-2' }
    document.records.markups.push(testRectangle('r1'), other)
    expect(markupMembers({ document, ids: ['r1', 'r2'] }, false)).toEqual({
      refusal: MARKUP_MODIFY_REFUSALS.onePage,
    })
  })
})

describe('a drag of a linked area across the seam', () => {
  it('moves both pieces in one step, cut again and still linked', () => {
    const history = linkedArea()
    const before = linked(history.document)
    const drop = markupDragDrop(
      stitched(
        history.document,
        before.map((m) => m.id),
      ),
      { x: 10, y: 5 },
      false,
    )
    if (!drop || 'error' in drop) throw new Error(drop ? drop.error : 'no drop')
    expect(runPdfCommand(history, drop.commit.mutation).status).toBe('committed')
    const after = linked(history.document)
    expect(after).toHaveLength(2)
    expect(new Set(after.map((m) => m.seamItemId))).toEqual(new Set([before[0].seamItemId]))
    const spans = after.map(gridSpan).sort((x, y) => x[0] - y[0])
    expect(spans[0][0]).toBeCloseTo(70, 6)
    expect(spans[1][1]).toBeCloseTo(170, 6)
    expect(drop.commit.selectIds).toEqual(expect.arrayContaining(after.map((m) => m.id)))
  })

  it('reads the delta in the pressed sheet’s mm', () => {
    const history = linkedArea()
    const ids = linked(history.document).map((m) => m.id)
    const drop = markupDragDrop(stitched(history.document, ids, 'page-2'), { x: -20, y: 0 }, false)
    if (!drop || 'error' in drop) throw new Error(drop ? drop.error : 'no drop')
    runPdfCommand(history, drop.commit.mutation)
    const spans = linked(history.document)
      .map(gridSpan)
      .sort((x, y) => x[0] - y[0])
    expect(spans[0][0]).toBeCloseTo(40, 6)
    expect(spans[1][1]).toBeCloseTo(140, 6)
  })

  it('drops the link of an item moved wholly onto one sheet', () => {
    const history = linkedArea()
    const ids = linked(history.document).map((m) => m.id)
    const drop = markupDragDrop(stitched(history.document, ids), { x: 60, y: 0 }, false)
    if (!drop || 'error' in drop) throw new Error(drop ? drop.error : 'no drop')
    runPdfCommand(history, drop.commit.mutation)
    const [only, ...rest] = linked(history.document)
    expect(rest).toEqual([])
    expect(only.pageId).toBe('page-2')
    expect(only.seamItemId).toBeUndefined()
    expect(drop.commit.selectIds).toContain(only.id)
  })

  it('copies the item as a new linked item, the original left as it was', () => {
    const history = linkedArea()
    const before = linked(history.document)
    const drop = markupDragDrop(
      stitched(
        history.document,
        before.map((m) => m.id),
      ),
      { x: 0, y: 80 },
      true,
    )
    if (!drop || 'error' in drop) throw new Error(drop ? drop.error : 'no drop')
    runPdfCommand(history, drop.commit.mutation)
    const copies = linked(history.document).filter((m) => !before.some((b) => b.id === m.id))
    expect(copies).toHaveLength(2)
    expect(copies[0].seamItemId).toBeTruthy()
    expect(copies[0].seamItemId).toBe(copies[1].seamItemId)
    expect(copies[0].seamItemId).not.toBe(before[0].seamItemId)
    expect(linked(history.document).filter((m) => m.seamItemId === before[0].seamItemId)).toEqual(
      before,
    )
    expect([...drop.commit.selectIds].sort()).toEqual(copies.map((m) => m.id).sort())
  })

  it('gives each row of an Array its own linked item', () => {
    const history = linkedArea()
    const ids = linked(history.document).map((m) => m.id)
    const context = stitched(history.document, ids)
    const members = MARKUP_MOVE_TARGET.members(context, 'array')
    if ('refusal' in members) throw new Error(members.refusal)
    const step = { x: 0, y: 60 }
    const { commit } = MARKUP_MOVE_TARGET.apply(context, members.members, {
      tool: 'array',
      delta: step,
      displacements: [step, { x: 0, y: 120 }],
    })
    runPdfCommand(history, commit.mutation)
    const items = new Set(linked(history.document).map((m) => m.seamItemId))
    expect(items.size).toBe(3)
    expect(linked(history.document)).toHaveLength(6)
  })

  it('refuses the whole edit when a piece cannot be saved on a sheet it reaches', () => {
    const history = linkedArea()
    const ids = linked(history.document).map((m) => m.id)
    const drop = markupDragDrop(
      stitched(history.document, ids, 'page-1', wider),
      { x: 200, y: 0 },
      false,
    )
    expect(drop).toEqual({ error: SEAM_REFUSALS.notHere(away.sheetNumber!) })
  })
})

/** An unlinked area on page-1 from x 10 to 60, saved as with Stitch off. */
function unlinkedArea(): PdfHistory {
  const history = scaled()
  const markup = createMeasurementMarkup(
    history.document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: { loops: [box(10, 10, 60, 50)] },
      author: 'Ann',
      at: T0,
    } as never,
    () => 'plain',
  ) as PdfMarkup
  runPdfCommand(history, addMarkupsMutation([markup]))
  return history
}

describe('an unlinked takeoff in a stitched edit (STS-2)', () => {
  it('is split when moved onto a seam, its pieces selected as the dry run said', () => {
    const history = unlinkedArea()
    const drop = markupDragDrop(stitched(history.document, ['plain']), { x: 80, y: 0 }, false)
    if (!drop || 'error' in drop) throw new Error(drop ? drop.error : 'no drop')
    // As the app runs it: inside the stitched tab's wrapper.
    const result = runPdfCommand(history, seamRecutMutation(drop.commit.mutation, frame))
    expect(result.status).toBe('committed')
    const after = linked(history.document)
    expect(after).toHaveLength(2)
    expect(after[0].seamItemId).toBeTruthy()
    expect(after[0].seamItemId).toBe(after[1].seamItemId)
    expect([...drop.commit.selectIds].sort()).toEqual(after.map((m) => m.id).sort())
  })

  it('is split when copied onto a seam, the copy’s pieces selected', () => {
    const history = unlinkedArea()
    const drop = markupDragDrop(stitched(history.document, ['plain']), { x: 80, y: 0 }, true)
    if (!drop || 'error' in drop) throw new Error(drop ? drop.error : 'no drop')
    runPdfCommand(history, drop.commit.mutation)
    const copies = linked(history.document).filter((m) => m.id !== 'plain')
    expect(copies).toHaveLength(2)
    expect(copies[0].seamItemId).toBe(copies[1].seamItemId)
    expect([...drop.commit.selectIds].sort()).toEqual(copies.map((m) => m.id).sort())
  })

  it('moves to the neighbour’s page when moved wholly onto its cell', () => {
    const history = unlinkedArea()
    const drop = markupDragDrop(stitched(history.document, ['plain']), { x: 100, y: 0 }, false)
    if (!drop || 'error' in drop) throw new Error(drop ? drop.error : 'no drop')
    runPdfCommand(history, drop.commit.mutation)
    const [only, ...rest] = linked(history.document)
    expect(rest).toEqual([])
    expect(only).toMatchObject({ id: 'plain', pageId: 'page-2' })
    expect(only.seamItemId).toBeUndefined()
    expect(gridSpan(only)).toEqual([110, 160])
  })

  it('refuses the edit when a sheet it reaches has no scale', () => {
    const history = unlinkedArea()
    const document = structuredClone(history.document)
    document.records.calibrations = document.records.calibrations.filter(
      (c) => c.pageId !== 'page-2',
    )
    const drop = markupDragDrop(stitched(document, ['plain']), { x: 80, y: 0 }, false)
    expect(drop).toEqual({ error: SEAM_REFUSALS.noScale('PAGE-2') })
  })
})

describe('a stitched edit inside the stitched tab’s wrapper', () => {
  it('cuts a linked item once: the wrapper does not cut again what the edit cut', () => {
    const history = linkedArea()
    const ids = linked(history.document).map((m) => m.id)
    const drop = markupDragDrop(stitched(history.document, ids), { x: 10, y: 5 }, false)
    if (!drop || 'error' in drop) throw new Error(drop ? drop.error : 'no drop')
    // The wrapper writes at T1, the edit at T0: a second cut would leave T1 on a piece.
    runPdfCommand(history, seamRecutMutation(drop.commit.mutation, frame, { now: T1 }))
    const after = linked(history.document)
    expect(after).toHaveLength(2)
    expect(after.map((m) => m.modifiedAt)).not.toContain(T1)
  })
})
