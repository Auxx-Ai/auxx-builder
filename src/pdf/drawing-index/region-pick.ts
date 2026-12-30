/**
 * Pick region in the slab region review (stage 1): a click in a face fills it with the page's edges
 * (`pickRegion`, `../drawing/regions.ts`); a face that leaks shows where and is closed by chords
 * ("Close gaps up to N m") or by edges the user draws; accepting makes an Area as a proposal would.
 * Pure, but for the correction log in `localStorage`.
 *
 * - **Thickness (R6):** the callout read inside the face (its dot or its text), else the group of
 *   the proposal selected in the strip, else the user's choice in the strip's Pick row.
 * - **Ids:** `pick:<page>:<hash of the outline>`; picks are not index entries, so accepting one
 *   again makes another Area.
 */
import { conditionSizes } from '../model/measurement-type'
import type { Point2 } from '../../geometry/vec2'

import { ringHolds } from '../drawing/region-raster'
import type { RegionPick } from '../drawing/regions'
import type { PdfDocument } from '../model/document'
import type { IndexedPageOpening, IndexedPageRegion } from './index-view'
import { hashText } from './passes'
import {
  groupKey,
  type RegionProposal,
  regionLevel,
  type ThicknessGroup,
  thicknessText,
} from './region-review'
import { planRegionTakeoff, type RegionTakeoffPlan } from './region-takeoff'

/** Close gaps up to this by default, m (`REGION_CLOSING.maxChordRealMm`). */
export const PICK_DEFAULT_GAP_M = 1.8

/** A face picked and not yet accepted. */
export interface RegionPickState {
  pageId: string
  at: Point2
  outline: Point2[]
  status: 'closed' | 'open'
  leaks: Point2[]
  continues: { sheet: string | null }[]
  /** Gaps closed up to this, m; null: none closed. */
  gapsM: number | null
  /** Edges drawn by the user, page mm. */
  edges: { a: Point2; b: Point2 }[]
  /** The callout read inside the face (R6), or null. */
  from: { text: string; role: RegionProposal['role']; thicknessMm: number } | null
  /** The user's choice: `group:<key>`, or an area condition's id; null: from the callout. */
  choice: string | null
}

/** The callout of `regions` inside `outline` on `pageId` (its dot, else its text), or null. */
export function calloutInFace(
  regions: readonly IndexedPageRegion[],
  pageId: string,
  outline: readonly Point2[],
): RegionPickState['from'] {
  if (outline.length < 3) return null
  for (const region of regions) {
    if (region.pageId !== pageId || region.role === 'ignore' || region.thicknessMm === null)
      continue
    const text = {
      x: (region.boxMm.minX + region.boxMm.maxX) / 2,
      y: (region.boxMm.minY + region.boxMm.maxY) / 2,
    }
    if ((region.dot && ringHolds(outline, region.dot)) || ringHolds(outline, text))
      return { text: region.text, role: region.role, thicknessMm: region.thicknessMm }
  }
  return null
}

/** The pick state of a fill result at `at`, keeping what the user chose and drew. */
export function pickStateOf(
  result: RegionPick,
  pageId: string,
  at: Point2,
  regions: readonly IndexedPageRegion[],
  previous: Pick<RegionPickState, 'gapsM' | 'edges' | 'choice'> | null,
): RegionPickState {
  const { candidate } = result
  return {
    pageId,
    at,
    outline: candidate.outline,
    status: candidate.status,
    leaks: result.leaks,
    continues: candidate.continues,
    gapsM: previous?.gapsM ?? null,
    edges: previous?.edges ?? [],
    from: calloutInFace(regions, pageId, candidate.outline),
    choice: previous?.choice ?? null,
  }
}

/** The choice a pick is accepted with: the user's, the callout's group, else the selected group. */
export function pickChoice(pick: RegionPickState, selected: RegionProposal | null): string | null {
  if (pick.choice) return pick.choice
  if (pick.from) return `group:${groupKey(pick.from.role, pick.from.thicknessMm)}`
  if (selected) return `group:${groupKey(selected.role, selected.thicknessMm, selected.text)}`
  return null
}

/**
 * The takeoff of an accepted pick (one Area, as a proposal's): the choice's group (its condition
 * by the review's mapping, its tint) or the condition chosen. A string: why it cannot be accepted.
 */
