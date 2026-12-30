/**
 * Count (`DC`; PDF-3 brief, P3-j): each click with the tool running adds a point to the same count
 * markup; Enter or Escape finishes it; a click on an existing count of the same type (its symbol)
 * continues that count; a Shift-click starts a new count at the clicked point. Points snap as the
 * sketch tools' (M5). The bar shows the running count, the type and the symbol.
 *
 * A new count commits as one markup (`commit`); a continued one as one geometry edit (`edits`). The
 * tool stays armed; Escape with nothing placed ends it. Pure.
 *
 * Step back: `step-back` (Backspace, Delete, Undo) removes the last point of the run with its
 * rotation and mark, `step-forward` (Redo) puts it back until the next placed point or the end of
 * the run. A continued count keeps the points it had before. The second press of a double-click
 * adds no point and the double-click finishes the run as Enter does.
 *
 * Reopen on undo: the tool keeps the runs it saved. A document undo with the tool armed and its run
 * empty that took off the last of them brings that run back live, less its last point; Redo returns
 * the points, then the document's step (`countDocumentUndone`, `PdfToolStep.redoDocument`).
 *
 * Sized counts: the next point's footprint follows the cursor at the condition's size and the scale
 * under it; a Rectangular point takes the bar's Angle (Space turns it by 90°) or, with Align to
 * linework on, the nearest PDF line's angle (`./count-placement`).
 *
 * Detect from drawing: with the bar's Detect on, a click inside a closed circle or rectangle of the
 * PDF linework places the point on its center with its angle (the `detect` hook,
 * `detectCountFootprint` by default), and the preview stands there while the cursor is inside one.
 * An outline of another size than the condition's keeps the condition's size and hands a mismatch
 * to the app (`PdfCountRequest`); the app's answer (`COUNT_CONDITION_FIELD`) moves that point to
 * the chosen condition before anything of it is saved: the run so far is finished and the point
 * starts (or continues, on the page) a count of that condition.
 */
import {
  EMPTY_SNAP_HOLD,
  inferSketchPoint,
  type SketchPointInference,
  type SketchSnapHold,
} from '../../../../editor/sketch/sketch-inference'
import { carriedSnapSettings } from '../../../../editor/snap/settings'
import type { Point2 } from '../../../../geometry/vec2'
import { DEGREES_ERROR, degToRad, parseDegrees } from '../../../../units/angle'
import { resolveMeasurementSettings } from '../../../measure/chain'
import { countFootprintOf, type PdfCountFootprint } from '../../../measure/count-footprint'
import type { PdfMeasurementType } from '../../../model/measurement-type'
import {
  countGeometry,
  countPointValues,
  normalizeCountRotation,
  type PdfCountPointValues,
} from '../../../model/count-geometry'
import type { PdfDocument } from '../../../model/document'
import { type PdfMeasurementMarkup, roundMarkupCoordinate } from '../../../model/markup'
import { PDF_COUNT_SYMBOLS, type PdfCountSymbol } from '../../../model/measurement'
import {
  markupFromDraft,
  OFF_PAGES_MESSAGE,
  PDF_SPACE_FIELD,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStep,
  type PdfToolSteps,
  pagePointer,
} from '../../common'
import { inferenceMarks } from '../../shapes/sketch-bridge'
import {
  applyMeasureTypeField,
  beginMeasureSetup,
  MEASURE_TYPE_FIELD,
  measureDraft,
  measureSetupOf,
  measureTypeById,
  type PdfMeasureRunSeed,
  type PdfMeasureRunSetup,
  type PdfMeasureTypeMemory,
  rememberMeasureType,
} from '../chain/measure-tool-common'
import {
  countMismatchOf,
  DEFAULT_COUNT_PLACEMENT,
  detectedRotation,
  nextCountRotation,
  type PdfCountDetect,
  type PdfCountDetection,
  type PdfCountMismatch,
  type PdfCountPlacementMemory,
  type PdfCountRequest,
  type PdfCountToolStep,
  parseCountConditionChoice,
} from './count-placement'

type CountMarkup = PdfMeasurementMarkup & { kind: 'measure-count' }

