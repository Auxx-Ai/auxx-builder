/**
 * The Combine tool (`CM`): a pick tool that collects closed markups of one page and Merges,
 * Subtracts or Intersects them on Enter, over the command of the selection's Combine
 * (`combineMarkupsMutation`). The tool stays armed and every combine is one undo step.
 *
 * - **Picks:** a click on a combinable markup (rectangle, ellipse, polygon, cloud, Area, Perimeter,
 *   zone; zones of the first pick's zone set only) adds it, a click on a picked one removes it, a
 *   drag adds every combinable markup the stroke crosses (never removes). A markup is hit on its
 *   outline or anywhere inside it, filled or not; hidden layers and markups hidden in the view are
 *   passed over. A locked or other markup is refused with its reason (the no-entry cursor).
 * - **The keeper:** the first pick, within the rule of CB3 (a measurement wins over a plain shape,
 *   `combineKeeper`), drawn with a stronger outline; ⇧-click on a pick makes it the keeper, and on
 *   a markup not picked yet adds it as the keeper.
 * - **Preview:** the picks tinted, the result's outline drawn over them; Subtract's cutters dashed
 *   (the part removed). A refusal of the result (no overlap, a cut covering the keeper, a polygon
 *   with a hole...) shows in the bar and disables the bar's Combine.
 * - **Keys (PB-5's contract):** Enter, double-click or the bar's Combine apply (one undo step) and
 *   leave the tool armed; Enter with nothing picked ends the tool (the bar's Done); the bar's
 *   Discard picks drops them as Escape does; Backspace, Delete and ⌘/Ctrl Z step back a pick and
 *   ⇧⌘/Ctrl Z brings it back (`steps`); Escape drops a running drag, then the picks, else leaves
 *   the tool. A pick on another page applies the picks first (a single pick there is dropped);
 *   leaving the tool with a valid combine waiting applies it (`finishesOnLeave`).
 *
 * The bar: Merge | Subtract | Intersect and, for Merge, Close gaps up to (paper mm, A6),
 * remembered per browser (`auxx-pdf-combine` v1, `./combine-memory.ts`).
 */
import { PDF_COMBINE_TOOL } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import {
  type HostedToolTraits,
  NO_TOUCH_KEYS,
  withTraits,
} from '../../../shell/tools/hosted-tool-traits'
import type { BarMode } from '../../../shell/actions/bar-mode-keys'
import type { ToolCursor } from '../../../ui/tool-cursor'
import { combineMarkupsMutation } from '../../commands/combine'
import {
  COMBINE_MESSAGES,
  combineCandidates,
  combineKeeper,
  combinePieces,
  combineRegions,
  PDF_COMBINE_OPERATIONS,
  type PdfCombineOperation,
} from '../../edit/combine'
import {
  isRegionMarkupKind,
  markupRegionLoops,
  type PdfRegionMarkup,
} from '../../edit/region-markups'
import { markupHit } from '../../markups/geometry/hits'
import { MARKUP_GEOMETRY } from '../../markups/geometry/policy'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup, PdfMarkupStyle } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import { flattenVertices, pointInPolygon } from '../../model/polygon'
import { stackToPageMm } from '../../view/page-layout'
import {
  dropButton,
  endButtons,
  greenButton,
  markupFromDraft,
  PDF_DRAWING_TRAITS,
  PDF_FINISH_FIELD,
  pageUnderPoint,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStatusField,
  type PdfToolStatusRow,
  type PdfToolStep,
  type PdfToolSteps,
} from '../common'
import { appCombineMemory, type CombineToolOptions, type PdfCombineMemory } from './combine-memory'

export const PDF_COMBINE_TOOL_ID = 'pdf-combine'
export const PDF_COMBINE_CHORD = 'CM'

export const COMBINE_OPERATION_FIELD = 'combine.operation'
export const COMBINE_GAP_FIELD = 'combine.gap'

export const COMBINE_NOTHING_MESSAGE = 'The stroke crossed no shape that can be combined.'

const OPERATION_LABELS: Readonly<
  Record<PdfCombineOperation, { label: string; tooltip: string; verb: string }>
