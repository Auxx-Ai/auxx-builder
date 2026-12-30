/**
 * Scale text on a sheet (PDF-3 plan): the scales a page's own text names ("SCALE: 1/4″ = 1′-0″",
 * `1/4" = 1'-0"`, `1" = 20'`, "1:50"), read from the page's text runs and offered as Suggested rows
 * of the Scale list. Never applied by itself.
 *
 * What counts:
 * - **Imperial**: `<paper>" = <feet>'[-<inches>"]` anywhere on a line, with fractions (`1/4`,
 *   `1-1/2`, `¼`, `3⁄16`), typographic or typed marks, and `IN`/`FT` words for the marks.
 * - **Metric**: `1:<n>` on a line that names a scale ("SCALE 1:50") or holds nothing else (a
 *   title block cell "1:50"); elsewhere only a listed metric scale of 1:20 or smaller ("Site plan
 *   1:50"). A ratio beside a slope word ("SLOPE 1:12", "1:20 RAMP"), inside a longer ratio
 *   ("1:2:3") or a time ("10:30") does not count.
 * - A font can map its hyphen to a digit, so `1'-0"` arrives as `1'80"`. Twelve inches or more after
 *   the feet are impossible: such a scale is repaired (`repairScaleHyphens`) or gives nothing.
 * - A line that says the drawing is not to scale ("NTS", "N.T.S.", "NOT TO SCALE") gives nothing.
 */
import type { PdfTextRun } from '../../integrations/pdf'
import { PDF_MEASURE } from '../../config/pdf-policy'
import type { UnitFamily } from '../../units/length'
import { pdfScalePreset } from './format'

/** One scale named by the page's text. */
export interface PdfScaleTextMatch {
  /** Real mm per paper mm. */
  ratio: number
  family: UnitFamily
  /** The scale as the list shows it: the preset's label, else the text's, normalized. */
  label: string
}

const VULGAR: Readonly<Record<string, string>> = {
  '¼': '1/4',
  '½': '1/2',
  '¾': '3/4',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅙': '1/6',
  '⅚': '5/6',
  '⅟': '1/',
}

