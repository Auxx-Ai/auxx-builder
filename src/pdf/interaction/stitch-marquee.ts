/**
 * A window or crossing marquee across the seams of a stitched plan: beside the active page's
 * markups (`markupsInStackMarquee`), each neighbour's are tested in that neighbour's own page mm,
 * so a window over the seam selects on every sheet it covers. The stitch layer, which knows the
 * neighbours and what they draw, sets the source on the canvas (`setStitchMarquee`); the page
 * interactions ask it with the marquee in stack mm.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { Point2 } from '../../geometry/vec2'
import type { FitTransform } from '../drawing-index/view-fits'
import { markupBounds, markupsInMarquee } from '../markups/geometry/hits'
import type { PdfMarkup } from '../model/markup'
import { applySheetTransform, invertSheetTransform } from '../project/sheet-links'
import { type PdfPickSkip, skipsMarkup } from './pick-groups'

/** A neighbour as a marquee sees it. */
export interface StitchMarqueeMember {
  pageId: string
  /** The neighbour's page mm to the active page's mm. */
  transform: FitTransform
  /** What the neighbour draws in full (dimmed markups are not picked). */
  markups: readonly PdfMarkup[]
  hiddenLayerIds?: ReadonlySet<string>
}

const corners = (box: PdfBox): Point2[] => [
  { x: box.minX, y: box.minY },
  { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY },
  { x: box.minX, y: box.maxY },
]

const boxOf = (points: readonly Point2[]): PdfBox => ({
  minX: Math.min(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)),
  maxX: Math.max(...points.map((p) => p.x)),
  maxY: Math.max(...points.map((p) => p.y)),
})

/** A turn of a right angle or none: an upright box stays one through the transform. */
function upright(transform: FitTransform): boolean {
  // A similarity's (a, b) is its scale times (cos, sin): upright where one of the two is zero.
  const [a, b] = transform
  const squared = a * a + b * b
  return squared === 0 || Math.abs(a * b) / squared < 1e-9
}

const within = (box: PdfBox, p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

const overlaps = (a: PdfBox, b: PdfBox) =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY

/**
 * The ids of `members`' markups a marquee selects, `box` in the active page's mm, in member then
 * draw order. Each member's are tested in its own page mm through its transform. A member turned by
 * other than a right angle is tested on the box around the marquee there, then each markup's
 * bounds are read back on the active page: a window keeps those wholly inside, a crossing those
 * whose bounds meet it.
 */
export function stitchMarqueeIds(
  members: readonly StitchMarqueeMember[],
  box: PdfBox,
  mode: 'window' | 'crossing',
  skip?: PdfPickSkip | null,
): string[] {
  const ids: string[] = []
  for (const member of members) {
    if (!member.markups.length) continue
    const back = invertSheetTransform(member.transform)
    if (!back) continue
    const there = boxOf(corners(box).map((point) => applySheetTransform(back, point)))
    const page = {
      id: member.pageId,
      markups: member.markups,
      ...(member.hiddenLayerIds ? { hiddenLayerIds: member.hiddenLayerIds } : {}),
    }
    let inside = markupsInMarquee(page, there, mode)
    if (!upright(member.transform)) {
      const byId = new Map(member.markups.map((markup) => [markup.id, markup]))
      inside = inside.filter((id) => {
        const markup = byId.get(id)
        if (!markup) return false
        const onActive = corners(markupBounds(markup)).map((point) =>
          applySheetTransform(member.transform, point),
        )
        return mode === 'window'
          ? onActive.every((point) => within(box, point))
          : overlaps(boxOf(onActive), box)
      })
    }
    if (skip) {
      const byId = new Map(member.markups.map((markup) => [markup.id, markup]))
      inside = inside.filter((id) => {
        const markup = byId.get(id)
        return !!markup && !skipsMarkup(skip, markup)
      })
    }
    ids.push(...inside)
  }
  return ids
}

/** What the stitch layer answers for a marquee, `box` in stack mm. */
export type StitchMarqueeSource = (box: PdfBox, mode: 'window' | 'crossing') => string[]

const sources = new WeakMap<HTMLCanvasElement, StitchMarqueeSource>()

/** Sets the canvas's stitched marquee; returns what takes it off again. */
export function setStitchMarquee(
  canvas: HTMLCanvasElement,
  source: StitchMarqueeSource,
): () => void {
  sources.set(canvas, source)
  return () => {
    if (sources.get(canvas) === source) sources.delete(canvas)
  }
}

/** The neighbours' ids a marquee (`box`, stack mm) selects on `canvas`; none while not stitched. */
export function stitchMarqueeAt(
  canvas: HTMLCanvasElement,
  box: PdfBox,
  mode: 'window' | 'crossing',
): string[] {
  return sources.get(canvas)?.(box, mode) ?? []
}
