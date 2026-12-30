/**
 * The batch model of a page's markups (PDF-3 brief, P3-a): what `MarkupLayer` draws, as a few
 * shared geometries per style class instead of one `Line2` or mesh per markup. Pure: no WebGL, no
 * React; `batch-meshes.tsx` turns the result into three.js objects.
 *
 * **Adding primitives.** Each drawn item (a markup, later a measurement) is described once by a
 * drawer writing into a `BatchItemWriter`: `line` (a polyline with a pen), `segments` (segment
 * pairs with a pen), `fill` (closed rings with a paint, each on its own or together by the nonzero
 * rule, cut into triangles once per item by `nonzero-fill.ts`), `text` (a laid-out text placement),
 * `richText` (a rich text layout: its glyph runs into the text batch of each face, highlights into
 * the fill batch, underlines, strikethroughs and list bullets into the line and fill batches,
 * clipped to a Fixed box, with its overflow marker), `outline` (the paths its hover and
 * selection halos follow) and `picture` (where a textured quad drawn outside the batches takes its
 * place in the order). `collectBatchItem` records them; `buildPageBatches` merges the items
 * of one page, in draw order, into batches.
 *
 * **Style classes** (`BatchKey`): lines by blend and minimum pixel width (pen width, color, opacity
 * and dash are per segment, so they never split a batch; dashes are cut geometrically, so dashed
 * and solid pens share one batch), fills by blend (color and opacity per vertex), text by family
 * face (`inter:bold`; one SDF atlas per font file), so a page without serif or mono text has no
 * batch for them.
 *
 * **Render order is the PDF-2 order.** PDF-2 drew every markup alone, in creation order, its fills
 * then strokes then text. A batch draws all its primitives at once, so a primitive may join a batch
 * only where no primitive of another class drawn after that batch covers it. Each primitive gets a
 * level: the lowest at which every earlier primitive it overlaps is drawn before it (same class:
 * same level or lower, appended after it in the batch; another class: a lower level, or the same
 * level when that class's rank comes first). Batches draw by level, then by rank. Overlap is tested
 * on a uniform grid of cells (`MARKUP_BATCH.cellMm`), conservatively: two primitives sharing a cell
 * count as overlapping. Markups that do not overlap share their batches whatever their order.
 */
// Three's own modules, not the package entry: no renderer loads with the batch model (H10).
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'
import { Color } from 'three/src/math/Color.js'
import { Vector2 } from 'three/src/math/Vector2.js'
import type { RichTextLayout } from '../../../geometry/rich-text-layout'
import { type TextFaceKey, textFaceKey } from '../../../geometry/text-fonts'
import type { TextBox, TextLayout } from '../../../geometry/text-layout'
import type { Point2 } from '../../../geometry/vec2'
import { richTextFaceRuns } from '../../../scene/text-batches/rich-text-runs'
import type { TextBatchLine, TextBatchRun } from '../../../scene/text-batches/types'
import { dashSegments } from './dash-segments'
import { type FillTriangles, triangulateNonzero } from './nonzero-fill'

/** Adjustable constants of batching. Presentation only: none changes saved data. */
export const MARKUP_BATCH = Object.freeze({
  /** Side of an overlap cell, page mm. */
  cellMm: 5,
  /**
   * Added around a line's half width when finding the cells it covers, page mm: a pen drawn at its
   * minimum pixel width when zoomed far out covers more than its width.
   */
  lineMarginMm: 1,
  /** Default minimum drawn width of a pen, CSS px (as PDF-2's `MarkupLine`). */
  minPx: 0.75,
})

/**
 * `multiply` blends as a highlighter: the page shows through, tinted. `screen` is its form on a Dark
 * page (`display-items.ts`), where multiply would not show on the charcoal: it only lightens.
 */
export type BatchBlend = 'normal' | 'multiply' | 'screen'

/** How a line draws. Width in page mm, drawn at the camera's zoom. */
export interface BatchPen {
  widthMm: number
  /** CSS color. */
  color: string
  opacity: number
  blend?: BatchBlend
  /** `[on, off, …]` page mm; null or absent: solid. */
  dash?: readonly number[] | null
  /** The drawn width never falls below this, CSS px; default `MARKUP_BATCH.minPx`. */
  minPx?: number
  /**
   * A fill pattern's lines: their spacing, page mm. Lines closer than
   * `ANNOTATION_SIZING.minPatternPx` on screen fade to the pattern tint (`fillPatternLineAlpha`).
   * Absent or 0: an ordinary line.
   */
  patternSpacingMm?: number
}

/** How a fill draws. */
export interface BatchPaint {
  color: string
  opacity: number
  blend?: BatchBlend
}

