/**
 * The label shared by Auxx PDF and Auxx Builder (contracts `DLB-C`): the label syntax, the leader
 * shapes and rules, the look the shared toolbar edits, and the stale guard's saved value.
 * Record-free: nothing here knows a design or a PDF document, so the PDF app may import it
 * (`pdf-not-building-model`), and the `shared-annotation-label` boundary keeps it,
 * `src/geometry/label-leader.ts` and `src/ui/annotation-label/` off either app (as `rich-text.ts`).
 *
 * **Syntax** (moved here from `src/pdf/model/label-text.ts` by `DLB-S`): literal text with
 * references in brackets by a stable key, saved as one string. `Wall: [value] TYP` writes `Wall: `,
 * the value and ` TYP`; `\[` is a literal bracket and `\\` a literal backslash before one; a line
 * break is a literal `\n`. An empty label draws nothing. Which keys exist and what they resolve to
 * is each app's: the generic keys are `LABEL_REF_KEYS`; the PDF app keeps its own (`q:`, `field:`,
 * `col:`, `zone:` …) in `src/pdf/model/label-text.ts`.
 *
 * **Saved fields** (for `DLB-0` and `DLB-P`; not added by this file):
 *
 * Builder dimension types (`DimensionTypeOf` in `src/model/annotation-types.ts`):
 * - `labelText?: string`: absent is `[value]` (DLB19); empty draws nothing but the line.
 * - `leaderShape?: LabelLeaderShape`: absent is `line` (DLB17).
 * - `leaderWhenTextMoves?`: gains `moved-away`, the new default (absent); `beyond-witness-lines`,
 *   `away-from-origin` and `none` stay (DLB16; `LABEL_LEADER_RULES`).
 * - `text` gains the look (DLB20): `family?` (`LabelFontFamily`), `weight?` (`regular` | `bold`),
 *   `italic?`, `color?` (sketch color token or `#rrggbb`; absent follows the type's line `color`),
 *   `backgroundColor?` (`#rrggbb`; absent none). `background` (`none` | `paper`) is the text
 *   style's mask and is not the label's background, hence the distinct name.
 *
 * The five view dimension records (`LinearDimension`, `AngularDimension`, `RadiusDimension`,
 * `DiameterDimension`, `ArcLengthDimension` in `src/model/dimension.ts`):
 * - `labelText?: string`: absent follows the type.
 * - `labelReference?: LabelReference`: only with a `labelText` without `[value]` (DLB7).
 * - `textLeader?: LabelLeaderOverride`: absent follows the type's `leaderShape` (DLB5, DLB17).
 * - `overrides.text?` (new key of `DimensionOverrides`): the look's fields as on the type; absent
 *   fields follow the type. `color: LABEL_COLOR_FOLLOW_LINE` and
 *   `backgroundColor: LABEL_BACKGROUND_NONE` turn off a type's text color or background.
 *
 * `SketchDimension` (`src/model/sketch.ts`; sketch sessions and 2D family dimensions) and
 * `FamilyFaceDimension` (`src/model/family/types.ts`, which has `textOffset` since DTP9):
 * `labelText?`, `labelReference?`, `textLeader?` and `text?` (the look's fields; no type, so absent
 * color follows the line, absent background is none, and the two sentinels are not saved there).
 * `label` stays the family parameter id it is; the label text is `labelText` (DLB18).
 *
 * PDF (`DLB-P`): `PdfLabelLeader` gains `elbow` (`labelLeader` on types and markups); its saved ids
 * stay (`away` is Line, LB32).
 */
import { isFiniteNumber, isOneOf } from './validation'

// ── Syntax (implemented by DLB-S, moved from src/pdf/model/label-text.ts) ─────────────────────────

/** One part of a label: literal text, or a reference by its key (`PdfLabelPart`). */
export type LabelPart = { kind: 'text'; text: string } | { kind: 'ref'; key: string }

/** The reference keys every app's labels share (the PDF app's `LABEL_KEYS.value` and `.type`). */
export const LABEL_REF_KEYS = Object.freeze({
  /** A dimension's value with its kind mark (R, ⌀, ⌒): the stale guard looks for this one. */
  value: 'value',
  /** The type's name. */
  type: 'type',
})

/**
 * The parts of a label's text, adjacent text joined. A `[` without its `]` (or with a line break
 * before it) is literal text, so every string reads.
 */