export interface CountState {
  /** The page of the count being placed; null before its first point. */
  pageId: string | null
  /** Every point of the count being placed (a continued count's own points first). */
  points: Point2[]
  /**
   * Each point's rotation and mark, index-aligned with `points`: a continued count's own, then 0
   * and '' for each point placed in this run.
   */
  rotations: number[]
  marks: string[]
  /**
   * The existing count this run adds to, how many points it had, and the item groups of those
   * points: a point placed in this run is on the count's own values.
   */
  continuing:
    | ({ markupId: string; before: number } & Pick<
        PdfCountPointValues,
        'itemGroupIds' | 'itemGroups'
      >)
    | null
  /** The points `step-back` removed, oldest first; `step-forward` puts the last one back (B3). */
  removed: CountRemovedPoint[]
  /** The runs this tool saved since it started, oldest first, for reopening on undo (B17). */
  finished: CountFinishedRun[]
  /** The saved run this one reopened; its saved step is on the document's redo stack (B19). */
  reopened: CountFinishedRun | null
  hover: PdfPagePointer | null
  /** The snapped point the next click would place. */
  live: Point2 | null
  inference: SketchPointInference | null
  hold: SketchSnapHold
  setup: PdfMeasureRunSetup
  error: string
  /** The run's condition's footprint (SC2), null for a Symbol count; follows the Type field. */
  footprint: PdfCountFootprint | null
  /** The bar's Angle, radians in [0, 2π) (SC8): Space adds 90°. Rectangular only. */
  angleRad: number
  /** Align to linework (SC8). Rectangular only. */
  align: boolean
  /** The rotation the next point takes at the cursor (0 but for a Rectangular count). */
  liveRotation: number
  /** Detect from drawing (SC8): sized conditions only. */
  detect: boolean
  /** The outline under the cursor the next click would take (Detect on), or null. */
  liveDetection: PdfCountDetection | null
  /** The last point placed on an outline of another size (SC9), until answered or replaced. */
  mismatch: PdfCountMismatch | null
  /** The last mismatch's `seq` (each new one takes the next). */
  mismatchSeq: number
}

/** A point `step-back` took off the run, with its page (the page is free once the run is empty). */
export interface CountRemovedPoint {
  pageId: string
  point: Point2
  rotation: number
  mark: string
}

/** A run as the tool saved it: what a reopening puts back (B17). */
export type CountFinishedRun = Pick<
  CountState,
  'points' | 'rotations' | 'marks' | 'continuing' | 'setup'
> & { pageId: string }

export interface CountToolOptions {
  memory?: PdfMeasureTypeMemory | null
  seed?: PdfMeasureRunSeed
  /** Start by continuing this count (the app's Continue on a selected count). */
  continueId?: string
  /** The bar's Angle and Align for the session (`appCountPlacementMemory`); null: not kept. */
  placement?: PdfCountPlacementMemory | null
  /**
   * Detect from drawing: an outline under a click gives the point's center and angle; absent:
   * `detectCountFootprint` (the tab's linework); null: none.
   */
  detect?: PdfCountDetect | null
}

export const SYMBOL_FIELD = 'measure.countSymbol'
/** The bar's Angle of a Rectangular count (degrees, counterclockwise). */
export const ANGLE_FIELD = 'measure.countAngle'
/** The bar's Align to linework switch. */
export const ALIGN_FIELD = 'measure.countAlign'
/** The bar's Detect switch (sized conditions). */
export const DETECT_FIELD = 'measure.countDetect'
/** The app's answer to a mismatch (`countConditionChoice`): move that point to this condition. */
export const COUNT_CONDITION_FIELD = 'measure.countCondition'
export const MISMATCH_GONE_MESSAGE = 'That point is no longer the last one placed.'
export const MISSING_CONDITION_MESSAGE = 'That condition no longer exists.'
export const CONTINUED_FIELDS_MESSAGE = 'Change a placed count’s type or symbol in the Inspector.'
/** B7: a step back on a continued count with none of the run's points left. */
export const CONTINUED_FLOOR_MESSAGE =
  'The points placed before Continue stay. Select the count to delete them.'

/** How close a click must be to a count's point to continue it, CSS px (beside the symbol). */
export const COUNT_HIT_PX = 6

const KIND = 'measure-count' as const

function countById(context: PdfToolContext, id: string): CountMarkup | null {
  const markup = context.document.records.markups.find((m) => m.id === id)
  return markup?.kind === KIND && !markup.locked ? (markup as CountMarkup) : null
}

/** The setup of a continued count: its own type and values. */
function setupOfCount(context: PdfToolContext, markup: CountMarkup): PdfMeasureRunSetup {
  const type = measureTypeById(context.document, KIND, markup.typeId)
  const base = beginMeasureSetup(context.document, KIND, null)
  return type
    ? measureSetupOf(KIND, type, markup.overrides, { label: markup.labelText, similar: true })
    : { ...base, similar: true }
}

