/**
 * Space on one item, Turn all and item mode: the item under a point, the marquee, the mode's
 * transitions and what a Space tap may turn.
 */
import { describe, expect, it } from 'vitest'
import { moveCountPointsMutation, turnWholeCountMutation } from '../commands/count-points'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { countItemsPreview } from '../edit/count-item-mode'
import { paperCountOutlines } from '../measure/count-outlines'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { deleteCountPointsMutation } from '../tools/measure/count/grips'
import { pageToStack, stackPages } from '../view/page-layout'
import {
  clickedCountItems,
  countItemAt,
  countItemEscape,
  countItemModeRefusal,
  countItemModeStays,
  countItemRing,
  countItemsInBox,
  countPicksStand,
  countItemUnder,
  countSpaceTurn,
  countResetValuesReason,
  countTurnAllReason,
  marqueedCountItems,
  type PdfCountMarkup,
} from './count-items'
import { markupsByPage } from './picking'

const FOOT = 304.8
let n = 0
const id = () => `cnt1-${++n}`

/** A 1′ × 2′ Rectangular condition and an 18″ Round one on a page at 1/4″ = 1′ (ratio 48). */
function setup() {
  const history = markupHistory()
  const types: Record<string, string> = {}
  for (const [name, values] of [
    ['rect', { countShape: 'rectangular', countWidthMm: FOOT, countLengthMm: 2 * FOOT }],
    ['round', { countShape: 'round', countDiameterMm: 1.5 * FOOT }],
    ['symbol', {}],
  ] as const)
    runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-count', name, folderId: null, values: { ...values } },
        { onAdded: (added) => (types[name] = added) },
      ),
    )
  const document: PdfDocument = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'quarter' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  const count = (type: string, points: { x: number; y: number }[]): PdfCountMarkup => {
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        typeId: types[type],
        geometry: { points },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as PdfCountMarkup
    document.records.markups.push(markup)
    // Drawing notes the outlines picking reads.
    paperCountOutlines(document, markup as PdfMeasurementMarkup, 3)
    return markup
  }
  return { document, count }
}

const stackOf = (document: PdfDocument) =>
  stackPages(
    document.pages.map((page, sourceIndex) => ({
      id: page.id,
      sourceIndex,
      widthMm: 216,
      heightMm: 279,
      rotation: 0 as const,
    })),
    0,
  )

describe('the item under a point', () => {
  it('is on the footprint anywhere, or on the symbol, and nothing off them', () => {
    const { count } = setup()
    const markup = count('rect', [
      { x: 20, y: 20 },
      { x: 60, y: 20 },
    ])
    // The footprint is about 6.35 by 12.7 mm: its far end is well beyond the 3 mm symbol.
    expect(countItemAt(markup, { x: 20, y: 25 })).toBe(0)
    expect(countItemAt(markup, { x: 60, y: 20 })).toBe(1)
    expect(countItemAt(markup, { x: 40, y: 20 })).toBeNull()
  })

  it('takes the nearest center where items overlap', () => {
    const { count } = setup()
    const markup = count('rect', [
      { x: 20, y: 20 },
      { x: 20, y: 24 },
    ])
    expect(countItemAt(markup, { x: 20, y: 23 })).toBe(1)
    expect(countItemAt(markup, { x: 20, y: 21 })).toBe(0)
  })

  it('reads a Symbol count by its symbol, within the tolerance', () => {
    const { count } = setup()
    const markup = count('symbol', [{ x: 20, y: 20 }])
    const half = countItemRing(markup, 0)[2].x - 20
    expect(countItemAt(markup, { x: 20 + half, y: 20 })).toBe(0)
    expect(countItemAt(markup, { x: 20 + half + 1, y: 20 })).toBeNull()
    expect(countItemAt(markup, { x: 20 + half + 1, y: 20 }, 2)).toBe(0)
  })

  it('asks the page as a click would: hidden, locked and other counts in item mode stay out', () => {
    const { document, count } = setup()
    const first = count('rect', [{ x: 20, y: 20 }])
    const second = count('round', [{ x: 60, y: 20 }])
    const stack = stackOf(document)
    const byPage = markupsByPage(document.records.markups)
    const slot = stack.byId.get('page-1')!
    const at = pageToStack(slot, { x: 20, y: 20 })
    expect(countItemUnder(stack, { byPage }, at, 0.2)).toEqual({ markupId: first.id, indexes: [0] })
    const off = pageToStack(slot, { x: 40, y: 20 })
    expect(countItemUnder(stack, { byPage }, off, 0.2)).toBeNull()
    expect(countItemUnder(stack, { byPage }, at, 0.2, second.id)).toBeNull()
    expect(
      countItemUnder(stack, { byPage, hiddenLayerIds: new Set([first.layerId]) }, at, 0.2),
    ).toBeNull()
    const locked = new Map([['page-1', [{ ...first, locked: true }]]])
    expect(countItemUnder(stack, { byPage: locked }, at, 0.2)).toBeNull()
  })
})

