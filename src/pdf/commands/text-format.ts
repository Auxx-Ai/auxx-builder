/**
 * The format painter's model (`FP`): a format picked up from a text box or callout (or from the
 * characters at the cursor while editing) and painted onto other text boxes and callouts, one undo
 * step per markup.
 *
 * A sample holds three parts, each optional field absent where it is not known (a Mixed value of
 * the editor's selection):
 * - **character**: the resolved family, size, bold, italic, underline, strikethrough, colour,
 *   highlight and script of the source's first run (or of the cursor);
 * - **paragraph**: alignment, line spacing and space before and after of the source's first
 *   paragraph (or of the paragraphs at the cursor);
 * - **box**: only from a markup: Grow or Fixed, vertical alignment, padding, and the border and
 *   fill (line colour, fill colour, opacity, line width and pattern).
 *
 * Painting a whole markup (`paintedMarkup`) makes the character and paragraph values its whole-text
 * font and clears the runs' and paragraphs' own values of the same properties, so the whole text
 * takes them; a highlight is set on (or cleared from) every run. Script is not painted onto a whole
 * markup (a superscript box is never meant), only onto selected characters. Lists stay as they are.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfLinePattern } from '../../model/sketch'
import { normalizeRichText, type RichScript } from '../../model/rich-text'
import type { PdfDocument } from '../model/document'
import type {
  PdfFontFamily,
  PdfMarkup,
  PdfMarkupFont,
  PdfMarkupOfKind,
  PdfParagraph,
  PdfTextAlign,
  PdfTextFit,
  PdfTextRun,
  PdfTextVerticalAlign,
} from '../model/markup'
import {
  type MarkupCommandOptions,
  markupCommandTime,
  markupsById,
  refuse,
  refuseLocked,
} from './markups'

/** A text box or callout: the markups the format painter reads and paints. */
export type PdfTextFrameMarkup = PdfMarkupOfKind<'text-box'> | PdfMarkupOfKind<'callout'>

export const isTextFrameMarkup = (markup: PdfMarkup): markup is PdfTextFrameMarkup =>
  markup.kind === 'text-box' || markup.kind === 'callout'

/** A text box, callout or note: the markups whose whole text Match properties reads and paints. */
export type PdfRichTextMarkup = PdfTextFrameMarkup | PdfMarkupOfKind<'note'>

export const isRichTextMarkup = (markup: PdfMarkup): markup is PdfRichTextMarkup =>
  isTextFrameMarkup(markup) || markup.kind === 'note'

/** The run properties every run resolves against the whole-text font. */
export const PAINTED_RUN_KEYS = [
  'family',
  'sizePt',
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
] as const
type PaintedRunKey = (typeof PAINTED_RUN_KEYS)[number]

export interface PdfTextFormatSample {
  character: Partial<Pick<PdfMarkupFont, PaintedRunKey>> & {
    /** `null`: no highlight. */
    highlight?: string | null
    /** `null`: on the baseline. */
    script?: RichScript | null
  }
  paragraph: {
    align?: PdfTextAlign
    lineSpacing?: number
    spaceBeforePt?: number
    spaceAfterPt?: number
  }
  /** From a markup only. */
  box?: {
    fit: PdfTextFit
    verticalAlign: PdfTextVerticalAlign
    paddingMm: number
    strokeColor: string | null
    fillColor: string | null
    opacity: number
    fillOpacity: number
    lineWidthMm: number
    linePattern: PdfLinePattern
  }
}

export const NOT_A_TEXT_FRAME_MESSAGE = 'The format painter works on text boxes and callouts.'

/**
 * The format of a text box, callout or note: its first run and paragraph, a box's box (a note has
 * none); null for other kinds.
 */