> = {
  merge: { label: 'Merge', tooltip: 'Merge: the union of the picked shapes', verb: 'merge' },
  subtract: {
    label: 'Subtract',
    tooltip: 'Subtract: the first pick minus the others',
    verb: 'subtract',
  },
  intersect: {
    label: 'Intersect',
    tooltip: 'Intersect: only the part common to every pick',
    verb: 'intersect',
  },
}

// ── State ────────────────────────────────────────────────────────────────────────────────────

/** One click or drag of the run: markups added, one removed, or the keeper chosen. */
export interface CombinePick {
  add?: string[]
  remove?: string
  keeper?: string
}

/** The markup under the cursor: picked, pickable, or refused with its reason. */
export interface CombineHover {
  pageId: string
  markupId: string
  refused: string | null
}

export interface CombineState {
  /** The page of the picks; null: none picked. */
  pageId: string | null
  /** The picks in order (step back pops the last into `undone`). */
  picks: CombinePick[]
  undone: CombinePick[]
  hover: CombineHover | null
  /** A drag running: its page, path (page mm) and the markups it crossed. */
  stroke: { pageId: string; path: Point2[]; ids: string[] } | null
  options: CombineToolOptions
  error: string
}

export interface CombineToolOptionsInput {
  memory?: PdfCombineMemory | null
  /** The markups hidden in the view now (Hide in view, isolate): never picked. */
  hiddenMarkupIds?: () => ReadonlySet<string> | null | undefined
}

interface Run {
  memory: PdfCombineMemory | null
  hiddenMarkupIds: () => ReadonlySet<string> | null | undefined
}

export function beginCombine(memory: PdfCombineMemory | null = appCombineMemory): CombineState {
  return {
    pageId: null,
    picks: [],
    undone: [],
    hover: null,
    stroke: null,
    options: memory?.read() ?? { operation: 'merge', gapPaperMm: 0 },
    error: '',
  }
}

// ── Picks ────────────────────────────────────────────────────────────────────────────────────

/** The picked markup ids in pick order and the keeper chosen by ⇧-click (null: the default). */
export function combinePicked(
  picks: readonly CombinePick[],
  document?: Pick<PdfDocument, 'records'>,
): { ids: string[]; keeperId: string | null } {
  const ids: string[] = []
  let keeperId: string | null = null
  for (const pick of picks) {
    for (const id of pick.add ?? []) if (!ids.includes(id)) ids.push(id)
    if (pick.remove) {
      const at = ids.indexOf(pick.remove)
      if (at >= 0) ids.splice(at, 1)
      if (keeperId === pick.remove) keeperId = null
    }
    if (pick.keeper) keeperId = pick.keeper
  }
  if (!document) return { ids, keeperId }
  // Markups deleted since (an undo, another tab) drop out.
  const known = new Set(document.records.markups.map((markup) => markup.id))
  const live = ids.filter((id) => known.has(id))
  return { ids: live, keeperId: keeperId && live.includes(keeperId) ? keeperId : null }
}

/** Whether markups are picked and waiting for Enter. */
export const combineHasPicks = (state: Pick<CombineState, 'picks'>): boolean =>
  combinePicked(state.picks).ids.length > 0

// ── Hits ─────────────────────────────────────────────────────────────────────────────────────

/** Whether `point` lies in a region markup's filled region (even-odd, the outline counted in). */
function regionHolds(markup: PdfRegionMarkup, point: Point2): boolean {
  let inside = false
  for (const loop of markupRegionLoops(markup)) {
    const place = pointInPolygon(point, flattenVertices(loop, true))
    if (place === 'boundary') return true
    if (place === 'inside') inside = !inside
  }
  return inside
}

/**
 * The markups of `pageId` under `point`, topmost first: on their outline (within the pick
 * tolerance), or inside a closed one whether filled or not. Hidden layers and markups skipped.
 */
