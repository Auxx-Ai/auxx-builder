/**
 * The draw list of a form widget's appearance and its Canvas 2D painter (`FA-b`). The list is built
 * by the appearance builder (`appearance.ts`) and painted here for every renderer of an owned form:
 * the page view's tiles, the thumbnails, the agent's page pictures and Compare's worker. The PDF
 * appearance stream of export (`appearance-pdf.ts`) is written from the same list, so the app and
 * other viewers see one picture.
 *
 * The list is plain, structured-cloneable data in the widget's **form space**: points (pt), origin
 * at the lower-left corner, `x` along the widget's text and `y` across it, as the appearance
 * stream's `/BBox` is (`[0 0 width height]`). Placing it on the page (the widget's box and its
 * `/MK /R` quarter turn) is `PlacedFormDraw.toPage`.
 *
 * This module imports nothing (Compare's worker bundles it).
 */

/** `[a, b, c, d, e, f]`: out = (a x + c y + e, b x + d y + f). */
export type FormAffine = readonly [number, number, number, number, number, number]

/** The standard faces a widget can name, and the bundled Inter (`PdfFormFont`). */
export type FormDrawFont = 'helvetica' | 'times' | 'courier' | 'inter'

/** One step of a path. */
export type FormPathStep =
  | { op: 'M' | 'L'; x: number; y: number }
  | { op: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: 'Z' }

/** One thing drawn, in form space (pt). Colors are `#rrggbb`. */
export type FormDrawItem =
  | {
      kind: 'path'
      path: FormPathStep[]
      fill?: string
      stroke?: string
      /** Stroke width, pt. */
      lineWidth?: number
      /** Dash lengths, pt. */
      dash?: number[]
    }
  /** One line of text, its baseline starting at `x`, `y`. */
  | {
      kind: 'text'
      text: string
      x: number
      y: number
      font: FormDrawFont
      /** Font size, pt. */
      size: number
      color: string
    }
  /** `items` clipped to the rectangle. */
  | { kind: 'clip'; x: number; y: number; width: number; height: number; items: FormDrawItem[] }
  /**
   * A push button's image (FA28, `FA-k`): the asset store file `assetId`, fitted into the rectangle
   * with its aspect kept and centred. Painted when the painter is given the image, else left out.
   */
  | { kind: 'image'; assetId: string; x: number; y: number; width: number; height: number }

/** A widget's appearance: its form space size (pt) and what is drawn in it. */
export interface FormDrawList {
  width: number
  height: number
  items: FormDrawItem[]
}

/** A draw list placed on a page: `toPage` maps its form space (pt) to page mm (lower-left, Y up). */
export interface PlacedFormDraw {
  list: FormDrawList
  toPage: FormAffine
}

/** What the painter needs of a 2D context (DOM, `OffscreenCanvas`, or a recorder in tests). */
export interface FormPaintContext {
  save(): void
  restore(): void
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  getTransform?(): DOMMatrix
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void
  closePath(): void
  rect(x: number, y: number, w: number, h: number): void
  fill(): void
  stroke(): void
  clip(): void
  fillText(text: string, x: number, y: number): void
  /** Draws a button's image (absent on recorders that draw none). */
  drawImage?(image: never, x: number, y: number, width: number, height: number): void
  setLineDash(segments: number[]): void
  fillStyle: unknown
  strokeStyle: unknown
  lineWidth: number
  font: string
  textBaseline: unknown
}

/** CSS font families per face, for the canvas (the PDF writes the true faces). */
export const FORM_CANVAS_FONTS: Readonly<Record<FormDrawFont, string>> = Object.freeze({
  helvetica: 'Helvetica, Arial, sans-serif',
  times: '"Times New Roman", Times, serif',
  courier: '"Courier New", Courier, monospace',
  inter: 'Inter, Helvetica, Arial, sans-serif',
})

/** Text is set at this canvas size and scaled down, so tiny transformed sizes stay exact. */
const CANVAS_TEXT_PX = 100

/** `m` then `n`: the map that applies `n` first, then `m`. */
export function composeAffine(m: FormAffine, n: FormAffine): FormAffine {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

const setMatrix = (ctx: FormPaintContext, m: FormAffine) =>
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5])

