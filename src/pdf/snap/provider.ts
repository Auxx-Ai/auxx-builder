/**
 * The one PDF snap provider (PDF-3 plan; brief, P3-g). It turns a page's markups, its measurements
 * (`PdfSnapContent.measurements`) and the linework near the cursor (`PdfSnapContent.linework`) into
 * the builder's `SnapTargets`, and snaps with the builder's engine (`inferSnapPoint` over
 * `inferPointCore`), settings, release hysteresis (`SnapHold`), acquired tracking points and
 * glyphs. It replaces PDF-2's `edit/snap.ts` and `markupSnapTargets`.
 *
 * - **Tools** (the sketch-engine shape tools, and the measure tools of P3-i, P3-j, P3-f): `pagePointer`
 *   of `tools/common.ts` carries `pdfSnapTargets(…).targets`; a tool that snaps itself calls
 *   `pdfSnapPoint`, and picks a reference segment or arc with `pdfPickReference`.
 * - **Grips, drags and the modify tools:** a `PdfPointSnap` port (`createPdfPointSnap`).
 * - **Tab cycling:** `pdfSnapCandidates` lists the distinct snaps under the cursor in the engine's
 *   order, for `advanceCandidateCycle` (`src/editor/snap/cycling.ts`).
 * - **Acquisition:** `acquireCandidate(result.inference, result.targets)` and `stepAcquisition` of
 *   `src/editor/snap/acquisition.ts`, in the host, as in the builder.
 * - **A dense page** (`too-dense`): markups and measurements only, with the status message.
 * - **Perpendicular:** with a drawing start (`from`), the foot of the perpendicular from it on each
 *   straight segment near the cursor is a point target with the `perpendicular` glyph, beside the
 *   engine's perpendicular construction lines.
 *
 * Pure, no React. Page mm throughout.
 */
import {
  type CorePointInference,
  type InferenceGuide,
  inferPointCore,
  SEGMENT_CROSSING_KEY_PREFIX,
  type SnapSegmentTarget,
  type SnapTargets,
} from '../../editor/snap/inference'
import {
  EMPTY_SNAP_HOLD,
  inferSnapPoint,
  type SnapHold,
  type SnapPointInference,
} from '../../editor/snap/point-inference'
import type { AcquiredPoint } from '../../editor/snap/acquisition'
import {
  advanceCandidateCycle,
  beyondCursorStability,
  type CandidateCycle,
  cycleCurrent,
  EMPTY_CANDIDATE_CYCLE,
} from '../../editor/snap/cycling'
import { resolveRotationAngle, signedAngle } from '../../editor/snap/rotation'
import {
  acquiringOn,
  DEFAULT_SNAP_SETTINGS,
  resolveSnapSettings,
  type SnapGlyph,
  type SnapSettings,
  type SnapTool,
} from '../../editor/snap/settings'
import { SNAP_RELEASE_FACTOR, snapRadius } from '../../config/editor-policy'
import { closestPointOnCurve } from '../../geometry/sketch/curves'
import { distance, type Point2, sub, unit } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { PDF_EDIT_SNAP, PDF_SNAP_RELEVANCE } from '../../config/pdf-policy'
import { type LineworkIndex, PDF_LINEWORK_TOO_DENSE_MESSAGE } from '../view/linework-cache'
import { applySheetTransform } from '../project/sheet-links'
import type { PdfSnapContent } from './content'
import { guideLineIdOfTarget, guideLineTargetSink } from './guide-line-targets'
import {
  lineworkTargetSink,
  type PdfLineworkRelevance,
  PDF_SNAP_NEAR_SEGMENTS,
} from './linework-targets'
import {
  markupSnapPoints,
  markupTargetSink,
  type PdfOwnSnapPoint,
  sinkSnapPoints,
} from './markup-targets'
import type { PdfSnapReference } from './reference'
import {
  DEFAULT_PDF_LINEWORK_SNAP_OPTIONS,
  type PdfLineworkSnapOptions,
  pdfGestureSnapSettings,
} from './settings'
import { DEFAULT_PDF_SNAP_RELEVANCE_MODE, type PdfSnapRelevanceMode } from './relevance'
import { addGeometry, newSink, type PdfTargetSink } from './sink'
import { SNAP_CLASS, type SnapClass, type SnapToolRole } from './snap-class'
import {
  clipSinkToCell,
  inSnapCell,
  type PdfSnapNeighbour,
  placeSink,
  sinkNear,
  snapNeighboursNear,
} from './stitch-targets'

const NO_IDS: ReadonlySet<string> = new Set()

/** Where to snap: one page, the cursor, the zoom and what to leave out. */
export interface PdfSnapQuery {
  document: PdfDocument
  pageId: string
  /** The cursor on the page, page mm. */
  point: Point2
  /** Page mm per CSS pixel at the current zoom. */
  mmPerPixel: number
  /** Markup layers switched off (their markups and measurements are not snapped to). */
  hiddenLayerIds?: ReadonlySet<string>
  /** Markups being edited (never snapped to). */
  exceptIds?: ReadonlySet<string>
  /** Linework and measurements; absent: markups only. */
  content?: PdfSnapContent
  /** The drawing start of this step (the previous point): perpendicular feet, tangents, angle. */
  from?: Point2 | null
  /** The pointer type (`touch` widens the radius, `snapRadius`). */
  pointerType?: string
  /**
   * The kind of tool asking (`snapRoleOfKind`): `takeoff` leaves dimension lines out, `count` keeps
   * symbols and annotation at every zoom, under Never too (R12). Default `markup`.
   */
  role?: SnapToolRole
  /**
   * The Snap to annotation switch (R6, `PdfSnapRelevanceMode`); absent: `by-zoom`. `SR-5` reads
   * it from the snap menu (`relevanceModeOf` is the one place it is resolved).
   */
  relevance?: PdfSnapRelevanceMode
  /**
   * Every target of the drawing as before snap relevance, demoted ones included (Tab cycling,
   * R5: a pointer sent on a demoted candidate snaps to it). Default false.
   */
  unfiltered?: boolean
}

export type PdfLineworkSnapStatus = 'none' | 'loading' | 'ready' | 'too-dense' | 'error'

export interface PdfSnapTargetSet {
  targets: SnapTargets
  /** The reference a target key lies on (`PdfSnapReference`), or null (a vertex, a crossing). */
  reference(key: string | null): PdfSnapReference | null
  linework: PdfLineworkSnapStatus
  /** The status line's message (a dense page), or null. */
  message: string | null
  /**
   * The snap class of a target key's linework (`SNAP_CLASS`, R8's status suffix), or null: not
   * linework, or the page has no classes yet. A crossing takes the less prominent of its two.
   */
  snapClass(key: string | null): SnapClass | null
}

/** The attraction radius of a query, mm (the builder's `snapRadius`). */
export const pdfSnapRadius = (query: Pick<PdfSnapQuery, 'mmPerPixel' | 'pointerType'>): number =>
  snapRadius(query.mmPerPixel, query.pointerType)

/** Suffixes of derived target keys that keep their segment's reference. */
const DERIVED_SUFFIX = /:(mid|tan\d+|perp)$/

const concealedDocuments = new WeakMap<PdfDocument, WeakMap<ReadonlySet<string>, PdfDocument>>()

/**
 * `document` without the markups the tab hides or dims (`PdfSnapContent.concealedIds`): one object
 * per document and set, so the target caches keyed by the document keep working.
 */
function withoutConcealed(
  document: PdfDocument,
  concealed: ReadonlySet<string> | null | undefined,
): PdfDocument {
  if (!concealed?.size) return document
  let bySet = concealedDocuments.get(document)
  if (!bySet) {
    bySet = new WeakMap()
    concealedDocuments.set(document, bySet)
  }
  let filtered = bySet.get(concealed)
  if (!filtered) {
    filtered = {
      ...document,
      records: {
        ...document.records,
        markups: document.records.markups.filter((markup) => !concealed.has(markup.id)),
      },
    }
    bySet.set(concealed, filtered)
  }
  return filtered
}

