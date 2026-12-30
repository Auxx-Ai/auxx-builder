/**
 * Callouts and section marks (improvement plan IM-6): "1/A3.50", "SEE 1/2.09", "3/S4.01", "DETAIL 3
 * ON S4.01", a bubble with "16" over "S3.11", read from text or from the text at a point of a page,
 * and matched to the sheet index (`title-block.ts`). Pure.
 *
 * A sheet named without its discipline ("2.09") matches the sheets whose number ends with it after
 * letters only ("S2.09", "A2.09"); several such sheets make the match ambiguous, and all are given.
 */
import type { PdfBox, PdfPoint, PdfTextRun } from '../../integrations/pdf'
import { boxCenter, cleanText, linesBySize, runHeight, unionBox } from './frame'
import { foldSheetNumber, type SheetRead } from './title-block'

/** A reference: the detail or section number (null for a whole sheet) and the sheet. */
export interface DrawingReference {
  detail: string | null
  sheet: string
}

/** A sheet number in a reference: `A3.50`, `S-201`, `A 223`, `2.09`, `S2.B8B`. */
const SHEET = String.raw`(?:[A-Z]{1,3}[-. ]?\d[0-9A-Z]*(?:[.\-][0-9A-Z]+)*|\d+[.\-]\d+[0-9A-Z]*(?:[.\-][0-9A-Z]+)*)`
const DETAIL = String.raw`(?:[A-Z]?\d{1,3}[A-Z]?|[A-Z]{1,2})`
const LEAD = String.raw`(?:SEE\s+|REF(?:ER)?\.?\s+(?:TO\s+)?)?(?:(?:DETAIL|DET\.?|SECTION|SECT?\.?|ELEVATION|ELEV\.?)\s+)?`
const SLASHED = new RegExp(String.raw`^${LEAD}(${DETAIL})\s*/\s*(${SHEET})$`)
const ON_SHEET = new RegExp(
  String.raw`^${LEAD}(${DETAIL})\s+(?:ON|AT)\s+(?:SHEET\s+|SHT\.?\s+)?(${SHEET})$`,
)
const STACKED = new RegExp(String.raw`^(${DETAIL})\s+(${SHEET})$`)
const SHEET_ONLY = new RegExp(String.raw`^(?:SEE\s+)?(?:SHEET\s+|SHT\.?\s+|DWG\.?\s+)?(${SHEET})$`)
const DETAIL_ONLY = new RegExp(String.raw`^${DETAIL}$`)
/** A sheet number with letters, or digits with a dot or dash: never a bare number or a fraction. */
const SHEET_ALONE = new RegExp(String.raw`^${SHEET}$`)

/** The reference `text` names, or null. Trailing words ("FOR SHEET NOTES.") are left out. */
export function parseReference(text: string): DrawingReference | null {
  const clean = cleanText(text)
    .toUpperCase()
    .replace(/[.,;:)]+$/, '')
  if (!clean) return null
  for (const candidate of [clean, ...shorterForms(clean)]) {
    const slashed = SLASHED.exec(candidate) ?? ON_SHEET.exec(candidate) ?? STACKED.exec(candidate)
    if (slashed && !/^\d+$/.test(slashed[2])) return { detail: slashed[1], sheet: slashed[2] }
    const sheet = SHEET_ONLY.exec(candidate)
    // Digits alone ("2.09", or a dimension "3.5") name a sheet only after SEE or SHEET.
    if (sheet && (/[A-Z]/.test(sheet[1]) || /^(SEE|SHEET|SHT|DWG)\b/.test(candidate)))
      return { detail: null, sheet: sheet[1] }
  }
  return null
}

/** `text` cut after each word, longest first ("SEE 1/2.09 FOR NOTES" → "SEE 1/2.09 FOR", …). */
function shorterForms(text: string): string[] {
  const words = text.split(' ')
  const out: string[] = []
  for (let n = words.length - 1; n >= 1; n--)
    out.push(
      words
        .slice(0, n)
        .join(' ')
        .replace(/[.,;:]+$/, ''),
    )
  return out
}

/**
 * The sheets `sheet` names: the same number (case, spaces, dots and dashes aside), else the
 * sheets whose number ends with it after letters only.
 */
export function matchSheets(sheet: string, sheets: readonly SheetRead[]): SheetRead[] {
  const numbered = sheets.filter((item) => item.sheetNumber)
  const found = new Set(
    matchSheetNumbers(
      sheet,
      numbered.map((item) => item.sheetNumber!.text),
    ),
  )
  return numbered.filter((item) => found.has(item.sheetNumber!.text))
}

