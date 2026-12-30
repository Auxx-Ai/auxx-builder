import { ANNOTATION_TEXT } from '../config/editor-policy'
import type { Point2 } from './vec2'
import type { DrawnTextFrame } from '../model/text-frame'
import interMetrics from './text-metrics/inter.json' with { type: 'json' }
import { fontMetricsIfLoaded, type GlyphFamily, type TextFamily } from './text-fonts'

/**
 * The shared text layout: line breaks, line positions and the text box of one annotation text in
 * paper millimetres, from the build-time Inter metrics table (`scripts/prepare-font-metrics.mjs`).
 * Screen, hit testing, snapping and PDF all lay text out here, so their line breaks are identical;
 * the renderer never wraps on its own.
 */

export type TextWeight = 'regular' | 'bold'
type TextAlign = 'left' | 'center' | 'right'
/** Which edge of the text box sits on the insertion point. */
type TextAnchor = 'top' | 'middle' | 'bottom'
/** One of the four bundled Inter faces. */
export type TextFace = 'regular' | 'italic' | 'bold' | 'boldItalic'

/** What the layout needs of a text note (or a dimension label, title-block or symbol text). */
export interface TextLayoutInput {
  /** Text with `\n` line breaks; field tokens are resolved before layout. */
  text: string
  /** Text height (the font size, one em) in paper mm. */
  heightMm: number
  weight: TextWeight
  italic: boolean
  align: TextAlign
  anchor: TextAnchor
  /** Wrap width in paper mm; absent: lines are as long as typed. */
  widthMm?: number
  /**
   * A word wider than `widthMm` stays whole on its own line, past the width (as Revit draws family
   * text), instead of breaking at the width. Absent: it breaks.
   */
  keepWords?: boolean
  /** The frame around the text box (`TextStyle.frame`); absent or `none`: no frame. */
  frame?: DrawnTextFrame | 'none'
  /** Margin between the text box and the frame; default `ANNOTATION_TEXT.frameMarginMm`. */
  frameMarginMm?: number
  /**
   * The bundled family (`text-fonts.ts`; a plain markup's label font); absent or `inter`: Inter, as
   * every other caller. A family whose metrics have not loaded is laid out in Inter and named in
   * `TextLayout.pendingFamily`.
   */
  family?: TextFamily
  /**
   * Horizontal scale of every glyph's advance and shape (a text style's or a family text part's
   * width factor); absent: 1. Line widths, the box and wrapping are measured in the scaled
   * advances; drawers scale each line's glyphs from its left end (`TextLayout.widthFactor`).
   */
  widthFactor?: number
  /** Underline every line (dimension labels); drawn as `rules`. Absent: none. */
  underline?: boolean
}

/** One laid-out line: `x` is its left end and `y` its baseline, in paper mm. */
export interface TextLine {
  text: string
  widthMm: number
  x: number
  y: number
  /** This run's own text height, where it differs from the layout's (a stacked fraction's digits). */
  heightMm?: number
}

/** A filled horizontal bar (a stacked fraction's): from `x1` to `x2`, centred on `y`. */
export interface TextRule {
  x1: number
  x2: number
  y: number
  thicknessMm: number
}

export interface TextBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * A frame around a text box as one rounded rectangle, in the layout's paper mm: a box has no
 * radius, a pill's is half its height, and a circle is the square whose radius is half its side.
 * Drawing, the paper mask, picking, the leader's start and print all read this one shape.
 */
export interface TextFrameGeometry {
  shape: DrawnTextFrame
  /** The frame's own bounds (the centre line of its pen). */
  box: TextBox
  /** Corner radius. */
  radius: number
}

/**
 * Lines and box in paper mm around the insertion point (origin), x along the text, y up, before
 * rotation. Multiply by the drawn scale for model millimetres.
 */
export interface TextLayout {
  lines: TextLine[]
  box: TextBox
  lineHeightMm: number
  heightMm: number
  face: TextFace
  /** Bars drawn in the text colour (dimension labels with a horizontal fraction). */
  rules?: TextRule[]
  /** The frame around `box`, when the text has one. */
  frame?: TextFrameGeometry
  /** The family it is laid out and drawn in, when not Inter (`TextLayoutInput.family`). */
  family?: TextFamily
  /**
   * The horizontal glyph scale each line is drawn with, from its left end (`x`), when not 1. Line
   * widths and the box already include it.
   */
  widthFactor?: number
  /**
   * The family asked for while its metrics load: laid out in Inter meanwhile (load it with
   * `loadFontMetrics`, then lay out again).
   */
  pendingFamily?: TextFamily
}

