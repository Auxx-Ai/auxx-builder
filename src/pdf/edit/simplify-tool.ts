/**
 * Simplify's special tools in the PDF app, shared by the selection bar and the Edit sketch session:
 * which tool's short bar is open and at what value (a module store, as the hover preview's, so the
 * session's bar field can open it without the app's state), the remembered values, and what the bar
 * shows and applies for each target.
 *
 * Values: Straighten steps' and Sharpen corners' lengths are real mm (through the page's or the
 * markup's calibration), Fewer nodes' is page mm, Square corners' is radians (`PDF_SIMPLIFY`). On an
 * uncalibrated page the two lengths are page mm, opened at their own defaults
 * (`stepsUnderPageMm`, `sharpenUnderPageMm`) and remembered apart, so a real 3'-0" is never read as
 * 914.4 page mm. Pure apart from the store and the memory.
 */
import { useSyncExternalStore } from 'react'
import { PDF_SIMPLIFY } from '../../config/pdf-policy'
import {
  SIMPLIFY_NO_SPIKES_MESSAGE,
  type SimplifyToolKey,
  type SimplifyToolMemory,
  type SimplifyToolSummary,
  type SimplifyToolValues,
  simplifyToolDefaults,
  simplifyToolWords,
} from '../../editor/sketch/core/simplify-meta'
import {
  PDF_SIMPLIFY_PAPER_TOOLS_KEY,
  PDF_SIMPLIFY_TOOLS_KEY,
  storedSimplifyTools,
} from '../../editor/sketch/core/simplify-memory'
import type { SimplifyToolRun } from '../../geometry/sketch/simplify'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDisplayUnits } from '../app/format'
import type { PdfLengthScale } from '../measure/length-scale'
import { pdfLengthScale, pdfLengthScaleAt } from '../measure/length-scale'
import type { PdfDocument } from '../model/document'
import { hasNodes, nodeChainsOf, type PdfNodeMarkup } from './nodes'
import {
  type PdfSimplifyPlan,
  type PdfSimplifyPreview,
  pdfSimplifyChange,
  pdfSimplifyMutation,
  pdfSimplifyPlan,
  pdfSimplifyPreviewOf,
  pdfSimplifySpikesToast,
  pdfSimplifyToolSummary,
} from './simplify'

/** A value tool (Remove spikes has no bar). */
export type PdfSimplifyValueTool = Exclude<SimplifyToolKey, 'spikes'>

/** The open short bar: on the selection or on the running sketch session. */
export interface PdfSimplifyToolOpen {
  target: 'selection' | 'session'
  tool: PdfSimplifyValueTool
  /** In the tool's units (see the module). */
  value: number
  /** On an uncalibrated page: the lengths are page mm (see the module). */
  paper?: boolean
}

export interface PdfSimplifyToolStore {
  get(): PdfSimplifyToolOpen | null
  set(open: PdfSimplifyToolOpen | null): void
  subscribe(listener: () => void): () => void
}

