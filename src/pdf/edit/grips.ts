/**
 * The grips of a selected markup (PDF-2 brief, P2-j; decision 14: the building editor's grips,
 * drawn by `AnnotationGrips`). Pure: which grips a markup has at a zoom, and the geometry a grip
 * dragged to a page point makes. The edit is previewed while dragging and saved by one
 * `setMarkupGeometriesMutation` on release.
 *
 * - Boxes (rectangles, ellipses, text boxes, callout boxes): a centre grip that moves the markup,
 *   corner grips that resize with the opposite corner fixed, side grips that resize one side, and
 *   a round rotate grip above the top side (decision 4). Corners and sides work in the box's own
 *   axes, so a turned box keeps its turn.
 * - Pictures: the corner grips of an image, a stamp of a file or a snapshot and a signature keep
 *   the box's ratio, so a resize does not distort the picture; Shift frees it. Side grips stretch.
 * - Lines and arrows: both ends. Polylines, polygons and clouds: every vertex.
 * - Text boxes and callouts: the box grips, and per leader branch its knee (`knee-<side>`) and each
 *   tip (`tip-<side>-<index>`); a knee dragged nearer another side takes its branch there, a
 *   ⇧-click on a tip deletes that leader (the app, L7). Notes: the anchor.
 * - Counts: a grip per point; a sized Rectangular count also a turn grip per point.
 * - Pen strokes and text markups have no grips (they move by drag, Move and the clipboard).
 *
 * Points are page mm and may lie past the page's edge (decision 6).
 */
import { popupMovedWith } from '../model/note'
import type { Point2 } from '../../geometry/vec2'
import { boxCorners, boxSideMidpoints, boxToPage, pageToBox } from '../markups/geometry/box'
import {
  boxSideMidpoint,
  leaderLines,
  nearestBoxSide,
  withFrameBox,
  withLeaderBranchMoved,
} from '../markups/geometry/leaders'
import {
  PDF_BOX_SIDES,
  type PdfBoxSide,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfMarkupGeometry,
  type PdfTextFrameGeometry,
} from '../model/markup'
import {
  chainContinueHandles,
  measureChainGripEdit,
  measureChainGrips,
} from '../tools/measure/chain/grips'
import { countGripEdit, countGrips, countTurnCenter } from '../tools/measure/count/grips'

/** Grip layout and limits, screen pixels and page mm. */
export const MARKUP_GRIP_POLICY = Object.freeze({
  /** Distance of the rotate grip beyond the box's top side, CSS px. */
  rotateOffsetPx: 22,
  /** The smallest width or height a resize leaves, mm. */
  minBoxMm: 1,
  /** Rotate with Shift held turns in these steps, degrees. */
  rotateStepDeg: 15,
})

export type MarkupGripKey =
  | 'move'
  | 'rotate'
  | `corner-${0 | 1 | 2 | 3}`
  | `side-${0 | 1 | 2 | 3}`
  | 'start'
  | 'end'
  | `vertex-${number}`
  /** A leader branch's knee and its tips. */
  | `knee-${PdfBoxSide}`
  | `tip-${PdfBoxSide}-${number}`
  | 'anchor'
  /** A corner of an area's or perimeter's loop 2 on, a count point, a polylength's `+` Continue. */
  | `cutout-${number}-${number}`
  | `point-${number}`
  /** A sized Rectangular count point's turn grip. */
  | `turn-${number}`
  | 'continue-start'
  | 'continue-end'

export interface MarkupGrip {
  key: MarkupGripKey
  point: Point2
  label: string
  shape?: 'square' | 'round'
  cursor?: string
}

export interface MarkupGripPointer {
  /** Page mm per CSS pixel. */
  mmPerPixel: number
  shiftKey?: boolean
  /**
   * A count point's turn grip with Align to linework on: the nearest line's angle (mod 90°) around
   * the point, which the turn snaps to.
   */
  countAlignRad?: number | null
}

