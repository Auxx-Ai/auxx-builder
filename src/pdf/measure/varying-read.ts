/**
 * What an area's varying fields read: the saved points through `varyingSurfaceInputs` and
 * `varying-surface.ts`, whole or over a part's rings (`PaperMeasure.partRings`). The one place the
 * settings, the formulas and the field resolver ask, so they all read one average. Pure; read per
 * geometry, as a varying value's surface does not depend on the scale (an average of mm at corners
 * over a plan area): whole reads run at ratio 1.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfField, PdfVaryingState } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureAreaGeometry } from '../model/measurement'
import { setUsedInFolder } from '../model/category'
import type { PdfDocument } from '../model/document'
import { conditionNumberOf, measurementTypeOf } from '../model/measurement-type'
import {
  depthFieldCandidates,
  fieldCanVary,
  FIXED_INPUT_IDS,
} from '../../project-records/fixed-fields'
import {
  varyingAverage,
  varyingAverageOverPart,
  varyingBottomArea,
  varyingEdgeMean,
  varyingRange,
  varyingRangeOverPart,
} from './varying-surface'
import { ARROW_TEXTS, arrowState } from './varying-arrow'
import {
  varyingEdges,
  varyingNeedsFold,
  varyingPointsBelowZero,
  varyingSurfaceInputs,
} from './varying-surface-input'

type AreaGeometry = Pick<
  PdfMeasureAreaGeometry,
  'loops' | 'folds' | 'varyingFieldIds' | 'varyingArrows'
>

/** What a varying field reads; null values while it is not `complete`. */
export interface PdfVaryingRead {
  state: PdfVaryingState
  averageMm: number | null
  minMm: number | null
  maxMm: number | null
}

const INCOMPLETE: PdfVaryingRead = {
  state: 'incomplete',
  averageMm: null,
  minMm: null,
  maxMm: null,
}
const NEEDS_FOLD: PdfVaryingRead = { ...INCOMPLETE, state: 'needs-fold' }

/** The state alone, for a geometry: `complete` means there is a surface to read. */
function stateOf(geometry: AreaGeometry, fieldId: string): PdfVaryingState {
  const arrow = geometry.varyingArrows?.[fieldId]
  if (arrow) {
    const state = arrowState(arrow, geometry.loops)
    if (state !== 'complete') return state
  } else if (varyingPointsBelowZero(geometry, fieldId)) return 'below-zero'
  if (!varyingSurfaceInputs(geometry, fieldId, 1)) return 'incomplete'
  return varyingNeedsFold(geometry, fieldId) ? 'needs-fold' : 'complete'
}

const wholeReads = new WeakMap<object, Map<string, PdfVaryingRead>>()

/**
 * What varying field `fieldId` reads over `part` (rings, page mm, even-odd), or the whole area.
 * Blank while too few values are set, until a fold settles points off one plane (VF4, VF29), and for
 * a slope arrow with no scale for its slope, or for a value that works out below zero (VF36).
 */
export function varyingRead(
  geometry: AreaGeometry,
  fieldId: string,
  part?: readonly (readonly Point2[])[],
): PdfVaryingRead {
  if (!part) {
    let known = wholeReads.get(geometry)
    if (!known) wholeReads.set(geometry, (known = new Map()))
    const read = known.get(fieldId)
    if (read) return read
    const worked = workedRead(geometry, fieldId)
    known.set(fieldId, worked)
    return worked
  }
  return workedRead(geometry, fieldId, part)
}

function workedRead(
  geometry: AreaGeometry,
  fieldId: string,
  part?: readonly (readonly Point2[])[],
): PdfVaryingRead {
  const state = stateOf(geometry, fieldId)
  if (state === 'needs-fold') return NEEDS_FOLD
  const inputs = state === 'complete' ? varyingSurfaceInputs(geometry, fieldId, 1) : null
  if (!inputs) return { ...INCOMPLETE, state }
  const average = part ? varyingAverageOverPart(inputs, part) : varyingAverage(inputs)
  const range = part ? varyingRangeOverPart(inputs, part) : varyingRange(inputs)
  return {
    state,
    averageMm: average,
    minMm: range?.minMm ?? null,
    maxMm: range?.maxMm ?? null,
  }
}

/** The ids of the fields that vary across `markup`: an area's, those the list holds as lengths. */
export function varyingFieldIdsOf(
  markup: PdfMarkup,
  fields: readonly { id: string; kind: string }[] | undefined,
): readonly string[] {
  if (markup.kind !== 'measure-area') return []
  const ids = markup.geometry.varyingFieldIds
  if (!ids?.length) return []
  return ids.filter((id) => fields?.find((field) => field.id === id)?.kind === 'length')
}

