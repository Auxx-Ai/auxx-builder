/**
 * The items of a count on the page: which item lies under a point, which items a marquee holds,
 * what a Space tap turns, and how item mode opens, picks and ends. Pure; page mm unless named
 * otherwise. No saved data: an item is a point of the count, by index, and the picks are the app's
 * `countPoints`, the same state the center grips and the Markups List write.
 *
 * - **An item's shape** is what picking sees of the count (`measurementHitDrawing`): its footprint
 *   as last drawn (`registeredCountOutlines`), and never less than the symbol's box.
 * - **Space** (CI1, CI3, CI5): the picked items, else the item under the cursor, else nothing. A
 *   hover on a count that does not turn says nothing; a pick on one says why.
 * - **Item mode** (CI6) is a state of the Select tool, not a tool: it lasts while its count is the
 *   one selected markup, unlocked, in its tab, with no tool or modify tool running
 *   (`countItemModeStays`). The page view picks only that count there (`pickOnlyMarkupId`), and
 *   `edit/count-item-mode.tsx` draws the picks and drags them.
 */
import type { PdfBox, PdfPoint } from '../../integrations/pdf'
import { pointInPolygon, type Point2 } from '../../geometry/vec2'
import { countTurnRefusal, type PdfCountPointTarget } from '../commands/count-points'
import { MARKUP_GEOMETRY } from '../markups/geometry/policy'
import { outlineRing, registeredCountOutlines } from '../measure/count-outlines'
import { countItemGroupOf } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { MEASUREMENT_SYSTEM_DEFAULTS } from '../model/measurement-type'
import { type PageStack, stackToPageMm } from '../view/page-layout'
import { markupCandidatesAt, type PickableMarkups } from './picking'

export type PdfCountMarkup = Extract<PdfMarkup, { kind: 'measure-count' }>

/** The count open in item mode (CI6), and the tab it opened in; not saved. */
export interface PdfCountItemMode {
  presentationId: string
  markupId: string
}

/** What a Space tap does. */
export type PdfCountSpaceTurn =
  | { kind: 'turn'; target: PdfCountPointTarget }
  | { kind: 'refused'; message: string }
  | { kind: 'none' }

/** The symbol's half size on the paper, as picking reads it (`measurementHitDrawing`), mm. */
function symbolHalfMm(markup: PdfCountMarkup): number {
  const size =
    registeredCountOutlines(markup)?.symbolSizeMm ??
    markup.overrides.countSizeMm ??
    MEASUREMENT_SYSTEM_DEFAULTS.countSizeMm
  return size / 2
}

/** Item `index`'s footprint as a closed ring, else (no footprint drawn) its symbol's box. */
export function countItemRing(markup: PdfCountMarkup, index: number): Point2[] {
  const outline = registeredCountOutlines(markup)?.outlines[index]
  if (outline) return outlineRing(outline)
  const p = markup.geometry.points[index]
  const half = symbolHalfMm(markup)
  return [
    { x: p.x - half, y: p.y - half },
    { x: p.x + half, y: p.y - half },
    { x: p.x + half, y: p.y + half },
    { x: p.x - half, y: p.y + half },
  ]
}

/**
 * The item of `markup` under `point`: on its footprint or within `toleranceMm` of its symbol's box.
 * Where items overlap, the one whose center is nearest. Null off every item.
 */
export function countItemAt(
  markup: PdfCountMarkup,
  point: PdfPoint,
  toleranceMm = 0,
): number | null {
  const noted = registeredCountOutlines(markup)
  const reach = symbolHalfMm(markup) + toleranceMm
  let found: number | null = null
  let nearest = Number.POSITIVE_INFINITY
  markup.geometry.points.forEach((center, index) => {
    const onSymbol = Math.abs(point.x - center.x) <= reach && Math.abs(point.y - center.y) <= reach
    const outline = noted?.outlines[index]
    if (!onSymbol && !(outline && pointInPolygon(point, outlineRing(outline)))) return
    const distance = Math.hypot(point.x - center.x, point.y - center.y)
    if (distance < nearest) {
      nearest = distance
      found = index
    }
  })
  return found
}

/** `countItemAt` for a stack mm point, at the pick tolerance; null off the count's page. */
export function countItemAtStack(
  markup: PdfCountMarkup,
  stack: PageStack,
  point: PdfPoint,
  mmPerPixel: number,
): number | null {
  const slot = stack.byId.get(markup.pageId)
  if (!slot) return null
  return countItemAt(
    markup,
    stackToPageMm(slot, point),
    MARKUP_GEOMETRY.pickTolerancePx * mmPerPixel,
  )
}

/** The items whose centers `box` (page mm) holds: a marquee picks by center (CI6). */
export function countItemsInBox(markup: PdfCountMarkup, box: PdfBox): number[] {
  return markup.geometry.points.flatMap((p, index) =>
    p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY ? [index] : [],
  )
}

/**
 * The count item under a stack mm point, as the Select tool's picks see the page (hidden layers and
 * skipped groups pass through), for a Space tap with no selection. A count under another markup
 * still answers: columns usually stand inside a room's area. A locked count answers nothing. With
 * `onlyMarkupId` (item mode) only that count is asked.
 */
