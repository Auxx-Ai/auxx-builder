/**
 * A text box's or callout's whole-markup font applied to its text, and a type's padding applied
 * with the same refit: the one rule shared by a direct font edit (`applyStylePatch`) and a markup
 * type's font (`writeMarkupField`, so type edits, Reset to type and Set type), kept out of
 * `commands/` so the type chain in `model/` can use it.
 */
import { normalizeRichText } from '../../model/rich-text'
import {
  defaultMarkupStyle,
  type PdfMarkup,
  type PdfMarkupFont,
  type PdfRichText,
} from '../model/markup'
import { withFrameBox } from './geometry/leaders'
import { boxFittedToContent, richTextBoxHeightMm } from './geometry/text'

/** The run flags a whole-markup write sets on every run. */
const WHOLE_TEXT_FLAGS = ['bold', 'italic', 'underline', 'strike'] as const
/** The run values a whole-markup family or size replaces (TF3). */
const WHOLE_TEXT_FACE = ['family', 'sizePt'] as const
type ClearedRunKey = (typeof WHOLE_TEXT_FLAGS)[number] | (typeof WHOLE_TEXT_FACE)[number]

/** A Grow box within this of its text's height fits it, mm: it follows its text both ways. */
const FITTED_TOLERANCE_MM = 0.01

/** `content` with `keys` cleared on every run, normalized against `font`. */
function contentWithout(
  content: PdfRichText,
  font: PdfMarkupFont,
  keys: readonly ClearedRunKey[],
): PdfRichText {
  const stripped: PdfRichText = keys.length
    ? {
        paragraphs: content.paragraphs.map((paragraph) => ({
          ...paragraph,
          runs: paragraph.runs.map((run) => {
            const next = { ...run }
            for (const key of keys) delete next[key]
            return next
          }),
        })),
      }
    : content
  return normalizeRichText(stripped, font)
}

/**
 * A text box's or callout's content after its whole-markup font changed by `font`: bold, italic,
 * underline or strikethrough set on the whole markup clears that flag on every run, so the whole
 * text takes it (as Word and Bluebeam); the other properties change the runs that do not override
 * them. The content is normalized against the new font (overrides equal to it are dropped).
 */
export function contentAfterFontChange(
  content: PdfRichText,
  font: PdfMarkupFont,
  changed: Partial<PdfMarkupFont>,
): PdfRichText {
  return contentWithout(
    content,
    font,
    WHOLE_TEXT_FLAGS.filter((key) => changed[key] !== undefined),
  )
}

/**
 * Sets `font` as `markup`'s whole-markup font (in place) and rewrites a text box's or callout's
 * text to match:
 * - **A direct edit** (`changed`, the patch's values): each of family, size, bold, italic,
 *   underline and strikethrough it sets is cleared on every run, so the whole text takes it.
 * - **A type's font** (no `changed`, TF3): every run's family and size give way to the font's;
 *   run bold, italic and the rest set in the editor are kept, so a type never strips a word's bold.
 *
 * The runs are normalized against the new font, and a Grow box is refit: one that fit its text
 * follows it, growing or shrinking; one the user made taller keeps that height unless its text
 * now needs more. A Fixed box keeps its size.
 */
export function applyMarkupFont(
  markup: PdfMarkup,
  font: PdfMarkupFont,
  changed?: Partial<PdfMarkupFont>,
): void {
  if (markup.kind !== 'text-box' && markup.kind !== 'callout') {
    markup.style.font = font
    return
  }
  const before = markup.style.font ?? (defaultMarkupStyle(markup.kind).font as PdfMarkupFont)
  const { geometry } = markup
  const fitted =
    geometry.fit === 'grow' &&
    Math.abs(richTextBoxHeightMm(geometry, before) - geometry.box.heightMm) <= FITTED_TOLERANCE_MM
  markup.style.font = font
  const cleared: readonly ClearedRunKey[] = changed
    ? [...WHOLE_TEXT_FACE, ...WHOLE_TEXT_FLAGS].filter((key) => changed[key] !== undefined)
    : WHOLE_TEXT_FACE
  const content = contentWithout(geometry.content, font, cleared)
  const next = { ...geometry, content }
  markup.geometry = withFrameBox(
    next,
    boxFittedToContent(next, font, fitted ? 0 : geometry.box.heightMm),
  )
}

/**
 * Sets a text box's or callout's padding (in place) as a type's `paddingMm`, refitting a Grow box
 * as `applyMarkupFont` does: one that fit its text follows it, one made taller keeps its height
 * unless its text now needs more. A Fixed box keeps its size.
 */
export function applyMarkupPadding(markup: PdfMarkup, paddingMm: number): void {
  if (markup.kind !== 'text-box' && markup.kind !== 'callout') return
  const font = markup.style.font ?? (defaultMarkupStyle(markup.kind).font as PdfMarkupFont)
  const { geometry } = markup
  const fitted =
    geometry.fit === 'grow' &&
    Math.abs(richTextBoxHeightMm(geometry, font) - geometry.box.heightMm) <= FITTED_TOLERANCE_MM
  const next = { ...geometry, paddingMm }
  markup.geometry = withFrameBox(
    next,
    boxFittedToContent(next, font, fitted ? 0 : geometry.box.heightMm),
  )
}
