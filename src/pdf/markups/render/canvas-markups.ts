/**
 * A page's markups painted with Canvas 2D (the left panel's page thumbnails): the same batch items
 * the page view draws (`markupBatchItem`, so measurements, rich text and dashes look the same),
 * painted primitive by primitive in their draw order instead of batched for WebGL. A picture (stamp
 * or image file) is painted as a light grey placeholder over its box: its file is not loaded for a
 * thumbnail. An agent's render passes a picture source: an image markup it has a picture for is
 * drawn with it (crop and flip applied), one it has none for keeps the placeholder with its file
 * name. Hover and selection halos and the overflow marker are not painted.
 */
import { fillPatternLineAlpha } from '../../../model/fill-patterns'
import { parseTextFaceKey, TEXT_FONT_FILES } from '../../../geometry/text-fonts'
import { pageMmToShownMm, type PdfRotation } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import type { PageToneMode } from '../../appearance/tone'
import type { PdfMarkup } from '../../model/markup'
import type { PdfImageGeometry } from '../../model/stamp'
import { imageCrop } from '../geometry/image'
import type { BatchPrimitive } from './batch-model'
import { ensureCanvasFont } from './canvas-fonts'
import { displayBatchItems } from './display-items'
import { drawMarkupBatch, type MarkupBatchDrawer, markupBatchItem } from './markup-batch-drawing'
import { type Affine2, applyAffine } from '../../../geometry/affine2'

/** Presentation constants of painted markups. None changes saved data. */
export const CANVAS_MARKUPS = Object.freeze({
  /** A line is never painted thinner than this, canvas px (a thin pen still shows when small). */
  minLinePx: 0.5,
  /** Fill of a picture's placeholder. */
  pictureColor: '#d4d4d8',
  /** The file name in a placeholder an agent's render could not load. */
  pictureLabelColor: '#52525b',
  /** Its size, as a share of the placeholder's shorter side, and its bounds, canvas px. */
  pictureLabelShare: 0.12,
  pictureLabelPx: [9, 28] as const,
})

/** A decoded picture for an image markup, at any size (the painter scales it to the box). */
export interface CanvasPicture {
  image: CanvasImageSource
  width: number
  height: number
}

/** An image markup's picture by its id, or null when it has none. */
export type CanvasPictureSource = (markupId: string) => CanvasPicture | null

/** What the painter needs of a 2D context (a test passes a recording stand-in). */
export type MarkupCanvasContext = Pick<
  CanvasRenderingContext2D,
  | 'save'
  | 'restore'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'closePath'
  | 'fill'
  | 'stroke'
  | 'rect'
  | 'clip'
  | 'translate'
  | 'rotate'
  | 'fillText'
  | 'globalAlpha'
  | 'globalCompositeOperation'
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'lineCap'
  | 'lineJoin'
  | 'font'
  | 'textBaseline'
> &
  // Only a render with a picture source draws images; a recording stand-in may lack them.
  Partial<Pick<CanvasRenderingContext2D, 'drawImage' | 'transform' | 'textAlign' | 'measureText'>>

/**
 * Page mm → px of the page drawn whole at `pxPerMm` with `rotation` (its own and the view's turn),
 * origin at the drawn page's top-left corner, Y down (as `PdfReader.renderPreview` draws it).
 */
export function pageToCanvasAffine(
  pageSize: { widthMm: number; heightMm: number },
  rotation: PdfRotation,
  pxPerMm: number,
): Affine2 {
  const at = (p: Point2) => {
    const shown = pageMmToShownMm(pageSize, rotation, p)
    return { x: shown.x * pxPerMm, y: shown.y * pxPerMm }
  }
  const o = at({ x: 0, y: 0 })
  const ex = at({ x: 1, y: 0 })
  const ey = at({ x: 0, y: 1 })
  return [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y]
}

