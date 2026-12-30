/**
 * Text box and callout tools (PDF-2 brief, P2-i).
 *
 * - **Text box** (`W`, `TX`): a click places a box of `PDF_TEXT_TOOL.clickBoxWidthMm` (wider for a
 *   font over `clickBoxSizePt`) with its top-left corner at the click, a drag places the box
 *   between its corners; then the inline rich text editor (`PdfTextEditRequest`) takes the text and the box grows to it, its top edge kept.
 * - **Callout** (`Q`, `TC`): the tip first, as Bluebeam; then a click places the box beside the
 *   point clicked (away from the tip) or a drag places it between its corners; then the text. Its
 *   leader leaves the box side facing the tip and bends at a knee `PDF_CALLOUT.kneeLandingMm` out
 *   from that side's midpoint (`newLeaderBranch`); the preview shows the same, so the knee follows
 *   the box as it grows to its text. Its bar takes End after the style, the leader's end,
 *   remembered per kind. A text box starts without leaders and shows none.
 *
 * Closing the editor with text commits the markup, its content normalized against the tool's font,
 * and ends the tool (the host returns to Select, as Bluebeam does without Tool locking); with no
 * text it commits nothing (P2-a: text kinds are never blank). Escape in the editor drops the box and returns to the first step. Boxes are placed
 * upright as their page is shown (turned against the page's and the view's rotation, so the text
 * reads level on a turned sheet) and may reach past their page's edge (decision 6). Pure.
 *
 * A callout can start **seeded** (`pdfCalloutToolFrom`; Callout on a text selection): the tip and
 * the text are given, so the run begins at the box step and the click or drag that places the box
 * commits the callout with that text, without the editor.
 */
import type { Point2 } from '../../../geometry/vec2'
import { hasRichTextContent, normalizeRichText, richTextFromPlain } from '../../../model/rich-text'
import {
  asPdfLineEnd,
  DEFAULT_LEADER_END,
  type PdfCalloutGeometry,
  type PdfEndSize,
  type PdfLineEnd,
  type PdfMarkupBox,
  type PdfFontFamily,
  type PdfMarkupStyle,
  type PdfRichText,
  plainTextFrame,
} from '../../model/markup'
import { boxFromCorners, boxToPage, pageToBox } from '../../markups/geometry/box'
import { newLeaderBranch } from '../../markups/geometry/leaders'
import { lineEndSizeMm } from '../../markups/geometry/line-ends'
import {
  applyStyleField,
  barValue,
  doneButton,
  dropButton,
  endButtons,
  endSizeOfBarValue,
  LINE_END_FIELD,
  LINE_END_SIZE_FIELD,
  lineEndStatusField,
  OFF_PAGES_MESSAGE,
  PDF_DRAWING_TRAITS,
  type PdfDraftButtons,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolPage,
  type PdfToolPreview,
  type PdfToolStep,
  pagePointer,
  styleStatusFields,
  toolLeaderEnd,
  toolLeaderEndSize,
  toolStyleOptions,
  toolPageOf,
} from '../common'
import {
  applyFontField,
  boxEditRequest,
  boxFromTopLeft,
  boxTextSurface,
  cursorMarkers,
  fitBoxToText,
  fontLineMm,
  textStyleStatusField,
  PDF_TEXT_TOOL,
  type PdfTextEditRequest,
  previewMarkup,
  styleFont,
  textEditButtons,
  textInput,
  uprightRotationDeg,
} from './shared'

type BoxKind = 'text-box' | 'callout'

