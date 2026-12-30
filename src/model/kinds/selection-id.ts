import { parseJoistId } from './joist-id'
import { parseShoreId } from './shore-id'
import { parsePartId } from '../parts'
/**
 * The one grammar of selection ids (point 3). A selection id is a record id, or a record id with
 * one part marker: a sketch segment (`<owner>#segment:<vertexId>`), a viewport's title
 * (`<viewport>#title`), a 3D object's child (`<object>#child:<childId>`), a railing's copy
 * (`<railing>#copy:<index>`, schema 109) or a stair's run, landing or support
 * (`<stair>#run:<runId>`, `#landing:<landingId>`, `#support:<runId>:<side>`, schema 112), or a part
 * (`<host>#part:<layer>/<cellKey>…`, design step `parts`). A group member's pick id
 * (`<member>#member`) is a pick id, not a selection id, but shares the grammar. Record ids never
 * contain `#`. Pure string parses: nothing here checks that a record exists.
 */

import type { SemanticReference } from '../relationships/types'
import {
  BAR_MARKER,
  CHILD_MARKER,
  COPY_MARKER,
  CONTINUOUS_RAIL_MARKER,
  CURTAIN_MARKER,
  CURTAIN_PART_KINDS,
  type CurtainPartKind,
  FEATURE_MARKER,
  LANDING_MARKER,
  LAYER_MARKER,
  LINKED_MARKER,
  MEMBER_MARKER,
  PART_MARKER,
  RUN_MARKER,
  SEGMENT_MARKER,
  SECTION_REFERENCE_MARKER,
  SUPPORT_MARKER,
  RANGE_MARKER,
  TITLE_MARKER,
  CROP_MARKER,
} from './selection-markers'

export {
  BAR_MARKER,
  barSelectionId,
  CHILD_MARKER,
  childSelectionId,
  COPY_MARKER,
  CONTINUOUS_RAIL_MARKER,
  CURTAIN_MARKER,
  CURTAIN_PART_KINDS,
  type CurtainPartKind,
  curtainPartSelectionId,
  FEATURE_MARKER,
  featureSelectionId,
  LANDING_MARKER,
  LAYER_MARKER,
  layerSelectionId,
  linkedElementSelectionId,
  MEMBER_MARKER,
  memberPickId,
  PART_MARKER,
  railingCopySelectionId,
  continuousRailSelectionId,
  RUN_MARKER,
  SEGMENT_MARKER,
  segmentSelectionId,
  stairLandingSelectionId,
  stairRunSelectionId,
  stairSupportSelectionId,
  SUPPORT_MARKER,
  TITLE_MARKER,
  titleSelectionId,
  CROP_MARKER,
  cropSelectionId,
} from './selection-markers'

export type SelectionPart =
  | { kind: 'segment'; vertexId: string }
  | { kind: 'section-reference'; viewerId: number }
  | { kind: 'title' }
  /** A view's crop region frame (`<viewId>#crop`). */
  | { kind: 'crop' }
  | { kind: 'child'; childId: string }
  | { kind: 'member' }
  | { kind: 'joist'; key: string }
  /** A generated part of a shoring layout (`<layoutId>#shore:…`). */
  | { kind: 'shore'; key: string }
  | { kind: 'layer'; layerId: string }
  | { kind: 'feature'; reference: SemanticReference }
  /** A railing's baluster, post or bracket copy by its station index (schema 109, SQ5). */
  | { kind: 'copy'; index: number }
  | { kind: 'continuous-rail'; componentId: string }
  /** A stair's run, landing or support (schema 112, S1); a support by its run and side. */
  | { kind: 'run'; runId: string }
  | { kind: 'landing'; landingId: string }
  | { kind: 'support'; runId: string; side: 'left' | 'right' | 'middle' }
  /** A wall's demolished length by its index. */
  | { kind: 'range'; index: number }
  /** An element of a linked design by its snapshot record id. */
  | { kind: 'linked'; recordId: string }
  /** A curtain wall's grid line, mullion or panel by its layout key. */
  | { kind: 'curtain'; part: CurtainPartKind; key: string }
  /**
   * A part of a source with a part maker (design step `parts`, PRT3): its layer (undefined for
   * `-`) and its cell keys from the root maker down.
   */
  | { kind: 'part'; layerId: string | undefined; cellKeys: string[] }
  /**
   * A bar of a rebar set by its index, or of an area or path system by its layer or slot key and
   * index.
   */
  | { kind: 'bar'; index: number; key?: string }

