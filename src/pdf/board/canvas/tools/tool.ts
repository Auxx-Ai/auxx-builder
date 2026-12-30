/**
 * The board canvas's tools: the view (`board-view.tsx`) owns the canvas, the camera and the keys
 * every tool shares (Delete, Escape, ⌘A), and hands the pointer to the one tool armed. A tool keeps
 * its own gesture state, shows what it would change as a preview (`BoardPreview`, applied by
 * `BoardScene`) and paints its own overlay (a rubber line, a chain, a marquee) on one of the
 * painter's layers.
 *
 * Tools: Select (`select-tool.ts`: picks, the marquee, moves, the grips of the selection), the
 * Connector tool (`connector-tool.ts`), the Perimeter strip tool (`strip-tool.ts`), Edit sketch on
 * a clip (`clip-sketch-tool.ts`) and the PDF markup tools hosted on the board (`pdf-tool.ts`). A
 * new tool implements `BoardCanvasTool` and is chosen in `BoardView`'s `activeTool`.
 */
import type { Affine2 } from '../../../../geometry/affine2'
import type { BoardCalloutSpot } from '../../../../board/connectors'
import type { BoardDocument } from '../../../../board/document'
import type {
  BoardClip,
  BoardMarkupItem,
  BoardPagePoint,
  BoardPlacement,
  BoardPoint,
  BoardSourceAnchor,
  BoardStrip,
  BoardTargetAnchor,
} from '../../../../board/model'
import type { PdfSelectionStore } from '../../../interaction/selection'
import type { StripSnapper } from '../../strip-snap'
import type { BoardColors } from '../board-look'
import type { BoardPreview, BoardScene } from '../scene'
import type { ClipSketchBridge } from './clip-sketch-tool'
import type { BoardPdfToolBridge } from './pdf-tool'

/** What the canvas asks of its pane: the board's edits and what it reads of the clips' pages. */
export interface BoardCanvasEvents {
  readOnly?: boolean
  onMove(ids: readonly string[], delta: BoardPoint): void
  onPlace(id: string, placement: BoardPlacement, label: string): void
  onDelete(ids: readonly string[]): void
  /**
   * Opens a clip's source page at its region (DB5): ⌘/Ctrl-click, the canvas's Go to source button,
   * the bar and the menu. A plain click or a double-click never does.
   */
  onOpenSource(clip: BoardClip): void
  /** Double-click on a clip: Edit sketch on it; a locked clip is refused. */
  onEditClip?(clipId: string): void
  /** The tool ended itself (Escape with nothing pending). */
  onToolDone?(): void
  /** The callouts of a clip's page inside its region (the Connector tool's spots). */
  calloutSpots?(clip: BoardClip): readonly BoardCalloutSpot[]
  /** The Connector tool drew a connector. */
  onConnect?(from: BoardSourceAnchor, to: BoardTargetAnchor): void
  /** A connector's bends changed (dragged, added, removed). */
  onBends?(id: string, bends: BoardPoint[], label: string): void
  /**
   * The PDF markup tool running on the board (`useBoardPdfTools`), or null; the pane keeps it and
   * `tool` exclusive. The canvas hands it the pointer and keys.
   */
  pdfTool?: BoardPdfToolBridge | null
  /** Markups edited by a grip (one undo step). */
  onEditAnnotations?(annotations: BoardMarkupItem[], label: string): void
  /** Double-click on a text box or callout: its text typed in place (the PDF's editor). */
  onEditText?(annotation: BoardMarkupItem): void
  /** The Perimeter strip tool picked a chain on a clip (page mm; DB16). */
  onStrip?(clipId: string, points: BoardPagePoint[], closed: boolean): void
  /** A strip's edge labels and total (`stripEdgeLabels`). */
  stripLabels?(strip: BoardStrip): { labels: readonly string[]; total: string | null }
  /** Where the Perimeter strip tool snaps on a clip's page (`createStripSnapper`), or null. */
  stripSnap?: StripSnapper
  /** The loop Alt-click takes on a clip's page, or null. */
  stripLoopAt?(clip: BoardClip, point: BoardPagePoint): BoardPagePoint[] | null
  /**
   * An arrow key on the canvas with Select at rest: the selection nudged by a step from
   * `mmPerPixel` (Shift: larger), screen right +x and up +y as the board's axes; true when
   * something moved.
   */
  onNudge?(direction: BoardPoint, large: boolean, mmPerPixel: number): boolean
  /**
   * A right-click on the canvas (DB20): `hit` is the item under it (selected first when it was
   * not), or null on empty board (the selection cleared). The menu opens after this.
   */
  onContext?(hit: string | null): void
  /** Edit sketch on a clip running: the canvas hands it the pointer and keys. */
  clipSketch?: ClipSketchBridge | null
}

