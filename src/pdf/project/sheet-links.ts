/**
 * Sheet links: a view on a PDF page tied to a level of a design of the same set, through a
 * transform from sheet points to design millimetres fitted on grid crossings read on both sides.
 * Saved in the set (`ProjectDocument.sheetLinks`, set schema 2); neither document changes when a
 * link is made. Since set schema 6 a link may tie a sheet to another sheet instead (the halves of a
 * floor to its overall plan): the same fit, from one sheet's points to the other's. Everything else
 * about a link (the page's label, whether a slip sheet revised it, the underlays drawn from it) is
 * derived when asked. In a project with a drawing register a link's page that is a register
 * revision names its sheet (`pageRefOf`); "revised" is then also a newer revision of that sheet
 * (`registerPlaceOf`). Nothing new is saved.
 */
import type {
  SetDesignSheetLink,
  SetSheetLink,
  SetSheetToSheetLink,
} from '../../persistence/set-findings'
import { pageRefOf, pageRefRevision } from '../../persistence/page-ref-resolve'
import type { ProjectSheet } from '../../persistence/project-register'

export interface Point {
  x: number
  y: number
}

/** A sheet point and the design point it lies on. */
export interface SheetLinkPair {
  sheet: Point
  design: Point
  /** The grid names of the crossing. */
  at?: readonly [string, string]
}

/** The fitted transform, its residual and each pair's miss. */
export interface SheetLinkFit {
  transform: SetSheetLink['transform']
  /** Root mean square of the misses, mm. */
  residualMm: number
  /** Each pair's miss, mm, in order. */
  missesMm: number[]
  /** Design mm per sheet point (the drawing scale × 0.3528). */
  scale: number
  /** Turn of the sheet in the design, degrees counterclockwise. */
  rotationDeg: number
}

/** `point` through `transform` (x' = a·x + c·y + e, y' = b·x + d·y + f). */
export function applySheetTransform(transform: SetSheetLink['transform'], point: Point): Point {
  const [a, b, c, d, e, f] = transform
  return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f }
}

/**
 * The similarity (move, turn, uniform scale; no mirror) that best maps the sheet points of `pairs`
 * onto their design points, least squares; null with fewer than two distinct sheet points.
 */
export function fitSheetTransform(pairs: readonly SheetLinkPair[]): SheetLinkFit | null {
  if (pairs.length < 2) return null
  const n = pairs.length
  const sx = pairs.reduce((sum, pair) => sum + pair.sheet.x, 0) / n
  const sy = pairs.reduce((sum, pair) => sum + pair.sheet.y, 0) / n
  const dx = pairs.reduce((sum, pair) => sum + pair.design.x, 0) / n
  const dy = pairs.reduce((sum, pair) => sum + pair.design.y, 0) / n
  // As complex numbers: design − d̄ = α (sheet − s̄), α = p + i q.
  let p = 0
  let q = 0
  let norm = 0
  for (const pair of pairs) {
    const ux = pair.sheet.x - sx
    const uy = pair.sheet.y - sy
    const vx = pair.design.x - dx
    const vy = pair.design.y - dy
    p += vx * ux + vy * uy
    q += vy * ux - vx * uy
    norm += ux * ux + uy * uy
  }
  if (norm < 1e-9) return null
  p /= norm
  q /= norm
  const transform: SetSheetLink['transform'] = [
    p,
    q,
    -q,
    p,
    dx - (p * sx - q * sy),
    dy - (q * sx + p * sy),
  ]
  const missesMm = pairs.map((pair) => {
    const at = applySheetTransform(transform, pair.sheet)
    return Math.hypot(at.x - pair.design.x, at.y - pair.design.y)
  })
  const residualMm = Math.sqrt(missesMm.reduce((sum, miss) => sum + miss * miss, 0) / n)
  return {
    transform,
    residualMm,
    missesMm,
    scale: Math.hypot(p, q),
    rotationDeg: (Math.atan2(q, p) * 180) / Math.PI,
  }
}

const sameName = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase()

/** Whether two crossings name the same two grids, in either order. */
export const samePair = (a: readonly [string, string], b: readonly [string, string]): boolean =>
  (sameName(a[0], b[0]) && sameName(a[1], b[1])) || (sameName(a[0], b[1]) && sameName(a[1], b[0]))

type Place = { documentId: string; pageId: string; viewId?: string }
const samePlace = (a: Place, b: Place) =>
  a.documentId === b.documentId &&
  a.pageId === b.pageId &&
  (a.viewId ?? null) === (b.viewId ?? null)

/**
 * The link of the same view (or page) and design level as `link` in `links`, if any; for a
 * sheet-to-sheet link, the link between the same two views, in either direction.
 */
export function sameSheetLink(
  links: readonly SetSheetLink[],
  link:
    | Pick<SetDesignSheetLink, 'pdf' | 'design'>
    | Pick<SetSheetToSheetLink, 'kind' | 'pdf' | 'to'>,
): SetSheetLink | undefined {
  if ('to' in link)
    return links.find(
      (other) =>
        other.kind === 'sheet' &&
        ((samePlace(other.pdf, link.pdf) && samePlace(other.to, link.to)) ||
          (samePlace(other.pdf, link.to) && samePlace(other.to, link.pdf))),
    )
  return links.find(
    (other) =>
      other.kind === undefined &&
      other.pdf.documentId === link.pdf.documentId &&
      other.pdf.pageId === link.pdf.pageId &&
      (other.pdf.viewId ?? null) === (link.pdf.viewId ?? null) &&
      other.design.documentId === link.design.documentId &&
      other.design.levelId === link.design.levelId,
  )
}

/**
 * `links` with `link` in place of the link of the same view and level (or the same two views), or
 * added at the end.
 */
