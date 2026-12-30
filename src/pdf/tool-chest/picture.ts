/**
 * Tool pictures (item views IV-2: drawn pictures only): a tool's markups painted with Canvas 2D
 * (`paintPrimitive`, the page thumbnails' painter) into a box of the tile's size, fitted with
 * padding and no page under them:
 *
 * - lines never thinner than `TOOL_PICTURE.minLinePx` on screen, so hairlines stay visible;
 * - text smaller than `TOOL_PICTURE.textBarBelowPx` on screen drawn as grey bars;
 * - stamps and images from their stored files when the caller can read them (`assetBytes`), else
 *   the thumbnails' grey placeholder;
 * - measurements as a sample of their style (no value, which needs a page scale): a line in their
 *   color and pattern for lengths and paths, a filled patch for areas, a dot for counts.
 *
 * Pictures are kept in memory by a hash of the tool's markups, the box size and the device pixel
 * ratio (`toolPictureKey`), so a picture is drawn again only when its tool changes.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import type { Point2 } from '../../geometry/vec2'
import { markupExtent } from '../commands/markups'
import { flattenBulged } from '../edit/convert'
import { boxCorners } from '../markups/geometry/box'
import { markupDashMm } from '../markups/geometry/dash'
import type { BatchItemWriter, BatchPen } from '../markups/render/batch-model'
import {
  CANVAS_MARKUPS,
  type MarkupCanvasContext,
  paintPrimitive,
} from '../markups/render/canvas-markups'
import { drawMarkupBatch, markupBatchItem } from '../markups/render/markup-batch-drawing'
import { type Affine2, applyAffine, multiplyAffine } from '../../geometry/affine2'
import { markupPicture } from '../markups/render/picture'
import type { PdfMarkup } from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import { useFontMetricsVersion } from '../view/use-font-metrics-version'
import type { PdfChestTool } from './model'

/** Presentation constants of tool pictures. None changes saved data. */
export const TOOL_PICTURE = Object.freeze({
  /** Space kept free around the drawing, CSS px. */
  paddingPx: 4,
  /** The drawing is never enlarged past this, CSS px per page mm (a lone dot stays a dot). */
  maxPxPerMm: 8,
  /** A line is never thinner than this on screen, CSS px. */
  minLinePx: 1,
  /** Text whose size on screen is below this, CSS px, is drawn as grey bars. */
  textBarBelowPx: 5,
  textBarColor: '#a1a1aa',
  /** A bar's length per character, × the font size. */
  textBarCharEm: 0.5,
  /** A bar's height, × the font size. */
  textBarHeightEm: 0.55,
  /** The extent a drawing is fitted by is at least this, page mm (a single point). */
  minExtentMm: 1,
  /** A count's sample dot diameter, page mm. */
  countDotMm: 3,
  /** An area's patch opacity when its type has no fill color (its line color tinted). */
  areaTint: 0.25,
  /** Pictures kept in memory. */
  cacheSize: 400,
})

/** The size of a tile's picture, CSS px. */
export interface ToolPictureBox {
  widthPx: number
  heightPx: number
}

export interface ToolPictureFit {
  /** CSS px per page mm. */
  pxPerMm: number
  /** Page mm → CSS px of the box, origin top-left, Y down. */
  toPx: Affine2
}

/** The tool's markups' extent (page mm), or null when it has none. */
function toolExtent(tool: Pick<PdfChestTool, 'markups'>) {
  if (!tool.markups.length) return null
  const extents = tool.markups.map(markupExtent)
  return {
    minX: Math.min(...extents.map((e) => e.minX)),
    minY: Math.min(...extents.map((e) => e.minY)),
    maxX: Math.max(...extents.map((e) => e.maxX)),
    maxY: Math.max(...extents.map((e) => e.maxY)),
  }
}

/**
 * How a tool's markups fit the box: centered, uniformly scaled to the box less its padding, never
 * past `maxPxPerMm`; page Y up becomes canvas Y down.
 */
