/**
 * AutoCAD's SHX text annotations: AutoCAD writes an invisible `/Square` annotation per SHX string,
 * `/T (AutoCAD SHX Text)`, `/Contents` the string, `/Rect` its box, `/F 64` (ReadOnly, not Hidden)
 * and `/Border [0 0 0]` with no appearance. They are the page's text, not review markups: the
 * import leaves them in the file (`mapAnnotation` keeps them with reason `text`, so Export writes
 * them back untouched), and these functions list their boxes and strings for `shxFromAnnotations`
 * (`../drawing/shx-text`), search and page labels.
 *
 * - `shxTextBoxes(page)` reads the import reader's page (`readPdfAnnotations`, pdf-lib).
 * - `shxTextBoxesFromPdfJs(annotations, frame)` reads pdf.js's `page.getAnnotations()`, for a
 *   worker that has the pdf.js page and not the import reader (the linework worker).
 */
import type { PdfRawAnnotation, PdfRawAnnotationPage } from '../../integrations/pdf/annotations'
import { type PdfPageFrame, userSpaceToPageMm } from '../../integrations/pdf/page-geometry'
import type { ShxAnnotationBox } from '../drawing/shx-text'

/** The `/T` AutoCAD gives its SHX text annotations. */
export const SHX_TEXT_TITLE = 'AutoCAD SHX Text'

const isShxTitle = (title: string | null | undefined) =>
  !!title && title.trim().toLowerCase() === SHX_TEXT_TITLE.toLowerCase()

/** Whether an annotation is one of AutoCAD's SHX text annotations. */
export function isShxTextAnnotation(raw: Pick<PdfRawAnnotation, 'subtype' | 'author'>): boolean {
  return raw.subtype === 'Square' && isShxTitle(raw.author)
}

const validBox = (box: ShxAnnotationBox['box']) =>
  Number.isFinite(box.minX + box.minY + box.maxX + box.maxY) &&
  box.maxX > box.minX &&
  box.maxY > box.minY

/** The SHX text annotations of one page the import reader read, in page mm. */
export function shxTextBoxes(page: Pick<PdfRawAnnotationPage, 'annotations'>): ShxAnnotationBox[] {
  const out: ShxAnnotationBox[] = []
  for (const raw of page.annotations)
    if (isShxTextAnnotation(raw) && raw.rect && validBox(raw.rect))
      out.push({ box: { ...raw.rect }, text: raw.contents ?? '' })
  return out
}

/** The part of a pdf.js annotation (`page.getAnnotations()`) read here. */
interface PdfJsAnnotationLike {
  subtype?: unknown
  rect?: unknown
  titleObj?: { str?: unknown } | null
  title?: unknown
  contentsObj?: { str?: unknown } | null
  contents?: unknown
}

const str = (value: unknown) => (typeof value === 'string' ? value : null)

/**
 * The SHX text annotations among pdf.js's annotations of a page (`page.getAnnotations()`), in
 * page mm of `frame` (`{ view: page.view, userUnit: page.userUnit }`, as `readLinework` reads).
 */
export function shxTextBoxesFromPdfJs(
  annotations: readonly unknown[],
  frame: PdfPageFrame,
): ShxAnnotationBox[] {
  const out: ShxAnnotationBox[] = []
  for (const item of annotations) {
    if (!item || typeof item !== 'object') continue
    const a = item as PdfJsAnnotationLike
    if (a.subtype !== 'Square') continue
    if (!isShxTitle(str(a.titleObj?.str) ?? str(a.title))) continue
    const rect = Array.isArray(a.rect) ? (a.rect as unknown[]).map(Number) : null
    if (!rect || rect.length !== 4) continue
    const p = userSpaceToPageMm(frame, {
      x: Math.min(rect[0], rect[2]),
      y: Math.min(rect[1], rect[3]),
    })
    const q = userSpaceToPageMm(frame, {
      x: Math.max(rect[0], rect[2]),
      y: Math.max(rect[1], rect[3]),
    })
    const box = { minX: p.x, minY: p.y, maxX: q.x, maxY: q.y }
    if (!validBox(box)) continue
    out.push({ box, text: str(a.contentsObj?.str) ?? str(a.contents) ?? '' })
  }
  return out
}