export function withSheetLink(links: readonly SetSheetLink[], link: SetSheetLink): SetSheetLink[] {
  const same = sameSheetLink(links, link)
  return same
    ? links.map((other) => (other === same ? { ...link, id: same.id } : other))
    : [...links, link]
}

// ── Sheet to sheet ────────────────────────────────────────────────────────────────────

/** The transform's inverse (`to` back to `pdf`), or null when it cannot be inverted. */
export function invertSheetTransform(
  transform: SetSheetLink['transform'],
): SetSheetLink['transform'] | null {
  const [a, b, c, d, e, f] = transform
  const det = a * d - b * c
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null
  const ia = d / det
  const ib = -b / det
  const ic = -c / det
  const id = a / det
  return [ia, ib, ic, id, -(ia * e + ic * f), -(ib * e + id * f)]
}

/** `first` then `then`: the transform mapping a point through `first`, then through `then`. */
export function composeSheetTransforms(
  first: SetSheetLink['transform'],
  then: SetSheetLink['transform'],
): SetSheetLink['transform'] {
  const [a1, b1, c1, d1, e1, f1] = first
  const [a2, b2, c2, d2, e2, f2] = then
  return [
    a2 * a1 + c2 * b1,
    b2 * a1 + d2 * b1,
    a2 * c1 + c2 * d1,
    b2 * c1 + d2 * d1,
    a2 * e1 + c2 * f1 + e2,
    b2 * e1 + d2 * f1 + f2,
  ]
}

/** The points of `place` mapped onto the other sheet of `link`: from `pdf` to `to`, or back. */
export function sheetToSheetMap(
  link: SetSheetToSheetLink,
  from: 'pdf' | 'to',
): ((point: Point) => Point) | null {
  const transform = from === 'pdf' ? link.transform : invertSheetTransform(link.transform)
  if (!transform) return null
  return (point) => applySheetTransform(transform, point)
}

/** The scale of a transform: points of the other sheet per point of this one. */
export const sheetTransformScale = (transform: SetSheetLink['transform']): number =>
  Math.hypot(transform[0], transform[1])

/** A box (minX … maxY) mapped through `map`: the box holding its four mapped corners. */
export function mapBox<B extends { minX: number; minY: number; maxX: number; maxY: number }>(
  box: B,
  map: (point: Point) => Point,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const corners = [
    map({ x: box.minX, y: box.minY }),
    map({ x: box.maxX, y: box.minY }),
    map({ x: box.maxX, y: box.maxY }),
    map({ x: box.minX, y: box.maxY }),
  ]
  return {
    minX: Math.min(...corners.map((p) => p.x)),
    minY: Math.min(...corners.map((p) => p.y)),
    maxX: Math.max(...corners.map((p) => p.x)),
    maxY: Math.max(...corners.map((p) => p.y)),
  }
}

/** A pair of crossings named alike on two sheets: `from`'s point and `to`'s, PDF points. */
export interface SheetCrossing {
  at: readonly [string, string]
  point: Point
}

/** What fitting two sheets' grid crossings gives. */
export interface SheetToSheetFit {
  transform: SetSheetLink['transform']
  /** Root mean square of the misses, points of `to`. */
  residualPt: number
  missesPt: number[]
  /** The crossings both sheets name, in order. */
  pairs: { at: readonly [string, string]; from: Point; to: Point }[]
  /** Points of `to` per point of `from` (0.5 for a 1/8" half on a 1/16" overall plan). */
  scale: number
  rotationDeg: number
}

/**
 * The similarity from sheet `from` to sheet `to` fitted (least squares, as `register_sheet` fits a
 * sheet to a design) on the grid crossings both name; null with fewer than two shared crossings.
 */
export function fitSheetToSheet(
  from: readonly SheetCrossing[],
  to: readonly SheetCrossing[],
): SheetToSheetFit | null {
  const pairs: SheetToSheetFit['pairs'] = []
  for (const crossing of from) {
    const other = to.find((item) => samePair(item.at, crossing.at))
    if (other) pairs.push({ at: crossing.at, from: crossing.point, to: other.point })
  }
  const fit = fitSheetTransform(pairs.map((pair) => ({ sheet: pair.from, design: pair.to })))
  if (!fit) return null
  return {
    transform: fit.transform,
    residualPt: fit.residualMm,
    missesPt: fit.missesMm,
    pairs,
    scale: fit.scale,
    rotationDeg: fit.rotationDeg,
  }
}

// ── Against the register ──────────────────────────────────────────────────────────────

/** A stored page (a link's end, a record's drawing) as a revision of a register sheet. */
export interface RegisterPlace {
  sheetId: string
  /** The sheet's number and title. */
  sheet: string
  title?: string
  /** A newer revision of the sheet is current: the page was taken on an older one. */
  revised: boolean
  /** The sheet's current revision. */
  current: { documentId: string; pageId: string }
}

/**
 * `place` against `sheets` (`pageRefOf`, `pageRefRevision`): the sheet it is a revision of and
 * whether a newer revision is current; null when it is no register page. Read at read time; no
 * saved reference changes (no schema step).
 */
export function registerPlaceOf(
  place: { documentId: string; pageId: string },
  sheets: readonly ProjectSheet[] | undefined,
): RegisterPlace | null {
  const state = pageRefRevision(pageRefOf(place.documentId, place.pageId, sheets), sheets)
  if (state.kind !== 'current' && state.kind !== 'older') return null
  const current = state.kind === 'older' ? state.current : state.sheet.revisions[state.index]
  return {
    sheetId: state.sheet.id,
    sheet: state.sheet.number,
    ...(state.sheet.title ? { title: state.sheet.title } : {}),
    revised: state.kind === 'older',
    current: { documentId: current.documentId, pageId: current.pageId },
  }
}