/** A pointer event on the canvas: where (CSS px of the canvas and board mm) and the modifiers. */
export interface BoardPointer {
  at: BoardPoint
  board: BoardPoint
  shiftKey: boolean
  altKey: boolean
  /** ⌘ held. On macOS a click on a clip with it opens its source (DB5). */
  metaKey?: boolean
  /**
   * Ctrl held. Off macOS a click on a clip with it opens its source (DB5); on macOS Ctrl-click is
   * the right-click gesture and goes to the context menu instead.
   */
  ctrlKey?: boolean
}

/** Whether the app runs on a Mac: the `is-mac` class `app-root.tsx` sets on `<html>`. */
const onMac = () =>
  typeof document !== 'undefined' && document.documentElement.classList.contains('is-mac')

/** The click opens a clip's source (DB5): ⌘ on macOS, Ctrl elsewhere. */
export const opensSource = (pointer: Pick<BoardPointer, 'metaKey' | 'ctrlKey'>): boolean =>
  Boolean(onMac() ? pointer.metaKey : pointer.ctrlKey)

/** The modifier's name in tooltips: ⌘ on macOS, Ctrl elsewhere. */
export const sourceModifierName = (): string => (onMac() ? '⌘' : 'Ctrl')

/** A key on the canvas (React's or the DOM's event). */
export interface BoardKey {
  key: string
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  preventDefault(): void
  stopPropagation(): void
}

/** What a tool reads and calls: the latest props, the selection, the camera's mapping. */
export interface BoardToolHost {
  readonly events: BoardCanvasEvents
  readonly board: BoardDocument
  readonly selection: PdfSelectionStore
  readonly readOnly: boolean
  /** The board now, with the armed tool's preview. */
  scene(): BoardScene
  /** Board mm → CSS px of the canvas. */
  toScreen(p: BoardPoint): BoardPoint
  /** Board mm per CSS px at the camera's zoom. */
  mmPerPixel(): number
  /** Draws again on the next frame. */
  schedule(): void
}

/** One frame's painting state, handed to a tool's overlay. */
export interface BoardPaint {
  ctx: CanvasRenderingContext2D
  /** Board mm → device px. */
  screen: Affine2
  /** Device px per CSS px. */
  dpr: number
  /** CSS px per board mm. */
  pxPerMm: number
  colors: BoardColors
  scene: BoardScene
}

/** Where a tool's overlay goes: over the connectors (under annotations), or over everything. */
export type BoardPaintLayer = 'connectors' | 'top'

export interface BoardCanvasTool {
  readonly id: string
  /** The canvas's cursor while armed; absent: the hover cursor of Select. */
  readonly cursor?: string
  /** Whether the pointer at rest highlights the item under it. */
  readonly hovers: boolean
  /** A primary press; true when the tool keeps the pointer until release (pointer capture). */
  down(pointer: BoardPointer, host: BoardToolHost): boolean
  /** A pointer move, during the tool's press or at rest. */
  move(pointer: BoardPointer, host: BoardToolHost): void
  up(pointer: BoardPointer, host: BoardToolHost): void
  /** The pointer left the canvas. */
  leave?(host: BoardToolHost): void
  doubleClick?(pointer: BoardPointer, host: BoardToolHost): void
  /** A key on the canvas before the shared ones (Escape aside); true when taken. */
  keyDown?(event: BoardKey, host: BoardToolHost): boolean
  /** Escape: drops what is pending; true when something was. */
  cancel(host: BoardToolHost): boolean
  /** Whether a press runs (the pointer at rest is not hovering then). */
  busy(): boolean
  preview?(): BoardPreview | null
  paint?(paint: BoardPaint, layer: BoardPaintLayer, host: BoardToolHost): void
  /** The tool was put down: drops its state. */
  reset(): void
}