/**
 * The sinks that do not depend on the cursor: the page's markups and its measurements, with its
 * guide lines unless `guides` is false (a stitched neighbour's).
 */
function pageSinks(full: Omit<PdfSnapQuery, 'point' | 'from'>, guides = true): PdfTargetSink[] {
  const query = {
    ...full,
    document: withoutConcealed(full.document, full.content?.concealedIds?.()),
  }
  const hiddenLayerIds = query.hiddenLayerIds ?? NO_IDS
  const exceptIds = query.exceptIds ?? NO_IDS
  const sinks: PdfTargetSink[] = [
    markupTargetSink(query.document, query.pageId, hiddenLayerIds, exceptIds),
  ]
  // Guide lines (RG13): on a dense page too; not while hidden or switched off in the snap menu.
  if (guides && query.document.records.guideLines && query.content?.guideLines?.() !== false) {
    const guides = guideLineTargetSink(query.document, query.pageId, exceptIds)
    if (guides.segments.length) sinks.push(guides)
  }
  const measurements = query.content?.measurements?.({
    document: query.document,
    pageId: query.pageId,
    hiddenLayerIds,
    exceptIds,
  })
  if (measurements && (measurements.points.length || measurements.segments.length)) {
    const sink = newSink()
    addGeometry(sink, 'measure', measurements, 'measurement')
    sinks.push(sink)
  }
  return sinks
}

/**
 * The query's Snap to annotation mode (R6): the query's own, else the snap menu's
 * (`PdfLineworkSnapOptions.snapToAnnotation` through the content, read at each query), else
 * `by-zoom`.
 */
export const relevanceModeOf = (
  query: Pick<PdfSnapQuery, 'relevance' | 'content'>,
): PdfSnapRelevanceMode =>
  query.relevance ??
  query.content?.lineworkOptions?.()?.snapToAnnotation ??
  DEFAULT_PDF_SNAP_RELEVANCE_MODE

/** How the query weighs the linework near the cursor. */
function lineworkRelevanceOf(query: Omit<PdfSnapQuery, 'point' | 'from'>): PdfLineworkRelevance {
  return {
    mmPerPixel: query.mmPerPixel,
    radiusMm: pdfSnapRadius(query),
    classes: query.content?.snapClasses?.(query.pageId) ?? null,
    ...(query.role ? { role: query.role } : {}),
    mode: relevanceModeOf(query),
    ...(query.unfiltered ? { unfiltered: true } : {}),
  }
}

/** The prominence tie-break band of a query (`SnapTargets.weightBandMm`), mm; 0 unfiltered. */
const weightBandOf = (query: Pick<PdfSnapQuery, 'mmPerPixel' | 'unfiltered'>): number =>
  query.unfiltered || !(query.mmPerPixel > 0) ? 0 : PDF_SNAP_RELEVANCE.tieBreakPx * query.mmPerPixel

/** How the query's linework is offered (the snap menu's two switches). */
const lineworkOptionsOf = (query: Pick<PdfSnapQuery, 'content'>): PdfLineworkSnapOptions =>
  query.content?.lineworkOptions?.() ?? DEFAULT_PDF_LINEWORK_SNAP_OPTIONS

/** The snap targets of a query: markups, measurements and the linework near the cursor. */
export function pdfSnapTargets(query: PdfSnapQuery): PdfSnapTargetSet {
  return targetSetOf(query, pageSinks(query))
}

/** The target set of a query over the page's sinks (`pageSinks`), with the linework near the cursor. */
function targetSetOf(query: PdfSnapQuery, page: readonly PdfTargetSink[]): PdfSnapTargetSet {
  // Targets held by hysteresis reach out to the release radius.
  const reach = pdfSnapRadius(query) * SNAP_RELEASE_FACTOR
  let sinks: PdfTargetSink[] = [...page]
  let linework: PdfLineworkSnapStatus = 'none'
  let message: string | null = null
  const state = query.content?.linework?.(query.pageId) ?? null
  if (state) {
    linework = state.status
    if (state.status === 'ready') sinks.push(lineworkSinkOf(query, state.index, query.point, reach))
    else if (state.status === 'too-dense') message = state.message || PDF_LINEWORK_TOO_DENSE_MESSAGE
  }
  // Stitch on: the neighbours near the cursor, each clipped to its cell, and the active page
  // clipped to its own, since the pane then accepts points on every cell.
  const stitch = query.content?.stitch?.(query.pageId) ?? null
  const near = stitch ? snapNeighboursNear(stitch, query.point, reach) : []
  if (stitch && near.length) {
    sinks = sinks.map((sink) => clipSinkToCell(sink, stitch.cell))
    for (const neighbour of near) sinks.push(...neighbourSinks(query, neighbour, reach))
  }
  const feet = query.from ? perpendicularFeet(sinks, query.from, query.point, reach) : null
  if (feet) sinks.push(feet)
  const band = weightBandOf(query)
  const acceptsPoint = stitch
    ? (point: Point2) =>
        inSnapCell(stitch.cell, point) ||
        near.some((neighbour) => inSnapCell(neighbour.cellActive, point))
    : (query.content?.acceptsPoint?.(query.pageId) ?? null)
  const targets: SnapTargets = {
    ...(sinks.length === 1
      ? { points: sinks[0].points, segments: sinks[0].segments }
      : {
          points: sinks.flatMap((sink) => sink.points),
          segments: sinks.flatMap((sink) => sink.segments),
        }),
    ...(band > 0 ? { weightBandMm: band } : {}),
    ...(acceptsPoint ? { acceptsPoint } : {}),
  }
  const reference = (key: string | null): PdfSnapReference | null => {
    if (!key) return null
    for (const candidate of [key, key.replace(DERIVED_SUFFIX, '')])
      for (const sink of sinks) {
        const found = sink.references.get(candidate)
        if (found) return found
      }
    return null
  }
  const classes = sinks.flatMap((sink) => (sink.classes?.size ? [sink.classes] : []))
  const classOf = (key: string): SnapClass | null => {
    for (const candidate of [key, key.replace(DERIVED_SUFFIX, '')])
      for (const map of classes) {
        const found = map.get(candidate)
        if (found) return found as SnapClass
      }
    return null
  }
  const snapClass = (key: string | null): SnapClass | null => {
    if (!key || !classes.length) return null
    if (key.startsWith(SEGMENT_CROSSING_KEY_PREFIX)) {
      const found = key
        .slice(SEGMENT_CROSSING_KEY_PREFIX.length)
        .split('|')
        .map(classOf)
        .filter((value): value is SnapClass => value !== null)
      // The less prominent names the crossing (a wall crossing a leader is the leader's).
      return found.sort((a, b) => CLASS_RANK[a] - CLASS_RANK[b])[0] ?? null
    }
    return classOf(key)
  }
  return { targets, reference, linework, message, snapClass }
}

/** The linework targets of a ready index near `point` (the query's page, or a neighbour's). */
function lineworkSinkOf(
  query: PdfSnapQuery,
  index: LineworkIndex,
  point: Point2,
  reach: number,
): PdfTargetSink {
  return lineworkTargetSink(
    index,
    point,
    reach,
    PDF_SNAP_NEAR_SEGMENTS,
    lineworkOptionsOf(query),
    lineworkRelevanceOf(query),
  )
}

/**
 * A stitched neighbour's targets near the cursor, in the active page's mm: its markups and
 * measurements, and its linework read through the query's content with its page id (lazily: a page
 * not read yet starts reading and offers nothing until it is), clipped to its cell and mapped by
 * its fit. Read in its page mm, at its zoom (the active zoom over its scale).
 */