export interface ParsedSelection {
  /** The record id before the marker (the whole id when there is no part). */
  ownerId: string
  part?: SelectionPart
}

/** `id` without the suffix `marker`, or null when it does not end with it after a non-empty owner. */
function stripSuffix(id: string, marker: string): string | null {
  return id.length > marker.length && id.endsWith(marker) ? id.slice(0, -marker.length) : null
}

/** Owner and tail around an infix `marker`, or null without a non-empty owner and tail. */
function splitInfix(id: string, marker: string): [string, string] | null {
  const at = id.indexOf(marker)
  if (at <= 0 || at + marker.length >= id.length) return null
  return [id.slice(0, at), id.slice(at + marker.length)]
}

/**
 * The reference of a `#feature:` tail, or null when it is not one: the shape only (an owner, a
 * feature kind and id, a frame), since a feature with no saved identity (a mesh face) is still
 * selectable. Whether the reference resolves is the feature provider's question.
 */
function decodeReference(tail: string): SemanticReference | null {
  let value: unknown
  try {
    value = JSON.parse(decodeURIComponent(tail))
  } catch {
    return null
  }
  const object = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
  if (!object(value) || !object(value.owner) || !object(value.frame) || !object(value.feature))
    return null
  const { kind, id } = value.feature
  if (typeof value.owner.kind !== 'string' || typeof value.frame.kind !== 'string') return null
  return typeof kind === 'string' && typeof id === 'string' && id
    ? (value as unknown as SemanticReference)
    : null
}

/**
 * The owner and part of a selection id. Precedence: a feature marker (its owner may carry a part),
 * then as the three earlier parsers: a title suffix, then a member suffix, then the first segment
 * marker, then the first child marker.
 */