function continued(state: CountState, context: PdfToolContext, markup: CountMarkup): CountState {
  const { rotations, marks, itemGroupIds, itemGroups } = countPointValues(markup.geometry)
  return {
    ...state,
    pageId: markup.pageId,
    points: markup.geometry.points.map((p) => ({ ...p })),
    rotations,
    marks,
    continuing: {
      markupId: markup.id,
      before: markup.geometry.points.length,
      itemGroupIds,
      itemGroups,
    },
    removed: [],
    setup: setupOfCount(context, markup),
    error: '',
  }
}

export function beginCount(context: PdfToolContext, options: CountToolOptions = {}): CountState {
  const placement = options.placement?.get() ?? DEFAULT_COUNT_PLACEMENT
  const state: CountState = {
    pageId: null,
    points: [],
    rotations: [],
    marks: [],
    continuing: null,
    removed: [],
    finished: [],
    reopened: null,
    hover: null,
    live: null,
    inference: null,
    hold: EMPTY_SNAP_HOLD,
    setup: beginMeasureSetup(context.document, KIND, options.memory ?? null, options.seed),
    error: '',
    footprint: null,
    angleRad: normalizeCountRotation(placement.angleRad),
    align: placement.align,
    liveRotation: 0,
    detect: placement.detect,
    liveDetection: null,
    mismatch: null,
    mismatchSeq: 0,
  }
  const markup = options.continueId ? countById(context, options.continueId) : null
  return settled(markup ? continued(state, context, markup) : state, context, null)
}

/** The footprint of the run's condition, or null for a Symbol count. */
export function runFootprint(
  context: Pick<PdfToolContext, 'document'>,
  setup: PdfMeasureRunSetup,
): PdfCountFootprint | null {
  const type = measureTypeById(context.document, KIND, setup.typeId)
  return type ? countFootprintOf(type) : null
}

/** Whether the run places Rectangular points (Space, Angle and Align apply). */
export const runIsRectangular = (state: Pick<CountState, 'footprint'>): boolean =>
  state.footprint?.shape === 'rectangular'

/** The rotation the next point takes at `point` on `pageId` (SC8). */
function rotationAt(
  state: CountState,
  context: PdfToolContext,
  pageId: string,
  point: Point2,
  mmPerPixel: number,
): number {
  return nextCountRotation({
    document: context.document,
    content: context.snapContent,
    footprint: state.footprint,
    values: { angleRad: state.angleRad, align: state.align, detect: state.detect },
    pageId,
    point,
    mmPerPixel,
  })
}

/** The outline the `detect` hook finds at `point` (Detect on, a sized run), or null. */
function detectionAt(
  state: CountState,
  context: PdfToolContext,
  pageId: string,
  point: Point2,
  mmPerPixel: number,
  detect: PdfCountDetect | null,
): PdfCountDetection | null {
  if (!detect || !state.detect || !state.footprint) return null
  return detect({
    document: context.document,
    content: context.snapContent,
    pageId,
    point,
    mmPerPixel,
    footprint: state.footprint,
  })
}

/**
 * The rotation of a point at `point`: on a detected rectangle its angle (turned to the
 * condition's width), else the bar's Angle or Align (`rotationAt`); 0 for a Round or Symbol count.
 */
function placedRotation(
  state: CountState,
  context: PdfToolContext,
  pageId: string,
  point: Point2,
  mmPerPixel: number,
  found: PdfCountDetection | null,
): number {
  if (!runIsRectangular(state)) return 0
  const detected = found && state.footprint ? detectedRotation(found, state.footprint) : null
  return detected !== null
    ? normalizeCountRotation(detected)
    : rotationAt(state, context, pageId, point, mmPerPixel)
}

/**
 * The state with its footprint (the Type in force), the outline under the cursor and the next
 * point's rotation brought up to date.
 */
function settled(
  state: CountState,
  context: PdfToolContext,
  detect: PdfCountDetect | null,
): CountState {
  const footprint = runFootprint(context, state.setup)
  const at = state.hover && state.live ? state.hover : null
  if (!at) return { ...state, footprint, liveRotation: 0, liveDetection: null }
  const withFootprint = { ...state, footprint }
  const pageId = at.page.pageId
  const liveDetection = detectionAt(
    withFootprint,
    context,
    pageId,
    state.live!,
    at.mmPerPixel,
    detect,
  )
  const liveRotation = placedRotation(
    withFootprint,
    context,
    pageId,
    liveDetection?.center ?? state.live!,
    at.mmPerPixel,
    liveDetection,
  )
  return { ...withFootprint, liveRotation, liveDetection }
}

/**
 * Where a click places the next point and its rotation: the snapped point and the rotation there,
 * or the outline the `detect` hook finds under it (its center; its angle for a Rectangular count),
 * with that outline.
 */