function neighbourSinks(
  query: PdfSnapQuery,
  neighbour: PdfSnapNeighbour,
  reach: number,
): PdfTargetSink[] {
  const at = applySheetTransform(neighbour.fromActive, query.point)
  const there: PdfSnapQuery = {
    ...query,
    pageId: neighbour.pageId,
    point: at,
    mmPerPixel: query.mmPerPixel / neighbour.scale,
    from: null,
  }
  const farther = reach / neighbour.scale
  const own = pageSinks(there, false).map((sink) => sinkNear(sink, at, farther))
  const state = query.content?.linework?.(neighbour.pageId) ?? null
  if (state?.status === 'ready') own.push(lineworkSinkOf(there, state.index, at, farther))
  const placement = {
    cell: neighbour.cell,
    transform: neighbour.toActive,
    keyPrefix: neighbour.keyPrefix,
  }
  return own.flatMap((sink) => {
    if (!sink.points.length && !sink.segments.length) return []
    const placed = placeSink(sink, placement)
    return placed.points.length || placed.segments.length ? [placed] : []
  })
}

/** Snap classes from the least prominent to the most, for naming a crossing. */
const CLASS_RANK: Readonly<Record<number, number>> = Object.freeze({
  [SNAP_CLASS.furniture]: 0,
  [SNAP_CLASS.ignored]: 0,
  [SNAP_CLASS.hatch]: 1,
  [SNAP_CLASS.shx]: 2,
  [SNAP_CLASS.dimension]: 3,
  [SNAP_CLASS.annotation]: 4,
  [SNAP_CLASS.symbol]: 5,
  [SNAP_CLASS.unknown]: 6,
  [SNAP_CLASS.line]: 7,
  [SNAP_CLASS.structure]: 8,
})

/** The feet of the perpendiculars from `from` on the straight segments, within `reach` of `point`. */
function perpendicularFeet(
  sinks: readonly PdfTargetSink[],
  from: Point2,
  point: Point2,
  reach: number,
): PdfTargetSink | null {
  const feet = newSink()
  for (const sink of sinks)
    for (const segment of sink.segments) {
      // Straight references only: no arc pieces, no flattened curves.
      const reference = sink.references.get(segment.key)
      if (segment.curve || segment.nearest === false || segment.crossings === false) continue
      if (reference?.kind !== 'segment') continue
      const dx = segment.end.x - segment.start.x
      const dy = segment.end.y - segment.start.y
      const length2 = dx * dx + dy * dy
      if (!(length2 > 1e-12)) continue
      const t = ((from.x - segment.start.x) * dx + (from.y - segment.start.y) * dy) / length2
      if (t < 0 || t > 1) continue
      const foot = { x: segment.start.x + t * dx, y: segment.start.y + t * dy }
      if (distance(foot, point) > reach || distance(foot, from) <= 1e-9) continue
      const key = `${segment.key}:perp`
      feet.points.push({ key, point: foot, kind: 'perpendicular' })
      feet.references.set(key, reference)
    }
  return feet.points.length ? feet : null
}

// ── Point snapping ───────────────────────────────────────────────────────────────────────────

/**
 * The status bar's name of a demoted kind: the Low snap classes, as in "Endpoint · annotation".
 */
const LOW_CLASS_NAMES: Readonly<Partial<Record<SnapClass, string>>> = Object.freeze({
  [SNAP_CLASS.dimension]: 'dimension',
  [SNAP_CLASS.annotation]: 'annotation',
  [SNAP_CLASS.symbol]: 'symbol',
  [SNAP_CLASS.shx]: 'text',
})

/** The status-bar label of a snap: the glyph's name, with R8's suffix on a Low class. */
export function pdfSnapLabel(glyph: SnapGlyph, snapClass: SnapClass | null = null): string {
  const name = snapClass === null ? undefined : LOW_CLASS_NAMES[snapClass]
  return name ? `${PDF_SNAP_LABELS[glyph]} · ${name}` : PDF_SNAP_LABELS[glyph]
}

/** Status-bar names of the glyphs. */
export const PDF_SNAP_LABELS: Readonly<Record<SnapGlyph, string>> = Object.freeze({
  endpoint: 'Endpoint',
  midpoint: 'Midpoint',
  intersection: 'Intersection',
  center: 'Center',
  nearest: 'Nearest',
  perpendicular: 'Perpendicular',
  quadrant: 'Quadrant',
  tangent: 'Tangent',
})

export interface PdfSnapOptions {
  /** The user's settings with held modifiers applied; absent: the builder's defaults. */
  settings?: SnapSettings
  /** The settings entry the angle resolves through (default `sketch`). */
  tool?: SnapTool
  /** Hysteresis memory of the previous event. */
  hold?: SnapHold
  /** Acquired tracking points of the run. */
  acquired?: readonly AcquiredPoint[]
  /** The previous segment (ending at `from`): angle base, parallel and equal length. */
  previousSegment?: { start: Point2; end: Point2 } | null
  /** Alt held: no snapping. */
  free?: boolean
}

export interface PdfSnapResult {
  /** The snapped point, page mm (the cursor itself when nothing is near). */
  point: Point2
  glyph: SnapGlyph | null
  /** The glyph's name, or null. */
  label: string | null
  targetKey: string | null
  /** The segment or arc the snap lies on, if any. */
  reference: PdfSnapReference | null
  guides: InferenceGuide[]
  /** Pass back as `hold` with the next event. */
  hold: SnapHold
  /** The engine's whole answer (for `acquireCandidate`). */
  inference: SnapPointInference
  /** The targets it snapped among (for `acquireCandidate`'s extensions). */
  targets: SnapTargets
  linework: PdfLineworkSnapStatus
  message: string | null
}

const resolvedSettings = (options: PdfSnapOptions) => {
  const settings = options.settings ?? DEFAULT_SNAP_SETTINGS
  return resolveSnapSettings(
    options.tool ?? 'sketch',
    options.free ? { ...settings, master: false } : settings,
  )
}

/** Snaps the cursor of `query` with the builder's engine. */
export function pdfSnapPoint(query: PdfSnapQuery, options: PdfSnapOptions = {}): PdfSnapResult {
  const set = pdfSnapTargets(query)
  const inference = inferSnapPoint({
    input: query.point,
    radiusMm: pdfSnapRadius(query),
    settings: resolvedSettings(options),
    start: query.from ?? null,
    previousSegment: options.previousSegment ?? null,
    targets: set.targets,
    hold: options.hold ?? EMPTY_SNAP_HOLD,
    ...(options.acquired?.length ? { acquired: options.acquired } : {}),
  })
  return {
    point: inference.point,
    glyph: inference.glyph,
    label: inference.glyph
      ? pdfSnapLabel(inference.glyph, set.snapClass(inference.targetKey))
      : null,
    targetKey: inference.targetKey,
    reference: inference.glyph ? set.reference(inference.targetKey) : null,
    guides: inference.guides,
    hold: inference.hold,
    inference,
    targets: set.targets,
    linework: set.linework,
    message: set.message,
  }
}

// ── Picking a reference ──────────────────────────────────────────────────────────────────────

export interface PdfReferencePick {
  reference: PdfSnapReference
  /** The closest point of the reference, page mm. */
  point: Point2
  distanceMm: number
}

/**
 * The straight segment or arc nearest the cursor within the snap radius (P3-i: a linework or
 * markup segment as a dimension's reference, an arc for Radius, Diameter and Arc length), or null.
 * `accept` limits the kinds (default both). Flattened curves that are no circle are not offered.
 */
export function pdfPickReference(
  query: PdfSnapQuery,
  accept: readonly PdfSnapReference['kind'][] = ['segment', 'arc'],
): PdfReferencePick | null {
  const set = pdfSnapTargets({ ...query, from: null })
  const radius = pdfSnapRadius(query)
  let best: PdfReferencePick | null = null
  for (const segment of set.targets.segments) {
    const reference = set.reference(segment.key)
    if (!reference || !accept.includes(reference.kind)) continue
    const closest = closestOn(segment, query.point)
    const d = distance(closest, query.point)
    if (d > radius || (best && d >= best.distanceMm)) continue
    best = { reference, point: closest, distanceMm: d }
  }
  return best
}

