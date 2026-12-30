/**
 * Text highlight tool (`H`, `TH`, PDF-2 brief, P2-i), with underline and strikeout as its options
 * (`variant` in the bar): a drag over the page's text selects the characters between the press and
 * the release in reading order; on release one `text-markup` with a quad per run and the covered
 * text is committed and the tool stays on for the next passage. A page without text refuses with
 * the reason; while its text is still being read the drag is refused until it has loaded. Pure;
 * the page text comes through a `PdfPageTextPort`.
 */
import type { Point2 } from '../../../geometry/vec2'
import {
  PDF_TEXT_MARKUP_VARIANTS,
  type PdfMarkupStyle,
  type PdfTextMarkupVariant,
} from '../../model/markup'
import {
  applyStyleField,
  endButtons,
  OFF_PAGES_MESSAGE,
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolPage,
  pagePointer,
  styleStatusFields,
  toolStyleOptions,
} from '../common'
import { rememberedToolMode } from '../tool-mode-memory'
import type { PdfPageTextPort } from './page-text'
import { cursorMarkers, previewMarkup } from './shared'
import {
  pageHasText,
  type RunOffsets,
  selectTextBetween,
  type TextSelection,
} from './text-selection'

const TEXT_MARKUP_TOOL_ID = 'pdf-text-markup'

export const NO_PAGE_TEXT_MESSAGE = 'This page has no text to mark up.'
export const PAGE_TEXT_LOADING_MESSAGE = 'Reading the page’s text. Drag again in a moment.'

export interface PdfTextMarkupToolState {
  phase: 'idle' | 'drag'
  variant: PdfTextMarkupVariant
  style: PdfMarkupStyle
  page: PdfToolPage | null
  from: Point2 | null
  cursor: Point2 | null
  error: string | null
}

const VARIANT_FIELD = 'variant'
const VARIANT_LABELS: Record<PdfTextMarkupVariant, string> = {
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'Strikeout',
}

const idle = (state: PdfTextMarkupToolState): PdfTextMarkupToolState => ({
  ...state,
  phase: 'idle',
  from: null,
})

/**
 * The text markup over a selection of `page`'s text (a drag of this tool, or the Select text
 * tool's selection for its Highlight, Underline and Strikeout commands), or null when it covers
 * no text.
 */
export function textMarkupDraft(
  selection: TextSelection,
  page: Pick<PdfToolPage, 'pageId'>,
  variant: PdfTextMarkupVariant,
  style: PdfMarkupStyle,
): PdfMarkupDraft | null {
  if (!selection.quads.length) return null
  return {
    kind: 'text-markup',
    pageId: page.pageId,
    geometry: { variant, quads: selection.quads, text: selection.text, note: null },
    style: structuredClone(style),
  }
}

/**
 * The text highlight tool over a page text port. `offsets`: the app's measured character offsets,
 * shared with the Select text tool so both place carets and quads alike; absent: the even split.
 */
