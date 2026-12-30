/**
 * A sheet's takeoff as plain 3D data. Takes one scale region's markups and gives the solids the
 * design side draws, and lists the takeoff it cannot draw with the reason. Same input, same output.
 *
 * Depth, Height and Deduct are read by the one order the Summary reads (`fieldValue`), so a value
 * set on a zone, a condition or an object counts here too, then what the chain still saves
 * (`resolveMeasurementSettings`: an object's own `overrides.quantities`, a condition's unconverted
 * `quantities`). A markup across zones of different values takes its largest part's value (as Color
 * by does): a solid has one depth. Height is net of Deduct, as Wall area and Volume are.
 *
 * A markup can give several solids, all with its `markupId`: an area of several filled parts, a
 * perimeter's loops, a Linear whose justifications step, a count with Heights of its own per item.
 *
 * Where a solid sits: Offset is read with the markup, by the same largest part (a count, per
 * point), and cached as its `referenceZMm`. Placement crosses markups, so Under and On run in a
 * pass after the cache (`placement.ts`) over every At plane area in the region, hidden ones too,
 * and what that pass gives enters each object's hash, so an edit to a mat moves its wedge.
 *
 * Voids and Side slope (TP10, TP11): `countsAsOf` marks a Void's solids, and it is never a host. An
 * area's Side slope is read by the takeoff's own readers (`side-slope.ts`) into the angles the soffit
 * engine takes. An area whose own Depth varies has no slope, and is listed with the takeoff's warning.
 *
 * Known limits: a solid is drawn at the shown region's one scale, though a chain across regions is
 * measured per part; a perimeter's seam cut (`seamEdge`) draws as wall; Slope is not drawn (open
 * question 3 of the plan).
 */
import { slabUndersideAt } from '../../geometry/slab-surface'
import type { Point2 } from '../../geometry/vec2'
import {
  FIXED_INPUT_IDS,
  FIXED_INPUT_NAMES,
  fixedFieldCopies,
  fixedFieldOfName,
  OFFSET_FIELD_ID,
  type PlacementKey,
} from '../../project-records/fixed-fields'
import type {
  Takeoff3dAreaSolid,
  Takeoff3dColumnShape,
  Takeoff3dNotShown,
  Takeoff3dNotShownReason,
  Takeoff3dPoint,
  Takeoff3dScene,
  Takeoff3dSheet,
  Takeoff3dSolid,
} from '../../takeoff/contract/takeoff-3d'
import { COLOR_BY_NO_VALUE, measurementLook } from '../markups/render/measurements'
import { scaledBandMeasuredLine } from '../measure/band'
import {
  bandSpecOf,
  type PdfMeasurementSettings,
  resolveMeasurementSettings,
} from '../measure/chain'
import { countFootprintOf, countPointRotation } from '../measure/count-footprint'
import { isMeasurementMarkup, measurementScale, scaleAt } from '../measure/scale'
import { edgeSideSlopeRun, objectSideSlopeRun, sideSlopeIssues } from '../measure/side-slope'
import { depthFieldIdOf, varyingDepthFieldOf, varyingRead } from '../measure/varying-read'
import {
  sideSlopeRegionInput,
  varyingLoopValues,
  varyingSurfaceInputs,
} from '../measure/varying-surface-input'
import type { PdfCalibration } from '../model/calibration'
import { setUsedInFolder } from '../model/category'
import { folderChain } from '../model/condition-family'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfFieldPart, PdfFieldResolved } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import {
  isDefaultMeasurementType,
  isSizedCountType,
  type PdfMeasurementType,
} from '../model/measurement-type'
import { flattenVertices } from '../model/polygon'
import { regionFilledParts } from '../model/region'
import { isTakeoffKind } from '../model/takeoff'
import { categoryKey } from '../model/zone'
import { countsAsOf } from '../takeoff/counts-as'
import { fieldSplit, fieldValue } from '../takeoff/field-values'
import { offsetOf, placementOf } from '../takeoff/placement'
import { type HostCandidate, placedSolids } from './placement'