export function parseLabelText(text: string): LabelPart[] {
  const parts: LabelPart[] = []
  let literal = ''
  const flush = () => {
    if (literal) parts.push({ kind: 'text', text: literal })
    literal = ''
  }
  let i = 0
  while (i < text.length) {
    const char = text[i]
    if (char === '\\' && (text[i + 1] === '[' || text[i + 1] === '\\')) {
      literal += text[i + 1]
      i += 2
      continue
    }
    if (char === '[') {
      const close = text.indexOf(']', i + 1)
      const key = close < 0 ? '' : text.slice(i + 1, close)
      if (close > i + 1 && !key.includes('\n') && !key.includes('[')) {
        flush()
        parts.push({ kind: 'ref', key })
        i = close + 1
        continue
      }
    }
    literal += char
    i++
  }
  flush()
  return parts
}

/** Literal text written so it reads back as itself (`[` as `\[`, a backslash before one doubled). */
export function escapeLabelLiteral(text: string, beforeRef = false): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    const next = i + 1 < text.length ? text[i + 1] : beforeRef ? '[' : ''
    if (char === '[') out += '\\['
    else if (char === '\\' && (next === '[' || next === '\\')) out += '\\\\'
    else out += char
  }
  return out
}

/** The text of `parts` (`parseLabelText` turned back). */
export function serializeLabelParts(parts: readonly LabelPart[]): string {
  return parts
    .map((part, index) =>
      part.kind === 'ref'
        ? `[${part.key}]`
        : escapeLabelLiteral(part.text, parts[index + 1]?.kind === 'ref'),
    )
    .join('')
}

/** The parts of each line of a label: text parts split at their line breaks. */
export function labelLines(parts: readonly LabelPart[]): LabelPart[][] {
  const lines: LabelPart[][] = [[]]
  for (const part of parts) {
    if (part.kind === 'ref') {
      lines[lines.length - 1].push(part)
      continue
    }
    part.text.split('\n').forEach((piece, index) => {
      if (index > 0) lines.push([])
      if (piece) lines[lines.length - 1].push({ kind: 'text', text: piece })
    })
  }
  return lines
}

/** Whether the label's text holds a reference of `key`. */
export const labelHasRef = (text: string, key: string): boolean =>
  parseLabelText(text).some((part) => part.kind === 'ref' && part.key === key)

/**
 * `text` with the value after its first line (`EQ` → `EQ [value]`), as Add value writes it in both
 * apps (LB4, DLB7); unchanged when it already holds `[value]`.
 */
export function labelWithValueAdded(text: string): string {
  if (labelHasRef(text, LABEL_REF_KEYS.value)) return text
  const breakAt = text.indexOf('\n')
  const first = (breakAt < 0 ? text : text.slice(0, breakAt)).trimEnd()
  const rest = breakAt < 0 ? '' : text.slice(breakAt)
  return `${first ? `${first} ` : ''}[${LABEL_REF_KEYS.value}]${rest}`
}

/** The index of the line of `lines` (`labelLines`) holding `[value]`; -1 without one. */
export const labelValueLine = (lines: readonly (readonly LabelPart[])[]): number =>
  lines.findIndex((line) =>
    line.some((part) => part.kind === 'ref' && part.key === LABEL_REF_KEYS.value),
  )

/**
 * How many of a dimension's `lineCount` lines stand above its dimension line (LB11, DLB22): those
 * up to and including the value's line; without a value, the first. The rest stand below.
 */
export const dimensionLinesAbove = (lineCount: number, valueLine: number): number =>
  valueLine >= 0 ? Math.min(lineCount, valueLine + 1) : Math.min(lineCount, 1)

/** A label read for drawing (the generic part of the PDF app's `PdfResolvedLabel`). */
export interface ResolvedLabel {
  /** The lines as shown, ends trimmed; none for an empty label (or one whose every line is empty). */
  lines: string[]
  /** The line holding the value (`[value]`); -1 without one. */
  valueLine: number
  /** How many of `lines` stand above the dimension line (`dimensionLinesAbove`). */
  above: number
}

/**
 * A reference's text that the caller wants to find again in the written lines (the PDF app's
 * lengths, whose fractions may stack: `PdfLabelLength`).
 */
export interface MarkedLabelText {
  marked: string
}