function placementAt(
  state: CountState,
  context: PdfToolContext,
  sample: PdfPagePointer,
  point: Point2,
  detect: PdfCountDetect | null,
): { point: Point2; rotation: number; found: PdfCountDetection | null } {
  const pageId = sample.page.pageId
  const found = detectionAt(state, context, pageId, point, sample.mmPerPixel, detect)
  const at = found ? { ...found.center } : point
  return {
    point: at,
    rotation: placedRotation(state, context, pageId, at, sample.mmPerPixel, found),
    found,
  }
}

/** The run with a point just placed at index `pointIndex` on `found`: its mismatch, if any (SC9). */
function withMismatch(
  state: CountState,
  context: PdfToolContext,
  found: PdfCountDetection | null,
): CountState {
  if (!found || !state.pageId) return { ...state, mismatch: null }
  const seq = state.mismatchSeq + 1
  const mismatch = countMismatchOf({
    document: context.document,
    pageId: state.pageId,
    activeTypeId: state.setup.typeId,
    detection: found,
    pointIndex: state.points.length - 1,
    seq,
  })
  return mismatch ? { ...state, mismatch, mismatchSeq: seq } : { ...state, mismatch: null }
}

/** The unlocked, shown count of `typeId` on `pageId` with a point nearest `point`, or null. */
function nearestCountOfType(
  context: PdfToolContext,
  pageId: string,
  point: Point2,
  typeId: string,
): CountMarkup | null {
  let best: { markup: CountMarkup; distance: number } | null = null
  for (const markup of context.document.records.markups) {
    if (markup.kind !== KIND || markup.pageId !== pageId || markup.locked) continue
    if (context.hiddenLayerIds.has(markup.layerId)) continue
    const count = markup as CountMarkup
    if (count.typeId !== typeId) continue
    for (const p of count.geometry.points) {
      const distance = Math.hypot(p.x - point.x, p.y - point.y)
      if (!best || distance < best.distance) best = { markup: count, distance }
    }
  }
  return best?.markup ?? null
}

/**
 * The answer to a mismatch (SC9): the mismatched point leaves the run, the run is finished, and
 * the point continues the count of `target` on its page nearest it, or starts one; its rotation
 * follows the outline for `target`'s size. Nothing of the point was saved before, so it is saved
 * once, with `target`, when that run finishes.
 */
function movedToCondition(
  state: CountState,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
  mismatch: PdfCountMismatch,
  target: PdfMeasurementType,
): PdfToolStep<CountState> {
  const last = state.points.length - 1
  const point = state.points[last]
  const without: CountState = {
    ...state,
    points: state.points.slice(0, last),
    rotations: state.rotations.slice(0, last),
    marks: state.marks.slice(0, last),
    mismatch: null,
  }
  const done = finishCount(without, context, memory)
  const setup =
    applyMeasureTypeField(context.document, done.state.setup, MEASURE_TYPE_FIELD, target.id) ??
    done.state.setup
  const targetFootprint = countFootprintOf(target)
  const rotation =
    targetFootprint?.shape === 'rectangular'
      ? normalizeCountRotation(
          detectedRotation(mismatch.detection, targetFootprint) ?? state.rotations[last] ?? 0,
        )
      : 0
  const existing = nearestCountOfType(context, mismatch.pageId, point, target.id)
  const base: CountState = existing
    ? continued({ ...done.state, setup }, context, existing)
    : { ...done.state, setup, pageId: mismatch.pageId }
  return chained(done, {
    ...base,
    points: [...base.points, { ...point }],
    rotations: [...base.rotations, rotation],
    marks: [...base.marks, ''],
    mismatch: null,
    error: '',
  })
}

/** The run's points as a count geometry, rotations and marks aligned (SC7). */
export const runGeometry = ({
  points,
  rotations,
  marks,
  continuing,
}: Pick<CountState, 'points' | 'rotations' | 'marks' | 'continuing'>) =>
  countGeometry(points, {
    rotations,
    marks,
    itemGroupIds: continuing?.itemGroupIds,
    itemGroups: continuing?.itemGroups,
  })

/**
 * What the run takes of Undo and Redo (`PdfHostedTool.steps`): `back` while it holds a point of
 * its own, and on a continued count at its saved points too, where the step answers with
 * `CONTINUED_FLOOR_MESSAGE` (B7); `forward` while a removed point is held.
 */
export const countSteps = (state: CountState): PdfToolSteps => ({
  back: countBusy(state) || !!state.continuing,
  // A reopened run keeps Redo: the document's redo would bring back the saved count beside the run.
  forward: state.removed.length > 0 || !!state.reopened,
})

