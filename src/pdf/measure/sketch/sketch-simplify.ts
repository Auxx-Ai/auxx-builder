/**
 * Simplify in the PDF's Edit sketch: the builder's shared session cleanup
 * (`src/editor/sketch/core/simplify.ts`) on the session's chains in page mm, with the PDF's keep
 * rules. Two edges become one only when they carry the same values as Finish would save them
 * (`pdfEdgesMerge`: edge tags, fields, a Linear's justification and segment values); a node with
 * varying values or a fold's end is pinned. Tolerances `PDF_SIMPLIFY` (page mm).
 *
 * The click is one session step (`coreSessionApply`), so the session's Undo takes it back and Cancel
 * keeps the markup as it was. Pure: the bar's field (`pdfSketchSimplifyField`) and the step
 * (`simplifyPdfSketch`) read the state only.
 */
import { PDF_SIMPLIFY } from '../../../config/pdf-policy'
import {
  coreSessionApply,
  PLAIN_SKETCH_LAYER,
  segmentStarts,
} from '../../../editor/sketch/core/session'
import {
  planSketchSimplify,
  SKETCH_SIMPLIFY_NOTHING_MESSAGE,
  type SketchSimplifyFormat,
  type SketchSimplifyPlan,
  type SketchSimplifyPreview,
  sketchSimplifyPreviewOf,
  sketchSimplifySpikesToast,
  sketchSimplifyTargets,
  sketchSimplifyTexts,
  sketchSimplifyToolSummary,
} from '../../../editor/sketch/core/simplify'
import {
  SIMPLIFY_TOOLS,
  type SimplifyToolKey,
  type SimplifyToolSummary,
} from '../../../editor/sketch/core/simplify-meta'
import type { SimplifyToolRun } from '../../../geometry/sketch/simplify'
import { formatArea } from '../../../units/area'
import { pdfEdgesMerge } from '../../edit/simplify'
import type { PdfMeasureVertex } from '../../model/measurement'
import type { PdfSimplifyStatusField } from '../../tools/common'
import type { PdfLengthScale } from '../length-scale'
import { pdfSketchSegmentValues } from './chains'
import type { PdfSketchState, PdfSketchStep } from './sketch-session'

/** The bar's Simplify field; its value `'run'` applies the cleanup (also `SN`). */
export const SKETCH_SIMPLIFY_FIELD = 'sketch.simplify'

/**
 * Vertex ids a varying area's values or folds hold: they shape the surface, so they stay (Simplify
 * keeps them; Merge points and Close gaps move the other point to them).
 */
export function pdfSketchPinnedIds(state: Pick<PdfSketchState, 'surface' | 'folds'>): Set<string> {
  const ids = new Set<string>()
  for (const [id, values] of Object.entries(state.surface?.points ?? {}))
    if (Object.keys(values).length) ids.add(id)
  for (const fold of state.folds ?? []) ids.add(fold.a).add(fold.b)
  return ids
}

/**
 * The safe cleanup of the session (the bar's count and preview, the click): the chains of the
 * selected vertices and segments, or every chain. Null without a session.
 */
export function pdfSketchSimplifyPlan(
  state: PdfSketchState,
  /** A special tool, its length in page mm; absent: the safe cleanup. */
  tool: SimplifyToolRun | null = null,
): SketchSimplifyPlan | null {
  const session = state.machine.session
  if (!session) return null
  const pins = pdfSketchPinnedIds(state)
  const values = (chainId: string, startVertexId: string) =>
    ({
      x: 0,
      y: 0,
      ...pdfSketchSegmentValues(state.sides, session.chains, { chainId, startVertexId }),
    }) as PdfMeasureVertex
  return planSketchSimplify(session.chains, {
    tolerances: PDF_SIMPLIFY,
    targets: sketchSimplifyTargets(session.chains, state.machine.grip.selection),
    dimensions: session.dimensions,
    policy: session.policy,
    tool,
    rules: {
      canMerge: (chain, a, b) => pdfEdgesMerge(values(chain.id, a), values(chain.id, b)),
      pinned: (_chain, vertexId) => pins.has(vertexId),
    },
  })
}

/** The session's length scale (`pdfSketchLengthScale`): real units on a calibrated page. */
export type PdfSketchSimplifyScale = Pick<PdfLengthScale, 'ratio' | 'format' | 'preferences'> &
  Partial<Pick<PdfLengthScale, 'calibration'>>

/** The session's lengths and areas as its bar writes them. */
export function simplifyFormat(scale: PdfSketchSimplifyScale): SketchSimplifyFormat {
  const unit = scale.preferences.displayUnits === 'imperial' ? 'ft2' : 'm2'
  return {
    area: (value) => formatArea(value * scale.ratio * scale.ratio, unit),
    length: (value) => scale.format(value),
  }
}