/** Laid-out text placed on the page (as `MarkupTextPlacement`). */
export interface BatchTextPlacement {
  /** From `layoutText`, in mm around `at`, before rotation. */
  layout: TextLayout
  at: Point2
  /** Counterclockwise, radians. */
  rotationRad: number
  color: string
  /** Default 1. */
  opacity?: number
}

/** Rich text laid out in a box and placed on the page (as `MarkupRichTextPlacement`). */
export interface BatchRichTextPlacement {
  /** Box-local: origin at the box's top-left corner, x right, y up, before rotation. */
  layout: RichTextLayout
  /** Where the layout's origin lies, page mm. */
  at: Point2
  /** Counterclockwise, radians. */
  rotationRad: number
  /** Default 1. */
  opacity?: number
  /** The overflow marker's color (a Fixed box with text past its bottom); default black. */
  overflowColor?: string
}

/** A Fixed box's overflow marker: a `+` of fixed screen size inside the box's lower-right corner. */
export interface BatchOverflowMarker {
  /** The box's lower-right corner, page mm. */
  at: Point2
  /** The box's turn, counterclockwise, radians. */
  rotationRad: number
  color: string
}

/** A path halos follow, with the pen width they widen. */
export interface BatchOutlinePath {
  points: readonly Point2[]
  closed: boolean
  widthMm: number
}

/** What a drawer writes into; primitives draw in the order written. */
export interface BatchItemWriter {
  /** A polyline (closed: back to its first point). Fewer than two points draw nothing. */
  line(points: readonly Point2[], closed: boolean, pen: BatchPen): void
  /** Separate segments as pairs `[a, b, a, b, …]` (a dash pattern runs along each pair). */
  segments(pairs: readonly Point2[], pen: BatchPen): void
  /**
   * Closed rings (no repeated first point), each filled on its own; with `rule` `'nonzero'` the
   * rings are one shape filled together by the nonzero winding rule, so a ring wound the other way
   * inside another is a hole (a glyph with its counters).
   */
  fill(rings: readonly (readonly Point2[])[], paint: BatchPaint, rule?: 'nonzero'): void
  text(placement: BatchTextPlacement): void
  richText(placement: BatchRichTextPlacement): void
  /** A halo path; not drawn unless the item is hovered or selected. */
  outline(points: readonly Point2[], closed: boolean, widthMm: number): void
  /**
   * The item's picture (a stamp's or image's file, drawn by `MarkupPictures`) covering the ring:
   * not batched, but it takes its place in the draw order (`PageBatches.pictures`). One per item.
   */
  picture(ring: readonly Point2[]): void
}

/** A style class: the batch a primitive joins. */
export type BatchKey = string

export type BatchPrimitive =
  | {
      kind: 'line'
      key: BatchKey
      blend: BatchBlend
      minPx: number
      /** Segment pairs, page mm. */
      pairs: Point2[]
      widthMm: number
      color: string
      opacity: number
      /** A fill pattern's spacing, page mm (`BatchPen.patternSpacingMm`); absent: an ordinary line. */
      patternSpacingMm?: number
    }
  | {
      kind: 'fill'
      key: BatchKey
      blend: BatchBlend
      rings: Point2[][]
      color: string
      opacity: number
      /**
       * Present when the rings are filled together by the nonzero rule: their triangles, cut when
       * the item is recorded (so once per markup object). Absent: each ring on its own.
       */
      nonzero?: FillTriangles
    }
  | {
      kind: 'text'
      key: BatchKey
      faceKey: TextFaceKey
      /** SDF blocks of this face, page mm. */
      runs: BatchTextRun[]
      /** Corners of the text's extent on the page (overlap tests). */
      corners: Point2[]
    }
  | {
      kind: 'picture'
      /** Unique per item (`pictureBatchKey`): pictures never share a draw. */
      key: BatchKey
      ring: Point2[]
    }

/** One SDF block: a laid-out line or a rich text glyph run, page mm (the shared batches' run). */
export type BatchTextRun = TextBatchRun

/** One item's recorded primitives and halo paths (cache it per item object). */
export interface BatchItem {
  /** The markup's id: halos and hidden glyphs are asked for by it. */
  id: string
  primitives: BatchPrimitive[]
  outline: BatchOutlinePath[]
  overflow: BatchOverflowMarker[]
  /**
   * False while a rich text family's metrics are loading (laid out in Inter meanwhile): such an
   * item is not cached, and is drawn again when the metrics arrive (`onFontMetricsLoaded`).
   */
  settled: boolean
}

/**
 * Draw ranks within a level: the halo under everything, then pictures, fills, lines and text. A
 * picture's rank lies between the halo's and the fills' (render orders need not be integers).
 */