function tracePath(ctx: FormPaintContext, path: readonly FormPathStep[]) {
  ctx.beginPath()
  for (const step of path)
    if (step.op === 'M') ctx.moveTo(step.x, step.y)
    else if (step.op === 'L') ctx.lineTo(step.x, step.y)
    else if (step.op === 'C') ctx.bezierCurveTo(step.x1, step.y1, step.x2, step.y2, step.x, step.y)
    else ctx.closePath()
}

/** A decoded button image (an `ImageBitmap`, a canvas) with its size in pixels. */
export interface FormPaintImage {
  source: unknown
  width: number
  height: number
}

/** The decoded image of an asset id, or null while it loads or when it is missing. */
export type FormPaintImages = (assetId: string) => FormPaintImage | null

/** Where an image of `w` × `h` px sits fitted into a rectangle, aspect kept and centred. */
export function fittedImageRect(
  rect: { x: number; y: number; width: number; height: number },
  w: number,
  h: number,
): { x: number; y: number; width: number; height: number } {
  if (!(w > 0 && h > 0) || !(rect.width > 0 && rect.height > 0))
    return { x: rect.x, y: rect.y, width: 0, height: 0 }
  const k = Math.min(rect.width / w, rect.height / h)
  const width = w * k
  const height = h * k
  return {
    x: rect.x + (rect.width - width) / 2,
    y: rect.y + (rect.height - height) / 2,
    width,
    height,
  }
}

function paintItems(
  ctx: FormPaintContext,
  items: readonly FormDrawItem[],
  m: FormAffine,
  images?: FormPaintImages,
) {
  for (const item of items) {
    if (item.kind === 'path') {
      setMatrix(ctx, m)
      tracePath(ctx, item.path)
      if (item.fill) {
        ctx.fillStyle = item.fill
        ctx.fill()
      }
      if (item.stroke && (item.lineWidth ?? 1) > 0) {
        ctx.strokeStyle = item.stroke
        ctx.lineWidth = item.lineWidth ?? 1
        ctx.setLineDash(item.dash ?? [])
        ctx.stroke()
        ctx.setLineDash([])
      }
    } else if (item.kind === 'text') {
      if (!item.text || !(item.size > 0)) continue
      const k = item.size / CANVAS_TEXT_PX
      // Form space is Y up; text is drawn Y down.
      setMatrix(ctx, composeAffine(m, [k, 0, 0, -k, item.x, item.y]))
      ctx.font = `${CANVAS_TEXT_PX}px ${FORM_CANVAS_FONTS[item.font]}`
      ctx.textBaseline = 'alphabetic'
      ctx.fillStyle = item.color
      ctx.fillText(item.text, 0, 0)
    } else if (item.kind === 'image') {
      const image = images?.(item.assetId)
      if (!image || !ctx.drawImage) continue
      const at = fittedImageRect(item, image.width, image.height)
      if (!(at.width > 0 && at.height > 0)) continue
      // Form space is Y up; images are drawn Y down.
      setMatrix(ctx, composeAffine(m, [1, 0, 0, -1, at.x, at.y + at.height]))
      ctx.drawImage(image.source as never, 0, 0, at.width, at.height)
    } else {
      ctx.save()
      setMatrix(ctx, m)
      ctx.beginPath()
      ctx.rect(item.x, item.y, item.width, item.height)
      ctx.clip()
      paintItems(ctx, item.items, m, images)
      ctx.restore()
    }
  }
}

/**
 * Paints `draws` onto `ctx`; `pageToPx` maps page mm to the canvas's pixels (its current transform
 * is replaced, then restored). `images` gives buttons' images (FA28); without it they are left out.
 */
export function paintFormDraws(
  ctx: FormPaintContext,
  draws: readonly PlacedFormDraw[],
  pageToPx: FormAffine,
  images?: FormPaintImages,
): void {
  if (!draws.length) return
  ctx.save()
  try {
    for (const draw of draws)
      paintItems(ctx, draw.list.items, composeAffine(pageToPx, draw.toPage), images)
  } finally {
    ctx.restore()
  }
}

/** Page mm → pixels of an unrotated page drawn whole at `pxPerMm` (origin top-left, Y down). */
export const unrotatedPageToPx = (heightMm: number, pxPerMm: number): FormAffine => [
  pxPerMm,
  0,
  0,
  -pxPerMm,
  0,
  heightMm * pxPerMm,
]