/** The state of a text box or callout run. */
export interface PdfTextBoxToolState {
  kind: BoxKind
  phase: 'tip' | 'box' | 'drag' | 'edit'
  style: PdfMarkupStyle
  /** Callout: the leader's end (BP9). Absent on a text box, which draws no leader. */
  leaderEnd?: PdfLineEnd
  /** Callout: the leader end's size (ES4); null is Auto. */
  leaderEndSizeMm?: PdfEndSize
  page: PdfToolPage | null
  /** Callout: the placed tip. */
  tip: Point2 | null
  /** `drag`: where the drag started. */
  dragFrom: Point2 | null
  /** The live cursor on the page (page mm). */
  cursor: Point2 | null
  /** `edit`: the box as placed (before it grows to the text). */
  box: PdfMarkupBox | null
  /** `edit`: the height the box keeps at least (a dragged box), mm. */
  minHeightMm: number
  /** `edit`: the text as typed (rich; plain text arrives as one paragraph per line). */
  content: PdfRichText
  /** Counts editors opened in the run (the editor request's key). */
  edits: number
  error: string | null
  /**
   * A seeded callout: the text the placed box commits with, instead of opening the editor. Absent
   * or null: the text is typed.
   */
  seed?: PdfRichText | null
}

/** What a seeded callout starts with: where its leader points and the text it holds. */
export interface PdfCalloutSeed {
  pageId: string
  /** The leader's tip, page mm. */
  tip: Point2
  /** Plain text, one paragraph per line. */
  text: string
}

const firstPhase = (kind: BoxKind): PdfTextBoxToolState['phase'] =>
  kind === 'callout' ? 'tip' : 'box'

function restart(state: PdfTextBoxToolState): PdfTextBoxToolState {
  return {
    ...state,
    phase: firstPhase(state.kind),
    page: null,
    tip: null,
    dragFrom: null,
    box: null,
    minHeightMm: 0,
    content: EMPTY_CONTENT,
    error: null,
    seed: null,
  }
}

const EMPTY_CONTENT: PdfRichText = Object.freeze({ paragraphs: [{ runs: [] }] }) as PdfRichText

/** The turn of the run's boxes: upright on its page as shown. */
const boxTurn = (state: PdfTextBoxToolState): number =>
  state.page ? uprightRotationDeg(state.page) : 0

/** `point` in the frame of a box turned as the run's, its origin at `origin`. */
const inBoxFrame = (state: PdfTextBoxToolState, origin: Point2, point: Point2): Point2 =>
  pageToBox({ center: origin, widthMm: 0, heightMm: 0, rotationDeg: boxTurn(state) }, point)

/**
 * The box a click at `at` places: top-left at the click, or for a callout beside it, away from the
 * tip. Sides are the box's own (the page as shown).
 */
function clickBox(state: PdfTextBoxToolState, at: Point2): PdfMarkupBox {
  const font = styleFont(state.style)
  const width =
    PDF_TEXT_TOOL.clickBoxWidthMm * Math.max(1, font.sizePt / PDF_TEXT_TOOL.clickBoxSizePt)
  const height = fontLineMm(font)
  const turn = boxTurn(state)
  if (state.kind === 'callout' && state.tip) {
    const rightOfTip = inBoxFrame(state, state.tip, at).x >= 0
    // The box's top-left from the click, in the box's frame: beside it and centred on its height.
    const topLeft = boxToPage(
      { center: at, widthMm: 0, heightMm: 0, rotationDeg: turn },
      { x: rightOfTip ? 0 : -width, y: height / 2 },
    )
    return boxFromTopLeft(topLeft, width, height, turn)
  }
  return boxFromTopLeft(at, width, height, turn)
}

/** The box under edit, grown to its text. */
function editedBox(state: PdfTextBoxToolState, content = state.content): PdfMarkupBox | null {
  if (!state.box || !state.page) return null
  return fitBoxToText(state.box, state.minHeightMm, content, styleFont(state.style))
}

/**
 * The run's leader end and its size as geometry: the default end and Auto are left out, as a
 * callout saves them.
 */
const leaderEndGeometry = ({
  leaderEnd,
  leaderEndSizeMm,
}: PdfTextBoxToolState): { leaderEnd?: PdfLineEnd; leaderEndSizeMm?: number } => ({
  ...(leaderEnd && leaderEnd !== DEFAULT_LEADER_END ? { leaderEnd } : {}),
  ...(typeof leaderEndSizeMm === 'number' ? { leaderEndSizeMm } : {}),
})