/** Mirror's picked axis (`pdfPickAxis`): a straight line and the point of it under the cursor. */
export interface PdfAxisPick {
  start: Point2
  end: Point2
  point: Point2
  /** What it is, for the status bar. */
  label: string
  /** Where it comes from: a markup, a measurement, the drawing's linework or the page's edge. */
  source: PdfSnapReference['source'] | 'page'
  /** The guide line it is (`source` `guide-line`, RG11); absent: none. */
  guideLineId?: string
}

const AXIS_LABELS: Readonly<Record<PdfSnapReference['source'], string>> = Object.freeze({
  markup: 'Markup edge',
  measurement: 'Measurement',
  linework: 'Drawing line',
  'guide-line': 'Guide line',
})

/**
 * Mirror's axis: the straight segment nearest the cursor within the snap radius (a markup or
 * measurement edge, a linework line; `pdfPickReference`), else an edge of the page within the
 * radius, else null. Arcs are no axis.
 */
export function pdfPickAxis(query: PdfSnapQuery): PdfAxisPick | null {
  const pick = pdfPickReference(query, ['segment'])
  if (pick?.reference.kind === 'segment')
    return {
      start: pick.reference.start,
      end: pick.reference.end,
      point: pick.point,
      label: AXIS_LABELS[pick.reference.source],
      source: pick.reference.source,
      ...guideLineOf(pick.reference.id),
    }
  const page = query.document.pages.find((item) => item.id === query.pageId)
  if (!page) return null
  const w = page.widthMm
  const h = page.heightMm
  const corners = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ]
  const radius = pdfSnapRadius(query)
  let best: PdfAxisPick | null = null
  let bestDistance = radius
  for (const [i, start] of corners.entries()) {
    const end = corners[(i + 1) % 4]
    const point = closestOn({ key: '', sourceId: '', start, end }, query.point)
    const d = distance(point, query.point)
    if (d > bestDistance) continue
    bestDistance = d
    best = { start, end, point, label: 'Page edge', source: 'page' }
  }
  return best
}

/**
 * Every straight line of the drawing (linework) and every page edge within the snap radius of the
 * cursor, nearest first: the fixed lines a line tool on markups can take, each reached by Tab where
 * they overlap.
 */
export function pdfPickFixedLines(query: PdfSnapQuery): PdfAxisPick[] {
  const set = pdfSnapTargets({ ...query, from: null })
  const radius = pdfSnapRadius(query)
  const found: { pick: PdfAxisPick; distance: number }[] = []
  const seen = new Set<string>()
  for (const segment of set.targets.segments) {
    const reference = set.reference(segment.key)
    // The drawing's lines and the guide lines (RG11: Align, Trim/Extend and Mirror onto them).
    if (
      reference?.kind !== 'segment' ||
      (reference.source !== 'linework' && reference.source !== 'guide-line')
    )
      continue
    const point = closestOn(segment, query.point)
    const d = distance(point, query.point)
    const key = `${reference.start.x},${reference.start.y}:${reference.end.x},${reference.end.y}`
    if (d > radius || seen.has(key)) continue
    seen.add(key)
    found.push({
      pick: {
        start: reference.start,
        end: reference.end,
        point,
        label: AXIS_LABELS[reference.source],
        source: reference.source,
        ...guideLineOf(reference.id),
      },
      distance: d,
    })
  }
  const page = query.document.pages.find((item) => item.id === query.pageId)
  if (page) {
    const corners = [
      { x: 0, y: 0 },
      { x: page.widthMm, y: 0 },
      { x: page.widthMm, y: page.heightMm },
      { x: 0, y: page.heightMm },
    ]
    for (const [i, start] of corners.entries()) {
      const end = corners[(i + 1) % 4]
      const point = closestOn({ key: '', sourceId: '', start, end }, query.point)
      const d = distance(point, query.point)
      if (d <= radius)
        found.push({ pick: { start, end, point, label: 'Page edge', source: 'page' }, distance: d })
    }
  }
  return found.sort((a, b) => a.distance - b.distance).map((item) => item.pick)
}

/** The guide line a reference id names (`guide-line:<id>`), as an axis pick's field. */
function guideLineOf(referenceId: string): { guideLineId?: string } {
  const id = guideLineIdOfTarget(referenceId)
  return id ? { guideLineId: id } : {}
}

function closestOn(segment: SnapSegmentTarget, point: Point2): Point2 {
  if (segment.curve) return closestPointOnCurve(segment, point).point
  const dx = segment.end.x - segment.start.x
  const dy = segment.end.y - segment.start.y
  const length2 = dx * dx + dy * dy
  const t =
    length2 > 0
      ? Math.min(
          1,
          Math.max(
            0,
            ((point.x - segment.start.x) * dx + (point.y - segment.start.y) * dy) / length2,
          ),
        )
      : 0
  return { x: segment.start.x + t * dx, y: segment.start.y + t * dy }
}

// ── Tab cycling ──────────────────────────────────────────────────────────────────────────────

export interface PdfSnapCandidate {
  /** The target key (`CandidateCycle` steps by it). */
  key: string
  point: Point2
  glyph: SnapGlyph
  label: string
  reference: PdfSnapReference | null
  /**
   * A target snap relevance leaves out (R5, listed with `demoted`): snapping lands on it only from
   * a query with `unfiltered`.
   */
  demoted?: boolean
}

/** Candidates listed at most. */
export const PDF_SNAP_CANDIDATES_MAX = 8

export interface PdfSnapCandidateOptions
  extends Pick<PdfSnapOptions, 'settings' | 'tool' | 'free'> {
  /**
   * After the offered snaps, the ones snap relevance leaves out (`unfiltered`), marked `demoted`
   * (R5: Tab reaches everything). The Tab cycles of the tools and of the point snap port ask for
   * them; a tool sent onto a demoted choice snaps through `PdfSnapQuery.unfiltered`. Default false.
   */
  demoted?: boolean
}

/**
 * The distinct point snaps under the cursor in the engine's own order (the first is what
 * `pdfSnapPoint` gives without hysteresis): each round runs `inferPointCore` with the positions
 * already listed refused. Construction snaps (no glyph) end the list. With `demoted`, the snaps of
 * the unfiltered targets follow, each position once.
 */
export function pdfSnapCandidates(
  query: PdfSnapQuery,
  options: PdfSnapCandidateOptions = {},
  max: number = PDF_SNAP_CANDIDATES_MAX,
): PdfSnapCandidate[] {
  const settings = resolvedSettings(options)
  if (!settings.master) return []
  const taken: Point2[] = []
  const out: PdfSnapCandidate[] = []
  const start = query.from ?? null
  const collect = (set: PdfSnapTargetSet, demoted: boolean) => {
    while (out.length < max) {
      const accepts = (p: Point2) =>
        (set.targets.acceptsPoint?.(p) ?? true) && !taken.some((q) => distance(p, q) <= 1e-6)
      const core: CorePointInference = inferPointCore({
        input: query.point,
        radiusMm: pdfSnapRadius(query),
        start,
        ray: null,
        directed: query.point,
        previousTargetKey: null,
        releaseFactor: 1,
        accepts: () => true,
        targets: { ...set.targets, acceptsPoint: accepts },
        kinds: settings.kinds,
      })
      if (!core.glyph || !core.targetKey) break
      taken.push(core.point)
      out.push({
        key: core.targetKey,
        point: core.point,
        glyph: core.glyph,
        label: pdfSnapLabel(core.glyph, set.snapClass(core.targetKey)),
        reference: set.reference(core.targetKey),
        ...(demoted ? { demoted: true } : {}),
      })
    }
  }
  collect(pdfSnapTargets(query), false)
  if (options.demoted && !query.unfiltered)
    collect(pdfSnapTargets({ ...query, unfiltered: true }), true)
  return out
}

