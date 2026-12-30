/**
 * Form data in and out (`FA-l`): the values of a document's fields written as CSV, FDF or XFDF, and
 * those three read back and planned onto the document's fields by name. Pure: no document is
 * changed here; the plan is applied by `setFormValuesMutation` (one undo step) and its refusals
 * shown in the report dialog.
 *
 * - **Values on the wire:** a text field and a dropdown write their text; a checkbox its on value
 *   (the first box's export value, `Yes` by default) or `Off`; a radio group the chosen button's
 *   value or `Off`; a list box its chosen values (several `<value>` in XFDF, an array in FDF, one
 *   per line in a CSV cell). Signature fields, buttons and fields marked Exclude from export
 *   (`noExport`) are not written.
 * - **CSV** (RFC 4180): one header row of field names and one row of values, UTF-8 with a byte
 *   order mark (Excel reads it as UTF-8). A Set writes one row per member PDF with a `document`
 *   column first (FA38). Reading accepts a comma, semicolon or tab separator, quoted cells with
 *   line breaks, and a missing byte order mark.
 * - **FDF** (ISO 32000-1, 12.7.8): `%FDF-1.2`, one catalog object with `/FDF << /Fields [...] >>`;
 *   dotted names written as a tree of `/T` and `/Kids`; text as a literal string, or UTF-16BE
 *   with a byte order mark as a hex string when it is not plain ASCII; checkbox and radio values as
 *   names (`/Yes`, `/Off`). Reading walks `/Kids` (a dotted `/T` is taken as written), resolves
 *   indirect objects, skips streams, decodes literal and hex strings (UTF-16BE, UTF-8 with its
 *   mark, else PDFDocEncoding) and names (`#xx`).
 * - **XFDF** (Adobe XFDF 3.0): `<xfdf xmlns="http://ns.adobe.com/xfdf/">` with `<fields>`, nested
 *   `<field name>` per name part and `<value>` elements. Reading takes `<value>` and, failing
 *   that, the text of `<value-richtext>`; element prefixes are ignored.
 *
 * **Import planning** (`planFormDataImport`): unknown names are listed (an empty value of an
 * unknown name is not: a Set's CSV leaves cells empty for fields a member lacks); values a field
 * cannot take are refused with the reason: read-only, linked (Value from), calculated, no value
 * (signature, button), not a choice, too long, not a checkbox or radio value, and whatever the
 * optional validator (formats and ranges, `FA-f`) refuses. A radio group given `Off` or nothing
 * is left as it is (a group cannot be cleared by a value).
 */
import { headerDelimiter, parseDelimited } from '../../import/csv'
import type { PdfFormValue, PdfFormValues } from '../model/form'
import { formFieldHasValue, type PdfFormFieldKind } from '../model/owned-form'
import {
  documentFieldValue,
  type PdfDocumentForm,
  type PdfDocumentFormField,
} from './document-form'

export type FormDataFormat = 'csv' | 'fdf' | 'xfdf'
export const FORM_DATA_FORMATS: readonly FormDataFormat[] = ['csv', 'fdf', 'xfdf']

export const FORM_DATA_EXTENSIONS: Readonly<Record<FormDataFormat, string>> = Object.freeze({
  csv: '.csv',
  fdf: '.fdf',
  xfdf: '.xfdf',
})

export const FORM_DATA_MIME: Readonly<Record<FormDataFormat, string>> = Object.freeze({
  csv: 'text/csv',
  fdf: 'application/vnd.fdf',
  xfdf: 'application/vnd.adobe.xfdf',
})

/** What File › Import › Form data picks. */
export const FORM_DATA_ACCEPT =
  '.csv,.fdf,.xfdf,.xml,text/csv,application/vnd.fdf,application/vnd.adobe.xfdf'

/** The column of a Set's CSV that names the member PDF of each row (FA38). */
export const FORM_DATA_DOCUMENT_COLUMN = 'document'

/** The value a checkbox or radio group writes when off. */
export const FORM_DATA_OFF = 'Off'

/** A field's value as a file carries it: text, or several texts (a list box). */
export type FormDataValue = string | string[]

/** One field of a file: its full name, its value and, when written by Auxx, its kind. */
export interface FormDataItem {
  name: string
  value: FormDataValue
  /** Known when writing (FDF writes checkbox and radio values as names). */
  kind?: PdfFormFieldKind
}

/** One row of form data: the member PDF it names (a Set's CSV) and its values. */
export interface FormDataRow {
  document?: string
  items: FormDataItem[]
}

export const FORM_DATA_REFUSALS = Object.freeze({
  empty: 'This file holds no form data.',
  unreadable: 'This file is not CSV, FDF or XFDF form data.',
  csvHeader: 'The CSV file needs a header row of field names and a row of values.',
  csvTwice: (name: string) => `The CSV file names the field "${name}" twice.`,
  csvRows: 'The CSV file holds several rows but no document column naming the PDF of each.',
  noRow: 'No row of the CSV file names this PDF in its document column.',
  fdf: 'This FDF file could not be read.',
  xfdf: 'This XFDF file could not be read.',
})

