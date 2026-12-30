/**
 * The rich text layout: paragraphs of formatted runs laid out in a box, in paper millimetres, from
 * the build-time metrics of each bundled family (`text-fonts.ts`). Screen, picking and export read
 * this one layout, so they break lines identically. `layoutText` (`text-layout.ts`) stays the
 * single-face path of dimension labels, title blocks and text notes; for one run in Inter both give
 * the same lines (tested).
 *
 * Frame: the origin is the box's top-left corner, x to the right and y up, so the text lies at
 * negative y. Lines break at spaces as `layoutText` does (a word wider than the width breaks at the
 * width; spaces at a soft break are dropped).
 *
 * Rules (routine choices, documented in the plan's as-built notes):
 * - A line's height is the CSS line box of its runs: each run's line height is the paragraph's
 *   line spacing times its drawn size, its leading split above and below its glyph extent, and the
 *   line spans the highest and lowest of them (no strut of the whole-text font). An empty paragraph
 *   uses the whole-text font.
 * - Paragraph space collapses as CSS margins do: between two paragraphs the larger of the first's
 *   space after and the second's space before; the first's space before and the last's space after
 *   count in full.
 * - Kerning applies between characters of the same run and face, not across runs.
 * - A character the run's family lacks is drawn in Inter (same weight and slant); one Inter lacks
 *   too is drawn in the symbol face (⌀ ≤ ≥ ∠ ℄ ✓ ◦ ▪, `SYMBOL_FAMILY`, its one regular face) as a
 *   glyph run of its own, with the run's size, colour, script and decorations; its line box and
 *   decoration lines are the run's own face's, so a symbol never changes a line's height. One no
 *   face has is drawn as `ANNOTATION_TEXT.missingGlyph`, measured with the face's `.notdef`
 *   advance.
 * - A family whose metrics have not loaded is laid out and drawn in Inter, and listed in
 *   `pendingFamilies` (load with `ensureRichTextMetrics`, then lay out again).
 * - List markers sit on the first line, ending `listMarkerGapEm` before the text area whatever the
 *   alignment; bullets are drawn shapes (disc, circle, square by level), numbers are glyph runs in
 *   the face of the paragraph's first run.
 * - A tab draws nothing and advances to the next tab stop, skipping a stop less than half a space
 *   away. The stops are the paragraph's own (`tabStopsMm`, from the content's left edge: a list
 *   item's indent counts, a stop inside it is dropped; centred and right-aligned lines count them
 *   from their start as if left-aligned), then, past the last, the default stops every `tabMm`
 *   (else `ANNOTATION_TEXT.tabSizeSpaces` spaces of the whole-text font) from the line's start (CSS
 *   `tab-size` on the editing surface, which shows the default stops only). A tab is part of a word
 *   for line breaking; one that starts a wrapped line goes to that line's first stop.
 * - Fixed boxes clip vertically to the box less its padding and horizontally to the box itself
 *   (hanging list numbers stay visible); content taller than the box starts at the top.
 */
import { ANNOTATION_TEXT } from '../config/editor-policy'
import {
  listMarkers,
  type RichListLevel,
  listMarkerRun,
  type RichRun,
  type RichScript,
  type RichText,
  type RichTextAlign,
  type RichTextDefaults,
} from '../model/rich-text'
import {
  DEFAULT_TEXT_FAMILY,
  type FaceLineMetrics,
  type FontMetricsTable,
  faceLineMetrics,
  fontMetricsIfLoaded,
  type GlyphFamily,
  loadFontMetricsFor,
  SYMBOL_FACE,
  SYMBOL_FAMILY,
  SYMBOL_METRICS,
  symbolHasGlyph,
  type TextFaceKey,
  type TextFamily,
  textFaceKey,
} from './text-fonts'
import { decodeKerning, type TextBox, type TextFace, textFace } from './text-layout'
import type { Point2 } from './vec2'

export type RichTextFit = 'grow' | 'fixed'
export type RichTextVerticalAlign = 'top' | 'middle' | 'bottom'

