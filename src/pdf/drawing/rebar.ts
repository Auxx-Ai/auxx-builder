/**
 * Rebar notation (Rebar: kept for other companies and for reading bar callouts as text). Pure: a
 * cell's text in, its bar callouts out, shared by every structural schedule kind and the bar
 * bending schedule.
 *
 * - **Sizes:** US inch-pound `#5` (ASTM A615, #3 to #18), Canadian metric `15M` (10M to 55M; `16M`
 *   of no CSA size is a 16 mm bar), bar
 *   diameters in mm with a grade or type letter `T16`, `H16`, `Y16`, `N16`, `B16`, `D16` or `Ø16`,
 *   and inch fractions `5/8"` (eighths: #5) after a count or with `Ø`/`DIA`.
 * - **Count:** `(4) #6`, `4-#6`, `4 #6`, `4/#6`; **length** right after the size: `#5x10'-0"`;
 *   **spacing:** `@ 12"`, `@ 300`, `T16-200` (metric, spacing after a dash); **faces and
 *   directions:** E.W., E.F., T&B, TOP, BOT, CONT., VERT., HORIZ.
 * - **Weight per length:** the US table (lb/ft as kg/m), the CSA table, else `d² / 162.2` kg/m for
 *   a diameter in mm (steel's 7 850 kg/m³).
 *
 * Bare spacings and lengths are inches for US and fraction sizes, millimetres for metric ones.
 */
import { parseDrawnLength } from './drawn-lengths'

export type BarSystem = 'us' | 'csa' | 'metric'

export interface BarSize {
  /** As named: "#5", "16M", "T16", "Ø16". */
  label: string
  system: BarSystem
  diameterMm: number
  /** Nominal mass per metre. */
  kgPerM: number
}

export interface RebarCallout {
  /** The callout's text as written. */
  text: string
  size: BarSize
  count?: number
  /** A bar's length (`#5x10'-0"`), mm. */
  lengthMm?: number
  /** Centre to centre, mm. */
  spacingMm?: number
  /** Faces and directions as written, normalised ("EW", "EF", "T&B", "TOP", "BOT", "CONT"). */
  faces?: string[]
}

/** ASTM A615 inch-pound bars: nominal diameter mm and mass kg/m (lb/ft × 1.48816). */
const US_BARS: Readonly<Record<number, [diameterMm: number, kgPerM: number]>> = {
  3: [9.5, 0.56],
  4: [12.7, 0.994],
  5: [15.9, 1.552],
  6: [19.1, 2.235],
  7: [22.2, 3.042],
  8: [25.4, 3.973],
  9: [28.7, 5.06],
  10: [32.3, 6.404],
  11: [35.8, 7.907],
  14: [43, 11.384],
  18: [57.3, 20.239],
}

/** CSA G30.18 metric bars: nominal diameter mm and mass kg/m. */
const CSA_BARS: Readonly<Record<number, [diameterMm: number, kgPerM: number]>> = {
  10: [11.3, 0.785],
  15: [16, 1.57],
  20: [19.5, 2.355],
  25: [25.2, 3.925],
  30: [29.9, 5.495],
  35: [35.7, 7.85],
  45: [43.7, 11.775],
  55: [56.4, 19.625],
}

/** Diameters in mm a bar of that system is made in (BS 4449, AS/NZS 4671, EN 10080). */
const METRIC_DIAMETERS = new Set([6, 8, 10, 12, 16, 20, 25, 28, 32, 36, 40, 50])

/** A bar's mass per metre from its diameter (steel 7 850 kg/m³). */
export const kgPerMetre = (diameterMm: number): number =>
  Math.round((diameterMm ** 2 / 162.2) * 1000) / 1000

const usBar = (n: number): BarSize | null => {
  const bar = US_BARS[n]
  return bar ? { label: `#${n}`, system: 'us', diameterMm: bar[0], kgPerM: bar[1] } : null
}

