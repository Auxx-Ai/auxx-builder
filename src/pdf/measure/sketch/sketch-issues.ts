/**
 * Finding and fixing loops that do not close in the PDF's region sketch sessions (area, perimeter,
 * zone): the shared core (`src/editor/sketch/core/fix-plan.ts`) on the session's chains in page mm,
 * in the PDF's word "node".
 *
 * - **After a refused Finish only** (SLP5, SLP11): Finish refused for one of the core's issues keeps
 *   the chains it was refused for (`PdfSketchState.refusal`). While the session's chains are still
 *   those, the bar shows **Show issue n of m** (Tab / ⇧Tab step, Esc ends; each step frames the
 *   page view on the problem) and **Fix n issues ▾**, the drawing highlights the problems' segments
 *   and dims the rest (SLP1) and rings each loose end (SLP2). The next edit makes new chains, which
 *   ends all of it. Nothing of this shows before Finish (the live Close gaps offer is gone).
 * - **Fix** (SLP6, SLP7, SLP17): the plan's fixes, all or one kind, as one session step. The lines
 *   it adds carry no values of their own (`withSketchSegmentsPlain`), and the nodes a varying area's
 *   values or a fold hold stay where they are (`pdfSketchPinnedIds`), as Close gaps did.
 * - **Finish auto-close** (SLP8): gaps under the core's merge distance (1 mm, page mm here) closed
 *   by Finish itself when they are its only problems; the step says so in a notice with Undo.
 * - **Close gaps & clean up** under Simplify ▾ (SLP9): the same fixes at any time in the session.
 *
 * Pure, as `sketch-points.ts`: the session's live check comes in as `check`.
 */
