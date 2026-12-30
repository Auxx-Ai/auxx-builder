/**
 * Auto-setup's agent tools: `get_auto_setup` returns the rows the footer's popover offers for the
 * PDF on screen, and `apply_auto_setup` applies them as one undo step, as the popover's Apply. Both
 * read the stored drawing index (no page is read here) through the registered steps
 * (`../auto-setup/steps`). `get_auto_setup` also names the split by discipline the popover leads
 * with (`split`), which `apply_auto_setup` never applies (`apply_volume_split` does).
 *
 * The index is read through the open PDF's sheet store as the footer reads it (`autoSetupIndexOf`:
 * a project's sheets tab reads its loaded sheets' own files), and the store's capabilities choose
 * the steps (SG3: no labels or bookmarks on a project's sheets).
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import {
  type AutoSetup,
  AUTO_SETUP_LABEL,
  autoSetupAppliedText,
  autoSetupMutation,
  autoSetupOf,
  loadAutoSetup,
} from '../auto-setup/model'
import type { AnyAutoSetupStep, AutoSetupEnvironment } from '../auto-setup/step'
import { AUTO_SETUP_STEPS } from '../auto-setup/steps'
import { autoSetupIndexOf } from '../auto-setup/store-index'
import { drawingIndexStore } from '../drawing-index/cache'
import { type DocumentIndex, DocumentIndexReader } from '../drawing-index/index-view'
import { drawingIndexService } from '../drawing-index/service-lending'
import { PDF_AUTO_SETUP_STEP_KINDS } from '../model/auto-setup-mark'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import { pageRangesText } from '../volume-split/apply'
import { type VolumeSplitOffer, volumeSplitOffer } from '../volume-split/offer'
import { definePdfTool } from './define'
import type { PdfAgentHost } from './host'
import { definePdfAsyncEditTool } from './tool-helpers'

/** What the tools read through; tests lend their own. */
export interface AutoSetupToolDeps {
  /**
   * The stored index of the document, through its sheet store when given (default: the app's
   * derived store, `autoSetupIndexOf`).
   */
  readIndex(document: PdfDocument, sheets: SheetStore | null): Promise<DocumentIndex>
  /** The index's run of the document is going (default: the app's index service). */
  indexing(documentId: string): boolean
  /** What the steps read beyond the index (default: nothing, the PDF alone). */
  environment(host: PdfAgentHost): AutoSetupEnvironment
  steps: readonly AnyAutoSetupStep[]
  /** The split by discipline offered (default: from the index alone, no project read). */
  split(
    document: PdfDocument,
    index: DocumentIndex,
    indexing: boolean,
  ): Promise<VolumeSplitOffer | null>
}

const DEFAULT_DEPS: AutoSetupToolDeps = {
  readIndex: (document, sheets) => {
    const store = drawingIndexStore()
    return autoSetupIndexOf(document, sheets, store ? new DocumentIndexReader(store) : null)
  },
  indexing: (documentId) => drawingIndexService()?.status(documentId)?.state === 'running',
  environment: () => ({}),
  steps: AUTO_SETUP_STEPS,
  split: (document, index, indexing) => volumeSplitOffer(document, index, { indexing }),
}

const stepsInput = z
  .array(z.enum(PDF_AUTO_SETUP_STEP_KINDS))
  .min(1)
  .optional()
  .describe(`Steps, of ${PDF_AUTO_SETUP_STEP_KINDS.join(', ')}; absent: every step`)

/** A page as the tools name it: id, number from 1 and label. */
const pageOut = (document: PdfDocument, pageId: string | null) => {
  if (!pageId) return null
  const index = document.pages.findIndex((page) => page.id === pageId)
  return index < 0
    ? { id: pageId, number: null, label: null }
    : { id: pageId, number: index + 1, label: document.pages[index].label }
}

/** The split by discipline as `get_auto_setup` names it, or null. */
const splitOut = (split: VolumeSplitOffer | null, document: PdfDocument) => {
  if (!split) return null
  const numbers = new Map(document.pages.map((page, i) => [page.id, i + 1]))
  return {
    files: split.groups.length,
    groups: split.groups.map((group) => ({
      key: group.key,
      name: group.name,
      discipline: group.discipline,
      pages: pageRangesText(group.pageIds.flatMap((id) => numbers.get(id) ?? [])),
      sheets: [...new Set([group.firstSheet, group.lastSheet].filter(Boolean))].join(' – '),
    })),
    ...(split.blocked
      ? { blocked: 'Split is not available yet for a PDF with markups or takeoff.' }
      : {}),
    note: 'Not part of apply_auto_setup: split first with apply_volume_split (get_volume_split reviews it); Auto-setup then runs on each file.',
  }
}