export function toolPictureFit(
  tool: Pick<PdfChestTool, 'markups'>,
  box: ToolPictureBox,
): ToolPictureFit {
  const extent = toolExtent(tool) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  const width = Math.max(extent.maxX - extent.minX, TOOL_PICTURE.minExtentMm)
  const height = Math.max(extent.maxY - extent.minY, TOOL_PICTURE.minExtentMm)
  const room = (px: number) => Math.max(px - 2 * TOOL_PICTURE.paddingPx, 1)
  const pxPerMm = Math.min(
    room(box.widthPx) / width,
    room(box.heightPx) / height,
    TOOL_PICTURE.maxPxPerMm,
  )
  const cx = (extent.minX + extent.maxX) / 2
  const cy = (extent.minY + extent.maxY) / 2
  return {
    pxPerMm,
    toPx: [
      pxPerMm,
      0,
      0,
      -pxPerMm,
      box.widthPx / 2 - pxPerMm * cx,
      box.heightPx / 2 + pxPerMm * cy,
    ],
  }
}

// ── Measurement samples ──────────────────────────────────────────────────────────────────────

const circle = (center: Point2, radius: number, from = 0, sweep = 2 * Math.PI, n = 32) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = from + (sweep * i) / n
    return { x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) }
  })

/** A measurement as a sample of its style (no value text): see the module note. */
function drawMeasurementSample(markup: PdfMarkup, out: BatchItemWriter): void {
  const { style } = markup
  const color = style.strokeColor ?? style.fillColor ?? '#000000'
  const pen: BatchPen = {
    widthMm: style.lineWidthMm,
    color,
    opacity: style.opacity,
    dash: markupDashMm(style.linePattern, style.lineWidthMm),
  }
  switch (markup.kind) {
    case 'measure-length':
      out.line([markup.geometry.a, markup.geometry.b], false, pen)
      return
    case 'measure-polylength':
      out.line(flattenBulged(markup.geometry.points, false), false, pen)
      return
    case 'measure-area':
    case 'measure-perimeter': {
      const rings = markup.geometry.loops.map((loop) => flattenBulged(loop, true))
      if (markup.kind === 'measure-area')
        out.fill(
          rings,
          style.fillColor
            ? { color: style.fillColor, opacity: style.fillOpacity }
            : { color, opacity: style.opacity * TOOL_PICTURE.areaTint },
          'nonzero',
        )
      for (const ring of rings) out.line(ring, true, pen)
      return
    }
    case 'measure-count':
      for (const point of markup.geometry.points)
        out.fill([circle(point, TOOL_PICTURE.countDotMm / 2).slice(0, -1)], {
          color,
          opacity: style.opacity,
        })
      return
    case 'measure-angle': {
      const { vertex, a, b } = markup.geometry
      out.line([a, vertex, b], false, pen)
      return
    }
    case 'measure-radius':
    case 'measure-diameter': {
      const { center, radiusMm, angleDeg } = markup.geometry
      const turn = (angleDeg * Math.PI) / 180
      const edge = {
        x: center.x + radiusMm * Math.cos(turn),
        y: center.y + radiusMm * Math.sin(turn),
      }
      const from =
        markup.kind === 'measure-diameter'
          ? { x: 2 * center.x - edge.x, y: 2 * center.y - edge.y }
          : center
      out.line(circle(center, radiusMm), true, { ...pen, dash: null, opacity: style.opacity * 0.4 })
      out.line([from, edge], false, pen)
      return
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg } = markup.geometry
      out.line(
        circle(center, radiusMm, (startDeg * Math.PI) / 180, (sweepDeg * Math.PI) / 180),
        false,
        pen,
      )
      return
    }
  }
}

/** The pictures' drawer: measurements as samples, every other kind as the page draws it. */
function drawToolMarkup(markup: PdfMarkup, out: BatchItemWriter): void {
  if (isMeasurementKind(markup.kind)) drawMeasurementSample(markup, out)
  else drawMarkupBatch(markup, out)
}

// ── Painting ─────────────────────────────────────────────────────────────────────────────────

/** What the picture painter needs of a 2D context (a test passes a recording stand-in). */
export type ToolPictureContext = MarkupCanvasContext &
  Pick<CanvasRenderingContext2D, 'drawImage' | 'transform'>

/** A decoded picture file, with its size in pixels. */
export interface ToolPictureImage {
  image: CanvasImageSource
  width: number
  height: number
}

