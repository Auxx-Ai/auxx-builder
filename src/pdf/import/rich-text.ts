/**
 * The rich text of an imported `/FreeText` (PDF-4 import with pdf-rich-text.md, "Export" in
 * reverse): `/RC` read by the paste reader (`htmlToRichText`: bold, italic, underline, strikethrough,
 * scripts, highlight, colors other than black, the three bundled families, alignment), else the
 * plain text; list items restored from a leading marker (our export, and `plainText`, write the
 * marker as text); normalized against the markup's font.
 *
 * Known limits: run font sizes and black runs in a colored box take the markup's font (the paste
 * reader's "merge formatting"); `line-height` and paragraph spacing are not read. A formatted `/RC`
 * keeps the original appearance until the markup is edited (`extra.ts`), so these limits show
 * only after an edit.
 */
import { htmlToRichText } from '../../ui/rich-text-html'
import {
  hasRichTextContent,
  listBulletMarker,
  listNumberMarker,
  normalizeRichText,
  type RichListLevel,
  richTextFromPlain,
} from '../../model/rich-text'
import type { PdfFontFamily, PdfMarkupFont, PdfParagraph, PdfRichText } from '../model/markup'

const BULLET_LEVELS: Readonly<Record<string, RichListLevel>> = Object.freeze({
  [listBulletMarker(0)]: 0,
  [listBulletMarker(1)]: 1,
  [listBulletMarker(2)]: 2,
})

/** The value of a level 1 (`a.`) or level 2 (`i.`) marker, or null when it is not one. */
function markerNumber(level: RichListLevel, marker: string): number | null {
  if (level === 0) return /^\d+$/.test(marker) ? Number(marker) : null
  for (let n = 1; n <= 200; n++) if (listNumberMarker(level, n) === `${marker}.`) return n
  return null
}

/**
 * The list a paragraph's leading marker names and the number of characters to drop: tabs give the
 * level (as `plainText` writes them); a bullet's own character gives it otherwise; a number with no
 * tabs is level 0 (`1.`), and letters or roman numerals are read only with their tabs.
 */
function leadingList(
  text: string,
): { kind: 'bullet' | 'number'; level: RichListLevel; n: number; drop: number } | null {
  const match = /^(\t{0,2})(•|◦|▪|\d+\.|[a-z]+\.) /.exec(text)
  if (!match) return null
  const tabs = match[1].length as RichListLevel
  const marker = match[2]
  const bullet = BULLET_LEVELS[marker]
  if (bullet !== undefined)
    return { kind: 'bullet', level: tabs || bullet, n: 0, drop: match[0].length }
  const n = markerNumber(tabs, marker.slice(0, -1))
  return n === null ? null : { kind: 'number', level: tabs, n, drop: match[0].length }
}

/** Drops the first `count` characters of a paragraph's runs. */
function withoutLeading(paragraph: PdfParagraph, count: number): PdfParagraph {
  let left = count
  const runs = []
  for (const run of paragraph.runs) {
    if (left >= run.text.length) {
      left -= run.text.length
      continue
    }
    runs.push(left ? { ...run, text: run.text.slice(left) } : run)
    left = 0
  }
  return { ...paragraph, runs }
}

/** List items from leading markers; a numbered item keeps its number when it does not continue. */
export function restoreLists(content: PdfRichText): PdfRichText {
  const counts: (number | undefined)[] = [undefined, undefined, undefined]
  const paragraphs = content.paragraphs.map((paragraph) => {
    if (paragraph.list) return paragraph
    const found = leadingList(paragraph.runs.map((run) => run.text).join(''))
    if (!found) {
      counts.fill(undefined)
      return paragraph
    }
    for (let level = found.level + 1; level < counts.length; level++) counts[level] = undefined
    const next = withoutLeading(paragraph, found.drop)
    if (found.kind === 'bullet') {
      counts[found.level] = undefined
      return { ...next, list: { kind: 'bullet' as const, level: found.level } }
    }
    const continues = (counts[found.level] ?? 0) + 1 === found.n
    counts[found.level] = found.n
    return {
      ...next,
      list: {
        kind: 'number' as const,
        level: found.level,
        ...(continues ? {} : { start: found.n }),
      },
    }
  })
  return { paragraphs }
}

/** The content of an imported text box or callout: `/RC` when it holds text, else `text`. */
export function importedRichText(
  richText: string | null,
  text: string,
  font: PdfMarkupFont,
): PdfRichText {
  const parsed = richText ? (htmlToRichText(richText) as PdfRichText) : null
  const content =
    parsed && hasRichTextContent(parsed) ? parsed : richTextFromPlain<PdfFontFamily>(text)
  return normalizeRichText(restoreLists(content), font)
}