/**
 * Simplify *n* ▾ in the session's bar (G8): the count, the hover card and the preview's points. None
 * while a modify tool or another tool of the session (Fold, Slope arrow) runs.
 */
export function pdfSketchSimplifyField(
  state: PdfSketchState,
  scale: PdfSketchSimplifyScale,
): PdfSimplifyStatusField[] {
  const plan = pdfSketchSimplifyPlan(state)
  if (!plan || state.foldTool || state.arrowTool) return []
  const pageId = state.pageId
  const texts = plan.removed.length
    ? sketchSimplifyTexts(plan, simplifyFormat(scale), 'different tags')
    : null
  return [
    {
      kind: 'simplify',
      field: SKETCH_SIMPLIFY_FIELD,
      label: 'Simplify',
      count: plan.removed.length,
      // No calibration under the session: the special tools' lengths open in page mm.
      ...(scale.calibration === null ? { paper: true } : {}),
      hint: texts ? { counts: texts.counts, change: texts.change, kept: texts.kept } : null,
      preview:
        pageId && (plan.removed.length || plan.kept.length)
          ? {
              pageId,
              removed: plan.removed.map(({ x, y }) => ({ x, y })),
              kept: plan.kept.map(({ x, y }) => ({ x, y })),
            }
          : null,
    },
  ]
}

/**
 * The click and `SN`: the cleanup as one session step, the selection keeping what still exists,
 * and the toast's text as the step's notice ("Nothing to simplify…" with nothing to remove).
 */
export function simplifyPdfSketch(
  state: PdfSketchState,
  scale: PdfSketchSimplifyScale,
  /** A special tool (the field's `'steps:<page mm>'`, `'spikes'`); absent: the cleanup. */
  tool: SimplifyToolRun | null = null,
): PdfSketchStep {
  const session = state.machine.session
  const plan = pdfSketchSimplifyPlan(state, tool)
  if (!session || !plan) return { state }
  if (!plan.changed.length)
    return {
      state,
      notice:
        tool?.tool === 'spikes'
          ? sketchSimplifySpikesToast(plan, simplifyFormat(scale))
          : tool
            ? 'Nothing to change at this value.'
            : SKETCH_SIMPLIFY_NOTHING_MESSAGE,
    }
  const applied = coreSessionApply(
    PLAIN_SKETCH_LAYER,
    session,
    plan.chains,
    session.lastPickChainId,
  )
  const starts = segmentStarts(applied.chains)
  const vertices = new Set(applied.chains.flatMap((chain) => chain.vertices.map((v) => v.id)))
  const grip = state.machine.grip
  const selection = grip.selection.filter((item) =>
    item.kind === 'vertex' ? vertices.has(item.vertexId) : starts.has(item.startVertexId),
  )
  const texts = sketchSimplifyTexts(plan, simplifyFormat(scale), 'different tags')
  const notice =
    tool?.tool === 'spikes'
      ? sketchSimplifySpikesToast(plan, simplifyFormat(scale))
      : tool
        ? `${SIMPLIFY_TOOLS.find((words) => words.id === tool.tool)!.title}: ${texts.toast.replace(/^Simplified: /, '')}`
        : texts.toast
  return {
    state: {
      ...state,
      machine: { ...state.machine, session: applied, grip: { ...grip, selection } },
      error: '',
    },
    notice,
  }
}

/** The field value that runs special tool `tool`: `'spikes'`, or `'steps:<page mm>'`. */
export const pdfSketchSimplifyValue = (tool: SimplifyToolRun): string =>
  tool.tool === 'spikes' ? 'spikes' : `${tool.tool}:${tool.value}`

/** The field's value read back: null for `'run'` (the safe cleanup) and anything else. */
export function parsePdfSketchSimplifyValue(value: unknown): SimplifyToolRun | null {
  if (value === 'spikes') return { tool: 'spikes', value: 0 }
  if (typeof value !== 'string') return null
  const [id, text] = value.split(':')
  const number = Number(text)
  return SIMPLIFY_TOOLS.some((words) => words.id === id) && Number.isFinite(number) && number > 0
    ? { tool: id as SimplifyToolKey, value: number }
    : null
}

/**
 * A special tool's short bar on the session: its texts and the page preview, `tool`'s length in
 * page mm. Null without a session.
 */
export function pdfSketchSimplifyTool(
  state: PdfSketchState,
  scale: PdfSketchSimplifyScale,
  tool: SimplifyToolRun,
): {
  summary: SimplifyToolSummary
  preview: SketchSimplifyPreview | null
  pageId: string | null
} | null {
  const plan = pdfSketchSimplifyPlan(state, tool)
  if (!plan) return null
  return {
    summary: sketchSimplifyToolSummary(tool.tool, plan, simplifyFormat(scale), 'different tags'),
    preview: sketchSimplifyPreviewOf(plan),
    pageId: state.pageId,
  }
}
