/**
 * The board's edits: pure mutations for `BoardStore.run`, each one undo step. Placement maths is in
 * `src/board/geometry.ts`.
 */
import type { BoardDocument } from '../../board/document'
import { itemReferences } from '../../board/document'
import { movedPlacement } from '../../board/geometry'
import {
  type BoardClip,
  type BoardClipSource,
  type BoardConnector,
  type BoardItem,
  boardItemLocked,
  type BoardLineStyle,
  type BoardMarkupItem,
  type BoardMask,
  type BoardPlacement,
  type BoardPoint,
  type BoardRegion,
  type BoardRouting,
  type BoardStrip,
  type BoardSubject,
  type BoardType,
} from '../../board/model'
import { type BoardOutlineIssue, outlineIssues, withOutline } from '../../board/outline'
import { stripWithHeight } from '../../board/strips'
import type { HistoryMutation } from '../../shell/history/document-history'
import { itemMarkup, markupItem, markupItemMoved } from './markups'

/** A clip to add: where its content comes from and where it lands (zoom 1 unless given). */
export interface BoardClipDraft {
  source: BoardClipSource
  name?: string
  at: BoardPoint
  zoom?: number
  rotationDeg?: number
}

/** Clips spaced along a row from the draft's point when several land at once, board mm. */
export const BOARD_DROP_SPACING_MM = 20

/** A new clip of `draft` (markups shown, DB5), with a new id unless `id` is given. */
export function clipOf(draft: BoardClipDraft, id: string = crypto.randomUUID()): BoardClip {
  const placement: BoardPlacement = {
    x: draft.at.x,
    y: draft.at.y,
    rotationDeg: draft.rotationDeg ?? 0,
    zoom: draft.zoom ?? 1,
  }
  return {
    kind: 'clip',
    id,
    ...(draft.name?.trim() ? { name: draft.name.trim() } : {}),
    source: structuredClone(draft.source),
    placement,
    showMarkups: true,
  }
}

/** Adds `clips` on top of the board. */
export const addItems =
  (items: readonly BoardItem[]): HistoryMutation<BoardDocument> =>
  (board) => {
    board.items.push(...structuredClone([...items]))
  }

/**
 * Moves the items of `ids` (clips, strips, frames, markups) by `delta`, board mm. A connector's
 * bends move with it when it is moved itself or when both its ends move.
 */
export const moveItems =
  (ids: readonly string[], delta: BoardPoint): HistoryMutation<BoardDocument> =>
  (board) => {
    const moving = new Set(ids)
    const movable = new Set(
      board.items
        .filter((item) => moving.has(item.id) && !boardItemLocked(item))
        .map((item) => item.id),
    )
    for (const item of board.items)
      if (item.kind === 'connector' && movable.has(item.from.itemId) && movable.has(item.to.itemId))
        moving.add(item.id)
    board.items = board.items.map((item) => {
      if (!moving.has(item.id) || boardItemLocked(item)) return item
      if (item.kind === 'clip' || item.kind === 'strip')
        return { ...item, placement: movedPlacement(item.placement, delta) }
      if (item.kind === 'frame')
        return {
          ...item,
          placement: {
            ...item.placement,
            x: item.placement.x + delta.x,
            y: item.placement.y + delta.y,
          },
        }
      if (item.kind === 'markup') return markupItemMoved(item, delta)
      if (item.kind === 'connector')
        return {
          ...item,
          bends: item.bends.map((point) => ({ x: point.x + delta.x, y: point.y + delta.y })),
        }
      return item
    })
  }

/** The clip `id` placed at `placement` (a grip's turn or zoom). */
export const placeClip =
  (id: string, placement: BoardPlacement): HistoryMutation<BoardDocument> =>
  (board) => {
    board.items = board.items.map((item) =>
      item.id === id && item.kind === 'clip' && !item.locked
        ? { ...item, placement: { ...placement } }
        : item,
    )
  }

/** The clips of `ids` with their source page's markups shown or not (DB5). */
export const showClipMarkups =
  (ids: readonly string[], shown: boolean): HistoryMutation<BoardDocument> =>
  (board) => {
    const set = new Set(ids)
    board.items = board.items.map((item) =>
      set.has(item.id) && item.kind === 'clip' ? { ...item, showMarkups: shown } : item,
    )
  }

/**
 * The items of `ids` removed, with what names them: connectors anchored to them and strips on a
 * removed clip (and what names those).
 */
