/**
 * Board markups: since `boardSchemaVersion` 4 a board's own text, clouds, shapes and lines are
 * saved as PDF markups (`PdfMarkup`) on the board's one page (`BOARD_PAGE_ID`, board mm, Y up), in
 * `markup` items. They are drawn by the PDF's markup painter (`paintMarkups`), hit by `markupHit`,
 * measured by `markupBounds` and gripped by `markupGrips` / `markupGripEdit` directly, with no
 * translation.
 *
 * `src/board` holds the item's envelope only (`BoardMarkup`), because it may not import the PDF
 * model; `itemMarkup` and `markupItem` cross between the two, and `boardMarkupErrors` checks each
 * markup with the PDF's own validation (the board store runs it on every edit, `board-store.ts`).
 */
import type { BoardDocument } from '../../board/document'
import {
  BOARD_PAGE_ID,
  type BoardBox,
  type BoardItem,
  type BoardMarkup,
  type BoardMarkupItem,
  type BoardPoint,
} from '../../board/model'
import type { Affine2 } from '../../geometry/affine2'
import { translation } from '../../editor/actions/transform'
import { transformedMarkup } from '../commands/markups'
import { markupBounds, markupHit } from '../markups/geometry/hits'
import { paintMarkups } from '../markups/render/canvas-markups'
import { DEFAULT_MARKUP_LAYERS, DEFAULT_MARKUP_STATUSES, type PdfMarkup } from '../model/document'
import { DEFAULT_MARKUP_LAYER_ID, DEFAULT_MARKUP_STATUS_ID } from '../model/markup'
import { pdfMarkupErrors } from '../model/markup-validation'

export { BOARD_PAGE_ID }

/** Pick tolerance of board markups, CSS px. */
export const BOARD_MARKUP_PICK_PX = 5

/** The PDF markup a markup item holds (the same object: never change it). */
export const itemMarkup = (item: BoardMarkupItem): PdfMarkup => item.markup as unknown as PdfMarkup

/** `markup` as a board item (the same object). Its page must be `BOARD_PAGE_ID`. */
export const markupItem = (markup: PdfMarkup): BoardMarkupItem => ({
  kind: 'markup',
  id: markup.id,
  markup: markup as unknown as BoardMarkup,
})

export const isMarkupItem = (item: BoardItem): item is BoardMarkupItem => item.kind === 'markup'

/** The markup items of `items`, in drawing order. */
export const markupItemsOf = (items: readonly BoardItem[]): BoardMarkupItem[] =>
  items.filter(isMarkupItem)

/** The markups of `items`, in drawing order. */
export const boardMarkupsOf = (items: readonly BoardItem[]): PdfMarkup[] =>
  markupItemsOf(items).map(itemMarkup)

/** Whether `markup` holds text the person edits (text boxes and callouts). */
export const markupHasText = (markup: PdfMarkup): boolean =>
  markup.kind === 'text-box' || markup.kind === 'callout'

/** `item` moved by `delta` (board mm): its markup translated (`transformedMarkup`). */
export function markupItemMoved(item: BoardMarkupItem, delta: BoardPoint): BoardMarkupItem {
  return markupItem(transformedMarkup(itemMarkup(item), translation(delta)))
}

/** Everything a markup item draws, board mm. */
export function markupItemBounds(item: BoardMarkupItem): BoardBox {
  const box = markupBounds(itemMarkup(item))
  return { x: box.minX, y: box.minY, width: box.maxX - box.minX, height: box.maxY - box.minY }
}

/**
 * The topmost of `items` under `point` (board mm), or null. An unfilled shape is picked on its
 * outline only (a cloud around a clip leaves the clip pickable); text anywhere on its box.
 */
export function markupItemAt(
  items: readonly BoardMarkupItem[],
  point: BoardPoint,
  mmPerPixel: number,
): BoardMarkupItem | null {
  const tolerance = BOARD_MARKUP_PICK_PX * mmPerPixel
  for (let i = items.length - 1; i >= 0; i--) {
    const markup = itemMarkup(items[i])
    const hit = markupHit(markup, point, tolerance)
    if (hit && (hit.hit !== 'fill' || markup.style.fillColor || markupHasText(markup)))
      return items[i]
  }
  return null
}

/** Paints `items` with the PDF markup painter; `toDevice` maps board mm to the canvas. */
export function paintBoardMarkups(
  ctx: CanvasRenderingContext2D,
  items: readonly BoardMarkupItem[],
  toDevice: Affine2,
): void {
  if (!items.length) return
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  paintMarkups(ctx, items.map(itemMarkup), toDevice)
  ctx.restore()
}

const REFERENCES = {
  pageIds: new Set([BOARD_PAGE_ID]),
  statusIds: new Set(DEFAULT_MARKUP_STATUSES.map((status) => status.id)),
  layerIds: new Set(DEFAULT_MARKUP_LAYERS.map((layer) => layer.id)),
  measurementTypeKinds: new Map(),
}

/**
 * The errors of a board's markups by the PDF's own markup validation (`pdfMarkupErrors`), plus
 * the board's rules (BA1, Q3): the default layer, the `none` status, no group. Empty when valid.
 * The envelope (page, kind, ids) is checked by `boardDocumentErrors`.
 */
export function boardMarkupErrors(board: Pick<BoardDocument, 'items'>): string[] {
  const errors: string[] = []
  for (const item of board.items) {
    if (item.kind !== 'markup') continue
    const where = `Markup “${item.id}”`
    const markup = item.markup
    errors.push(...pdfMarkupErrors(markup, REFERENCES, where))
    if (markup.layerId !== DEFAULT_MARKUP_LAYER_ID)
      errors.push(`${where} is on a layer; a board has none.`)
    if (markup.statusId !== DEFAULT_MARKUP_STATUS_ID)
      errors.push(`${where} has a status; a board has none.`)
    if (markup.groupId !== undefined) errors.push(`${where} is grouped; a board has no groups.`)
  }
  return errors
}
