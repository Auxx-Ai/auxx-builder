/**
 * Field formats in an exported PDF (`FA-f`):
 *
 * - `writeFieldFormatActions` writes a field's `/AA /F` (format), `/K` (keystroke) and `/V`
 *   (validate, the range) as JavaScript actions with Acrobat's own calls (`fieldFormatScripts`),
 *   keeping the field's other additional actions (`/C`, mouse and focus actions). Without a format
 *   it removes `/F`, `/K` and `/V` that hold Acrobat's format calls, and leaves other scripts. Export
 *   of owned forms (`FA-c`) calls it on each text field's dictionary.
 * - `fieldDictFormat` reads the format a field dictionary's `/AA` says (B2 export of a file's
 *   form draws a changed value's appearance formatted, as Acrobat would).
 */
import { PDFDict, PDFHexString, PDFName, type PDFObject, PDFStream, PDFString } from 'pdf-lib'
import {
  type FieldFormatScripts,
  fieldFormatScripts,
  parseFieldFormatScripts,
} from '../forms/formats'
import type { PdfFieldFormat } from '../model/owned-form'

const N = (name: string) => PDFName.of(name)

/** The `/AA` keys of each script. */
const KEYS: readonly [keyof FieldFormatScripts, string][] = [
  ['format', 'F'],
  ['keystroke', 'K'],
  ['validate', 'V'],
]

/** Acrobat's format and range calls, which a field without a format loses. */
const FORMAT_CALL =
  /\bAF(Number|Percent|Date|Time|Special)_(Format|Keystroke|FormatEx|KeystrokeEx)\s*\(|\bAFRange_Validate\s*\(/

/** A text string: literal when ASCII, else UTF-16 hex (a `€` currency). */
function textObject(text: string): PDFString | PDFHexString {
  return /^[\x20-\x7e\n\r\t]*$/.test(text)
    ? PDFString.of(escapeLiteral(text))
    : PDFHexString.fromText(text)
}

/** `PDFString.of` writes its text as is: parentheses and backslashes need escaping. */
const escapeLiteral = (text: string) =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')

/** The JavaScript of an action dictionary, or undefined. */
function actionScript(action: PDFObject | undefined): string | undefined {
  if (!(action instanceof PDFDict)) return undefined
  if (action.lookup(N('S')) !== N('JavaScript')) return undefined
  const js = action.lookup(N('JS'))
  if (js instanceof PDFString || js instanceof PDFHexString) return js.decodeText()
  if (js instanceof PDFStream) {
    try {
      return new TextDecoder().decode(js.getContents())
    } catch {
      return undefined
    }
  }
  return undefined
}

/** Writes `format`'s `/AA /F`, `/K` and `/V` on the field dictionary `dict` (module comment). */
export function writeFieldFormatActions(dict: PDFDict, format: PdfFieldFormat | undefined): void {
  const scripts = fieldFormatScripts(format)
  const existing = dict.lookup(N('AA'))
  const aa = existing instanceof PDFDict ? existing : dict.context.obj({})
  for (const [name, key] of KEYS) {
    const script = scripts[name]
    if (script !== undefined) {
      aa.set(N(key), dict.context.obj({ S: N('JavaScript'), JS: textObject(script) }))
      continue
    }
    const old = actionScript(aa.lookup(N(key)))
    if (old !== undefined && FORMAT_CALL.test(old)) aa.delete(N(key))
  }
  if (aa.keys().length === 0) {
    dict.delete(N('AA'))
    return
  }
  if (!(existing instanceof PDFDict)) dict.set(N('AA'), aa)
}

/** The format the field dictionary's `/AA` says, or undefined. */
export function fieldDictFormat(dict: PDFDict): PdfFieldFormat | undefined {
  const aa = dict.lookup(N('AA'))
  if (!(aa instanceof PDFDict)) return undefined
  return parseFieldFormatScripts({
    format: actionScript(aa.lookup(N('F'))),
    keystroke: actionScript(aa.lookup(N('K'))),
    validate: actionScript(aa.lookup(N('V'))),
  })
}