/** Why a value was not taken (the report dialog's reasons). */
export const FORM_DATA_REASONS = Object.freeze({
  readOnly: 'The field is read-only.',
  linked: 'The field takes its value from a link (Value from).',
  calculated: 'The field is calculated.',
  noValue: 'The field holds no value (a signature field or a button).',
  notChoice: 'This is not one of the field’s choices.',
  oneChoice: 'The list takes one choice only.',
  tooLong: (max: number) => `The field takes at most ${max} characters.`,
  checkbox: 'This is not a value of the checkbox.',
  radio: 'No button of the group has this value.',
  list: 'Several values for a field that takes one.',
})

// ---------------------------------------------------------------------------------------------
// The document's values as items

/** A checkbox's on value: its first box's export value, `Yes` without one. */
const checkboxOn = (field: PdfDocumentFormField): string =>
  field.widgets.find((widget) => widget.onValue && widget.onValue !== FORM_DATA_OFF)?.onValue ??
  'Yes'

/** One field's value on the wire (see the file's notes); null for a field that writes none. */
export function formDataValue(
  field: PdfDocumentFormField,
  value: PdfFormValue | null,
): FormDataValue | null {
  switch (field.kind) {
    case 'text':
    case 'dropdown':
      return typeof value === 'string' ? value : ''
    case 'checkbox':
      return value === true ? checkboxOn(field) : FORM_DATA_OFF
    case 'radio':
      return value && typeof value === 'object' && !Array.isArray(value)
        ? value.radio
        : FORM_DATA_OFF
    case 'listbox':
      return Array.isArray(value) ? [...value] : []
    default:
      return null
  }
}

/**
 * The items of a document's form: every field that holds a value and is not excluded from export,
 * in field order, with the value the document shows (its own, else the field's base value).
 */
export function formDataItems(
  form: PdfDocumentForm,
  values: PdfFormValues | undefined,
): FormDataItem[] {
  const items: FormDataItem[] = []
  for (const field of form.fields) {
    if (!formFieldHasValue(field.kind) || field.record?.noExport) continue
    const value = formDataValue(field, documentFieldValue(field, values))
    if (value !== null) items.push({ name: field.name, value, kind: field.kind })
  }
  return items
}

// ---------------------------------------------------------------------------------------------
// CSV (RFC 4180)

const BOM = '\uFEFF'

const csvCell = (text: string): string =>
  /[",\r\n;\t]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text

const cellText = (value: FormDataValue | undefined): string =>
  value === undefined ? '' : Array.isArray(value) ? value.join('\n') : value

const csvLine = (cells: readonly string[]): string => cells.map(csvCell).join(',')

/** One header row of names and one row of values (FA38), with a byte order mark. */
export function writeFormDataCsv(items: readonly FormDataItem[]): string {
  return `${BOM}${csvLine(items.map((item) => item.name))}\r\n${csvLine(
    items.map((item) => cellText(item.value)),
  )}\r\n`
}

/**
 * A Set's CSV (FA38): a `document` column first, then every name any member has (in the order
 * first met), one row per member; a member without a field leaves its cell empty.
 */
export function writeFormDataSetCsv(
  members: readonly { document: string; items: readonly FormDataItem[] }[],
): string {
  const names: string[] = []
  const seen = new Set<string>()
  for (const member of members)
    for (const item of member.items)
      if (!seen.has(item.name)) {
        seen.add(item.name)
        names.push(item.name)
      }
  const lines = [csvLine([FORM_DATA_DOCUMENT_COLUMN, ...names])]
  for (const member of members) {
    const byName = new Map(member.items.map((item) => [item.name, item.value]))
    lines.push(csvLine([member.document, ...names.map((name) => cellText(byName.get(name)))]))
  }
  return `${BOM}${lines.join('\r\n')}\r\n`
}

/** The rows of a CSV text (RFC 4180, with a found separator); blank lines are dropped. */
export function parseCsv(text: string): string[][] {
  const source = text.startsWith(BOM) ? text.slice(1) : text
  return parseDelimited(source, { delimiter: headerDelimiter(source), dropBlank: true })
}

/** The rows of a form data CSV: by the header's names; a `document` column names each row's PDF. */
export function readFormDataCsv(text: string): { rows: FormDataRow[] } | { refusal: string } {
  const table = parseCsv(text)
  if (table.length < 2 || !table[0].some((name) => name.trim()))
    return { refusal: FORM_DATA_REFUSALS.csvHeader }
  const header = table[0].map((name) => name.trim())
  const seen = new Set<string>()
  for (const name of header) {
    if (!name) continue
    if (seen.has(name)) return { refusal: FORM_DATA_REFUSALS.csvTwice(name) }
    seen.add(name)
  }
  const documentColumn = header.indexOf(FORM_DATA_DOCUMENT_COLUMN)
  const rows = table.slice(1).map((cells): FormDataRow => {
    const row: FormDataRow = { items: [] }
    header.forEach((name, i) => {
      if (!name) return
      const value = cells[i] ?? ''
      if (i === documentColumn) row.document = value.trim()
      else row.items.push({ name, value })
    })
    return row
  })
  return { rows }
}

// ---------------------------------------------------------------------------------------------
// PDF objects for FDF

/** PDFDocEncoding where it differs from Latin-1 (ISO 32000-1, Annex D). */
const PDF_DOC_ENCODING: Readonly<Record<number, number>> = {
  0x18: 0x02d8,
  0x19: 0x02c7,
  0x1a: 0x02c6,
  0x1b: 0x02d9,
  0x1c: 0x02dd,
  0x1d: 0x02db,
  0x1e: 0x02da,
  0x1f: 0x02dc,
  0x80: 0x2022,
  0x81: 0x2020,
  0x82: 0x2021,
  0x83: 0x2026,
  0x84: 0x2014,
  0x85: 0x2013,
  0x86: 0x0192,
  0x87: 0x2044,
  0x88: 0x2039,
  0x89: 0x203a,
  0x8a: 0x2212,
  0x8b: 0x2030,
  0x8c: 0x201e,
  0x8d: 0x201c,
  0x8e: 0x201d,
  0x8f: 0x2018,
  0x90: 0x2019,
  0x91: 0x201a,
  0x92: 0x2122,
  0x93: 0xfb01,
  0x94: 0xfb02,
  0x95: 0x0141,
  0x96: 0x0152,
  0x97: 0x0160,
  0x98: 0x0178,
  0x99: 0x017d,
  0x9a: 0x0131,
  0x9b: 0x0142,
  0x9c: 0x0153,
  0x9d: 0x0161,
  0x9e: 0x017e,
  0xa0: 0x20ac,
}

const utf8 = (bytes: Uint8Array): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/** The text of a PDF string's bytes: UTF-16BE or UTF-8 with their marks, else PDFDocEncoding. */
export function decodePdfText(bytes: Uint8Array): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let text = ''
    for (let i = 2; i + 1 < bytes.length; i += 2)
      text += String.fromCharCode((bytes[i] << 8) | bytes[i + 1])
    return text
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return utf8(bytes.subarray(3)) ?? ''
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(PDF_DOC_ENCODING[byte] ?? byte)
  return text
}