export interface RichTextLayoutInput {
  content: RichText<TextFamily>
  /** The whole-text font every run and paragraph falls back to. */
  defaults: RichTextDefaults<TextFamily>
  /**
   * Millimetres per point of `sizePt` and paragraph space: `MM_PER_POINT` (`units/paper.ts`) for
   * text drawn at full size, scaled for text drawn smaller or larger.
   */
  mmPerPoint: number
  /** The box's width, mm (the text wraps to it less the padding). */
  widthMm: number
  /** The box's height, mm; absent: as tall as the text (vertical alignment has no effect). */
  heightMm?: number
  /** `fixed` clips to the box and reports overflow; default `grow`. */
  fit?: RichTextFit
  /** Default `top`. */
  verticalAlign?: RichTextVerticalAlign
  /** Space between the box's edge and the text, mm; default 0. */
  paddingMm?: number
  /**
   * Horizontal scale of every glyph's advance (and, as drawn, its shape: `RichGlyphRun.scaleX`), so
   * line breaks, widths and the box follow; default 1. Sizes, rises, list indents and own tab stops
   * are not scaled.
   */
  widthFactor?: number
  /**
   * A word wider than the width stays whole on its own line, past the width (as Revit draws family
   * text), instead of breaking at the width; default false.
   */
  keepWords?: boolean
  /**
   * The distance between default tab stops, mm, not scaled by the text's size or width factor
   * (Revit's Tab Size, revit-text-size-and-fonts.md RTS-T); absent or not positive:
   * `ANNOTATION_TEXT.tabSizeSpaces` spaces of the whole-text font.
   */
  tabMm?: number
}

/** A piece of one line drawn in one face, size and colour. */
export interface RichGlyphRun {
  /** The run's family, or `'symbol'` for characters only the symbol face draws (DRT4). */
  family: GlyphFamily
  face: TextFace
  /** `family:face`, the key of the face's text batch and font resource. */
  faceKey: TextFaceKey
  /** Drawn size (one em), mm; a superscript's or subscript's already scaled. */
  sizeMm: number
  /** `#rrggbb`. */
  color: string
  /** Left end of the run. */
  x: number
  /** The run's baseline (a superscript's raised, a subscript's lowered). */
  baselineY: number
  /** What to draw: characters no face has are `ANNOTATION_TEXT.missingGlyph`. */
  text: string
  /** Advance of `text` with kerning, mm. */
  widthMm: number
  /** Index into `RichTextLayout.lines`. */
  line: number
  paragraph: number
  /** UTF-16 offsets of the run in its paragraph's text (`paragraphText`); 0, 0 for a marker. */
  start: number
  end: number
  script?: RichScript
  /** A numbered list item's marker (`1.`, `a.`, `i.`). */
  marker?: true
  /**
   * The horizontal scale the glyphs are drawn with (the layout's `widthFactor`; `widthMm` is
   * already scaled); absent: 1.
   */
  scaleX?: number
}

/** An underline or strikethrough: a bar from `x1` to `x2` centred on `y`. */
export interface RichTextRule {
  kind: 'underline' | 'strike'
  x1: number
  x2: number
  y: number
  thicknessMm: number
  color: string
  line: number
}

/** A highlight behind a run: its glyph extent (ascent to descent) over its width. */
export interface RichTextHighlight {
  kind: 'highlight'
  box: TextBox
  color: string
  line: number
}

/** A bullet list item's marker: a filled disc (level 0), a circle (1) or a filled square (2). */
export interface RichListBullet {
  kind: 'bullet'
  shape: 'disc' | 'circle' | 'square'
  center: Point2
  /** Diameter or side, mm. */
  sizeMm: number
  /** The circle's pen, mm (centred on the diameter). */
  penMm: number
  color: string
  line: number
}

export type RichTextDecoration = RichTextRule | RichTextHighlight | RichListBullet

export interface RichTextLine {
  paragraph: number
  /** Left end of the line's text and its width without trailing spaces (before justify). */
  x: number
  widthMm: number
  /** The line box. */
  top: number
  bottom: number
  baselineY: number
  /** Lies (in part) past the bottom of a Fixed box. */
  clipped: boolean
}