/**
 * `step-back` (B5): the last point of the run goes with its rotation and mark, and its mismatch
 * with it. Removing the only point frees the page (B6); a continued count stops at the points it
 * had (B7).
 */
function steppedBack(state: CountState): PdfToolStep<CountState> {
  if (!countBusy(state)) {
    if (!state.continuing) return { state }
    return { state: { ...state, error: CONTINUED_FLOOR_MESSAGE }, error: CONTINUED_FLOOR_MESSAGE }
  }
  const last = state.points.length - 1
  const removed: CountRemovedPoint = {
    pageId: state.pageId!,
    point: state.points[last],
    rotation: state.rotations[last] ?? 0,
    mark: state.marks[last] ?? '',
  }
  return {
    state: {
      ...state,
      pageId: last === 0 && !state.continuing ? null : state.pageId,
      points: state.points.slice(0, last),
      rotations: state.rotations.slice(0, last),
      marks: state.marks.slice(0, last),
      removed: [...state.removed, removed],
      mismatch: null,
      error: '',
    },
  }
}

/**
 * `step-forward` (B3): the last removed point is back as it was placed. Its mismatch is not asked
 * again: the point keeps the run's condition. With every point back on a reopened run, the
 * document's own redo returns the saved count; a run changed since is saved as it is (B19).
 */
function steppedForward(
  state: CountState,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): PdfToolStep<CountState> {
  const back = state.removed.at(-1)
  if (!back) {
    const run = state.reopened
    if (!run) return { state }
    if (!runUnchanged(state, run)) return finishCount(state, context, memory)
    return {
      state: { ...emptiedRun(state, context, memory), finished: [...state.finished, run] },
      redoDocument: true,
    }
  }
  return {
    state: {
      ...state,
      pageId: state.pageId ?? back.pageId,
      points: [...state.points, back.point],
      rotations: [...state.rotations, back.rotation],
      marks: [...state.marks, back.mark],
      removed: state.removed.slice(0, -1),
      error: '',
    },
  }
}

/** Whether the run holds unsaved points. */
export const countBusy = (state: CountState): boolean =>
  state.points.length > (state.continuing?.before ?? 0)

/** The number of points of the count being placed. */
export const runningCount = (state: CountState): number => state.points.length

/**
 * The existing count of the run's type nearest `point` on `pageId` within the hit distance, or null
 * (locked counts and counts in hidden layers are skipped).
 */
export function countAt(
  context: PdfToolContext,
  pageId: string,
  point: Point2,
  typeId: string,
  mmPerPixel: number,
  exceptId: string | null = null,
): CountMarkup | null {
  let best: { markup: CountMarkup; distance: number } | null = null
  for (const markup of context.document.records.markups) {
    if (markup.kind !== KIND || markup.pageId !== pageId || markup.locked) continue
    if (markup.id === exceptId || context.hiddenLayerIds.has(markup.layerId)) continue
    const count = markup as CountMarkup
    if (count.typeId !== typeId) continue
    const size = resolveMeasurementSettings(context.document, count).countSizeMm
    const reach = Math.max(size / 2, COUNT_HIT_PX * mmPerPixel)
    for (const p of count.geometry.points) {
      const distance = Math.hypot(p.x - point.x, p.y - point.y)
      if (distance <= reach && (!best || distance < best.distance))
        best = { markup: count, distance }
    }
  }
  return best?.markup ?? null
}

function withSample(state: CountState, sample: PdfPagePointer): CountState {
  const inference = inferSketchPoint({
    input: sample.point,
    mmPerPixel: sample.mmPerPixel,
    targets: sample.targets,
    hold: state.hold,
    acquired: sample.acquired,
    settings: carriedSnapSettings('sketch', sample),
  })
  return {
    ...state,
    hover: sample,
    inference,
    hold: inference.hold,
    live: inference.point,
    error: '',
  }
}

/** Whether saved points are the run's: the save rounds them to its grid. */
const savedPointsOf = (saved: readonly Point2[], run: readonly Point2[]): boolean =>
  saved.length === run.length &&
  saved.every(
    (point, i) =>
      point.x === roundMarkupCoordinate(run[i].x) && point.y === roundMarkupCoordinate(run[i].y),
  )

/** Whether a reopened run is back as it was saved: its points, their values and its setup. */
function runUnchanged(state: CountState, run: CountFinishedRun): boolean {
  return (
    state.setup === run.setup &&
    state.points.length === run.points.length &&
    state.points.every((point, i) => point === run.points[i]) &&
    state.rotations.every((rotation, i) => rotation === run.rotations[i]) &&
    state.marks.every((mark, i) => mark === run.marks[i])
  )
}