/** A PDF string of `text`: literal for plain ASCII, else UTF-16BE with its mark as hex. */
export function encodePdfString(text: string): string {
  if (/^[\x20-\x7e\t\n\r]*$/.test(text))
    return `(${text
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\t/g, '\\t')})`
  let hex = 'FEFF'
  for (let i = 0; i < text.length; i++)
    hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')
  return `<${hex}>`
}

const NAME_DELIMITERS = new Set('()<>[]{}/%#'.split('').map((c) => c.charCodeAt(0)))

/** A PDF name of `text` (`/` and its UTF-8 bytes, `#xx` where a name cannot hold the byte). */
export function encodePdfName(text: string): string {
  let out = '/'
  for (const byte of new TextEncoder().encode(text))
    out +=
      byte < 0x21 || byte > 0x7e || NAME_DELIMITERS.has(byte)
        ? `#${byte.toString(16).toUpperCase().padStart(2, '0')}`
        : String.fromCharCode(byte)
  return out
}

type PdfObject =
  | { type: 'string'; text: string }
  | { type: 'name'; name: string }
  | { type: 'number'; value: number }
  | { type: 'bool'; value: boolean }
  | { type: 'null' }
  | { type: 'array'; items: PdfObject[] }
  | { type: 'dict'; entries: Map<string, PdfObject> }
  | { type: 'ref'; num: number; gen: number }

const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20])
const DELIMITERS = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)))

class FdfParseError extends Error {}

/** A small reader of PDF objects (enough for FDF: no cross-reference table is needed). */
class PdfObjectReader {
  i = 0
  constructor(readonly bytes: Uint8Array) {}

  private skipSpace(): void {
    const { bytes } = this
    while (this.i < bytes.length) {
      const byte = bytes[this.i]
      if (WHITESPACE.has(byte)) this.i++
      else if (byte === 0x25) {
        while (this.i < bytes.length && bytes[this.i] !== 0x0a && bytes[this.i] !== 0x0d) this.i++
      } else break
    }
  }

  atEnd(): boolean {
    this.skipSpace()
    return this.i >= this.bytes.length
  }

  /** A bare word (keyword or number) at the position, not consumed. */
  private peekWord(): string {
    let j = this.i
    let word = ''
    while (
      j < this.bytes.length &&
      !WHITESPACE.has(this.bytes[j]) &&
      !DELIMITERS.has(this.bytes[j])
    )
      word += String.fromCharCode(this.bytes[j++])
    return word
  }

  word(): string {
    this.skipSpace()
    const word = this.peekWord()
    this.i += word.length
    return word
  }

