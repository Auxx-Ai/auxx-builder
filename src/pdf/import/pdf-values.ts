/**
 * Writing PDF object syntax from the reader's plain values (`PdfRawValue`), for the unmodeled keys
 * an imported markup keeps (`markup.imported.extra`, PDF-4 brief decision 3) and the extra keys of
 * an imported custom column. pdf-lib parses the text back into the export's context, so only what
 * ISO 32000-1 §7.3 allows inline is written: a stream or an unfollowed reference cannot be, and
 * makes the value unwritable (`null`).
 */
import type { PdfRawValue } from '../../integrations/pdf/annotations'

/** A finite number as PDF writes it: no exponent, at most ten decimals, trailing zeros dropped. */
export function pdfNumberToken(value: number): string | null {
  if (!Number.isFinite(value)) return null
  if (Number.isInteger(value)) return String(value)
  const fixed = value.toFixed(10).replace(/0+$/, '').replace(/\.$/, '')
  return fixed === '-0' ? '0' : fixed
}

const NAME_DELIMITERS = new Set('()<>[]{}/%#'.split(''))

/** A name token (`/Name`), with `#xx` escapes for bytes outside the regular characters. */
export function pdfNameToken(name: string): string {
  let token = '/'
  for (const byte of new TextEncoder().encode(name)) {
    const char = String.fromCharCode(byte)
    token +=
      byte > 0x20 && byte < 0x7f && !NAME_DELIMITERS.has(char)
        ? char
        : `#${byte.toString(16).padStart(2, '0').toUpperCase()}`
  }
  return token
}

/** A text string: a literal string when it is printable ASCII, else UTF-16BE hex with a BOM. */
export function pdfStringToken(text: string): string {
  if (/^[\x20-\x7e\r\n\t]*$/.test(text))
    return `(${text
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\t/g, '\\t')})`
  let hex = 'FEFF'
  for (let i = 0; i < text.length; i++)
    hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

/** A plain value as PDF syntax, or `null` when it holds a stream or an unfollowed reference. */
export function pdfValueToken(value: PdfRawValue): string | null {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return pdfNumberToken(value)
  if (typeof value === 'string') return pdfStringToken(value)
  if (Array.isArray(value)) {
    const items: string[] = []
    for (const item of value) {
      const token = pdfValueToken(item)
      if (token === null) return null
      items.push(token)
    }
    return `[${items.join(' ')}]`
  }
  if ('name' in value) return pdfNameToken(value.name)
  if ('dict' in value) return pdfDictToken(value.dict)
  return null
}

/** Dictionary entries as `<< /Key value … >>` (`<<>>` when empty); `null` when one is unwritable. */
export function pdfDictToken(entries: { readonly [key: string]: PdfRawValue }): string | null {
  const parts: string[] = []
  for (const [key, item] of Object.entries(entries)) {
    const token = pdfValueToken(item)
    if (token === null) return null
    parts.push(`${pdfNameToken(key)} ${token}`)
  }
  return parts.length ? `<< ${parts.join(' ')} >>` : '<<>>'
}

/**
 * Whether a value as pdf-lib serialized it (`toString()`) holds an indirect reference (`12 0 R`),
 * which points into the source file and cannot be written into another one as it stands. A literal
 * string that happens to read like one counts too (the caller then writes the plain value).
 */
export const hasPdfReference = (serialized: string): boolean =>
  /(?:^|[\s[<>])\d+\s+\d+\s+R(?=$|[\s\]>/])/.test(serialized)
