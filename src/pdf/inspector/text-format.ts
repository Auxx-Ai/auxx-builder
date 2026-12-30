/**
 * Rich text formatting shared by the format bar and the Inspector's Text section: the open editor's
 * resolved format as field states (Mixed where the selection differs), the labels and limits of the
 * text fields, and the format painter's pick-up from and paint onto the editor's selection.
 *
 * Only types come from the editor modules: ProseMirror loads with the first edit, never with the
 * Inspector.
 */
import {
  FONT_FAMILY_OPTIONS as FAMILY_OPTIONS,
  fontFamilyLabel,
} from '../../geometry/font-family-options'
import type { RICH_TEXT_MIXED, RichTextFormat } from '../../ui/rich-text-commands'
import type { RichTextEditorHandle } from '../../ui/rich-text-editor'
import { PAINTED_RUN_KEYS, type PdfTextFormatSample } from '../commands/text-format'
import {
  PDF_FONT_FAMILIES,
  PDF_TEXT_FITS,
  PDF_TEXT_VERTICAL_ALIGNMENTS,
  type PdfFontFamily,
  type PdfTextFit,
  type PdfTextVerticalAlign,
} from '../model/markup'
import type { PdfFieldState } from './markup-fields'

/** The editor's Mixed marker (`RICH_TEXT_MIXED`), compared without loading the editor. */
const MIXED: typeof RICH_TEXT_MIXED = 'mixed'

type Mixed<T> = T | typeof RICH_TEXT_MIXED

/** One value of the editor's format as a field state. */
export const formatState = <T>(value: Mixed<T>): PdfFieldState<T> =>
  value === MIXED ? { value: undefined, mixed: true } : { value: value as T, mixed: false }

/** The families' names, as the builder's (`font-family-options.ts`). */
export const FONT_FAMILY_LABELS: Readonly<Record<PdfFontFamily, string>> = Object.freeze(
  Object.fromEntries(
    PDF_FONT_FAMILIES.map((family) => [family, fontFamilyLabel(family)]),
  ) as Record<PdfFontFamily, string>,
)
/** The families as plain choices; the Font pickers draw them grouped (`FontFamilySelect`). */
export const FONT_FAMILY_OPTIONS = FAMILY_OPTIONS.map(({ value, label }) => ({ value, label }))

export const TEXT_FIT_LABELS: Readonly<Record<PdfTextFit, string>> = {
  grow: 'Grow to fit',
  fixed: 'Fixed',
}
export const TEXT_FIT_OPTIONS = PDF_TEXT_FITS.map((value) => ({
  value,
  label: TEXT_FIT_LABELS[value],
}))
export const VERTICAL_ALIGN_LABELS: Readonly<Record<PdfTextVerticalAlign, string>> = {
  top: 'Top',
  middle: 'Middle',
  bottom: 'Bottom',
}
export const VERTICAL_ALIGN_OPTIONS = PDF_TEXT_VERTICAL_ALIGNMENTS.map((value) => ({
  value,
  label: VERTICAL_ALIGN_LABELS[value],
}))

/** Line spacing as typed: a multiple of the font's line height (the shared format bar's). */
export { RICH_TEXT_LINE_SPACING_LIMITS as LINE_SPACING_LIMITS } from '../../ui/rich-text-format-bar'

/** The largest padding the Inspector takes, pt. */
export const MAX_TEXT_PADDING_PT = 72

/** The format at the editor's cursor or selection as a painter sample (Mixed values left out). */
export function formatSampleOfEditor(format: RichTextFormat): PdfTextFormatSample {
  const character: PdfTextFormatSample['character'] = {}
  for (const key of PAINTED_RUN_KEYS)
    if (format[key] !== MIXED) (character as Record<string, unknown>)[key] = format[key]
  if (format.highlight !== MIXED) character.highlight = format.highlight
  if (format.script !== MIXED) character.script = format.script
  const paragraph: PdfTextFormatSample['paragraph'] = {}
  if (format.align !== MIXED) paragraph.align = format.align
  if (format.lineSpacing !== MIXED) paragraph.lineSpacing = format.lineSpacing
  if (format.spaceBeforePt !== MIXED) paragraph.spaceBeforePt = format.spaceBeforePt
  if (format.spaceAfterPt !== MIXED) paragraph.spaceAfterPt = format.spaceAfterPt
  return { character, paragraph }
}

/** The editor commands painting `sample` onto the selected characters and paragraphs. */
export function paintEditorSelection(
  editor: Pick<RichTextEditorHandle, 'setRunValue' | 'setParagraph'>,
  sample: PdfTextFormatSample,
): void {
  const { character, paragraph } = sample
  for (const key of PAINTED_RUN_KEYS)
    if (character[key] !== undefined) editor.setRunValue(key, character[key])
  if (character.highlight !== undefined)
    editor.setRunValue('highlight', character.highlight ?? undefined)
  if (character.script !== undefined) editor.setRunValue('script', character.script ?? undefined)
  const values: Parameters<RichTextEditorHandle['setParagraph']>[0] = {}
  if (paragraph.align !== undefined) values.align = paragraph.align
  if (paragraph.lineSpacing !== undefined) values.lineSpacing = paragraph.lineSpacing
  if (paragraph.spaceBeforePt !== undefined) values.spaceBeforePt = paragraph.spaceBeforePt || null
  if (paragraph.spaceAfterPt !== undefined) values.spaceAfterPt = paragraph.spaceAfterPt || null
  if (Object.keys(values).length) editor.setParagraph(values)
}
