/**
 * Grips and point edits of a count (P3-j): one grip per point, dragged to move that point; Delete
 * on selected points removes those points only, and deleting the last point deletes the markup.
 * Pure; page mm. The grip layer (`src/pdf/edit`) draws the grips and saves a drag with
 * `setMarkupGeometriesMutation`; the app's Delete with points selected runs
 * `deleteCountPointsMutation`.
 *
 * Sized counts: a Rectangular count's point also has a round turn grip beyond its footprint's far
 * side (as a box's rotate grip, `turn-<index>`), which sets that point's rotation; every edit keeps
 * `rotations` and `marks` aligned with `points` (`model/count-geometry.ts`).
 */
import type { Point2 } from '../../../../geometry/vec2'
import type { HistoryMutation } from '../../../../shell/history/document-history'
import {
  deleteMarkupsMutation,
  markupById,
  refuse,
  refuseLocked,
  setMarkupGeometriesMutation,
  type MarkupCommandOptions,
} from '../../../commands/markups'
import { outlineHalfLength, registeredCountOutlines } from '../../../measure/count-outlines'
import {
  countGeometryWithout,
  countGeometryWithPointAt,
  countGeometryWithValues,
  normalizeCountRotation,
} from '../../../model/count-geometry'
import type { PdfDocument } from '../../../model/document'
import type { PdfMarkup, PdfMarkupGeometry } from '../../../model/markup'
import { snapToLineAngle } from './count-placement'

export interface PdfCountPointGrip {
  key: `point-${number}` | `turn-${number}`
  point: Point2
  label: string
  shape?: 'round'
  cursor?: string
}

/** Layout of a count point's turn grip. */
export const COUNT_GRIP_POLICY = Object.freeze({
  /** Distance of the turn grip beyond the footprint's far side, CSS px (a box's rotate grip's). */
  turnOffsetPx: 22,
  /** A turn grip dragged with Shift turns in these steps, degrees. */
  turnStepDeg: 15,
})

type CountMarkup = Extract<PdfMarkup, { kind: 'measure-count' }>

/** Selected points of one count (the grip selection), by index. */
export interface PdfCountPointSelection {
  markupId: string
  indexes: readonly number[]
}

/**
 * One grip per point of an unlocked count, then a turn grip per point of a Rectangular count (as
 * last drawn, `registeredCountOutlines`) at `mmPerPixel` page mm per CSS pixel; none for other
 * kinds. A point without a scale has its turn grip beyond its symbol.
 */
export function countGrips(markup: PdfMarkup, mmPerPixel = 0): PdfCountPointGrip[] {
  if (markup.locked || markup.kind !== 'measure-count') return []
  const points = markup.geometry.points
  const moves = points.map((p, i) => ({
    key: `point-${i}` as const,
    point: { x: p.x, y: p.y },
    label: `Move count point ${i + 1}`,
  }))
  const sized = registeredCountOutlines(markup)
  if (sized?.shape !== 'rectangular' || sized.outlines.length !== points.length) return moves
  const turns = points.map((p, i): PdfCountPointGrip => {
    const outline = sized.outlines[i]
    const reach =
      (outline ? outlineHalfLength(outline) : sized.symbolSizeMm / 2) +
      COUNT_GRIP_POLICY.turnOffsetPx * mmPerPixel
    // The point's +Y side after its turn (a box's rotate grip stands above its top side).
    const rotation = markup.geometry.rotations?.[i] ?? 0
    return {
      key: `turn-${i}`,
      point: { x: p.x - Math.sin(rotation) * reach, y: p.y + Math.cos(rotation) * reach },
      label: `Rotate count point ${i + 1}`,
      shape: 'round',
      cursor: 'grab',
    }
  })
  return [...moves, ...turns]
}

/** The index of a count grip key of `prefix`, or -1. */
const gripIndex = (key: string, prefix: 'point' | 'turn', count: number): number => {
  const match = new RegExp(`^${prefix}-(\\d+)$`).exec(key)
  const index = match ? Number(match[1]) : -1
  return index >= 0 && index < count ? index : -1
}

/** The point a count's turn grip `key` turns about, or null for another key. */
export function countTurnCenter(markup: PdfMarkup, key: string): Point2 | null {
  if (markup.kind !== 'measure-count') return null
  const index = gripIndex(key, 'turn', markup.geometry.points.length)
  return index < 0 ? null : { ...markup.geometry.points[index] }
}

/**
 * The count's geometry with point `key` moved to `to`, or with point `turn-<i>` turned so its grip
 * faces `to` (Shift: in `turnStepDeg` steps; else with Align to linework, `alignRad` the nearest
 * line's angle, onto that line's quarters within `alignGripSnapDeg`); null when the key is not its
 * grip. Rotations and marks stay aligned.
 */
export function countGripEdit(
  markup: PdfMarkup,
  key: string,
  to: Point2,
  shiftKey = false,
  alignRad: number | null = null,
): PdfMarkupGeometry | null {
  if (markup.locked || markup.kind !== 'measure-count') return null
  const geometry = markup.geometry
  const moved = gripIndex(key, 'point', geometry.points.length)
  if (moved >= 0) return countGeometryWithPointAt(geometry, moved, to)
  const turned = gripIndex(key, 'turn', geometry.points.length)
  if (turned < 0) return null
  const center = geometry.points[turned]
  const dx = to.x - center.x
  const dy = to.y - center.y
  if (Math.hypot(dx, dy) < 1e-6) return null
  let radians = Math.atan2(dy, dx) - Math.PI / 2
  if (shiftKey) {
    const step = (COUNT_GRIP_POLICY.turnStepDeg * Math.PI) / 180
    radians = Math.round(radians / step) * step
  } else if (alignRad !== null) radians = snapToLineAngle(radians, alignRad)
  return countGeometryWithValues(geometry, [turned], {
    rotationRad: normalizeCountRotation(radians),
  })
}

/** The points left after removing `indexes` (unknown indexes ignored). */
export function remainingCountPoints(
  points: readonly Point2[],
  indexes: readonly number[],
): Point2[] {
  const removed = new Set(indexes)
  return points.filter((_, i) => !removed.has(i)).map((p) => ({ ...p }))
}

export const NOT_A_COUNT_MESSAGE = 'Only a count’s points can be deleted one by one.'

/**
 * Deletes the selected points of a count as one undo step; with every point selected (or the last
 * one left) the markup itself is deleted. Refuses a locked count or another kind.
 */
export function deleteCountPointsMutation(
  selection: PdfCountPointSelection,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, selection.markupId)
    if (markup.kind !== 'measure-count') refuse(NOT_A_COUNT_MESSAGE)
    refuseLocked([markup])
    const geometry = (markup as CountMarkup).geometry
    // Each removed point takes its rotation and mark with it (SC7).
    const left = countGeometryWithout(geometry, selection.indexes)
    if (left.points.length === geometry.points.length) return
    if (!left.points.length) {
      deleteMarkupsMutation([markup.id])(candidate, base)
      return
    }
    setMarkupGeometriesMutation([{ id: markup.id, geometry: left }], options)(candidate, base)
  }
}