export function pickTakeoff(
  document: PdfDocument,
  pick: RegionPickState,
  choice: string | null,
  groups: readonly ThicknessGroup[],
  mapping: Readonly<Record<string, string>>,
  openings: readonly IndexedPageOpening[],
  options: { author: string; now: string },
): RegionTakeoffPlan | string {
  if (pick.status !== 'closed' || pick.outline.length < 3)
    return 'The picked region is open: close its gaps or draw the missing edge first.'
  if (!choice) return 'Choose a thickness or a condition for the picked region.'
  let role: RegionProposal['role'] = 'slab'
  let thicknessMm: number | null = 0
  let conditionId: string | undefined
  let tint: string | undefined
  let text: string
  if (choice.startsWith('group:')) {
    const key = choice.slice('group:'.length)
    const group = groups.find((item) => item.key === key)
    const from = pick.from
    if (group) {
      role = group.role
      thicknessMm = group.thicknessMm
      tint = group.tint
      conditionId = mapping[key]
      text = group.proposals[0]?.text ?? group.label
    } else if (from && groupKey(from.role, from.thicknessMm) === key) {
      role = from.role
      thicknessMm = from.thicknessMm
      text = from.text
    } else return 'That thickness is no longer in the review.'
  } else {
    const type = document.records.measurementTypes.find((item) => item.id === choice)
    if (!type || type.kind !== 'measure-area') return 'Choose an area condition.'
    conditionId = type.id
    thicknessMm = conditionSizes(type, document.records).depthMm ?? 0
    text = type.name
  }
  text ||= thicknessMm === null ? role : `${thicknessText(thicknessMm)} ${role}`
  const outlineKey = pick.outline.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';')
  const entryId = `pick:${pick.pageId}:${hashText(outlineKey).slice(0, 12)}`
  const region: IndexedPageRegion = {
    id: entryId,
    pageId: pick.pageId,
    text,
    role,
    thicknessMm,
    boxMm: { minX: pick.at.x, minY: pick.at.y, maxX: pick.at.x, maxY: pick.at.y },
    dot: pick.at,
    leader: [],
    arrows: [],
    candidates: [{ outline: pick.outline, status: 'closed', closedBy: [], chords: [], gaps: [] }],
    confidence: 1,
  }
  const proposal: RegionProposal = {
    entryId,
    documentId: document.documentId,
    pageId: pick.pageId,
    text,
    role,
    thicknessMm,
    confidence: 1,
    level: regionLevel(1),
    region,
    rejected: false,
    markupId: null,
  }
  return planRegionTakeoff(
    document,
    [
      {
        proposal,
        outline: pick.outline,
        ...(conditionId ? { conditionId } : {}),
        ...(tint ? { tint } : {}),
      },
    ],
    openings,
    options,
  )
}

// ── Correction log (R13) ─────────────────────────────────────────────────────────────────────

/** One correction of the review: what the user did that the pass did not (R13, log only). */
export interface RegionReviewLogEntry {
  at: string
  documentId: string
  pageId: string
  /**
   * `ignore`: Not an edge or Ignore similar; `merge`: rooms merged in the review of Detect rooms
   * and walls; `split`: a room cut in two there.
   */
  kind: 'pick' | 'adjust' | 'reject' | 'ignore' | 'merge' | 'split'
  /** The callout's words, or the pick's thickness; an ignore: what was ignored. */
  text: string
  /**
   * Pick: open, gaps closed, edges drawn; adjust and reject: the proposal's level; an ignore: its
   * scope (`lines`, `page`, `set`) and the lines' class.
   */
  detail: string
  /** An ignore: the lines' signature (shape hash or style), so tuning sees what users ignore. */
  signature?: string
}

const LOG_KEY = 'auxx.regionReviewLog'
/** The log keeps the newest entries only. */
export const REGION_REVIEW_LOG_MAX = 500

/** Adds `entries` to the local correction log (nothing reads it yet; for tuning, R13). */
export function logRegionCorrections(entries: readonly RegionReviewLogEntry[]): void {
  if (!entries.length || typeof localStorage === 'undefined') return
  try {
    const known = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]') as RegionReviewLogEntry[]
    const next = [...(Array.isArray(known) ? known : []), ...entries].slice(-REGION_REVIEW_LOG_MAX)
    localStorage.setItem(LOG_KEY, JSON.stringify(next))
  } catch {
    // A full or blocked store loses the log, never the review.
  }
}

/** The local correction log, oldest first. */
export function regionCorrections(): RegionReviewLogEntry[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const known = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]')
    return Array.isArray(known) ? known : []
  } catch {
    return []
  }
}
