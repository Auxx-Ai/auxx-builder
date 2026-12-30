/**
 * What Search, Note and Callout make of a text selection: the search text, the quoted text, the
 * callout seed built with the callout tool's own draft, and Note's highlight with a note. Copy's
 * text box is built here too.
 */
import type { PdfTextRun } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import { hasRichTextContent, normalizeRichText } from '../../../model/rich-text'
import type { HistoryMutation } from '../../../shell/history/document-history'
import { runPdfCommand } from '../../commands/history'
import { addAttachedNoteMutation } from '../../commands/note-edits'
import { boxToPage } from '../../markups/geometry/box'
import { boxFittedToText } from '../../markups/geometry/text'
import { newPdfId, type PdfDocument } from '../../model/document'
import { type PdfMarkupFont, type PdfMarkupStyle, plainTextFrame } from '../../model/markup'
import { commitMarkupDrafts, type PdfMarkupDraft, type PdfToolCommitEnv } from '../common'
import type { PdfCalloutSeed } from './box-tools'
import { pageCopyText } from './copy-text'
import { boxFromTopLeft, fitBoxToText, styleFont } from './shared'
import { textBlocksContent, textSelectionBlocks, textSelectionHull } from './text-blocks'
import { textMarkupDraft } from './text-markup-tool'
import { isRectSelection, type PdfPageTextSelection } from './text-selection'

/** The search text of a selection is cut to this many characters, at a word where one ends. */
export const TEXT_SELECTION_SEARCH_MAX_CHARS = 100

/** The hyphen that shows only where a word is broken at a line end. */
const SOFT_HYPHEN = /­/g

/** A text on one line: soft hyphens dropped, every run of white space one space, the ends trimmed. */
const oneLine = (text: string): string => text.replace(SOFT_HYPHEN, '').replace(/\s+/g, ' ').trim()

/**
 * A text as the search field takes it: one line (`oneLine`), cut to `maxChars` characters. The cut
 * falls after the last whole word that fits; a first word longer than the limit is cut inside.
 */
export function searchTextOf(text: string, maxChars = TEXT_SELECTION_SEARCH_MAX_CHARS): string {
  const line = oneLine(text)
  const chars = [...line]
  if (chars.length <= maxChars) return line
  const cut = chars.slice(0, maxChars).join('')
  // The next character a space: the cut already ends a word.
  if (chars[maxChars] === ' ') return cut.trimEnd()
  const lastSpace = cut.lastIndexOf(' ')
  return lastSpace > 0 ? cut.slice(0, lastSpace) : cut
}

/** The search text of a resolved text selection: its pages' text on one line, cut as `searchTextOf`. */
export function textSelectionSearchText(
  pages: readonly PdfPageTextSelection[],
  maxChars = TEXT_SELECTION_SEARCH_MAX_CHARS,
): string {
  return searchTextOf(pages.map(({ selection }) => selection.text).join(' '), maxChars)
}

let findSeed = ''

/** Text Find opens with next time (typed in the command search), taken once by `takeFindText`. */
export function seedFind(text: string): void {
  findSeed = text.trim()
}

/** The text Find opens with: the seeded one, else the page's text selection (none on a board). */
export function takeFindText(pages: readonly PdfPageTextSelection[], board: boolean): string {
  const seeded = findSeed
  findSeed = ''
  return seeded || (board ? '' : textSelectionSearchText(pages))
}

/**
 * The selected text as a note or a callout quotes it (T12): a range as running text on one line
 * (the page's line ends are its layout, not the text's; a word broken with a soft hyphen is
 * rejoined), its pages joined by a space; a rectangle one line per row, as Copy gives it, with a
 * space where Copy has a tab. No quotation marks are added.
 */
export function textSelectionQuote(
  pages: readonly PdfPageTextSelection[],
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
): string {
  const rect = pages.length === 1 && isRectSelection(pages[0].selection) ? pages[0] : null
  if (rect)
    return pageCopyText(rect.selection, runsOf(rect.pageId))
      .split('\n')
      .map(oneLine)
      .filter((line) => line.length > 0)
      .join('\n')
  // `pageCopyText` drops a soft hyphen at a line end with the line end, so the word is whole.
  return oneLine(
    pages.map(({ pageId, selection }) => pageCopyText(selection, runsOf(pageId))).join(' '),
  )
}

/** A point of a text selection, on its page (page mm). */
export interface TextSelectionPoint {
  pageId: string
  point: Point2
}

/**
 * Where a selection ends: the upper end corner of its last part (after its last character, at the
 * top of the text), on its last page. Null when it covers nothing.
 */
export function textSelectionEnd(
  pages: readonly PdfPageTextSelection[],
): TextSelectionPoint | null {
  const last = pages.at(-1)
  const quad = last?.selection.quads.at(-1)
  return last && quad ? { pageId: last.pageId, point: { ...quad[2] } } : null
}

/**
 * Where a selection begins: the middle of the start edge of its first part (before its first
 * character, at half the text's height), on its first page. Null when it covers nothing.
 */