/** The markup as it would be committed with `content` (normalized against the tool's font). */
function draftOf(state: PdfTextBoxToolState, content: PdfRichText): PdfMarkupDraft | null {
  const box = editedBox(state, content)
  if (!box || !state.page) return null
  const style = structuredClone(state.style)
  const frame = {
    ...plainTextFrame(''),
    content: normalizeRichText(content, styleFont(style)),
  }
  if (state.kind === 'callout') {
    if (!state.tip) return null
    const geometry: PdfCalloutGeometry = {
      box,
      ...frame,
      leaders: [newLeaderBranch(box, state.tip)],
      ...leaderEndGeometry(state),
    }
    return { kind: 'callout', pageId: state.page.pageId, geometry, style }
  }
  return {
    kind: 'text-box',
    pageId: state.page.pageId,
    geometry: { box, ...frame, leaders: [] },
    style,
  }
}

/** `draft` with its box kept and its text emptied (the editor shows the text). */
function withoutText(draft: PdfMarkupDraft): PdfMarkupDraft {
  if (draft.kind !== 'text-box' && draft.kind !== 'callout') return draft
  return { ...draft, geometry: { ...draft.geometry, content: EMPTY_CONTENT } } as PdfMarkupDraft
}

/** The page a run is held to: after the callout's tip, during a drag; else the page under the cursor. */
const lockedPageId = (state: PdfTextBoxToolState): string | null =>
  (state.phase === 'box' && state.kind === 'callout') || state.phase === 'drag'
    ? (state.page?.pageId ?? null)
    : null

function startEdit(
  state: PdfTextBoxToolState,
  box: PdfMarkupBox,
  minHeightMm: number,
): PdfTextBoxToolState {
  if (!state.page) return state
  return {
    ...state,
    phase: 'edit',
    dragFrom: null,
    box,
    minHeightMm,
    content: EMPTY_CONTENT,
    edits: state.edits + 1,
    error: null,
  }
}

/**
 * The box is placed: the editor opens for its text, or a seeded callout commits with the text it
 * was given and ends the tool.
 */
function placeBox(
  state: PdfTextBoxToolState,
  box: PdfMarkupBox,
  minHeightMm: number,
): PdfToolStep<PdfTextBoxToolState> {
  const editing = startEdit(state, box, minHeightMm)
  return state.seed && editing.phase === 'edit'
    ? closeEditor(editing, state.seed)
    : { state: editing }
}

/** Ends the editor with `content`: commits it and ends the tool, or drops a blank box. */
function closeEditor(
  state: PdfTextBoxToolState,
  content: PdfRichText,
): PdfToolStep<PdfTextBoxToolState> {
  const draft = hasRichTextContent(content) ? draftOf(state, content) : null
  const next = restart(state)
  return draft ? { state: next, commit: [draft], done: true } : { state: next }
}

/** A callout's tip placed and its box not yet (a seeded callout's tip is given, not placed). */
const calloutTipPlaced = (state: PdfTextBoxToolState) =>
  state.kind === 'callout' && state.phase === 'box' && !!state.tip && !state.seed

/**
 * The bar's red and green buttons: Done where nothing waits, the tip of a callout dropped as a
 * first corner, the editor's text finished. `name`: the tool as the labels say it; absent, the
 * kind's ("text box", "callout").
 */
export function boxToolDraftButtons(
  state: PdfTextBoxToolState,
  name = state.kind === 'callout' ? 'callout' : 'text box',
): PdfDraftButtons | null {
  if (state.phase === 'edit') return textEditButtons(name)
  if (calloutTipPlaced(state)) return { green: doneButton(name), red: dropButton('corner') }
  return null
}