/**
 * One Tab step (`step` ±1) of a snap cycle at `position` (CSS px; `advanceCandidateCycle`,
 * anchored): a fresh list is collected first. When the list starts with a demoted candidate (R5:
 * nothing is offered at the cursor, so the cursor's own snap is no candidate), the first Tab takes
 * that one instead of skipping it.
 */
export function stepPdfSnapCycle(
  cycle: CandidateCycle<PdfSnapCandidate>,
  position: Point2,
  step: number,
  collect: () => readonly PdfSnapCandidate[],
): CandidateCycle<PdfSnapCandidate> {
  if (!cycle.anchor) {
    const fresh = advanceCandidateCycle(cycle, position, 0, collect)
    if (step > 0 && fresh.candidates[0]?.demoted) return fresh
    return advanceCandidateCycle(fresh, position, step, collect)
  }
  return advanceCandidateCycle(cycle, position, step, collect)
}

/**
 * The Tab choice of a snap cycle, or null: a candidate other than the first (the engine's own
 * answer), or a demoted first one, which the engine never gives without Tab.
 */
export function pdfSnapCycleChoice(
  cycle: CandidateCycle<PdfSnapCandidate>,
): PdfSnapCandidate | null {
  const current = cycleCurrent(cycle)
  return current && (cycle.index > 0 || current.demoted) ? current : null
}

// ── A ray from an origin (Rotate's reference and angle rays) ────

/** The label of a ray taken parallel to a segment (the builder's `PARALLEL_RAY_LABEL`). */
export const PDF_PARALLEL_RAY_LABEL = 'Along edge'

/** A pointer too close to the origin gives no ray, mm. */
const RAY_MIN_MM = 1e-6

export interface PdfRaySnapOptions extends Pick<PdfSnapOptions, 'settings' | 'hold' | 'free'> {
  /** The reference ray (any length) the angle ray is measured from; null: the reference pick. */
  reference?: Point2 | null
  /** The ray key of the previous event (release hysteresis of the angle increments). */
  previousKey?: string | null
}

export interface PdfRaySnapResult {
  /** The point the ray runs through: the snapped point, the point on the segment, or the cursor on the ray. */
  point: Point2
  /** Unit direction from the origin; null with the pointer on the origin. */
  direction: Point2 | null
  /** `point` through a snapped point, `parallel` along a segment, `angle` an increment, `free`. */
  kind: 'point' | 'parallel' | 'angle' | 'free'
  /** The key to hold for the next event (null: free). */
  key: string | null
  /** The angle from the reference ray, in (−π, π]; absent while the reference is picked. */
  radians?: number
  glyph: SnapGlyph | null
  label: string | null
  /** The segment a parallel ray runs along. */
  edge?: { start: Point2; end: Point2 }
  guides: { start: Point2; end: Point2 }[]
  hold: SnapHold
  message: string | null
}

/**
 * The ray from `origin` toward the cursor of `query`, as the builder's Rotate picks it
 * (`src/editor/snap/rotation.ts`): through a snapped point (endpoint, midpoint, center, quadrant,
 * intersection), else parallel to the straight segment under the cursor (`pdfPickReference`),
 * oriented toward the cursor's side of the origin, else the pointer ray snapped to the Rotate
 * tool's angle increments: measured from `options.reference` once it is picked, from +X while it
 * is picked.
 */
export function pdfSnapRay(
  query: PdfSnapQuery,
  origin: Point2,
  options: PdfRaySnapOptions = {},
): PdfRaySnapResult {
  const reference = (options.reference && unit(options.reference, RAY_MIN_MM)) ?? null
  const user = options.settings ?? DEFAULT_SNAP_SETTINGS
  const settings = resolveSnapSettings('rotate', options.free ? { ...user, master: false } : user)
  const measured = (direction: Point2) =>
    reference ? { radians: signedAngle(reference, direction) } : {}
  const snapped = pdfSnapPoint(
    { ...query, from: null },
    { settings: user, hold: options.hold, free: options.free },
  )
  const base = { hold: snapped.hold, message: snapped.message }
  // 1. Through a snapped point.
  if (snapped.glyph && snapped.glyph !== 'nearest' && snapped.targetKey) {
    const direction = unit(sub(snapped.point, origin), RAY_MIN_MM)
    if (direction)
      return {
        ...base,
        point: snapped.point,
        direction,
        kind: 'point',
        key: snapped.targetKey,
        ...measured(direction),
        glyph: snapped.glyph,
        label: snapped.label,
        guides: [{ start: { ...origin }, end: snapped.point }],
      }
  }
  // 2. Parallel to the segment under the cursor.
  const pick = settings.master ? pdfPickReference(query, ['segment']) : null
  if (pick?.reference.kind === 'segment') {
    const { start, end, id } = pick.reference
    const axis = unit(sub(end, start), RAY_MIN_MM)
    if (axis) {
      const toward = sub(query.point, origin)
      const sign = toward.x * axis.x + toward.y * axis.y < 0 ? -1 : 1
      const direction = { x: axis.x * sign, y: axis.y * sign }
      const reach = Math.max(distance(query.point, origin), RAY_MIN_MM)
      return {
        ...base,
        point: pick.point,
        direction,
        kind: 'parallel',
        key: `${id}:parallel`,
        ...measured(direction),
        glyph: 'nearest',
        label: PDF_PARALLEL_RAY_LABEL,
        edge: { start, end },
        guides: [
          { start, end },
          {
            start: { ...origin },
            end: { x: origin.x + direction.x * reach, y: origin.y + direction.y * reach },
          },
        ],
      }
    }
  }
  // 3. The pointer ray on the angle increments.
  const angle = resolveRotationAngle({
    origin,
    reference,
    pointer: query.point,
    radiusMm: pdfSnapRadius(query),
    settings,
    previousKey: options.previousKey ?? null,
  })
  const free = unit(sub(query.point, origin), RAY_MIN_MM)
  if (!free)
    return {
      ...base,
      point: query.point,
      direction: null,
      kind: 'free',
      key: null,
      glyph: null,
      label: null,
      guides: [],
    }
  const along = distance(query.point, origin)
  return {
    ...base,
    point: angle.key
      ? { x: origin.x + angle.direction.x * along, y: origin.y + angle.direction.y * along }
      : query.point,
    direction: angle.direction,
    kind: angle.key ? 'angle' : 'free',
    key: angle.key,
    ...measured(angle.direction),
    glyph: null,
    label: null,
    guides: angle.guides.map((guide) => ({ start: guide.start, end: guide.end })),
  }
}

// ── Moving points ──────────────────────────────────────────────

/** A point of the moved markups, at its place before the move. */
export interface PdfMovingPoint {
  key: string
  point: Point2
}

/** The page a move runs on: `PdfSnapQuery` without the cursor (each moving point is one). */
export type PdfMovingSnapQuery = Omit<PdfSnapQuery, 'point' | 'from'>

/**
 * The page's markup and measurement targets of a move, built once (`pdfMovingSnapBase`) and shared
 * by its moving points and, where the caller keeps it, by the pointer events of one drag.
 */
export interface PdfMovingSnapBase {
  readonly sink: PdfTargetSink
}

export interface PdfMovingSnapOptions {
  settings?: SnapSettings
  /** Alt held: no snapping. */
  free?: boolean
  /** Hysteresis memory per moving point, from the previous result. */
  holds?: ReadonlyMap<string, SnapHold>
  /** The targets of an earlier call with the same document, page, layers and `exceptIds`. */
  base?: PdfMovingSnapBase
}

