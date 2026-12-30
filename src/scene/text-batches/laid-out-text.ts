/**
 * Layouts of text already drawn once, kept so the same text appears at once wherever it is drawn
 * next. troika lays text out in a worker: a new block draws nothing for a frame or more, so text
 * that changes hands (from a merged batch to a dragged item's own node and back, a kept view shown
 * again) would blink. Its glyphs only depend on the text, the font and, linearly, the size, so a
 * block that asks for a text laid out before takes that layout without the worker.
 *
 * For blocks laid out by us alone (`AnnotationText`, `FaceTextBatch`): one line, no wrapping, the
 * left end of the baseline at the origin and no other layout setting.
 */
import type { Text } from 'troika-three-text'

type Bounds = ArrayLike<number>

/** The part of troika's `TextRenderInfo` that lies in the text's own units, and what names it. */
interface Layout {
  parameters: { text: string; fontSize: number }
  glyphBounds: Float32Array
  glyphAtlasIndices: Bounds
  blockBounds: Bounds
  chunkedBounds: readonly { start: number; end: number; rect: Bounds }[] | null
  glyphColors: Uint8Array | null
}

/** The private part of a troika `Text` a finished layout is written to (`Text.sync`). */
interface LayoutTarget {
  _needsSync: boolean
  _isSyncing?: boolean
  _textRenderInfo?: Layout
  geometry: {
    updateGlyphs(
      glyphBounds: Bounds,
      glyphAtlasIndices: Bounds,
      blockBounds: Bounds,
      chunkedBounds: Layout['chunkedBounds'],
      glyphColors: Uint8Array | null,
    ): void
  }
}

const target = (block: Text) => block as unknown as LayoutTarget
const keyOf = (block: Text) => `${block.font}|${block.text}`

/** The most layouts kept: far more than the different texts of a plan. */
const KEPT_LAYOUTS = 4000
/** Layouts by font and text, the least recently used first. */
const layouts = new Map<string, Layout>()

/** `layout` at `fontSize`, in arrays of its own: troika writes later layouts into a block's. */
function sized(layout: Layout, fontSize: number): Layout {
  const by = fontSize / layout.parameters.fontSize
  const scaled = (bounds: Bounds) => Array.from(bounds, (value) => value * by)
  return {
    ...layout,
    parameters: { ...layout.parameters, fontSize },
    glyphBounds: layout.glyphBounds.map((value) => value * by),
    glyphAtlasIndices: (layout.glyphAtlasIndices as Float32Array).slice(),
    blockBounds: scaled(layout.blockBounds),
    chunkedBounds:
      layout.chunkedBounds?.map((chunk) => ({ ...chunk, rect: scaled(chunk.rect) })) ?? null,
  }
}

function remember(block: Text) {
  const { _needsSync, _isSyncing, _textRenderInfo: layout } = target(block)
  // A block changed since holds a layout of other text than it names.
  if (_needsSync || _isSyncing || !layout || !(layout.parameters.fontSize > 0)) return
  const key = keyOf(block)
  const known = layouts.get(key)
  layouts.delete(key)
  layouts.set(key, known ?? sized(layout, layout.parameters.fontSize))
  if (layouts.size > KEPT_LAYOUTS) layouts.delete(layouts.keys().next().value!)
}

/** Keeps the layouts `block` gets, for the blocks that draw the same text after it. */
export function keepTextLayouts(block: Text): void {
  block.addEventListener('synccomplete', () => remember(block))
}

/**
 * Gives `block` the kept layout of the text, font and size it asks for, as a finished `sync` does.
 * False: it needs none, waits for one, or its text was not laid out before (call `sync`).
 */
export function takeTextLayout(block: Text): boolean {
  const own = target(block)
  if (!own._needsSync || own._isSyncing || !(block.fontSize > 0)) return false
  const kept = layouts.get(keyOf(block))
  if (!kept) return false
  const layout = sized(kept, block.fontSize)
  own._textRenderInfo = layout
  own.geometry.updateGlyphs(
    layout.glyphBounds,
    layout.glyphAtlasIndices,
    layout.blockBounds,
    layout.chunkedBounds,
    layout.glyphColors,
  )
  own._needsSync = false
  block.dispatchEvent({ type: 'synccomplete' })
  return true
}