export const deleteItems =
  (ids: readonly string[]): HistoryMutation<BoardDocument> =>
  (board) => {
    const removed = new Set(ids)
    // Whatever names a removed item goes too, until nothing more does.
    for (let changed = true; changed; ) {
      changed = false
      for (const item of board.items)
        if (!removed.has(item.id) && itemReferences(item).some((id) => removed.has(id))) {
          removed.add(item.id)
          changed = true
        }
    }
    board.items = board.items.filter((item) => !removed.has(item.id))
  }

/** The items of `ids` that a Delete removes (locked ones stay). */
export const deletableIds = (board: BoardDocument, ids: readonly string[]): string[] => {
  const set = new Set(ids)
  return board.items
    .filter((item) => set.has(item.id) && !boardItemLocked(item))
    .map((item) => item.id)
}

/**
 * The markups of `annotations` written over the board's markups of the same id (a grip edit, a
 * text, a style; DB13), their `modifiedAt` stamped. Locked markups and ids that are gone stay as
 * they are.
 */
export const replaceAnnotations =
  (annotations: readonly BoardMarkupItem[], now = new Date()): HistoryMutation<BoardDocument> =>
  (board) => {
    const byId = new Map(annotations.map((annotation) => [annotation.id, annotation]))
    board.items = board.items.map((item) => {
      const next = byId.get(item.id)
      if (!next || item.kind !== 'markup' || item.markup.locked) return item
      return markupItem({ ...structuredClone(itemMarkup(next)), modifiedAt: now.toISOString() })
    })
  }

/** The board renamed (the tab's title). */
export const renameBoard =
  (name: string): HistoryMutation<BoardDocument> =>
  (board) => {
    board.name = name.trim()
  }

/** Draft clips spread along a row from `at`, each `widths[i]` wide (board mm), centred on `at`. */
export function rowOfDrafts<T extends { at: BoardPoint }>(
  drafts: readonly T[],
  widths: readonly number[],
): T[] {
  if (drafts.length < 2) return [...drafts]
  const total =
    widths.reduce((sum, width) => sum + width, 0) + BOARD_DROP_SPACING_MM * (drafts.length - 1)
  let x = drafts[0].at.x - total / 2
  return drafts.map((draft, index) => {
    const width = widths[index] ?? 0
    const placed = { ...draft, at: { x: x + width / 2, y: draft.at.y } }
    x += width + BOARD_DROP_SPACING_MM
    return placed
  })
}

// Connectors ----------------------------------------------------------------

/** What a connector edit changes; `style: null` and `label: null` go back to the board's. */
export interface BoardConnectorPatch {
  routing?: BoardRouting
  /** Parts of the style; the rest kept (from the board's style when it had none). */
  style?: Partial<BoardLineStyle> | null
  label?: string | null
}

/** The connectors of `ids` changed by `patch` (routing, style, label). */
export const editConnectors =
  (ids: readonly string[], patch: BoardConnectorPatch): HistoryMutation<BoardDocument> =>
  (board) => {
    const set = new Set(ids)
    board.items = board.items.map((item) => {
      if (item.kind !== 'connector' || !set.has(item.id)) return item
      const next: BoardConnector = { ...item }
      if (patch.routing) next.routing = patch.routing
      if (patch.style === null) delete next.style
      else if (patch.style)
        next.style = cleanStyle({
          ...(item.style ?? board.settings.connectorStyle),
          ...patch.style,
        })
      if (patch.label === null || (patch.label !== undefined && !patch.label.trim()))
        delete next.label
      else if (patch.label !== undefined) next.label = patch.label.trim()
      return next
    })
  }

/** A style without absent optional parts (the saved shape is strict about `undefined`). */
function cleanStyle(style: BoardLineStyle): BoardLineStyle {
  const out = { ...style }
  for (const key of Object.keys(out) as (keyof BoardLineStyle)[])
    if (out[key] === undefined) delete out[key]
  return out
}

/** The bends of connector `id` (a bend dragged, added or removed; Reset bends: none). */
export const setConnectorBends =
  (id: string, bends: readonly BoardPoint[]): HistoryMutation<BoardDocument> =>
  (board) => {
    board.items = board.items.map((item) =>
      item.id === id && item.kind === 'connector'
        ? { ...item, bends: bends.map((point) => ({ x: point.x, y: point.y })) }
        : item,
    )
  }