describe('a Space tap', () => {
  it('turns the picked items before the hovered one', () => {
    const { document, count } = setup()
    const markup = count('rect', [
      { x: 20, y: 20 },
      { x: 60, y: 20 },
    ])
    const picked = { markupId: markup.id, indexes: [0] }
    const hovered = { markupId: markup.id, indexes: [1] }
    expect(countSpaceTurn(document, picked, hovered)).toEqual({ kind: 'turn', target: picked })
    expect(countSpaceTurn(document, null, hovered)).toEqual({ kind: 'turn', target: hovered })
  })

  it('does nothing with nothing picked or hovered, whatever is selected', () => {
    const { document, count } = setup()
    const markup = count('rect', [{ x: 20, y: 20 }])
    expect(countSpaceTurn(document, null, null)).toEqual({ kind: 'none' })
    // Empty picks are no picks: never every point (CI1).
    const none = { markupId: markup.id, indexes: [] }
    expect(countSpaceTurn(document, none, none)).toEqual({ kind: 'none' })
  })

  it('says nothing on a hovered Round or Symbol item, and why on a picked one', () => {
    const { document, count } = setup()
    const round = count('round', [{ x: 20, y: 20 }])
    const symbol = count('symbol', [{ x: 60, y: 20 }])
    const target = (markupId: string) => ({ markupId, indexes: [0] })
    expect(countSpaceTurn(document, null, target(round.id))).toEqual({ kind: 'none' })
    expect(countSpaceTurn(document, null, target(symbol.id))).toEqual({ kind: 'none' })
    expect(countSpaceTurn(document, target(round.id), null).kind).toBe('refused')
  })

  it('drops picks the count no longer has', () => {
    const { document, count } = setup()
    const markup = count('rect', [{ x: 20, y: 20 }])
    const gone = { markupId: markup.id, indexes: [5] }
    const hovered = { markupId: markup.id, indexes: [0] }
    expect(countSpaceTurn(document, gone, hovered)).toEqual({ kind: 'turn', target: hovered })
  })
})

describe('Turn all', () => {
  it('is offered for one Rectangular count only', () => {
    const { document, count } = setup()
    const rect = count('rect', [{ x: 20, y: 20 }])
    const round = count('round', [{ x: 60, y: 20 }])
    expect(countTurnAllReason(document, [rect])).toBeNull()
    expect(countTurnAllReason(document, [round])).not.toBeNull()
    expect(countTurnAllReason(document, [rect, rect])).not.toBeNull()
    expect(countTurnAllReason(document, [])).not.toBeNull()
    expect(countTurnAllReason(null, [rect])).not.toBeNull()
  })

  it('turns every item in one undo step', () => {
    const { document, count } = setup()
    const rect = count('rect', [
      { x: 20, y: 20 },
      { x: 60, y: 20 },
    ])
    const history = new PdfHistory(document)
    const rotations = () =>
      (history.document.records.markups.find((m) => m.id === rect.id) as PdfCountMarkup).geometry
        .rotations
    expect(runPdfCommand(history, turnWholeCountMutation(rect.id, Math.PI / 2)).status).toBe(
      'committed',
    )
    expect(rotations()).toEqual([Math.PI / 2, Math.PI / 2])
    history.undo()
    expect(rotations()).toBeUndefined()
  })
})