function reduceBoxTool(
  state: PdfTextBoxToolState,
  event: Parameters<PdfHostedTool<PdfTextBoxToolState>['reduce']>[1],
  context: PdfToolContext,
): PdfToolStep<PdfTextBoxToolState> {
  switch (event.type) {
    case 'move':
    case 'drag': {
      if (state.phase === 'edit') return { state }
      const sample = pagePointer(event.pointer, context, lockedPageId(state))
      return {
        state: { ...state, cursor: sample?.point ?? null, page: sample?.page ?? state.page },
      }
    }
    case 'click': {
      if (state.phase === 'edit') return { state }
      const sample = pagePointer(event.pointer, context, lockedPageId(state))
      if (!sample) return { state: { ...state, error: OFF_PAGES_MESSAGE } }
      if (state.phase === 'tip')
        return {
          state: {
            ...state,
            phase: 'box',
            page: sample.page,
            tip: sample.point,
            cursor: sample.point,
            error: null,
          },
        }
      const placed = { ...state, page: sample.page }
      return placeBox(placed, clickBox(placed, sample.point), 0)
    }
    case 'drag-start': {
      if (state.phase !== 'box') return { state }
      const sample = pagePointer(event.pointer, context, lockedPageId(state))
      if (!sample) return { state: { ...state, error: OFF_PAGES_MESSAGE } }
      return {
        state: {
          ...state,
          phase: 'drag',
          page: sample.page,
          dragFrom: sample.point,
          cursor: sample.point,
          error: null,
        },
      }
    }
    case 'drag-end': {
      if (state.phase !== 'drag' || !state.dragFrom) return { state }
      const sample = pagePointer(event.pointer, context, state.page?.pageId ?? null)
      const to = sample?.point ?? state.cursor ?? state.dragFrom
      const from = state.dragFrom
      const dragged = { ...state, phase: 'box' as const }
      const span = inBoxFrame(dragged, from, to)
      if (Math.abs(span.x) < PDF_TEXT_TOOL.minDragMm || Math.abs(span.y) < PDF_TEXT_TOOL.minDragMm)
        return placeBox(dragged, clickBox(dragged, from), 0)
      const box = boxFromCorners(from, to, boxTurn(dragged))
      return placeBox(dragged, box, box.heightMm)
    }
    case 'typed': {
      const typed = textInput(event.input)
      if (typed) {
        if (state.phase !== 'edit') return { state }
        if (typed.commit) return closeEditor(state, typed.content)
        return { state: { ...state, content: typed.content, error: null } }
      }
      const leaderEnd =
        state.leaderEnd && event.input.field === LINE_END_FIELD
          ? asPdfLineEnd(event.input.value)
          : null
      if (leaderEnd) return { state: { ...state, leaderEnd } }
      const leaderEndSizeMm =
        state.leaderEnd && event.input.field === LINE_END_SIZE_FIELD
          ? endSizeOfBarValue(event.input.value)
          : undefined
      if (leaderEndSizeMm !== undefined) return { state: { ...state, leaderEndSizeMm } }
      const style =
        applyStyleField(state.style, event.input.field, event.input.value) ??
        applyFontField(state.style, event.input.field, event.input.value)
      return style ? { state: { ...state, style } } : { state }
    }
    case 'enter':
      // The bar's green button: the open editor's text commits, as ⌘/Ctrl Enter; with nothing
      // placed (or a callout's tip alone) Enter is Done (TF5).
      if (state.phase === 'edit') return closeEditor(state, state.content)
      if (state.phase === 'drag') return { state }
      return { state, done: true }
    // The bar's Discard corner: a callout's tip goes and the tool stays, as Escape there.
    case 'drop-draft':
      return calloutTipPlaced(state) ? { state: restart(state) } : { state }
    case 'step-back':
    case 'step-forward':
    case 'double-click':
      return { state }
    case 'escape':
      // A seeded callout has no tip step to go back to: Escape at its box step ends the run, and
      // during a drag of its box it drops the drag.
      if (state.phase === 'box' && state.seed) return { state, done: true }
      if (state.phase === 'drag' && state.seed)
        return { state: { ...state, phase: 'box', dragFrom: null, error: null } }
      if (state.phase === 'box' && state.kind === 'callout') return { state: restart(state) }
      if (state.phase === 'edit' || state.phase === 'drag')
        return { state: { ...restart(state), edits: state.edits } }
      return { state, done: true }
    case 'finish':
      if (state.phase === 'edit') return { ...closeEditor(state, state.content), done: true }
      return { state: restart(state), done: true }
    case 'cancel':
      return { state: restart(state), done: true }
  }
}