export interface SheetTakeoffSceneInput {
  /** A plain PDF, or a project's sheet as its view holds it; what `resolveMeasurementSettings` reads. */
  document: Pick<PdfDocument, 'documentId' | 'records'>
  page: PdfPage
  /**
   * The calibration shown (T7, the caller's choice: the region holding the selected markup, else the
   * one under the last click); null, or one not on this page: the page's page scale, if it has one.
   */
  calibrationId: string | null
  /** Markups the sheet hides now (T10), hidden layers' too; left out, and not listed as not shown. */
  hiddenMarkupIds: ReadonlySet<string>
  /** A markup's Color by value (T11), by markup id; absent: the color on the sheet. */
  colorOverrides?: ReadonlyMap<string, string>
  /** Goes into `Takeoff3dScene.revision` with the content, for a caller's own count of changes. */
  revision?: string
}

/**
 * The Thickness of a perimeter's walls with no field named Thickness: a perimeter has no band, and
 * a wall needs a width to draw (T5). 8″, for the picture only: no quantity reads it.
 */
export const PERIMETER_WALL_THICKNESS_MM = 203.2

/** A beam's depth (F62): its own field, with no Height, and what Deduct comes off. */
const BEAM_DEPTH_KEY = categoryKey('Beam depth')

type FixedSize = keyof typeof FIXED_INPUT_IDS
type TakeoffMeasurement = PdfMeasurementMarkup

/** One markup's result: all of it depends only on the markup and the cache's context. */
interface MarkupEntry {
  solids: Takeoff3dSolid[]
  reason: Takeoff3dNotShownReason | null
  name: string
  /** Under and On wait for the pass after the cache; the solids carry only their Offset so far. */
  placement: PlacementKey
  /** It has a Side slope and its own Depth varies, so it draws without the slope (TP11). */
  slopeLeftOut?: true
  /** `hashText` of all of it. */
  hash: string
  /** Kept once asked: this markup as a host, by its varying underside (`undersideOf`). */
  undersideAt?: ((point: Point2) => number | null) | null
}

