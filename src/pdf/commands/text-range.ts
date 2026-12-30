/**
 * Formatting part of a text box's or callout's text (P1 `format_text` with a range): the characters
 * `from` to `to` of the plain text (paragraphs joined by one `\n`, list markers not counted) take
 * character values, and the paragraphs the range touches take paragraph values. The rich editor
 * formats its own selection in ProseMirror; this is the same result on the saved shape, for callers
 * without an editor. Formatting the whole text goes through the format painter
 * (`paintTextFormatMutation`), which also sets the whole-text font.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { RichListKind } from '../../model/rich-text'
import type { PdfDocument } from '../model/document'
import type {
  PdfFontFamily,
  PdfParagraph,
  PdfRichText,
  PdfTextAlign,
  PdfTextRun,
} from '../model/markup'
import { markupsById, refuse, setMarkupContentMutation } from './markups'
import { isTextFrameMarkup, NOT_A_TEXT_FRAME_MESSAGE } from './text-format'

/** Character and paragraph values; absent values are left as they are. */
export interface PdfTextFormat {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  family?: PdfFontFamily
  sizePt?: number
  /** `#rrggbb`. */
  color?: string
  /** `#rrggbb`, or null to clear. */
  highlight?: string | null
  align?: PdfTextAlign
  lineSpacing?: number
  spaceBeforePt?: number
  spaceAfterPt?: number
  /** A bulleted or numbered list (level 0), or null for none. */
  list?: RichListKind | null
}

/** Character offsets in the plain text, `from` included, `to` excluded. */
export interface PdfTextRange {
  from: number
  to: number
}

const RUN_KEYS = ['bold', 'italic', 'underline', 'strike', 'family', 'sizePt', 'color'] as const

const hasRunFormat = (format: PdfTextFormat) =>
  RUN_KEYS.some((key) => format[key] !== undefined) || format.highlight !== undefined

function formatRun(run: PdfTextRun, format: PdfTextFormat): PdfTextRun {
  const next: PdfTextRun = { ...run }
  for (const key of RUN_KEYS)
    if (format[key] !== undefined) (next as unknown as Record<string, unknown>)[key] = format[key]
  if (format.highlight !== undefined) {
    if (format.highlight) next.highlight = format.highlight.toLowerCase()
    else delete next.highlight
  }
  if (next.color) next.color = next.color.toLowerCase()
  return next
}

function formatParagraph(paragraph: PdfParagraph, format: PdfTextFormat): PdfParagraph {
  const next: PdfParagraph = { ...paragraph }
  if (format.align !== undefined) next.align = format.align
  if (format.lineSpacing !== undefined) next.lineSpacing = format.lineSpacing
  if (format.spaceBeforePt !== undefined) next.spaceBeforePt = format.spaceBeforePt
  if (format.spaceAfterPt !== undefined) next.spaceAfterPt = format.spaceAfterPt
  if (format.list !== undefined) {
    if (format.list) next.list = { kind: format.list, level: paragraph.list?.level ?? 0 }
    else delete next.list
  }
  return next
}

/** The runs of `runs` with `[from, to)` (offsets in the paragraph) formatted, split as needed. */
function formatRuns(runs: readonly PdfTextRun[], from: number, to: number, format: PdfTextFormat) {
  const out: PdfTextRun[] = []
  let at = 0
  for (const run of runs) {
    const start = at
    const end = at + run.text.length
    at = end
    const a = Math.max(from, start)
    const b = Math.min(to, end)
    if (a >= b) {
      out.push(run)
      continue
    }
    if (a > start) out.push({ ...run, text: run.text.slice(0, a - start) })
    out.push(formatRun({ ...run, text: run.text.slice(a - start, b - start) }, format))
    if (b < end) out.push({ ...run, text: run.text.slice(b - start) })
  }
  return out
}

/**
 * `content` with `format` on `range` (null: the whole text). Not normalized: the markup's command
 * normalizes against its font. Throws a refusal for a range outside the text.
 */
export function formattedContent(
  content: PdfRichText,
  range: PdfTextRange | null,
  format: PdfTextFormat,
): PdfRichText {
  const lengths = content.paragraphs.map((p) => p.runs.reduce((n, run) => n + run.text.length, 0))
  const total = lengths.reduce((n, length) => n + length, 0) + lengths.length - 1
  const from = range?.from ?? 0
  const to = range?.to ?? total
  if (from < 0 || to > total || from > to)
    refuse(`The range must lie within the text (0 to ${total} characters).`)
  let start = 0
  const paragraphs = content.paragraphs.map((paragraph, index) => {
    const end = start + lengths[index]
    const own = { from: from - start, to: to - start }
    const touched = range === null || (from <= end && to >= start)
    start = end + 1
    if (!touched) return paragraph
    const formatted = formatParagraph(paragraph, format)
    return hasRunFormat(format)
      ? { ...formatted, runs: formatRuns(paragraph.runs, own.from, own.to, format) }
      : formatted
  })
  return { paragraphs }
}

/**
 * Formats `range` of the text boxes and callouts `ids` in one step (each through
 * `setMarkupContentMutation`, so locked markups refuse and a Grow box grows to its text). Other
 * kinds refuse.
 */
export function formatTextRangeMutation(
  ids: readonly string[],
  range: PdfTextRange | null,
  format: PdfTextFormat,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markups = markupsById(candidate, ids)
    if (!markups.every(isTextFrameMarkup)) refuse(NOT_A_TEXT_FRAME_MESSAGE)
    for (const markup of markups) {
      if (!isTextFrameMarkup(markup)) continue
      setMarkupContentMutation(markup.id, formattedContent(markup.geometry.content, range, format))(
        candidate,
        base,
      )
    }
  }
}