const CORNER_LABELS = ['lower-left', 'lower-right', 'upper-right', 'upper-left'] as const
const SIDE_LABELS = ['bottom', 'right', 'top', 'left'] as const
const SIDE_CURSORS = ['ns-resize', 'ew-resize', 'ns-resize', 'ew-resize'] as const
const CORNER_CURSORS = ['nesw-resize', 'nwse-resize', 'nesw-resize', 'nwse-resize'] as const

/** The box of a markup that has one. */
export function markupBox(markup: PdfMarkup): PdfMarkupBox | null {
  switch (markup.kind) {
    case 'rectangle':
    case 'ellipse':
    case 'text-box':
    case 'callout':
    case 'stamp':
    case 'image':
      return markup.geometry.box
    case 'link':
      return markup.geometry.shape === 'polygon' ? null : markup.geometry.box
    default:
      return null
  }
}

/** The grips of a box: move (its centre), the corners, the sides and the rotate grip. */
export function boxGrips(box: PdfMarkupBox, mmPerPixel: number): MarkupGrip[] {
  const corners = boxCorners(box)
  const sides = boxSideMidpoints(box)
  return [
    { key: 'move', point: { ...box.center }, label: 'Move markup', cursor: 'move' },
    ...corners.map(
      (point, i): MarkupGrip => ({
        key: `corner-${i as 0 | 1 | 2 | 3}`,
        point,
        label: `Resize from ${CORNER_LABELS[i]} corner`,
        cursor: CORNER_CURSORS[i],
      }),
    ),
    ...sides.map(
      (point, i): MarkupGrip => ({
        key: `side-${i as 0 | 1 | 2 | 3}`,
        point,
        label: `Resize ${SIDE_LABELS[i]} side`,
        cursor: SIDE_CURSORS[i],
      }),
    ),
    {
      key: 'rotate',
      point: boxToPage(box, {
        x: 0,
        y: box.heightMm / 2 + MARKUP_GRIP_POLICY.rotateOffsetPx * mmPerPixel,
      }),
      label: 'Rotate markup',
      shape: 'round',
      cursor: 'grab',
    },
  ]
}

/** The grips of `markup` at a zoom (page mm per CSS pixel); none for a locked markup. */
export function markupGrips(
  markup: PdfMarkup,
  mmPerPixel: number,
  /** A count's selected points: drawn round, named "Selected count point". */
  selectedPoints: readonly number[] = [],
): MarkupGrip[] {
  if (markup.locked) return []
  switch (markup.kind) {
    // Vertex handles of the chain measurements, a polylength's `+` Continue handles at its ends (a
    // click continues it), and one grip per count point (a click selects it).
    case 'measure-polylength':
      return [
        ...measureChainGrips(markup),
        ...chainContinueHandles(markup, mmPerPixel).map(
          (handle): MarkupGrip => ({
            key: `continue-${handle.end}`,
            point: handle.at,
            label: handle.label,
            shape: 'round',
            cursor: 'copy',
          }),
        ),
      ]
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      return measureChainGrips(markup)
    case 'measure-count':
      return countGrips(markup, mmPerPixel).map((grip, index) =>
        grip.key.startsWith('point-') && selectedPoints.includes(index)
          ? { ...grip, label: `Selected count point ${index + 1}`, shape: 'round' }
          : grip,
      )
    case 'rectangle':
    case 'ellipse':
    case 'stamp':
    case 'image':
      return boxGrips(markup.geometry.box, mmPerPixel)
    case 'text-box':
    case 'callout':
      return [...boxGrips(markup.geometry.box, mmPerPixel), ...leaderGrips(markup.geometry)]
    case 'line':
    case 'arrow':
      return [
        { key: 'start', point: { ...markup.geometry.start }, label: 'Move start' },
        { key: 'end', point: { ...markup.geometry.end }, label: 'Move end' },
      ]
    case 'polyline':
    case 'polygon':
    case 'cloud':
      return markup.geometry.points.map((point, i) => ({
        key: `vertex-${i}` as const,
        point: { x: point.x, y: point.y },
        label: `Move vertex ${i + 1}`,
      }))
    case 'note':
      return [{ key: 'anchor', point: { ...markup.geometry.anchor }, label: 'Move note' }]
    // Links (P5-d): a box hotspot's grips, or a polygon hotspot's vertices.
    case 'link':
      return markup.geometry.shape === 'polygon'
        ? markup.geometry.points.map((point, i) => ({
            key: `vertex-${i}` as const,
            point: { ...point },
            label: `Move vertex ${i + 1}`,
          }))
        : boxGrips(markup.geometry.box, mmPerPixel)
    default:
      return []
  }
}