export interface RichTextLayout {
  glyphRuns: RichGlyphRun[]
  /** Highlights first (drawn below the text), then rules and bullets, in line order. */
  decorations: RichTextDecoration[]
  lines: RichTextLine[]
  /** The box: (0, −height) to (width, 0); height grown to the text when absent. */
  frame: TextBox
  /** The text's extent (the wrap width across, the paragraphs down); clipped in a Fixed box. */
  textBox: TextBox
  /** The paragraphs' height with their spacing, without padding, mm. */
  contentHeightMm: number
  /** The height a Grow box needs for this text: content plus padding above and below. */
  fitHeightMm: number
  fit: RichTextFit
  /** A Fixed box's clip rectangle; `null` for Grow. */
  clip: TextBox | null
  /** A Fixed box has lines past its bottom (the overflow marker shows). */
  overflow: boolean
  /** Families laid out in Inter because their metrics have not loaded yet. */
  pendingFamilies: TextFamily[]
}

interface FaceMetrics {
  notdefAdvance: number
  advances: Map<string, number>
  kerning: Map<string, number>
}

const faceCache = new WeakMap<FontMetricsTable, Map<TextFace, FaceMetrics>>()

function faceMetrics(table: FontMetricsTable, face: TextFace): FaceMetrics {
  let faces = faceCache.get(table)
  if (!faces) {
    faces = new Map()
    faceCache.set(table, faces)
  }
  let metrics = faces.get(face)
  if (!metrics) {
    const source = table.faces[face]
    metrics = {
      notdefAdvance: source.notdefAdvance,
      advances: new Map(Object.entries(source.advances)),
      kerning: decodeKerning(source.kerning),
    }
    faces.set(face, metrics)
  }
  return metrics
}

const INTER = (): FontMetricsTable => fontMetricsIfLoaded('inter') as FontMetricsTable

/** Every family the content draws in (run overrides and the default). */
export function richTextFamilies(
  content: RichText<TextFamily>,
  defaults: Pick<RichTextDefaults<TextFamily>, 'family'>,
): TextFamily[] {
  const families = new Set<TextFamily>([defaults.family])
  for (const paragraph of content.paragraphs)
    for (const run of paragraph.runs) if (run.family) families.add(run.family)
  return [...families]
}

/** Loads the metrics of every family the content draws in; lay out again once it resolves. */
export async function ensureRichTextMetrics(
  content: RichText<TextFamily>,
  defaults: Pick<RichTextDefaults<TextFamily>, 'family'>,
): Promise<void> {
  await loadFontMetricsFor(richTextFamilies(content, defaults))
}

/** A run's resolved look in one face (a run splits into groups where Inter or symbols fill in). */
interface Group {
  run: RichRun<TextFamily> | null
  family: GlyphFamily
  face: TextFace
  table: FontMetricsTable
  metrics: FaceMetrics
  line: FaceLineMetrics
  sizeMm: number
  riseMm: number
  color: string
  underline: boolean
  strike: boolean
  highlight?: string
  script?: RichScript
}

interface RunStyle {
  family: TextFamily
  face: TextFace
  baseSizeMm: number
  color: string
  underline: boolean
  strike: boolean
  highlight?: string
  script?: RichScript
}

function runStyle(
  run: RichRun<TextFamily> | null,
  d: RichTextDefaults<TextFamily>,
  mmPerPoint: number,
): RunStyle {
  return {
    family: run?.family ?? d.family ?? DEFAULT_TEXT_FAMILY,
    face: textFace((run?.bold ?? d.bold) ? 'bold' : 'regular', run?.italic ?? d.italic),
    baseSizeMm: (run?.sizePt ?? d.sizePt) * mmPerPoint,
    color: run?.color ?? d.color,
    underline: run?.underline ?? d.underline,
    strike: run?.strike ?? d.strike,
    highlight: run?.highlight,
    script: run?.script,
  }
}

/** Builds the groups of one paragraph lazily: one per run and drawn family. */
class GroupTable {
  readonly groups: Group[] = []
  private readonly keys = new Map<string, number>()
  constructor(
    private readonly defaults: RichTextDefaults<TextFamily>,
    private readonly mmPerPoint: number,
    private readonly pending: Set<TextFamily>,
  ) {}

  /** The table a family lays out with: its own, or Inter while it loads. */
  tableOf(family: TextFamily): { family: TextFamily; table: FontMetricsTable } {
    const table = fontMetricsIfLoaded(family)
    if (table) return { family, table }
    this.pending.add(family)
    return { family: 'inter', table: INTER() }
  }