function previewBoxTool(
  state: PdfTextBoxToolState,
  context: PdfToolContext,
): PdfToolPreview | null {
  void context
  const page = state.page
  if (!page) return null
  if (state.phase === 'tip')
    return state.cursor
      ? {
          pageId: page.pageId,
          drafts: [],
          markers: cursorMarkers(state.cursor),
          guides: [],
          measurements: [],
        }
      : null
  if (state.phase === 'edit') {
    // The text shows in the editor; the preview draws the box (grown to the text as typed) and
    // leader without it.
    const draft = draftOf(state, state.content)
    return draft
      ? {
          pageId: page.pageId,
          drafts: [previewMarkup(withoutText(draft))],
          markers: [],
          guides: [],
          measurements: [],
        }
      : null
  }
  const at = state.cursor
  let box: PdfMarkupBox | null = null
  if (state.phase === 'drag' && state.dragFrom && at)
    box = boxFromCorners(state.dragFrom, at, boxTurn(state))
  else if (at) box = clickBox(state, at)
  const drafts =
    box && (state.kind === 'text-box' || state.tip)
      ? [
          previewMarkup(
            state.kind === 'callout' && state.tip
              ? {
                  kind: 'callout',
                  pageId: page.pageId,
                  geometry: {
                    box,
                    ...plainTextFrame(''),
                    leaders: [newLeaderBranch(box, state.tip)],
                    ...leaderEndGeometry(state),
                  },
                  style: state.style,
                }
              : {
                  kind: 'text-box',
                  pageId: page.pageId,
                  geometry: { box, ...plainTextFrame(''), leaders: [] },
                  style: state.style,
                },
          ),
        ]
      : []
  const markers = [
    ...(state.tip ? [{ at: state.tip, role: 'vertex' as const }] : []),
    ...cursorMarkers(at),
  ]
  return { pageId: page.pageId, drafts, markers, guides: [], measurements: [] }
}

const PROMPTS: Record<BoxKind, Record<PdfTextBoxToolState['phase'], string>> = {
  'text-box': {
    tip: '',
    box: 'Click to place a text box, or drag its corners.',
    drag: 'Release to place the text box.',
    edit: 'Type the text. Click outside or press ⌘/Ctrl Enter to finish, Escape to discard.',
  },
  callout: {
    tip: 'Click the point the callout points at.',
    box: 'Click to place the callout text, or drag its box.',
    drag: 'Release to place the callout box.',
    edit: 'Type the text. Click outside or press ⌘/Ctrl Enter to finish, Escape to discard.',
  },
}

/** The text editor a text box or callout run asks for, or null outside its text step. */
export function boxToolEditRequest(state: PdfTextBoxToolState): PdfTextEditRequest | null {
  if (state.phase !== 'edit' || !state.page) return null
  const box = editedBox(state)
  if (!box) return null
  return {
    ...boxEditRequest(
      `${state.kind}:${state.edits}`,
      state.page.pageId,
      { ...plainTextFrame(''), box, content: state.content },
      styleFont(state.style),
      state.kind === 'callout' ? 'Callout text' : 'Text box text',
    ),
    ...boxTextSurface(state.style),
  }
}

/** The prompt of a seeded callout's box step. */
export const SEEDED_CALLOUT_PROMPT =
  'Click to place the callout with the selected text, or drag its box.'

