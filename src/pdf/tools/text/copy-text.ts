/**
 * The plain text Copy puts on the clipboard for a text selection. It is assembled apart from a
 * highlight's covered text (`TextSelection.text`, one line): a range keeps the page's line ends, a
 * rectangle gives one line per row with tabs between columns, so a schedule pastes into a
 * spreadsheet. Pure.
 */
import type { PdfTextRun } from '../../../integrations/pdf'
import {
  isRectSelection,
  type PdfPageTextSelection,
  spaceBetweenParts,
  type TextRectSelection,
  type TextSelection,
} from './text-selection'

/** The hyphen that shows only where a word is broken at a line end; Copy rejoins the word. */
const SOFT_HYPHEN = '­'

/** What separates the pages of a selection in the copied text: a blank line. */
const PAGE_BREAK = '\n\n'

/** Whether a line ends between two parts of a range (a run from the first up to the second ends one). */
function lineEndsBetween(runs: readonly PdfTextRun[], prevRun: number, nextRun: number): boolean {
  for (let r = prevRun; r < nextRun; r++) if (runs[r]?.endsLine) return true
  return false
}

/**
 * A range's text: a new line at each line end, the word broken there rejoined only when its hyphen
 * is a soft hyphen (a typed hyphen stays, with the line end), and a space between runs where the
 * covered text has one.
 */
function rangeCopyText(selection: TextSelection, runs: readonly PdfTextRun[]): string {
  let text = ''
  selection.parts.forEach((part, i) => {
    const prev = selection.parts[i - 1]
    if (prev) {
      if (lineEndsBetween(runs, prev.run, part.run)) {
        if (text.endsWith(SOFT_HYPHEN)) text = text.slice(0, -1)
        else text += '\n'
      } else if (spaceBetweenParts(runs, prev, part)) text += ' '
    }
    text += part.text
  })
  return text
}

/** A rectangle's text: one line per row, a tab over a column gap and a space over a word gap. */
function rectCopyText(selection: TextRectSelection): string {
  return selection.rows
    .map((row) => row.parts.map((part, i) => (row.joins[i] ?? '') + part.text).join(''))
    .join('\n')
}

/**
 * The text Copy gives for one page's resolved selection. `runs` are the page's runs (for a range's
 * line ends); without them a range gives its covered text on one line.
 */
export function pageCopyText(
  selection: TextSelection | TextRectSelection,
  runs: readonly PdfTextRun[] | null,
): string {
  if (isRectSelection(selection)) return rectCopyText(selection)
  return runs ? rangeCopyText(selection, runs) : selection.text
}

/**
 * The plain text of a resolved text selection (`resolveTextSelection`) for the clipboard: each
 * page's text as `pageCopyText`, the pages joined with a blank line. Empty when nothing is covered.
 */
export function textSelectionCopyText(
  pages: readonly PdfPageTextSelection[],
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
): string {
  return pages
    .map(({ pageId, selection }) => pageCopyText(selection, runsOf(pageId)))
    .filter((text) => text.length > 0)
    .join(PAGE_BREAK)
}
