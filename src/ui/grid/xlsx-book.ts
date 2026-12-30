/**
 * A minimal `.xlsx` writer shared by the Estimator's Export (`ES-1`) and the takeoff workbook's:
 * sheets of rows, text as inline strings and numbers as numbers, so Excel sums them, and a text
 * cell is never read as a formula. Written with `fflate` (already a dependency), so no spreadsheet
 * library. Optional per sheet: column widths, a frozen top and left, and bold rows.
 */
import { strToU8, zipSync } from 'fflate'

export type XlsxCell = string | number | null | undefined

export interface XlsxSheet {
  /** 31 characters at most and no `[ ]: * ? / \`, as Excel allows; `xlsxSheetNames` makes them. */
  name: string
  rows: readonly (readonly XlsxCell[])[]
  /** In characters, by column. */
  widths?: readonly number[]
  frozenRows?: number
  frozenColumns?: number
  /** Zero-based rows drawn bold. */
  boldRows?: readonly number[]
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

/** Characters XML 1.0 does not allow (C0 controls but tab, line feed and carriage return). */
const xmlAllowed = (text: string) =>
  [...text]
    .filter((char) => {
      const code = char.charCodeAt(0)
      return code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d
    })
    .join('')

const escapeXml = (text: string) =>
  xmlAllowed(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** The column letters of a zero-based column index (0 → A, 26 → AA). */
export function columnName(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

/** `names` as Excel takes them: cleaned, cut to 31 characters, none twice (any case). */
export function xlsxSheetNames(names: readonly string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const clean = name.replace(/[[\]:*?/\\]/g, ' ').trim() || 'Sheet'
    let out = clean.slice(0, 31)
    for (let n = 2; taken.has(out.toLowerCase()); n++) {
      const tail = ` (${n})`
      out = `${clean.slice(0, 31 - tail.length)}${tail}`
    }
    taken.add(out.toLowerCase())
    return out
  })
}

function viewXml(sheet: XlsxSheet): string {
  const rows = sheet.frozenRows ?? 0
  const columns = sheet.frozenColumns ?? 0
  if (!rows && !columns) return ''
  const pane = rows && columns ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight'
  return (
    '<sheetViews><sheetView workbookViewId="0"><pane' +
    (columns ? ` xSplit="${columns}"` : '') +
    (rows ? ` ySplit="${rows}"` : '') +
    ` topLeftCell="${columnName(columns)}${rows + 1}" activePane="${pane}" state="frozen"/>` +
    '</sheetView></sheetViews>'
  )
}

const widthsXml = (widths: readonly number[] | undefined) =>
  widths?.length
    ? `<cols>${widths.map((width, at) => `<col min="${at + 1}" max="${at + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`
    : ''

function sheetXml(sheet: XlsxSheet): string {
  const bold = new Set(sheet.boldRows ?? [])
  const out: string[] = []
  sheet.rows.forEach((row, r) => {
    const style = bold.has(r) ? ' s="1"' : ''
    const cells: string[] = []
    row.forEach((cell, c) => {
      if (cell === null || cell === undefined || cell === '') return
      const ref = `${columnName(c)}${r + 1}`
      if (typeof cell === 'number') {
        if (Number.isFinite(cell)) cells.push(`<c r="${ref}"${style}><v>${cell}</v></c>`)
      } else
        cells.push(
          `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`,
        )
    })
    out.push(`<row r="${r + 1}">${cells.join('')}</row>`)
  })
  return (
    HEADER +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `${viewXml(sheet)}${widthsXml(sheet.widths)}<sheetData>${out.join('')}</sheetData></worksheet>`
  )
}

const STYLES =
  HEADER +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
  '</styleSheet>'

/** A workbook of `sheets`, in order. */
export function writeXlsxBook(sheets: readonly XlsxSheet[]): Uint8Array {
  const styled = sheets.some((sheet) => sheet.boldRows?.length)
  const part = (at: number) => `worksheets/sheet${at + 1}.xml`
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      HEADER +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        sheets
          .map(
            (_, at) =>
              `<Override PartName="/xl/${part(at)}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join('') +
        (styled
          ? '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
          : '') +
        '</Types>',
    ),
    '_rels/.rels': strToU8(
      HEADER +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      HEADER +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        (sheets.some((sheet) => sheet.frozenRows || sheet.frozenColumns)
          ? '<bookViews><workbookView/></bookViews>'
          : '') +
        `<sheets>${sheets.map((sheet, at) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${at + 1}" r:id="rId${at + 1}"/>`).join('')}</sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      HEADER +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets
          .map(
            (_, at) =>
              `<Relationship Id="rId${at + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${part(at)}"/>`,
          )
          .join('') +
        (styled
          ? `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
          : '') +
        '</Relationships>',
    ),
  }
  sheets.forEach((sheet, at) => {
    files[`xl/${part(at)}`] = strToU8(sheetXml(sheet))
  })
  if (styled) files['xl/styles.xml'] = strToU8(STYLES)
  return zipSync(files)
}