export const BATCH_RANK = Object.freeze({
  halo: 0,
  picture: 0.5,
  fillNormal: 1,
  fillMultiply: 2,
  lineNormal: 3,
  lineMultiply: 4,
  text: 5,
})
/** Render orders one level takes. */
export const BATCH_RANKS_PER_LEVEL = 6

export const lineBatchKey = (blend: BatchBlend, minPx: number): BatchKey => `line|${blend}|${minPx}`
export const fillBatchKey = (blend: BatchBlend): BatchKey => `fill|${blend}`
export const textBatchKey = (faceKey: TextFaceKey): BatchKey => `text|${faceKey}`
export const pictureBatchKey = (itemId: string): BatchKey => `picture|${itemId}`

export function batchKeyRank(key: BatchKey): number {
  if (key.startsWith('picture|')) return BATCH_RANK.picture
  if (key.startsWith('fill|'))
    return key === 'fill|multiply' || key === 'fill|screen'
      ? BATCH_RANK.fillMultiply
      : BATCH_RANK.fillNormal
  if (key.startsWith('line|'))
    return key.startsWith('line|multiply') || key.startsWith('line|screen')
      ? BATCH_RANK.lineMultiply
      : BATCH_RANK.lineNormal
  return BATCH_RANK.text
}

/** Pairs of a polyline: `[p0, p1, p1, p2, …]` (closed: back to `p0`). */
function polylinePairs(points: readonly Point2[], closed: boolean): Point2[] {
  const out: Point2[] = []
  for (let i = 0; i + 1 < points.length; i++) out.push(points[i], points[i + 1])
  if (closed && points.length > 2) out.push(points[points.length - 1], points[0])
  return out
}

export interface CollectBatchOptions {
  /**
   * Drops text and rich text (glyphs, highlights, rules, bullets, the overflow marker): the item of
   * a markup whose text the inline editor shows instead.
   */
  withoutText?: boolean
}

/** Records what `draw` writes as one item. */
export function collectBatchItem(
  id: string,
  draw: (out: BatchItemWriter) => void,
  options: CollectBatchOptions = {},
): BatchItem {
  const primitives: BatchPrimitive[] = []
  const outline: BatchOutlinePath[] = []
  const overflow: BatchOverflowMarker[] = []
  let settled = true
  const pushLine = (pairs: Point2[], pen: BatchPen) => {
    if (!pairs.length || !(pen.widthMm >= 0)) return
    const blend = pen.blend ?? 'normal'
    const minPx = pen.minPx ?? MARKUP_BATCH.minPx
    primitives.push({
      kind: 'line',
      key: lineBatchKey(blend, minPx),
      blend,
      minPx,
      pairs,
      widthMm: pen.widthMm,
      color: pen.color,
      opacity: pen.opacity,
      ...(pen.patternSpacingMm ? { patternSpacingMm: pen.patternSpacingMm } : {}),
    })
  }
  const writer: BatchItemWriter = {
    line(points, closed, pen) {
      if (points.length < 2) return
      pushLine(
        pen.dash?.length ? dashSegments(points, closed, pen.dash) : polylinePairs(points, closed),
        pen,
      )
    },
    segments(pairs, pen) {
      if (!pen.dash?.length) {
        pushLine(pairs.slice(0, pairs.length - (pairs.length % 2)), pen)
        return
      }
      const out: Point2[] = []
      for (let i = 0; i + 1 < pairs.length; i += 2)
        out.push(...dashSegments([pairs[i], pairs[i + 1]], false, pen.dash))
      pushLine(out, pen)
    },
    fill(rings, paint, rule) {
      const kept = rings.filter((ring) => ring.length >= 3).map((ring) => [...ring])
      if (!kept.length) return
      const blend = paint.blend ?? 'normal'
      primitives.push({
        kind: 'fill',
        key: fillBatchKey(blend),
        blend,
        rings: kept,
        color: paint.color,
        opacity: paint.opacity,
        ...(rule === 'nonzero' ? { nonzero: triangulateNonzero(kept) } : {}),
      })
    },
    text(placement) {
      if (options.withoutText) return
      const { layout, at, rotationRad, color } = placement
      const runs: BatchTextRun[] = []
      for (const line of layout.lines) {
        if (!line.text) continue
        const origin = placeOnPage({ x: line.x, y: line.y }, at, rotationRad)
        runs.push({
          text: line.text,
          x: origin.x,
          y: origin.y,
          rotationRad,
          fontSize: line.heightMm ?? layout.heightMm,
          color,
          opacity: placement.opacity ?? 1,
          clipRect: null,
        })
      }
      if (!runs.length) return
      // A stacked fraction's bar, in the text's color (`layoutStackedFraction`).
      for (const rule of layout.rules ?? [])
        pushLine(
          [
            placeOnPage({ x: rule.x1, y: rule.y }, at, rotationRad),
            placeOnPage({ x: rule.x2, y: rule.y }, at, rotationRad),
          ],
          { widthMm: rule.thicknessMm, color, opacity: placement.opacity ?? 1 },
        )
      // A plain markup's label in its font's family; laid out in Inter while that family loads, so
      // not cached until it has.
      if (layout.pendingFamily) settled = false
      const faceKey = textFaceKey(layout.family ?? 'inter', layout.face)
      primitives.push({
        kind: 'text',
        key: textBatchKey(faceKey),
        faceKey,
        runs,
        corners: boxCorners(layout.box).map((p) => placeOnPage(p, at, rotationRad)),
      })
    },
    richText(placement) {
      if (options.withoutText) return
      if (placement.layout.pendingFamilies.length) settled = false
      writeRichText(placement, writer, (faceKey, runs, corners) =>
        primitives.push({ kind: 'text', key: textBatchKey(faceKey), faceKey, runs, corners }),
      )
      if (placement.layout.overflow) {
        const { frame } = placement.layout
        overflow.push({
          at: placeOnPage({ x: frame.maxX, y: frame.minY }, placement.at, placement.rotationRad),
          rotationRad: placement.rotationRad,
          color: placement.overflowColor ?? '#000000',
        })
      }
    },
    outline(points, closed, widthMm) {
      if (points.length >= 2) outline.push({ points, closed, widthMm })
    },
    picture(ring) {
      if (ring.length < 3 || primitives.some((p) => p.kind === 'picture')) return
      primitives.push({ kind: 'picture', key: pictureBatchKey(id), ring: [...ring] })
    },
  }
  draw(writer)
  return { id, primitives, outline, overflow, settled }
}

