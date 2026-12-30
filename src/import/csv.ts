/**
 * Delimited text (CSV, semicolon or tab separated), read and written, for every app: no app code,
 * so the Estimator's core and app and the PDF app can share it (`import-shared`).
 *
 * Reading follows RFC 4180 quoting, CRLF or LF line ends and a leading byte order mark. Writing
 * quotes a field that holds a quote, comma or line break, may defuse text a spreadsheet would run
 * as a formula, and leaves the line ends and the byte order mark to the caller's format.
 */

/** Excel reads a UTF-8 file as such only with a byte order mark. */
const CSV_BOM = '﻿'

interface ParseDelimitedOptions {
  /** The cell delimiter; by default the one `detectDelimiter` finds. */
  delimiter?: string
  /** Drop blank lines (a row of one empty cell). Default false: every line is a row. */
  dropBlank?: boolean
}

/**
 * Delimited text as rows of text cells. Cells stay text: a reader turns them into numbers where it
 * needs them.
 */
export function parseDelimited(text: string, options: ParseDelimitedOptions = {}): string[][] {
  const delimiter = options.delimiter ?? detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell)
    if (!options.dropBlank || row.length > 1 || row[0] !== '') rows.push(row)
    row = []
    cell = ''
  }
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  for (; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      endRow()
    } else cell += ch
  }
  if (cell !== '' || row.length) endRow()
  return rows
}

/** The one of `,`, `;` and tab that occurs most often outside quotes in the first lines (`,` on a tie). */
export function detectDelimiter(text: string): string {
  const sample = text.slice(0, 8192)
  const counts = new Map<string, number>([
    [',', 0],
    [';', 0],
    ['\t', 0],
  ])
  let quoted = false
  for (const ch of sample) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && counts.has(ch)) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  }
  let best = ','
  for (const [ch, count] of counts) if (count > (counts.get(best) ?? 0)) best = ch
  return best
}

/**
 * The separator of a CSV text whose first line is its header: a comma when that line holds one
 * outside quotes, else a semicolon, else a tab (a comma when it holds none). The PDF app's form
 * data and the typed-table import read files this way.
 */
export function headerDelimiter(text: string): string {
  let quoted = false
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  for (const char of text) {
    if (char === '"') quoted = !quoted
    else if (!quoted && (char === '\n' || char === '\r')) break
    else if (!quoted && char in counts) counts[char]++
  }
  if (counts[','] > 0) return ','
  if (counts[';'] > 0) return ';'
  if (counts['\t'] > 0) return '\t'
  return ','
}

interface CsvFieldOptions {
  /**
   * Write text a spreadsheet would run as a formula (starting `=`, `+`, `-`, `@`, tab or CR) after
   * a single quote, which makes it text; a negative number stays a number. Default false.
   */
  formulaGuard?: boolean
}

/** One CSV field: quoted when it holds a quote, comma or line break. */
export function csvField(text: string, options: CsvFieldOptions = {}): string {
  const safe =
    options.formulaGuard && /^[=+\-@\t\r]/.test(text) && !/^-?\d/.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

interface CsvTextOptions extends CsvFieldOptions {
  /** The end of every line, the last included. Default CRLF (RFC 4180). */
  lineEnd?: '\r\n' | '\n'
  /** Start with the byte order mark (for a download Excel opens). Default false. */
  bom?: boolean
}

/** Rows of text cells as CSV text. */
export function csvText(
  rows: readonly (readonly string[])[],
  options: CsvTextOptions = {},
): string {
  const end = options.lineEnd ?? '\r\n'
  const body = rows
    .map((row) => row.map((cell) => csvField(cell, options)).join(',') + end)
    .join('')
  return options.bom ? CSV_BOM + body : body
}