/** The page's markups (in draw order) painted onto `ctx`; `toPx` maps page mm to canvas px. */
export function paintMarkups(
  ctx: MarkupCanvasContext,
  markups: readonly PdfMarkup[],
  toPx: Affine2,
  draw: MarkupBatchDrawer = drawMarkupBatch,
  /** The page's look, for an on-screen preview (PA10); Original for anything exported. */
  look: PageToneMode = 'original',
  /**
   * An agent's render: the pictures of image markups. Absent (thumbnails): every picture is a plain
   * placeholder.
   */
  pictures?: CanvasPictureSource,
): void {
  // The map is a quarter turn, a flip and a uniform scale: one length factor for every direction.
  const pxPerMm = Math.hypot(toPx[0], toPx[1])
  const items = markups.map((markup) => markupBatchItem(markup, draw))
  const images = pictures
    ? new Map(
        markups.flatMap((markup) =>
          markup.kind === 'image' ? [[markup.id, markup.geometry] as const] : [],
        ),
      )
    : null
  for (const item of displayBatchItems(items, look))
    for (const primitive of item.primitives) {
      const image = primitive.kind === 'picture' ? images?.get(item.id) : undefined
      if (image && pictures) paintImage(ctx, image, pictures(item.id), toPx)
      else paintPrimitive(ctx, primitive, toPx, pxPerMm)
    }
}

/**
 * An image markup drawn with its picture over its box, crop and flip applied; without one, the
 * placeholder with its file name.
 */
function paintImage(
  ctx: MarkupCanvasContext,
  geometry: PdfImageGeometry,
  picture: CanvasPicture | null,
  toPx: Affine2,
) {
  const { box } = geometry
  const turn = (box.rotationDeg * Math.PI) / 180
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  /** A point of the box (u from its left, v from its top, fractions) in canvas px. */
  const at = (u: number, v: number) => {
    const x = (u - 0.5) * box.widthMm
    const y = (0.5 - v) * box.heightMm
    return applyAffine(toPx, {
      x: box.center.x + x * cos - y * sin,
      y: box.center.y + x * sin + y * cos,
    })
  }
  ctx.save()
  if (picture && ctx.drawImage && ctx.transform) {
    // The picture's unit square onto the box: its left side where the flip puts it.
    const [u0, u1] = geometry.flipX ? [1, 0] : [0, 1]
    const [v0, v1] = geometry.flipY ? [1, 0] : [0, 1]
    const o = at(u0, v0)
    const ex = at(u1, v0)
    const ey = at(u0, v1)
    ctx.transform(ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y)
    const crop = imageCrop(geometry)
    ctx.drawImage(
      picture.image,
      crop.x * picture.width,
      crop.y * picture.height,
      crop.width * picture.width,
      crop.height * picture.height,
      0,
      0,
      1,
      1,
    )
    ctx.restore()
    return
  }
  ctx.fillStyle = CANVAS_MARKUPS.pictureColor
  ctx.beginPath()
  const corners = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)]
  corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.closePath()
  ctx.fill()
  const name = geometry.fileName
  if (name) {
    const widthPx = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y)
    const heightPx = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y)
    const [min, max] = CANVAS_MARKUPS.pictureLabelPx
    const size = Math.max(
      min,
      Math.min(max, Math.min(widthPx, heightPx) * CANVAS_MARKUPS.pictureLabelShare),
    )
    if (size * 2 <= heightPx) {
      const center = at(0.5, 0.5)
      const along = at(1, 0.5)
      ctx.beginPath()
      corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
      ctx.clip()
      ctx.translate(center.x, center.y)
      ctx.rotate(Math.atan2(along.y - center.y, along.x - center.x))
      ctx.fillStyle = CANVAS_MARKUPS.pictureLabelColor
      ctx.font = `400 ${size}px "Inter", sans-serif`
      ctx.textBaseline = 'middle'
      if (ctx.textAlign !== undefined) ctx.textAlign = 'center'
      const shift = ctx.textAlign === 'center' ? 0 : -(ctx.measureText?.(name).width ?? 0) / 2
      ctx.fillText(name, shift, 0)
    }
  }
  ctx.restore()
}

