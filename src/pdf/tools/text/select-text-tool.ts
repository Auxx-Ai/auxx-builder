/**
 * The Select text tool (`⇧ T`): a pointer tool beside Select and Pan that selects the PDF's own
 * text and keeps the selection, so Copy and the text markup commands act on it. It draws no markup
 * and commits nothing; the app reads `selection` from its state (`toolHost.state`), draws it in the
 * page view's highlight layer and shows its bar.
 *
 * Gestures (the plan's table): a drag selects in reading order; a double-click the word and a
 * triple-click the line, a drag from either extending by words or lines; Shift extends from the
 * anchor; Alt-drag selects a rectangle (T10); a click beside text clears. A drag, a Shift-click and
 * a Shift-drag may end on another page than they began on: the range then runs over the pages
 * between, selected whole; the rectangle stays on its page. Escape clears the selection, then ends
 * the tool. Pure; the page text comes through a `PdfPageTextPort`.
 */
import type { PdfBox } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import { NO_TOUCH_KEYS, type HostedToolTraits } from '../../../shell/tools/hosted-tool-traits'
import { stackToPageMm } from '../../view/page-layout'
import {
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolPointer,
  type PdfToolStep,
  pageUnderPoint,
  toolPageOf,
} from '../common'
import type { PdfPageTextPort } from './page-text'
import { PAGE_TEXT_LOADING_MESSAGE } from './text-markup-tool'
import {
  caretAt,
  extendRangeByLines,
  extendRangeByWords,
  lineRangeAt,
  pageHasText,
  pageTextRange,
  type PdfPageCaret,
  type PdfTextSelection,
  resolveTextSelection,
  type RunOffsets,
  sameCaret,
  type TextCaret,
  type TextRange,
  wordRangeAt,
} from './text-selection'

export const PDF_SELECT_TEXT_TOOL_ID = 'pdf-select-text'
export const NO_SELECTABLE_TEXT_MESSAGE = 'This page has no text to select.'

/** The cursor is an I-beam and a click takes the text within this many CSS pixels of it. */
const TEXT_REACH_PX = 4

/**
 * What the app sends the tool as `typed` events: `clear` (any value) drops the selection after a
 * command used it; `selectAll` with a page id selects all text of that page (⌘/Ctrl A).
 */
export const SELECT_TEXT_FIELDS = Object.freeze({
  clear: 'select-text.clear',
  selectAll: 'select-text.all',
})

/** The canvas cursor: an I-beam within reach of text, a crosshair with Alt, the arrow elsewhere. */
export type PdfSelectTextCursor = 'text' | 'crosshair' | 'default'

/**
 * A running drag: by characters from a caret, by words or lines from a unit, or a rectangle.
 * `pageId` is the page it began on (a range's anchor page; the rectangle's page).
 */
type SelectTextDrag =
  | { mode: 'chars'; pageId: string; anchor: TextCaret }
  | { mode: 'words' | 'lines'; pageId: string; unit: TextRange }
  | { mode: 'rect'; pageId: string; from: Point2 }

export interface PdfSelectTextToolState {
  /** The text selection (view state of the pane), or null. Replaced only when it changes. */
  selection: PdfTextSelection | null
  /** Where Shift extends from: the last click on text or the selection's anchor. */
  anchor: PdfPageCaret | null
  drag: SelectTextDrag | null
  cursor: PdfSelectTextCursor
  /** A page still loading or without text, said in the bar until the next gesture. */
  message: string | null
}

const SELECT_TEXT_TRAITS: Readonly<HostedToolTraits> = Object.freeze<HostedToolTraits>({
  ...PDF_DRAWING_TRAITS,
  touch: NO_TOUCH_KEYS,
  keys: { ...PDF_DRAWING_TRAITS.keys, enter: null },
})

const onPage = (pageId: string, caret: TextCaret): PdfPageCaret => ({
  pageId,
  run: caret.run,
  char: caret.char,
})

const boxBetween = (a: Point2, b: Point2): PdfBox => ({
  minX: Math.min(a.x, b.x),
  minY: Math.min(a.y, b.y),
  maxX: Math.max(a.x, b.x),
  maxY: Math.max(a.y, b.y),
})

function sameSelection(a: PdfTextSelection | null, b: PdfTextSelection | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.kind === 'rect' || b.kind === 'rect')
    return (
      a.kind === 'rect' &&
      b.kind === 'rect' &&
      a.pageId === b.pageId &&
      a.box.minX === b.box.minX &&
      a.box.minY === b.box.minY &&
      a.box.maxX === b.box.maxX &&
      a.box.maxY === b.box.maxY
    )
  return (
    a.anchor.pageId === b.anchor.pageId &&
    a.focus.pageId === b.focus.pageId &&
    sameCaret(a.anchor, b.anchor) &&
    sameCaret(a.focus, b.focus)
  )
}