/** The knee and tip grips of every leader branch (L4). */
function leaderGrips(geometry: PdfTextFrameGeometry): MarkupGrip[] {
  return geometry.leaders.flatMap((branch) => [
    {
      key: `knee-${branch.side}` as const,
      point: { ...branch.knee },
      label: `Move ${branch.side} leader knee`,
    },
    ...branch.tips.map(
      (tip, i): MarkupGrip => ({
        key: `tip-${branch.side}-${i}`,
        point: { ...tip },
        label:
          branch.tips.length > 1
            ? `Move ${branch.side} leader tip ${i + 1}`
            : `Move ${branch.side} leader tip`,
      }),
    ),
  ])
}

const SIDE_PATTERN = PDF_BOX_SIDES.join('|')
const KNEE_KEY = new RegExp(`^knee-(${SIDE_PATTERN})$`)
const TIP_KEY = new RegExp(`^tip-(${SIDE_PATTERN})-(\\d+)$`)

/** The leader a knee or tip grip names: its side, and for a tip its index; null for another grip. */
export function leaderGripTarget(
  key: MarkupGripKey,
): { side: PdfBoxSide; tip: number | null } | null {
  const knee = KNEE_KEY.exec(key)
  if (knee) return { side: knee[1] as PdfBoxSide, tip: null }
  const tip = TIP_KEY.exec(key)
  return tip ? { side: tip[1] as PdfBoxSide, tip: Number(tip[2]) } : null
}

/**
 * A text box's or callout's geometry after its knee or tip grip `key` was dragged to `point`: a tip
 * moves alone; the knee moves alone while it stays nearest its own side's midpoint, and nearer
 * another side's its branch moves there with it, merging into a branch already on that side,
 * which keeps its knee (L4, `withLeaderBranchMoved`). Null when the grip names no leader of the
 * geometry.
 */
function leaderGripEdit(
  geometry: PdfTextFrameGeometry,
  key: MarkupGripKey,
  point: Point2,
): PdfTextFrameGeometry | null {
  const target = leaderGripTarget(key)
  if (!target) return null
  const index = geometry.leaders.findIndex((branch) => branch.side === target.side)
  if (index < 0) return null
  if (target.tip === null) {
    const side = nearestBoxSide(geometry.box, point)
    if (side !== target.side)
      return withLeaderBranchMoved(structuredClone(geometry), target.side, side, point)
  }
  const next = structuredClone(geometry)
  const branch = next.leaders[index]
  if (target.tip === null) branch.knee = { x: point.x, y: point.y }
  else if (target.tip < branch.tips.length) branch.tips[target.tip] = { x: point.x, y: point.y }
  else return null
  return next
}

const normalizeDegrees = (degrees: number): number => {
  const turned = ((degrees % 360) + 360) % 360
  return turned >= 360 - 1e-9 ? 0 : turned
}

/**
 * Whether the corner grips of `markup` keep its ratio (Q6): an image, and a stamp that shows a
 * picture or a signature. A standard stamp is drawn by us at any shape.
 */
export function markupKeepsRatio(markup: PdfMarkup): boolean {
  if (markup.kind === 'image') return true
  return markup.kind === 'stamp' && markup.geometry.source.kind !== 'standard'
}