/** Whether going from `before` to `after` took the saved run off the document, and nothing else. */
function undidRun(run: CountFinishedRun, before: PdfDocument, after: PdfDocument): boolean {
  const was = before.records.markups
  const now = after.records.markups
  if (run.continuing) {
    const { markupId, before: floor } = run.continuing
    const saved = was.find((m) => m.id === markupId)
    const left = now.find((m) => m.id === markupId)
    return (
      saved?.kind === KIND &&
      left?.kind === KIND &&
      savedPointsOf(saved.geometry.points, run.points) &&
      left.geometry.points.length === floor
    )
  }
  if (now.length !== was.length - 1) return false
  const left = new Set(now.map((m) => m.id))
  const gone = was.filter((m) => !left.has(m.id))
  const [markup] = gone
  return (
    gone.length === 1 &&
    markup.kind === KIND &&
    markup.pageId === run.pageId &&
    savedPointsOf(markup.geometry.points, run.points)
  )
}

/**
 * After a document undo (`PdfHostedTool.documentUndone`; B17, B18): when it took off the last run
 * this tool saved, that run is live again less its last point; any other undo leaves the tool as
 * it is, so a later edit is never restored over. `before`: the document before the undo.
 */
export function countDocumentUndone(
  state: CountState,
  before: PdfDocument,
  context: PdfToolContext,
): CountState {
  const run = state.finished.at(-1)
  if (!run || state.points.length || state.continuing) return state
  if (!undidRun(run, before, context.document)) return state
  const { state: reopened } = steppedBack({
    ...state,
    pageId: run.pageId,
    points: run.points,
    rotations: run.rotations,
    marks: run.marks,
    continuing: run.continuing,
    setup: run.setup,
    finished: state.finished.slice(0, -1),
    reopened: run,
    removed: [],
    error: '',
    mismatch: null,
  })
  return settled(reopened, context, null)
}

/** The tool ready for the next run, the run's points gone. */
function emptiedRun(
  state: CountState,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): CountState {
  return {
    ...state,
    pageId: null,
    points: [],
    rotations: [],
    marks: [],
    continuing: null,
    removed: [],
    reopened: null,
    setup: state.continuing ? beginMeasureSetup(context.document, KIND, memory) : state.setup,
    error: '',
    mismatch: null,
  }
}

/** The finished count as a commit or an edit, and the tool ready for the next. */
export function finishCount(
  state: CountState,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): PdfToolStep<CountState> {
  const emptied = emptiedRun(state, context, memory)
  if (!countBusy(state) || !state.pageId) return { state: emptied }
  const fresh: CountState = {
    ...emptied,
    finished: [
      ...state.finished,
      {
        pageId: state.pageId,
        points: state.points,
        rotations: state.rotations,
        marks: state.marks,
        continuing: state.continuing,
        setup: state.setup,
      },
    ],
  }
  if (state.continuing)
    return {
      state: fresh,
      edits: [
        {
          id: state.continuing.markupId,
          geometry: runGeometry(state),
        },
      ],
    }
  rememberMeasureType(memory, context.document, state.setup)
  return {
    state: fresh,
    commit: [measureDraft(state.setup, state.pageId, runGeometry(state))],
  }
}

/**
 * Joins the results of two steps (a finish, then the next count's start). The next count is under
 * way, so Repeat off does not end the tool here: it ends once that one is saved.
 */
const chained = (first: PdfToolStep<CountState>, state: CountState): PdfToolStep<CountState> => ({
  state,
  ...(first.commit ? { commit: first.commit } : {}),
  ...(first.edits ? { edits: first.edits } : {}),
  saved: false,
})

export function reduceCount(
  state: CountState,
  event: PdfToolEvent,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null = null,
  placement: PdfCountPlacementMemory | null = null,
  detect: PdfCountDetect | null = null,
): PdfCountToolStep<CountState> {
  const step = reduceCountEvent(state, event, context, memory, placement, detect)
  const next = settled(step.state, context, detect)
  // The app's prompt follows the run's mismatch: a new one is shown, one answered or replaced goes.
  const before = state.mismatch
  const after = next.mismatch
  const request: PdfCountRequest | null =
    after && after.seq !== before?.seq
      ? { kind: 'mismatch', mismatch: after }
      : before && !after
        ? { kind: 'mismatch-gone' }
        : null
  return { ...step, state: next, ...(request ? { request } : {}) }
}