/** Characters `start` to `end` of line `line` of a resolved label (after its ends are trimmed). */
export interface LabelSpan {
  line: number
  start: number
  end: number
}

/** A resolved label with where its marked references were written (`resolveMarkedLabelText`). */
export interface ResolvedMarkedLabel extends ResolvedLabel {
  /** One span per non-empty marked reference, cut to its line's trimmed text; in line order. */
  marked: LabelSpan[]
}

/**
 * `resolveLabelText` whose `resolve` may mark a reference's text (`MarkedLabelText`): the result
 * also says where each marked text stands in the trimmed lines. The PDF app's `resolveLabel` is
 * this, with its lengths marked.
 */
export function resolveMarkedLabelText(
  text: string,
  resolve: (key: string) => string | MarkedLabelText | undefined,
): ResolvedMarkedLabel {
  const parsed = labelLines(parseLabelText(text))
  const valueLine = labelValueLine(parsed)
  const marked: LabelSpan[] = []
  const lines = parsed.map((line, index) => {
    let written = ''
    const spans: { start: number; end: number }[] = []
    for (const part of line) {
      const resolved = part.kind === 'text' ? part.text : resolve(part.key)
      const piece = typeof resolved === 'string' ? resolved : (resolved?.marked ?? '')
      if (resolved && typeof resolved !== 'string' && piece)
        spans.push({ start: written.length, end: written.length + piece.length })
      written += piece
    }
    const trimmed = written.trim()
    // Moved by the trimmed start, cut to what is left.
    const lead = written.length - written.trimStart().length
    for (const span of spans) {
      const start = Math.max(0, span.start - lead)
      const end = Math.min(trimmed.length, span.end - lead)
      if (end > start) marked.push({ line: index, start, end })
    }
    return trimmed
  })
  if (lines.every((line) => !line)) return { lines: [], valueLine: -1, above: 0, marked: [] }
  return { lines, valueLine, above: dimensionLinesAbove(lines.length, valueLine), marked }
}

/**
 * The generic resolver (DLB-S): `text`'s lines with each reference written by `resolve` (its key →
 * the text it writes; undefined for a key the app does not know, which draws nothing), each line's
 * ends trimmed, the value's line, and how many lines stand above a dimension line (LB11, DLB22).
 * A label whose every line is empty resolves to no lines.
 */
export function resolveLabelText(
  text: string,
  resolve: (key: string) => string | undefined,
): ResolvedLabel {
  const { lines, valueLine, above } = resolveMarkedLabelText(text, resolve)
  return { lines, valueLine, above }
}

// ── Stale guard ───────────────────────────────────────────────────────────────────────────────────

/**
 * The value a dimension label without `[value]` was written at (LB4, DLB7; `PdfLabelReference`):
 * the measured value in the dimension's own unit (real or model mm; degrees for an angle).
 * `measuredMm` absent when it was written without a value (a PDF page not calibrated).
 */
export interface LabelReference {
  measuredMm?: number
}

// ── Leaders ───────────────────────────────────────────────────────────────────────────────────────

/**
 * The leader shapes (DLB1): `line`, straight with a shoulder (the PDF app's `away`); `arc`, the
 * PDF app's curve (LB32); `elbow`, along the dimension line's direction, then square into it.
 */
export const LABEL_LEADER_SHAPES = ['line', 'arc', 'elbow'] as const
export type LabelLeaderShape = (typeof LABEL_LEADER_SHAPES)[number]
export const LABEL_LEADER_SHAPE_DEFAULT: LabelLeaderShape = 'line'
export const isLabelLeaderShape = (value: unknown): value is LabelLeaderShape =>
  isOneOf(LABEL_LEADER_SHAPES, value)

/** A label's own leader over its type's (DLB5): a shape, or never; absent follows the type. */
export type LabelLeaderOverride = LabelLeaderShape | 'never'
export const LABEL_LEADER_OVERRIDES = [...LABEL_LEADER_SHAPES, 'never'] as const
export const isLabelLeaderOverride = (value: unknown): value is LabelLeaderOverride =>
  isOneOf(LABEL_LEADER_OVERRIDES, value)

