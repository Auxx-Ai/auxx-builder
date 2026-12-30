/**
 * Region targets: a link's region from a view the drawing index found on the target sheet, the view
 * a region came from looked up again by `from` (the sheet and detail numbers and the title, never
 * the index's positional view id), and the region of an action. Pure.
 */
import type { DrawingView } from '../drawing/views'
import type { PdfLinkAction, PdfLinkBoxMm, PdfLinkRegion, PdfLinkRegionSource } from '../model/link'
import { isLinkRegion } from '../model/link'

/** A detail number or title as compared: case, outer and repeated spaces ignored. */
const fold = (text: string | null | undefined): string =>
  (text ?? '').trim().replace(/\s+/g, ' ').toUpperCase()

/** The region of `view` on the sheet `sheet`, with `from` naming the view (LK7). */
export function linkRegionOfView(view: DrawingView, sheet: string): PdfLinkRegion {
  const { minX, minY, maxX, maxY } = view.boxMm
  const title = view.title?.trim()
  return {
    kind: 'region',
    boxMm: { minX, minY, maxX, maxY },
    from: { sheet, detail: view.number?.trim() || null, ...(title ? { title } : {}) },
  }
}

/**
 * The view `from` names among a page's views (LK8): those with its detail number (a region from a
 * view without one: those with its title), the one with its title when several share the number.
 * Null when none, or when several are left and the title does not tell them apart.
 */
export function viewOfRegionSource(
  views: readonly DrawingView[],
  from: Pick<PdfLinkRegionSource, 'detail' | 'title'>,
): DrawingView | null {
  const title = fold(from.title)
  const candidates = from.detail
    ? views.filter((view) => view.number && fold(view.number) === fold(from.detail))
    : title
      ? views.filter((view) => fold(view.title) === title)
      : []
  if (candidates.length === 1) return candidates[0]
  if (!title) return null
  const titled = candidates.filter((view) => fold(view.title) === title)
  return titled.length === 1 ? titled[0] : null
}

/** The region an action opens at (LK6), or undefined. */
export function linkActionRegion(action: PdfLinkAction): PdfLinkRegion | undefined {
  if (action.kind === 'page')
    return action.view && isLinkRegion(action.view) ? action.view : undefined
  if (action.kind === 'document') return action.region
  return undefined
}

/** Saved boxes are compared within half of 0.01 mm. */
const near = (a: number, b: number) => Math.abs(a - b) < 0.006
const sameBox = (a: PdfLinkBoxMm, b: PdfLinkBoxMm) =>
  near(a.minX, b.minX) && near(a.minY, b.minY) && near(a.maxX, b.maxX) && near(a.maxY, b.maxY)

/** Whether two regions (or their absence) are the same box from the same view. */
export function sameLinkRegion(
  a: PdfLinkRegion | undefined,
  b: PdfLinkRegion | undefined,
): boolean {
  if (!a || !b) return !a && !b
  return (
    sameBox(a.boxMm, b.boxMm) &&
    (a.from?.sheet ?? null) === (b.from?.sheet ?? null) &&
    (a.from?.detail ?? null) === (b.from?.detail ?? null) &&
    (a.from?.title ?? null) === (b.from?.title ?? null)
  )
}

/** The short name of a view in lists ("5 · SHEAR WALL SECTION", "Untitled view"). */
export function linkViewName(view: Pick<DrawingView, 'number' | 'title'>): string {
  const number = view.number?.trim()
  const title = view.title?.trim()
  if (number && title) return `${number} · ${title}`
  return number || title || 'Untitled view'
}