/**
 * VF1, amended November 4: whether Varies is offered for `field` on an area: it is set up to vary, or
 * it varies on this object already, so nothing is stranded when the setting is turned off.
 */
export function fieldMayVaryOn(
  fields: readonly PdfField[] | undefined,
  geometry: Pick<PdfMeasureAreaGeometry, 'varyingFieldIds'>,
  field: PdfField,
): boolean {
  return fieldCanVary(fields, field) || !!geometry.varyingFieldIds?.includes(field.id)
}

/**
 * VF38: the fields Slope arrow offers on `markup`, as a field's row offers Varies: its length fields
 * that may vary here and are this object's (U5), what already varies first, then its Depth. Of the
 * several fields the rule calls Depth only this object's own is listed.
 */
export function arrowFieldIdsOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): readonly string[] {
  if (markup.kind !== 'measure-area') return []
  const fields = document.records.fields ?? []
  const { folderId } = measurementTypeOf(document, markup)
  const depth = depthFieldIdOf(document, markup)
  const depths = new Set(depthFieldCandidates(fields).map((field) => field.id))
  const offered = fields.filter(
    (field) =>
      field.kind === 'length' &&
      !field.readOnly &&
      !field.drawingReads &&
      fieldMayVaryOn(fields, markup.geometry, field) &&
      setUsedInFolder(field, document.records.takeoffFolders ?? [], folderId) &&
      (!depths.has(field.id) || field.id === depth),
  )
  const varying = varyingFieldIdsOf(markup, fields)
  const rank = (id: string) => (varying.includes(id) ? 0 : id === depth ? 1 : 2)
  return offered.map((field) => field.id).sort((a, b) => rank(a) - rank(b))
}

/**
 * VF1, VF28: whether a condition's or family's Fields row offers starting on Varies: a length field
 * the drawing does not read, set up to vary, or already on (`on`), so it can still be turned off.
 */
export const defaultOffersVaries = (
  field: Pick<PdfField, 'kind' | 'drawingReads'>,
  canVary: boolean,
  on: boolean,
): boolean => field.kind === 'length' && !field.drawingReads && (canVary || on)

/**
 * The field that is this object's Depth, the one rule of the quantities, the formulas, Side slope and
 * the 3D tile (F61; `depthFieldCandidates`): the first that varies here or holds a number here (its
 * own value, or its condition's, family's or field's), else the first; the fixed id with none. So a
 * blank fixed field beside a template's own Depth gives way to it, and a held one stands, as a preset
 * formula reads them. A field that is Used by other families is not this object's (U5).
 */
export function depthFieldIdOf(document: Pick<PdfDocument, 'records'>, markup: PdfMarkup): string {
  const fields = document.records.fields
  const found = depthFieldCandidates(fields)
  if (markup.kind !== 'measure-area') return found[0]?.id ?? FIXED_INPUT_IDS.depthMm
  const type = measurementTypeOf(document, markup)
  const varying = varyingFieldIdsOf(markup, fields)
  const reach = found.filter((field) =>
    setUsedInFolder(field, document.records.takeoffFolders ?? [], type.folderId),
  )
  const held = reach.find(
    ({ id }) =>
      varying.includes(id) ||
      typeof markup.fields?.[id] === 'number' ||
      conditionNumberOf(type, id, document.records) !== undefined,
  )
  return (held ?? reach[0])?.id ?? FIXED_INPUT_IDS.depthMm
}

/** The varying field that is this object's Depth, or null; another is not its underside. */
export function varyingDepthFieldOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): string | null {
  const id = depthFieldIdOf(document, markup)
  return varyingFieldIdsOf(markup, document.records.fields).includes(id) ? id : null
}

/** What each varying field of `markup` reads as its own value, by id (null: blank), over `part`. */
export function varyingValuesOf(
  markup: PdfMarkup,
  fields: readonly { id: string; kind: string }[] | undefined,
  part?: readonly (readonly Point2[])[],
): Record<string, number | null> | undefined {
  const ids = varyingFieldIdsOf(markup, fields)
  if (!ids.length || markup.kind !== 'measure-area') return undefined
  return Object.fromEntries(
    ids.map((id) => [id, varyingRead(markup.geometry, id, part).averageMm] as const),
  )
}