export function textSelectionStart(
  pages: readonly PdfPageTextSelection[],
): TextSelectionPoint | null {
  const first = pages[0]
  const quad = first?.selection.quads[0]
  if (!first || !quad) return null
  return {
    pageId: first.pageId,
    point: { x: (quad[0].x + quad[3].x) / 2, y: (quad[0].y + quad[3].y) / 2 },
  }
}

/** What Note on a text selection committed: the highlights, the last one carrying the note. */
export interface PdfTextSelectionNote {
  ids: string[]
  notedId: string
}

/**
 * Note on a text selection (replaces T12's quoting note): a highlight per page over the selection
 * in `style` (the highlight tool's), the last one given an empty note with its popup open
 * (`addAttachedNoteMutation`), in one mutation, so one undo step. Refused when the selection covers
 * nothing.
 */
export async function commitTextSelectionNote(
  env: PdfToolCommitEnv,
  pages: readonly PdfPageTextSelection[],
  style: PdfMarkupStyle,
): Promise<
  { status: 'refused'; message: string } | ({ status: 'committed' } & PdfTextSelectionNote)
> {
  const drafts = pages.flatMap(
    ({ pageId, selection }) => textMarkupDraft(selection, { pageId }, 'highlight', style) ?? [],
  )
  if (!drafts.length) return { status: 'refused', message: 'Select some text first.' }
  const newId = env.newId ?? newPdfId
  const ids = drafts.map(() => newId())
  const notedId = ids[ids.length - 1]
  let next = 0
  const withNote =
    (mutate: HistoryMutation<PdfDocument>): HistoryMutation<PdfDocument> =>
    (candidate, base) => {
      mutate(candidate, base)
      addAttachedNoteMutation(notedId, { open: true })(candidate, base)
    }
  const result = await commitMarkupDrafts(
    {
      ...env,
      newId: () => ids[next++] ?? newId(),
      run: (mutate) => {
        if (env.run) return env.run(withNote(mutate))
        const history = env.history()
        return history
          ? runPdfCommand(history, withNote(mutate))
          : { status: 'rejected', errors: ['The document is closed.'] }
      },
    },
    drafts,
  )
  return result.status === 'committed' ? { status: 'committed', ids, notedId } : result
}

/**
 * Callout on a text selection (T12): what the callout tool starts with (`pdfCalloutToolFrom`), its
 * leader's tip at the selection's beginning and the selected text as its content. Null when the
 * selection covers nothing.
 */
export function textSelectionCalloutSeed(
  pages: readonly PdfPageTextSelection[],
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
): PdfCalloutSeed | null {
  const start = textSelectionStart(pages)
  const text = textSelectionQuote(pages, runsOf)
  return start && text ? { pageId: start.pageId, tip: start.point, text } : null
}

/**
 * Copy's text box: the selection's paragraphs, lists and sizes (`textSelectionBlocks`) in a text
 * box of `style` (the text box tool's: line, fill, color). Its font takes the body's size and
 * family and reads left-aligned, as the source does; runs carry no family, and only a heading
 * (another size than the body's) its size and bold in its run. The box lies over the text on the
 * selection's first page, turned with it: its top-left corner a padding out from the text's, as
 * wide as the text plus the padding, its height fitted to the content. So Paste in place puts it
 * over the source. A rectangle's rows have their columns at tab stops measured from the text's left
 * edge, which is the content's (the box's less its padding), so the columns land over the source's;
 * the box widens to its longest row where the box's font sets it wider than the source, so no row
 * wraps. Null when the selection covers no text.
 */
export function textSelectionTextBoxDraft(
  pages: readonly PdfPageTextSelection[],
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
  style: PdfMarkupStyle,
): PdfMarkupDraft | null {
  const hull = textSelectionHull(pages)
  const blocks = textSelectionBlocks(pages, runsOf)
  const raw = textBlocksContent(blocks)
  if (!hull || !hasRichTextContent(raw)) return null
  const font: PdfMarkupFont = {
    ...styleFont(style),
    family: blocks.family,
    sizePt: blocks.bodySizePt,
    align: 'left',
  }
  const frame = { ...plainTextFrame(''), content: normalizeRichText(raw, font) }
  const pad = frame.paddingMm
  const turned = { center: hull.topLeft, widthMm: 0, heightMm: 0, rotationDeg: hull.rotationDeg }
  const placed = boxFromTopLeft(
    boxToPage(turned, { x: -pad, y: pad }),
    hull.widthMm + 2 * pad,
    hull.heightMm + 2 * pad,
    hull.rotationDeg,
  )
  const columns = frame.content.paragraphs.some((paragraph) => paragraph.tabStopsMm)
  const unwrapped = columns ? boxFittedToText({ ...frame, box: placed }, font) : null
  const box =
    unwrapped && unwrapped.widthMm > placed.widthMm
      ? unwrapped
      : fitBoxToText(placed, 0, frame.content, font)
  return {
    kind: 'text-box',
    pageId: hull.pageId,
    geometry: { box, ...frame, leaders: [] },
    style: { ...structuredClone(style), font },
  }
}
