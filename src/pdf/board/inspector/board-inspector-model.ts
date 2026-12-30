/**
 * The board Inspector's field models: what the selection is, the panel's title, the board's item
 * counts, and the shared (or Mixed) values of the selected clips, connectors and strips. Pure; the
 * sections read these and write through the board's edits (`../edits.ts`), each one undo step.
 */
import type { BoardDocument } from '../../../board/document'
import type {
  BoardClip,
  BoardConnector,
  BoardItem,
  BoardLineEnd,
  BoardLineStyle,
  BoardRouting,
  BoardStrip,
} from '../../../board/model'
import { stripEdges } from '../../../board/strips'
import type { PdfLinePattern } from '../../../model/sketch'
import { MM_PER_POINT } from '../../../units/paper'
import type { PdfFieldState } from '../../inspector/markup-fields'
import { formatMeasureLength } from '../../measure/format'
import type { PdfMeasureFormat } from '../../model/calibration'
import { scaleAt } from '../../measure/scale'
import type { PdfDocument } from '../../model/document'
import { findPdfPage } from '../../model/page-versions'
import type { PdfDisplayUnits } from '../../app/format'
import {
  BOARD_KIND_NAMES,
  type BoardCountWords,
  type BoardItemCounts,
  boardCountsWords,
} from '../board-status'
import { formatBoardLength } from '../board-units'
import type { ClipVersionState } from '../clip-versions'

/**
 * What a board item is to the Inspector: the item's own kind. `markup` is the board's annotations,
 * saved as `{ kind: 'markup', markup: PdfMarkup }` since `boardSchemaVersion` 4; `BA-4` shows them
 * with `PdfMarkupInspector` through the Inspector's `markups` slot.
 */
export type BoardInspectorKind = 'clip' | 'connector' | 'strip' | 'markup' | 'frame'

export const boardInspectorKindOf = (item: BoardItem): BoardInspectorKind => item.kind

/** The selected items and their one kind (`mixed` over several kinds, null with none). */
export interface BoardInspectorSelection {
  items: BoardItem[]
  kind: BoardInspectorKind | 'mixed' | null
}

/** The items of `ids` on `board`, in board order, with their kind. */
export function boardInspectorSelection(
  board: Pick<BoardDocument, 'items'>,
  ids: readonly string[],
): BoardInspectorSelection {
  const set = new Set(ids)
  const items = board.items.filter((item) => set.has(item.id))
  if (!items.length) return { items, kind: null }
  const first = boardInspectorKindOf(items[0])
  return {
    items,
    kind: items.every((item) => boardInspectorKindOf(item) === first) ? first : 'mixed',
  }
}

/** The panel's title: "Board", "Clip", "3 clips", "5 items". */
export function boardInspectorTitle(selection: BoardInspectorSelection): string {
  const count = selection.items.length
  if (!selection.kind) return 'Board'
  if (selection.kind === 'mixed') return `${count} items`
  const [one, many] = BOARD_KIND_NAMES[selection.kind]
  return count === 1 ? one : `${count} ${many}`
}

/** The Inspector's words of each kind in a count: "perimeter strip", "annotations". */
const COUNT_WORDS: BoardCountWords = (
  Object.entries(BOARD_KIND_NAMES) as [BoardInspectorKind, readonly [string, string]][]
).map(([kind, [one, many]]) => [kind, one.toLowerCase(), many])

/** The counts as text, kinds with none left out: "3 clips, 1 connector"; none: "Empty". */
export const boardItemCountsText = (counts: BoardItemCounts): string =>
  boardCountsWords(counts, COUNT_WORDS, ', ', 'Empty')

/** One value read from every item: the value, or Mixed. */
export function sharedState<T, V>(items: readonly T[], read: (item: T) => V): PdfFieldState<V> {
  if (!items.length) return { value: undefined, mixed: false }
  const first = read(items[0])
  const mixed = items.some((item) => read(item) !== first)
  return mixed ? { value: undefined, mixed: true } : { value: first, mixed: false }
}

