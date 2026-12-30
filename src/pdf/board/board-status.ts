/**
 * What a board tab's status bar says: the board's item counts ("4 clips · 3 connectors · 6
 * markups") or the selection's ("2 selected"), and its save state's words (shown in a fixed-width
 * item, so "Saving…" never shifts the bar).
 */
import type { BoardItem, BoardItemKind } from '../../board/model'
import type { SaveStatus } from '../../persistence/save-status'

/** How many items of each kind a board (or a selection) has. */
export type BoardItemCounts = Record<BoardItemKind, number>

/** A board tab's status as its status bar shows it (BW5): the counts, the selection's, the save state. */
export interface BoardStatus {
  counts: BoardItemCounts
  /** Items selected in the board tab. */
  selected: number
  save: SaveStatus
}

export function boardItemCounts(items: readonly BoardItem[]): BoardItemCounts {
  const counts: BoardItemCounts = { clip: 0, connector: 0, markup: 0, strip: 0, frame: 0 }
  for (const item of items) counts[item.kind]++
  return counts
}

/**
 * The names of each kind, as a title (one) and in a count (many): "Clip", "clips". In the order
 * the Inspector lists the kinds.
 */
export const BOARD_KIND_NAMES: Readonly<Record<BoardItemKind, readonly [string, string]>> = {
  clip: ['Clip', 'clips'],
  connector: ['Connector', 'connectors'],
  strip: ['Perimeter strip', 'perimeter strips'],
  markup: ['Annotation', 'annotations'],
  frame: ['Frame', 'frames'],
}

/** A kind's words in a count: the kind, its word for one and for many. */
export type BoardCountWords = readonly (readonly [BoardItemKind, string, string])[]

/**
 * The counts as text: the kinds of `words` with any, in its order, joined by `separator`
 * ("4 clips · 1 connector"); `empty` when there are none.
 */
export function boardCountsWords(
  counts: BoardItemCounts,
  words: BoardCountWords,
  separator: string,
  empty: string,
): string {
  const parts = words.flatMap(([kind, one, many]) =>
    counts[kind] > 0 ? [`${counts[kind]} ${counts[kind] === 1 ? one : many}`] : [],
  )
  return parts.length ? parts.join(separator) : empty
}

const COUNT_WORDS: BoardCountWords = [
  ['clip', 'clip', 'clips'],
  ['connector', 'connector', 'connectors'],
  ['markup', 'markup', 'markups'],
  ['strip', 'strip', 'strips'],
  ['frame', 'frame', 'frames'],
]

/**
 * The status bar's counts (BW5): the selection's while any ("2 selected"), else the kinds the board
 * has, in a fixed order ("4 clips · 3 connectors · 6 markups"); an empty board reads "Empty board".
 */
export function boardCountsText(counts: BoardItemCounts, selected = 0): string {
  if (selected > 0) return `${selected} selected`
  return boardCountsWords(counts, COUNT_WORDS, ' · ', 'Empty board')
}

/** The save item's words (BW5): short, the failure's message in its tooltip. */
export const BOARD_SAVE_LABELS: Readonly<Record<SaveStatus['state'], string>> = {
  saved: 'Saved',
  saving: 'Saving…',
  failed: 'Not saved',
  conflict: 'Conflict',
}