/** The setup as the agent reads it (no payloads). */
const setupOut = (
  setup: AutoSetup,
  document: PdfDocument,
  steps?: readonly string[],
): Record<string, unknown> => ({
  documentId: setup.documentId,
  state: setup.state,
  indexedPages: setup.indexedPages,
  pageCount: setup.pageCount,
  count: setup.count,
  split: splitOut(setup.split, document),
  steps: setup.steps
    .filter((step) => !steps || steps.includes(step.kind))
    .map((step) => ({
      step: step.kind,
      name: step.name,
      counts: step.counts,
      ticked: step.ticked,
      rows: step.rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        page: pageOut(document, row.pageId),
        current: row.current,
        suggestion: row.suggestion,
        ticked: row.ticked,
        ...(row.note ? { note: row.note } : {}),
        ...(row.choices ? { choices: row.choices } : {}),
      })),
    })),
})

/** Auto-setup's tools over `deps` (the app's index and the registered steps by default). */
export function createAutoSetupTools(lent: Partial<AutoSetupToolDeps> = {}): AnyAgentTool[] {
  const deps = { ...DEFAULT_DEPS, ...lent }
  const compute = async (host: PdfAgentHost): Promise<AutoSetup> => {
    const document = host.document()
    const sheets = host.store?.() ?? null
    const capabilities = sheets?.capabilities ?? null
    const index = await deps.readIndex(document, sheets)
    const environment = deps.environment(host)
    const data = await loadAutoSetup(
      document,
      index,
      sheets && !environment.sheets ? { ...environment, sheets: () => sheets } : environment,
      { steps: deps.steps, capabilities },
    )
    const indexing = deps.indexing(document.documentId)
    const split = await deps.split(document, index, indexing).catch(() => null)
    return autoSetupOf({ document, index, data, indexing, split, capabilities }, deps.steps)
  }

  const getAutoSetup = definePdfTool({
    name: 'get_auto_setup',
    title: 'Get Auto-setup',
    description:
      'What Auto-setup offers for the PDF on screen from its drawing index, as the footer’s Auto-setup popover: per step (page-scales, scale-regions, links, labels, bookmarks) its rows, each with an id, a kind (add: nothing there; replace: a value set by hand, unticked; update: made by Auto-setup before and read otherwise now; choose: several candidates, pick one in apply_auto_setup choices; skipped: with a note), the page, what is there now, the suggestion and whether it is ticked by default. "state" is indexing while the drawing index still reads pages (run analyze_document first when it has not), ready or empty. "split" (or null): the split by discipline offered for a volume of several disciplines (files, groups with pages and sheets), which apply_auto_setup never applies: use apply_volume_split. Nothing is written.',
    effect: 'read',
    input: z.strictObject({ steps: stepsInput }),
    async run(host, input) {
      const setup = await compute(host)
      return agentOk(setupOut(setup, host.document(), input.steps))
    },
  })

  const applyAutoSetup = definePdfAsyncEditTool({
    name: 'apply_auto_setup',
    title: 'Apply Auto-setup',
    description:
      'Applies Auto-setup to the PDF on screen as one undo step, as the popover’s Apply: by default the ticked rows of every step (or of "steps"); "rows" (ids from get_auto_setup) applies exactly those rows instead, replace rows included; "choices" picks the candidate of a choose row by row id (which also ticks it). Values set by hand are kept unless their replace row is named. A step that cannot be written is skipped (scale regions too when page scales are) and the rest applied; refused only when every step is. Returns what was written per step ("applied") and what was skipped with the reason ("skipped").',
    input: z.strictObject({
      steps: stepsInput,
      rows: z
        .array(z.string().min(1))
        .min(1)
        .max(AGENT_LIMITS.maxRecordsPerEdit)
        .optional()
        .describe('Row ids from get_auto_setup; absent: the ticked rows'),
      choices: z
        .record(z.string().min(1), z.string().min(1))
        .optional()
        .describe('A choose row’s picked candidate id, by row id'),
    }),
    async prepare(host, input) {
      const setup = await compute(host)
      // L2: the steps the store would refuse are skipped and listed, the rest applied.
      const check = host.store?.()?.checkView
      const plan = autoSetupMutation(
        setup,
        {
          ...(input.steps ? { steps: input.steps } : {}),
          ...(input.rows ? { only: input.rows } : {}),
          ...(input.choices ? { choices: input.choices } : {}),
        },
        { check },
      )
      if (typeof plan === 'string') return agentRefusal(plan)
      return {
        label: AUTO_SETUP_LABEL,
        mutate: plan.mutate,
        result: () => ({
          summary: autoSetupAppliedText(plan.applied, plan.skipped),
          applied: plan.applied.map((part) => ({ step: part.kind, rows: part.rows })),
          skipped: plan.skipped.map((part) => ({ step: part.kind, reason: part.reason })),
        }),
      }
    },
  })

  return [getAutoSetup, applyAutoSetup] as AnyAgentTool[]
}

/** The PDF app's Auto-setup tools. */
export const PDF_AUTO_SETUP_TOOLS: readonly AnyAgentTool[] = createAutoSetupTools()