const round = (value: number, digits: number) => {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

// Clips ---------------------------------------------------------------------------------------

export interface ClipFieldStates {
  /** Percent (zoom 1: 100). */
  zoomPercent: PdfFieldState<number>
  /** Degrees, counterclockwise, in [0, 360). */
  rotationDeg: PdfFieldState<number>
  showMarkups: PdfFieldState<boolean>
  pinned: PdfFieldState<boolean>
  locked: PdfFieldState<boolean>
  /** Every selected clip is locked: their placement and name do not change. */
  allLocked: boolean
}

const normalDeg = (deg: number) => {
  const turned = ((deg % 360) + 360) % 360
  return round(turned, 2) === 360 ? 0 : round(turned, 2)
}

export function clipFieldStates(clips: readonly BoardClip[]): ClipFieldStates {
  return {
    zoomPercent: sharedState(clips, (clip) => round(clip.placement.zoom * 100, 2)),
    rotationDeg: sharedState(clips, (clip) => normalDeg(clip.placement.rotationDeg)),
    showMarkups: sharedState(clips, (clip) => clip.showMarkups),
    pinned: sharedState(clips, (clip) => !!clip.version?.pinned),
    locked: sharedState(clips, (clip) => !!clip.locked),
    allLocked: clips.length > 0 && clips.every((clip) => !!clip.locked),
  }
}

/** A clip's version as the Inspector says it, from its page and its state. */
export function clipVersionText(
  state: ClipVersionState,
  document: Pick<PdfDocument, 'pages' | 'pageVersions'> | null,
): string {
  // A register sheet's newer revision is in another file: named by its revision ("Rev B").
  const newerName = (newer: { currentPageId: string; revision?: string }) =>
    (document ? findPdfPage(document, newer.currentPageId)?.label : undefined) ??
    (newer.revision ? `Rev ${newer.revision}` : undefined)
  switch (state.kind) {
    case 'current':
      return 'Current version'
    case 'gone':
      return 'Page no longer in the PDF'
    case 'kept': {
      const newer = newerName(state)
      const tail = newer ? ` (${newer} is newer)` : ''
      return state.pinned ? `Pinned to this version${tail}` : `This version kept${tail}`
    }
    case 'newer': {
      const newer = newerName(state)
      return newer ? `Newer version: ${newer}` : 'Newer version available'
    }
  }
}

// Connectors ----------------------------------------------------------------------------------

export interface ConnectorFieldStates {
  widthPt: PdfFieldState<number>
  pattern: PdfFieldState<PdfLinePattern>
  color: PdfFieldState<string | null>
  /** The line's opacity, a whole percentage. */
  opacity: PdfFieldState<number>
  startEnd: PdfFieldState<BoardLineEnd>
  endEnd: PdfFieldState<BoardLineEnd>
  /** Null for the board's own style (no routing there). */
  routing: PdfFieldState<BoardRouting> | null
  label: PdfFieldState<string> | null
}

/** Board mm in points (the Line row's width is in points, as the PDF's markups). */
export const boardMmToPt = (mm: number) => round(mm / MM_PER_POINT, 2)
export const boardPtToMm = (pt: number) => pt * MM_PER_POINT

/** The line style rows of `styles` (connectors' own or the board's). */
export function lineStyleStates(
  styles: readonly BoardLineStyle[],
): Omit<ConnectorFieldStates, 'routing' | 'label'> {
  return {
    widthPt: sharedState(styles, (style) => boardMmToPt(style.widthMm)),
    pattern: sharedState(styles, (style): PdfLinePattern => style.dash),
    color: sharedState(styles, (style): string | null => style.color),
    opacity: sharedState(styles, (style) => Math.round((style.opacity ?? 1) * 100)),
    startEnd: sharedState(styles, (style) => style.startEnd ?? 'none'),
    endEnd: sharedState(styles, (style) => style.endEnd ?? 'none'),
  }
}

/** The selected connectors' fields; a connector without its own style shows the board's. */
export function connectorFieldStates(
  connectors: readonly BoardConnector[],
  boardStyle: BoardLineStyle,
): ConnectorFieldStates {
  return {
    ...lineStyleStates(connectors.map((connector) => connector.style ?? boardStyle)),
    routing: sharedState(connectors, (connector) => connector.routing),
    label: sharedState(connectors, (connector) => connector.label ?? ''),
  }
}

/** A board dash from a PDF line pattern (the board has no `hidden`: it draws dashed). */
export const boardDashOf = (pattern: PdfLinePattern): BoardLineStyle['dash'] =>
  pattern === 'hidden' ? 'dashed' : pattern

// Strips --------------------------------------------------------------------------------------

/** A strip's lengths as the Inspector shows them. */
export interface StripLengths {
  /** The chain's whole length: real where every edge is calibrated, else paper. */
  total: string
  /** Each edge's length, in order. */
  edges: string[]
}

/**
 * The lengths of `strip` on its clip's page (`pageId` of `document`): real lengths at the page's
 * scale where it has one (`scaleAt` at each edge's middle), paper lengths in `units` otherwise
 * ("200 mm paper"). `document` null (not read yet): paper lengths.
 */
export function stripLengths(
  strip: Pick<BoardStrip, 'chain' | 'closed'>,
  document: Pick<PdfDocument, 'records'> | null,
  pageId: string,
  units: PdfDisplayUnits,
): StripLengths {
  const paper = (mm: number) => `${formatBoardLength(mm, units)} paper`
  let real = 0
  let paperTotal = 0
  let format: PdfMeasureFormat | null = null
  let calibrated = true
  const edges: string[] = []
  for (const edge of stripEdges(strip.chain, strip.closed)) {
    paperTotal += edge.length
    const middle = { x: (edge.start.x + edge.end.x) / 2, y: (edge.start.y + edge.end.y) / 2 }
    const scale = document ? scaleAt(document, pageId, middle) : null
    if (!scale) {
      calibrated = false
      edges.push(paper(edge.length))
      continue
    }
    real += edge.length * scale.ratio
    format ??= scale.format
    edges.push(formatMeasureLength(edge.length * scale.ratio, scale.format))
  }
  return {
    total:
      calibrated && format && edges.length ? formatMeasureLength(real, format) : paper(paperTotal),
    edges,
  }
}