export function combineMarkupsAt(
  document: PdfDocument,
  pageId: string,
  point: Point2,
  mmPerPixel: number,
  hiddenLayerIds: ReadonlySet<string>,
  hiddenMarkupIds?: ReadonlySet<string> | null,
): PdfMarkup[] {
  const tolerance = MARKUP_GEOMETRY.pickTolerancePx * mmPerPixel
  const out: PdfMarkup[] = []
  const markups = document.records.markups
  for (let i = markups.length - 1; i >= 0; i--) {
    const markup = markups[i]
    if (markup.pageId !== pageId || hiddenLayerIds.has(markup.layerId)) continue
    if (hiddenMarkupIds?.has(markup.id)) continue
    if (
      (isRegionMarkupKind(markup.kind) && regionHolds(markup as PdfRegionMarkup, point)) ||
      markupHit(markup, point, tolerance)
    )
      out.push(markup)
  }
  return out
}

/** Why `markup` cannot join the picks `ids` (its kind, its zone set, a lock), or null. */
function pickRefusal(
  document: PdfDocument,
  ids: readonly string[],
  markup: PdfMarkup,
): string | null {
  const byId = new Map(document.records.markups.map((m) => [m.id, m]))
  const picked = ids.flatMap((id) => byId.get(id) ?? [])
  const { refused } = combineCandidates([...picked, markup])
  return refused.find((entry) => entry.markup.id === markup.id)?.reason ?? null
}

// ── The result ───────────────────────────────────────────────────────────────────────────────

/** What the picks would give now: the keeper, and the result's loops or the refusal. */
export interface CombineEvaluation {
  ids: string[]
  keeperId: string | null
  keeper: PdfRegionMarkup | null
  /** The picked markups in pick order. */
  markups: PdfRegionMarkup[]
  /** The result's loops (page mm); null with a refusal or fewer than two picks. */
  loops: PdfMeasureVertex[][] | null
  /** Why the picks cannot be applied now; null when they can. */
  refusal: string | null
}

const evaluations = new WeakMap<object, Map<string, CombineEvaluation>>()

/** The picks of `state` evaluated on `document` (cached per document and picks). */
export function evaluateCombine(
  state: Pick<CombineState, 'picks' | 'options'>,
  document: PdfDocument,
): CombineEvaluation {
  const { ids, keeperId } = combinePicked(state.picks, document)
  const { operation, gapPaperMm } = state.options
  const key = `${operation}|${operation === 'merge' ? gapPaperMm : 0}|${keeperId ?? ''}|${ids.join(',')}`
  let cache = evaluations.get(document.records.markups)
  if (!cache) {
    cache = new Map()
    evaluations.set(document.records.markups, cache)
  }
  const known = cache.get(key)
  if (known) return known
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  const markups = ids.flatMap((id) => byId.get(id) ?? [])
  const { candidates, refused } = combineCandidates(markups)
  const keeper = combineKeeper(candidates, keeperId ?? undefined)
  const out: CombineEvaluation = {
    ids,
    keeperId,
    keeper,
    markups: candidates,
    loops: null,
    refusal: null,
  }
  if (refused.length) out.refusal = refused[0].reason
  else if (candidates.length < 2 || !keeper) out.refusal = COMBINE_MESSAGES.two
  else {
    const others = candidates.filter((markup) => markup.id !== keeper.id)
    const regions = combineRegions({
      operation,
      keeper,
      others,
      closeGapsMm: operation === 'merge' ? gapPaperMm : 0,
    })
    if (!regions.ok) out.refusal = regions.message
    else {
      const pieces = combinePieces(regions, keeper, document)
      if (!pieces.ok) out.refusal = pieces.message
      else out.loops = regions.loops
    }
  }
  cache.set(key, out)
  return out
}

// ── Steps ────────────────────────────────────────────────────────────────────────────────────

/** The picks applied (one undo step), the tool armed again; a refusal keeps them. */
function applyPicks(state: CombineState, context: PdfToolContext): PdfToolStep<CombineState> {
  const evaluation = evaluateCombine(state, context.document)
  if (!evaluation.ids.length) return { state: { ...state, picks: [], undone: [], pageId: null } }
  if (evaluation.refusal)
    return { state: { ...state, error: evaluation.refusal }, error: evaluation.refusal }
  const { operation, gapPaperMm } = state.options
  return {
    state: { ...state, picks: [], undone: [], pageId: null, hover: null, error: '' },
    mutation: combineMarkupsMutation(
      {
        operation,
        ids: evaluation.ids,
        ...(evaluation.keeperId ? { keeperId: evaluation.keeperId } : {}),
        ...(operation === 'merge' && gapPaperMm > 0 ? { closeGapsMm: gapPaperMm } : {}),
      },
      context.newId ? { newId: context.newId } : {},
    ),
  }
}