  /** The next object, or a keyword (`obj`, `endobj`, `trailer`, `stream` …) as a string. */
  next(): PdfObject | string {
    this.skipSpace()
    const { bytes } = this
    if (this.i >= bytes.length) throw new FdfParseError('end')
    const byte = bytes[this.i]
    if (byte === 0x28) return { type: 'string', text: decodePdfText(this.literal()) }
    if (byte === 0x3c && bytes[this.i + 1] === 0x3c) return this.dict()
    if (byte === 0x3c) return { type: 'string', text: decodePdfText(this.hex()) }
    if (byte === 0x2f) return { type: 'name', name: this.name() }
    if (byte === 0x5b) {
      this.i++
      const items: PdfObject[] = []
      for (;;) {
        this.skipSpace()
        if (bytes[this.i] === 0x5d) {
          this.i++
          return { type: 'array', items }
        }
        items.push(this.value())
      }
    }
    if (byte === 0x5d || byte === 0x3e || byte === 0x29) throw new FdfParseError('delimiter')
    const word = this.word()
    if (!word) throw new FdfParseError('word')
    if (word === 'true' || word === 'false') return { type: 'bool', value: word === 'true' }
    if (word === 'null') return { type: 'null' }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      // `n g R`: an indirect reference.
      if (/^\d+$/.test(word)) {
        const save = this.i
        const gen = this.word()
        if (/^\d+$/.test(gen) && this.word() === 'R')
          return { type: 'ref', num: Number(word), gen: Number(gen) }
        this.i = save
      }
      return { type: 'number', value: Number(word) }
    }
    return word
  }

  /** The next object; a keyword is an error here. */
  value(): PdfObject {
    const next = this.next()
    if (typeof next === 'string') throw new FdfParseError(`keyword ${next}`)
    return next
  }

  private dict(): PdfObject {
    this.i += 2
    const entries = new Map<string, PdfObject>()
    for (;;) {
      this.skipSpace()
      if (this.bytes[this.i] === 0x3e && this.bytes[this.i + 1] === 0x3e) {
        this.i += 2
        return { type: 'dict', entries }
      }
      const key = this.value()
      if (key.type !== 'name') throw new FdfParseError('key')
      entries.set(key.name, this.value())
    }
  }

  private name(): string {
    this.i++
    const out: number[] = []
    const { bytes } = this
    while (
      this.i < bytes.length &&
      !WHITESPACE.has(bytes[this.i]) &&
      !DELIMITERS.has(bytes[this.i])
    ) {
      if (
        bytes[this.i] === 0x23 &&
        /^[0-9a-fA-F]{2}$/.test(String.fromCharCode(bytes[this.i + 1], bytes[this.i + 2]))
      ) {
        out.push(Number.parseInt(String.fromCharCode(bytes[this.i + 1], bytes[this.i + 2]), 16))
        this.i += 3
      } else out.push(bytes[this.i++])
    }
    const raw = Uint8Array.from(out)
    return utf8(raw) ?? String.fromCharCode(...raw)
  }

  private hex(): Uint8Array {
    this.i++
    let digits = ''
    while (this.i < this.bytes.length && this.bytes[this.i] !== 0x3e) {
      const char = String.fromCharCode(this.bytes[this.i++])
      if (/[0-9a-fA-F]/.test(char)) digits += char
    }
    this.i++
    if (digits.length % 2) digits += '0'
    const out = new Uint8Array(digits.length / 2)
    for (let k = 0; k < out.length; k++)
      out[k] = Number.parseInt(digits.slice(k * 2, k * 2 + 2), 16)
    return out
  }

  private literal(): Uint8Array {
    const { bytes } = this
    this.i++
    const out: number[] = []
    let depth = 1
    while (this.i < bytes.length) {
      const byte = bytes[this.i++]
      if (byte === 0x5c) {
        const escaped = bytes[this.i++]
        const simple: Record<number, number> = {
          0x6e: 0x0a,
          0x72: 0x0d,
          0x74: 0x09,
          0x62: 0x08,
          0x66: 0x0c,
          0x28: 0x28,
          0x29: 0x29,
          0x5c: 0x5c,
        }
        if (escaped in simple) out.push(simple[escaped])
        else if (escaped >= 0x30 && escaped <= 0x37) {
          let octal = escaped - 0x30
          for (let k = 0; k < 2 && bytes[this.i] >= 0x30 && bytes[this.i] <= 0x37; k++)
            octal = octal * 8 + (bytes[this.i++] - 0x30)
          out.push(octal & 0xff)
        } else if (escaped === 0x0d) {
          // A line continuation.
          if (bytes[this.i] === 0x0a) this.i++
        } else if (escaped !== 0x0a) out.push(escaped)
      } else if (byte === 0x28) {
        depth++
        out.push(byte)
      } else if (byte === 0x29) {
        if (--depth === 0) return Uint8Array.from(out)
        out.push(byte)
      } else if (byte === 0x0d) {
        // An end of line in a string is a line feed.
        if (bytes[this.i] === 0x0a) this.i++
        out.push(0x0a)
      } else out.push(byte)
    }
    throw new FdfParseError('string')
  }

  /** Skips a stream's data after its dictionary (`stream` read): by `/Length`, else to `endstream`. */
  skipStream(length: number | null): void {
    const { bytes } = this
    if (bytes[this.i] === 0x0d) this.i++
    if (bytes[this.i] === 0x0a) this.i++
    if (length !== null && length >= 0) this.i += length
    const marker = 'endstream'
    for (; this.i < bytes.length; this.i++) {
      let found = true
      for (let k = 0; k < marker.length; k++)
        if (bytes[this.i + k] !== marker.charCodeAt(k)) {
          found = false
          break
        }
      if (found) {
        this.i += marker.length
        return
      }
    }
  }
}