export function parseSelectionId(id: string): ParsedSelection {
  // Every marker (and the joist and shoring part markers) starts with `#`, which record ids never
  // hold: a plain record id, most of a box selection, is its own owner without a dozen searches.
  if (!id.includes('#')) return { ownerId: id }
  // A feature first: its owner may itself carry a part (`<object>#child:<c>#feature:…`).
  const feature = splitInfix(id, FEATURE_MARKER)
  const reference = feature && decodeReference(feature[1])
  if (feature && reference) return { ownerId: feature[0], part: { kind: 'feature', reference } }
  const sectionReference = splitInfix(id, SECTION_REFERENCE_MARKER)
  if (
    sectionReference &&
    !sectionReference[0].includes('#') &&
    /^[1-9]\d*$/.test(sectionReference[1]) &&
    Number.isSafeInteger(Number(sectionReference[1]))
  )
    return {
      ownerId: sectionReference[0],
      part: { kind: 'section-reference', viewerId: Number(sectionReference[1]) },
    }
  const linked = splitInfix(id, LINKED_MARKER)
  if (linked && !linked[0].includes('#'))
    return { ownerId: linked[0], part: { kind: 'linked', recordId: linked[1] } }
  const curtain = splitInfix(id, CURTAIN_MARKER)
  if (curtain && !curtain[0].includes('#') && !curtain[1].includes('#')) {
    const colon = curtain[1].indexOf(':')
    const part = curtain[1].slice(0, colon)
    const key = curtain[1].slice(colon + 1)
    if (colon > 0 && key && (CURTAIN_PART_KINDS as readonly string[]).includes(part))
      return { ownerId: curtain[0], part: { kind: 'curtain', part: part as CurtainPartKind, key } }
  }
  const joist = parseJoistId(id)
  if (joist) return { ownerId: joist.hostId, part: { kind: 'joist', key: id } }
  const shore = parseShoreId(id)
  if (shore) return { ownerId: shore.layoutId, part: { kind: 'shore', key: id } }
  const titled = stripSuffix(id, TITLE_MARKER)
  if (titled !== null) return { ownerId: titled, part: { kind: 'title' } }
  const cropped = stripSuffix(id, CROP_MARKER)
  if (cropped !== null && !cropped.includes('#'))
    return { ownerId: cropped, part: { kind: 'crop' } }
  const member = stripSuffix(id, MEMBER_MARKER)
  if (member !== null) return { ownerId: member, part: { kind: 'member' } }
  // A part (PRT3): no `#` in its host id or after the marker; the slots are checked by
  // `parsePartId` (a layer slot and at least one cell key, none empty).
  const partAt = id.indexOf(PART_MARKER)
  if (partAt > 0 && !id.slice(0, partAt).includes('#')) {
    const part = parsePartId(id)
    if (part && !id.includes('#', partAt + PART_MARKER.length))
      return {
        ownerId: part.hostId,
        part: { kind: 'part', layerId: part.layerId, cellKeys: part.cellKeys },
      }
  }
  // A bar of rebar: `<set>#bar:<index>` or `<system>#bar:<key>:<index>`, no `#` after.
  const bar = splitInfix(id, BAR_MARKER)
  if (bar && !bar[0].includes('#') && !bar[1].includes('#')) {
    const colon = bar[1].lastIndexOf(':')
    const index = bar[1].slice(colon + 1)
    const key = colon < 0 ? undefined : bar[1].slice(0, colon)
    if (/^(0|[1-9][0-9]*)$/.test(index) && key !== '')
      return {
        ownerId: bar[0],
        part:
          key === undefined
            ? { kind: 'bar', index: Number(index) }
            : { kind: 'bar', index: Number(index), key },
      }
  }
  const layer = splitInfix(id, LAYER_MARKER)
  if (layer) return { ownerId: layer[0], part: { kind: 'layer', layerId: layer[1] } }
  const copy = splitInfix(id, COPY_MARKER)
  if (copy && /^(0|[1-9][0-9]*)$/.test(copy[1]))
    return { ownerId: copy[0], part: { kind: 'copy', index: Number(copy[1]) } }
  const continuous = splitInfix(id, CONTINUOUS_RAIL_MARKER)
  if (continuous && continuous.every((value) => !value.includes('#')))
    return { ownerId: continuous[0], part: { kind: 'continuous-rail', componentId: continuous[1] } }
  const range = splitInfix(id, RANGE_MARKER)
  if (range && /^(0|[1-9][0-9]*)$/.test(range[1]))
    return { ownerId: range[0], part: { kind: 'range', index: Number(range[1]) } }
  const run = splitInfix(id, RUN_MARKER)
  if (run && !run[1].includes('#')) return { ownerId: run[0], part: { kind: 'run', runId: run[1] } }
  const landing = splitInfix(id, LANDING_MARKER)
  if (landing && !landing[1].includes('#'))
    return { ownerId: landing[0], part: { kind: 'landing', landingId: landing[1] } }
  const support = splitInfix(id, SUPPORT_MARKER)
  const supportPart = support && /^([^#:]+):(left|right|middle)$/.exec(support[1])
  if (support && supportPart)
    return {
      ownerId: support[0],
      part: {
        kind: 'support',
        runId: supportPart[1],
        side: supportPart[2] as 'left' | 'right' | 'middle',
      },
    }
  const segment = splitInfix(id, SEGMENT_MARKER)
  if (segment) return { ownerId: segment[0], part: { kind: 'segment', vertexId: segment[1] } }
  const child = splitInfix(id, CHILD_MARKER)
  if (child) return { ownerId: child[0], part: { kind: 'child', childId: child[1] } }
  return { ownerId: id }
}

/**
 * The record a selection id stands for: the owner with every selection part removed (a segment of
 * a line its line, a viewport title its viewport, a child its 3D object, a copy its railing, a run,
 * landing or support its stair). A member pick id is not a selection id and is returned as it is.
 */
export function selectionRecordOf(id: string): string {
  let current = id
  for (;;) {
    const { ownerId, part } = parseSelectionId(current)
    // A joist, a shoring part, a layer (schema 72), a part (PRT3) and a feature (FP11) are their
    // own selections: never their host.
    if (
      !part ||
      part.kind === 'member' ||
      // A crop region is its own selection, never its view (a section's id moves its marker).
      part.kind === 'crop' ||
      part.kind === 'section-reference' ||
      part.kind === 'joist' ||
      part.kind === 'shore' ||
      part.kind === 'layer' ||
      part.kind === 'part' ||
      part.kind === 'feature' ||
      part.kind === 'linked' ||
      // A bar of rebar is edited on its own, its set's tools never reach it.
      part.kind === 'bar'
    )
      return current
    current = ownerId
  }
}

/** The owner, index and (for a system) layer or slot key of a `#bar:` selection id, or null. */
export function parseBarSelectionId(
  id: string,
): { ownerId: string; index: number; key?: string } | null {
  const { ownerId, part } = parseSelectionId(id)
  if (part?.kind !== 'bar') return null
  return part.key === undefined
    ? { ownerId, index: part.index }
    : { ownerId, index: part.index, key: part.key }
}

/** The railing and copy index of a `#copy:` selection id (schema 112), or null. */
export function parseRailingCopySelectionId(
  id: string,
): { railingId: string; index: number } | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'copy' ? { railingId: ownerId, index: part.index } : null
}

/** The link and snapshot record id of a `#linked:` selection id (DLK22), or null. */
export function parseLinkedElementSelectionId(
  id: string,
): { linkId: string; recordId: string } | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'linked' ? { linkId: ownerId, recordId: part.recordId } : null
}