/** `[Bottom area]` of varying field `fieldId` at `ratio`, real mm²; null while blank. */
export function varyingBottomAreaMm2(
  geometry: AreaGeometry,
  fieldId: string,
  ratio: number,
  part?: readonly (readonly Point2[])[],
): number | null {
  if (stateOf(geometry, fieldId) !== 'complete') return null
  const inputs = varyingSurfaceInputs(geometry, fieldId, ratio)
  if (!inputs) return null
  const scaled = part?.map((ring) =>
    ring.map((point) => ({ x: point.x * ratio, y: point.y * ratio })),
  )
  return varyingBottomArea(inputs, scaled)
}

/**
 * `[Side area]` (VF21): each edge's real length × its own average value, every edge counting, real
 * mm². `factor` is what else scales a length (slope). `only` limits it to some edges (a tag's); null
 * while blank.
 */
export function varyingSideAreaMm2(
  geometry: AreaGeometry,
  fieldId: string,
  ratio: number,
  factor: number,
  part?: readonly (readonly Point2[])[],
  only?: (edge: { loop: number; index: number }) => boolean,
): number | null {
  if (stateOf(geometry, fieldId) !== 'complete') return null
  const edges = varyingEdges(geometry, fieldId, ratio)
  if (!edges) return null
  return edges.reduce(
    (sum, edge) =>
      only && !only(edge) ? sum : sum + edge.lengthMm * factor * varyingEdgeMean(edge, part),
    0,
  )
}

/** The field `[Bottom area]` and `[Side area]` read: a varying Depth, else (no Depth) the first. */
export function surfaceFieldOf(
  markup: PdfMarkup,
  records: PdfDocument['records'],
  depthMm: number | undefined,
): string | null {
  const ids = varyingFieldIdsOf(markup, records.fields)
  if (!ids.length) return null
  const depth = varyingDepthFieldOf({ records }, markup)
  if (depth) return depth
  return depthMm === undefined ? ids[0] : null
}

/**
 * `real` with `[Bottom area]` and `[Side area]` of its varying surface, blank until complete. Over
 * `part` for a part; `ratio` real mm per page mm, `slope` the lengths' slope factor.
 */
export function withVaryingMeasures<R extends { bottomAreaMm2?: number; sideAreaMm2?: number }>(
  real: R,
  markup: PdfMarkup,
  records: PdfDocument['records'],
  depthMm: number | undefined,
  ratio: number,
  slope: number,
  part?: readonly (readonly Point2[])[],
): R {
  const fieldId = surfaceFieldOf(markup, records, depthMm)
  if (!fieldId || markup.kind !== 'measure-area') return real
  const bottom = varyingBottomAreaMm2(markup.geometry, fieldId, ratio, part)
  const side = varyingSideAreaMm2(markup.geometry, fieldId, ratio, slope, part)
  if (bottom === null) delete real.bottomAreaMm2
  else real.bottomAreaMm2 = bottom
  if (side === null) delete real.sideAreaMm2
  else real.sideAreaMm2 = side
  return real
}

/** Real mm per page mm of an area's lengths, its scale regions in: what the edges of `real` take. */
export const varyingLengthRatio = (
  paper: { loopLengths?: { totalMm: number } },
  measured: { loopLengths?: { totalMm: number } },
  ratio: number | undefined,
): number =>
  paper.loopLengths?.totalMm && measured.loopLengths
    ? measured.loopLengths.totalMm / paper.loopLengths.totalMm
    : (ratio ?? 1)

/** The least and greatest of each complete varying field of `markup`, by id, over `part`. */
export function varyingRangesOf(
  markup: PdfMarkup,
  fields: readonly { id: string; kind: string }[] | undefined,
  part?: readonly (readonly Point2[])[],
): Record<string, { minMm: number; maxMm: number }> | undefined {
  const ids = varyingFieldIdsOf(markup, fields)
  if (!ids.length || markup.kind !== 'measure-area') return undefined
  const out: Record<string, { minMm: number; maxMm: number }> = {}
  for (const id of ids) {
    const { minMm, maxMm } = varyingRead(markup.geometry, id, part)
    if (minMm !== null && maxMm !== null) out[id] = { minMm, maxMm }
  }
  return out
}

/** A resolved issue's words (VF29, VF4), by the field's name. */
export const varyingIssueText = (name: string, state: PdfVaryingState): string =>
  state === 'needs-fold'
    ? `${name} varies off one plane: set a fold.`
    : state === 'needs-scale'
      ? ARROW_TEXTS.needsScale(name)
      : state === 'below-zero'
        ? `${name} reads below 0 on this object. Change its values.`
        : `${name} varies and needs more values.`