export function createPdfSimplifyToolStore(): PdfSimplifyToolStore {
  let current: PdfSimplifyToolOpen | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    set(open) {
      if (open === current) return
      current = open
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** The app's one short bar. */
export const pdfSimplifyToolStore = createPdfSimplifyToolStore()

export const usePdfSimplifyTool = (
  store: PdfSimplifyToolStore = pdfSimplifyToolStore,
): PdfSimplifyToolOpen | null => useSyncExternalStore(store.subscribe, store.get, store.get)

/** The PDF app's remembered values, in this browser. */
export const pdfSimplifyToolMemory: SimplifyToolMemory = storedSimplifyTools(
  PDF_SIMPLIFY_TOOLS_KEY,
  simplifyToolDefaults(PDF_SIMPLIFY),
)

/** The defaults on an uncalibrated page: the two real lengths become page mm. */
export const pdfSimplifyPaperToolDefaults = (): SimplifyToolValues => ({
  ...simplifyToolDefaults(PDF_SIMPLIFY),
  steps: PDF_SIMPLIFY.stepsUnderPageMm,
  sharpen: PDF_SIMPLIFY.sharpenUnderPageMm,
})

/** The PDF app's remembered values on uncalibrated pages, in this browser. */
export const pdfSimplifyPaperToolMemory: SimplifyToolMemory = storedSimplifyTools(
  PDF_SIMPLIFY_PAPER_TOOLS_KEY,
  pdfSimplifyPaperToolDefaults(),
)

/** A real length tool on an uncalibrated page reads and keeps page mm. */
const paperLengths = (tool: PdfSimplifyValueTool, paper: boolean | undefined): boolean =>
  !!paper && (tool === 'steps' || tool === 'sharpen')

export interface PdfSimplifyToolOptions {
  /** The target is on an uncalibrated page (`pdfSimplifyOnPaper`). */
  paper?: boolean
  store?: PdfSimplifyToolStore
  memory?: SimplifyToolMemory
  paperMemory?: SimplifyToolMemory
}

/** Opens `tool`'s short bar on `target` at its remembered value (page mm on paper). */
export function openPdfSimplifyTool(
  target: PdfSimplifyToolOpen['target'],
  tool: PdfSimplifyValueTool,
  options: PdfSimplifyToolOptions = {},
): void {
  const {
    store = pdfSimplifyToolStore,
    memory = pdfSimplifyToolMemory,
    paperMemory = pdfSimplifyPaperToolMemory,
  } = options
  store.set(
    paperLengths(tool, options.paper)
      ? { target, tool, value: paperMemory.read()[tool], paper: true }
      : { target, tool, value: memory.read()[tool] },
  )
}

/** Keeps the applied value for the next time (G7), page lengths apart from real ones. */
export function rememberPdfSimplifyTool(
  open: PdfSimplifyToolOpen,
  memory: SimplifyToolMemory = pdfSimplifyToolMemory,
  paperMemory: SimplifyToolMemory = pdfSimplifyPaperToolMemory,
): void {
  const into = paperLengths(open.tool, open.paper) ? paperMemory : memory
  into.write({ ...into.read(), [open.tool]: open.value } as SimplifyToolValues)
}

/** The selection's first node markup is on an uncalibrated page. */
export const pdfSimplifyOnPaper = (document: PdfDocument, ids: readonly string[]): boolean =>
  pdfSelectionLengthScale(document, ids, 'mm').calibration === null

/**
 * The scale the value field shows and reads in: the selection's first markup's (or the session's),
 * for the real lengths; paper for Fewer nodes.
 */
export function pdfSimplifyFieldScale(
  tool: PdfSimplifyValueTool,
  scale: PdfLengthScale,
  paperUnits: PdfDisplayUnits,
): PdfLengthScale {
  return tool === 'fewer' ? pdfLengthScale(null, paperUnits) : scale
}

/** The length scale at the selection's first node markup (paper without one). */
export function pdfSelectionLengthScale(
  document: PdfDocument,
  ids: readonly string[],
  paperUnits: PdfDisplayUnits,
): PdfLengthScale {
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  for (const id of ids) {
    const markup = byId.get(id)
    if (!markup || !hasNodes(markup.kind)) continue
    const first = nodeChainsOf(markup as PdfNodeMarkup)[0]?.vertices[0]
    if (first) return pdfLengthScaleAt(document, markup.pageId, first, paperUnits)
  }
  return pdfLengthScale(null, paperUnits)
}

/** A real length tool's value (real mm) to `scale`'s paper mm; page mm (`paper`), the rest as is. */
export const pdfSimplifyToPaper = (open: PdfSimplifyToolOpen, scale: PdfLengthScale): number =>
  (open.tool === 'steps' || open.tool === 'sharpen') && !open.paper
    ? open.value / scale.ratio
    : open.value

/** What the selection's short bar shows: its plan, texts and preview. */
export interface PdfSimplifySelectionTool {
  plan: PdfSimplifyPlan
  summary: SimplifyToolSummary
  preview: PdfSimplifyPreview | null
}

/** The special tool's plan of the selected markups `ids`. */
export function pdfSimplifySelectionTool(
  document: PdfDocument,
  ids: readonly string[],
  open: Pick<PdfSimplifyToolOpen, 'tool' | 'value' | 'paper'>,
): PdfSimplifySelectionTool {
  const plan = pdfSimplifyPlan(document, ids, PDF_SIMPLIFY, open)
  return {
    plan,
    summary: pdfSimplifyToolSummary(document, plan, open.tool),
    preview: pdfSimplifyPreviewOf(plan, true),
  }
}

/** The toast after Apply on the selection: "Straighten steps: removed 3 nodes · area −106 SF". */
export function pdfSimplifyToolToast(
  document: PdfDocument,
  plan: PdfSimplifyPlan,
  tool: SimplifyToolKey,
): string {
  const kept = plan.kept ? ` · ${plan.kept} kept` : ''
  return `${simplifyToolWords(tool).title}: removed ${plan.removed} ${plan.removed === 1 ? 'node' : 'nodes'}${plan.moved ? `, moved ${plan.moved}` : ''} · ${pdfSimplifyChange(document, plan).text}${kept}`
}

/**
 * Remove spikes on the selection (G7: no value, so no bar): the mutation to save as one undo step
 * and the toast, or only the toast when there is none.
 */
export function pdfSimplifySpikes(
  document: PdfDocument,
  ids: readonly string[],
): { mutation: HistoryMutation<PdfDocument> | null; message: string } {
  const run: SimplifyToolRun = { tool: 'spikes', value: 0 }
  const plan = pdfSimplifyPlan(document, ids, PDF_SIMPLIFY, run)
  if (!plan.results.length) return { mutation: null, message: SIMPLIFY_NO_SPIKES_MESSAGE }
  return { mutation: pdfSimplifyMutation(plan), message: pdfSimplifySpikesToast(document, plan) }
}