/** The line with plain marks: `"` for inches, `'` for feet, `/` for every fraction slash. */
export function normalizeScaleText(text: string): string {
  return (
    text
      // A digit before a vulgar fraction makes a mixed number: 1½ → 1-1/2.
      .replace(/(\d)\s*([¼½¾⅛⅜⅝⅞⅓⅔⅙⅚])/g, (_m, digit: string, f: string) => `${digit}-${VULGAR[f]}`)
      .replace(/[¼½¾⅛⅜⅝⅞⅓⅔⅙⅚⅟]/g, (f) => VULGAR[f] ?? f)
      .replace(/[⁄∕]/g, '/')
      .replace(/[″“”„]|''/g, '"')
      .replace(/[′‘’‚´`]/g, "'")
      .replace(/(\d|\/\d+)\s*(?:inch(?:es)?|in\.?)(?![a-z])/gi, '$1"')
      .replace(/(\d)\s*(?:feet|foot|ft\.?)(?![a-z])/gi, "$1'")
      .replace(/\s+/g, ' ')
  )
}

const NOT_TO_SCALE = /\bN\.?\s?T\.?\s?S\b\.?|\bnot\s+to\s+scale\b/i
const NAMES_A_SCALE = /\bscale\b|\bsc\.|ma(?:ß|ss)stab|échelle/i
/** Words that make a ratio beside them a slope or a mix, not a scale. */
const NOT_A_SCALE_BEFORE = /(slope|grade|gradient|ramp|fall|pitch|mix|ratio|aspect)\W{0,4}$/i
const NOT_A_SCALE_AFTER = /^\W{0,4}(slope|grade|gradient|ramp|fall|pitch|mix)/i
/** A ratio on a line that names no scale counts from this listed metric scale on. */
const UNNAMED_METRIC_MIN = 20

const PAPER = String.raw`(\d+\s*-\s*\d+\/\d+|\d+ \d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)`
const NUMBER = String.raw`(\d+(?:\.\d+)?)`
const IMPERIAL = new RegExp(
  String.raw`(?<![\d./])${PAPER}\s*"?\s*=\s*${NUMBER}\s*'(?:\s*-?\s*${NUMBER}\s*")?`,
  'g',
)
/** One imperial scale ending the text. */
const IMPERIAL_AT_END = new RegExp(`${IMPERIAL.source}$`)
/** Feet marks and inch marks as drawings write them (`normalizeScaleText`). */
const FEET_MARK = String.raw`(?:['′‘’‚´\x60]|ft\.?|feet|foot)`
const INCH_MARK = String.raw`(?:["″“”„]|''|in\.?(?![a-z]))`
/** `= 1'80"`: two or three digits right after the feet mark, no hyphen or space between. */
const GARBLED_INCHES = new RegExp(
  String.raw`(=\s*\d+(?:\.\d+)?\s*${FEET_MARK})(\d)(\d{1,2})(\s*${INCH_MARK})`,
  'gi',
)
const INCHES_PER_FOOT = 12
const METRIC = /(?<![\d:.,])1\s*:\s*(\d+(?:[.,]\d+)?)(?![\d:])/g
const LONE_METRIC = /^(?:m\s*)?1\s*:\s*\d+(?:[.,]\d+)?$/i

/** `1-1/2`, `1 1/2`, `3/16`, `.25` → inches; NaN for a zero denominator. */
function inches(text: string): number {
  const mixed = /^(\d+)\s*[- ]\s*(\d+)\/(\d+)$/.exec(text)
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3])
  const fraction = /^(\d+)\/(\d+)$/.exec(text)
  if (fraction) return Number(fraction[1]) / Number(fraction[2])
  return Number(text)
}

const inRange = (ratio: number) =>
  Number.isFinite(ratio) && ratio >= PDF_MEASURE.ratioRange[0] && ratio <= PDF_MEASURE.ratioRange[1]

/** The ratio of an `IMPERIAL` match, NaN where its inches make no feet and inches. */
function imperialRatio(m: RegExpExecArray): number {
  const extra = m[3] === undefined ? 0 : Number(m[3])
  if (extra >= INCHES_PER_FOOT) return Number.NaN
  return (Number(m[2]) * INCHES_PER_FOOT + extra) / inches(m[1].replace(/\s*-\s*/, '-'))
}

/**
 * The text with a hyphen that reads as a digit put back in its imperial scales (`1/8" = 1'80"` →
 * `1/8" = 1'-0"`), the marks as written. Only where the inches are impossible as they stand (12 or
 * more) and the scale without the first digit is a listed imperial one; else unchanged.
 */
export function repairScaleHyphens(text: string): string {
  return text.replace(
    GARBLED_INCHES,
    (whole: string, feet: string, first: string, rest: string, mark: string, at: number) => {
      if (Number(first + rest) < INCHES_PER_FOOT) return whole
      const repaired = `${feet}-${rest}${mark}`
      const scale = IMPERIAL_AT_END.exec(normalizeScaleText(text.slice(0, at) + repaired))
      const preset = scale && pdfScalePreset(imperialRatio(scale), 'imperial')
      return preset && !preset.id.startsWith('metric-') ? repaired : whole
    },
  )
}

/** The scales one line of text names, in reading order. */
export function scalesInLine(line: string): PdfScaleTextMatch[] {
  const text = normalizeScaleText(repairScaleHyphens(line)).trim()
  if (!text || NOT_TO_SCALE.test(text)) return []
  const found: { at: number; match: PdfScaleTextMatch }[] = []
  for (const m of text.matchAll(IMPERIAL)) {
    const paperText = m[1].replace(/\s*-\s*/, '-')
    const feet = Number(m[2])
    const extra = m[3] === undefined ? 0 : Number(m[3])
    const ratio = imperialRatio(m)
    if (!inRange(ratio)) continue
    const preset = pdfScalePreset(ratio, 'imperial')
    const label =
      preset?.label ?? `${paperText}″ = ${feet}′${m[3] === undefined ? '' : `-${extra}″`}`
    found.push({ at: m.index ?? 0, match: { ratio, family: 'imperial', label } })
  }
  const names = NAMES_A_SCALE.test(text) || LONE_METRIC.test(text)
  for (const m of text.matchAll(METRIC)) {
    const at = m.index ?? 0
    if (NOT_A_SCALE_BEFORE.test(text.slice(Math.max(0, at - 16), at))) continue
    if (!names && NOT_A_SCALE_AFTER.test(text.slice(at + m[0].length, at + m[0].length + 16)))
      continue
    const ratio = Number(m[1].replace(',', '.'))
    if (!inRange(ratio) || ratio < 1) continue
    const preset = pdfScalePreset(ratio, 'metric')
    if (!names && (!preset?.id.startsWith('metric-') || ratio < UNNAMED_METRIC_MIN)) continue
    found.push({ at, match: { ratio, family: 'metric', label: preset?.label ?? `1:${ratio}` } })
  }
  return found.sort((a, b) => a.at - b.at).map((entry) => entry.match)
}

/** The page's runs as lines of text: runs joined until one ends a line. */
export function textLines(runs: readonly PdfTextRun[]): string[] {
  const lines: string[] = []
  let current = ''
  for (const run of runs) {
    current +=
      current && !current.endsWith(' ') && !run.text.startsWith(' ') ? ` ${run.text}` : run.text
    if (run.endsLine) {
      lines.push(current)
      current = ''
    }
  }
  if (current) lines.push(current)
  return lines
}

/** Ratios this close (relative) are one scale. */
const SAME_RATIO = 1e-6

/** Every scale the page's text names, once each (the first label kept), in reading order. */
export function scaleTextMatches(runs: readonly PdfTextRun[]): PdfScaleTextMatch[] {
  const matches: PdfScaleTextMatch[] = []
  for (const line of textLines(runs))
    for (const match of scalesInLine(line))
      if (!matches.some((kept) => Math.abs(kept.ratio - match.ratio) <= SAME_RATIO * kept.ratio))
        matches.push(match)
  return matches
}