  /** `fallback`: `true` for Inter filling in, `'symbol'` for the symbol face (DRT4). */
  group(runIndex: number, run: RichRun<TextFamily> | null, fallback: boolean | 'symbol'): number {
    const key = `${runIndex}:${fallback === 'symbol' ? 2 : fallback ? 1 : 0}`
    const known = this.keys.get(key)
    if (known !== undefined) return known
    const style = runStyle(run, this.defaults, this.mmPerPoint)
    const own = this.tableOf(style.family)
    const { family, table }: { family: GlyphFamily; table: FontMetricsTable } =
      fallback === 'symbol'
        ? { family: SYMBOL_FAMILY, table: SYMBOL_METRICS }
        : fallback
          ? { family: 'inter', table: INTER() }
          : own
    const face = fallback === 'symbol' ? SYMBOL_FACE : style.face
    const scale = style.script ? ANNOTATION_TEXT.scriptScale : 1
    const rise =
      style.script === 'super'
        ? ANNOTATION_TEXT.superscriptRiseEm
        : style.script === 'sub'
          ? -ANNOTATION_TEXT.subscriptDropEm
          : 0
    const group: Group = {
      run,
      family,
      face,
      table,
      metrics: faceMetrics(table, face),
      // A symbol keeps its run's line box and decoration lines (the symbol face's are a math font's).
      line: faceLineMetrics(fallback === 'symbol' ? own.table : table, style.face),
      sizeMm: style.baseSizeMm * scale,
      riseMm: rise * style.baseSizeMm,
      color: style.color,
      underline: style.underline,
      strike: style.strike,
      highlight: style.highlight,
      script: style.script,
    }
    this.groups.push(group)
    this.keys.set(key, this.groups.length - 1)
    return this.groups.length - 1
  }
}

const isWhitespace = (char: string) => /\s/.test(char)

/** One paragraph's characters (code points) with their group, advance and kerning, font units. */
interface ParagraphChars {
  chars: string[]
  /** What is drawn for each character. */
  drawn: string[]
  /** Whether the character's face maps it (else it is measured with `.notdef`). */
  mapped: boolean[]
  group: number[]
  advance: number[]
  /** Kerning with the previous character (0 across groups). */
  kern: number[]
  /** UTF-16 offset of each character, and of the end at `chars.length`. */
  offset: number[]
  /** Distance between default tab stops, mm, and the least advance a tab keeps, mm. */
  tabMm: number
  minTabMm: number
  /** The paragraph's own tab stops from the line's start, ascending, mm. */
  stopsMm: number[]
  /** The layout's horizontal glyph scale (`RichTextLayoutInput.widthFactor`). */
  widthFactor: number
}

const TAB = '\t'

/** A character's capital (all caps), or the character when its capital is not one character. */
function capitalOf(char: string): string {
  const upper = char.toUpperCase()
  return [...upper].length === 1 ? upper : char
}

/** Where a tab starting `pos` mm after the line's start ends: an own stop, else a default one. */
function tabStop(p: ParagraphChars, pos: number): number {
  for (const stop of p.stopsMm) if (stop - pos >= p.minTabMm - 1e-9) return stop
  let next = (Math.floor(pos / p.tabMm + 1e-9) + 1) * p.tabMm
  if (next - pos < p.minTabMm - 1e-9) next += p.tabMm
  return next
}