/** The cursor on a page, page mm; with `pageId` on that page also beyond its edge. */
function pagePoint(
  pointer: PdfToolPointer,
  context: Pick<PdfToolContext, 'stack'>,
  pageId: string | null,
): { pageId: string; point: Point2 } | null {
  const locked = pageId !== null ? context.stack.byId.get(pageId) : undefined
  const page = locked ? toolPageOf(locked) : pageUnderPoint(context.stack, pointer.stack)
  return page && { pageId: page.pageId, point: stackToPageMm(page.slot, pointer.stack) }
}

/**
 * The Select text tool over a page text port. `offsets`: the app's measured character offsets,
 * shared with the text highlight tool and the selection's drawing; absent: the even split.
 */
export function createPdfSelectTextTool(
  text: PdfPageTextPort,
  offsets?: RunOffsets,
): PdfHostedTool<PdfSelectTextToolState> {
  type State = PdfSelectTextToolState
  type Step = PdfToolStep<State>

  const cleared = (state: State, message: string | null = null): Step => ({
    state: { ...state, selection: null, anchor: null, drag: null, message },
  })
  /** `state` with `next` as its selection, the same object while it selects the same. */
  const withSelection = (state: State, next: PdfTextSelection | null): State =>
    sameSelection(state.selection, next) ? state : { ...state, selection: next }
  const range = (pageId: string, anchor: TextCaret, focus: TextCaret): PdfTextSelection => ({
    kind: 'range',
    anchor: onPage(pageId, anchor),
    focus: onPage(pageId, focus),
  })
  /** The pages the pane shows, in page order: what a range across pages runs over. */
  const pageOrder = (context: Pick<PdfToolContext, 'stack'>) =>
    context.stack.slots.map((slot) => slot.pageId)
  /** Whether a selection covers any character (a range over white space covers none). */
  const covers = (selection: PdfTextSelection, context: Pick<PdfToolContext, 'stack'>): boolean =>
    resolveTextSelection(selection, (pageId) => text.runs(pageId), pageOrder(context), offsets)
      .length > 0
  /** The page's runs for a gesture, or why it cannot select there. */
  const readable = (pageId: string) => {
    const runs = text.runs(pageId)
    if (!runs) return { runs: null, refusal: PAGE_TEXT_LOADING_MESSAGE }
    if (!pageHasText(runs)) return { runs: null, refusal: NO_SELECTABLE_TEXT_MESSAGE }
    return { runs, refusal: null }
  }
  const cursorAt = (pointer: PdfToolPointer, context: PdfToolContext): PdfSelectTextCursor => {
    if (pointer.alt) return 'crosshair'
    const at = pagePoint(pointer, context, null)
    const runs = at && text.runs(at.pageId)
    if (!at || !runs) return 'default'
    const reach = TEXT_REACH_PX * pointer.mmPerPixel
    return caretAt(runs, at.point, reach, offsets) ? 'text' : 'default'
  }
  /**
   * The selection of a drag with the cursor at `pointer`. A range's focus is on the page under the
   * cursor, which may be another than the drag began on; between pages and beside them it stays on
   * the page it was on. The rectangle stays on its page. A page still loading, or without text,
   * leaves the selection as it is.
   */
  const dragged = (
    drag: SelectTextDrag,
    pointer: PdfToolPointer,
    context: PdfToolContext,
    current: PdfTextSelection | null,
  ): PdfTextSelection | null => {
    if (drag.mode === 'rect') {
      const at = pagePoint(pointer, context, drag.pageId)
      return at
        ? { kind: 'rect', pageId: drag.pageId, box: boxBetween(drag.from, at.point) }
        : current
    }
    const focusPage = current?.kind === 'range' ? current.focus.pageId : drag.pageId
    const at = pagePoint(pointer, context, null) ?? pagePoint(pointer, context, focusPage)
    const runs = at && text.runs(at.pageId)
    const focus = runs && caretAt(runs, at.point, Number.POSITIVE_INFINITY, offsets)
    if (!at || !runs || !focus) return current
    if (drag.mode === 'chars')
      return {
        kind: 'range',
        anchor: onPage(drag.pageId, drag.anchor),
        focus: onPage(at.pageId, focus),
      }
    if (at.pageId === drag.pageId) {
      const ends =
        drag.mode === 'words'
          ? extendRangeByWords(runs, drag.unit, focus)
          : extendRangeByLines(runs, drag.unit, focus)
      return range(drag.pageId, ends.anchor, ends.focus)
    }
    // On another page: the whole unit pressed on stays selected, up to the unit at the cursor.
    const unit = drag.mode === 'words' ? wordRangeAt(runs, focus) : lineRangeAt(runs, focus)
    const order = pageOrder(context)
    const after = order.indexOf(at.pageId) > order.indexOf(drag.pageId)
    return {
      kind: 'range',
      anchor: onPage(drag.pageId, after ? drag.unit.start : drag.unit.end),
      focus: onPage(at.pageId, after ? unit.end : unit.start),
    }
  }
  /** `state` after a gesture ended on `selection`: one that covers nothing is no selection. */
  const settled = (
    state: State,
    selection: PdfTextSelection | null,
    keep: PdfPageCaret | null,
    context: PdfToolContext,
  ) => {
    const kept = selection && covers(selection, context) ? selection : null
    const anchor = kept?.kind === 'range' ? kept.anchor : kept ? null : keep
    return { ...withSelection(state, kept), anchor, drag: null, message: null }
  }
  /** The anchor Shift extends from, while its page is among the pane's pages. */
  const shiftAnchor = (state: State, pointer: PdfToolPointer, context: PdfToolContext) =>
    pointer.shift && state.anchor && context.stack.byId.has(state.anchor.pageId)
      ? state.anchor
      : null

  return {
    id: PDF_SELECT_TEXT_TOOL_ID,
    label: 'Select text',
    traits: SELECT_TEXT_TRAITS,
    begin: () => ({ selection: null, anchor: null, drag: null, cursor: 'default', message: null }),
    reduce(state, event, context): Step {
      switch (event.type) {
        case 'move': {
          const cursor = cursorAt(event.pointer, context)
          return { state: cursor === state.cursor ? state : { ...state, cursor } }
        }
        case 'click': {
          const at = pagePoint(event.pointer, context, null)
          if (!at) return cleared(state)
          const { runs, refusal } = readable(at.pageId)
          if (!runs) return cleared(state, refusal)
          const count = event.presses ?? 1
          const from = count === 1 ? shiftAnchor(state, event.pointer, context) : null
          if (from) {
            const focus = caretAt(runs, at.point, Number.POSITIVE_INFINITY, offsets)
            const next: PdfTextSelection | null = focus && {
              kind: 'range',
              anchor: from,
              focus: onPage(at.pageId, focus),
            }
            return { state: settled(state, next, from, context) }
          }
          const reach = TEXT_REACH_PX * event.pointer.mmPerPixel
          const caret = caretAt(runs, at.point, reach, offsets)
          if (!caret) return cleared(state)
          if (count === 1) return { state: settled(state, null, onPage(at.pageId, caret), context) }
          const unit = count === 2 ? wordRangeAt(runs, caret) : lineRangeAt(runs, caret)
          return {
            state: settled(state, range(at.pageId, unit.start, unit.end), null, context),
          }
        }
        case 'drag-start': {
          const at = pagePoint(event.pointer, context, null)
          if (!at) return cleared(state)
          const { runs, refusal } = readable(at.pageId)
          if (!runs) return cleared(state, refusal)
          const began = (drag: SelectTextDrag, selection: PdfTextSelection | null): Step => ({
            state: {
              ...withSelection(state, selection),
              drag,
              cursor: drag.mode === 'rect' ? 'crosshair' : 'text',
              message: null,
            },
          })
          if (event.pointer.alt)
            return began({ mode: 'rect', pageId: at.pageId, from: at.point }, null)
          const from = shiftAnchor(state, event.pointer, context)
          if (from)
            return began({ mode: 'chars', pageId: from.pageId, anchor: from }, state.selection)
          const caret = caretAt(runs, at.point, Number.POSITIVE_INFINITY, offsets)
          if (!caret) return cleared(state)
          const count = event.presses ?? 1
          if (count === 1) return began({ mode: 'chars', pageId: at.pageId, anchor: caret }, null)
          const unit = count === 2 ? wordRangeAt(runs, caret) : lineRangeAt(runs, caret)
          return began(
            { mode: count === 2 ? 'words' : 'lines', pageId: at.pageId, unit },
            range(at.pageId, unit.start, unit.end),
          )
        }
        case 'drag': {
          if (!state.drag) return { state }
          const next = dragged(state.drag, event.pointer, context, state.selection)
          return { state: withSelection(state, next) }
        }
        case 'drag-end': {
          if (!state.drag) return { state }
          const selection = dragged(state.drag, event.pointer, context, state.selection)
          const keep =
            state.drag.mode === 'chars' ? onPage(state.drag.pageId, state.drag.anchor) : null
          return { state: settled(state, selection, keep, context) }
        }
        case 'typed': {
          if (event.input.field === SELECT_TEXT_FIELDS.clear) return cleared(state)
          if (event.input.field !== SELECT_TEXT_FIELDS.selectAll) return { state }
          const pageId = String(event.input.value ?? '')
          const { runs, refusal } = readable(pageId)
          const all = runs && pageTextRange(runs)
          if (!all) return cleared(state, refusal)
          return { state: settled(state, range(pageId, all.start, all.end), null, context) }
        }
        case 'escape':
          // The first Escape drops a drag or the selection; with neither, the tool ends.
          return state.drag || state.selection ? cleared(state) : { state, done: true }
        case 'finish':
        case 'cancel':
          return { ...cleared(state), done: true }
        default:
          return { state }
      }
    },
    // The rectangle's outline while it is dragged; the selection itself is the page view's.
    preview(state) {
      const { drag, selection } = state
      if (drag?.mode !== 'rect' || selection?.kind !== 'rect') return null
      const { minX, minY, maxX, maxY } = selection.box
      const corners = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ]
      return {
        pageId: drag.pageId,
        drafts: [],
        markers: [],
        guides: corners.map((start, i) => ({ start, end: corners[(i + 1) % 4] })),
        measurements: [],
      }
    },
    busy: (state) => state.drag !== null,
  }
}