/** The wall and range index of a `#range:` selection id, or null. */
export function parseWallRangeSelectionId(id: string): { wallId: string; index: number } | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'range' ? { wallId: ownerId, index: part.index } : null
}

/** The railing and stable type component of a continuous-rail selection. */
export function parseContinuousRailSelectionId(id: string): {
  railingId: string
  componentId: string
} | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'continuous-rail'
    ? { railingId: ownerId, componentId: part.componentId }
    : null
}

/**
 * The stair and part of a `#run:`, `#landing:` or `#support:` selection id (schema 112), or null.
 * Canonical ids only: a run or landing id holds no `#`, a run id of a support no `:`.
 */
export function parseStairPartSelectionId(id: string): {
  stairId: string
  part: Extract<SelectionPart, { kind: 'run' | 'landing' | 'support' }>
} | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'run' || part?.kind === 'landing' || part?.kind === 'support'
    ? { stairId: ownerId, part }
    : null
}

/** The wall, part kind and layout key of a `#curtain:` selection id (CTW25), or null. */
export function parseCurtainPartSelectionId(
  id: string,
): { wallId: string; part: CurtainPartKind; key: string } | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'curtain' ? { wallId: ownerId, part: part.part, key: part.key } : null
}

/** The host and layer id of a `#layer:` selection id, or null. */
export function parseLayerSelectionId(id: string): { hostId: string; layerId: string } | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'layer' ? { hostId: ownerId, layerId: part.layerId } : null
}

/** The owner and reference of a `#feature:` selection id (FP11), or null. */
export function parseFeatureSelectionId(
  id: string,
): { ownerId: string; reference: SemanticReference } | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'feature' ? { ownerId, reference: part.reference } : null
}

/** The host, layer and cell keys of a `#part:` selection id, or null. */
export function parsePartSelectionId(
  id: string,
): { hostId: string; layerId: string | undefined; cellKeys: string[] } | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'part'
    ? { hostId: ownerId, layerId: part.layerId, cellKeys: part.cellKeys }
    : null
}

/** Whether `id` names a feature (feature selection mode, FP10). */
export const isFeatureSelectionId = (id: string): boolean => parseFeatureSelectionId(id) !== null

/** The view whose crop region frame `id` selects (`<viewId>#crop`, CRM4), or null. */
export function cropSelectionViewId(id: string): string | null {
  const { ownerId, part } = parseSelectionId(id)
  return part?.kind === 'crop' ? ownerId : null
}