/** The objects and trailer of an FDF file. */
function readFdfObjects(bytes: Uint8Array): {
  objects: Map<string, PdfObject>
  trailer: PdfObject | null
  loose: PdfObject[]
} {
  const reader = new PdfObjectReader(bytes)
  const objects = new Map<string, PdfObject>()
  const loose: PdfObject[] = []
  let trailer: PdfObject | null = null
  const stack: (PdfObject | string)[] = []
  while (!reader.atEnd()) {
    let next: PdfObject | string
    try {
      next = reader.next()
    } catch (error) {
      if (error instanceof FdfParseError) break
      throw error
    }
    if (next === 'obj') {
      const gen = stack.pop()
      const num = stack.pop()
      if (
        typeof num !== 'object' ||
        num.type !== 'number' ||
        typeof gen !== 'object' ||
        gen.type !== 'number'
      )
        throw new FdfParseError('obj')
      const value = reader.value()
      let after = reader.word()
      if (after === 'stream') {
        const length =
          value.type === 'dict' && value.entries.get('Length')?.type === 'number'
            ? (value.entries.get('Length') as { value: number }).value
            : null
        reader.skipStream(length)
        after = reader.word()
      }
      objects.set(`${num.value} ${gen.value}`, value)
      if (after !== 'endobj') throw new FdfParseError('endobj')
    } else if (next === 'trailer') trailer = reader.value()
    else if (typeof next === 'string') stack.length = 0
    else {
      stack.push(next)
      if (next.type === 'dict') loose.push(next)
    }
  }
  return { objects, trailer, loose }
}

/** Reads the fields of an FDF file (see the file's notes). */
export function readFormDataFdf(
  input: Uint8Array | string,
): { rows: FormDataRow[] } | { refusal: string } {
  const bytes =
    typeof input === 'string' ? Uint8Array.from(input, (c) => c.charCodeAt(0) & 0xff) : input
  let parsed: ReturnType<typeof readFdfObjects>
  try {
    parsed = readFdfObjects(bytes)
  } catch {
    return { refusal: FORM_DATA_REFUSALS.fdf }
  }
  const { objects } = parsed
  const resolve = (object: PdfObject | undefined, depth = 0): PdfObject | undefined =>
    object?.type === 'ref' && depth < 32
      ? resolve(objects.get(`${object.num} ${object.gen}`), depth + 1)
      : object
  const fdfOf = (object: PdfObject | undefined): PdfObject | undefined => {
    const dict = resolve(object)
    return dict?.type === 'dict' ? resolve(dict.entries.get('FDF')) : undefined
  }
  const trailer = resolve(parsed.trailer ?? undefined)
  let fdf = trailer?.type === 'dict' ? fdfOf(trailer.entries.get('Root')) : undefined
  if (fdf?.type !== 'dict')
    for (const object of [...objects.values(), ...parsed.loose]) {
      fdf = fdfOf(object)
      if (fdf?.type === 'dict') break
    }
  if (fdf?.type !== 'dict') return { refusal: FORM_DATA_REFUSALS.fdf }
  const fields = resolve(fdf.entries.get('Fields'))
  if (fields?.type !== 'array') return { refusal: FORM_DATA_REFUSALS.empty }
  const items: FormDataItem[] = []
  const textOf = (object: PdfObject | undefined): string | null => {
    const value = resolve(object)
    if (value?.type === 'string') return value.text
    if (value?.type === 'name') return value.name
    if (value?.type === 'number') return String(value.value)
    if (value?.type === 'bool') return value.value ? 'true' : 'false'
    return null
  }
  const walk = (list: PdfObject[], parent: string, seen: Set<PdfObject>, depth: number) => {
    if (depth > 32) return
    for (const entry of list) {
      const field = resolve(entry)
      if (field?.type !== 'dict' || seen.has(field)) continue
      seen.add(field)
      const part = textOf(field.entries.get('T'))
      const name = part === null ? parent : parent ? `${parent}.${part}` : part
      const value = resolve(field.entries.get('V'))
      if (name && value) {
        if (value.type === 'array')
          items.push({
            name,
            value: value.items.flatMap((item) => {
              const text = textOf(item)
              return text === null ? [] : [text]
            }),
          })
        else {
          const text = textOf(value)
          if (text !== null) items.push({ name, value: text })
        }
      }
      const kids = resolve(field.entries.get('Kids'))
      if (kids?.type === 'array') walk(kids.items, name, seen, depth + 1)
    }
  }
  walk(fields.items, '', new Set(), 0)
  return { rows: [{ items }] }
}

/** A tree of dotted names (FDF `/Kids`, XFDF nested `<field>`), in the order first met. */
interface NameNode {
  part: string
  item?: FormDataItem
  children: NameNode[]
}