export interface PdfMovingSnapResult {
  /** The corrected travel, page mm. */
  delta: Point2
  /** The own point that snapped (its key), or null. */
  winner: string | null
  /** Where the winner stands after the move, or null. */
  point: Point2 | null
  glyph: SnapGlyph | null
  label: string | null
  targetKey: string | null
  reference: PdfSnapReference | null
  /** The engine's guides, running to the own points they aligned. */
  guides: { start: Point2; end: Point2 }[]
  /** Every moving point after the move; `active`: it snapped or aligned. */
  own: { key: string; point: Point2; active: boolean }[]
  /** Pass back as `holds` with the next event. */
  holds: ReadonlyMap<string, SnapHold>
  message: string | null
}

/** The targets a move shares between its moving points. */
export function pdfMovingSnapBase(query: PdfMovingSnapQuery): PdfMovingSnapBase {
  const sinks = pageSinks(query)
  if (sinks.length === 1) return { sink: sinks[0] }
  const references = new Map<string, PdfSnapReference>()
  for (const sink of sinks) for (const [key, value] of sink.references) references.set(key, value)
  return {
    sink: {
      points: sinks.flatMap((sink) => sink.points),
      segments: sinks.flatMap((sink) => sink.segments),
      references,
    },
  }
}

/**
 * The targets of `base` that can answer at `at`: points within `reach`, points that send a
 * horizontal or vertical tracking line passing within `reach`, and segments whose extent (an arc
 * piece's with its bulge) comes within `reach`. A moving point has no drawing start, so nothing
 * farther away can attract it; the engine then runs over these few instead of the whole page.
 */
function targetsNear(base: PdfTargetSink, at: Point2, reach: number): SnapTargets {
  const points = base.points.filter((target) => {
    const dx = Math.abs(target.point.x - at.x)
    const dy = Math.abs(target.point.y - at.y)
    return target.align || target.alignOnly
      ? dx <= reach || dy <= reach
      : dx <= reach && dy <= reach
  })
  const segments = base.segments.filter((segment) => {
    const pad =
      reach +
      (segment.curve
        ? Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y)
        : 0)
    return (
      at.x >= Math.min(segment.start.x, segment.end.x) - pad &&
      at.x <= Math.max(segment.start.x, segment.end.x) + pad &&
      at.y >= Math.min(segment.start.y, segment.end.y) - pad &&
      at.y <= Math.max(segment.start.y, segment.end.y) + pad
    )
  })
  return { points, segments }
}

/** Corrections closer than this are one (the tie rule), mm. */
const MOVING_TIE_MM = 1e-6

/**
 * Snaps a move by its own points (E1 to E3), the builder's corner rule of `snapItemCenter`
 * (`src/editor/placement-snap.ts`) on this provider. Each of `points` is snapped where it stands
 * after the raw travel `delta`:
 *
 * 1. the answer with a glyph and the smallest correction wins, a point snap (endpoint, midpoint,
 *    center, quadrant, intersection) before a nearest point on a segment, as in the engine; on a
 *    tie the earlier of `points` (the caller lists the press's nearest, or the base point, first);
 * 2. without a glyph, the nearest horizontal or vertical tracking line of each axis (each may come
 *    from another own point), else the smallest other construction snap.
 *
 * The markup and measurement targets are built once (`options.base`, else here) and the engine
 * runs per point over the few of them near it (`targetsNear`) plus the linework the grid index
 * finds there. No angle applies: a moved body has no `from`.
 */
export function pdfSnapMovingPoints(
  query: PdfMovingSnapQuery,
  points: readonly PdfMovingPoint[],
  delta: Point2,
  options: PdfMovingSnapOptions = {},
): PdfMovingSnapResult {
  const settings = resolvedSettings(options)
  const result = (
    travel: Point2,
    extra: Partial<PdfMovingSnapResult> = {},
    active: ReadonlySet<string> = NO_IDS,
  ): PdfMovingSnapResult => ({
    delta: travel,
    winner: null,
    point: null,
    glyph: null,
    label: null,
    targetKey: null,
    reference: null,
    guides: [],
    holds: new Map(),
    message: null,
    ...extra,
    own: points.map((p) => ({
      key: p.key,
      point: { x: p.point.x + travel.x, y: p.point.y + travel.y },
      active: active.has(p.key),
    })),
  })
  if (!points.length || !settings.master) return result({ ...delta })

  const radius = pdfSnapRadius(query)
  const reach = radius * SNAP_RELEASE_FACTOR
  const base = (options.base ?? pdfMovingSnapBase(query)).sink
  const state = query.content?.linework?.(query.pageId) ?? null
  const lineworkOptions = lineworkOptionsOf(query)
  const relevance = lineworkRelevanceOf(query)
  const band = weightBandOf(query)
  const message =
    state?.status === 'too-dense' ? state.message || PDF_LINEWORK_TOO_DENSE_MESSAGE : null
  const holds = new Map<string, SnapHold>()

  interface Answer {
    key: string
    /** The own point before the move. */
    origin: Point2
    at: Point2
    inference: SnapPointInference
    correction: Point2
    size: number
    reference(): PdfSnapReference | null
    /** The snap class of the snapped linework (R8's suffix), or null. */
    snapClass(): SnapClass | null
  }
  const answers: Answer[] = points.map((p) => {
    const at = { x: p.point.x + delta.x, y: p.point.y + delta.y }
    const near = targetsNear(base, at, reach)
    const drawn =
      state?.status === 'ready'
        ? lineworkTargetSink(
            state.index,
            at,
            reach,
            PDF_SNAP_NEAR_SEGMENTS,
            lineworkOptions,
            relevance,
          )
        : null
    const targets: SnapTargets = {
      ...(drawn
        ? {
            points: [...near.points, ...drawn.points],
            segments: [...near.segments, ...drawn.segments],
          }
        : near),
      ...(band > 0 ? { weightBandMm: band } : {}),
    }
    const inference = inferSnapPoint({
      input: at,
      radiusMm: radius,
      settings,
      start: null,
      targets,
      hold: options.holds?.get(p.key) ?? EMPTY_SNAP_HOLD,
    })
    holds.set(p.key, inference.hold)
    const correction = { x: inference.point.x - at.x, y: inference.point.y - at.y }
    return {
      key: p.key,
      origin: p.point,
      at,
      inference,
      correction,
      size: Math.hypot(correction.x, correction.y),
      reference: () => {
        const key = inference.targetKey
        if (!key) return null
        for (const candidate of [key, key.replace(DERIVED_SUFFIX, '')]) {
          const found = base.references.get(candidate) ?? drawn?.references.get(candidate)
          if (found) return found
        }
        return null
      },
      snapClass: () => {
        const key = inference.targetKey
        if (!key || !drawn?.classes?.size) return null
        for (const candidate of [key, key.replace(DERIVED_SUFFIX, '')]) {
          const found = drawn.classes.get(candidate)
          if (found) return found as SnapClass
        }
        return null
      },
    }
  })

  // 1. A glyph: point snaps before nearest points, then the smallest correction, then the order.
  let best: Answer | null = null
  const rank = (answer: Answer) => (answer.inference.glyph === 'nearest' ? 1 : 0)
  for (const answer of answers) {
    if (!answer.inference.glyph) continue
    if (
      !best ||
      rank(answer) < rank(best) ||
      (rank(answer) === rank(best) && answer.size < best.size - MOVING_TIE_MM)
    )
      best = answer
  }
  if (best) {
    // From the own point straight to the target, so it lands on it exactly.
    const travel = {
      x: best.inference.point.x - best.origin.x,
      y: best.inference.point.y - best.origin.y,
    }
    const glyph = best.inference.glyph!
    return result(
      travel,
      {
        winner: best.key,
        point: { ...best.inference.point },
        glyph,
        label: pdfSnapLabel(glyph, best.snapClass()),
        targetKey: best.inference.targetKey,
        reference: best.reference(),
        guides: best.inference.guides.map((guide) => ({ start: guide.start, end: guide.end })),
        holds,
        message,
      },
      new Set([best.key]),
    )
  }

  // 2. No glyph: the nearest horizontal or vertical tracking line of each axis.
  const AXIS = 1e-9
  interface AxisPick {
    answer: Answer
    guide: InferenceGuide
    shift: number
  }
  let alongX: AxisPick | null = null
  let alongY: AxisPick | null = null
  let other: Answer | null = null
  for (const answer of answers) {
    if (!(answer.size > MOVING_TIE_MM)) continue
    let axis = false
    for (const guide of answer.inference.guides) {
      const horizontal = Math.abs(guide.start.y - guide.end.y) <= AXIS
      const vertical = Math.abs(guide.start.x - guide.end.x) <= AXIS
      if (horizontal === vertical) continue
      axis = true
      // A horizontal line fixes y, a vertical one x.
      if (horizontal) {
        const shift = answer.correction.y
        if (!alongY || Math.abs(shift) < Math.abs(alongY.shift) - MOVING_TIE_MM)
          alongY = { answer, guide, shift }
      } else {
        const shift = answer.correction.x
        if (!alongX || Math.abs(shift) < Math.abs(alongX.shift) - MOVING_TIE_MM)
          alongX = { answer, guide, shift }
      }
    }
    if (!axis && (!other || answer.size < other.size - MOVING_TIE_MM)) other = answer
  }
  if (alongX || alongY) {
    const correction = { x: alongX?.shift ?? 0, y: alongY?.shift ?? 0 }
    const travel = { x: delta.x + correction.x, y: delta.y + correction.y }
    const picks = [alongX, alongY].filter((pick): pick is AxisPick => pick !== null)
    const guides = picks.map(({ answer, guide }) => {
      // The guide runs from the point it tracks through to the own point where it now stands.
      const landed = { x: answer.at.x + correction.x, y: answer.at.y + correction.y }
      const from =
        distance(guide.start, answer.inference.point) >= distance(guide.end, answer.inference.point)
          ? guide.start
          : guide.end
      return { start: { ...from }, end: landed }
    })
    const first = picks[0].answer
    return result(
      travel,
      {
        winner: first.key,
        point: { x: first.at.x + correction.x, y: first.at.y + correction.y },
        targetKey: first.inference.targetKey,
        guides,
        holds,
        message,
      },
      new Set(picks.map((pick) => pick.answer.key)),
    )
  }
  if (other) {
    const travel = {
      x: other.inference.point.x - other.origin.x,
      y: other.inference.point.y - other.origin.y,
    }
    return result(
      travel,
      {
        winner: other.key,
        point: { ...other.inference.point },
        targetKey: other.inference.targetKey,
        guides: other.inference.guides.map((guide) => ({ start: guide.start, end: guide.end })),
        holds,
        message,
      },
      new Set([other.key]),
    )
  }
  return result({ ...delta }, { holds, message })
}