/** `matchSheets` over sheet numbers as text: the numbers `sheet` names, in the order given. */
export function matchSheetNumbers(sheet: string, numbers: readonly string[]): string[] {
  const wanted = foldSheetNumber(sheet)
  if (!wanted) return []
  const exact = numbers.filter((number) => foldSheetNumber(number) === wanted)
  if (exact.length) return exact
  return numbers.filter((number) => {
    const folded = foldSheetNumber(number)
    return folded.endsWith(wanted) && /^[A-Z]+$/.test(folded.slice(0, -wanted.length))
  })
}

/** A line of text as `stackedDetail` reads it: its cleaned text, box and text height (mm). */
export interface StackedLine {
  text: string
  line: { boxMm: PdfBox }
  height: number
}

/**
 * The detail number stacked over or under `item` when `item` is a sheet number alone (a section
 * or callout bubble: "3" over "A-501"): the nearest line of `lines` that is a detail number alone,
 * its center within 1.5 × the sheet number's height across and 2.2 × its height up or down. Null
 * when `item` is not a sheet number alone or no such line is there.
 */
export function stackedDetail(
  item: StackedLine,
  lines: readonly StackedLine[],
): { detail: string; text: string; boxMm: PdfBox } | null {
  if (!SHEET_ALONE.test(item.text.toUpperCase())) return null
  const center = boxCenter(item.line.boxMm)
  const stacked = lines
    .filter(
      (other) =>
        other !== item &&
        DETAIL_ONLY.test(other.text.toUpperCase()) &&
        Math.abs(boxCenter(other.line.boxMm).x - center.x) <= 1.5 * item.height &&
        Math.abs(boxCenter(other.line.boxMm).y - center.y) <= 2.2 * item.height,
    )
    .sort(
      (a, b) =>
        Math.abs(boxCenter(a.line.boxMm).y - center.y) -
        Math.abs(boxCenter(b.line.boxMm).y - center.y),
    )[0]
  return stacked
    ? { detail: stacked.text.toUpperCase(), text: stacked.text, boxMm: stacked.line.boxMm }
    : null
}

/** A reference read at a point of a page, with the text and box it came from. */
export interface ReferenceAt {
  reference: DrawingReference
  text: string
  boxMm: PdfBox
}

const gapTo = (box: PdfBox, p: PdfPoint) =>
  Math.hypot(
    Math.max(0, box.minX - p.x, p.x - box.maxX),
    Math.max(0, box.minY - p.y, p.y - box.maxY),
  )

/**
 * The reference nearest `at` (page mm) within `radiusMm`: a line of text that names one, or a sheet
 * number with a detail number stacked over or under it (a section or callout bubble). With
 * `isSheet`, only references to a sheet it knows count (a mark such as "H12" reads like a sheet).
 */
export function referenceAt(
  runs: readonly PdfTextRun[],
  at: PdfPoint,
  radiusMm: number,
  isSheet: (sheet: string) => boolean = () => true,
): ReferenceAt | null {
  const lines = linesBySize(runs.filter((run) => run.text.trim()))
    .map((line) => ({ line, text: cleanText(line.text), height: runHeight(line) }))
    .filter((item) => item.text)
  let best: (ReferenceAt & { distance: number }) | null = null
  const consider = (found: ReferenceAt) => {
    const distance = gapTo(found.boxMm, at)
    if (distance <= radiusMm && (!best || distance < best.distance)) best = { ...found, distance }
  }
  for (const item of lines) {
    if (gapTo(item.line.boxMm, at) > radiusMm + 4 * item.height) continue
    const reference = parseReference(item.text)
    if (!reference || !isSheet(reference.sheet)) continue
    if (reference.detail === null) {
      // A bubble: the detail number over (or under) the sheet number.
      const stacked = stackedDetail(item, lines)
      if (stacked) {
        consider({
          reference: { detail: stacked.detail, sheet: reference.sheet },
          text: `${stacked.text}/${item.text}`,
          boxMm: unionBox([item.line.boxMm, stacked.boxMm])!,
        })
        continue
      }
    }
    consider({ reference, text: item.text, boxMm: item.line.boxMm })
  }
  if (!best) return null
  const { distance: _distance, ...found } = best as ReferenceAt & { distance: number }
  return found
}