interface FaceTable {
  notdefAdvance: number
  advances: Record<string, number>
  /** Left characters sharing one row → `<right character><signed adjustment>,` repeated. */
  kerning: Record<string, string>
}

interface MetricsTable {
  unitsPerEm: number
  ascent: number
  descent: number
  faces: Record<TextFace, FaceTable>
}

interface FaceMetrics {
  notdefAdvance: number
  advances: Map<string, number>
  /** Pair adjustment keyed by the two characters. */
  kerning: Map<string, number>
}

const METRICS = interMetrics as MetricsTable
const faceCache = new Map<TextFace, FaceMetrics>()
/** The faces of the other bundled families' tables (serif, mono), once loaded. */
const familyFaceCache = new WeakMap<MetricsTable, Map<TextFace, FaceMetrics>>()

/** Kerning rows of a metrics table as a pair map (shared with the rich text layout). */
export function decodeKerning(rows: Record<string, string>): Map<string, number> {
  const pairs = new Map<string, number>()
  for (const [lefts, row] of Object.entries(rows)) {
    let i = 0
    while (i < row.length) {
      const right = String.fromCodePoint(row.codePointAt(i)!)
      const end = row.indexOf(',', i + right.length)
      const value = Number(row.slice(i + right.length, end))
      for (const left of lefts) pairs.set(left + right, value)
      i = end + 1
    }
  }
  return pairs
}

function faceMetrics(face: TextFace, table: MetricsTable = METRICS): FaceMetrics {
  let cache = faceCache
  if (table !== METRICS) {
    let faces = familyFaceCache.get(table)
    if (!faces) {
      faces = new Map()
      familyFaceCache.set(table, faces)
    }
    cache = faces
  }
  let metrics = cache.get(face)
  if (!metrics) {
    const source = table.faces[face]
    metrics = {
      notdefAdvance: source.notdefAdvance,
      advances: new Map(Object.entries(source.advances)),
      kerning: decodeKerning(source.kerning),
    }
    cache.set(face, metrics)
  }
  return metrics
}

export function textFace(weight: TextWeight, italic: boolean): TextFace {
  if (weight === 'bold') return italic ? 'boldItalic' : 'bold'
  return italic ? 'italic' : 'regular'
}

/**
 * Whether `char` (one code point) has a glyph: in the bundled Inter subset, or with `family`, in
 * that family's `face` (the symbol face's one face for `'symbol'`). A family whose table has not
 * loaded is checked against Inter.
 */
export function hasGlyph(char: string, family?: GlyphFamily, face: TextFace = 'regular'): boolean {
  if (!family || family === 'inter') return faceMetrics('regular').advances.has(char)
  const table = fontMetricsIfLoaded(family) as MetricsTable | undefined
  if (!table) return faceMetrics('regular').advances.has(char)
  const source = table.faces[face] ?? table.faces.regular
  return Object.hasOwn(source.advances, char)
}

/**
 * `text` with every character the face it draws in lacks replaced by
 * `ANNOTATION_TEXT.missingGlyph`, for renderers that would otherwise fetch a fallback font. Without
 * `family` the face is the bundled Inter subset; a rich text glyph run passes its own face (the
 * symbol face keeps ⌀ ≤ ≥ ∠ ℄ ✓). Layout measures such characters with the `.notdef` advance.
 */
export function drawableText(text: string, family?: GlyphFamily, face?: TextFace): string {
  let out = ''
  for (const char of text) out += hasGlyph(char, family, face) ? char : ANNOTATION_TEXT.missingGlyph
  return out
}

/** Advance width of one line in font units, with kerning; unknown characters use `.notdef`. */
function advanceUnits(text: string, metrics: FaceMetrics): number {
  let total = 0
  let previous: string | undefined
  for (const char of text) {
    total += metrics.advances.get(char) ?? metrics.notdefAdvance
    if (previous !== undefined) total += metrics.kerning.get(previous + char) ?? 0
    previous = char
  }
  return total
}

/**
 * Width of one line of text in paper mm at `heightMm` (trailing spaces count), in `family`'s own
 * metrics once loaded and Inter's otherwise (as `layoutText` lays it out).
 */
