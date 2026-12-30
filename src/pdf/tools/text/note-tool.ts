/**
 * Note tool (`TN`, PDF-2 brief, P2-i): a click places the note icon with its top-left corner at the
 * click (moved so the icon stays on the page) and opens its popup at the default box with the
 * cursor in the text: the rich editor runs inside the popup (`notePopupEditRequest`), the bar and
 * the Inspector's Text section format while typing. Closing the editor with text (click outside,
 * ⌘/Ctrl Enter) commits the note with its popup open (Q2) and ends the tool; Escape discards; with
 * no text nothing is committed (P2-a). Pure.
 */
import type { Point2 } from '../../../geometry/vec2'
import { hasRichTextContent, normalizeRichText } from '../../../model/rich-text'
import { MARKUP_GEOMETRY } from '../../markups/geometry/policy'
import type { PdfMarkup, PdfMarkupStyle, PdfRichText } from '../../model/markup'
import {
  closedNotePopup,
  DEFAULT_NOTE_ICON,
  defaultNotePopupBox,
  noteContentFromPlain,
  noteFontOf,
  notePopupColorOf,
} from '../../model/note'
import {
  applyNoteStyleField,
  noteIconStatusField,
  notePopupColorStatusField,
} from '../note-bar-fields'
import {
  applyStyleField,
  barValue,
  endButtons,
  OFF_PAGES_MESSAGE,
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolPage,
  type PdfToolStep,
  pagePointer,
  styleStatusFields,
  toolStyleOptions,
} from '../common'
import {
  applyFontField,
  cursorMarkers,
  previewMarkup,
  textEditButtons,
  textInput,
  textStyleStatusField,
} from './shared'

export interface PdfNoteToolState {
  phase: 'place' | 'edit'
  style: PdfMarkupStyle
  page: PdfToolPage | null
  cursor: Point2 | null
  anchor: Point2 | null
  /** `edit`: the text as typed (rich; plain text arrives as one paragraph per line). */
  content: PdfRichText
  edits: number
  error: string | null
}

/** The icon's top-left corner for a click, moved so the whole icon lies on the page. */
export function noteAnchorOnPage(
  at: Point2,
  page: Pick<PdfToolPage, 'widthMm' | 'heightMm'>,
): Point2 {
  const s = MARKUP_GEOMETRY.noteIconMm
  return {
    x: Math.min(Math.max(at.x, 0), Math.max(page.widthMm - s, 0)),
    y: Math.min(Math.max(at.y, Math.min(s, page.heightMm)), page.heightMm),
  }
}

const EMPTY_CONTENT: PdfRichText = noteContentFromPlain('')

const restart = (state: PdfNoteToolState): PdfNoteToolState => ({
  ...state,
  phase: 'place',
  page: null,
  anchor: null,
  content: EMPTY_CONTENT,
  error: null,
})

/**
 * A note as the tool commits it: the icon's top-left corner at `anchor` (on the page, see
 * `noteAnchorOnPage`), its text (plain text as one paragraph per line; rich content normalized
 * against the note's font) and its popup at the default box beside the icon, closed unless `open`
 * (the tool's own note stays open after placing). Also what Note on a text selection makes.
 */
export function noteDraft(
  page: Pick<PdfToolPage, 'pageId' | 'widthMm' | 'heightMm'>,
  anchor: Point2,
  text: string | PdfRichText,
  style: PdfMarkupStyle,
  open = false,
): PdfMarkupDraft {
  const content =
    typeof text === 'string'
      ? noteContentFromPlain(text)
      : normalizeRichText(text, noteFontOf(style))
  return {
    kind: 'note',
    pageId: page.pageId,
    geometry: {
      anchor,
      content,
      popup: { ...closedNotePopup(defaultNotePopupBox(anchor, page)), open },
    },
    style: structuredClone(style),
  }
}

/** The note being placed, its popup open (Q2), with `content`; null before it is placed. */
function draftOf(state: PdfNoteToolState, content: PdfRichText): PdfMarkupDraft | null {
  if (!state.page || !state.anchor) return null
  return noteDraft(state.page, state.anchor, content, state.style, true)
}

function closeEditor(state: PdfNoteToolState, content: PdfRichText): PdfToolStep<PdfNoteToolState> {
  const draft = hasRichTextContent(content) ? draftOf(state, content) : null
  return draft ? { state: restart(state), commit: [draft], done: true } : { state: restart(state) }
}

/**
 * The placed note as its popup's rich editor reads it (`notePopupEditRequest` in `./index`, N9)
 * and the editor's key, or null before the note is placed.
 */