/** Text runs below the readable size as grey bars along their baselines. */
function paintTextBars(
  ctx: ToolPictureContext,
  runs: readonly { text: string; x: number; y: number; fontSize: number; rotationRad: number }[],
  toPx: Affine2,
) {
  ctx.save()
  ctx.fillStyle = TOOL_PICTURE.textBarColor
  for (const run of runs) {
    const length = Math.max(run.text.trim().length, 1) * run.fontSize * TOOL_PICTURE.textBarCharEm
    const height = run.fontSize * TOOL_PICTURE.textBarHeightEm
    const ux = Math.cos(run.rotationRad)
    const uy = Math.sin(run.rotationRad)
    const corners = [
      { x: run.x, y: run.y },
      { x: run.x + ux * length, y: run.y + uy * length },
      { x: run.x + ux * length - uy * height, y: run.y + uy * length + ux * height },
      { x: run.x - uy * height, y: run.y + ux * height },
    ].map((p) => applyAffine(toPx, p))
    ctx.beginPath()
    corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
}

/** A picture file drawn over its markup's box (top-left of the file on the box's top-left). */
function paintPictureFile(
  ctx: ToolPictureContext,
  markup: PdfMarkup,
  picture: ToolPictureImage,
  toPx: Affine2,
) {
  if (markup.kind !== 'image' && markup.kind !== 'stamp') return
  const [bottomLeft, , topRight, topLeft] = boxCorners(markup.geometry.box).map((p) =>
    applyAffine(toPx, p),
  )
  const { width, height } = picture
  if (!(width > 0 && height > 0)) return
  ctx.save()
  ctx.globalAlpha = markup.style.opacity
  ctx.transform(
    (topRight.x - topLeft.x) / width,
    (topRight.y - topLeft.y) / width,
    (bottomLeft.x - topLeft.x) / height,
    (bottomLeft.y - topLeft.y) / height,
    topLeft.x,
    topLeft.y,
  )
  ctx.drawImage(picture.image, 0, 0)
  ctx.restore()
}

/**
 * Paints `tool` into `ctx` for a box of `box` CSS px at device pixel ratio `dpr` (the canvas is
 * `box × dpr` pixels). `pictures`: decoded stamp and image files by asset id; one missing paints
 * the grey placeholder.
 */
export function paintToolPicture(
  ctx: ToolPictureContext,
  tool: Pick<PdfChestTool, 'markups'>,
  box: ToolPictureBox,
  dpr = 1,
  pictures: ReadonlyMap<string, ToolPictureImage> = new Map(),
): void {
  const fit = toolPictureFit(tool, box)
  const toPx = multiplyAffine([dpr, 0, 0, dpr, 0, 0], fit.toPx)
  const pxPerMm = fit.pxPerMm * dpr
  const minLinePx = Math.max(TOOL_PICTURE.minLinePx * dpr, CANVAS_MARKUPS.minLinePx)
  const textBarBelow = TOOL_PICTURE.textBarBelowPx * dpr
  for (const markup of tool.markups) {
    const file = markupPicture(markup)
    const picture = file ? pictures.get(file.assetId) : undefined
    for (const primitive of markupBatchItem(markup, drawToolMarkup).primitives) {
      if (primitive.kind === 'picture' && picture) {
        paintPictureFile(ctx, markup, picture, toPx)
        continue
      }
      if (primitive.kind === 'text') {
        const small = primitive.runs.filter((run) => run.fontSize * pxPerMm < textBarBelow)
        if (small.length) paintTextBars(ctx, small, toPx)
        if (small.length === primitive.runs.length) continue
        const readable = primitive.runs.filter((run) => !small.includes(run))
        paintPrimitive(ctx, { ...primitive, runs: readable }, toPx, pxPerMm, minLinePx)
        continue
      }
      paintPrimitive(ctx, primitive, toPx, pxPerMm, minLinePx)
    }
  }
}

// ── Cache and hook ───────────────────────────────────────────────────────────────────────────

/** FNV-1a, 32 bits, as 8 hex digits. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** The cache key of a tool's picture: its markups' content, the box and the pixel ratio. */
export function toolPictureKey(
  tool: Pick<PdfChestTool, 'markups'>,
  box: ToolPictureBox,
  dpr = 1,
): string {
  const content = JSON.stringify(tool.markups)
  return `${hash(content)}:${content.length}:${box.widthPx}x${box.heightPx}@${dpr}`
}

const pictureCache = new Map<string, string>()

function remember(key: string, url: string) {
  pictureCache.delete(key)
  pictureCache.set(key, url)
  while (pictureCache.size > TOOL_PICTURE.cacheSize) {
    const oldest = pictureCache.keys().next().value
    if (oldest === undefined) break
    pictureCache.delete(oldest)
  }
}

/** Decodes the raster stamp and image files a tool names (a PDF stamp keeps its placeholder). */
async function loadPictures(
  tool: Pick<PdfChestTool, 'markups'>,
  assetBytes: (assetId: string) => Promise<Uint8Array | null>,
): Promise<Map<string, ToolPictureImage>> {
  const pictures = new Map<string, ToolPictureImage>()
  if (typeof createImageBitmap !== 'function') return pictures
  for (const markup of tool.markups) {
    const file = markupPicture(markup)
    if (!file || pictures.has(file.assetId) || !file.mediaType.startsWith('image/')) continue
    try {
      const bytes = await assetBytes(file.assetId)
      if (!bytes) continue
      const bitmap = await createImageBitmap(
        new Blob([bytes.slice().buffer as ArrayBuffer], { type: file.mediaType }),
      )
      pictures.set(file.assetId, { image: bitmap, width: bitmap.width, height: bitmap.height })
    } catch {
      // Unreadable: the placeholder.
    }
  }
  return pictures
}

/** The picture of `tool` as a PNG data URL (painted now; no cache). Null without a canvas. */
export async function renderToolPicture(
  tool: Pick<PdfChestTool, 'markups'>,
  box: ToolPictureBox,
  options: { dpr?: number; assetBytes?: (assetId: string) => Promise<Uint8Array | null> } = {},
): Promise<string | null> {
  if (typeof document === 'undefined') return null
  const dpr = options.dpr ?? 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(box.widthPx * dpr))
  canvas.height = Math.max(1, Math.round(box.heightPx * dpr))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const pictures = options.assetBytes
    ? await loadPictures(tool, options.assetBytes)
    : new Map<string, ToolPictureImage>()
  paintToolPicture(ctx, tool, box, dpr, pictures)
  for (const picture of pictures.values())
    if ('close' in picture.image) (picture.image as ImageBitmap).close()
  return canvas.toDataURL('image/png')
}