/**
 * The box after its corner `index` was dragged to `point` (the opposite corner stays).
 * `keepRatio`: the box keeps its shape and takes the larger of the two sizes the pointer asks for.
 */
function resizeCorner(
  box: PdfMarkupBox,
  index: number,
  point: Point2,
  keepRatio = false,
): PdfMarkupBox {
  const w = box.widthMm / 2
  const h = box.heightMm / 2
  const signs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ][index]
  const fixed = { x: -signs[0] * w, y: -signs[1] * h }
  const local = pageToBox(box, point)
  const min = MARKUP_GRIP_POLICY.minBoxMm
  // The dragged corner keeps its side of the fixed one, at least the minimum size away.
  const moved = {
    x: fixed.x + signs[0] * Math.max(min, signs[0] * (local.x - fixed.x)),
    y: fixed.y + signs[1] * Math.max(min, signs[1] * (local.y - fixed.y)),
  }
  if (keepRatio) {
    const factor = Math.max(
      Math.abs(moved.x - fixed.x) / box.widthMm,
      Math.abs(moved.y - fixed.y) / box.heightMm,
      min / Math.min(box.widthMm, box.heightMm),
    )
    moved.x = fixed.x + signs[0] * box.widthMm * factor
    moved.y = fixed.y + signs[1] * box.heightMm * factor
  }
  return {
    center: boxToPage(box, { x: (fixed.x + moved.x) / 2, y: (fixed.y + moved.y) / 2 }),
    widthMm: Math.abs(moved.x - fixed.x),
    heightMm: Math.abs(moved.y - fixed.y),
    rotationDeg: box.rotationDeg,
  }
}

/** The box after side `index` (bottom, right, top, left) was dragged to `point`. */
function resizeSide(box: PdfMarkupBox, index: number, point: Point2): PdfMarkupBox {
  const local = pageToBox(box, point)
  const min = MARKUP_GRIP_POLICY.minBoxMm
  const horizontal = index === 1 || index === 3
  const sign = index === 1 || index === 2 ? 1 : -1
  const half = horizontal ? box.widthMm / 2 : box.heightMm / 2
  const fixed = -sign * half
  const along = horizontal ? local.x : local.y
  const moved = fixed + sign * Math.max(min, sign * (along - fixed))
  const mid = (fixed + moved) / 2
  return {
    center: boxToPage(box, horizontal ? { x: mid, y: 0 } : { x: 0, y: mid }),
    widthMm: horizontal ? Math.abs(moved - fixed) : box.widthMm,
    heightMm: horizontal ? box.heightMm : Math.abs(moved - fixed),
    rotationDeg: box.rotationDeg,
  }
}

/**
 * The turn in degrees, measured from straight up, that makes a rotate grip about `center` face
 * `point` (Shift: in `MARKUP_GRIP_POLICY.rotateStepDeg` steps); null when the pointer is on the
 * centre. Not normalized.
 */
export function rotationToPointer(center: Point2, point: Point2, shiftKey: boolean): number | null {
  const dx = point.x - center.x
  const dy = point.y - center.y
  if (Math.hypot(dx, dy) < 1e-6) return null
  const degrees = (Math.atan2(dy, dx) * 180) / Math.PI - 90
  if (!shiftKey) return degrees
  const step = MARKUP_GRIP_POLICY.rotateStepDeg
  return Math.round(degrees / step) * step
}

/** The box turned so its top side faces `point` (Shift: in `rotateStepDeg` steps). */
function rotateBox(box: PdfMarkupBox, point: Point2, shiftKey: boolean): PdfMarkupBox | null {
  const degrees = rotationToPointer(box.center, point, shiftKey)
  return degrees === null ? null : { ...box, rotationDeg: normalizeDegrees(degrees) }
}

