/**
 * Parts: the saved part maker and the part id grammar. Part geometry is never saved (PRT2); it is
 * worked out from the source, the maker's layers and divisions, and read live edits. This file is
 * the contract every parts package builds against: change it only through the coordinator.
 */

import type { RecordBase } from './record-base'

/** The record kinds a maker can sit on (PRT5). Sweeps are `wallSweeps` and `hostedSweeps`. */
export const PART_SOURCE_COLLECTIONS = [
  'walls',
  'floors',
  'roofs',
  'ceilings',
  'foundations',
  'members',
  'wallSweeps',
  'hostedSweeps',
] as const
export type PartSourceCollection = (typeof PART_SOURCE_COLLECTIONS)[number]

/** One straight or arc segment of a division sketch, in the source's own frame, in mm (PRT1). */
export type PartSketchCurve =
  | { kind: 'line'; a: PartSketchPoint; b: PartSketchPoint }
  /** `bulge` as a sketch arc's: `tan(sweep / 4)`, positive counterclockwise. */
  | { kind: 'arc'; a: PartSketchPoint; b: PartSketchPoint; bulge: number }

/**
 * A point in the source's frame (PRT1):
 * - walls: `u` the distance along the location line from its start, `v` the elevation above the
 *   wall's base (its level plus base offset), both mm, seen from the exterior face;
 * - floors, roofs, ceilings, foundations: plan `u` = x, `v` = y in mm (world plan frame);
 * - members and sweeps: `u` along the axis or path from its start, `v` across (mm).
 */
export interface PartSketchPoint {
  u: number
  v: number
}

/** A divider profile on a division (PRT33): a profile family type swept along each cut edge. */
export interface PartDividerProfile {
  /** A `profile` family type id. */
  familyTypeId: string
  /** Saved only when true. */
  flipAcross?: true
  flipAlong?: true
  /** Offset of the profile across the division, mm; absent 0. */
  offsetMm?: number
  /** Revit's Edge Match; absent `none`. */
  edgeMatch?: 'none' | 'convex' | 'concave'
}

interface PartDivisionBase {
  /** Stable within the maker, never reused (PRT3): `max(existing) + 1`, starting at 1. */
  id: number
  /** The gap removed across the full thickness at each cut, mm; absent 0. */
  gapMm?: number
  profile?: PartDividerProfile
}

/** A division sketched in the source's frame (PRT1): open curves that cut across the source. */
export interface PartSketchDivision extends PartDivisionBase {
  kind: 'sketch'
  curves: PartSketchCurve[]
}

/** A division by intersecting references (PRT9): grids, levels and reference planes, by id. */
export interface PartReferenceDivision extends PartDivisionBase {
  kind: 'references'
  referenceIds: string[]
}

export type PartDivision = PartSketchDivision | PartReferenceDivision

/** The faces Edit Shape can offset (PRT11), by role, never by index. */
export const PART_FACES = ['top', 'bottom', 'start', 'end', 'exterior', 'interior'] as const
export type PartFace = (typeof PART_FACES)[number]

/** Per-part edits (PRT1), keyed by part key; only fields that differ from the default are saved. */
export interface PartEdit {
  /** Absent: by original. */
  materialId?: string
  excluded?: true
  /** mm, positive grows the part (PRT11). */
  faceOffsets?: Partial<Record<PartFace, number>>
  construction?: string
  /** Absent: the source's. */
  phaseCreated?: string
  phaseDemolished?: string
  mark?: string
  comments?: string
  /** Design step `structural-rebar`: the part's rebar cover types per face. */
  rebarCover?: import('./rebar-cover').RebarHostCover
}

/**
 * A part maker (PRT1). Exactly one of `hostId` (a source record) or `parentPartId` (a part id,
 * PRT12: parts of parts). A host has at most one maker; a part at most one child maker.
 */
export interface PartMaker extends RecordBase {
  id: string
  hostId?: string
  /** The record id at the root of a child maker's chain (PRT42: the reconciler's index). */
  rootHostId?: string
  parentPartId?: string
  /** Layer ids parts were created for; absent on members, sweeps and child makers. */
  layerIds?: string[]
  divisions: PartDivision[]
  /** Keyed by part key (`partKeyOf`); an orphaned key is kept (PRT4). */
  edits?: Record<string, PartEdit>
}

/** Parts visibility of a view (PRT6, Revit's `m_partsVisibility`); absent `original`. */
export const PARTS_VISIBILITIES = ['parts', 'original', 'both'] as const
export type PartsVisibility = (typeof PARTS_VISIBILITIES)[number]

// ── Part ids (PRT3, PRT32) ───────────────────────────────────────────────────────────────────

export const PART_MARKER = '#part:'
/** The layer slot of a part of a member or sweep (PRT3). */
export const NO_LAYER = '-'
/** The cell key of an undivided cell. */
export const WHOLE_CELL = 'all'

/** One side of one division: `d<id>+` or `d<id>-` (PRT3). */
export interface PartCellSide {
  divisionId: number
  side: '+' | '-'
}

/**
 * The cell key: the sides of the divisions that reach the cell, sorted by division id, joined by
 * `.`, then `~<n>` for the n-th separate solid when n ≥ 1 (PRT32; `~` in place of the plan's `#`,
 * since `#` marks a selection id's part marker). `all` when no division reaches it.
 */
export function cellKeyOf(sides: readonly PartCellSide[], component = 0): string {
  const base = sides.length
    ? [...sides]
        .sort((a, b) => a.divisionId - b.divisionId)
        .map((s) => `d${s.divisionId}${s.side}`)
        .join('.')
    : WHOLE_CELL
  return component > 0 ? `${base}~${component}` : base
}

/** The part key within one maker: `<layerId>/<cellKey>` (`-` for no layer). */
export function partKeyOf(layerId: string | undefined, cellKey: string): string {
  return `${layerId ?? NO_LAYER}/${cellKey}`
}

/** `<hostId>#part:<layerId>/<cellKey>` for a root maker; `<parentPartId>/<cellKey>` for a child. */
export function partIdOf(
  maker: Pick<PartMaker, 'hostId' | 'parentPartId'>,
  layerId: string | undefined,
  cellKey: string,
): string {
  if (maker.parentPartId) return `${maker.parentPartId}/${cellKey}`
  return `${maker.hostId}${PART_MARKER}${partKeyOf(layerId, cellKey)}`
}

export interface ParsedPartId {
  hostId: string
  /** `undefined` for `-`. */
  layerId: string | undefined
  /** Cell keys from the root maker down (length ≥ 1). */
  cellKeys: string[]
}

/** Parses a part id, or `undefined` if it is not one. Pure; checks no record. */
export function parsePartId(id: string): ParsedPartId | undefined {
  const at = id.indexOf(PART_MARKER)
  if (at <= 0) return undefined
  const hostId = id.slice(0, at)
  const rest = id.slice(at + PART_MARKER.length).split('/')
  if (rest.length < 2 || rest.some((s) => s === '')) return undefined
  const [layer, ...cellKeys] = rest
  return { hostId, layerId: layer === NO_LAYER ? undefined : layer, cellKeys }
}

/** The id of the part a child maker's part sits in: the id without its last cell key. */
export function parentPartIdOf(partId: string): string | undefined {
  const parsed = parsePartId(partId)
  if (!parsed || parsed.cellKeys.length < 2) return undefined
  return partId.slice(0, partId.lastIndexOf('/'))
}

export const isPartId = (id: string): boolean => parsePartId(id) !== undefined
