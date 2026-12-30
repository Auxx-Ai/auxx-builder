/**
 * The policy every body-drag snap shares with the point tools: the drags keep their own algorithms
 * (per-axis alignment, scalars, point locks) and read the same scope, relevance and radii.
 *
 * - **Scope** (O2): only what the view shows attracts, the view's candidates (`planCandidateIds`);
 *   Alt suspends (`master: false` in the gesture's settings).
 * - **Radii** (O3): 8 px attract, 12 px release (`SNAP_RELEASE_FACTOR`), in millimetres from the
 *   view scale; a held target lets go at the release radius.
 * - **Relevance** (S5, O6): a `normal` or `low` target wins only when no target of a higher class
 *   lies within the radius (fallback, never removed).
 *
 * Pure.
 */
import { SNAP_RELEASE_FACTOR, snapRadius } from '../../../config/editor-policy'
import type { InferenceGuide, SnapRelevance } from '../inference'
import type { SnapSettings } from '../settings'
import type { Point2 } from '../../../geometry/vec2'

/** Lower ranks first: `high` 0, `normal` 1, `low` 2 (absent: `high`). */
export const relevanceRank = (relevance: SnapRelevance | null | undefined): number =>
  relevance === 'low' ? 2 : relevance === 'normal' ? 1 : 0

/** The attract and release radii of a drag, in millimetres. */
export interface DragSnapRadii {
  attractMm: number
  releaseMm: number
}

/** The radii from an attraction radius already in millimetres (`snapRadius(mmPerPx)`). */
export const dragRadiiOf = (attractMm: number): DragSnapRadii => {
  const attract = Number.isFinite(attractMm) && attractMm > 0 ? attractMm : 0
  return { attractMm: attract, releaseMm: attract * SNAP_RELEASE_FACTOR }
}

/** The radii at a view scale (millimetres per pixel), wider for touch (`pointerPolicy`). */
export const dragSnapRadii = (mmPerPx: number, pointerType?: string): DragSnapRadii =>
  dragRadiiOf(snapRadius(mmPerPx, pointerType))

/** The reach of a target: the release radius while it is held, else the attract radius. */
export const dragReach = (radii: DragSnapRadii, held: boolean): number =>
  held ? radii.releaseMm : radii.attractMm

/** Snapping is suspended: the master switch off, or Alt held (`gestureSnapSettings`). */
export const dragSnapSuspended = (settings?: Pick<SnapSettings, 'master'> | null): boolean =>
  settings?.master === false

/**
 * What a drag snaps to (O2): `candidateIds` the records the view shows (null: no view list, the
 * drag's own fallback), `relevanceOf` a record's class in the view (absent: the drag's default).
 */
export interface DragSnapScope {
  candidateIds?: Iterable<string> | null
  relevanceOf?: ((id: string) => SnapRelevance | undefined) | null
}

/**
 * Of candidates within reach, whether `a` beats `b`: the better relevance class first (the
 * fallback rule), then the held one, then the smaller error (ties within `tieMm` go to `b`, the
 * earlier).
 */
export function dragCandidateBeats(
  a: { rank: number; held: boolean; error: number },
  b: { rank: number; held: boolean; error: number },
  tieMm = 1e-9,
): boolean {
  if (a.rank !== b.rank) return a.rank < b.rank
  if (a.held !== b.held) return a.held
  return Math.abs(a.error) < Math.abs(b.error) - tieMm
}

/**
 * The guide of a point lock (a dragged point locked onto target point `at`, `key`): zero length,
 * kind `endpoint`; the guide layer draws it as the endpoint glyph (`placementGuideDrawing`), so
 * the drags' existing guide channels carry it.
 */
export const pointLockGuide = (at: Point2, key: string): InferenceGuide => ({
  start: at,
  end: at,
  kind: 'endpoint',
  sourceId: key,
})

/** Whether `guide` is a point lock (`pointLockGuide`). */
export const isPointLockGuide = (guide: { start: Point2; end: Point2; kind?: string }): boolean =>
  guide.kind === 'endpoint' && guide.start.x === guide.end.x && guide.start.y === guide.end.y