function paragraphChars(
  runs: RichRun<TextFamily>[],
  table: GroupTable,
  stopsMm: number[],
  widthFactor: number,
  tabMm: number | undefined,
): ParagraphChars {
  // Tab stops in spaces of the whole-text font.
  const base = table.groups[table.group(-1, null, false)]
  const spaceMm =
    ((base.metrics.advances.get(' ') ?? base.metrics.notdefAdvance) / base.table.unitsPerEm) *
    base.sizeMm *
    widthFactor
  const out: ParagraphChars = {
    chars: [],
    drawn: [],
    mapped: [],
    group: [],
    advance: [],
    kern: [],
    offset: [],
    tabMm:
      tabMm !== undefined && Number.isFinite(tabMm) && tabMm > 0
        ? tabMm
        : Math.max(ANNOTATION_TEXT.tabSizeSpaces * spaceMm, 1e-6),
    minTabMm: spaceMm / 2,
    stopsMm,
    widthFactor,
  }
  let utf16 = 0
  runs.forEach((run, runIndex) => {
    for (const source of run.text) {
      // All caps draws and measures the capital; one whose capital is longer (ß) stays as typed.
      const char = run.caps ? capitalOf(source) : source
      if (char === TAB) {
        // No glyph: the advance depends on where the tab starts (`tabStop`).
        out.kern.push(0)
        out.chars.push(char)
        out.drawn.push(char)
        out.mapped.push(false)
        out.group.push(table.group(runIndex, run, false))
        out.advance.push(0)
        out.offset.push(utf16)
        utf16 += char.length
        continue
      }
      let g = table.group(runIndex, run, false)
      let metrics = table.groups[g].metrics
      let has = metrics.advances.has(char)
      if (!has && table.groups[g].family !== 'inter') {
        const inter = table.group(runIndex, run, true)
        if (table.groups[inter].metrics.advances.has(char)) {
          g = inter
          metrics = table.groups[g].metrics
          has = true
        }
      }
      if (!has && !isWhitespace(char) && symbolHasGlyph(char)) {
        g = table.group(runIndex, run, 'symbol')
        metrics = table.groups[g].metrics
        has = true
      }
      const previous = out.chars.length - 1
      out.kern.push(
        previous >= 0 && out.group[previous] === g
          ? (metrics.kerning.get(out.chars[previous] + char) ?? 0)
          : 0,
      )
      out.chars.push(char)
      out.drawn.push(has || isWhitespace(char) ? char : ANNOTATION_TEXT.missingGlyph)
      out.mapped.push(has)
      out.group.push(g)
      out.advance.push(metrics.advances.get(char) ?? metrics.notdefAdvance)
      out.offset.push(utf16)
      utf16 += source.length
    }
  })
  out.offset.push(utf16)
  return out
}

/** Rounding slack so a line exactly as wide as the wrap width still fits (as `layoutText`). */
const FIT_EPSILON_MM = 1e-9

/**
 * Width of the characters `[a, b)`, mm, kerning inside groups: units summed per
 * group before scaling, so one run measures exactly as `layoutText` does. Tabs advance to their
 * stop counted from `a` (callers measure from a line's start).
 */
function measure(p: ParagraphChars, groups: Group[], a: number, b: number): number {
  let total = 0
  let units = 0
  let current = -1
  const scaled = (g: number, u: number) =>
    (u / groups[g].table.unitsPerEm) * groups[g].sizeMm * p.widthFactor
  for (let i = a; i < b; i++) {
    const g = p.group[i]
    if (g !== current) {
      if (current >= 0) total += scaled(current, units)
      current = g
      units = 0
    }
    if (p.chars[i] === TAB) {
      total += scaled(current, units)
      total = tabStop(p, total)
      units = 0
      continue
    }
    units += p.advance[i]
    if (i > a) units += p.kern[i]
  }
  if (current >= 0) total += scaled(current, units)
  return total
}

function trimEnd(p: ParagraphChars, a: number, b: number): number {
  let end = b
  while (end > a && isWhitespace(p.chars[end - 1])) end--
  return end
}

/**
 * Line ranges `[start, end)` of one paragraph wrapped to `maxWidth` (`layoutText`'s rules); with
 * `keepWords` a word wider than the width stays whole on its own line.
 */
function wrapRanges(
  p: ParagraphChars,
  groups: Group[],
  maxWidth: number,
  keepWords = false,
): [number, number][] {
  const m = (a: number, b: number) => measure(p, groups, a, b)
  const fits = (a: number, b: number) => m(a, trimEnd(p, a, b)) <= maxWidth + FIT_EPSILON_MM
  const lines: [number, number][] = []
  let line: [number, number] | null = null
  const n = p.chars.length
  let wordStart = 0
  for (let k = 0; k <= n; k++) {
    if (k < n && p.chars[k] !== ' ') continue
    const word: [number, number] = [wordStart, k]
    wordStart = k + 1
    const candidate: [number, number] = line === null ? word : [line[0], word[1]]
    if (fits(candidate[0], candidate[1])) {
      line = candidate
      continue
    }
    if (line !== null && trimEnd(p, line[0], line[1]) > leadingEnd(p, line[0], line[1]))
      lines.push([line[0], trimEnd(p, line[0], line[1])])
    line = word
    while (!keepWords && !fits(line[0], line[1])) {
      let head: number = line[0]
      for (let i = line[0]; i < line[1]; i++) {
        if (head > line[0] && m(line[0], i + 1) > maxWidth + FIT_EPSILON_MM) break
        head = i + 1
      }
      if (head === line[1]) break // one character wider than the width stays on its own line
      lines.push([line[0], head])
      line = [head, line[1]]
    }
  }
  lines.push(line ?? [0, 0])
  return lines
}