/** The box edited by a box grip, or null when `key` is no box grip. */
export function editBox(
  box: PdfMarkupBox,
  key: MarkupGripKey,
  point: Point2,
  pointer: MarkupGripPointer,
  keepRatio = false,
): PdfMarkupBox | null {
  if (key === 'move') return { ...box, center: { ...point } }
  if (key === 'rotate') return rotateBox(box, point, !!pointer.shiftKey)
  if (key.startsWith('corner-'))
    return resizeCorner(box, Number(key.slice(7)), point, keepRatio && !pointer.shiftKey)
  if (key.startsWith('side-')) return resizeSide(box, Number(key.slice(5)), point)
  return null
}

/**
 * The geometry grip `key` of `markup` makes at `point` (page mm); null when the grip does not belong to the markup or gives no
 * edit there. A new object; the markup is not changed.
 */
export function markupGripEdit(
  markup: PdfMarkup,
  key: MarkupGripKey,
  point: Point2,
  pointer: MarkupGripPointer,
): PdfMarkupGeometry | null {
  if (markup.locked) return null
  switch (markup.kind) {
    case 'measure-polylength':
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      return measureChainGripEdit(markup, key, point)
    case 'measure-count':
      return countGripEdit(markup, key, point, !!pointer.shiftKey, pointer.countAlignRad ?? null)
    case 'rectangle':
    case 'ellipse':
    case 'stamp':
    case 'image': {
      const box = editBox(markup.geometry.box, key, point, pointer, markupKeepsRatio(markup))
      return box ? { ...structuredClone(markup.geometry), box } : null
    }
    case 'text-box':
    case 'callout': {
      const leader = leaderGripEdit(markup.geometry, key, point)
      if (leader) return leader
      // Moving, resizing or turning the box carries each knee with its side's midpoint (L4); the
      // tips stay on what they point at.
      const box = editBox(markup.geometry.box, key, point, pointer)
      return box ? withFrameBox(structuredClone(markup.geometry), box) : null
    }
    case 'line':
    case 'arrow': {
      if (key !== 'start' && key !== 'end') return null
      return { ...structuredClone(markup.geometry), [key]: { ...point } }
    }
    case 'polyline':
    case 'polygon':
    case 'cloud': {
      if (!key.startsWith('vertex-')) return null
      const index = Number(key.slice(7))
      const points = markup.geometry.points.map((p) => ({ ...p }))
      if (!Number.isInteger(index) || index < 0 || index >= points.length) return null
      // A polyline's or polygon's arc keeps its bulge.
      points[index] = { ...points[index], x: point.x, y: point.y }
      return { ...structuredClone(markup.geometry), points }
    }
    case 'note':
      // The popup follows the icon.
      return key === 'anchor'
        ? {
            ...markup.geometry,
            anchor: { ...point },
            popup: popupMovedWith(markup.geometry.popup, markup.geometry.anchor, point),
          }
        : null
    case 'link': {
      const geometry = structuredClone(markup.geometry)
      if (geometry.shape !== 'polygon') {
        const box = editBox(geometry.box, key, point, pointer)
        return box ? { ...geometry, box } : null
      }
      if (!key.startsWith('vertex-')) return null
      const index = Number(key.slice(7))
      if (!Number.isInteger(index) || index < 0 || index >= geometry.points.length) return null
      geometry.points[index] = { ...point }
      return geometry
    }
    default:
      return null
  }
}

/**
 * Where a dragged grip's angle is measured from (editing follows the snap menu's angle and Shift as
 * drawing does): the fixed point the grip's segment starts at and the segment before it (angle
 * base, parallel, equal length), the builder's rule for sketch vertices (`dragPoint` of
 * `src/editor/sketch/grip-edit.ts`): the previous vertex, or the next for the first vertex of an
 * open chain, the last of a closed one. Null when the grip has no segment.
 */
export interface MarkupGripAnchor {
  from: Point2
  previousSegment: { start: Point2; end: Point2 } | null
}