/** The corners (lower-left first, counterclockwise) and the center of an extent, as moving points. */
export function extentMovingPoints(extent: {
  minX: number
  minY: number
  maxX: number
  maxY: number
}): PdfMovingPoint[] {
  const { minX, minY, maxX, maxY } = extent
  return [
    { key: 'bounds:c0', point: { x: minX, y: minY } },
    { key: 'bounds:c1', point: { x: maxX, y: minY } },
    { key: 'bounds:c2', point: { x: maxX, y: maxY } },
    { key: 'bounds:c3', point: { x: minX, y: maxY } },
    { key: 'bounds:c', point: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 } },
  ]
}

/** `points`, or the corners and center of their bounds when there are more than `max` (E1). */
export function capMovingPoints(
  points: readonly PdfMovingPoint[],
  max: number = PDF_EDIT_SNAP.maxDragPoints,
): PdfMovingPoint[] {
  if (points.length <= max) return [...points]
  const xs = points.map((p) => p.point.x)
  const ys = points.map((p) => p.point.y)
  return extentMovingPoints({
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  })
}

/**
 * The points a body drag pressed at `press` moves by (E1, E3): a press within `radiusMm` of an own
 * point drags by that point alone, so the user chooses which point lands; elsewhere every point
 * competes (capped, `capMovingPoints`), the nearest to the press first for the tie rule. Without
 * own points (a text markup) the pressed spot itself moves, as before this plan.
 */
export function pressedMovingPoints(
  points: readonly PdfMovingPoint[],
  press: Point2,
  radiusMm: number,
  max: number = PDF_EDIT_SNAP.maxDragPoints,
): PdfMovingPoint[] {
  if (!points.length) return [{ key: 'press', point: { ...press } }]
  let nearest = points[0]
  for (const p of points) if (distance(p.point, press) < distance(nearest.point, press)) nearest = p
  if (distance(nearest.point, press) <= radiusMm) return [nearest]
  // A stable sort: points at one distance keep their order.
  return capMovingPoints(points, max).sort(
    (a, b) => distance(a.point, press) - distance(b.point, press),
  )
}

/**
 * The own snap points of `markup` (E1): a markup's from `markupSnapPoints`, a measurement's from
 * the content's measurement source asked for this markup alone.
 */
export function pdfOwnSnapPoints(
  document: PdfDocument,
  markup: PdfMarkup,
  content?: PdfSnapContent,
): PdfOwnSnapPoint[] {
  const own = markupSnapPoints(markup)
  if (own.length || !content?.measurements) return own
  const geometry = content.measurements({
    document: { ...document, records: { ...document.records, markups: [markup] } },
    pageId: markup.pageId,
    hiddenLayerIds: NO_IDS,
    exceptIds: NO_IDS,
  })
  if (!geometry.points.length && !geometry.segments.length) return []
  const sink = newSink()
  addGeometry(sink, 'measure', geometry, 'measurement')
  // The ends of a measurement's segments are its points too (a chain's vertices).
  for (const segment of geometry.segments) {
    sink.points.push({ key: `measure:${segment.id}:a`, point: segment.start })
    sink.points.push({ key: `measure:${segment.id}:b`, point: segment.end })
  }
  return sinkSnapPoints(sink)
}

// ── The port of grips, drags and modify tools ────────────────────────────────────────────────

export interface PdfPointSnapQuery extends PdfSnapQuery {
  /** Alt held: no snapping. */
  free?: boolean
  /** Shift held: orthogonal inverted for this gesture (`pdfGestureSnapSettings`). */
  shift?: boolean
  /** The segment before `from` (a grip's angle base, parallel and equal length). */
  previousSegment?: { start: Point2; end: Point2 } | null
  /** Acquired tracking points of the tool run (snap tracking). */
  acquired?: readonly AcquiredPoint[]
  /**
   * Tab cycling: 0 for a pointer move of a pick that can be cycled, +1 or −1 for Tab and Shift+Tab
   * at the same cursor. Absent: the gesture does not cycle (a pointer drag).
   */
  cycle?: number
}

export interface PdfPointSnapResult {
  point: Point2
  /** What it snapped to (for the status bar), absent when nothing. */
  label?: string
  glyph?: SnapGlyph | null
  reference?: PdfSnapReference | null
  message?: string | null
  /** The engine's dashed guides (angle, tracking, parallel), page mm; absent when none. */
  guides?: readonly { start: Point2; end: Point2 }[]
  /** The key of what it snapped to, and the targets it snapped among (for `observe` of a tracker). */
  targetKey?: string | null
  targets?: SnapTargets
  /** The point is a Tab choice, not the engine's first answer. */
  cycled?: boolean
}

/** A move snapped by the port: `PdfMovingSnapQuery` with the gesture's modifiers. */
export interface PdfPointMovingQuery extends PdfMovingSnapQuery {
  /** Alt held: no snapping. */
  free?: boolean
}