/**
 * Where each character from `a` to `b` starts (and the end at `b`), from `x`: within a group the
 * advances and the kerning with the previous character, in font units before scaling; a tab ends
 * on its stop counted from `x`.
 */
function boundaries(p: ParagraphChars, groups: Group[], a: number, b: number, x: number): number[] {
  const out: number[] = new Array(b - a + 1)
  let groupX = x
  let units = 0
  let current = -1
  const scaled = (g: number, u: number) =>
    (u / groups[g].table.unitsPerEm) * groups[g].sizeMm * p.widthFactor
  for (let i = a; i < b; i++) {
    if (p.group[i] !== current) {
      if (current >= 0) groupX += scaled(current, units)
      current = p.group[i]
      units = 0
    } else units += p.kern[i]
    out[i - a] = groupX + scaled(current, units)
    if (p.chars[i] === TAB) {
      groupX = x + tabStop(p, out[i - a] - x)
      units = 0
      continue
    }
    units += p.advance[i]
  }
  out[b - a] = current >= 0 ? groupX + scaled(current, units) : x
  return out
}

/** First non-whitespace index in `[a, b)`, or `b`. */
function leadingEnd(p: ParagraphChars, a: number, b: number): number {
  let i = a
  while (i < b && isWhitespace(p.chars[i])) i++
  return i
}

const BULLET_SHAPES = ['disc', 'circle', 'square'] as const

