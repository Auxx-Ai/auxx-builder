/**
 * Compare results as commands: a run's clouds are added to a document in one undo step that seeds
 * the Compare layer on first use, and Remove compare results deletes one run's clouds in one step.
 * A run that marks both the older and the newer document is one step in each.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { supersededPageIds } from '../model/page-versions'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import { ensureCompareLayer } from './layers'
import { addMarkupsMutation, type MarkupCommandOptions, refuse, refuseLocked } from './markups'

/** The clouds of one run for one document (`compareCloudMarkups`). */
export interface CompareRunMarkups {
  runId: string
  markups: readonly PdfMarkup[]
}

/**
 * Adds a run's clouds on the Compare layer (seeded here when missing). Refuses a run without
 * clouds and a markup not tagged with the run; otherwise as `addMarkupsMutation`.
 */
export function addCompareResultsMutation(
  run: CompareRunMarkups,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!run.markups.length) refuse('Compare found no differences.')
    if (run.markups.some((markup) => markup.compare?.runId !== run.runId))
      refuse('A Compare cloud does not belong to its run.')
    const layerId = ensureCompareLayer(candidate)
    const markups = run.markups.map((markup) => ({ ...markup, layerId }))
    addMarkupsMutation(markups, options)(candidate, base)
  }
}

export function addPdfCompareResults(
  history: PdfHistory,
  run: CompareRunMarkups,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, addCompareResultsMutation(run, options))
}

/**
 * The markups of a run in `document` on its current pages: clouds on an earlier page version (slip
 * sheets) stay with that version, read-only.
 */
const runMarkups = (document: PdfDocument, runId: string): PdfMarkup[] => {
  const versions = supersededPageIds(document)
  return document.records.markups.filter(
    (markup) => markup.compare?.runId === runId && !versions.has(markup.pageId),
  )
}

/** The ids of a run's markups in `document` (current pages). */
export const compareRunMarkupIds = (document: PdfDocument, runId: string): string[] =>
  runMarkups(document, runId).map((markup) => markup.id)

/**
 * Remove compare results: deletes every markup of the run on the current pages. Refuses when the
 * run has none here or one of them is locked (as any delete).
 */
export function removeCompareRunMutation(runId: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const run = runMarkups(candidate, runId)
    if (!run.length) refuse('These compare results are no longer in the document.')
    refuseLocked(run)
    const removed = new Set(run)
    candidate.records.markups = candidate.records.markups.filter((m) => !removed.has(m))
  }
}

export function removePdfCompareRun(history: PdfHistory, runId: string): PdfCommandResult {
  return runPdfCommand(history, removeCompareRunMutation(runId))
}