export function measureTextMm(
  text: string,
  face: TextFace,
  heightMm: number,
  family?: TextFamily,
): number {
  const loaded =
    family && family !== 'inter' ? (fontMetricsIfLoaded(family) as MetricsTable | undefined) : null
  const table = loaded ?? METRICS
  return (advanceUnits(text, faceMetrics(face, table)) / table.unitsPerEm) * heightMm
}

/** Rounding slack so a line exactly as wide as the wrap width still fits. */
const FIT_EPSILON_MM = 1e-9

/** The longest leading part of `word` (at least one character) no wider than `maxWidth`. */
function fittingPrefix(word: string, maxWidth: number, measure: (s: string) => number): string {
  let prefix = ''
  for (const char of word) {
    if (prefix && measure(prefix + char) > maxWidth + FIT_EPSILON_MM) break
    prefix += char
  }
  return prefix
}

/**
 * One paragraph wrapped at spaces to `maxWidth`; a word wider than the width breaks at the width,
 * or with `keepWords` stays whole on its own line. Spaces at a soft break are dropped; spaces
 * inside a line are kept.
 */
function wrapParagraph(
  paragraph: string,
  maxWidth: number,
  measure: (s: string) => number,
  keepWords = false,
): string[] {
  const lines: string[] = []
  const fits = (s: string) => measure(s.trimEnd()) <= maxWidth + FIT_EPSILON_MM
  let line: string | null = null
  for (const word of paragraph.split(' ')) {
    const candidate: string = line === null ? word : `${line} ${word}`
    if (fits(candidate)) {
      line = candidate
      continue
    }
    if (line !== null && line.trim() !== '') lines.push(line.trimEnd())
    line = word
    while (!keepWords && !fits(line)) {
      const head = fittingPrefix(line, maxWidth, measure)
      if (head === line) break // one character wider than the width stays on its own line
      lines.push(head)
      line = line.slice(head.length)
    }
  }
  lines.push(line ?? '')
  return lines
}

/** Lays out `input` (see `TextLayout`). Pure: no rendering or DOM; Vitest and the PDF writer use it. */
export function layoutText(input: TextLayoutInput): TextLayout {
  const { heightMm, align, anchor } = input
  const face = textFace(input.weight, input.italic)
  // Another family's own table once loaded; Inter (the static table) otherwise.
  const other = input.family && input.family !== 'inter' ? input.family : undefined
  const loaded = other ? (fontMetricsIfLoaded(other) as MetricsTable | undefined) : undefined
  const table = loaded ?? METRICS
  const metrics = faceMetrics(face, table)
  const widthFactor = drawnWidthFactor(input.widthFactor)
  const measure = (s: string) =>
    (advanceUnits(s, metrics) / table.unitsPerEm) * heightMm * widthFactor
  const wrapWidth =
    input.widthMm !== undefined && Number.isFinite(input.widthMm) && input.widthMm > 0
      ? input.widthMm
      : undefined
  const paragraphs = input.text.replace(/\r\n?/g, '\n').split('\n')
  const texts = wrapWidth
    ? paragraphs.flatMap((paragraph) =>
        wrapParagraph(paragraph, wrapWidth, measure, input.keepWords === true),
      )
    : paragraphs

  const lineHeightMm = ANNOTATION_TEXT.lineSpacing * heightMm
  // Leading split above and below the glyph extent (as CSS does), so the inline editor's
  // textarea with the same line height puts its lines where these are.
  const contentMm = ((table.ascent - table.descent) / table.unitsPerEm) * heightMm
  const firstBaseline =
    -(lineHeightMm - contentMm) / 2 - (table.ascent / table.unitsPerEm) * heightMm
  const totalHeight = texts.length * lineHeightMm
  const shiftY = anchor === 'top' ? 0 : anchor === 'middle' ? totalHeight / 2 : totalHeight

  const box = { minX: Infinity, minY: shiftY - totalHeight, maxX: -Infinity, maxY: shiftY }
  const lines = texts.map((text, index): TextLine => {
    const widthMm = measure(text.trimEnd())
    const x = align === 'left' ? 0 : align === 'center' ? -widthMm / 2 : -widthMm
    box.minX = Math.min(box.minX, x)
    box.maxX = Math.max(box.maxX, x + widthMm)
    return { text, widthMm, x, y: shiftY + firstBaseline - index * lineHeightMm }
  })
  if (wrapWidth) {
    // A wrapped note's box spans its wrap width, where the width grips sit.
    const left = align === 'left' ? 0 : align === 'center' ? -wrapWidth / 2 : -wrapWidth
    box.minX = Math.min(box.minX, left)
    box.maxX = Math.max(box.maxX, left + wrapWidth)
  }
  const layout: TextLayout = { lines, box, lineHeightMm, heightMm, face }
  if (widthFactor !== 1) layout.widthFactor = widthFactor
  if (input.underline) {
    const rules = lines.flatMap((line) =>
      line.text.trim() ? [textUnderlineRule(line.x, line.x + line.widthMm, line.y, layout)] : [],
    )
    if (rules.length) layout.rules = rules
  }
  if (loaded) layout.family = other
  else if (other) layout.pendingFamily = other
  if (input.frame && input.frame !== 'none')
    layout.frame = textFrameGeometry(box, input.frame, input.frameMarginMm)
  return layout
}