function chainAnchor(
  points: readonly Point2[],
  index: number,
  closed: boolean,
): MarkupGripAnchor | null {
  const count = points.length
  if (!Number.isInteger(index) || index < 0 || index >= count || count < 2) return null
  const at = (i: number): Point2 => ({ x: points[i].x, y: points[i].y })
  const neighbor = index > 0 ? index - 1 : closed ? count - 1 : 1
  const beyond = index > 1 ? index - 2 : closed ? (index === 1 ? count - 1 : count - 2) : null
  return {
    from: at(neighbor),
    previousSegment:
      beyond !== null && beyond !== index && beyond !== neighbor
        ? { start: at(beyond), end: at(neighbor) }
        : null,
  }
}

export function markupGripAnchor(
  markup: PdfMarkup,
  key: MarkupGripKey,
  point?: Point2,
): MarkupGripAnchor | null {
  const vertex = /^vertex-(\d+)$/.exec(key)
  const cutout = /^cutout-(\d+)-(\d+)$/.exec(key)
  switch (markup.kind) {
    case 'line':
    case 'arrow': {
      if (key !== 'start' && key !== 'end') return null
      const fixed = key === 'start' ? markup.geometry.end : markup.geometry.start
      return { from: { ...fixed }, previousSegment: null }
    }
    case 'polyline':
      return vertex ? chainAnchor(markup.geometry.points, Number(vertex[1]), false) : null
    case 'polygon':
    case 'cloud':
      return vertex ? chainAnchor(markup.geometry.points, Number(vertex[1]), true) : null
    case 'link':
      return vertex && markup.geometry.shape === 'polygon'
        ? chainAnchor(markup.geometry.points, Number(vertex[1]), true)
        : null
    case 'measure-polylength':
      return vertex ? chainAnchor(markup.geometry.points, Number(vertex[1]), false) : null
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone': {
      if (vertex) return chainAnchor(markup.geometry.loops[0], Number(vertex[1]), true)
      const loop = cutout ? markup.geometry.loops[Number(cutout[1]) + 1] : undefined
      return loop && cutout ? chainAnchor(loop, Number(cutout[2]), true) : null
    }
    case 'text-box':
    case 'callout': {
      // A tip from the point before it on its leader (the knee, or the box side it leaves); a knee
      // from the middle of the side its landing leaves, so Shift keeps the landing straight: the
      // side the knee at `point` would take, else its own.
      const target = leaderGripTarget(key)
      if (!target) return null
      if (target.tip === null) {
        if (!markup.geometry.leaders.some((b) => b.side === target.side)) return null
        const { box } = markup.geometry
        const side = point ? nearestBoxSide(box, point) : target.side
        return { from: boxSideMidpoint(box, side), previousSegment: null }
      }
      const line = leaderLines(markup.geometry).find(
        (l) => l.side === target.side && l.tipIndex === target.tip,
      )
      if (!line || line.points.length < 2) return null
      const before = line.points.at(-2)!
      return {
        from: { ...before },
        previousSegment:
          line.points.length > 2 ? { start: { ...line.points[0] }, end: { ...before } } : null,
      }
    }
    default:
      return null
  }
}

/**
 * How a grip's dragged point snaps: `point` to the other markups and the drawing as a drawn point,
 * `moving` by the markup's own points as a body drag (the move grip), `ray` as Rotate's ray from
 * the center (the rotate grip).
 */
export const gripSnapMode = (key: MarkupGripKey): 'point' | 'moving' | 'ray' =>
  key === 'move' ? 'moving' : key === 'rotate' || key.startsWith('turn-') ? 'ray' : 'point'

/**
 * The point a `ray` grip turns about: a box's center for its rotate grip, a count point for its
 * turn grip; null for another grip.
 */
export function gripTurnCenter(markup: PdfMarkup, key: MarkupGripKey): Point2 | null {
  if (key === 'rotate') {
    const box = markupBox(markup)
    return box ? { ...box.center } : null
  }
  return countTurnCenter(markup, key)
}

/** A grip that is clicked, not dragged: a polylength's `+` Continue handle. */
export const isClickOnlyGrip = (key: MarkupGripKey): boolean =>
  key === 'continue-start' || key === 'continue-end'