/** cyrb53: a fast 53-bit string hash, as hex digits. */
function hashText(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

// ── T7: the scale shown ─────────────────────────────────────────────────────────────────────

/** T7: the calibration the input names, else the page's page scale. */
function shownScale(document: PdfDocument, input: SheetTakeoffSceneInput): PdfCalibration | null {
  const onPage = document.records.calibrations.filter((each) => each.pageId === input.page.id)
  return (
    onPage.find((each) => each.id === input.calibrationId) ??
    onPage.find((each) => !each.region) ??
    null
  )
}

/** A measurement's own scale reads as the shown one when it is the same size. */
const inShownScale = (
  scale: PdfCalibration,
  markup: TakeoffMeasurement,
  shown: PdfCalibration,
): boolean =>
  scale.id === shown.id || (!!markup.ownScale && Math.abs(scale.ratio - shown.ratio) < 1e-9)

// ── Reading sizes ───────────────────────────────────────────────────────────────────────────

/** The value of `fieldId` on the markup's largest part (as Color by reads a markup across zones). */
function largestPartValue(
  document: PdfDocument,
  markup: PdfMarkup,
  fieldId: string,
): PdfFieldResolved {
  let best: ReturnType<typeof fieldSplit>[number] | undefined
  for (const part of fieldSplit(document, markup, [fieldId]))
    if (!best || part.share > best.share) best = part
  return best?.values[fieldId] ?? fieldValue(document, markup, fieldId)
}

/** Offset on the markup's largest part, as the sizes read (`largestPartValue`): one per solid. */
function largestPartOffset(document: PdfDocument, markup: PdfMarkup): number {
  const ids = fixedFieldCopies(document.records.fields, OFFSET_FIELD_ID).map((field) => field.id)
  let best: ReturnType<typeof fieldSplit>[number] | undefined
  for (const part of fieldSplit(document, markup, ids.length ? ids : [OFFSET_FIELD_ID]))
    if (!best || part.share > best.share) best = part
  return offsetOf(document, markup, best?.part)
}

/** Offset as a solid's `referenceZMm`: nothing at all for 0, so no value keeps today's scene. */
const offsetReference = (offsetMm: number): { referenceZMm?: number } =>
  offsetMm ? { referenceZMm: offsetMm } : {}

const positiveNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined

/**
 * Depth, Height or Deduct of `markup` (or of one count point, `part`). What the object or its place
 * gives first; then its own saved override; then the condition's; then what the chain still saves.
 */
function fixedSize(
  document: PdfDocument,
  markup: TakeoffMeasurement,
  settings: PdfMeasurementSettings,
  key: FixedSize,
  part?: PdfFieldPart,
): number | undefined {
  // F61: a field a template renamed stands for the fixed one, as a formula's `[Depth]` reads it.
  const fieldId =
    key === 'depthMm'
      ? depthFieldIdOf(document, markup)
      : (fixedFieldOfName(document.records.fields, FIXED_INPUT_NAMES[key])?.id ??
        FIXED_INPUT_IDS[key])
  const resolved = part
    ? fieldValue(document, markup, fieldId, part)
    : largestPartValue(document, markup, fieldId)
  const value = positiveNumber(resolved.value)
  const placed =
    resolved.origin === 'item' ||
    resolved.origin === 'hand' ||
    resolved.origin === 'zone' ||
    resolved.origin === 'view'
  if (placed && value !== undefined) return value
  const quantity = key as keyof NonNullable<typeof markup.overrides.quantities>
  const own = positiveNumber(markup.overrides.quantities?.[quantity])
  return own ?? value ?? positiveNumber(settings.quantities[quantity])
}

/**
 * A field of name `key` (`categoryKey`) that reaches this object's value, by the largest part. A field Used by other
 * families is not this object's (U5): a footing's Width on a wall.
 */
function namedSize(
  document: PdfDocument,
  markup: PdfMarkup,
  folderId: string | null | undefined,
  key: string,
): number | undefined {
  const field = document.records.fields?.find(
    (each) =>
      categoryKey(each.name) === key &&
      setUsedInFolder(each, document.records.takeoffFolders ?? [], folderId),
  )
  return field && positiveNumber(largestPartValue(document, markup, field.id).value)
}

/**
 * A Linear drawn as its line whose width is a field: the field a band of it would read
 * (`drawFrom.band`, its own or its family's), else one named Width, as a formula's `[Width]` reads it
 * (F61). Undefined when it has none.
 */
function fieldWidth(
  document: PdfDocument,
  markup: PdfMarkup,
  type: PdfMeasurementType,
): number | undefined {
  const folders = document.records.takeoffFolders ?? []
  const family = folderChain(folders, type.folderId).find((folder) => folder.family?.drawFrom)
  const band = type.drawFrom?.band ?? family?.family?.drawFrom?.band
  const drawn = band ? document.records.fields?.find((field) => field.id === band) : undefined
  const value =
    drawn && setUsedInFolder(drawn, folders, type.folderId)
      ? positiveNumber(largestPartValue(document, markup, drawn.id).value)
      : undefined
  return value ?? namedSize(document, markup, type.folderId, categoryKey('Width'))
}

/** Height less Deduct, as Wall area and Volume take it; undefined when nothing is left. */
function netHeight(
  document: PdfDocument,
  markup: TakeoffMeasurement,
  settings: PdfMeasurementSettings,
  part?: PdfFieldPart,
  ownHeight?: number,
): number | undefined {
  const height = fixedSize(document, markup, settings, 'heightMm', part) ?? ownHeight
  if (height === undefined) return undefined
  const deduct = fixedSize(document, markup, settings, 'deductMm', part) ?? 0
  return positiveNumber(height - deduct)
}

/** A perimeter's Thickness: a field of that name by the one order, else the plain default. */
function perimeterThickness(document: PdfDocument, markup: PdfMarkup): number {
  const field = document.records.fields?.find((each) => categoryKey(each.name) === 'thickness')
  const value = field ? positiveNumber(largestPartValue(document, markup, field.id).value) : null
  return value ?? PERIMETER_WALL_THICKNESS_MM
}

/** The id `areaSolidsOf` gives a loop's flattened point. */
const areaPointId = (markupId: string, loop: number, at: number) => `${markupId}:${loop}:${at}`

/**
 * The varying depth of a filled part: each point's depth by the ids of `areaSolidsOf`, and the
 * folds inside the part as pairs of those ids. Empty unless the depth reads complete (VF29, VF4): a
 * part with no fold to settle it draws its one depth.
 */
function varyingDepthOf(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-area' }>,
  fieldId: string | null,
  loopIndexes: readonly number[],
): Pick<Takeoff3dAreaSolid, 'pointDepthsMm' | 'folds'> {
  if (!fieldId || varyingRead(markup.geometry, fieldId).state !== 'complete') return {}
  const flat = varyingLoopValues(markup.geometry, fieldId)
  if (!flat) return {}
  const pointDepthsMm: Record<string, number> = {}
  const idAt = (point: Point2): string | undefined => {
    for (const loop of loopIndexes) {
      const at = flat[loop].points.findIndex(
        (held) => Math.hypot(held.x - point.x, held.y - point.y) < 1e-6,
      )
      if (at >= 0) return areaPointId(markup.id, loop, at)
    }
    return undefined
  }
  for (const loop of loopIndexes)
    flat[loop].values.forEach((value, at) => {
      pointDepthsMm[areaPointId(markup.id, loop, at)] = value
    })
  const folds = (markup.geometry.folds ?? []).flatMap((fold): [string, string][] => {
    const a = idAt(fold.a)
    const b = idAt(fold.b)
    return a && b ? [[a, b]] : []
  })
  return { pointDepthsMm, ...(folds.length ? { folds } : {}) }
}

// ── T11: the color ──────────────────────────────────────────────────────────────────────────

/** The color the sheet draws `markup` in (`measurementLook`); its opacity is the plan's alone. */
function sheetPaint(document: PdfDocument, markup: TakeoffMeasurement): { color: string } {
  const look = measurementLook(document, markup)
  // A perimeter draws only its line, whatever its style's fill.
  const fill = markup.kind === 'measure-perimeter' ? null : look.fillColor
  const color = fill ?? look.strokeColor ?? COLOR_BY_NO_VALUE
  return { color: color.slice(0, 7) }
}

// ── The solids ──────────────────────────────────────────────────────────────────────────────

const realPoint = (point: Point2, ratio: number): Point2 => ({
  x: point.x * ratio,
  y: point.y * ratio,
})

/** A chain as a wall's path: arcs flattened; ending on its start, it is closed. */
function wallPath(vertices: readonly PdfMeasureVertex[], closed: boolean, ratio: number) {
  const flat = flattenVertices(vertices, closed)
  const first = flat[0]
  const last = flat[flat.length - 1]
  const joins = !closed && flat.length > 3 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-6
  return {
    path: (joins ? flat.slice(0, -1) : flat).map((point) => realPoint(point, ratio)),
    closed: closed || joins,
  }
}

/** A band's measured line cut at the square steps of its joints (B14): a step is not length. */
function runsBetweenSteps(
  points: readonly PdfMeasureVertex[],
  steps: readonly number[],
): PdfMeasureVertex[][] {
  const runs: PdfMeasureVertex[][] = []
  let start = 0
  for (const step of steps) {
    runs.push(points.slice(start, step + 1))
    start = step + 1
  }
  runs.push(points.slice(start))
  return runs.filter((run) => run.length > 1)
}

/**
 * The Side slope of a filled part's outer loop as the engine's angles (TP11): each edge by the reader
 * the quantities use, its arcs flattened as `loopPoints` flattens them. Absent: every edge vertical.
 */
function edgeRadiansOf(
  loop: readonly PdfMeasureVertex[],
  depthMm: number,
  ratio: number,
  run: number | undefined,
): Pick<Takeoff3dAreaSolid, 'edgeRadians'> {
  if (!loop.some((vertex) => (edgeSideSlopeRun(vertex, run) ?? 0) > 0)) return {}
  const { edgeRadians } = sideSlopeRegionInput(loop, depthMm, ratio, (index) =>
    edgeSideSlopeRun(loop[index], run),
  )
  return { edgeRadians }
}

/**
 * T5: an area's filled parts, every hole cut whatever its kind (opening, blockout, other slab).
 * `sideSlopeRun`: the object's Side slope, what an edge takes without its own; null: none is drawn, as
 * its Depth varies.
 */
function areaSolidsOf(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-area' }>,
  base: Pick<
    Takeoff3dAreaSolid,
    'markupId' | 'conditionId' | 'name' | 'color' | 'referenceZMm' | 'void'
  >,
  depthMm: number,
  varyingFieldId: string | null,
  ratio: number,
  sideSlopeRun: number | undefined | null,
): Takeoff3dAreaSolid[] {
  const loops = markup.geometry.loops
  const loopPoints = (index: number): Takeoff3dPoint[] =>
    flattenVertices(loops[index], true).map((point, at) => ({
      id: areaPointId(markup.id, index, at),
      ...realPoint(point, ratio),
    }))
  return regionFilledParts(loops).map((part) => ({
    ...base,
    kind: 'area',
    loops: [part.outer, ...part.holes].map(loopPoints),
    depthMm,
    ...varyingDepthOf(markup, varyingFieldId, [part.outer, ...part.holes]),
    ...(sideSlopeRun === null
      ? {}
      : edgeRadiansOf(loops[part.outer], depthMm, ratio, sideSlopeRun)),
  }))
}

const columnShape = (type: PdfMeasurementSettings['type']): Takeoff3dColumnShape | null => {
  const footprint = countFootprintOf(type)
  if (!footprint) return null
  return footprint.shape === 'round'
    ? { kind: 'round', diameterMm: footprint.diameterMm }
    : { kind: 'rectangular', widthMm: footprint.widthMm, lengthMm: footprint.lengthMm }
}

/** What one markup gives, its reason when it gives nothing. */
function solidsOfMarkup(
  document: PdfDocument,
  markup: TakeoffMeasurement,
  shown: PdfCalibration | null,
): Pick<MarkupEntry, 'solids' | 'reason' | 'name' | 'slopeLeftOut'> {
  const settings = resolveMeasurementSettings(document, markup)
  const type = settings.type
  const name = type.name
  const fail = (reason: Takeoff3dNotShownReason) => ({ solids: [], reason, name })
  if (markup.kind === 'measure-count' && !isSizedCountType(type)) return fail('unsupported')

  // T7: a count's points each lie where they lie; any other markup is where its scale is.
  const pointsIn: number[] = []
  if (markup.kind === 'measure-count') {
    const points = markup.geometry.points
    const scales = points.map((point) =>
      markup.ownScale
        ? measurementScale(document, markup)
        : scaleAt(document, markup.pageId, point),
    )
    if (scales.every((scale) => !scale)) return fail('uncalibrated')
    if (!shown) return fail('outside-region')
    scales.forEach((scale, index) => {
      if (scale && inShownScale(scale, markup, shown)) pointsIn.push(index)
    })
    if (!pointsIn.length) return fail('outside-region')
  } else {
    const scale = measurementScale(document, markup)
    if (!scale || (!shown && markup.ownScale)) return fail('uncalibrated')
    if (!shown || !inShownScale(scale, markup, shown)) return fail('outside-region')
  }
  const ratio = (shown as PdfCalibration).ratio

  const paint = () => ({
    markupId: markup.id,
    conditionId: markup.typeId && !isDefaultMeasurementType(type) ? type.id : null,
    name,
    ...sheetPaint(document, markup),
    // Written only for a Void, so any other solid hashes as it did.
    ...(countsAsOf(document, markup) === 'void' ? { void: true as const } : {}),
  })
  const solids = (list: Takeoff3dSolid[]) => ({ solids: list, reason: null, name })

  switch (markup.kind) {
    case 'measure-area': {
      const varying = varyingDepthFieldOf(document, markup)
      const depth = fixedSize(document, markup, settings, 'depthMm')
      if (depth === undefined) return fail(varying ? 'varying-incomplete' : 'no-size')
      const base = { ...paint(), ...offsetReference(largestPartOffset(document, markup)) }
      const run = varying ? null : objectSideSlopeRun(document, markup, type)
      const made = solids(areaSolidsOf(markup, base, depth, varying, ratio, run))
      // Only its own Depth is asked here: a slope under another object reads the page, and draws.
      const leftOut = varying && sideSlopeIssues(document, markup, type, depth, ratio).length > 0
      return leftOut ? { ...made, slopeLeftOut: true } : made
    }
    case 'measure-polylength': {
      // A beam has no Height: its own Beam depth (F62), less Deduct, and often no band but a Width.
      const width = bandSpecOf(type, markup.overrides)
        ? undefined
        : fieldWidth(document, markup, type)
      const drawn =
        width === undefined ? type : { ...type, drawAs: 'band' as const, thicknessMm: width }
      const band = bandSpecOf(drawn, markup.overrides)
      const depth = namedSize(document, markup, type.folderId, BEAM_DEPTH_KEY)
      const height = netHeight(document, markup, settings, undefined, depth)
      const line = scaledBandMeasuredLine(markup.geometry.points, drawn, ratio, markup.overrides)
      if (!band || !line || height === undefined) return fail('no-size')
      const base = { ...paint(), ...offsetReference(largestPartOffset(document, markup)) }
      return solids(
        runsBetweenSteps(line.points, line.steps).map((run) => ({
          ...base,
          kind: 'band',
          ...wallPath(run, false, ratio),
          thicknessMm: band.thicknessMm,
          heightMm: height,
        })),
      )
    }
    case 'measure-perimeter': {
      const height = netHeight(document, markup, settings)
      if (height === undefined) return fail('no-size')
      const base = { ...paint(), ...offsetReference(largestPartOffset(document, markup)) }
      const thicknessMm = perimeterThickness(document, markup)
      return solids(
        markup.geometry.loops.map((loop) => ({
          ...base,
          kind: 'band',
          ...wallPath(loop, true, ratio),
          thicknessMm,
          heightMm: height,
        })),
      )
    }
    case 'measure-count': {
      const shape = columnShape(type)
      if (!shape) return fail('no-size')
      // One column solid per Height: an item or a zone can give a point its own (F17).
      const byHeight = new Map<
        number,
        Extract<Takeoff3dSolid, { kind: 'column' }>['points'][number][]
      >()
      for (const index of pointsIn) {
        const height = netHeight(document, markup, settings, { pointIndex: index })
        if (height === undefined) continue
        const point = {
          ...realPoint(markup.geometry.points[index], ratio),
          rotationRad: countPointRotation(markup.geometry, index),
          ...offsetReference(offsetOf(document, markup, { pointIndex: index })),
        }
        const held = byHeight.get(height)
        if (held) held.push(point)
        else byHeight.set(height, [point])
      }
      if (!byHeight.size) return fail('no-size')
      const base = paint()
      return solids(
        [...byHeight].map(([heightMm, points]) => ({
          ...base,
          kind: 'column',
          points,
          shape,
          heightMm,
        })),
      )
    }
    default:
      // Not reached: `isTakeoffKind` lets only the four kinds above in.
      return fail('unsupported')
  }
}

// ── The host ────────────────────────────────────────────────────────────────────────────────

/** A varying host's underside at a plan point, under its Offset (`varyingSurfaceInputs`); null: flat. */
function undersideOf(
  document: PdfDocument,
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-area' }>,
  topMm: number,
  ratio: number,
): ((point: Point2) => number | null) | null {
  const fieldId = varyingDepthFieldOf(document, markup)
  const inputs = fieldId && varyingSurfaceInputs(markup.geometry, fieldId, ratio, topMm)
  if (!inputs) return null
  return (point) => {
    for (const input of inputs) {
      const at = slabUndersideAt(input, point)
      if (at !== null) return at
    }
    return null
  }
}

// ── The cache ───────────────────────────────────────────────────────────────────────────────

/** The last call's markups, kept while what else they read is the same objects. */
let cache: { context: readonly unknown[]; entries: WeakMap<PdfMarkup, MarkupEntry> } | null = null

/** The entries for `context`: what a markup's solids read beside the markup itself. */
function entriesFor(context: readonly unknown[]): WeakMap<PdfMarkup, MarkupEntry> {
  const same =
    cache?.context.length === context.length &&
    context.every((part, index) => part === cache?.context[index])
  if (!same || !cache) cache = { context, entries: new WeakMap() }
  return cache.entries
}

/** T10: what the sheet hides now, with what its hidden layers hold. */
export function sheetHiddenMarkupIds(
  document: Pick<PdfDocument, 'layers' | 'records'>,
  hidden: ReadonlySet<string> | null,
): ReadonlySet<string> {
  const layers = new Set(document.layers.filter((layer) => !layer.visible).map((each) => each.id))
  if (!layers.size) return hidden ?? new Set()
  const ids = new Set(hidden)
  for (const markup of document.records.markups) if (layers.has(markup.layerId)) ids.add(markup.id)
  return ids
}

// ── What the tile says ──────────────────────────────────────────────────────────────────────

/** A reason in the tile's words. */
export const NOT_SHOWN_REASONS: Record<Takeoff3dNotShownReason, string> = {
  uncalibrated: 'No scale here',
  'outside-region': 'Outside the scale region shown',
  'no-size': 'No depth, height or size',
  'varying-incomplete': 'Its varying depth does not read yet: see the Inspector',
  unsupported: 'No 3D form for this kind',
}

/** What the tile says with no solid: empty only when nothing was left out, else what was. */
export function takeoff3dEmptyMessage(notShown: readonly Takeoff3dNotShown[]): string {
  if (!notShown.length) return 'No takeoff to show in 3D on this sheet.'
  if (notShown.length === 1) {
    const [only] = notShown
    return `${only.name} is not shown in 3D. ${NOT_SHOWN_REASONS[only.reason]}.`
  }
  return `None of the ${notShown.length} objects on this sheet can be shown in 3D. See “${notShown.length} not shown” above.`
}

// ── The scene ───────────────────────────────────────────────────────────────────────────────

/** The sheet's bounding box of `shown`'s region in page mm; the whole page without a region. */
function paperBoxOf(page: PdfPage, shown: PdfCalibration | null): Takeoff3dSheet['paperBox'] {
  const outline = shown?.region?.outline
  if (!outline?.length) return { minX: 0, minY: 0, maxX: page.widthMm, maxY: page.heightMm }
  const xs = outline.map((point) => point.x)
  const ys = outline.map((point) => point.y)
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}

/**
 * One sheet's takeoff in one scale region as solids (T5, T7) and the rest listed with the reason.
 * `revision` is a hash of the content, so the same input gives the same `revision`, and `key` stays
 * while the same sheet and region are shown.
 */
export function sheetTakeoffScene(input: SheetTakeoffSceneInput): Takeoff3dScene {
  const { page, hiddenMarkupIds, colorOverrides } = input
  // The readers ask a whole document's type; of its pages they read only this one's rotation.
  const document = { ...input.document, pages: [page] } as PdfDocument
  const records = document.records
  const onPage = records.markups.filter((markup) => markup.pageId === page.id)
  const shown = shownScale(document, input)
  const entries = entriesFor([
    records.measurementTypes,
    records.fields,
    records.takeoffFolders,
    records.calibrations,
    shown?.id,
    ...onPage.filter((markup) => markup.kind === 'zone'),
  ])

  const entryOf = (markup: TakeoffMeasurement): MarkupEntry => {
    let entry = entries.get(markup)
    if (!entry) {
      const made = solidsOfMarkup(document, markup, shown)
      const placement = placementOf(document, markup)
      // At plane adds nothing, so a document with neither field hashes as it did.
      const placed = placement === 'atPlane' ? [] : [placement]
      const noted = made.slopeLeftOut ? ['slope-left-out'] : []
      entry = {
        ...made,
        placement,
        hash: hashText(
          JSON.stringify([markup.id, made.reason, made.name, made.solids, ...placed, ...noted]),
        ),
      }
      entries.set(markup, entry)
    }
    return entry
  }
  const takeoff = onPage.filter(
    (markup): markup is TakeoffMeasurement =>
      isMeasurementMarkup(markup) && isTakeoffKind(markup.kind),
  )
  // Every At plane area, hidden too (TP2, rule 5), in sheet order; made only if something is placed.
  let candidates: HostCandidate[] | null = null
  const hostCandidates = (): HostCandidate[] =>
    takeoff.flatMap((markup) => {
      const entry = entryOf(markup)
      if (entry.placement !== 'atPlane') return []
      return entry.solids.flatMap((solid): HostCandidate[] => {
        // A Void takes concrete away: nothing hangs from it (TP10).
        if (solid.kind !== 'area' || solid.void) return []
        if (!solid.pointDepthsMm || markup.kind !== 'measure-area') return [{ solid }]
        if (entry.undersideAt === undefined)
          entry.undersideAt = undersideOf(
            document,
            markup,
            solid.referenceZMm ?? 0,
            (shown as PdfCalibration).ratio,
          )
        return [{ solid, ...(entry.undersideAt ? { undersideAt: entry.undersideAt } : {}) }]
      })
    })

  const solids: Takeoff3dSolid[] = []
  const notShown: Takeoff3dScene['notShown'][number][] = []
  const noHost: { markupId: string; name: string }[] = []
  const slopeLeftOut: { markupId: string; name: string }[] = []
  const hashes: string[] = []
  for (const markup of takeoff) {
    // T10: gone from the sheet, so gone here, and not listed.
    if (hiddenMarkupIds.has(markup.id)) continue
    const entry = entryOf(markup)
    let own = entry.solids
    let hash = entry.hash
    if (entry.slopeLeftOut) slopeLeftOut.push({ markupId: markup.id, name: entry.name })
    if (entry.placement !== 'atPlane' && own.length) {
      candidates ??= hostCandidates()
      const placed = placedSolids(own, entry.placement, candidates)
      own = placed.solids
      if (placed.noHost) noHost.push({ markupId: markup.id, name: entry.name })
      // Crosses markups, so not in the entry's hash: an edit to the host changes this.
      const heights = own.map((solid) =>
        solid.kind === 'column'
          ? solid.points.map((point) => point.referenceZMm)
          : solid.referenceZMm,
      )
      hash = `${hash}:${JSON.stringify([heights, placed.noHost])}`
    }
    // T11: over the color cached, which holds for every Color by.
    const override = colorOverrides?.get(markup.id)
    solids.push(...(override ? own.map((solid) => ({ ...solid, color: override })) : own))
    if (entry.reason) notShown.push({ markupId: markup.id, name: entry.name, reason: entry.reason })
    hashes.push(override ? `${hash}:${override}` : hash)
  }

  const sheet: Takeoff3dSheet = {
    documentId: input.document.documentId,
    pageId: page.id,
    sheetLabel: page.label,
    regionName: shown?.region?.name ?? null,
    pageWidthMm: page.widthMm,
    pageHeightMm: page.heightMm,
    realMmPerPaperMm: shown?.ratio ?? null,
    paperBox: paperBoxOf(page, shown),
    rotationDeg: page.rotation,
  }
  return {
    key: `${sheet.documentId}\n${page.id}\n${shown?.id ?? 'none'}`,
    revision: hashText(JSON.stringify([input.revision ?? '', sheet, hashes])),
    sheet,
    solids,
    notShown,
    ...(noHost.length ? { noHost } : {}),
    ...(slopeLeftOut.length ? { slopeLeftOut } : {}),
  }
}