describe('item mode', () => {
  const stays = (patch = {}) => ({
    presentationId: 'tab',
    selectedIds: ['m'],
    markup: { id: 'm', kind: 'measure-count', locked: false } as never,
    selectTool: true,
    ...patch,
  })
  const mode = { presentationId: 'tab', markupId: 'm' }

  it('opens on an unlocked count only', () => {
    const { count } = setup()
    const markup = count('rect', [{ x: 20, y: 20 }])
    expect(countItemModeRefusal(markup)).toBeNull()
    expect(countItemModeRefusal({ ...markup, locked: true })).toBe('The count is locked.')
    expect(countItemModeRefusal(undefined)).toBe('Select one count.')
  })

  it('lasts while its count is the one selected markup in the Select tool of its tab', () => {
    expect(countItemModeStays(mode, stays())).toBe(true)
    expect(countItemModeStays(mode, stays({ selectedIds: ['m', 'n'] }))).toBe(false)
    expect(countItemModeStays(mode, stays({ selectedIds: ['n'] }))).toBe(false)
    expect(countItemModeStays(mode, stays({ selectedIds: [] }))).toBe(false)
    expect(countItemModeStays(mode, stays({ presentationId: 'other' }))).toBe(false)
    expect(countItemModeStays(mode, stays({ selectTool: false }))).toBe(false)
    expect(countItemModeStays(mode, stays({ markup: undefined }))).toBe(false)
  })

  it('clicks pick one, Shift toggles, empty paper clears', () => {
    expect(clickedCountItems([1, 2], 3, false)).toEqual([3])
    expect(clickedCountItems([1, 2], 3, true)).toEqual([1, 2, 3])
    expect(clickedCountItems([1, 2], 2, true)).toEqual([1])
    expect(clickedCountItems([1, 2], null, false)).toEqual([])
    expect(clickedCountItems([1, 2], null, true)).toEqual([1, 2])
  })

  it('a marquee picks the items whose centers it holds, Shift adds them', () => {
    const { count } = setup()
    const markup = count('rect', [
      { x: 20, y: 20 },
      { x: 60, y: 20 },
      { x: 100, y: 20 },
    ])
    // A box over the first footprint's end but not its center takes nothing of it.
    expect(countItemsInBox(markup, { minX: 15, maxX: 25, minY: 22, maxY: 30 })).toEqual([])
    expect(countItemsInBox(markup, { minX: 50, maxX: 110, minY: 10, maxY: 30 })).toEqual([1, 2])
    expect(marqueedCountItems([0, 1], [1, 2], false)).toEqual([1, 2])
    expect(marqueedCountItems([0, 1], [1, 2], true)).toEqual([0, 1, 2])
  })

  it('Esc clears the picks, then leaves', () => {
    expect(countItemEscape([1])).toBe('clear')
    expect(countItemEscape([])).toBe('leave')
  })

  it('a drag moves every picked item in one undo step, keeping the others', () => {
    const { document, count } = setup()
    const markup = count('rect', [
      { x: 20, y: 20 },
      { x: 60, y: 20 },
      { x: 100, y: 20 },
    ])
    const history = new PdfHistory(document)
    const points = () =>
      (history.document.records.markups.find((m) => m.id === markup.id) as PdfCountMarkup).geometry
        .points
    const target = { markupId: markup.id, indexes: [0, 2] }
    const delta = { x: 5, y: -5 }
    expect(countItemsPreview(markup, target.indexes, delta).geometry.points).toEqual([
      { x: 25, y: 15 },
      { x: 105, y: 15 },
    ])
    expect(runPdfCommand(history, moveCountPointsMutation(target, delta)).status).toBe('committed')
    expect(points()).toEqual([
      { x: 25, y: 15 },
      { x: 60, y: 20 },
      { x: 105, y: 15 },
    ])
    history.undo()
    expect(points()[0]).toEqual({ x: 20, y: 20 })
  })

  it('Delete removes the picked items', () => {
    const { document, count } = setup()
    const markup = count('rect', [
      { x: 20, y: 20 },
      { x: 60, y: 20 },
    ])
    const history = new PdfHistory(document)
    runPdfCommand(history, deleteCountPointsMutation({ markupId: markup.id, indexes: [0] }))
    const left = history.document.records.markups.find((m) => m.id === markup.id) as PdfCountMarkup
    expect(left.geometry.points).toEqual([{ x: 60, y: 20 }])
  })

  it('refuses to move the items of a locked count', () => {
    const { document, count } = setup()
    const markup = count('rect', [{ x: 20, y: 20 }])
    markup.locked = true
    const history = new PdfHistory(document)
    const move = moveCountPointsMutation({ markupId: markup.id, indexes: [0] }, { x: 1, y: 1 })
    expect(runPdfCommand(history, move).status).toBe('rejected')
  })
})

describe('Reset values (pdf-count-items.md, "Item mode")', () => {
  const count = (groups: boolean) =>
    ({
      kind: 'measure-count',
      geometry: {
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        ...(groups
          ? {
              itemGroupIds: ['', 'g'],
              itemGroups: [{ id: 'g', quantities: { heightMm: 1 } }],
            }
          : {}),
      },
    }) as PdfMarkup

  it('is offered on picks of one count that hold values', () => {
    expect(countResetValuesReason([count(true)], [1])).toBeNull()
    expect(countResetValuesReason([count(true)], [0, 1])).toBeNull()
  })

  it('is refused without picks, on picks that hold none, and on anything else', () => {
    expect(countResetValuesReason([count(true)], [])).not.toBeNull()
    expect(countResetValuesReason([count(true)], null)).not.toBeNull()
    expect(countResetValuesReason([count(true)], [0])).not.toBeNull()
    expect(countResetValuesReason([count(false)], [1])).not.toBeNull()
    expect(countResetValuesReason([count(true), count(true)], [1])).not.toBeNull()
    expect(countResetValuesReason([], [1])).not.toBeNull()
  })
})

describe('countPicksStand', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 0 },
  ]
  it('stands while only the picks move: their own command', () => {
    const moved = [points[0], { x: 15, y: 5 }, points[2]]
    expect(countPicksStand(points, points, [1])).toBe(true)
    expect(countPicksStand(points, moved, [1])).toBe(true)
  })
  it('ends when items come or go, or one left unpicked moved: an undo', () => {
    expect(countPicksStand(points, points.slice(1), [1])).toBe(false)
    expect(countPicksStand(points.slice(1), points, [1])).toBe(false)
    expect(countPicksStand(points, [{ x: 1, y: 1 }, points[1], points[2]], [1])).toBe(false)
  })
})