function boxTool(
  kind: BoxKind,
  label: string,
  keys: string,
  seed: PdfCalloutSeed | null = null,
): PdfHostedTool<PdfTextBoxToolState> {
  const begin = (context: PdfToolContext): PdfTextBoxToolState => {
    const fresh: PdfTextBoxToolState = {
      kind,
      phase: firstPhase(kind),
      style: context.styles.read(kind),
      ...(kind === 'callout'
        ? {
            leaderEnd: toolLeaderEnd(context.styles, kind),
            leaderEndSizeMm: toolLeaderEndSize(context.styles, kind),
          }
        : {}),
      page: null,
      tip: null,
      dragFrom: null,
      cursor: null,
      box: null,
      minHeightMm: 0,
      content: EMPTY_CONTENT,
      edits: 0,
      error: null,
    }
    // A seed whose page the pane does not show, or without text, starts the tool as ever.
    const slot = seed ? context.stack.byId.get(seed.pageId) : undefined
    const content = seed ? richTextFromPlain<PdfFontFamily>(seed.text) : null
    if (!seed || !slot || !content || !hasRichTextContent(content)) return fresh
    return { ...fresh, phase: 'box', page: toolPageOf(slot), tip: { ...seed.tip }, seed: content }
  }
  return {
    id: `pdf-${kind}`,
    kind,
    label,
    traits: PDF_DRAWING_TRAITS,
    begin,
    reduce: reduceBoxTool,
    preview: previewBoxTool,
    busy: (state) => state.phase !== firstPhase(kind),
    statusRow: (state) => ({
      label: `${label} tool`,
      className: `pdf-tool-status pdf-${kind}-tool-status`,
      slot: 'after',
      title: label,
      keys,
      prompt:
        state.seed && state.phase === 'box' ? SEEDED_CALLOUT_PROMPT : PROMPTS[kind][state.phase],
      error: state.error,
      ...endButtons({ tool: label.toLowerCase(), draft: boxToolDraftButtons(state) }),
      row: {
        fields: [
          ...styleStatusFields(state.style, toolStyleOptions(kind)),
          ...(state.leaderEnd
            ? [
                lineEndStatusField(
                  LINE_END_FIELD,
                  'End',
                  barValue(state.leaderEnd),
                  barValue(state.leaderEndSizeMm ?? null),
                  lineEndSizeMm(state.style.lineWidthMm),
                ),
              ]
            : []),
          textStyleStatusField(styleFont(state.style)),
        ],
      },
    }),
  }
}

/** Text box (`W`, `TX`). */
export const pdfTextBoxTool = boxTool('text-box', 'Text box', 'TX')
/** Callout (`Q`, `TC`). */
export const pdfCalloutTool = boxTool('callout', 'Callout', 'TC')

/**
 * The callout tool started with its leader's tip and its text (Callout on a text selection): the
 * same tool from its box step, the click or drag that places the box committing the callout. It
 * runs under the callout tool's id, so the toolbar and the bar show it as Callout.
 */
export const pdfCalloutToolFrom = (seed: PdfCalloutSeed): PdfHostedTool<PdfTextBoxToolState> =>
  boxTool('callout', 'Callout', 'TC', seed)

/**
 * A text box or callout tool whose editor opens with `content` (a Tool Chest Draw tool's starting
 * text, item views IV-3): each time a run reaches its text step with nothing typed, the text starts
 * as `content`. A blank `content` leaves the tool as it is.
 */
export function withBoxStartText(
  tool: PdfHostedTool<PdfTextBoxToolState>,
  content: PdfRichText,
): PdfHostedTool<PdfTextBoxToolState> {
  if (!hasRichTextContent(content)) return tool
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context)
      const next = step.state
      if (next.phase === 'edit' && state.phase !== 'edit' && !hasRichTextContent(next.content))
        return { ...step, state: { ...next, content: structuredClone(content) } }
      return step
    },
  }
}