/** A width factor as drawn: a finite positive value, else 1 (unscaled). */
export const drawnWidthFactor = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : 1

/**
 * The underline of a run from `x1` to `x2` on the baseline `baselineY` in the face of `layout`, at
 * the face's own underline position and thickness (its `post` table).
 */
export function textUnderlineRule(
  x1: number,
  x2: number,
  baselineY: number,
  layout: Pick<TextLayout, 'heightMm' | 'face' | 'family'>,
): TextRule {
  const table =
    (layout.family && (fontMetricsIfLoaded(layout.family) as MetricsTable | undefined)) || METRICS
  const face = table.faces[layout.face] as FaceTable & {
    underlinePosition?: number
    underlineThickness?: number
  }
  const em = table.unitsPerEm
  const thicknessMm = ((face.underlineThickness ?? em * 0.06) / em) * layout.heightMm
  const topMm = ((face.underlinePosition ?? -em * 0.1) / em) * layout.heightMm
  return { x1, x2, y: baselineY + topMm - thicknessMm / 2, thicknessMm }
}

/**
 * The frame `shape` around the text box `box`, `marginMm` away from it. A circle is centred on
 * the box and passes `marginMm` outside its corners. A pill is as tall as the box frame, with
 * half-circle ends just wide enough to hold the box's corners.
 */
export function textFrameGeometry(
  box: TextBox,
  shape: DrawnTextFrame,
  marginMm: number = ANNOTATION_TEXT.frameMarginMm,
): TextFrameGeometry {
  const cx = (box.minX + box.maxX) / 2,
    cy = (box.minY + box.maxY) / 2
  const width = box.maxX - box.minX,
    height = box.maxY - box.minY
  const around = (halfX: number, halfY: number, radius: number): TextFrameGeometry => ({
    shape,
    box: { minX: cx - halfX, minY: cy - halfY, maxX: cx + halfX, maxY: cy + halfY },
    radius,
  })
  if (shape === 'box') return around(width / 2 + marginMm, height / 2 + marginMm, 0)
  if (shape === 'circle') {
    const radius = Math.hypot(width, height) / 2 + marginMm
    return around(radius, radius, radius)
  }
  if (shape === 'hexagon') {
    // A demolition tag's (PHS29): flat top and bottom, its slanted sides at 60° (`hexagonRing`).
    const halfY = height / 2 + marginMm
    const halfTop = Math.max(width / 2 + marginMm, halfY / Math.sqrt(3))
    return around(halfTop + halfY / Math.sqrt(3), halfY, 0)
  }
  const radius = height / 2 + marginMm
  // Centre of each end from the middle: where its half circle passes through the box's corners.
  const end = Math.max(0, width / 2 - Math.sqrt(marginMm * (height + marginMm)))
  return around(end + radius, radius, radius)
}

/**
 * The hexagon of a demolition tag in `box` (`textFrameGeometry`), counter-clockwise from its
 * bottom-left corner: flat top and bottom, a point at the middle of each side, slanted at 60°.
 */
export function hexagonRing(box: TextBox): Point2[] {
  const { minX, minY, maxX, maxY } = box
  const cy = (minY + maxY) / 2
  const slant = (maxY - minY) / 2 / Math.sqrt(3)
  return [
    { x: minX + slant, y: minY },
    { x: maxX - slant, y: minY },
    { x: maxX, y: cy },
    { x: maxX - slant, y: maxY },
    { x: minX + slant, y: maxY },
    { x: minX, y: cy },
  ]
}

/** Bounds of everything the text draws: its frame, or its box without one (picking, bounds). */
export const textExtent = (layout: Pick<TextLayout, 'box' | 'frame'>): TextBox =>
  layout.frame?.box ?? layout.box