export function createPdfTextMarkupTool(
  text: PdfPageTextPort,
  offsets?: RunOffsets,
): PdfHostedTool<PdfTextMarkupToolState> {
  const draftOf = (state: PdfTextMarkupToolState): PdfMarkupDraft | null => {
    if (!state.page || !state.from || !state.cursor) return null
    const runs = text.runs(state.page.pageId)
    if (!runs) return null
    const selection = selectTextBetween(runs, state.from, state.cursor, offsets)
    return textMarkupDraft(selection, state.page, state.variant, state.style)
  }
  return {
    id: TEXT_MARKUP_TOOL_ID,
    kind: 'text-markup',
    label: 'Text highlight',
    traits: PDF_DRAWING_TRAITS,
    begin: (context) => ({
      phase: 'idle',
      variant:
        rememberedToolMode(context.toolModes, TEXT_MARKUP_TOOL_ID, PDF_TEXT_MARKUP_VARIANTS) ??
        'highlight',
      style: context.styles.read('text-markup'),
      page: null,
      from: null,
      cursor: null,
      error: null,
    }),
    reduce(state, event, context) {
      switch (event.type) {
        case 'move': {
          const sample = pagePointer(event.pointer, context, null)
          return { state: { ...state, page: sample?.page ?? null, cursor: sample?.point ?? null } }
        }
        case 'drag-start': {
          const sample = pagePointer(event.pointer, context, null)
          if (!sample) return { state: { ...state, error: OFF_PAGES_MESSAGE } }
          const runs = text.runs(sample.page.pageId)
          if (!runs) return { state: { ...state, error: PAGE_TEXT_LOADING_MESSAGE } }
          if (!pageHasText(runs)) return { state: { ...state, error: NO_PAGE_TEXT_MESSAGE } }
          return {
            state: {
              ...state,
              phase: 'drag',
              page: sample.page,
              from: sample.point,
              cursor: sample.point,
              error: null,
            },
          }
        }
        case 'drag': {
          if (state.phase !== 'drag') return { state }
          const sample = pagePointer(event.pointer, context, state.page?.pageId ?? null)
          return { state: sample ? { ...state, cursor: sample.point } : state }
        }
        case 'drag-end': {
          if (state.phase !== 'drag') return { state }
          const sample = pagePointer(event.pointer, context, state.page?.pageId ?? null)
          const done = { ...state, cursor: sample?.point ?? state.cursor }
          const draft = draftOf(done)
          return draft ? { state: idle(done), commit: [draft] } : { state: idle(done) }
        }
        case 'click': {
          const sample = pagePointer(event.pointer, context, null)
          if (!sample) return { state: { ...state, error: OFF_PAGES_MESSAGE } }
          const runs = text.runs(sample.page.pageId)
          if (runs && !pageHasText(runs))
            return { state: { ...state, error: NO_PAGE_TEXT_MESSAGE } }
          return { state: { ...state, error: null } }
        }
        case 'typed': {
          if (event.input.field === VARIANT_FIELD) {
            const variant = String(event.input.value)
            if (!(PDF_TEXT_MARKUP_VARIANTS as readonly string[]).includes(variant)) return { state }
            context.toolModes?.set(TEXT_MARKUP_TOOL_ID, variant)
            return { state: { ...state, variant: variant as PdfTextMarkupVariant } }
          }
          const style = applyStyleField(state.style, event.input.field, event.input.value)
          return style ? { state: { ...state, style } } : { state }
        }
        // With no drag under way Enter is the bar's Done: the tool ends.
        case 'enter':
          return state.phase === 'drag' ? { state } : { state, done: true }
        case 'escape':
          return state.phase === 'drag' ? { state: idle(state) } : { state, done: true }
        case 'finish':
        case 'cancel':
          return { state: idle(state), done: true }
        default:
          return { state }
      }
    },
    preview(state) {
      if (!state.page) return null
      const draft = state.phase === 'drag' ? draftOf(state) : null
      return {
        pageId: state.page.pageId,
        drafts: draft ? [previewMarkup(draft)] : [],
        markers: cursorMarkers(state.cursor),
        guides: [],
        measurements: [],
      }
    },
    busy: (state) => state.phase === 'drag',
    statusRow: (state) => ({
      label: 'Text highlight tool',
      className: 'pdf-tool-status pdf-text-markup-tool-status',
      slot: 'after',
      title: VARIANT_LABELS[state.variant],
      keys: 'TH',
      prompt:
        state.phase === 'drag'
          ? 'Release to mark up the selected text.'
          : 'Drag over the text to mark up.',
      error: state.error,
      // A drag is the only draft, and the pointer is busy with it: Cancel and Done (TF2, TF4).
      ...endButtons({ tool: 'text highlight', draft: null }),
      row: {
        fields: [
          {
            kind: 'choice',
            field: VARIANT_FIELD,
            label: 'Markup',
            // Picture tiles (Tier 1): `GR-C1`'s text markup drawings.
            as: 'gallery',
            value: state.variant,
            options: PDF_TEXT_MARKUP_VARIANTS.map((variant) => ({
              value: variant,
              label: VARIANT_LABELS[variant],
              tooltip: VARIANT_LABELS[variant],
              picture: `text-markup/${variant}`,
            })),
          },
          ...styleStatusFields(state.style, toolStyleOptions('text-markup')),
        ],
      },
    }),
  }
}