/**
 * When a moved text draws its leader (DLB3, DLB16), the builder type's `leaderWhenTextMoves`:
 * `moved-away` (default; the PDF app's LB19: past the text's height from home and outside the
 * witness lines), `beyond-witness-lines` (Revit's), `away-from-origin` (past a text height from
 * home), `none`. `DLB-0` makes `DIMENSION_TEXT_LEADER_RULES` (`src/model/dimension-text.ts`) this
 * list, so the leader engine takes the builder's saved value as it is.
 */
export const LABEL_LEADER_RULES = [
  'moved-away',
  'beyond-witness-lines',
  'away-from-origin',
  'none',
] as const
export type LabelLeaderRule = (typeof LABEL_LEADER_RULES)[number]
export const LABEL_LEADER_RULE_DEFAULT: LabelLeaderRule = 'moved-away'

// ── Look ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * The font families a label may use: the builder's `TEXT_STYLE_FAMILIES` and the PDF app's
 * `PDF_FONT_FAMILIES` are this list (both derive from it).
 */
export const LABEL_FONT_FAMILIES = [
  'inter',
  'serif',
  'mono',
  'osifont',
  'arimo',
  'arimo-narrow',
  'tinos',
  'cousine',
  'carlito',
  'caladea',
  'gelasio',
] as const
export type LabelFontFamily = (typeof LABEL_FONT_FAMILIES)[number]

/** A text style's `widthFactor` bounds, as Revit's Width Factor. */
export const TEXT_WIDTH_FACTOR_LIMITS = Object.freeze({ min: 0.1, max: 10 })
/** The longest `fontName` saved (Windows face names stay under 32). */
export const TEXT_FONT_NAME_MAX_LENGTH = 100

/** A saved `fontName`: a string with visible characters, at most `TEXT_FONT_NAME_MAX_LENGTH`. */
export const isTextFontName = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.length <= TEXT_FONT_NAME_MAX_LENGTH &&
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are refused
  !/[\u0000-\u001f\u007f]/.test(value)

/** A saved `widthFactor`: finite, within `TEXT_WIDTH_FACTOR_LIMITS`. */
export const isTextWidthFactor = (value: unknown): value is number =>
  isFiniteNumber(value) &&
  value >= TEXT_WIDTH_FACTOR_LIMITS.min &&
  value <= TEXT_WIDTH_FACTOR_LIMITS.max

/**
 * A dimension's own `overrides.text.color` that follows the line over a type's text color (a
 * dimension's own only; never on a type or a sketch dimension, where absent follows the line).
 */
export const LABEL_COLOR_FOLLOW_LINE = 'line'
/** A dimension's own `overrides.text.backgroundColor` that turns off a type's background. */
export const LABEL_BACKGROUND_NONE = 'none'

/**
 * A label's look as drawn, resolved (DLB8): both apps map their saved fields to it (the builder's
 * `text` and `overrides.text`, the PDF app's `PdfLabelFont` or text style).
 */
export interface LabelLook {
  family: LabelFontFamily
  bold: boolean
  italic: boolean
  /** The text's own color (`#rrggbb` or the app's color token); absent follows the line. */
  color?: string
  /** `#rrggbb`; absent none. */
  background?: string
  /** Points, where the app sizes labels so (the PDF app); the builder keeps its text height. */
  sizePt?: number
  /**
   * A font face by name, drawn where the renderer lays text out itself, else `family`. Absent:
   * `family` alone.
   */
  fontName?: string
  /** Horizontal glyph scale; absent 1. */
  widthFactor?: number
  /** Underlined; absent not. */
  underline?: boolean
}

/**
 * A size picked in the toolbar's size menu (`LabelLookState.size`): `value` in the app's own unit
 * (the builder's paper mm), `preset` the named size it is, absent for a typed (custom) size.
 */
export interface LabelSizeChoice {
  value: number
  preset?: string
}

/**
 * One change the shared toolbar commits (`PdfLabelFontPatch`'s fields, so the PDF app commits it
 * unchanged). `color: null` follows the line, `background: null` is none. The builder maps
 * `bold` to `weight` and `background` to `backgroundColor`, and ignores `sizePt`; `size` is the
 * size menu's (the builder's computed notes' text height; the PDF app never offers it).
 */
export interface LabelLookPatch {
  family?: LabelFontFamily
  sizePt?: number
  size?: LabelSizeChoice
  bold?: boolean
  italic?: boolean
  color?: string | null
  background?: string | null
}
