/**
 * One box shape and one view reference for the drawing readers.
 *
 * - **Boxes:** every reader answers a box as `{ x, y, width, height }` in PDF points (lower-left
 *   corner, y up), and every box input takes that shape, so an answer's box is passed on as it is
 *   (`read_legend` → `find_symbols`, `list_views` → `read_grids { region }`). The older
 *   `{ min, max }` corners stay accepted on input (`boxInput`), both shapes for good.
 * - **`viewRef`:** one drawing on a sheet, the same field on every reader that reads one view: a
 *   view of `list_views` (its id `v2`, detail number or part of its title), or a view by hand
 *   `{ box, scale?, rotation? }`. `resolveViewRef` reads it into a box (page mm), its scale and
 *   its rotation.
 * - **Lengths:** real lengths are mm everywhere; positions on the page are PDF points.
 */
import { z } from 'zod'
import type { PdfBox } from '../../integrations/pdf'
import { nameAgentSchema } from '../../agent/core/schema-defs'
import type { DrawingView } from '../drawing/views'
import { mmToPt, pointToMm, ptPoint, ptToMm, round } from './define'
import { type DrawingPageInfo, type DrawingSource, viewNamed, viewsOf } from './drawing-source'

/** A box as every answer gives it: lower-left corner and size, PDF points. */
const rectBox = z.strictObject({
  x: z.number().finite().describe('Lower-left corner, PDF points'),
  y: z.number().finite().describe('Lower-left corner, PDF points'),
  width: z.number().finite().min(0).describe('PDF points'),
  height: z.number().finite().min(0).describe('PDF points'),
})

/** The older box input: two opposite corners, PDF points (accepted on every box input). */
const cornerBox = z.strictObject({ min: ptPoint, max: ptPoint })

/** A box input (C5): `{ x, y, width, height }` as answers give boxes, or `{ min, max }` corners. */
export const boxInput = nameAgentSchema(
  'box',
  z
    .union([rectBox, cornerBox])
    .describe(
      'A box in PDF points: { x, y, width, height } (lower-left corner, as answers give boxes) or { min, max } (two opposite corners).',
    ),
)

export type BoxInput = z.output<typeof boxInput>

/** A box input as page mm (min and max sorted). */
export function boxMmOf(box: BoxInput): PdfBox {
  if ('min' in box) {
    const p = pointToMm(box.min)
    const q = pointToMm(box.max)
    return {
      minX: Math.min(p.x, q.x),
      minY: Math.min(p.y, q.y),
      maxX: Math.max(p.x, q.x),
      maxY: Math.max(p.y, q.y),
    }
  }
  const x0 = ptToMm(box.x)
  const y0 = ptToMm(box.y)
  const x1 = ptToMm(box.x + box.width)
  const y1 = ptToMm(box.y + box.height)
  return {
    minX: Math.min(x0, x1),
    minY: Math.min(y0, y1),
    maxX: Math.max(x0, x1),
    maxY: Math.max(y0, y1),
  }
}

/**
 * A page-mm box as answers give it: `{ x, y, width, height }` in PDF points, each to `digits`
 * decimals (default 2, as `mmToPt` rounds).
 */
export const boxOut = (
  b: PdfBox,
  digits = 2,
): { x: number; y: number; width: number; height: number } => ({
  x: round(mmToPt(b.minX), digits),
  y: round(mmToPt(b.minY), digits),
  width: round(mmToPt(b.maxX - b.minX), digits),
  height: round(mmToPt(b.maxY - b.minY), digits),
})

/** Whether a page-mm box has an area. */
export const boxHasArea = (b: PdfBox): boolean => b.maxX - b.minX >= 1e-3 && b.maxY - b.minY >= 1e-3

/** A scale input: a ratio or its text. */
export const scaleInput = z
  .union([z.number().positive(), z.string().min(1)])
  .describe(
    'The drawing\'s scale: real mm per paper mm (1/8″ = 1′-0″ is 96, 1:50 is 50) or its text ("1/8\\" = 1\'-0\\"", "1:50").',
  )

/** A view by hand: its box, and its scale and rotation when known. */
export const viewByHand = z
  .strictObject({
    box: boxInput,
    scale: scaleInput.optional(),
    rotation: z
      .number()
      .finite()
      .optional()
      .describe('How far the drawing is turned on the sheet, degrees counterclockwise.'),
  })
  .describe('One drawing on the sheet by hand: its box, and its scale and rotation when known.')

/** One drawing on a sheet (C5): the same field on every reader of one view. */
export const viewRef = nameAgentSchema(
  'viewRef',
  z
    .union([z.string().min(1), z.number().int(), viewByHand])
    .describe(
      'One drawing on the sheet: a view of list_views (its id v2, detail number or part of its title), or { box, scale?, rotation? }.',
    ),
)

export type ViewRef = z.output<typeof viewRef>

/** A view as the readers take it, page mm. */
export interface ResolvedView {
  /** The view's id (`v2`); null for a view by hand. */
  id: string | null
  number: string | null
  title: string | null
  boxMm: PdfBox
  titleBoxMm: PdfBox | null
  /** The scale the view gives: a read scale, or the by-hand input; absent: none. */
  scale?:
    | number
    | string
    | {
        ratio: number | null
        label?: string | null
        family?: 'imperial' | 'metric' | null
        source?: 'view' | 'sheet'
      }
  rotation: number
  /** The view as list_views read it; absent for a view by hand. */
  view?: DrawingView
}

/** A read view as `ResolvedView`. */
export const resolvedOf = (view: DrawingView): ResolvedView => ({
  id: view.id,
  number: view.number,
  title: view.title,
  boxMm: view.boxMm,
  titleBoxMm: view.titleBoxMm,
  ...(view.scale
    ? {
        scale: {
          ratio: view.scale.ratio,
          label: view.scale.label,
          family: view.scale.family,
          source: view.scale.source,
        },
      }
    : {}),
  rotation: view.rotation,
  view,
})

/** The view `ref` names on `page` (undefined: none given), or the refusal. */
export async function resolveViewRef(
  source: DrawingSource,
  page: DrawingPageInfo,
  ref: ViewRef | undefined,
): Promise<ResolvedView | undefined | string> {
  if (ref === undefined) return undefined
  if (typeof ref === 'object') {
    const boxMm = boxMmOf(ref.box)
    if (!boxHasArea(boxMm)) return 'The view box has no area.'
    return {
      id: null,
      number: null,
      title: null,
      boxMm,
      titleBoxMm: null,
      ...(ref.scale !== undefined ? { scale: ref.scale } : {}),
      rotation: ref.rotation ?? 0,
    }
  }
  const { views } = await viewsOf(source, page)
  const found = viewNamed(views, String(ref))
  return typeof found === 'string' ? found : resolvedOf(found)
}