/**
 * The picture of `tool` for a tile: a PNG data URL for an `<img>`, or null while it is drawn.
 * Cached in memory by `toolPictureKey`; `assetBytes` (the session's) reads stamp and image files,
 * else they show the grey placeholder. `dpr` defaults to the screen's (the window the tile renders
 * in).
 */
export function useToolPicture(
  tool: Pick<PdfChestTool, 'markups'>,
  box: ToolPictureBox,
  options: { dpr?: number; assetBytes?: (assetId: string) => Promise<Uint8Array | null> } = {},
): string | null {
  const tile = useTileWindow()
  const dpr = options.dpr ?? (typeof window !== 'undefined' ? tile.window.devicePixelRatio || 1 : 1)
  const metrics = useFontMetricsVersion()
  const key = useMemo(() => toolPictureKey(tool, box, dpr), [tool, box.widthPx, box.heightPx, dpr])
  const [drawn, setDrawn] = useState<{ key: string; url: string } | null>(null)
  const { assetBytes } = options
  // `metrics`: text that waited for its family's metrics is drawn again.
  useEffect(() => {
    const cached = metrics === 0 ? pictureCache.get(key) : undefined
    if (cached) {
      setDrawn({ key, url: cached })
      return
    }
    let live = true
    void renderToolPicture(tool, box, { dpr, ...(assetBytes ? { assetBytes } : {}) }).then(
      (url) => {
        if (!url) return
        remember(key, url)
        if (live) setDrawn({ key, url })
      },
    )
    return () => {
      live = false
    }
  }, [key, metrics, assetBytes])
  return drawn?.key === key ? drawn.url : (pictureCache.get(key) ?? null)
}
