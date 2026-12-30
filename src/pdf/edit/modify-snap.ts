/**
 * How a running Move, Copy, Array, Rotate, Scale or Mirror on markups snaps its pointer (Array and
 * Mirror). Pure: the overlay passes the cursor and the tab's point snap, and gets the pointer the
 * tool's machine takes with the marks to draw.
 *
 * - **Own geometry as targets (E4):** every pick snaps to the selection's own geometry (the
 *   committed geometry supplies the snap points, as in the builder), except Move's destination,
 *   whose original goes away.
 * - **Destination by any own point:** Move and Copy land by the base point or by any own point of
 *   the members (`pdfSnapMovingPoints`), the base point first on a tie. While the angle setting
 *   holds lines hard (Orthogonal, or Shift), the destination keeps its direction from the base
 *   point instead.
 * - **Rotate's ray:** through a snapped point, parallel to a segment, or on the angle increments
 *   (`pdfSnapRay`).
 * - **Mirror's picked axis:** the straight edge under the cursor, a markup's, a measurement's, a
 *   linework line or a page edge (`pdfPickAxis`); the drawn axis takes two point picks.
 * - **A line tool's pick** (Trim/Extend, Split, Offset, Align): the markup segment under the
 *   cursor, or a linework line or page edge (`PdfPointSnap.fixedLines`, `pdfLinePickAt`); the point
 *   is the nearest point on it. Tab and Shift+Tab step through the overlapping picks under the
 *   cursor (`PdfLinePickCycle`, held by the host).
 */
import type { ModifyPointer } from '../../editor/actions/modify-contracts'
import type { SnapTargets } from '../../editor/snap/inference'
import type { SnapGlyph } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import {
  capMovingPoints,
  pdfSnapRadius,
  type PdfMovingPoint,
  type PdfPointSnap,
  type PdfPointSnapQuery,
} from '../snap/provider'
import { type PdfLinePick, type PdfLinePickCycle, pdfLinePickAt } from './line-pick'
import {
  type MarkupModifySession,
  markupModifyMemberIds,
  markupModifyWants,
} from './modify-session'

/** What the next pointer sample of a session is snapped as. */
export type MarkupModifySnapPlan =
  | { kind: 'none' }
  /** Mirror's picked axis: a straight edge under the cursor. */
  | { kind: 'edge' }
  /** A line tool's pick: the markup segment, linework line or page edge under the cursor. */
  | { kind: 'line' }
  | {
      kind: 'point'
      /** The placed base point or origin the pick is measured from; null: the first pick. */
      from: Point2 | null
      /** The markups left out of the targets. */
      exceptIds: readonly string[]
      /** A destination that may land by any own point of the members (Move, Copy). */
      moving: boolean
    }
  | { kind: 'ray'; origin: Point2; reference: Point2 | null; exceptIds: readonly string[] }

const NONE: readonly string[] = Object.freeze([])

/** The snap of the session's current step (E4). */
export function markupModifySnapPlan(session: MarkupModifySession): MarkupModifySnapPlan {
  const wants = markupModifyWants(session)
  if (wants.kind === 'ray')
    return { kind: 'ray', origin: wants.from, reference: wants.reference, exceptIds: NONE }
  if (wants.kind === 'edge') return { kind: 'edge' }
  if (wants.kind === 'line') return { kind: 'line' }
  if (wants.kind !== 'point') return { kind: 'none' }
  const destination =
    (session.tool === 'move' || session.tool === 'copy' || session.tool === 'array') &&
    wants.from !== null
  return {
    kind: 'point',
    from: wants.from,
    // Move's original goes away; a copy's, and what Rotate and Scale turn or size, stays a reference.
    exceptIds: destination && session.tool === 'move' ? markupModifyMemberIds(session) : NONE,
    moving: destination,
  }
}

/**
 * The own snap points of the session's members (E1), shown as markers while a pick runs and used
 * by Move's and Copy's destination; more than the cap: the corners and center of their bounds.
 */
export function markupModifyOwnPoints(
  document: PdfDocument,
  ids: readonly string[],
  snap: Pick<PdfPointSnap, 'ownPoints'>,
): PdfMovingPoint[] {
  if (!ids.length) return []
  const wanted = new Set(ids)
  const points = document.records.markups
    .filter((markup) => wanted.has(markup.id))
    .flatMap((markup) => snap.ownPoints(document, markup))
  return capMovingPoints(points)
}

/** The key of the base point among a destination's moving points. */
export const MODIFY_BASE_POINT_KEY = 'base'

export interface MarkupModifySnapped {
  /** The pointer for `markupModifyPointer`, without its phase (a line tool's with its pick). */
  pointer: Omit<ModifyPointer, 'phase'> & { pick?: PdfLinePick }
  /** Where the glyph is drawn (the snapped point; an own point that landed). */
  glyphAt: Point2
  glyph: SnapGlyph | null
  guides: readonly { start: Point2; end: Point2 }[]
  /** The own points that snapped or aligned (keys of `own`). */
  activeKeys: readonly string[]
  message: string | null
  /**
   * What a tracker observes of a plain point pick (snap tracking): the snapped point with its glyph
   * and key, and the targets it snapped among; null for a ray, a move by own points and a Tab
   * choice.
   */
  observed: {
    inference: { point: Point2; glyph: SnapGlyph | null; targetKey: string | null }
    targets: SnapTargets | null
  } | null
}

