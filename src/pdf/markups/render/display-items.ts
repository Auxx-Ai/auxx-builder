/**
 * The seam between saved colors and drawn ones: batch items as shown on a page in Dim or Dark,
 * ahead of `buildPageBatches`, where colors become vertex data and members. Each item's look comes
 * from `../../appearance/markup-contrast`; its geometry is shared, not copied, and the item it was
 * made from never changes. Original returns its input, so that page pays nothing. Exports draw
 * items directly and never come here; an on-screen thumbnail does (`paintMarkups`, PA10).
 *
 * Cached per item and appearance: items are cached per markup, so a change rebuilds only its own look,
 * and switching appearance back finds what it had.
 */
import type { Point2 } from '../../../geometry/vec2'
import {
  MARKUP_CONTRAST,
  type MarkupColorRole,
  markupDisplayBlend,
  markupDisplayColor,
  markupHighlighterColor,
  markupTextColorOn,
  type MarkupTextSurface,
} from '../../appearance/markup-contrast'
import { boxOfPoints } from '../../drawing/frame'
import type { PageToneMode } from '../../appearance/tone'
import {
  type BatchBlend,
  type BatchItem,
  type BatchPrimitive,
  fillBatchKey,
  lineBatchKey,
} from './batch-model'

type LinePrimitive = Extract<BatchPrimitive, { kind: 'line' }>
type FillPrimitive = Extract<BatchPrimitive, { kind: 'fill' }>
type TextPrimitive = Extract<BatchPrimitive, { kind: 'text' }>

interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface PlacedSurface extends MarkupTextSurface {
  box: Box
}

const centerOf = (box: Box): Point2 => ({
  x: (box.minX + box.maxX) / 2,
  y: (box.minY + box.maxY) / 2,
})

const contains = (box: Box, point: Point2) =>
  point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY

/** The topmost surface under `point`, last drawn first. */
function surfaceAt(surfaces: readonly PlacedSurface[], point: Point2): PlacedSurface | null {
  for (let i = surfaces.length - 1; i >= 0; i--)
    if (contains(surfaces[i].box, point)) return surfaces[i]
  return null
}

function displayItem(item: BatchItem, mode: PageToneMode): BatchItem {
  // A fill in a color the item also draws with is ink (an end mark, a bullet, a symbol); a fill of
  // several rings is a glyph. Any other fill is a surface.
  const inks = new Set<string>()
  for (const primitive of item.primitives) {
    if (primitive.kind === 'line' && primitive.blend === 'normal') inks.add(primitive.color)
    if (primitive.kind === 'text') for (const run of primitive.runs) inks.add(run.color)
  }
  const roleOf = (fill: FillPrimitive): MarkupColorRole =>
    fill.nonzero || inks.has(fill.color) ? 'ink' : 'surface'
  // What the item's own text sits on, in draw order.
  const surfaces: PlacedSurface[] = []
  for (const primitive of item.primitives) {
    if (primitive.kind !== 'fill' || primitive.blend !== 'normal') continue
    if (primitive.opacity < MARKUP_CONTRAST.surfaceOpacity) continue
    const box = boxOfPoints(primitive.rings.flat())
    if (box)
      surfaces.push({
        box,
        color: primitive.color,
        opacity: primitive.opacity,
        role: roleOf(primitive),
      })
  }
  // Rules under text take the text's color: the same saved color on the same surface.
  const textColors = new Map<string, string>()
  const onSurface = (color: string, surface: PlacedSurface | null) => {
    const shown = markupTextColorOn(color, surface, mode)
    if (surface) textColors.set(`${color}|${surfaces.indexOf(surface)}`, shown)
    return shown
  }
  const texts = new Map<TextPrimitive, BatchPrimitive>()
  for (const primitive of item.primitives) {
    if (primitive.kind !== 'text') continue
    const box = boxOfPoints(primitive.corners)
    const surface = box ? surfaceAt(surfaces, centerOf(box)) : null
    texts.set(primitive, {
      ...primitive,
      runs: primitive.runs.map((run) => {
        const color = onSurface(run.color, surface)
        return color === run.color ? run : { ...run, color }
      }),
    })
  }
  const displayLine = (line: LinePrimitive): LinePrimitive => {
    if (line.blend === 'multiply') {
      const blend = markupDisplayBlend<BatchBlend>(line.blend, mode) as BatchBlend
      return {
        ...line,
        blend,
        key: lineBatchKey(blend, line.minPx),
        color: markupHighlighterColor(line.color, line.opacity, mode),
      }
    }
    const box = textColors.size ? boxOfPoints(line.pairs) : null
    const surface = box ? surfaceAt(surfaces, centerOf(box)) : null
    const pair = surface && textColors.get(`${line.color}|${surfaces.indexOf(surface)}`)
    return { ...line, color: pair ?? markupDisplayColor(line.color, mode) }
  }
  const displayFill = (fill: FillPrimitive): FillPrimitive => {
    if (fill.blend === 'multiply') {
      const blend = markupDisplayBlend<BatchBlend>(fill.blend, mode) as BatchBlend
      return {
        ...fill,
        blend,
        key: fillBatchKey(blend),
        color: markupHighlighterColor(fill.color, fill.opacity, mode),
      }
    }
    return { ...fill, color: markupDisplayColor(fill.color, mode, roleOf(fill)) }
  }
  return {
    ...item,
    primitives: item.primitives.map((primitive) => {
      if (primitive.kind === 'line') return displayLine(primitive)
      if (primitive.kind === 'fill') return displayFill(primitive)
      if (primitive.kind === 'text') return texts.get(primitive) as BatchPrimitive
      return primitive
    }),
    overflow: item.overflow.map((marker) => ({
      ...marker,
      color: markupDisplayColor(marker.color, mode),
    })),
  }
}

const cached: Record<'dim' | 'dark', WeakMap<BatchItem, BatchItem>> = {
  dim: new WeakMap(),
  dark: new WeakMap(),
}

/** `items` as shown on a page in `mode`; Original returns `items` itself. */
export function displayBatchItems(
  items: readonly BatchItem[],
  mode: PageToneMode,
): readonly BatchItem[] {
  if (mode === 'original') return items
  const memo = cached[mode]
  return items.map((item) => {
    let shown = memo.get(item)
    if (!shown) {
      shown = displayItem(item, mode)
      memo.set(item, shown)
    }
    return shown
  })
}
