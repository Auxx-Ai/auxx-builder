/**
 * One-dimensional snaps: a proposed scalar (an opening offset along its host, an edge's normal
 * travel) attracted to candidate values within the shared snap radius. Candidates belong to a snap
 * kind, so the master switch and the per-kind toggles apply as for point snaps. Nothing is saved.
 */
import { SNAP_RELEASE_FACTOR } from '../../config/editor-policy'
import { relevanceRank } from './drag/policy'
import type { SnapRelevance } from './inference'
import type { SnapKind, SnapSettings } from './settings'

export interface ScalarSnapCandidate<T = unknown> {
  /** Stable key, used for release hysteresis. */
  key: string
  value: number
  kind: SnapKind
  /** Lower wins among candidates whose errors tie (default 0). */
  rank?: number
  /**
   * Relevance class: a `normal` or `low` candidate wins only when no candidate of a higher class is
   * within reach. Absent: `high`.
   */
  relevance?: SnapRelevance
  /** Caller payload returned with the winner. */
  data?: T
}

export interface ScalarSnapRequest<T = unknown> {
  value: number
  /** Attraction radius in millimeters (`snapRadius(mmPerPixel)`). */
  radiusMm: number
  candidates: readonly ScalarSnapCandidate<T>[]
  /** Master and kinds; default every kind on. */
  settings?: Pick<SnapSettings, 'master' | 'kinds'>
  /** Key held from the previous event; it releases at `SNAP_RELEASE_FACTOR` × the radius. */
  previousKey?: string | null
  /** Errors closer than this tie and fall back to rank, then candidate order (default 1e-7 mm). */
  tieMm?: number
}

export interface ScalarSnap<T = unknown> {
  value: number
  candidate: ScalarSnapCandidate<T> | null
}

/**
 * The candidate with the smallest error within the radius, of the best relevance class within
 * reach. Ties (within `tieMm`) go to the lower rank, then to the earlier candidate; the held
 * candidate is preferred (within its class) within its release radius.
 */
export function snapScalar<T>(request: ScalarSnapRequest<T>): ScalarSnap<T> {
  const { value, radiusMm, settings } = request
  const none = { value, candidate: null }
  if (settings && !settings.master) return none
  if (!(radiusMm > 0)) return none
  const tie = request.tieMm ?? 1e-7
  let best: {
    candidate: ScalarSnapCandidate<T>
    error: number
    held: boolean
    relevance: number
  } | null = null
  for (const candidate of request.candidates) {
    if (settings && settings.kinds[candidate.kind] === false) continue
    const held = !!request.previousKey && candidate.key === request.previousKey
    const error = Math.abs(candidate.value - value)
    if (!(error <= radiusMm * (held ? SNAP_RELEASE_FACTOR : 1))) continue
    const relevance = relevanceRank(candidate.relevance)
    if (
      !best ||
      relevance < best.relevance ||
      (relevance === best.relevance &&
        ((held && !best.held) ||
          (held === best.held &&
            (error < best.error - tie ||
              (Math.abs(error - best.error) <= tie &&
                (candidate.rank ?? 0) < (best.candidate.rank ?? 0))))))
    )
      best = { candidate, error, held, relevance }
  }
  return best ? { value: best.candidate.value, candidate: best.candidate } : none
}
