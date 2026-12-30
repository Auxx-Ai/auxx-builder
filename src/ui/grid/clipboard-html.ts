/**
 * The HTML side of the grid's clipboard: the table a copy writes beside the TSV (Excel reads its
 * numbers as numbers, with their formats), and the table a paste reads when a source hands over
 * HTML only (Safari with some sources). String work only, so it runs in tests and workers.
 */
import type { ClipCell } from './fields'

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const hex = name[1] === 'x' || name[1] === 'X'
      const code = hex ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}

/** A fragment's text: `<br>` as a line break, other tags dropped, source line breaks as spaces. */
function fragmentText(fragment: string): string {
  return decodeEntities(
    fragment
      .replace(/\s*[\r\n]+\s*/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  )
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
}

/**
 * The cells of the first table in clipboard HTML (Excel, Numbers, Google Sheets and this grid write
 * one): rows of `td` and `th` text, a `colspan` as empty cells after it. Without a table, one cell
 * per line of text.
 */
export function parseHtmlTable(html: string): string[][] {
  const table = /<table[\s\S]*?<\/table>/i.exec(html)?.[0]
  if (!table) {
    const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html
    return fragmentText(body.replace(/<\/(p|div|li)>/gi, '<br>'))
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => [line])
  }
  const rows: string[][] = []
  for (const tr of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row: string[] = []
    for (const cell of tr[1].matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t\1>/gi)) {
      row.push(fragmentText(cell[3]))
      const span = Number(/colspan\s*=\s*["']?(\d+)/i.exec(cell[2])?.[1] ?? 1)
      for (let i = 1; i < span; i++) row.push('')
    }
    rows.push(row)
  }
  return rows
}

const SPECIAL = /[&<>"\r\n]/
const escapeHtml = (text: string) =>
  // Most cells need nothing: skip the replace (a copy of everything writes 400,000 cells).
  SPECIAL.test(text)
    ? text
        .replace(/[&<>"]/g, (c) =>
          c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;',
        )
        .replace(/\r?\n/g, '<br>')
    : text

/**
 * Excel's number formats by `ClipCell.format` (its own HTML clipboard dialect: `mso-number-format`
 * and the `x:num` value). Text cells are marked text, so "03 30 00" or "=x" is not reinterpreted.
 */
const STYLE = [
  'td{white-space:nowrap}',
  '.t{mso-number-format:"\\@"}',
  '.n{mso-number-format:General}',
  '.m{mso-number-format:"\\0022$\\0022\\#\\,\\#\\#0\\.00"}',
  '.p{mso-number-format:"0\\.\\#\\#%"}',
].join('')
const FORMAT_CLASS = { number: 'n', money: 'm', percent: 'p' } as const

/** A formula a copied cell holds and its scope (`CopyCellPayload.formula`), as the HTML carries it. */
export interface HtmlFormula {
  text: string
  scope: string
  /** The row it was copied from (`data-auxx-formula-row`). */
  from?: string
}

const attribute = (text: string) =>
  text.replace(/[&<>"]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;',
  )

/**
 * A copied cell as a `<td>`; a formula cell (CF11) carries its formula and scope as
 * `data-auxx-formula` and `data-auxx-formula-scope`, which spreadsheets ignore.
 */
export function htmlCell(cell: ClipCell, formula?: HtmlFormula): string {
  const extra = formula
    ? ` data-auxx-formula="${attribute(formula.text)}" data-auxx-formula-scope="${attribute(formula.scope)}"${
        formula.from !== undefined ? ` data-auxx-formula-row="${attribute(formula.from)}"` : ''
      }`
    : ''
  if (cell.number === undefined) return `<td class=t${extra}>${escapeHtml(cell.text)}</td>`
  return `<td class=${FORMAT_CLASS[cell.format ?? 'number']} x:num="${cell.number}"${extra}>${escapeHtml(cell.text)}</td>`
}

/**
 * The formulas of the first table in clipboard HTML, by row and cell as `parseHtmlTable` reads its
 * text (a `colspan` as empty cells after it): this grid's formula cells (`htmlCell`), undefined
 * elsewhere. Empty without a table or a formula.
 */
export function parseHtmlFormulas(html: string): (HtmlFormula | undefined)[][] {
  if (!html.includes('data-auxx-formula')) return []
  const table = /<table[\s\S]*?<\/table>/i.exec(html)?.[0]
  if (!table) return []
  const rows: (HtmlFormula | undefined)[][] = []
  for (const tr of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row: (HtmlFormula | undefined)[] = []
    for (const cell of tr[1].matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t\1>/gi)) {
      const attrs = cell[2]
      const text = /data-auxx-formula\s*=\s*"([^"]*)"/i.exec(attrs)?.[1]
      const scope = /data-auxx-formula-scope\s*=\s*"([^"]*)"/i.exec(attrs)?.[1]
      const from = /data-auxx-formula-row\s*=\s*"([^"]*)"/i.exec(attrs)?.[1]
      row.push(
        text !== undefined && scope !== undefined
          ? {
              text: decodeEntities(text),
              scope: decodeEntities(scope),
              ...(from !== undefined ? { from: decodeEntities(from) } : {}),
            }
          : undefined,
      )
      const span = Number(/colspan\s*=\s*["']?(\d+)/i.exec(attrs)?.[1] ?? 1)
      for (let i = 1; i < span; i++) row.push(undefined)
    }
    rows.push(row)
  }
  return rows
}

/** The clipboard HTML document around rows of `<td>` cells. */
export function htmlTable(rows: readonly string[]): string {
  return `<html><head><meta charset="utf-8"><style>${STYLE}</style></head><body><table>${rows
    .map((cells) => `<tr>${cells}</tr>`)
    .join('')}</table></body></html>`
}