/** The board's connector style (DB9): connectors without their own draw in it. */
export const setBoardConnectorStyle =
  (style: BoardLineStyle): HistoryMutation<BoardDocument> =>
  (board) => {
    board.settings = { ...board.settings, connectorStyle: cleanStyle({ ...style }) }
  }

// Board type and subject, perimeter strips -------------------------------

/** The board's type (DB15: a starting recipe; changing it changes nothing on the board). */
export const setBoardType =
  (type: BoardType): HistoryMutation<BoardDocument> =>
  (board) => {
    board.type = type
  }

/** The board's subject, or none. */
export const setBoardSubject =
  (subject: BoardSubject | null): HistoryMutation<BoardDocument> =>
  (board) => {
    if (subject) board.subject = structuredClone(subject)
    else delete board.subject
  }

/** Strip `id`'s band height (DB16), its edge connectors kept on its top side. */
export const setStripHeight =
  (id: string, heightMm: number): HistoryMutation<BoardDocument> =>
  (board) => {
    board.items = stripWithHeight(board.items, id, heightMm)
  }

// Rename and Lock ----------------------------------------------------------------

/** The kinds that save a lock (a clip's `locked`, a markup's own `locked` flag). */
export const lockableItem = (item: BoardItem): item is BoardClip | BoardMarkupItem =>
  item.kind === 'clip' || item.kind === 'markup'

/** The clips and markups of `ids` locked or unlocked; other kinds have no lock and stay. */
export const setItemsLocked =
  (ids: readonly string[], locked: boolean): HistoryMutation<BoardDocument> =>
  (board) => {
    const set = new Set(ids)
    board.items = board.items.map((item) => {
      if (!set.has(item.id) || !lockableItem(item) || boardItemLocked(item) === locked) return item
      if (item.kind === 'markup') return markupItem({ ...itemMarkup(item), locked })
      if (locked) return { ...item, locked: true }
      const { locked: _locked, ...rest } = item
      return rest as typeof item
    })
  }

/** The kinds that save a name (`name` on clips and strips). */
export const nameableItem = (item: BoardItem): item is BoardClip | BoardStrip =>
  item.kind === 'clip' || item.kind === 'strip'

/**
 * Item `id` (a clip or a strip) named `name`; blank goes back to the fallback (a clip's view title
 * or page label). A locked clip keeps its name.
 */
export const renameItem =
  (id: string, name: string): HistoryMutation<BoardDocument> =>
  (board) => {
    const trimmed = name.trim()
    board.items = board.items.map((item) => {
      if (item.id !== id || !nameableItem(item) || boardItemLocked(item)) return item
      if (trimmed) return { ...item, name: trimmed }
      const { name: _name, ...rest } = item
      return rest as typeof item
    })
  }

/** A clip's edited outline (DB22, DB23): its region (`loops` from Edit sketch) and masks. */
export interface BoardClipOutline {
  region: BoardRegion
  masks?: readonly BoardMask[]
}

/** Why `outline` cannot be put on clip `clipId` of `board`: the clip, its lock, the checks. */
export function clipOutlineRefusal(
  board: Pick<BoardDocument, 'items'>,
  clipId: string,
  outline: BoardClipOutline,
): { message: string; issues: BoardOutlineIssue[] } | null {
  const clip = board.items.find((item) => item.id === clipId)
  if (!clip || clip.kind !== 'clip')
    return { message: 'The clip is no longer on the board.', issues: [] }
  if (clip.locked) return { message: 'The clip is locked. Unlock it first.', issues: [] }
  const issues = outlineIssues(outline)
  return issues.length ? { message: issues[0].message, issues } : null
}

/**
 * The outline of clip `clipId` edited by hand (DB21 to DB24, DB26), one undo step: the new region
 * with the placement recomputed so the page stays put on the board (`withOutline`), its masks, and
 * `outlineEdited`. Connectors stay on their page points. Check `clipOutlineRefusal` first; a
 * missing or locked clip is left as it is. `pageRotationCw` is the clip's page `/Rotate`.
 */
export const editClipOutline =
  (
    clipId: string,
    outline: BoardClipOutline,
    pageRotationCw: number,
  ): HistoryMutation<BoardDocument> =>
  (board) => {
    board.items = board.items.map((item) =>
      item.kind === 'clip' && item.id === clipId && !item.locked
        ? withOutline(item, outline, pageRotationCw)
        : item,
    )
  }