import {
  SKETCH_FIX_KINDS,
  type SketchFixKind,
  type SketchFixPlan,
  type SketchFixPreview,
  type SketchIssueTarget,
  sketchAutoCloseOnAccept,
  sketchFixPlan,
  sketchIssueTargets,
} from '../../../editor/sketch/core/fix-plan'
import { PLAIN_SKETCH_MACHINE } from '../../../editor/sketch/core/machine'
import { coreSessionApply, PLAIN_SKETCH_LAYER } from '../../../editor/sketch/core/session'
import { initialGripEdit } from '../../../editor/sketch/grip-edit'
import { chainSegments, type SketchChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf'
import type {
  PdfSimplifyStatusField,
  PdfSketchFixStatusField,
  PdfSketchIssuesStatusField,
  PdfToolContext,
  PdfToolStatusField,
} from '../../tools/common'
import { type PdfSketchCheck, type PdfSketchSegmentRef, withSketchSegmentsPlain } from './chains'
import type { PdfSketchState, PdfSketchStep } from './sketch-session'
import { pdfSketchLineToolRuns, pdfSketchPointsBusy } from './sketch-points'
import { pdfSketchPinnedIds } from './sketch-simplify'

/** The bar's Fix field: `'all'` runs every fix, a `SketchFixKind` that kind alone. */
export const SKETCH_FIX_FIELD = 'sketch.fix'
/** The Fix button's or a ▾ entry's hover: `'all'`, a kind, or '' when it leaves. */
export const SKETCH_FIX_HOVER_FIELD = 'sketch.fixHover'
/** Show issue: `1` the next problem (Tab), `-1` the one before (⇧Tab), `'end'` stops (Esc). */
export const SKETCH_ISSUE_FIELD = 'sketch.issue'
/** Simplify ▾'s Close gaps & clean up (SLP9): the value on `SKETCH_SIMPLIFY_FIELD`. */
export const SKETCH_CLEAN_UP_VALUE = 'clean-up'

/** What a Fix hover previews: every fix, or one kind. */
export type PdfSketchFixHover = 'all' | SketchFixKind

export const isPdfSketchFixHover = (value: unknown): value is PdfSketchFixHover =>
  value === 'all' || (SKETCH_FIX_KINDS as readonly unknown[]).includes(value)

/** The Finish refusal the bar's Show issue and Fix belong to (`PdfSketchState.refusal`). */
export interface PdfSketchRefusal {
  /** The session's chains Finish was refused for: the next edit replaces them. */
  chains: readonly SketchChain[]
  /** The problem Show issue stands on, 0-based; -1 before the first step. */
  index: number
}

/** The PDF's words (SCM18: "node"). */
export const PDF_SKETCH_FIX_TEXTS = Object.freeze({
  nothing: 'Nothing to fix here',
  nothingToCleanUp: 'Nothing to clean up',
  fix: (count: number) => `Fix ${count} issue${count === 1 ? '' : 's'}`,
  showIssue: (n: number, m: number) => `Show issue ${n} of ${m}`,
  autoClosed: (count: number) => `Closed ${count} gap${count === 1 ? '' : 's'} under 1 mm`,
  kind: (kind: SketchFixKind, count: number): string => {
    const s = count === 1 ? '' : 's'
    switch (kind) {
      case 'duplicate':
        return `Remove ${count} duplicate line${s}`
      case 'stray':
        return `Delete ${count} stray line${s}`
      case 'overshoot':
        return `Trim ${count} overshoot${s}`
      case 't-join':
        return `Join ${count} node${s} to a line`
      case 'gap':
        return `Close ${count} gap${s}`
    }
  },
  fixTooltip:
    'Delete stray and duplicate lines, trim overshoots, join nodes that stop on a line and close gaps, in one step',
  showIssueTooltip: 'Show each problem in turn (Tab, Shift+Tab); Esc stops',
})

/**
 * The view never zooms closer than this for a problem (SLP12: a 1 mm gap is 8 px), CSS px per page
 * mm.
 */
export const PDF_SKETCH_ISSUE_MAX_PX_PER_MM = 8
/** The problem's neighborhood takes about this share of the view (SLP12: a third). */
const ISSUE_FRAME_SHARE = 1 / 3

/** A region session: closed loops required (area, perimeter, zone). */
const regionSession = (state: PdfSketchState): boolean =>
  !!state.machine.session?.policy.closedLoopsRequired

/** The refusal while the session's chains are still those Finish was refused for; else null. */
export function pdfSketchRefusalOf(state: PdfSketchState): PdfSketchRefusal | null {
  const refusal = state.refusal
  const session = state.machine.session
  return refusal && session && refusal.chains === session.chains ? refusal : null
}

/** The refusal to keep for a refused Finish of `check`: region sessions refused by the core. */
export function pdfSketchRefusalFor(
  state: PdfSketchState,
  check: Pick<PdfSketchCheck, 'issues'>,
): PdfSketchRefusal | null {
  const session = state.machine.session
  if (!session || !regionSession(state) || !check.issues?.length) return null
  return { chains: session.chains, index: -1 }
}

const targetsBySession = new WeakMap<readonly SketchChain[], SketchIssueTarget[]>()

/** Show issue's problems of a refused Finish (SLP3, SLP12); empty without a live refusal. */
export function pdfSketchIssueTargets(
  state: PdfSketchState,
  check: Pick<PdfSketchCheck, 'issues'>,
): SketchIssueTarget[] {
  const refusal = pdfSketchRefusalOf(state)
  if (!refusal || !check.issues?.length) return []
  const cached = targetsBySession.get(refusal.chains)
  if (cached) return cached
  const targets = sketchIssueTargets(refusal.chains, { issues: [...check.issues] })
  targetsBySession.set(refusal.chains, targets)
  return targets
}

/**
 * The segments to highlight while a refusal stands (SLP1): the problems' own segments, or the
 * check's offending ones where the core names none. Null: no refusal (the drawing is as usual).
 */
export function pdfSketchIssueFocus(
  state: PdfSketchState,
  check: Pick<PdfSketchCheck, 'issues' | 'offending'>,
): PdfSketchSegmentRef[] | null {
  if (!pdfSketchRefusalOf(state)) return null
  const focus = pdfSketchIssueTargets(state, check).flatMap((target) => target.focus)
  const refs = focus.length ? focus : check.offending
  const seen = new Set<string>()
  return refs.filter((ref) => {
    const key = `${ref.chainId}\u0000${ref.startVertexId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * The page box the view fits for `target` (SLP12): its neighborhood about a third of the view; the
 * view clamps the zoom to `PDF_SKETCH_ISSUE_MAX_PX_PER_MM` (`fitBox`'s `maxPxPerMm`).
 */
export function pdfSketchIssueFrameBox(bounds: SketchIssueTarget['bounds']): PdfBox {
  const cx = (bounds.min.x + bounds.max.x) / 2
  const cy = (bounds.min.y + bounds.max.y) / 2
  const side =
    Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, 0) / ISSUE_FRAME_SHARE
  const half = side / 2
  return { minX: cx - half, minY: cy - half, maxX: cx + half, maxY: cy + half }
}

/**
 * Show issue's step (`SKETCH_ISSUE_FIELD`): `1` or `-1` move to the next or previous problem,
 * wrapping, and frame the view on it; `'end'` ends the stepping and the dimming (Esc).
 */
export function pdfSketchIssueStep(
  state: PdfSketchState,
  value: unknown,
  check: Pick<PdfSketchCheck, 'issues'>,
): PdfSketchStep {
  const refusal = pdfSketchRefusalOf(state)
  if (!refusal) return { state }
  if (value === 'end') return { state: { ...state, refusal: null } }
  const direction = Number(value) < 0 ? -1 : 1
  const targets = pdfSketchIssueTargets(state, check)
  if (!targets.length) return { state }
  const count = targets.length
  const index =
    refusal.index < 0
      ? direction > 0
        ? 0
        : count - 1
      : (((refusal.index + direction) % count) + count) % count
  const target = targets[index]!
  const next: PdfSketchState = { ...state, refusal: { ...refusal, index } }
  return state.pageId
    ? {
        state: next,
        frame: {
          pageId: state.pageId,
          box: pdfSketchIssueFrameBox(target.bounds),
          maxPxPerMm: PDF_SKETCH_ISSUE_MAX_PX_PER_MM,
        },
      }
    : { state: next }
}

/** Whether Tab and ⇧Tab step the problems now: a refusal stands, and Pick lines keeps its Tab. */
export const pdfSketchTakesIssueTab = (state: PdfSketchState): boolean =>
  !!pdfSketchRefusalOf(state) && state.machine.toolState?.tool !== 'pick'

const plansBySession = new WeakMap<readonly SketchChain[], Map<string, SketchFixPlan>>()

/**
 * The fixes of the session's chains (SLP13 to SLP17), every kind or `kind` alone (a ▾ entry's
 * count and preview: run alone, a kind sees the chains as they are), in a region session with no
 * tool step under way; null otherwise. Cached per chains.
 */
export function pdfSketchFixPlan(
  state: PdfSketchState,
  kind?: SketchFixKind,
): SketchFixPlan | null {
  const session = state.machine.session
  if (!session || !regionSession(state)) return null
  if (pdfSketchPointsBusy(state) || pdfSketchLineToolRuns(state)) return null
  let plans = plansBySession.get(session.chains)
  if (!plans) plansBySession.set(session.chains, (plans = new Map()))
  const key = kind ?? 'all'
  const cached = plans.get(key)
  if (cached) return cached
  const pinned = pinnedRule(state)
  const plan = sketchFixPlan(session.chains, session.policy, {
    ...(kind ? { kinds: [kind] } : {}),
    ...(pinned ? { pinned } : {}),
  })
  plans.set(key, plan)
  return plan
}

/** The fixes of `plan` (of `kind` alone). */
export const pdfSketchFixCount = (plan: SketchFixPlan | null, kind?: SketchFixKind): number =>
  !plan ? 0 : kind ? plan.counts[kind] : SKETCH_FIX_KINDS.reduce((n, k) => n + plan.counts[k], 0)

/** The pinned rule of the fixes: the nodes a varying area's values or folds hold. */
function pinnedRule(state: PdfSketchState) {
  const pins = pdfSketchPinnedIds(state)
  return pins.size ? (_chainId: string, vertexId: string) => pins.has(vertexId) : undefined
}

let idCounter = 0
const idsOf = (context: PdfToolContext | undefined) => {
  const newId = context?.newId ?? (() => `sf${++idCounter}`)
  return { newVertexId: newId, newChainId: newId }
}

/**
 * The lines a step added between `before` and `after`: every segment of a new chain, and a segment
 * joining two nodes that were there already but not joined. A split's pieces (a new node between)
 * are not new lines: they keep the values of the line they split.
 */
function addedLines(
  before: readonly SketchChain[],
  after: readonly SketchChain[],
): PdfSketchSegmentRef[] {
  const chainIds = new Set(before.map((chain) => chain.id))
  const vertexIds = new Set(before.flatMap((chain) => chain.vertices.map((v) => v.id)))
  const pairs = new Set(
    before.flatMap((chain) =>
      chainSegments(chain).flatMap((s) => [
        `${s.startVertexId}\u0000${s.endVertexId}`,
        `${s.endVertexId}\u0000${s.startVertexId}`,
      ]),
    ),
  )
  return after.flatMap((chain) =>
    chainSegments(chain)
      .filter(
        (s) =>
          !chainIds.has(chain.id) ||
          (vertexIds.has(s.startVertexId) &&
            vertexIds.has(s.endVertexId) &&
            !pairs.has(`${s.startVertexId}\u0000${s.endVertexId}`)),
      )
      .map((s) => ({ chainId: chain.id, startVertexId: s.startVertexId })),
  )
}

/** `state` on `machine` (one session step past it), the lines that step added plain. */
function withFixed(state: PdfSketchState, machine: PdfSketchState['machine']): PdfSketchState {
  const before = state.machine.session?.chains ?? []
  const after = machine.session?.chains ?? []
  const lines = addedLines(before, after)
  const sides = lines.length ? withSketchSegmentsPlain(state.sides, after, lines) : null
  return { ...state, machine, error: '', fixHover: null, ...(sides ? { sides } : {}) }
}

/** `state` with the session on `chains` as one session step, the lines added plain; null if refused. */
function appliedChains(
  state: PdfSketchState,
  chains: readonly SketchChain[],
): PdfSketchState | null {
  const session = state.machine.session!
  const applied = coreSessionApply(PLAIN_SKETCH_LAYER, session, chains, session.lastPickChainId)
  if (applied.refusedStep) return null
  return withFixed(state, { ...state.machine, session: applied, grip: initialGripEdit() })
}

/**
 * Fix *n* issues (SLP7) and Close gaps & clean up (SLP9): the plan's fixes, every kind or `kind`
 * alone, as one session step (its Undo). A refusal keeps the session and says why.
 */
export function pdfSketchFixStep(
  state: PdfSketchState,
  kind: SketchFixKind | undefined,
  context: PdfToolContext | undefined,
): PdfSketchStep {
  const cleared = state.fixHover ? { ...state, fixHover: null } : state
  const session = state.machine.session
  const plan = pdfSketchFixPlan(state, kind)
  const kinds = kind ? [kind] : undefined
  const nothing = (): PdfSketchStep => ({
    state: { ...cleared, error: PDF_SKETCH_FIX_TEXTS.nothing },
    error: PDF_SKETCH_FIX_TEXTS.nothing,
  })
  if (!session || !plan || !pdfSketchFixCount(plan, kind)) return nothing()
  const step = PLAIN_SKETCH_MACHINE.machineFixIssues(
    state.machine,
    idsOf(context),
    kinds,
    pinnedRule(state),
  )
  if (!step.applied) return nothing()
  return { state: withFixed(cleared, step.machine) }
}

/**
 * Finish's auto-close (SLP8): when the check's only problems are loose ends closed by gaps under
 * the merge distance (1 mm, page mm), the session with them closed as one session step and the
 * gaps closed; null otherwise (Finish refuses as before).
 */
export function pdfSketchAutoClose(
  state: PdfSketchState,
  check: Pick<PdfSketchCheck, 'issues'>,
  context: PdfToolContext | undefined,
): { state: PdfSketchState; closed: number } | null {
  const session = state.machine.session
  if (!session || !regionSession(state) || !check.issues?.length) return null
  const pinned = pinnedRule(state)
  const result = sketchAutoCloseOnAccept(
    session.chains,
    { issues: [...check.issues] },
    session.policy,
    {
      ...idsOf(context),
      ...(pinned ? { pinned } : {}),
    },
  )
  if (!result?.closed) return null
  const next = appliedChains(state, result.chains)
  return next ? { state: next, closed: result.closed } : null
}

/** The preview of the hovered Fix (SLP18) on the session as it stands; null without one. */
export function pdfSketchFixPreview(state: PdfSketchState): SketchFixPreview | null {
  const hover = state.fixHover
  if (!hover) return null
  const kind = hover === 'all' ? undefined : hover
  const plan = pdfSketchFixPlan(state, kind)
  return plan && pdfSketchFixCount(plan, kind) ? plan.preview : null
}

/**
 * Show issue *n* of *m* and Fix *n* issues ▾ beside a refused Finish (SLP3, SLP7): none before a
 * Finish was refused, and none once the session's chains changed.
 */
export function pdfSketchIssueFields(
  state: PdfSketchState,
  check: Pick<PdfSketchCheck, 'issues'>,
): PdfToolStatusField[] {
  const refusal = pdfSketchRefusalOf(state)
  if (!refusal) return []
  const fields: (PdfSketchIssuesStatusField | PdfSketchFixStatusField)[] = []
  const targets = pdfSketchIssueTargets(state, check)
  if (targets.length) {
    // The button names the problem a click goes to: the first before stepping, then the next.
    const shown = refusal.index < 0 ? 1 : ((refusal.index + 1) % targets.length) + 1
    fields.push({
      kind: 'sketch-issues',
      field: SKETCH_ISSUE_FIELD,
      label: PDF_SKETCH_FIX_TEXTS.showIssue(shown, targets.length),
      index: refusal.index,
      count: targets.length,
      tooltip: PDF_SKETCH_FIX_TEXTS.showIssueTooltip,
    })
  }
  const plan = pdfSketchFixPlan(state)
  const count = pdfSketchFixCount(plan)
  fields.push({
    kind: 'sketch-fix',
    field: SKETCH_FIX_FIELD,
    hoverField: SKETCH_FIX_HOVER_FIELD,
    label: PDF_SKETCH_FIX_TEXTS.fix(count),
    count,
    kinds: plan
      ? SKETCH_FIX_KINDS.flatMap((kind) => {
          const alone = pdfSketchFixCount(pdfSketchFixPlan(state, kind), kind)
          return alone
            ? [{ kind, count: alone, label: PDF_SKETCH_FIX_TEXTS.kind(kind, alone) }]
            : []
        })
      : [],
    tooltip: PDF_SKETCH_FIX_TEXTS.fixTooltip,
    ...(count ? {} : { disabledReason: PDF_SKETCH_FIX_TEXTS.nothing }),
  })
  return fields
}

/**
 * Simplify ▾ with Close gaps & clean up (SLP9) in a region session: the fixes' count at any time,
 * run on `SKETCH_SIMPLIFY_FIELD` with `SKETCH_CLEAN_UP_VALUE`, previewed on the Fix hover field.
 */
export function withPdfSketchCleanUp(
  fields: PdfSimplifyStatusField[],
  state: PdfSketchState,
): PdfSimplifyStatusField[] {
  if (!regionSession(state)) return fields
  const count = pdfSketchFixCount(pdfSketchFixPlan(state))
  return fields.map((field) => ({
    ...field,
    cleanUp: { count, value: SKETCH_CLEAN_UP_VALUE, hoverField: SKETCH_FIX_HOVER_FIELD },
  }))
}

/** A point copy without ids or curves, for the preview. */
export const plainPoint = (p: Point2): Point2 => ({ x: p.x, y: p.y })