/**
 * Bounds of the text as drawn: its frame, or without one the box narrowed across to its lines (a
 * wrapped layout's box spans the whole wrap width, `layoutText`). What a family label in a tag
 * covers, as Revit's tag extents follow the label's text, not its box. A layout without a shown
 * line keeps its box.
 */
export function textInkExtent(layout: Pick<TextLayout, 'box' | 'frame' | 'lines'>): TextBox {
  if (layout.frame) return layout.frame.box
  let minX = Infinity,
    maxX = -Infinity
  for (const line of layout.lines) {
    if (!line.text.trim()) continue
    minX = Math.min(minX, line.x)
    maxX = Math.max(maxX, line.x + line.widthMm)
  }
  return minX <= maxX ? { ...layout.box, minX, maxX } : layout.box
}

/**
 * What a `paper` background fills: the frame's shape, or without a frame the text box plus
 * `marginMm` (paper mm; `ANNOTATION_TEXT.backgroundMarginMm` unless a dimension type's text gap
 * sets it).
 */
export function textMask(
  layout: Pick<TextLayout, 'box' | 'frame'>,
  marginMm: number = ANNOTATION_TEXT.backgroundMarginMm,
): Pick<TextFrameGeometry, 'box' | 'radius'> {
  if (layout.frame) return layout.frame
  const m = marginMm
  const { minX, minY, maxX, maxY } = layout.box
  return { box: { minX: minX - m, minY: minY - m, maxX: maxX + m, maxY: maxY + m }, radius: 0 }
}

/** Where the horizontal at `y` leaves the frame on `side` (a leader starts on the frame). */
export function textFrameEdgeX(
  frame: Pick<TextFrameGeometry, 'box' | 'radius'>,
  side: 'left' | 'right',
  y: number,
): number {
  const { box, radius } = frame
  // How far `y` lies into the rounded part of a corner.
  const into = Math.min(radius, Math.max(0, box.minY + radius - y, y - (box.maxY - radius)))
  const inset = radius - Math.sqrt(radius * radius - into * into)
  return side === 'left' ? box.minX + inset : box.maxX - inset
}

/**
 * Signed distance of a layout point from the frame's outline: negative inside, positive outside.
 * Picking reads it, so the corners of the square around a circle, and those beside a pill's round
 * ends, lie outside.
 */
export function textFrameDistance(
  frame: Pick<TextFrameGeometry, 'box' | 'radius'>,
  point: Point2,
): number {
  const { box, radius } = frame
  // From the frame's centre, past the rectangle its corner centres span.
  const x = Math.abs(point.x - (box.minX + box.maxX) / 2) - ((box.maxX - box.minX) / 2 - radius)
  const y = Math.abs(point.y - (box.minY + box.maxY) / 2) - ((box.maxY - box.minY) / 2 - radius)
  return Math.hypot(Math.max(x, 0), Math.max(y, 0)) + Math.min(Math.max(x, y), 0) - radius
}

/**
 * The outline of a frame (or mask) as a closed ring, counter-clockwise from its bottom-left: the
 * four corners of a box, else each rounded corner as `arcSegments` chords.
 */
export function textFrameRing(
  frame: Pick<TextFrameGeometry, 'box' | 'radius'> & { shape?: DrawnTextFrame },
  arcSegments = 16,
): Point2[] {
  if (frame.shape === 'hexagon') return hexagonRing(frame.box)
  const { minX, minY, maxX, maxY } = frame.box
  const r = frame.radius
  if (r <= 0)
    return [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ]
  const ring: Point2[] = []
  const push = (point: Point2) => {
    const last = ring[ring.length - 1]
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 1e-9) ring.push(point)
  }
  // Corner centres with the angle each arc starts at, from the bottom-right counter-clockwise.
  const corners: [number, number, number][] = [
    [maxX - r, minY + r, -Math.PI / 2],
    [maxX - r, maxY - r, 0],
    [minX + r, maxY - r, Math.PI / 2],
    [minX + r, minY + r, Math.PI],
  ]
  for (const [cx, cy, from] of corners)
    for (let i = 0; i <= arcSegments; i += 1) {
      const angle = from + (i / arcSegments) * (Math.PI / 2)
      push({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) })
    }
  const first = ring[0],
    last = ring[ring.length - 1]
  if (ring.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) <= 1e-9) ring.pop()
  return ring
}