const boxCorners = (box: TextBox): Point2[] => [
  { x: box.minX, y: box.minY },
  { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY },
  { x: box.minX, y: box.maxY },
]

/** Segments of a circle approximating a list bullet. */
const BULLET_SEGMENTS = 16

function bulletRing(center: Point2, radius: number, square: boolean): Point2[] {
  if (square)
    return boxCorners({
      minX: center.x - radius,
      minY: center.y - radius,
      maxX: center.x + radius,
      maxY: center.y + radius,
    })
  const ring: Point2[] = []
  for (let i = 0; i < BULLET_SEGMENTS; i++) {
    const a = (i / BULLET_SEGMENTS) * Math.PI * 2
    ring.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) })
  }
  return ring
}

/**
 * A rich text layout as primitives: highlights (fills, written first so they draw below the text
 * at the item's level), bullets, underlines and strikethroughs (lines and fills), then one text
 * primitive per face holding its glyph runs. A Fixed box (`layout.clip`) drops what lies wholly
 * outside its clip rectangle, cuts highlights and rules to it and clips each glyph run with
 * troika's `clipRect`.
 */
function writeRichText(
  placement: BatchRichTextPlacement,
  out: BatchItemWriter,
  pushText: (faceKey: TextFaceKey, runs: BatchTextRun[], corners: Point2[]) => void,
) {
  const { layout, at, rotationRad } = placement
  const opacity = placement.opacity ?? 1
  const clip = layout.clip
  const toPage = (p: Point2) => placeOnPage(p, at, rotationRad)
  const ringOnPage = (box: TextBox) => boxCorners(box).map(toPage)
  const cut = (box: TextBox): TextBox | null => {
    if (!clip) return box
    const minX = Math.max(box.minX, clip.minX)
    const maxX = Math.min(box.maxX, clip.maxX)
    const minY = Math.max(box.minY, clip.minY)
    const maxY = Math.min(box.maxY, clip.maxY)
    return maxX > minX && maxY > minY ? { minX, minY, maxX, maxY } : null
  }
  const inside = (y: number) => !clip || (y >= clip.minY - 1e-9 && y <= clip.maxY + 1e-9)

  // Highlights by color, in order of first appearance.
  const highlights = new Map<string, Point2[][]>()
  const fills = new Map<string, Point2[][]>()
  const rules = new Map<string, { pairs: Point2[]; widthMm: number; color: string }>()
  const circles: { ring: Point2[]; penMm: number; color: string }[] = []
  for (const deco of layout.decorations) {
    if (deco.kind === 'highlight') {
      const box = cut(deco.box)
      if (box) highlights.set(deco.color, [...(highlights.get(deco.color) ?? []), ringOnPage(box)])
    } else if (deco.kind === 'bullet') {
      if (!inside(deco.center.y)) continue
      if (deco.shape === 'circle') {
        const radius = Math.max((deco.sizeMm - deco.penMm) / 2, 0)
        circles.push({
          ring: bulletRing(deco.center, radius, false).map(toPage),
          penMm: deco.penMm,
          color: deco.color,
        })
      } else {
        const ring = bulletRing(deco.center, deco.sizeMm / 2, deco.shape === 'square').map(toPage)
        fills.set(deco.color, [...(fills.get(deco.color) ?? []), ring])
      }
    } else {
      if (!inside(deco.y)) continue
      const x1 = clip ? Math.max(deco.x1, clip.minX) : deco.x1
      const x2 = clip ? Math.min(deco.x2, clip.maxX) : deco.x2
      if (!(x2 > x1)) continue
      const key = `${deco.color}|${deco.thicknessMm}`
      let rule = rules.get(key)
      if (!rule) {
        rule = { pairs: [], widthMm: deco.thicknessMm, color: deco.color }
        rules.set(key, rule)
      }
      rule.pairs.push(toPage({ x: x1, y: deco.y }), toPage({ x: x2, y: deco.y }))
    }
  }
  for (const [color, rings] of highlights) out.fill(rings, { color, opacity })
  for (const [color, rings] of fills) out.fill(rings, { color, opacity })
  for (const circle of circles)
    out.line(circle.ring, true, { widthMm: circle.penMm, color: circle.color, opacity })
  for (const rule of rules.values())
    out.segments(rule.pairs, { widthMm: rule.widthMm, color: rule.color, opacity })

  // Glyph runs by face, in order of first appearance, with the extent of each face's runs.
  for (const [faceKey, face] of richTextFaceRuns(layout, toPage, rotationRad, opacity))
    pushText(faceKey, face.runs, ringOnPage(face.extent))
}