/**
 * Snaps the cursor of `query` for the plan's step. `own`: the members' own points
 * (`markupModifyOwnPoints`), where they are before the edit.
 */
export function snapMarkupModifyPointer(
  plan: Exclude<MarkupModifySnapPlan, { kind: 'none' }>,
  snap: PdfPointSnap,
  query: Omit<PdfPointSnapQuery, 'exceptIds' | 'from'>,
  own: readonly PdfMovingPoint[] = [],
  lines: PdfLinePickCycle | null = null,
): MarkupModifySnapped {
  if (plan.kind === 'line') {
    const lineQuery = {
      document: query.document,
      pageId: query.pageId,
      point: query.point,
      radiusMm: pdfSnapRadius(query),
      ...(query.hiddenLayerIds ? { hiddenLayerIds: query.hiddenLayerIds } : {}),
    }
    // Tab steps through the overlapping picks under the cursor (`lines`, held by the host).
    const pick = lines
      ? lines.pick(lineQuery, snap.fixedLines(query), query.mmPerPixel, query.cycle ?? 0).pick
      : pdfLinePickAt(lineQuery, snap.fixedLines(query))
    return {
      // The cursor itself: Offset reads its side from it; the pick holds the point on the line.
      pointer: {
        point: query.point,
        ...(pick ? { pick, label: pick.kind === 'fixed' ? pick.label : 'Markup edge' } : {}),
      },
      glyphAt: pick?.point ?? query.point,
      glyph: pick ? 'nearest' : null,
      // The picked segment, drawn whole as a guide.
      guides: pick ? [{ start: pick.start, end: pick.end }] : [],
      activeKeys: [],
      message: null,
      observed: null,
    }
  }
  if (plan.kind === 'edge') {
    const axis = snap.axis(query)
    return {
      pointer: {
        point: axis?.point ?? query.point,
        ...(axis ? { edge: { start: axis.start, end: axis.end }, label: axis.label } : {}),
      },
      glyphAt: axis?.point ?? query.point,
      glyph: axis ? 'nearest' : null,
      // The picked line, drawn whole as a guide.
      guides: axis ? [{ start: axis.start, end: axis.end }] : [],
      activeKeys: [],
      message: null,
      observed: null,
    }
  }
  const exceptIds = new Set(plan.exceptIds)
  if (plan.kind === 'ray') {
    const ray = snap.ray({ ...query, exceptIds }, plan.origin, plan.reference)
    return {
      pointer: {
        point: ray.point,
        ...(ray.label ? { label: ray.label } : {}),
        ...(ray.direction
          ? {
              ray: {
                direction: ray.direction,
                key: ray.key,
                ...(ray.radians !== undefined ? { radians: ray.radians } : {}),
              },
            }
          : {}),
      },
      glyphAt: ray.point,
      glyph: ray.glyph,
      guides: ray.guides,
      activeKeys: [],
      message: ray.message,
      observed: null,
    }
  }
  const { from } = plan
  // A Tab choice is a choice of the base point's target: it is kept over the own points.
  const tabbed = !!query.cycle || (query.cycle === 0 && snap.cycling())
  if (plan.moving && from && !tabbed && !query.free && !snap.constrained({ shift: query.shift })) {
    const {
      point: cursor,
      free: _free,
      shift: _shift,
      previousSegment: _previous,
      acquired: _acquired,
      cycle: _cycle,
      ...page
    } = query
    const moved = snap.moving(
      { ...page, exceptIds },
      [{ key: MODIFY_BASE_POINT_KEY, point: from }, ...own],
      { x: cursor.x - from.x, y: cursor.y - from.y },
    )
    if (moved.glyph && moved.point)
      return {
        pointer: {
          point: { x: from.x + moved.delta.x, y: from.y + moved.delta.y },
          ...(moved.label ? { label: moved.label } : {}),
        },
        glyphAt: moved.point,
        glyph: moved.glyph,
        guides: moved.guides,
        activeKeys: moved.winner ? [moved.winner] : [],
        message: moved.message,
        observed: null,
      }
  }
  // A point: measured from the placed base point or origin, it follows the angle setting.
  const snapped = snap({
    ...query,
    exceptIds,
    ...(from ? { from } : { shift: undefined }),
  })
  return {
    pointer: { point: snapped.point, ...(snapped.label ? { label: snapped.label } : {}) },
    glyphAt: snapped.point,
    glyph: snapped.glyph ?? null,
    guides: snapped.guides ?? [],
    activeKeys: [],
    message: snapped.message ?? null,
    observed: snapped.cycled
      ? null
      : {
          inference: {
            point: snapped.point,
            glyph: snapped.glyph ?? null,
            targetKey: snapped.targetKey ?? null,
          },
          targets: snapped.targets ?? null,
        },
  }
}