/** The bar's Angle, Align and Detect written to the session memory. */
function remembered(state: CountState, placement: PdfCountPlacementMemory | null): CountState {
  placement?.set({ angleRad: state.angleRad, align: state.align, detect: state.detect })
  return state
}

function reduceCountEvent(
  state: CountState,
  event: PdfToolEvent,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
  placement: PdfCountPlacementMemory | null,
  detect: PdfCountDetect | null,
): PdfToolStep<CountState> {
  switch (event.type) {
    case 'move':
    case 'drag': {
      const sample = pagePointer(event.pointer, context, state.pageId, null, 'count')
      if (!sample) return { state: { ...state, hover: null, live: null, error: '' } }
      return { state: withSample(state, sample) }
    }
    case 'drag-start':
      return { state }
    case 'click':
    case 'drag-end': {
      // The second press of a double-click adds no point (B9); `double-click` follows it.
      if (event.type === 'click' && (event.presses ?? 1) >= 2) return { state }
      const shift = !!event.pointer.shift
      // Shift-click starts a new count: the page under the cursor, not the running count's.
      const locked = shift ? null : state.pageId
      const sample = pagePointer(event.pointer, context, locked, null, 'count')
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      if (shift) {
        const done = finishCount(state, context, memory)
        const next = withSample(settled(done.state, context, null), sample)
        const placed = placementAt(next, context, sample, next.live ?? sample.point, detect)
        return chained(
          done,
          withMismatch(
            {
              ...next,
              pageId: sample.page.pageId,
              points: [placed.point],
              rotations: [placed.rotation],
              marks: [''],
              removed: [],
            },
            context,
            placed.found,
          ),
        )
      }
      const hovered = withSample(state, sample)
      const hit = countAt(
        context,
        sample.page.pageId,
        sample.point,
        state.setup.typeId,
        sample.mmPerPixel,
        state.continuing?.markupId ?? null,
      )
      if (hit) {
        // Continue that count; the run so far is finished first.
        const done = finishCount(hovered, context, memory)
        return chained(done, continued(done.state, context, hit))
      }
      const placed = placementAt(hovered, context, sample, hovered.live ?? sample.point, detect)
      return {
        state: withMismatch(
          {
            ...hovered,
            pageId: hovered.pageId ?? sample.page.pageId,
            points: [...hovered.points, placed.point],
            rotations: [...hovered.rotations, placed.rotation],
            marks: [...hovered.marks, ''],
            removed: [],
          },
          context,
          placed.found,
        ),
      }
    }
    case 'step-back':
      return steppedBack(state)
    case 'step-forward':
      return steppedForward(state, context, memory)
    case 'double-click':
      return finishCount(state, context, memory)
    case 'enter':
      // Enter does what the bar's green button says: Save count (n), or Done with no point of the
      // run's own, which ends the tool.
      if (!countBusy(state)) return { ...finishCount(state, context, memory), done: true }
      return finishCount(state, context, memory)
    case 'escape': {
      const busy = countBusy(state) || !!state.continuing
      if (!busy) return { state, done: true }
      return finishCount(state, context, memory)
    }
    case 'finish':
      return { ...finishCount(state, context, memory), done: true }
    // The bar's Discard points: the run's own points go unsaved (a continued count keeps what it
    // had saved), and the tool stays armed for the next count.
    case 'drop-draft':
      return countBusy(state) ? { state: emptiedRun(state, context, memory) } : { state }
    case 'cancel':
      return {
        state: {
          ...state,
          pageId: null,
          points: [],
          rotations: [],
          marks: [],
          continuing: null,
          removed: [],
          reopened: null,
          error: '',
          mismatch: null,
        },
        done: true,
      }
    case 'typed': {
      const { field, value } = event.input
      if (field === PDF_SPACE_FIELD) {
        // Space turns the next Rectangular point by 90° (SC8).
        if (!runIsRectangular(state)) return { state }
        const angleRad = normalizeCountRotation(state.angleRad + Math.PI / 2)
        return { state: remembered({ ...state, angleRad, error: '' }, placement) }
      }
      if (field === ANGLE_FIELD) {
        const parsed = parseDegrees(String(value))
        if (!parsed.ok) return { state: { ...state, error: DEGREES_ERROR }, error: DEGREES_ERROR }
        const angleRad = normalizeCountRotation(degToRad(parsed.degrees))
        return { state: remembered({ ...state, angleRad, error: '' }, placement) }
      }
      if (field === ALIGN_FIELD) {
        const align = value === true || value === 'true'
        return { state: remembered({ ...state, align, error: '' }, placement) }
      }
      if (field === DETECT_FIELD) {
        const on = value === true || value === 'true'
        return { state: remembered({ ...state, detect: on, error: '' }, placement) }
      }
      if (field === COUNT_CONDITION_FIELD) {
        const choice = parseCountConditionChoice(value)
        const mismatch = state.mismatch
        if (
          !choice ||
          !mismatch ||
          mismatch.seq !== choice.seq ||
          mismatch.pointIndex !== state.points.length - 1 ||
          mismatch.pageId !== state.pageId
        )
          return { state: { ...state, error: MISMATCH_GONE_MESSAGE }, error: MISMATCH_GONE_MESSAGE }
        const target = measureTypeById(context.document, KIND, choice.typeId)
        if (!target)
          return {
            state: { ...state, error: MISSING_CONDITION_MESSAGE },
            error: MISSING_CONDITION_MESSAGE,
          }
        return movedToCondition(state, context, memory, mismatch, target)
      }
      if (field === SYMBOL_FIELD || field === MEASURE_TYPE_FIELD) {
        if (state.continuing)
          return {
            state: { ...state, error: CONTINUED_FIELDS_MESSAGE },
            error: CONTINUED_FIELDS_MESSAGE,
          }
      }
      const setup = applyMeasureTypeField(context.document, state.setup, field, value)
      // Another Type forgets the removed points (B3): they were placed for the one before.
      if (setup) return { state: { ...state, setup, mismatch: null, removed: [] } }
      if (
        field === SYMBOL_FIELD &&
        (PDF_COUNT_SYMBOLS as readonly string[]).includes(String(value))
      )
        return {
          state: { ...state, setup: withSymbol(context, state.setup, value as PdfCountSymbol) },
        }
      return { state }
    }
  }
}