/**
 * Snaps a page point for a grip, a drag or a modify tool. Beside the point snap itself:
 * `moving` snaps a move by its own points (`pdfSnapMovingPoints`), `ownPoints` gives a markup's
 * (`pdfOwnSnapPoints`), and `release` forgets the hysteresis at the start of a gesture.
 */
export interface PdfPointSnap {
  (query: PdfPointSnapQuery): PdfPointSnapResult
  moving(
    query: PdfPointMovingQuery,
    points: readonly PdfMovingPoint[],
    delta: Point2,
  ): PdfMovingSnapResult
  ownPoints(document: PdfDocument, markup: PdfMarkup): PdfOwnSnapPoint[]
  /** A ray from `origin` toward the query's cursor (`pdfSnapRay`): Rotate's rays, the rotate grips. */
  ray(query: PdfPointSnapQuery, origin: Point2, reference?: Point2 | null): PdfRaySnapResult
  /** Mirror's picked axis under the query's cursor (`pdfPickAxis`); Alt (`free`) picks none. */
  axis(query: PdfPointSnapQuery): PdfAxisPick | null
  /**
   * The drawing lines and page edges under the query's cursor, nearest first
   * (`pdfPickFixedLines`): a line tool's fixed lines; Alt (`free`) picks none.
   */
  fixedLines(query: PdfPointSnapQuery): PdfAxisPick[]
  /**
   * Whether the angle setting holds drawn lines hard on its rays (Orthogonal, or Shift held): a
   * destination measured from a base point then keeps its direction and does not land by another
   * own point.
   */
  constrained(modifiers?: { shift?: boolean }): boolean
  /** Whether a Tab choice other than the first candidate is held at the cursor. */
  cycling(): boolean
  /** Whether resting on a snap point acquires it with the current settings (snap tracking). */
  acquiring(): boolean
  release(): void
}

/**
 * A point snap bound to the app's content and settings (read at each call), keeping its own
 * hysteresis between calls. With a `from` (a grip's fixed neighbour) the angle setting applies as
 * when drawing, Shift inverting orthogonal. Without options: markups only, the builder's default settings.
 *
 * A move (`moving`) keeps the page's targets while the document, the page, the hidden layers and
 * the markups left out stay the same, so one drag builds them once.
 */
export function createPdfPointSnap(
  options: {
    content?: () => PdfSnapContent | undefined
    settings?: () => SnapSettings | undefined
  } = {},
): PdfPointSnap {
  let hold: SnapHold = EMPTY_SNAP_HOLD
  let holds: ReadonlyMap<string, SnapHold> = new Map()
  let rayKey: string | null = null
  // Tab cycling: the candidates collected at the cursor of the first Tab, kept while the cursor
  // stays within the stability radius (`advanceCandidateCycle`, anchored, in CSS pixels).
  let cycle: CandidateCycle<PdfSnapCandidate> = EMPTY_CANDIDATE_CYCLE
  let kept: {
    document: PdfDocument
    pageId: string
    hidden: ReadonlySet<string> | undefined
    except: string
    content: PdfSnapContent | undefined
    base: PdfMovingSnapBase
  } | null = null
  const point = (query: PdfPointSnapQuery): PdfPointSnapResult => {
    const content = query.content ?? options.content?.()
    const settings = pdfGestureSnapSettings(options.settings?.() ?? DEFAULT_SNAP_SETTINGS, {
      shift: query.shift,
    })
    const full = { ...query, ...(content ? { content } : {}) }
    // Tab cycling: the list is collected at the first Tab only, so a pointer move costs no more
    // than its own snap; leaving the stability radius drops the choice.
    if (query.cycle === undefined || query.free) cycle = EMPTY_CANDIDATE_CYCLE
    else {
      const position = {
        x: query.point.x / query.mmPerPixel,
        y: query.point.y / query.mmPerPixel,
      }
      if (beyondCursorStability(cycle.anchor, position)) cycle = EMPTY_CANDIDATE_CYCLE
      if (query.cycle !== 0) {
        const collect = () => pdfSnapCandidates(full, { settings, demoted: true })
        cycle = stepPdfSnapCycle(cycle, position, query.cycle, collect)
      }
      const chosen = pdfSnapCycleChoice(cycle)
      if (chosen)
        return {
          point: chosen.point,
          label: chosen.label,
          glyph: chosen.glyph,
          reference: chosen.reference,
          message: null,
          targetKey: chosen.key,
          cycled: true,
        }
    }
    const result = pdfSnapPoint(full, {
      settings,
      hold,
      free: query.free,
      previousSegment: query.previousSegment ?? null,
      ...(query.acquired?.length ? { acquired: query.acquired } : {}),
    })
    hold = result.hold
    return {
      point: result.point,
      ...(result.label ? { label: result.label } : {}),
      glyph: result.glyph,
      reference: result.reference,
      message: result.message,
      ...(result.guides.length
        ? { guides: result.guides.map((guide) => ({ start: guide.start, end: guide.end })) }
        : {}),
      targetKey: result.targetKey,
      targets: result.targets,
    }
  }
  const moving: PdfPointSnap['moving'] = (query, points, delta) => {
    const content = query.content ?? options.content?.()
    const full = { ...query, ...(content ? { content } : {}) }
    const except = [...(query.exceptIds ?? NO_IDS)].sort().join('\u0000')
    if (
      !kept ||
      kept.document !== query.document ||
      kept.pageId !== query.pageId ||
      kept.hidden !== query.hiddenLayerIds ||
      kept.except !== except ||
      kept.content !== content
    )
      kept = {
        document: query.document,
        pageId: query.pageId,
        hidden: query.hiddenLayerIds,
        except,
        content,
        base: pdfMovingSnapBase(full),
      }
    const result = pdfSnapMovingPoints(full, points, delta, {
      settings: options.settings?.() ?? DEFAULT_SNAP_SETTINGS,
      free: query.free,
      holds,
      base: kept.base,
    })
    holds = result.holds
    return result
  }
  return Object.assign(point, {
    moving,
    ownPoints: (document: PdfDocument, markup: PdfMarkup) =>
      pdfOwnSnapPoints(document, markup, options.content?.()),
    ray: (query: PdfPointSnapQuery, origin: Point2, reference: Point2 | null = null) => {
      const content = query.content ?? options.content?.()
      const result = pdfSnapRay({ ...query, ...(content ? { content } : {}) }, origin, {
        settings: options.settings?.() ?? DEFAULT_SNAP_SETTINGS,
        hold,
        free: query.free,
        reference,
        previousKey: rayKey,
      })
      hold = result.hold
      rayKey = result.key
      return result
    },
    axis: (query: PdfPointSnapQuery) => {
      if (query.free) return null
      const content = query.content ?? options.content?.()
      return pdfPickAxis({ ...query, from: null, ...(content ? { content } : {}) })
    },
    fixedLines: (query: PdfPointSnapQuery) => {
      if (query.free) return []
      const content = query.content ?? options.content?.()
      return pdfPickFixedLines({ ...query, from: null, ...(content ? { content } : {}) })
    },
    constrained: (modifiers: { shift?: boolean } = {}) => {
      const settings = pdfGestureSnapSettings(options.settings?.() ?? DEFAULT_SNAP_SETTINGS, {
        shift: modifiers.shift,
      })
      const angle = resolveSnapSettings('sketch', settings).angle
      return settings.master && angle.mode !== 'off' && angle.strength === 'hard'
    },
    cycling: () => pdfSnapCycleChoice(cycle) !== null,
    acquiring: () => acquiringOn('sketch', options.settings?.() ?? DEFAULT_SNAP_SETTINGS),
    release: () => {
      hold = EMPTY_SNAP_HOLD
      holds = new Map()
      rayKey = null
      kept = null
      cycle = EMPTY_CANDIDATE_CYCLE
    },
  })
}

/** The default point snap of the edit overlays (markups only, default settings). */
export const snapPdfPoint: PdfPointSnap = createPdfPointSnap()