/** `pick` added to the run on `pageId` (a new run when none is waiting). */
const withPick = (
  state: CombineState,
  pageId: string,
  pick: CombinePick,
): PdfToolStep<CombineState> => ({
  state: {
    ...state,
    pageId,
    // Picks of another page (all removed by now) are not stepped back into.
    picks: state.pageId === pageId ? [...state.picks, pick] : [pick],
    undone: [],
    error: '',
  },
})

/**
 * A press on `pageId` while picks wait on another page: they are applied first (PB-5's rule); a
 * single pick, which applies nothing, is dropped.
 */
function leavePage(
  state: CombineState,
  pageId: string,
  context: PdfToolContext,
): PdfToolStep<CombineState> {
  if (!state.pageId || state.pageId === pageId || !combineHasPicks(state)) return { state }
  const { ids } = combinePicked(state.picks, context.document)
  if (ids.length < 2) return { state: { ...state, picks: [], undone: [], pageId: null } }
  return applyPicks(state, context)
}

/** `second` after `first` (a press on another page applied the picks first). */
function after(
  first: PdfToolStep<CombineState>,
  second: (state: CombineState) => PdfToolStep<CombineState>,
): PdfToolStep<CombineState> {
  if (first.error) return first
  const next = second(first.state)
  return first.mutation ? { ...next, mutation: first.mutation } : next
}

/** The cursor's page and point (the stroke's page while dragging). */
function pointOf(
  state: CombineState,
  pointer: PdfToolPointer,
  context: PdfToolContext,
): { pageId: string; point: Point2 } | null {
  if (state.stroke) {
    const slot = context.stack.byId.get(state.stroke.pageId)
    return slot ? { pageId: state.stroke.pageId, point: stackToPageMm(slot, pointer.stack) } : null
  }
  const under = pageUnderPoint(context.stack, pointer.stack)
  return under ? { pageId: under.pageId, point: stackToPageMm(under.slot, pointer.stack) } : null
}

/** The picks of the run on `pageId` (none when they are of another page). */
const pickedOn = (state: CombineState, pageId: string, document: PdfDocument): string[] =>
  state.pageId === pageId ? combinePicked(state.picks, document).ids : []

function hovered(
  state: CombineState,
  at: { pageId: string; point: Point2 },
  pointer: PdfToolPointer,
  context: PdfToolContext,
  run: Run,
): CombineState {
  const top = combineMarkupsAt(
    context.document,
    at.pageId,
    at.point,
    pointer.mmPerPixel,
    context.hiddenLayerIds,
    run.hiddenMarkupIds(),
  )[0]
  if (!top) return state.hover ? { ...state, hover: null } : state
  const picked = pickedOn(state, at.pageId, context.document)
  const refused = picked.includes(top.id) ? null : pickRefusal(context.document, picked, top)
  const hover = { pageId: at.pageId, markupId: top.id, refused }
  const same =
    state.hover?.markupId === hover.markupId &&
    state.hover.pageId === hover.pageId &&
    state.hover.refused === hover.refused
  return same ? state : { ...state, hover }
}

