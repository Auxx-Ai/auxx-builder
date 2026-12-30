/**
 * Formula text literals (spreadsheet style): a `"` inside a literal is written doubled, so `"10""
 * Slab"` is the text `10" Slab`.
 */

/** `text` as a formula text literal, in double quotes, a quote inside doubled: `"10"" Slab"`. */
export const formulaTextLiteral = (text: string): string => `"${text.replaceAll('"', '""')}"`

/** Index of the quote closing the literal opened at `open` (a doubled `""` does not close), or -1. */
export function closingQuoteAt(source: string, open: number): number {
  let end = source.indexOf('"', open + 1)
  while (end >= 0 && source[end + 1] === '"') end = source.indexOf('"', end + 2)
  return end
}

/** The text a literal's inside (between its quotes) stands for: each `""` read as one `"`. */
export const textLiteralValue = (inside: string): string => inside.replaceAll('""', '"')

/**
 * The literal opened by the quote at `open`: its text, its source text with the quotes and the
 * index after it; null when it is not closed.
 */
export function textLiteralAt(
  source: string,
  open: number,
): { text: string; raw: string; end: number } | null {
  const close = closingQuoteAt(source, open)
  if (close < 0) return null
  const raw = source.slice(open, close + 1)
  return { text: textLiteralValue(raw.slice(1, -1)), raw, end: close + 1 }
}