function nameTree(items: readonly FormDataItem[]): NameNode[] {
  const roots: NameNode[] = []
  for (const item of items) {
    let level = roots
    let node: NameNode | undefined
    for (const part of item.name.split('.')) {
      node = level.find((child) => child.part === part)
      if (!node) {
        node = { part, children: [] }
        level.push(node)
      }
      level = node.children
    }
    if (node) node.item = item
  }
  return roots
}

/** The FDF value of an item: names for checkboxes and radio groups, strings otherwise. */
function fdfValue(item: FormDataItem): string {
  if (Array.isArray(item.value)) return `[${item.value.map(encodePdfString).join(' ')}]`
  if (item.kind === 'checkbox' || item.kind === 'radio') return encodePdfName(item.value)
  return encodePdfString(item.value)
}

/**
 * An FDF file of `items` (see the file's notes); `fileName`, when given, is written as `/F` (the
 * PDF the data belongs to). Bytes: the header's binary comment is not text.
 */
export function writeFormDataFdf(
  items: readonly FormDataItem[],
  options: { fileName?: string } = {},
): Uint8Array {
  const field = (node: NameNode): string => {
    let out = `<</T${encodePdfString(node.part)}`
    if (node.item) out += `/V${fdfValue(node.item)}`
    if (node.children.length) out += `/Kids[${node.children.map(field).join('\n')}]`
    return `${out}>>`
  }
  const fields = nameTree(items).map(field).join('\n')
  const file = options.fileName ? `/F${encodePdfString(options.fileName)}` : ''
  const text =
    '%FDF-1.2\n%\xe2\xe3\xcf\xd3\n1 0 obj\n' +
    `<</FDF<</Fields[\n${fields}\n]${file}>>>>\nendobj\ntrailer\n<</Root 1 0 R>>\n%%EOF\n`
  return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff)
}

// ---------------------------------------------------------------------------------------------
// XFDF

const XFDF_NAMESPACE = 'http://ns.adobe.com/xfdf/'

/** XML text and attribute escaping; characters XML 1.0 cannot hold are left out. */
export function escapeXml(text: string): string {
  return text
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\r/g, '&#13;')
}