/** A click: the markup under it picked, removed, or made the keeper (⇧). */
function clicked(
  state: CombineState,
  at: { pageId: string; point: Point2 },
  pointer: PdfToolPointer,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<CombineState> {
  const top = combineMarkupsAt(
    context.document,
    at.pageId,
    at.point,
    pointer.mmPerPixel,
    context.hiddenLayerIds,
    run.hiddenMarkupIds(),
  )[0]
  if (!top) return { state: { ...state, error: '' } }
  const picked = pickedOn(state, at.pageId, context.document)
  if (picked.includes(top.id)) {
    if (!pointer.shift) return withPick(state, at.pageId, { remove: top.id })
    const { keeper } = evaluateCombine(state, context.document)
    return keeper?.id === top.id ? { state } : withPick(state, at.pageId, { keeper: top.id })
  }
  const refused = pickRefusal(context.document, picked, top)
  if (refused) return { state: { ...state, error: refused }, error: refused }
  return withPick(state, at.pageId, {
    add: [top.id],
    ...(pointer.shift ? { keeper: top.id } : {}),
  })
}

/** The combinable markups along the segment `from`–`to` the stroke has not taken yet. */
function crossed(
  state: CombineState,
  stroke: NonNullable<CombineState['stroke']>,
  from: Point2,
  to: Point2,
  pointer: PdfToolPointer,
  context: PdfToolContext,
  run: Run,
): string[] {
  const step = Math.max(PDF_COMBINE_TOOL.strokeStepPx * pointer.mmPerPixel, 1e-6)
  const count = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / step))
  const taken = [...pickedOn(state, stroke.pageId, context.document), ...stroke.ids]
  const added: string[] = []
  const hidden = run.hiddenMarkupIds()
  for (let i = 0; i <= count; i++) {
    const point = {
      x: from.x + ((to.x - from.x) * i) / count,
      y: from.y + ((to.y - from.y) * i) / count,
    }
    for (const markup of combineMarkupsAt(
      context.document,
      stroke.pageId,
      point,
      pointer.mmPerPixel,
      context.hiddenLayerIds,
      hidden,
    )) {
      if (taken.includes(markup.id)) continue
      // A markup the picks so far refuse is passed over (a drag only adds what it can).
      if (pickRefusal(context.document, taken, markup)) continue
      taken.push(markup.id)
      added.push(markup.id)
    }
  }
  return added
}

/** What Undo and Redo reach in the run now. */
export const combineSteps = (state: CombineState): PdfToolSteps => ({
  back: state.picks.length > 0,
  forward: state.undone.length > 0,
})

function stepBack(state: CombineState): CombineState {
  if (!state.picks.length) return state
  const picks = state.picks.slice(0, -1)
  const undone = [...state.undone, state.picks[state.picks.length - 1]]
  return { ...state, picks, undone, error: '' }
}

function stepForward(state: CombineState): CombineState {
  if (!state.undone.length) return state
  const picks = [...state.picks, state.undone[state.undone.length - 1]]
  return { ...state, picks, undone: state.undone.slice(0, -1), error: '' }
}

/**
 * A double-click applies. Its second click is no pick; when its first click removed a pick, the
 * pick is taken back first: a double-click on a picked markup applies with it.
 */
function doubleClicked(state: CombineState, context: PdfToolContext): PdfToolStep<CombineState> {
  const last = state.picks[state.picks.length - 1]
  const restored = last?.remove ? { ...state, picks: state.picks.slice(0, -1) } : state
  return applyPicks(restored, context)
}

function typed(state: CombineState, field: string | null, value: unknown, run: Run): CombineState {
  const option = (patch: Partial<CombineToolOptions>): CombineState => {
    const options = { ...state.options, ...patch }
    run.memory?.write(options)
    return { ...state, options, error: '' }
  }
  if (field === COMBINE_OPERATION_FIELD)
    return PDF_COMBINE_OPERATIONS.includes(value as PdfCombineOperation)
      ? option({ operation: value as PdfCombineOperation })
      : state
  if (field === COMBINE_GAP_FIELD) {
    const mm = Number(value)
    return Number.isFinite(mm) && mm >= 0 ? option({ gapPaperMm: mm }) : state
  }
  return state
}