// --- Batches ---------------------------------------------------------------------------------

interface BatchBase {
  key: BatchKey
  level: number
  rank: number
  /** Offset from the layer's first render order: `level × BATCH_RANKS_PER_LEVEL + rank`. */
  order: number
  /** Ids of the items with a primitive in this batch, in order. */
  itemIds: string[]
}

/** Screen-space wide lines: one instance per segment. */
export interface LineBatch extends BatchBase {
  kind: 'line'
  blend: BatchBlend
  minPx: number
  /** Added to every drawn width, CSS px (halos); absent: 0. */
  extraPx?: number
  /** `x0, y0, 0, x1, y1, 0` per segment (three's `LineSegmentsGeometry.setPositions`). */
  positions: Float32Array
  /** Linear `r, g, b, r, g, b` per segment (`setColors`). */
  colors: Float32Array
  /** `widthMm, opacity` per segment. */
  widths: Float32Array
  /** A fill pattern's spacing per segment, page mm; 0 for ordinary lines. */
  spacings: Float32Array
}

/** Triangles with a color and alpha per vertex. */
export interface FillBatch extends BatchBase {
  kind: 'fill'
  blend: BatchBlend
  /** `x, y, 0` per vertex. */
  positions: Float32Array
  /** Linear `r, g, b, a` per vertex. */
  colors: Float32Array
  index: Uint32Array
}

/** One SDF block of a text batch; its key is `itemId:primitive:run`. */
export type BatchTextLine = TextBatchLine

export interface TextBatch extends BatchBase {
  kind: 'text'
  /** The family face whose font file the batch draws with. */
  faceKey: TextFaceKey
  lines: BatchTextLine[]
}

export type PageBatch = LineBatch | FillBatch | TextBatch

export interface PageBatchItemInfo {
  /** Render order offset of its halo: under its lowest level. */
  haloOrder: number
  outline: readonly BatchOutlinePath[]
}

export interface PageBatches {
  /** In draw order (ascending `order`). */
  batches: PageBatch[]
  items: Map<string, PageBatchItemInfo>
  /** Render order offset of each item's picture (`level × BATCH_RANKS_PER_LEVEL + 0.5`). */
  pictures: Map<string, number>
  levelCount: number
  /** Overflow markers of Fixed boxes, drawn over the page's batches. */
  overflow: (BatchOverflowMarker & { itemId: string })[]
}

const linearColors = new Map<string, [number, number, number]>()
const scratchColor = new Color()
/** A CSS color in the renderer's linear working space (as `material.color.set` gives it). */
export function linearRgb(css: string): [number, number, number] {
  let rgb = linearColors.get(css)
  if (!rgb) {
    scratchColor.set(css)
    rgb = [scratchColor.r, scratchColor.g, scratchColor.b]
    linearColors.set(css, rgb)
  }
  return rgb
}

interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function primitiveBoxes(primitive: BatchPrimitive): Box[] {
  switch (primitive.kind) {
    case 'line': {
      const m = primitive.widthMm / 2 + MARKUP_BATCH.lineMarginMm
      const out: Box[] = []
      const { pairs } = primitive
      for (let i = 0; i + 1 < pairs.length; i += 2) {
        const a = pairs[i]
        const b = pairs[i + 1]
        out.push({
          minX: Math.min(a.x, b.x) - m,
          minY: Math.min(a.y, b.y) - m,
          maxX: Math.max(a.x, b.x) + m,
          maxY: Math.max(a.y, b.y) + m,
        })
      }
      return out
    }
    case 'fill':
      return primitive.rings.map((ring) => pointsBox(ring, 0))
    case 'picture':
      return [pointsBox(primitive.ring, 0)]
    case 'text':
      return [pointsBox(primitive.corners, 0)]
  }
}

function pointsBox(points: readonly Point2[], margin: number): Box {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { minX: minX - margin, minY: minY - margin, maxX: maxX + margin, maxY: maxY + margin }
}

const placeOnPage = (p: Point2, at: Point2, rotationRad: number): Point2 => {
  const c = Math.cos(rotationRad)
  const s = Math.sin(rotationRad)
  return { x: at.x + c * p.x - s * p.y, y: at.y + s * p.x + c * p.y }
}

/** Bound both temporary coverage and the page-wide index, regardless of geometry extent. */
const MAX_PRIMITIVE_CELLS = 65_536
const MAX_PAGE_CELLS = 262_144

/**
 * Packed overlap cells, or null for conservative overlap with the whole page. Preflight every
 * box before enumerating: even individually bounded boxes can exhaust a Set when combined.
 */
function coveredCells(boxes: readonly Box[]): Set<number> | null {
  const size = MARKUP_BATCH.cellMm
  const ranges: Box[] = []
  let count = 0
  for (const box of boxes) {
    if (![box.minX, box.minY, box.maxX, box.maxY].every(Number.isFinite)) return null
    if (!(box.maxX >= box.minX && box.maxY >= box.minY)) continue
    const minX = Math.floor(box.minX / size)
    const maxX = Math.floor(box.maxX / size)
    const minY = Math.floor(box.minY / size)
    const maxY = Math.floor(box.maxY / size)
    // Outside the packed coordinate range, keys can alias or increments can stop advancing.
    if (minX < -32768 || maxX > 32767 || minY < -32768 || maxY > 32767) return null
    count += (maxX - minX + 1) * (maxY - minY + 1)
    if (count > MAX_PRIMITIVE_CELLS) return null
    ranges.push({ minX, minY, maxX, maxY })
  }
  const cells = new Set<number>()
  for (const box of ranges) {
    for (let x = box.minX; x <= box.maxX; x++)
      for (let y = box.minY; y <= box.maxY; y++) cells.add((x + 32768) * 65536 + (y + 32768))
  }
  return cells
}

/**
 * The level of every primitive of `items` (in draw order), as `levels[item][primitive]`. Exported
 * for tests; `buildPageBatches` uses it.
 */
export function assignBatchLevels(items: readonly BatchItem[]): number[][] {
  // Per cell: the highest level of each class drawn there so far.
  const grid = new Map<number, Map<BatchKey, number>>()
  // Oversized primitives overlap everything; later primitives must also respect their order.
  const globalDrawn = new Map<BatchKey, number>()
  const allDrawn = new Map<BatchKey, number>()
  const recordLevel = (drawn: Map<BatchKey, number>, key: BatchKey, level: number) => {
    if ((drawn.get(key) ?? -1) < level) drawn.set(key, level)
  }
  const record = (key: BatchKey, cells: Set<number> | null, level: number) => {
    recordLevel(allDrawn, key, level)
    if (cells === null) {
      recordLevel(globalDrawn, key, level)
      return
    }
    for (const cell of cells) {
      let drawn = grid.get(cell)
      if (!drawn) {
        drawn = new Map()
        grid.set(cell, drawn)
      }
      recordLevel(drawn, key, level)
    }
  }
  return items.map((item) => {
    // Consecutive text primitives of one item (rich text faces side by side, never over each
    // other) are recorded together after the last of them, so one face does not lift another.
    let pending: { key: BatchKey; cells: Set<number> | null; level: number }[] = []
    const flush = () => {
      for (const entry of pending) record(entry.key, entry.cells, entry.level)
      pending = []
    }
    const levels = item.primitives.map((primitive) => {
      if (primitive.kind !== 'text' || pending.some((entry) => entry.key === primitive.key)) flush()
      const rank = batchKeyRank(primitive.key)
      let cells = coveredCells(primitiveBoxes(primitive))
      // Include deferred text coverage when budgeting, before it is inserted by flush().
      const pendingCells = pending.reduce((sum, entry) => sum + (entry.cells?.size ?? 0), 0)
      if (cells && grid.size + pendingCells + cells.size > MAX_PAGE_CELLS) cells = null
      let level = 0
      const consider = (drawn: Map<BatchKey, number>) => {
        for (const [key, at] of drawn) {
          const needed = key === primitive.key ? at : batchKeyRank(key) >= rank ? at + 1 : at
          if (needed > level) level = needed
        }
      }
      consider(cells === null ? allDrawn : globalDrawn)
      if (cells) {
        for (const cell of cells) {
          const drawn = grid.get(cell)
          if (drawn) consider(drawn)
        }
      }
      if (primitive.kind === 'text') pending.push({ key: primitive.key, cells, level })
      else record(primitive.key, cells, level)
      return level
    })
    flush()
    return levels
  })
}