/** The run's own symbol (an override only when it differs from the type's). */
function withSymbol(
  context: PdfToolContext,
  setup: PdfMeasureRunSetup,
  symbol: PdfCountSymbol,
): PdfMeasureRunSetup {
  const type = measureTypeById(context.document, KIND, setup.typeId)
  const overrides = { ...setup.overrides }
  if (type?.countSymbol === symbol || (!type?.countSymbol && symbol === 'circle'))
    delete overrides.countSymbol
  else overrides.countSymbol = symbol
  return { ...setup, overrides }
}

/** The symbol in force for the run. */
export function runSymbol(context: Pick<PdfToolContext, 'document'>, setup: PdfMeasureRunSetup) {
  const type = measureTypeById(context.document, KIND, setup.typeId)
  return setup.overrides.countSymbol ?? type?.countSymbol ?? 'circle'
}

/** The id of the preview of the next point's footprint. */
export const NEXT_POINT_DRAFT_ID = 'pdf-tool-draft-next'

/**
 * The footprint the next click places (SC8): a count of the cursor's point at the next rotation,
 * without a label, drawn as every sized count (the condition's size at the scale under it). None
 * for a Symbol count, or with the cursor on another page than the run's.
 */
function nextPointGhost(state: CountState, pageId: string) {
  if (!state.footprint || !state.live || state.hover?.page.pageId !== pageId) return null
  const at = state.liveDetection?.center ?? state.live
  const setup = { ...state.setup, label: '' }
  return markupFromDraft(
    measureDraft(setup, pageId, countGeometry([at], { rotations: [state.liveRotation] })),
    {
      id: NEXT_POINT_DRAFT_ID,
      author: '',
      now: '',
    },
  )
}

export function countPreview(state: CountState, context: PdfToolContext): PdfToolPreview | null {
  const pageId = state.pageId ?? state.hover?.page.pageId ?? null
  if (!pageId) return null
  const drafts = state.points.length
    ? [
        markupFromDraft(measureDraft(state.setup, pageId, runGeometry(state)), {
          id: 'pdf-tool-draft',
          author: '',
          now: '',
        }),
      ]
    : []
  const ghost = nextPointGhost(state, pageId)
  const marks = inferenceMarks(state.inference, state.live)
  // The outline Detect found under the cursor (SC8), drawn as guides.
  const outline = ghost ? (state.liveDetection?.outline ?? []) : []
  const outlineGuides = outline.map((start, i) => ({
    start,
    end: outline[(i + 1) % outline.length],
  }))
  void context
  return {
    pageId,
    drafts: ghost ? [...drafts, ghost] : drafts,
    markers: [
      ...state.points.map((at) => ({ at, role: 'vertex' as const })),
      ...(marks.cursor ? [marks.cursor] : []),
    ],
    guides: [...marks.guides, ...outlineGuides],
    measurements: [],
  }
}