function tracePath(ctx: MarkupCanvasContext, ring: readonly Point2[], toPx: Affine2) {
  ring.forEach((point, i) => {
    const p = applyAffine(toPx, point)
    if (i === 0) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
  })
  ctx.closePath()
}

/**
 * One batch primitive painted onto `ctx` (`paintMarkups` paints every one of a markup's). A line is
 * never thinner than `minLinePx` canvas px (the Tool Chest's pictures pass a wider minimum).
 */
export function paintPrimitive(
  ctx: MarkupCanvasContext,
  primitive: BatchPrimitive,
  toPx: Affine2,
  pxPerMm: number,
  minLinePx: number = CANVAS_MARKUPS.minLinePx,
) {
  ctx.save()
  if ('blend' in primitive && primitive.blend === 'multiply')
    ctx.globalCompositeOperation = 'multiply'
  switch (primitive.kind) {
    case 'fill': {
      ctx.globalAlpha = primitive.opacity
      ctx.fillStyle = primitive.color
      if (primitive.nonzero) {
        // One shape: its rings fill together by the nonzero rule, so counters stay open.
        ctx.beginPath()
        for (const ring of primitive.rings) tracePath(ctx, ring, toPx)
        ctx.fill('nonzero')
        break
      }
      // Each ring fills on its own, as the batch's triangulated rings.
      for (const ring of primitive.rings) {
        ctx.beginPath()
        tracePath(ctx, ring, toPx)
        ctx.fill()
      }
      break
    }
    case 'line': {
      const widthPx = Math.max(primitive.widthMm * pxPerMm, minLinePx)
      // A fill pattern too dense at this size fades to its tint, as on the page.
      ctx.globalAlpha =
        primitive.opacity *
        (primitive.patternSpacingMm
          ? fillPatternLineAlpha(primitive.patternSpacingMm * pxPerMm, widthPx)
          : 1)
      ctx.strokeStyle = primitive.color
      ctx.lineWidth = widthPx
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      for (let i = 0; i + 1 < primitive.pairs.length; i += 2) {
        const a = applyAffine(toPx, primitive.pairs[i])
        const b = applyAffine(toPx, primitive.pairs[i + 1])
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
      }
      ctx.stroke()
      break
    }
    case 'text': {
      const { family, face } = parseTextFaceKey(primitive.faceKey)
      const font = TEXT_FONT_FILES[family]
      // The face registered for the canvas (the symbol face too); until it loads, the fallback.
      ensureCanvasFont(primitive.faceKey)
      const style = face === 'italic' || face === 'boldItalic' ? 'italic ' : ''
      const weight = face === 'bold' || face === 'boldItalic' ? 700 : 400
      ctx.textBaseline = 'alphabetic'
      for (const run of primitive.runs) {
        ctx.save()
        ctx.globalAlpha = run.opacity
        ctx.fillStyle = run.color
        ctx.font = `${style}${weight} ${run.fontSize * pxPerMm}px "${font.name}", ${font.generic}`
        // The run's baseline direction on the canvas (page Y up, canvas Y down).
        const origin = applyAffine(toPx, { x: run.x, y: run.y })
        const along = applyAffine(toPx, {
          x: run.x + Math.cos(run.rotationRad),
          y: run.y + Math.sin(run.rotationRad),
        })
        ctx.translate(origin.x, origin.y)
        ctx.rotate(Math.atan2(along.y - origin.y, along.x - origin.x))
        if (run.clipRect) {
          // The run's frame has Y up; the canvas frame turned with it has Y down.
          const [minX, minY, maxX, maxY] = run.clipRect.map((v) => v * pxPerMm)
          ctx.beginPath()
          ctx.rect(minX, -maxY, maxX - minX, maxY - minY)
          ctx.clip()
        }
        ctx.fillText(run.text, 0, 0)
        ctx.restore()
      }
      break
    }
    case 'picture': {
      ctx.fillStyle = CANVAS_MARKUPS.pictureColor
      ctx.beginPath()
      tracePath(ctx, primitive.ring, toPx)
      ctx.fill()
      break
    }
  }
  ctx.restore()
}