interface LineAccumulator {
  positions: number[]
  colors: number[]
  widths: number[]
  spacings: number[]
}
interface FillAccumulator {
  positions: number[]
  colors: number[]
  index: number[]
}

/** The batches of one page's items, `items` in draw order (earliest first). */
export function buildPageBatches(items: readonly BatchItem[]): PageBatches {
  const levels = assignBatchLevels(items)
  const byBatch = new Map<
    string,
    { batch: PageBatch; acc: LineAccumulator | FillAccumulator | null }
  >()
  const infos = new Map<string, PageBatchItemInfo>()
  const overflow: PageBatches['overflow'] = []
  const pictures = new Map<string, number>()
  let levelCount = 0
  items.forEach((item, itemIndex) => {
    for (const marker of item.overflow) overflow.push({ ...marker, itemId: item.id })
    let lowest = Number.POSITIVE_INFINITY
    item.primitives.forEach((primitive, primitiveIndex) => {
      const level = levels[itemIndex][primitiveIndex]
      lowest = Math.min(lowest, level)
      levelCount = Math.max(levelCount, level + 1)
      if (primitive.kind === 'picture') {
        pictures.set(item.id, level * BATCH_RANKS_PER_LEVEL + BATCH_RANK.picture)
        return
      }
      const id = `${level}|${primitive.key}`
      let entry = byBatch.get(id)
      if (!entry) {
        const rank = batchKeyRank(primitive.key)
        const base = {
          key: primitive.key,
          level,
          rank,
          order: level * BATCH_RANKS_PER_LEVEL + rank,
          itemIds: [] as string[],
        }
        entry =
          primitive.kind === 'line'
            ? {
                batch: {
                  ...base,
                  kind: 'line',
                  blend: primitive.blend,
                  minPx: primitive.minPx,
                  positions: new Float32Array(0),
                  colors: new Float32Array(0),
                  widths: new Float32Array(0),
                  spacings: new Float32Array(0),
                },
                acc: { positions: [], colors: [], widths: [], spacings: [] },
              }
            : primitive.kind === 'fill'
              ? {
                  batch: {
                    ...base,
                    kind: 'fill',
                    blend: primitive.blend,
                    positions: new Float32Array(0),
                    colors: new Float32Array(0),
                    index: new Uint32Array(0),
                  },
                  acc: { positions: [], colors: [], index: [] },
                }
              : {
                  batch: { ...base, kind: 'text', faceKey: primitive.faceKey, lines: [] },
                  acc: null,
                }
        byBatch.set(id, entry)
      }
      const { batch } = entry
      if (batch.itemIds[batch.itemIds.length - 1] !== item.id) batch.itemIds.push(item.id)
      if (primitive.kind === 'line') appendLine(entry.acc as LineAccumulator, primitive)
      else if (primitive.kind === 'fill') appendFill(entry.acc as FillAccumulator, primitive)
      else appendText(batch as TextBatch, item.id, primitiveIndex, primitive.runs)
    })
    infos.set(item.id, {
      haloOrder: (Number.isFinite(lowest) ? lowest : 0) * BATCH_RANKS_PER_LEVEL + BATCH_RANK.halo,
      outline: item.outline,
    })
  })
  const batches = [...byBatch.values()].map(({ batch, acc }) => {
    if (batch.kind === 'line') {
      const a = acc as LineAccumulator
      batch.positions = new Float32Array(a.positions)
      batch.colors = new Float32Array(a.colors)
      batch.widths = new Float32Array(a.widths)
      batch.spacings = new Float32Array(a.spacings)
    } else if (batch.kind === 'fill') {
      const a = acc as FillAccumulator
      batch.positions = new Float32Array(a.positions)
      batch.colors = new Float32Array(a.colors)
      batch.index = new Uint32Array(a.index)
    }
    return batch
  })
  batches.sort((a, b) => a.order - b.order || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return { batches, items: infos, pictures, levelCount, overflow }
}

function appendLine(acc: LineAccumulator, primitive: Extract<BatchPrimitive, { kind: 'line' }>) {
  const [r, g, b] = linearRgb(primitive.color)
  const { pairs } = primitive
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const p = pairs[i]
    const q = pairs[i + 1]
    acc.positions.push(p.x, p.y, 0, q.x, q.y, 0)
    acc.colors.push(r, g, b, r, g, b)
    acc.widths.push(primitive.widthMm, primitive.opacity)
    acc.spacings.push(primitive.patternSpacingMm ?? 0)
  }
}