export function formatSampleOfMarkup(markup: PdfMarkup): PdfTextFormatSample | null {
  if (!isRichTextMarkup(markup) || !markup.style.font) return null
  const font = markup.style.font
  const { content } = markup.geometry
  const paragraph: PdfParagraph | undefined =
    content.paragraphs.find((p) => p.runs.some((run) => run.text.trim())) ?? content.paragraphs[0]
  const run: Partial<PdfTextRun> =
    paragraph?.runs.find((candidate) => candidate.text.trim()) ?? paragraph?.runs[0] ?? {}
  const character: PdfTextFormatSample['character'] = {
    highlight: run.highlight ?? null,
    script: run.script ?? null,
  }
  for (const key of PAINTED_RUN_KEYS)
    (character as Record<string, unknown>)[key] = run[key] ?? font[key]
  return {
    character,
    paragraph: {
      align: paragraph?.align ?? font.align,
      lineSpacing: paragraph?.lineSpacing ?? font.lineSpacing,
      spaceBeforePt: paragraph?.spaceBeforePt ?? 0,
      spaceAfterPt: paragraph?.spaceAfterPt ?? 0,
    },
    ...(isTextFrameMarkup(markup)
      ? {
          box: {
            fit: markup.geometry.fit,
            verticalAlign: markup.geometry.verticalAlign,
            paddingMm: markup.geometry.paddingMm,
            strokeColor: markup.style.strokeColor,
            fillColor: markup.style.fillColor,
            opacity: markup.style.opacity,
            fillOpacity: markup.style.fillOpacity,
            lineWidthMm: markup.style.lineWidthMm,
            linePattern: markup.style.linePattern,
          },
        }
      : {}),
  }
}

/** `markup` with `sample` painted over the whole of it (a new object; `modifiedAt` untouched). */
export function paintedMarkup<M extends PdfRichTextMarkup>(
  markup: M,
  sample: PdfTextFormatSample,
): M {
  const next = structuredClone(markup)
  const oldFont = next.style.font
  if (!oldFont) return next
  const { character, paragraph, box } = sample
  const font: PdfMarkupFont = { ...oldFont }
  const runKeys = PAINTED_RUN_KEYS.filter((key) => character[key] !== undefined)
  for (const key of runKeys) (font as unknown as Record<string, unknown>)[key] = character[key]
  if (paragraph.align !== undefined) font.align = paragraph.align
  if (paragraph.lineSpacing !== undefined) font.lineSpacing = paragraph.lineSpacing
  next.style.font = font
  const paragraphs = next.geometry.content.paragraphs.map((p): PdfParagraph => {
    const out: PdfParagraph = { ...p }
    if (paragraph.align !== undefined) delete out.align
    if (paragraph.lineSpacing !== undefined) delete out.lineSpacing
    for (const key of ['spaceBeforePt', 'spaceAfterPt'] as const) {
      const value = paragraph[key]
      if (value === undefined) continue
      if (value) out[key] = value
      else delete out[key]
    }
    out.runs = p.runs.map((run) => {
      const painted: PdfTextRun = { ...run }
      for (const key of runKeys) delete painted[key]
      if (character.highlight !== undefined) {
        if (character.highlight) painted.highlight = character.highlight
        else delete painted.highlight
      }
      return painted
    })
    return out
  })
  next.geometry.content = normalizeRichText<PdfFontFamily>({ paragraphs }, font)
  // A note has no box.
  if (box && isTextFrameMarkup(next)) {
    next.geometry.fit = box.fit
    next.geometry.verticalAlign = box.verticalAlign
    next.geometry.paddingMm = box.paddingMm
    next.style.strokeColor = box.strokeColor
    next.style.fillColor = box.fillColor
    next.style.opacity = box.opacity
    next.style.fillOpacity = box.fillOpacity
    next.style.lineWidthMm = box.lineWidthMm
    next.style.linePattern = box.linePattern
  }
  return next
}

/**
 * Paints `sample` onto the text boxes and callouts with `ids` in one step. Refuses a locked markup,
 * an unknown id, or a selection without a text box or callout; other kinds are left alone.
 * Markups the paint leaves as they were keep their `modifiedAt`.
 */
export function paintTextFormatMutation(
  ids: readonly string[],
  sample: PdfTextFormatSample,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = markupsById(candidate, ids).filter(isTextFrameMarkup)
    if (!markups.length) refuse(NOT_A_TEXT_FRAME_MESSAGE)
    refuseLocked(markups)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const next = paintedMarkup(markup, sample)
      if (JSON.stringify(next) === JSON.stringify(markup)) continue
      next.modifiedAt = now
      const index = candidate.records.markups.findIndex((item) => item.id === markup.id)
      candidate.records.markups[index] = next
    }
  }
}