export function countItemUnder(
  stack: PageStack,
  pickable: PickableMarkups,
  point: PdfPoint,
  mmPerPixel: number,
  onlyMarkupId?: string | null,
): PdfCountPointTarget | null {
  for (const candidate of markupCandidatesAt(stack, pickable, point, mmPerPixel)) {
    if (candidate.cycleOnly || (onlyMarkupId && candidate.itemId !== onlyMarkupId)) continue
    const markup = pickable.byPage.get(candidate.pageId)?.find((m) => m.id === candidate.itemId)
    if (markup?.kind !== 'measure-count' || markup.locked) continue
    const index = countItemAtStack(markup, stack, point, mmPerPixel)
    if (index !== null) return { markupId: markup.id, indexes: [index] }
  }
  return null
}

/** The target's items the count still has; picks can outlast an undo that took their points. */
function liveTarget(
  document: PdfDocument,
  target: PdfCountPointTarget | null,
): { markup: PdfMarkup; target: PdfCountPointTarget } | null {
  if (!target) return null
  const markup = document.records.markups.find((m) => m.id === target.markupId)
  if (markup?.kind !== 'measure-count') return null
  const count = markup.geometry.points.length
  const indexes = target.indexes.filter((index) => index >= 0 && index < count)
  return indexes.length ? { markup, target: { markupId: markup.id, indexes } } : null
}

/**
 * Whether picks at `indexes`, made on the points `held`, still name the same items among `now`.
 * Picks are positions: an undo or anything else that adds, drops or rewrites items leaves them on
 * others. Only the picks' own command moves just the picks, so an item left unpicked that moved, or
 * another length, ends them. Values never shift a position, so what items hold is not compared.
 */
export function countPicksStand(
  held: readonly Point2[],
  now: readonly Point2[],
  indexes: readonly number[],
): boolean {
  if (held === now) return true
  if (held.length !== now.length) return false
  const picked = new Set(indexes)
  return held.every(
    (point, index) => picked.has(index) || (point.x === now[index].x && point.y === now[index].y),
  )
}

/**
 * What a Space tap does (CI1, CI3, CI5): the picked items turn, else the hovered item, else nothing
 * happens. A pick on a count that does not turn is refused with a reason, a hover on one is silent.
 * Never a whole count: a target always names its items.
 */
export function countSpaceTurn(
  document: PdfDocument,
  picked: PdfCountPointTarget | null,
  hovered: PdfCountPointTarget | null,
): PdfCountSpaceTurn {
  const live = liveTarget(document, picked)
  if (live) {
    const message = countTurnRefusal(document, live.markup)
    return message ? { kind: 'refused', message } : { kind: 'turn', target: live.target }
  }
  const over = liveTarget(document, hovered)
  if (!over || countTurnRefusal(document, over.markup)) return { kind: 'none' }
  return { kind: 'turn', target: over.target }
}

/** Why Turn all (CI4) is not offered for the selection, or null: one Rectangular count. */
export function countTurnAllReason(
  document: PdfDocument | null | undefined,
  selected: readonly PdfMarkup[],
): string | null {
  const [markup, ...others] = selected
  if (!document || !markup || others.length || markup.kind !== 'measure-count')
    return 'Select one Rectangular count.'
  return countTurnRefusal(document, markup)
}

/**
 * Why Reset values is not offered for the selection, or null: picked items of one count, some with
 * values of their own.
 */
export function countResetValuesReason(
  selected: readonly PdfMarkup[],
  picks: readonly number[] | null | undefined,
): string | null {
  const [markup, ...others] = selected
  if (!markup || others.length || markup.kind !== 'measure-count' || !picks?.length)
    return 'Pick items of one count.'
  return picks.some((index) => countItemGroupOf(markup.geometry, index))
    ? null
    : 'The picked items hold no values of their own.'
}

/** Why item mode does not open on `markup` (Edit sketch on a count, CI6), or null. */
export const countItemModeRefusal = (markup: PdfMarkup | undefined): string | null =>
  markup?.kind !== 'measure-count'
    ? 'Select one count.'
    : markup.locked
      ? 'The count is locked.'
      : null

/** Whether item mode goes on: `mode` still fits what the app shows now. */
export function countItemModeStays(
  mode: PdfCountItemMode,
  now: {
    presentationId: string | null
    selectedIds: readonly string[]
    markup: PdfMarkup | undefined
    /** The Select tool, with no hosted or modify tool running. */
    selectTool: boolean
  },
): boolean {
  return (
    now.selectTool &&
    now.presentationId === mode.presentationId &&
    now.selectedIds.length === 1 &&
    now.selectedIds[0] === mode.markupId &&
    countItemModeRefusal(now.markup) === null
  )
}

/** The picks after a click on item `index` (null: empty paper); Shift adds or removes (CI6). */
export function clickedCountItems(
  picked: readonly number[],
  index: number | null,
  shift: boolean,
): number[] {
  if (!shift) return index === null ? [] : [index]
  if (index === null) return [...picked]
  return picked.includes(index) ? picked.filter((i) => i !== index) : [...picked, index]
}

/** The picks after a marquee over `inside`; Shift adds them to the picks (CI6). */
export function marqueedCountItems(
  picked: readonly number[],
  inside: readonly number[],
  shift: boolean,
): number[] {
  return shift ? [...new Set([...picked, ...inside])] : [...inside]
}

/** What Esc does in item mode (CI6): it clears the picks, then leaves. */
export const countItemEscape = (picked: readonly number[]): 'clear' | 'leave' =>
  picked.length ? 'clear' : 'leave'