/** Lays out rich text in a box (see `RichTextLayout`). Pure apart from reading loaded metrics. */
export function layoutRichText(input: RichTextLayoutInput): RichTextLayout {
  const { content, defaults, mmPerPoint } = input
  const widthFactor = input.widthFactor ?? 1
  const scaleX = widthFactor !== 1 ? { scaleX: widthFactor } : {}
  const pad = Math.max(0, input.paddingMm ?? 0)
  const width = input.widthMm
  const fit: RichTextFit = input.fit ?? 'grow'
  const pending = new Set<TextFamily>()
  const innerLeft = pad
  const innerRight = width - pad
  const markers = listMarkers(content)
  const indentStep = ANNOTATION_TEXT.listIndentEm * defaults.sizePt * mmPerPoint

  const glyphRuns: RichGlyphRun[] = []
  const highlights: RichTextDecoration[] = []
  const others: RichTextDecoration[] = []
  const lines: RichTextLine[] = []

  let y = 0 // top of the next line, before vertical alignment
  let previousAfter = 0
  content.paragraphs.forEach((paragraph, pIndex) => {
    const indent = paragraph.list ? (paragraph.list.level + 1) * indentStep : 0
    // Own tab stops from the line's start: past the list indent.
    const stops = (paragraph.tabStopsMm ?? []).map((stop) => stop - indent).filter((s) => s > 0)
    const table = new GroupTable(defaults, mmPerPoint, pending)
    const p = paragraphChars(paragraph.runs, table, stops, widthFactor, input.tabMm)
    const groups = table.groups
    const align: RichTextAlign = paragraph.align ?? defaults.align
    const spacing = paragraph.lineSpacing ?? defaults.lineSpacing
    const before = (paragraph.spaceBeforePt ?? 0) * mmPerPoint
    y -= pIndex === 0 ? before : Math.max(previousAfter, before)
    previousAfter = (paragraph.spaceAfterPt ?? 0) * mmPerPoint

    const left = innerLeft + indent
    const wrap = Math.max(innerRight - left, 1)
    const ranges = wrapRanges(p, groups, wrap, input.keepWords === true)

    ranges.forEach(([a, b], rangeIndex) => {
      const lineIndex = lines.length
      let above = 0
      let below = 0
      const lineGroups = new Set<number>()
      for (let i = a; i < b; i++) lineGroups.add(p.group[i])
      // An empty paragraph keeps the whole-text font's line.
      if (!lineGroups.size)
        lineGroups.add(
          p.chars.length ? p.group[Math.min(a, p.chars.length - 1)] : table.group(-1, null, false),
        )
      for (const g of lineGroups) {
        const group = groups[g]
        const ascent = group.line.ascent * group.sizeMm
        const descent = -group.line.descent * group.sizeMm
        const half = (spacing * group.sizeMm - ascent - descent) / 2
        above = Math.max(above, ascent + half + group.riseMm)
        below = Math.max(below, descent + half - group.riseMm)
      }
      const top = y
      const baselineY = top - above
      y = top - above - below

      const textEnd = trimEnd(p, a, b)
      const natural = measure(p, groups, a, textEnd)
      const x =
        align === 'center'
          ? (left + innerRight) / 2 - natural / 2
          : align === 'right'
            ? innerRight - natural
            : left
      // Justify: every line but the paragraph's last spreads over its inner spaces.
      const first = leadingEnd(p, a, textEnd)
      let spaces = 0
      for (let i = first; i < textEnd; i++) if (p.chars[i] === ' ') spaces++
      const justify = align === 'justify' && rangeIndex < ranges.length - 1 && spaces > 0
      const extra = justify ? Math.max(0, (wrap - natural) / spaces) : 0

      // Where each character starts (and the line's end at `b`): naturally, then shifted by the
      // justify space of the inner spaces before it.
      const nat = boundaries(p, groups, a, b, x)
      const xs = nat.slice()
      if (justify) {
        let shift = 0
        for (let i = a; i <= b; i++) {
          xs[i - a] += shift
          if (i >= first && i < textEnd && p.chars[i] === ' ') shift += extra
        }
      }
      const naturalX = (i: number) => nat[i - a]

      // Segments of one group; glyph runs split at spaces when justified.
      let s = a
      while (s < b) {
        let e = s + 1
        while (e < b && p.group[e] === p.group[s]) e++
        const group = groups[p.group[s]]
        const glyphBaseline = baselineY + group.riseMm
        const emit = (from: number, to: number) => {
          const text = p.drawn.slice(from, to).join('')
          if (!text.trim()) return
          glyphRuns.push({
            family: group.family,
            face: group.face,
            faceKey: textFaceKey(group.family, group.face),
            sizeMm: group.sizeMm,
            color: group.color,
            x: xs[from - a],
            baselineY: glyphBaseline,
            text,
            widthMm: naturalX(to) - naturalX(from),
            line: lineIndex,
            paragraph: pIndex,
            start: p.offset[from],
            end: p.offset[to],
            ...(group.script ? { script: group.script } : {}),
            ...scaleX,
          })
        }
        // A character no face maps stands alone (the missing glyph, or nothing for whitespace),
        // so a renderer never advances by its own width for it; justified lines split at spaces.
        let w = s
        for (let i = s; i <= e; i++) {
          if (i < e && p.mapped[i] && !(justify && p.chars[i] === ' ')) continue
          if (i > w) emit(w, i)
          if (i < e && !p.mapped[i]) emit(i, i + 1)
          w = i + 1
        }
        // Decorations cover the segment up to the line's last visible character.
        const decoEnd = Math.min(e, textEnd)
        if (decoEnd > s) {
          const x1 = xs[s - a]
          const x2 = xs[decoEnd - a]
          if (group.highlight)
            highlights.push({
              kind: 'highlight',
              box: {
                minX: x1,
                maxX: x2,
                minY: glyphBaseline + group.line.descent * group.sizeMm,
                maxY: glyphBaseline + group.line.ascent * group.sizeMm,
              },
              color: group.highlight,
              line: lineIndex,
            })
          const rule = (kind: 'underline' | 'strike', position: number, thickness: number) =>
            others.push({
              kind,
              x1,
              x2,
              y: glyphBaseline + (position - thickness / 2) * group.sizeMm,
              thicknessMm: thickness * group.sizeMm,
              color: group.color,
              line: lineIndex,
            })
          if (group.underline)
            rule('underline', group.line.underlinePosition, group.line.underlineThickness)
          if (group.strike)
            rule('strike', group.line.strikeoutPosition, group.line.strikeoutThickness)
        }
        s = e
      }

      if (rangeIndex === 0 && paragraph.list) {
        const marker = markers[pIndex] as string
        const markerRun = listMarkerRun(paragraph.runs[0])
        const style = runStyle(markerRun, defaults, mmPerPoint)
        const g = table.group(-2, markerRun, false)
        const group = groups[g]
        const sizeMm = style.baseSizeMm
        const gap = ANNOTATION_TEXT.listMarkerGapEm * sizeMm
        if (paragraph.list.kind === 'bullet') {
          const size = ANNOTATION_TEXT.bulletSizeEm * sizeMm
          others.push({
            kind: 'bullet',
            shape: BULLET_SHAPES[paragraph.list.level as RichListLevel],
            center: {
              x: left - gap - size / 2,
              y: baselineY + ANNOTATION_TEXT.bulletCenterEm * sizeMm,
            },
            sizeMm: size,
            penMm: ANNOTATION_TEXT.bulletPenEm * sizeMm,
            color: style.color,
            line: lineIndex,
          })
        } else {
          let units = 0
          let previous = ''
          for (const char of marker) {
            units += group.metrics.advances.get(char) ?? group.metrics.notdefAdvance
            if (previous) units += group.metrics.kerning.get(previous + char) ?? 0
            previous = char
          }
          const markerWidth = (units / group.table.unitsPerEm) * group.sizeMm * widthFactor
          glyphRuns.push({
            family: group.family,
            face: group.face,
            faceKey: textFaceKey(group.family, group.face),
            sizeMm: group.sizeMm,
            color: group.color,
            x: left - gap - markerWidth,
            baselineY,
            text: marker,
            widthMm: markerWidth,
            line: lineIndex,
            paragraph: pIndex,
            start: 0,
            end: 0,
            marker: true,
            ...scaleX,
          })
        }
      }

      lines.push({
        paragraph: pIndex,
        x,
        widthMm: natural,
        top,
        bottom: y,
        baselineY,
        clipped: false,
      })
    })
  })
  y -= previousAfter
  const contentHeightMm = -y
  const fitHeightMm = contentHeightMm + 2 * pad
  const height = input.heightMm ?? fitHeightMm
  const available = height - 2 * pad

  // Vertical alignment: content shorter than the box moves down; taller starts at the top.
  const room = available - contentHeightMm
  const verticalAlign = input.heightMm === undefined ? 'top' : (input.verticalAlign ?? 'top')
  const dy =
    -pad -
    (room > 0 ? (verticalAlign === 'middle' ? room / 2 : verticalAlign === 'bottom' ? room : 0) : 0)
  for (const run of glyphRuns) run.baselineY += dy
  for (const line of lines) {
    line.top += dy
    line.bottom += dy
    line.baselineY += dy
  }
  for (const deco of [...highlights, ...others]) {
    if (deco.kind === 'highlight') {
      deco.box.minY += dy
      deco.box.maxY += dy
    } else if (deco.kind === 'bullet') deco.center.y += dy
    else deco.y += dy
  }

  const frame: TextBox = { minX: 0, minY: -height, maxX: width, maxY: 0 }
  const clip: TextBox | null =
    fit === 'fixed' ? { minX: 0, minY: -(height - pad), maxX: width, maxY: -pad } : null
  let overflow = false
  if (clip)
    for (const line of lines)
      if (line.bottom < clip.minY - 1e-9) {
        line.clipped = true
        overflow = true
      }

  const textBox: TextBox = {
    minX: innerLeft,
    maxX: innerLeft + Math.max(innerRight - innerLeft, 1),
    minY: dy - contentHeightMm,
    maxY: dy,
  }
  for (const line of lines) {
    textBox.minX = Math.min(textBox.minX, line.x)
    textBox.maxX = Math.max(textBox.maxX, line.x + line.widthMm)
  }
  for (const run of glyphRuns) textBox.minX = Math.min(textBox.minX, run.x)
  if (clip) {
    textBox.minY = Math.max(textBox.minY, clip.minY)
    textBox.maxY = Math.min(textBox.maxY, clip.maxY)
    if (textBox.minY > textBox.maxY) textBox.minY = textBox.maxY
  }

  return {
    glyphRuns,
    decorations: [...highlights, ...others],
    lines,
    frame,
    textBox,
    contentHeightMm,
    fitHeightMm,
    fit,
    clip,
    overflow,
    pendingFamilies: [...pending],
  }
}