function appendFill(acc: FillAccumulator, primitive: Extract<BatchPrimitive, { kind: 'fill' }>) {
  const [r, g, b] = linearRgb(primitive.color)
  if (primitive.nonzero) {
    const first = acc.positions.length / 3
    for (const p of primitive.nonzero.points) {
      acc.positions.push(p.x, p.y, 0)
      acc.colors.push(r, g, b, primitive.opacity)
    }
    for (const i of primitive.nonzero.index) acc.index.push(first + i)
    return
  }
  for (const source of primitive.rings) {
    // Counterclockwise (front-facing), as `ShapeGeometry` orders a shape.
    const contour = source.map((p) => new Vector2(p.x, p.y))
    if (ShapeUtils.isClockWise(contour)) contour.reverse()
    const first = acc.positions.length / 3
    for (const p of contour) {
      acc.positions.push(p.x, p.y, 0)
      acc.colors.push(r, g, b, primitive.opacity)
    }
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, []))
      acc.index.push(first + i, first + j, first + k)
  }
}

function appendText(
  batch: TextBatch,
  itemId: string,
  primitiveIndex: number,
  runs: readonly BatchTextRun[],
) {
  runs.forEach((run, index) => {
    batch.lines.push({ ...run, itemId, key: `${itemId}:${primitiveIndex}:${index}` })
  })
}

// --- Halos -----------------------------------------------------------------------------------

/** One halo request: the item and how its outline draws. */
export interface BatchHalo {
  itemId: string
  color: string
  opacity: number
}

/**
 * The halo lines of `halos` (hover and selection, decision 15): every outline path of each item
 * at its pen width + `extraPx`, one line batch per halo order so each halo draws just under its
 * item. Items without batches on this page are skipped.
 */
export function haloBatches(
  page: PageBatches,
  halos: readonly BatchHalo[],
  options: { extraPx: number; minPx: number },
): LineBatch[] {
  const byOrder = new Map<number, { itemIds: string[]; acc: LineAccumulator }>()
  for (const halo of halos) {
    const info = page.items.get(halo.itemId)
    if (!info?.outline.length) continue
    let entry = byOrder.get(info.haloOrder)
    if (!entry) {
      entry = { itemIds: [], acc: { positions: [], colors: [], widths: [], spacings: [] } }
      byOrder.set(info.haloOrder, entry)
    }
    entry.itemIds.push(halo.itemId)
    for (const path of info.outline)
      appendLine(entry.acc, {
        kind: 'line',
        key: '',
        blend: 'normal',
        minPx: options.minPx,
        pairs: polylinePairs(path.points, path.closed),
        widthMm: path.widthMm,
        color: halo.color,
        opacity: halo.opacity,
      })
  }
  return [...byOrder]
    .sort(([a], [b]) => a - b)
    .map(([order, { itemIds, acc }]) => ({
      kind: 'line',
      key: `halo|${order}`,
      level: Math.floor(order / BATCH_RANKS_PER_LEVEL),
      rank: BATCH_RANK.halo,
      order,
      itemIds,
      blend: 'normal',
      minPx: options.minPx,
      extraPx: options.extraPx,
      positions: new Float32Array(acc.positions),
      colors: new Float32Array(acc.colors),
      widths: new Float32Array(acc.widths),
      spacings: new Float32Array(acc.spacings),
    }))
}

// --- Per-page cache --------------------------------------------------------------------------

/**
 * The batches of each page, rebuilt only when that page's items change (compared by identity and
 * order): a changed markup rebuilds its own page and leaves the others' batches (and their GPU
 * buffers) as they were.
 */
export class PageBatchCache {
  private readonly pages = new Map<string, { items: readonly BatchItem[]; batches: PageBatches }>()

  get(pageId: string, items: readonly BatchItem[]): PageBatches {
    const kept = this.pages.get(pageId)
    if (kept && sameItems(kept.items, items)) return kept.batches
    const batches = buildPageBatches(items)
    this.pages.set(pageId, { items, batches })
    return batches
  }

  /** Forgets pages no longer shown. */
  retain(pageIds: ReadonlySet<string>): void {
    for (const id of this.pages.keys()) if (!pageIds.has(id)) this.pages.delete(id)
  }
}

export function sameItems(a: readonly BatchItem[], b: readonly BatchItem[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