/** An XFDF file of `items`; `fileName`, when given, as `<f href>`. */
export function writeFormDataXfdf(
  items: readonly FormDataItem[],
  options: { fileName?: string } = {},
): string {
  const field = (node: NameNode, indent: string): string => {
    const inner: string[] = []
    if (node.item) {
      const values = Array.isArray(node.item.value) ? node.item.value : [node.item.value]
      for (const value of values) inner.push(`${indent}  <value>${escapeXml(value)}</value>`)
    }
    for (const child of node.children) inner.push(field(child, `${indent}  `))
    const name = escapeXml(node.part)
    return inner.length
      ? `${indent}<field name="${name}">\n${inner.join('\n')}\n${indent}</field>`
      : `${indent}<field name="${name}"/>`
  }
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<xfdf xmlns="${XFDF_NAMESPACE}" xml:space="preserve">`,
  ]
  if (options.fileName) lines.push(`  <f href="${escapeXml(options.fileName)}"/>`)
  const tree = nameTree(items)
  if (tree.length)
    lines.push('  <fields>', ...tree.map((node) => field(node, '    ')), '  </fields>')
  else lines.push('  <fields/>')
  lines.push('</xfdf>', '')
  return lines.join('\n')
}

interface XmlElement {
  name: string
  attributes: Map<string, string>
  children: (XmlElement | string)[]
}

class XmlParseError extends Error {}

const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_match, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16))
    if (entity.startsWith('#')) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10))
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity] as string
  })

/** The local name of an XML name (`xfdf:field` → `field`). */
const localName = (name: string): string => name.slice(name.indexOf(':') + 1)

/** A small XML reader: elements, attributes, text, CDATA; comments, PIs and DOCTYPE skipped. */
export function parseXml(text: string): XmlElement {
  let i = 0
  const root: XmlElement = { name: '#document', attributes: new Map(), children: [] }
  const stack: XmlElement[] = [root]
  const skipTo = (marker: string) => {
    const end = text.indexOf(marker, i)
    if (end < 0) throw new XmlParseError(marker)
    i = end + marker.length
  }
  while (i < text.length) {
    const lt = text.indexOf('<', i)
    const chunk = text.slice(i, lt < 0 ? text.length : lt)
    if (chunk) stack[stack.length - 1].children.push(decodeEntities(chunk))
    if (lt < 0) break
    i = lt
    if (text.startsWith('<!--', i)) skipTo('-->')
    else if (text.startsWith('<?', i)) skipTo('?>')
    else if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i)
      if (end < 0) throw new XmlParseError('CDATA')
      stack[stack.length - 1].children.push(text.slice(i + 9, end))
      i = end + 3
    } else if (text.startsWith('<!', i)) {
      // DOCTYPE, with an internal subset in brackets.
      let depth = 0
      for (; i < text.length; i++) {
        if (text[i] === '[') depth++
        else if (text[i] === ']') depth--
        else if (text[i] === '>' && depth <= 0) break
      }
      i++
    } else if (text.startsWith('</', i)) {
      const end = text.indexOf('>', i)
      if (end < 0) throw new XmlParseError('end tag')
      const name = localName(text.slice(i + 2, end).trim())
      const open = stack.pop()
      if (!open || open === root || open.name !== name) throw new XmlParseError(`</${name}>`)
      i = end + 1
    } else {
      const match = /^<([^\s/>]+)/.exec(text.slice(i, i + 256))
      if (!match) throw new XmlParseError('tag')
      i += match[0].length
      const element: XmlElement = {
        name: localName(match[1]),
        attributes: new Map(),
        children: [],
      }
      const attribute = /\s*([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')|\s*(\/?>)/y
      for (;;) {
        attribute.lastIndex = i
        const found = attribute.exec(text)
        if (!found) throw new XmlParseError('attribute')
        i = attribute.lastIndex
        if (found[5]) {
          stack[stack.length - 1].children.push(element)
          if (found[5] === '>') stack.push(element)
          break
        }
        element.attributes.set(localName(found[1]), decodeEntities(found[3] ?? found[4] ?? ''))
      }
    }
  }
  if (stack.length !== 1) throw new XmlParseError('unclosed')
  return root
}

const elements = (element: XmlElement, name?: string): XmlElement[] =>
  element.children.filter(
    (child): child is XmlElement => typeof child !== 'string' && (!name || child.name === name),
  )

const textContent = (element: XmlElement): string =>
  element.children.map((child) => (typeof child === 'string' ? child : textContent(child))).join('')

/** Reads the fields of an XFDF file (see the file's notes). */
export function readFormDataXfdf(text: string): { rows: FormDataRow[] } | { refusal: string } {
  let document: XmlElement
  try {
    document = parseXml(text)
  } catch {
    return { refusal: FORM_DATA_REFUSALS.xfdf }
  }
  const xfdf = elements(document, 'xfdf')[0]
  if (!xfdf) return { refusal: FORM_DATA_REFUSALS.xfdf }
  const items: FormDataItem[] = []
  const walk = (field: XmlElement, parent: string) => {
    const part = field.attributes.get('name') ?? ''
    const name = parent ? (part ? `${parent}.${part}` : parent) : part
    const values = elements(field, 'value').map(textContent)
    if (!values.length) {
      const rich = elements(field, 'value-richtext')[0]
      if (rich) values.push(textContent(rich).trim())
    }
    if (name && values.length) items.push({ name, value: values.length === 1 ? values[0] : values })
    for (const child of elements(field, 'field')) walk(child, name)
  }
  for (const fields of elements(xfdf, 'fields'))
    for (const field of elements(fields, 'field')) walk(field, '')
  return { rows: [{ items }] }
}

// ---------------------------------------------------------------------------------------------
// Any of the three

/** The format of a file's text or bytes: FDF by its header, XFDF by its root, else CSV. */
export function formDataFormatOf(input: Uint8Array | string): FormDataFormat {
  const head =
    typeof input === 'string'
      ? input.slice(0, 1024)
      : String.fromCharCode(...input.subarray(0, 1024))
  if (/^\s*%FDF-/.test(head)) return 'fdf'
  if (/<([\w-]+:)?xfdf[\s>]/.test(head)) return 'xfdf'
  return 'csv'
}

/** The rows of a form data file of any of the three formats. */
export function readFormData(
  input: Uint8Array | string,
): { format: FormDataFormat; rows: FormDataRow[] } | { refusal: string } {
  const format = formDataFormatOf(input)
  const text = () => (typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input))
  const read =
    format === 'fdf'
      ? readFormDataFdf(input)
      : format === 'xfdf'
        ? readFormDataXfdf(text())
        : readFormDataCsv(text())
  if ('refusal' in read) return read
  if (!read.rows.some((row) => row.items.length)) return { refusal: FORM_DATA_REFUSALS.empty }
  return { format, rows: read.rows }
}

const comparableName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/\.pdf$/, '')

/**
 * The row of `rows` for the PDF named `names` (its document name, id or file name): the row whose
 * `document` names it; without a document column the only row. Refused when no row names it, or
 * when several rows have no document column.
 */
export function formDataRowFor(
  rows: readonly FormDataRow[],
  names: readonly string[],
): FormDataRow | { refusal: string } {
  const named = rows.filter((row) => row.document !== undefined)
  if (!named.length) return rows.length === 1 ? rows[0] : { refusal: FORM_DATA_REFUSALS.csvRows }
  const wanted = new Set(names.map(comparableName))
  return (
    named.find((row) => wanted.has(comparableName(row.document ?? ''))) ??
    (rows.length === 1 ? rows[0] : { refusal: FORM_DATA_REFUSALS.noRow })
  )
}

// ---------------------------------------------------------------------------------------------
// Planning an import onto a document's fields

/**
 * Checks and may normalize a text value against a field's format and range (FA27, `FA-f`): the
 * text to save, or why it is refused.
 */
export type FormValueValidator = (
  field: PdfDocumentFormField,
  text: string,
) => { text: string } | { refusal: string }

/** A value not taken, with the reason. */
export interface FormDataRefusal {
  name: string
  /** The value as the file gave it (a list joined with `, `). */
  value: string
  reason: string
}

export interface FormDataImportPlan {
  /** The values to set, by name, in the file's order. */
  values: { name: string; value: PdfFormValue }[]
  /** Names no field of the document has. */
  unknown: string[]
  refused: FormDataRefusal[]
}

const OFF_WORDS = new Set(['off', '', 'false', '0', 'no', 'n'])
const ON_WORDS = new Set(['on', 'true', '1', 'yes', 'y', 'x'])

/** The option values of a choice field `texts` name (by value, else by label), or the bad one. */
function choiceValues(
  field: PdfDocumentFormField,
  texts: readonly string[],
): { values: string[] } | { bad: string } {
  const options = field.options ?? []
  if (!options.length) return { values: [...texts] }
  const values: string[] = []
  for (const text of texts) {
    const option =
      options.find((o) => o.value === text) ?? options.find((o) => o.label === text) ?? null
    if (option) values.push(option.value)
    else if (field.kind === 'dropdown' && field.editable) values.push(text)
    else return { bad: text }
  }
  return { values }
}

/** Why `field` takes no imported value at all, or null. */
function fieldRefusal(field: PdfDocumentFormField): string | null {
  if (!formFieldHasValue(field.kind)) return FORM_DATA_REASONS.noValue
  if (field.link) return FORM_DATA_REASONS.linked
  if (field.calculate !== undefined) return FORM_DATA_REASONS.calculated
  if (field.readOnly) return FORM_DATA_REASONS.readOnly
  return null
}

/** One field's value from a file's value: the value, `skip` (a radio left as it is) or a reason. */
export function formValueFromData(
  field: PdfDocumentFormField,
  raw: FormDataValue,
  validate?: FormValueValidator,
): { value: PdfFormValue } | { skip: true } | { refusal: string } {
  const refusal = fieldRefusal(field)
  if (refusal) return { refusal }
  const single = (): string | null =>
    Array.isArray(raw) ? (raw.length === 1 ? raw[0] : raw.length ? null : '') : raw
  switch (field.kind) {
    case 'text': {
      const text = single()
      if (text === null) return { refusal: FORM_DATA_REASONS.list }
      if (field.maxLength && text.length > field.maxLength)
        return { refusal: FORM_DATA_REASONS.tooLong(field.maxLength) }
      if (validate && text !== '') {
        const checked = validate(field, text)
        if ('refusal' in checked) return checked
        return { value: checked.text }
      }
      return { value: text }
    }
    case 'dropdown': {
      const text = single()
      if (text === null) return { refusal: FORM_DATA_REASONS.list }
      if (text === '') return { value: '' }
      const chosen = choiceValues(field, [text])
      return 'bad' in chosen
        ? { refusal: FORM_DATA_REASONS.notChoice }
        : { value: chosen.values[0] }
    }
    case 'listbox': {
      const texts = (Array.isArray(raw) ? raw : raw.split(/\r?\n/)).filter((text) => text !== '')
      if (texts.length > 1 && !field.multiSelect) return { refusal: FORM_DATA_REASONS.oneChoice }
      const chosen = choiceValues(field, texts)
      return 'bad' in chosen ? { refusal: FORM_DATA_REASONS.notChoice } : { value: chosen.values }
    }
    case 'checkbox': {
      const text = single()
      if (text === null) return { refusal: FORM_DATA_REASONS.list }
      if (field.widgets.some((widget) => widget.onValue === text && text !== FORM_DATA_OFF))
        return { value: true }
      const word = text.trim().toLowerCase()
      if (OFF_WORDS.has(word)) return { value: false }
      if (ON_WORDS.has(word)) return { value: true }
      return { refusal: FORM_DATA_REASONS.checkbox }
    }
    case 'radio': {
      const text = single()
      if (text === null) return { refusal: FORM_DATA_REASONS.list }
      if (text === '' || text === FORM_DATA_OFF) return { skip: true }
      if (field.widgets.some((widget) => widget.onValue === text)) return { value: { radio: text } }
      return { refusal: FORM_DATA_REASONS.radio }
    }
    default:
      return { refusal: FORM_DATA_REASONS.noValue }
  }
}

const shownValue = (value: FormDataValue): string =>
  Array.isArray(value) ? value.join(', ') : value

/** The values of `items` the document's fields take, the unknown names and the refusals. */
export function planFormDataImport(
  form: PdfDocumentForm,
  items: readonly FormDataItem[],
  options: { validate?: FormValueValidator } = {},
): FormDataImportPlan {
  const plan: FormDataImportPlan = { values: [], unknown: [], refused: [] }
  const latest = new Map<string, FormDataItem>()
  for (const item of items) {
    latest.delete(item.name)
    latest.set(item.name, item)
  }
  for (const item of latest.values()) {
    const field = form.byName.get(item.name)
    if (!field) {
      const empty = Array.isArray(item.value) ? !item.value.length : item.value === ''
      if (!empty) plan.unknown.push(item.name)
      continue
    }
    const result = formValueFromData(field, item.value, options.validate)
    if ('value' in result) plan.values.push({ name: item.name, value: result.value })
    else if ('refusal' in result)
      plan.refused.push({ name: item.name, value: shownValue(item.value), reason: result.refusal })
  }
  return plan
}