/** One event of the tool (see the file comment). */
export function reduceCombine(
  state: CombineState,
  event: PdfToolEvent,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<CombineState> {
  switch (event.type) {
    case 'cancel':
      return { state: { ...state, picks: [], undone: [], pageId: null, stroke: null }, done: true }
    case 'finish':
      // The host applied a valid run with Enter first (`finishesOnLeave`); the rest is dropped.
      return { state: { ...state, picks: [], undone: [], pageId: null, stroke: null }, done: true }
    case 'escape':
      if (state.stroke) return { state: { ...state, stroke: null } }
      if (state.picks.length || state.undone.length)
        return { state: { ...state, picks: [], undone: [], pageId: null, error: '' } }
      if (state.error) return { state: { ...state, error: '' } }
      return { state, done: true }
    // The bar's Discard picks sends Escape's `reset-draft`; this is the same drop by the other
    // name: the picks go, the tool stays.
    case 'drop-draft':
      return { state: { ...state, picks: [], undone: [], pageId: null, stroke: null, error: '' } }
    case 'enter':
      // Nothing picked: Enter is the bar's Done and the tool ends (TF5).
      if (!state.stroke && !evaluateCombine(state, context.document).ids.length)
        return { state: { ...state, picks: [], undone: [], pageId: null }, done: true }
      return applyPicks(state, context)
    case 'double-click':
      return doubleClicked(state, context)
    case 'step-back':
      return { state: stepBack(state) }
    case 'step-forward':
      return { state: stepForward(state) }
    case 'move': {
      const at = pointOf(state, event.pointer, context)
      if (!at) return { state: state.hover ? { ...state, hover: null } : state }
      return { state: hovered(state, at, event.pointer, context, run) }
    }
    case 'click': {
      // The second click of a double-click is no pick (the double-click applies).
      if ((event.presses ?? 1) >= 2) return { state }
      const at = pointOf(state, event.pointer, context)
      if (!at) return { state }
      return after(leavePage(state, at.pageId, context), (next) =>
        clicked(next, at, event.pointer, context, run),
      )
    }
    case 'drag-start': {
      const at = pointOf(state, event.pointer, context)
      if (!at) return { state }
      return after(leavePage(state, at.pageId, context), (next) => {
        const stroke = { pageId: at.pageId, path: [at.point], ids: [] as string[] }
        const ids = crossed(next, stroke, at.point, at.point, event.pointer, context, run)
        return { state: { ...next, stroke: { ...stroke, ids }, hover: null, error: '' } }
      })
    }
    case 'drag':
    case 'drag-end': {
      const stroke = state.stroke
      if (!stroke) return { state }
      const at = pointOf(state, event.pointer, context)
      const last = stroke.path[stroke.path.length - 1]
      const next = at
        ? {
            ...stroke,
            path: [...stroke.path, at.point],
            ids: [
              ...stroke.ids,
              ...crossed(state, stroke, last, at.point, event.pointer, context, run),
            ],
          }
        : stroke
      if (event.type === 'drag') return { state: { ...state, stroke: next } }
      const done = { ...state, stroke: null }
      if (!next.ids.length)
        return {
          state: { ...done, error: COMBINE_NOTHING_MESSAGE },
          error: COMBINE_NOTHING_MESSAGE,
        }
      return withPick(done, next.pageId, { add: next.ids })
    }
    case 'typed': {
      const field = event.input.field
      if (field === PDF_FINISH_FIELD) return { ...applyPicks(state, context), done: true }
      return { state: typed(state, field, event.input.value, run) }
    }
    default:
      return { state }
  }
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────

const look = (
  color: string,
  widthMm: number,
  pattern: PdfMarkupStyle['linePattern'] = 'solid',
): PdfMarkupStyle => ({
  strokeColor: color,
  fillColor: null,
  opacity: 1,
  fillOpacity: 1,
  lineWidthMm: widthMm,
  linePattern: pattern,
})

const ringsOf = (loops: readonly (readonly PdfMeasureVertex[])[]): Point2[][] =>
  loops.map((loop) => flattenVertices(loop, true))

/**
 * The picks tinted with their outlines (the keeper's stronger), the result's outline over them
 * (Subtract's cutters dashed), the hovered pickable markup dashed and a running drag's path; on the
 * picks' page while the cursor is on another.
 */
export function combinePreview(state: CombineState, document: PdfDocument): PdfToolPreview | null {
  const evaluation = evaluateCombine(state, document)
  const picking = evaluation.ids.length > 0 && !!state.pageId
  const pageId = state.stroke?.pageId ?? (picking ? state.pageId : state.hover?.pageId)
  if (!pageId) return null
  const L = PDF_COMBINE_TOOL
  const drafts: PdfMarkupDraft[] = []
  const ring = (points: readonly Point2[], style: PdfMarkupStyle) =>
    drafts.push({
      kind: 'polygon',
      pageId,
      geometry: { points: points.map((p) => ({ ...p })) },
      style,
    })
  const fills: NonNullable<PdfToolPreview['fills']> = []
  const subtract = state.options.operation === 'subtract'
  if (picking && state.pageId === pageId) {
    for (const markup of evaluation.markups) {
      const rings = ringsOf(markupRegionLoops(markup))
      const keeper = markup.id === evaluation.keeper?.id
      fills.push({ rings, color: L.pickColor, opacity: L.pickOpacity })
      for (const points of rings)
        ring(
          points,
          keeper
            ? look(L.pickColor, L.keeperWidthMm)
            : subtract && evaluation.loops
              ? look(L.removedColor, L.pickWidthMm, 'dashed')
              : look(L.pickColor, L.pickWidthMm),
        )
    }
    if (evaluation.loops)
      for (const points of ringsOf(evaluation.loops))
        ring(points, look(L.resultColor, L.resultWidthMm))
  }
  const stroke = state.stroke
  if (stroke) {
    const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
    for (const id of stroke.ids) {
      const markup = byId.get(id)
      if (markup && isRegionMarkupKind(markup.kind))
        fills.push({
          rings: ringsOf(markupRegionLoops(markup as PdfRegionMarkup)),
          color: L.pickColor,
          opacity: L.pickOpacity,
        })
    }
    if (stroke.path.length > 1)
      drafts.push({
        kind: 'polyline',
        pageId,
        geometry: { points: stroke.path.map((p) => ({ x: p.x, y: p.y })) },
        style: look(L.pickColor, 0.25, 'dotted'),
      })
  }
  const hover = state.hover
  if (hover && hover.pageId === pageId && !hover.refused && !stroke) {
    const markup = document.records.markups.find((m) => m.id === hover.markupId)
    const picked = picking && evaluation.ids.includes(hover.markupId)
    if (markup && !picked && isRegionMarkupKind(markup.kind))
      for (const points of ringsOf(markupRegionLoops(markup as PdfRegionMarkup)))
        ring(points, look(L.pickColor, L.pickWidthMm, 'dashed'))
  }
  return {
    pageId,
    drafts: drafts.map((draft, n) =>
      markupFromDraft(draft, { id: `combine-preview-${n}`, author: '', now: '' }),
    ),
    markers: [],
    guides: [],
    measurements: [],
    fills,
  }
}

// ── The bar ──────────────────────────────────────────────────────────────────────────────────

const COMBINE_BAR_MODES: Readonly<Record<PdfCombineOperation, BarMode>> = {
  merge: 'combine-merge',
  subtract: 'combine-subtract',
  intersect: 'combine-intersect',
}

export function combineStatusFields(state: CombineState): PdfToolStatusField[] {
  const fields: PdfToolStatusField[] = [
    {
      kind: 'choice',
      field: COMBINE_OPERATION_FIELD,
      label: 'Operation',
      as: 'buttons',
      value: state.options.operation,
      options: PDF_COMBINE_OPERATIONS.map((operation) => ({
        value: operation,
        label: OPERATION_LABELS[operation].label,
        tooltip: OPERATION_LABELS[operation].tooltip,
        // M, S and I pick the operation while the bar shows (`BAR_MODE_KEYS`).
        barMode: COMBINE_BAR_MODES[operation],
      })),
    },
  ]
  // Close gaps up to: Merge only (A6), paper mm whatever the page's calibration.
  if (state.options.operation === 'merge')
    fields.push({
      kind: 'length',
      field: COMBINE_GAP_FIELD,
      label: 'Close gaps up to',
      name: 'Close gaps up to',
      valueMm: state.options.gapPaperMm,
      units: 'metric',
      preferences: { displayUnits: 'metric', metricIncrementMm: 0.1 },
    })
  return fields
}

export function combinePrompt(state: CombineState, evaluation: CombineEvaluation): string {
  const picked = evaluation.ids.length
  const verb = OPERATION_LABELS[state.options.operation].verb
  if (!picked)
    return 'Click or drag across closed shapes to pick them; the first is kept. ⇧-click a pick to keep it instead.'
  if (picked < 2) return 'Pick another shape to combine with.'
  return `Click or drag to pick more · ⇧-click a pick to keep it · Enter to ${verb} (${picked})`
}

export function combineStatusRow(state: CombineState, document: PdfDocument): PdfToolStatusRow {
  const evaluation = evaluateCombine(state, document)
  const waiting = evaluation.ids.length > 0
  // A refusal of two or more picks shows at once; a single pick is only waiting for more.
  const refusal = evaluation.ids.length >= 2 ? evaluation.refusal : null
  return {
    label: 'Active markup tool',
    className: 'pdf-markup-tool-status pdf-combine-status',
    slot: 'after',
    title: 'Combine',
    keys: PDF_COMBINE_CHORD,
    prompt: combinePrompt(state, evaluation),
    error: state.error || refusal || null,
    row: { fields: combineStatusFields(state) },
    // tool-finish-button.md (TF3, TF6, TF9): with picks waiting, Combine (refused with the
    // result's refusal) and Discard picks, which keeps the tool armed; else Cancel and Done.
    ...endButtons({
      tool: 'combine',
      draft: waiting
        ? {
            green: {
              ...greenButton(
                'Combine',
                evaluation.refusal ? { disabledReason: evaluation.refusal } : {},
              ),
              label: `${OPERATION_LABELS[state.options.operation].label} the picked shapes`,
            },
            red: dropButton('picks'),
          }
        : null,
    }),
  }
}

// ── The hosted tool ──────────────────────────────────────────────────────────────────────────

/**
 * The canvas cursor: the no-entry badge over a markup that cannot be picked, the minus badge over a
 * pick (a click removes it), else the plus badge.
 */
export const combineCursor = (state?: CombineState): ToolCursor => {
  const hover = state?.hover
  if (hover?.refused) return 'refused'
  if (
    hover &&
    hover.pageId === state?.pageId &&
    combinePicked(state.picks).ids.includes(hover.markupId)
  )
    return 'select-remove'
  return 'select-add'
}

/** Whether leaving the tool applies the picks first: a valid combine is waiting. */
const appliesOnLeave = (state: CombineState, document: PdfDocument | null): boolean => {
  if (!document) return false
  const evaluation = evaluateCombine(state, document)
  return evaluation.ids.length >= 2 && !evaluation.refusal
}

/** The touch keys: Finish and Back while picks wait. */
const combineTouchKeys = (state: CombineState): HostedToolTraits['touch'] =>
  combineHasPicks(state) ? { ...NO_TOUCH_KEYS, enter: 'finish', back: true } : NO_TOUCH_KEYS

/** The Combine tool as a hosted tool (`CM`, Edit › Modify › Combine). */
export function createPdfCombineTool(
  options: CombineToolOptionsInput = {},
): PdfHostedTool<CombineState> {
  const run: Run = {
    memory: options.memory === undefined ? appCombineMemory : options.memory,
    hiddenMarkupIds: options.hiddenMarkupIds ?? (() => null),
  }
  // `finishesOnLeave` reads no context: the document of the last event is kept for it.
  let lastDocument: PdfDocument | null = null
  return withTraits(
    {
      id: PDF_COMBINE_TOOL_ID,
      label: 'Combine',
      begin: () => beginCombine(run.memory),
      reduce: (state, event, context) => {
        lastDocument = context.document
        const step = reduceCombine(state, event, context, run)
        return step.error === undefined && step.state.error
          ? { ...step, error: step.state.error }
          : step
      },
      preview: (state, context) => combinePreview(state, context.document),
      busy: (state) => !!state.stroke || combineHasPicks(state),
      steps: combineSteps,
      finishesOnLeave: (state) => appliesOnLeave(state, lastDocument),
      touchKeys: combineTouchKeys,
      statusRow: (state, context) => combineStatusRow(state, context.document),
      toolCursor: combineCursor,
    } satisfies Omit<PdfHostedTool<CombineState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