/** A bar size as written ("#5", "16M", "T16", "Ø16", "5/8\""), or null. */
export function parseBarSize(text: string): BarSize | null {
  const t = text.trim().toUpperCase()
  let match = /^#\s?(\d{1,2})$/.exec(t)
  if (match) return usBar(Number(match[1]))
  match = /^(\d{2})\s?M$/.exec(t)
  if (match) {
    const n = Number(match[1])
    const bar = CSA_BARS[n]
    if (bar) return { label: `${n}M`, system: 'csa', diameterMm: bar[0], kgPerM: bar[1] }
    // "16M": a metric diameter written so.
    return METRIC_DIAMETERS.has(n)
      ? { label: `${n}M`, system: 'metric', diameterMm: n, kgPerM: kgPerMetre(n) }
      : null
  }
  match = /^([THYNBDRØ]|DIA\.?\s?)\s?(\d{1,2})$/.exec(t)
  if (match && METRIC_DIAMETERS.has(Number(match[2]))) {
    const d = Number(match[2])
    const letter = match[1].startsWith('DIA') ? 'Ø' : match[1]
    return { label: `${letter}${d}`, system: 'metric', diameterMm: d, kgPerM: kgPerMetre(d) }
  }
  match = /^(\d)\/(8|4|2)\s?(?:"|IN\.?)?\s?(?:Ø|DIA\.?)?$/.exec(t)
  if (match) return usBar((Number(match[1]) * 8) / Number(match[2]))
  return null
}

/** One size token in a callout, with what may stand before it (a count). */
const SIZE_TOKEN =
  /(?:\((\d{1,3})\)\s*|\b(\d{1,3})\s*[-–/]\s*|\b(\d{1,3})\s+)?(#\s?\d{1,2}|\b\d{2}\s?M|\b[THYNBDR]\d{1,2}|Ø\s?\d{1,2}|\b\d\/[248]\s?"?\s?(?:Ø|DIA\b))(?=$|[^\dA-Z]|[xX×]\s*\d)/gi
/** A length right after a size: `x10'-0"`, `x 3000`. */
const LENGTH_AFTER =
  /^\s*[xX×]\s*(\d+\s*'\s*-?\s*\d*(?:\s+\d+\/\d+)?\s*"?|\d+(?:\.\d+)?\s*(?:mm|")?)/
/** A spacing: `@ 12"`, `@300`, `@ 1'-0"`; metric `-200` right after the size. */
const SPACING =
  /^[^#@]*?@\s*(\d+\s*'\s*-?\s*\d*\s*"?|\d+(?:\s+\d+\/\d+)?(?:\.\d+)?\s*(?:"|mm|in\.?)?)/i
const METRIC_SPACING = /^\s*[-–]\s*(\d{2,4})\b(?!\s*')/
const FACES: readonly [RegExp, string][] = [
  [/\bE\.?\s?W\.?(?=\s|$|[,;)])|\bEACH WAY\b/i, 'EW'],
  [/\bE\.?\s?F\.?(?=\s|$|[,;)])|\bEACH FACE\b/i, 'EF'],
  [/\bT\s?&\s?B\b|\bTOP (AND|&) BOT(TOM)?\b/i, 'T&B'],
  [/\bTOP\b/i, 'TOP'],
  [/\bBOT(T|TOM)?\.?(?=\s|$|[,;)])/i, 'BOT'],
  [/\bCONT\.?(?=\s|$|[,;)])|\bCONTINUOUS\b/i, 'CONT'],
  [/\bVERT\.?(?=\s|$|[,;)])|\bVERTICAL\b/i, 'VERT'],
  [/\bHORIZ\.?(?=\s|$|[,;)])|\bHORIZONTAL\b/i, 'HORIZ'],
]

/** A length as written, in mm: marks read as feet and inches; bare in `inches` or mm. */
function lengthMm(text: string, inches: boolean): number | null {
  const t = text.trim()
  if (/['"]/.test(t)) return parseDrawnLength(t)
  const mm = /^(\d+(?:\.\d+)?)\s*mm$/i.exec(t)
  if (mm) return Number(mm[1])
  const fraction = /^(\d+)\s+(\d+)\/(\d+)$/.exec(t)
  if (fraction) return (Number(fraction[1]) + Number(fraction[2]) / Number(fraction[3])) * 25.4
  const value = Number(t.replace(/\s*in\.?$/i, ''))
  if (!Number.isFinite(value) || value <= 0) return null
  return inches ? value * 25.4 : value
}

const round1 = (value: number) => Math.round(value * 10) / 10

/** The bar callouts of a cell's text (see the file comment); none when it names no bar. */
export function parseRebar(text: string): RebarCallout[] {
  const source = text.replace(/\s+/g, ' ').trim()
  const tokens = [...source.matchAll(SIZE_TOKEN)]
  const out: RebarCallout[] = []
  tokens.forEach((token, i) => {
    const size = parseBarSize(token[4].replace(/\s+/g, ''))
    if (!size) return
    const start = token.index ?? 0
    const after = source.slice(start + token[0].length, tokens[i + 1]?.index ?? source.length)
    const inches = size.system === 'us'
    const callout: RebarCallout = {
      text: source.slice(start, start + token[0].length).trim(),
      size,
    }
    const count = token[1] ?? token[2] ?? token[3]
    if (count) callout.count = Number(count)
    const length = LENGTH_AFTER.exec(after)
    const rest = length ? after.slice(length[0].length) : after
    if (length) {
      const mm = lengthMm(length[1], inches)
      if (mm) callout.lengthMm = round1(mm)
    }
    const spacing = SPACING.exec(rest) ?? (inches ? null : METRIC_SPACING.exec(rest))
    if (spacing) {
      const mm = lengthMm(spacing[1], inches)
      if (mm) callout.spacingMm = round1(mm)
    }
    const faces = FACES.filter(([pattern]) => pattern.test(rest)).map(([, name]) => name)
    // "T&B" holds TOP and BOT: only the pair.
    const named = faces.includes('T&B') ? faces.filter((f) => f !== 'TOP' && f !== 'BOT') : faces
    if (named.length) callout.faces = named
    callout.text = (callout.text + after).trim()
    out.push(callout)
  })
  return out
}

/** The mass of `count` bars of `size`, each `lengthMm` long, kg (to 0.1). */
export const barsKg = (size: BarSize, lengthMm: number, count = 1): number =>
  Math.round(size.kgPerM * (lengthMm / 1000) * count * 10) / 10