export function noteToolEditTarget(
  state: PdfNoteToolState,
): { markup: PdfMarkup; key: string } | null {
  if (state.phase !== 'edit') return null
  const draft = draftOf(state, state.content)
  return draft ? { markup: previewMarkup(draft), key: `note:${state.edits}` } : null
}

export const pdfNoteTool: PdfHostedTool<PdfNoteToolState> = {
  id: 'pdf-note',
  kind: 'note',
  label: 'Note',
  traits: PDF_DRAWING_TRAITS,
  begin: (context) => ({
    phase: 'place',
    style: context.styles.read('note'),
    page: null,
    cursor: null,
    anchor: null,
    content: EMPTY_CONTENT,
    edits: 0,
    error: null,
  }),
  reduce(state, event, context) {
    switch (event.type) {
      case 'move':
      case 'drag': {
        if (state.phase === 'edit') return { state }
        const sample = pagePointer(event.pointer, context, null)
        return { state: { ...state, page: sample?.page ?? null, cursor: sample?.point ?? null } }
      }
      case 'click': {
        if (state.phase === 'edit') return { state }
        const sample = pagePointer(event.pointer, context, null)
        if (!sample) return { state: { ...state, error: OFF_PAGES_MESSAGE } }
        return {
          state: {
            ...state,
            phase: 'edit',
            page: sample.page,
            anchor: noteAnchorOnPage(sample.point, sample.page),
            content: EMPTY_CONTENT,
            edits: state.edits + 1,
            error: null,
          },
        }
      }
      case 'typed': {
        const typed = textInput(event.input)
        if (typed) {
          if (state.phase !== 'edit') return { state }
          if (typed.commit) return closeEditor(state, typed.content)
          return { state: { ...state, content: typed.content } }
        }
        const style =
          applyStyleField(state.style, event.input.field, event.input.value) ??
          applyNoteStyleField(state.style, event.input.field, event.input.value) ??
          (state.phase === 'edit'
            ? applyFontField(
                { ...state.style, font: noteFontOf(state.style) },
                event.input.field,
                event.input.value,
              )
            : null)
        return style ? { state: { ...state, style } } : { state }
      }
      case 'enter':
        // The bar's green button: Finish note commits the text, as ⌘/Ctrl Enter; with no note
        // placed Enter is Done and the tool ends (TF5).
        return state.phase === 'edit' ? closeEditor(state, state.content) : { state, done: true }
      case 'escape':
        return state.phase === 'edit' ? { state: restart(state) } : { state, done: true }
      case 'finish':
        return state.phase === 'edit'
          ? { ...closeEditor(state, state.content), done: true }
          : { state: restart(state), done: true }
      case 'cancel':
        return { state: restart(state), done: true }
      default:
        return { state }
    }
  },
  preview(state) {
    if (!state.page) return null
    const anchor =
      state.anchor ?? (state.cursor ? noteAnchorOnPage(state.cursor, state.page) : null)
    if (!anchor) return null
    // While typing, the popup is drawn open without its text (the editor shows it).
    const draft = state.anchor
      ? draftOf(state, EMPTY_CONTENT)
      : noteDraft(state.page, anchor, EMPTY_CONTENT, state.style)
    return {
      pageId: state.page.pageId,
      drafts: draft ? [previewMarkup(draft)] : [],
      markers: state.phase === 'place' ? cursorMarkers(state.cursor) : [],
      guides: [],
      measurements: [],
    }
  },
  busy: (state) => state.phase === 'edit',
  statusRow: (state) => ({
    label: 'Note tool',
    className: 'pdf-tool-status pdf-note-tool-status',
    slot: 'after',
    title: 'Note',
    keys: 'TN',
    prompt:
      state.phase === 'edit'
        ? 'Type the note. Click outside or press ⌘/Ctrl Enter to finish, Escape to discard.'
        : 'Click to place a note.',
    error: state.error,
    ...endButtons({ tool: 'note', draft: state.phase === 'edit' ? textEditButtons('note') : null }),
    // pdf-notes.md, N12: Icon, Color (the icon's and the title bar's), Opacity and Popup color;
    // the text style row while the text is typed.
    row: {
      fields: [
        noteIconStatusField(barValue(state.style.noteIcon ?? DEFAULT_NOTE_ICON)),
        ...styleStatusFields(state.style, toolStyleOptions('note')),
        notePopupColorStatusField(barValue(notePopupColorOf(state.style))),
        ...(state.phase === 'edit' ? [textStyleStatusField(noteFontOf(state.style))] : []),
      ],
    },
  }),
}
