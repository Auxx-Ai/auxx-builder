/**
 * A dimension's text read from a file: the first line of an imported measurement's `/Contents`
 * (`imported.valueText`) is what the file shows. When it is not the value the dimension measures
 * here, it becomes the dimension's own label: text around `[value]` when it wraps the value's text
 * (`Wall [value] TYP`), else the text alone, with the value of now as the stale guard's reference.
 * A dimension without a value here (not calibrated) keeps the file's text out: there is nothing to
 * tell it from.
 *
 * Feet and inch marks compare as one: Bluebeam writes `'` and `"`, the app `′` and `″`; a text that
 * is a length or an angle with its unit within `IMPORTED_VALUE_TOLERANCE` of the value is the value
 * written another way (another rounding or spacing), not a text.
 */
import { isDimensionMeasurementKind } from '../measure/chain'
import { dimensionMeasured } from '../measure/dimension-text'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { escapeLabelLiteral, LABEL_KEYS } from '../model/label-text'
import { parseDegrees } from '../../units/angle'
import { parseLength } from '../../units/length'

/** How far a written value may be from the measured one and still be it: real mm, or degrees. */
export const IMPORTED_VALUE_TOLERANCE = Object.freeze({ mm: 2, relative: 0.002, degrees: 0.5 })

/** Whether `text` writes `measured` (real mm; degrees for an Angle) with its unit. */
function writesValue(text: string, measured: number, angle: boolean): boolean {
  const bare = text.replace(/^(?:R|⌀|Ø|⌒)\s*/u, '').trim()
  if (angle) {
    if (!bare.includes('°')) return false
    const parsed = parseDegrees(bare)
    return parsed.ok && Math.abs(parsed.degrees - measured) <= IMPORTED_VALUE_TOLERANCE.degrees
  }
  if (!/['"′″]|\d\s*(?:ft|in|mm|m)\b/.test(bare)) return false
  const parsed = parseLength(bare, 'mm')
  const tolerance = Math.max(
    IMPORTED_VALUE_TOLERANCE.mm,
    measured * IMPORTED_VALUE_TOLERANCE.relative,
  )
  return parsed.ok && Math.abs(parsed.millimeters - measured) <= tolerance
}

/**
 * The quantity names `/Contents` writes after the label (`measurementContents`, export
 * `CONTENT_QUANTITY_NAMES`, in order), then `Scale:` and a count's `Mark:`.
 */
export const CONTENTS_QUANTITY_NAMES: readonly string[] = Object.freeze([
  'Length',
  'Area',
  'Wall area',
  'Plan area',
  'Volume',
  'Count',
  'Footprint area',
  'Perimeter',
  'Contact area',
  'Angle',
  'Slope',
  'Waste',
])

/**
 * The label part of a measurement's `/Contents`: the lines before the quantities, `Scale:` and
 * `Mark:` lines written after it. Read from the end, each name at most once and in the order
 * written, so a label line such as `Length: 12′` stays the label's.
 */
export function contentsLabelText(contents: string): string {
  const lines = contents.split(/\r\n|\r|\n/)
  const tail = [...CONTENTS_QUANTITY_NAMES, 'Scale', 'Mark']
  let next = tail.length
  while (lines.length > 1) {
    const last = lines[lines.length - 1]
    let at = next - 1
    while (at >= 0 && !last.startsWith(`${tail[at]}: `)) at--
    if (at < 0) break
    next = at
    lines.pop()
  }
  return lines.join('\n')
}

/** Marks and spaces as one (each character to one, so indexes stay the same). */
const normalized = (text: string): string =>
  text.replace(/′/g, "'").replace(/″/g, '"').replace(/\s/g, ' ')

/** What a file's text gives a dimension: its own label, with the value or not. */
export interface ImportedDimensionLabel {
  /** The label's text (`label-text.ts`): `Wall [value] TYP`, or the file's text alone. */
  label: string
  /** The label has no `[value]` (it is the file's text alone), so it saves a stale reference. */
  replaced: boolean
}

/**
 * The label `shown` gives a dimension whose value reads `main` and measures `measured` (real mm;
 * degrees for an Angle, `angle`); null when it shows the value.
 */
export function dimensionTextFromContents(
  shown: string,
  main: string,
  measured?: { value: number; angle: boolean },
): ImportedDimensionLabel | null {
  const text = shown.trim()
  if (!text) return null
  if (measured && writesValue(text, measured.value, measured.angle)) return null
  const value = normalized(main)
  const at = normalized(text).indexOf(value)
  if (at < 0) return { label: escapeLabelLiteral(text), replaced: true }
  // The file's own spacing and line breaks around the value are kept (LB11: lines after the
  // value's stand below a dimension line), each line trimmed.
  const prefix = text.slice(0, at)
  const suffix = text.slice(at + value.length)
  if (!prefix.trim() && !suffix.trim()) return null
  const label = `${escapeLabelLiteral(prefix)}[${LABEL_KEYS.value}]${escapeLabelLiteral(suffix)}`
    .split('\n')
    .map((line) => line.trim().replace(/[ \t]+/g, ' '))
    .join('\n')
  return { label, replaced: false }
}

/**
 * Gives an imported dimension of `document` (its calibrations and types as planned) the label its
 * file shows (in place; LB23), every line before the quantities: text around the value's text
 * with `[value]`, else the text alone with the value of now as its stale reference. A dimension
 * that shows its value (within `IMPORTED_VALUE_TOLERANCE`) keeps the label it has.
 */
export function applyImportedDimensionText(document: PdfDocument, markup: PdfMarkup): void {
  if (!('typeId' in markup) || !isDimensionMeasurementKind(markup.kind)) return
  const contents = markup.imported?.valueText
  if (contents === undefined) return
  const shown = contentsLabelText(contents)
  const dimension = markup as PdfMeasurementMarkup
  const value = measureValue(document, dimension)
  const measuredMm = dimensionMeasured(dimension.kind, value.quantities)
  if (measuredMm === undefined) return
  const text = dimensionTextFromContents(shown, value.text.main, {
    value: measuredMm,
    angle: dimension.kind === 'measure-angle',
  })
  if (!text) return
  dimension.labelText = text.label
  if (text.replaced) dimension.labelReference = { measuredMm }
  else delete dimension.labelReference
}
