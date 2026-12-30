/**
 * Compare's run (brief P5-i): the request's page pairs diffed by the `pdf.compare` job off the main
 * thread (cancellable, progress per pair), then the clouds added as one undo step per document
 * (`addCompareResultsMutation`), and Remove compare results over every open document with clouds of
 * a run. Not re-exported by `./index.ts`: it imports the job, which imports this folder's diff.
 *
 * **Project sheets**: with `options.source` (the app's resolver, `document-source.ts`) a request
 * with a side on an open project tab reads its documents and files through it: each pair's pages
 * may come from different files (sheet files, member PDFs), so pairs are run per pair of files
 * (`comparePdfPages` once per older and newer file). **No markups are written** for such a run
 * (Compare's regions on project sheets are a view layer): it answers `status: 'regions'` with the
 * pairs and their regions, which the app keeps in the Compare results section as for any run. A
 * request on session PDFs only runs as before.
 */
import type { PlacedFormDraw } from '../forms/appearance-paint'
import { ownedFormPageDraws } from '../forms/owned-drawing'
import { writeDrawingCopy } from '../import/drawing-copy'
import { newPdfId } from '../model/document'
import { addCompareResultsMutation, removeCompareRunMutation } from '../commands/compare'
import { pdfCommandRefusal } from '../inspector/run-command'
import { type ComparePdfOptions, comparePdfPages } from '../jobs'
import type { CompareJobPairResult } from '../jobs/compare'
import type { PdfSession } from '../session/pdf-session'
import {
  COMPARE_REFUSALS,
  type CompareRequest,
  type CompareResultPair,
  compareResultPairs,
  compareRunDocuments,
  comparePlan,
  compareRunSteps,
} from './compare-model'
import type { DocumentSource, PageFile } from './document-source'

/** What a run needs of the session. */
export type CompareSession = Pick<PdfSession, 'get' | 'fileBytes' | 'run'>

export interface RunCompareOptions
  extends Pick<ComparePdfOptions, 'signal' | 'onProgress' | 'runner'> {
  author: string
  now?: string
  newId?: () => string
  /**
   * Runs the steps that add the clouds (called once, synchronously). The app passes React's
   * `startTransition`, so the re-render after a large run is sliced rather than one long frame.
   */
  apply?: (steps: () => void) => void
  /**
   * The app's resolver: a request with a side on a project tab is run through it (no markups, see
   * the file comment). Absent: session PDFs only.
   */
  source?: Pick<DocumentSource, 'document' | 'viewOnly' | 'pageFile'>
}

export type CompareRunResult =
  | {
      status: 'marked'
      runId: string
      /** The section's pairs of the run (with regions or not). */
      pairs: CompareResultPair[]
      /** Clouds added, over every document. */
      clouds: number
      /** Set when a document's step was refused after another's was taken. */
      warning?: string
    }
  /**
   * A run with a project side: the regions found, nothing written (the pairs carry the regions;
   * `regions` counts them over every pair, at least one).
   */
  | { status: 'regions'; runId: string; pairs: CompareResultPair[]; regions: number }
  /** No differences: no step, the pairs still listed (empty). */
  | { status: 'empty'; runId: string; pairs: CompareResultPair[] }
  | { status: 'refused'; message: string }

const openDocuments = (session: CompareSession, request: CompareRequest) =>
  [request.older.documentId, request.newer.documentId].flatMap(
    (id) => session.get(id)?.document ?? [],
  )

/**
 * Runs `request` on the open documents of `session`. Rejects with an `AbortError` when cancelled
 * through `signal` (nothing is added then).
 */
export async function runCompare(
  session: CompareSession,
  request: CompareRequest,
  options: RunCompareOptions,
): Promise<CompareRunResult> {
  const source = options.source
  if (
    source &&
    (source.viewOnly(request.older.documentId) || source.viewOnly(request.newer.documentId))
  )
    return runThroughSource(source, request, options)
  const plan = comparePlan(openDocuments(session, request), request)
  if (typeof plan === 'string') return { status: 'refused', message: plan }
  const bytesOf = async (id: string, name: string) => {
    const bytes = await session.fileBytes(id)
    if (!bytes) throw new MissingFile(name)
    // An owned form (form authoring, FA18): the file without widgets, the fields painted by Auxx.
    if (!session.get(id)?.document.records.form) return bytes
    return (await writeDrawingCopy(bytes, [], { withoutWidgets: true }).catch(() => null)) ?? bytes
  }
  const formDrawsOf = (key: 'olderFormDraws' | 'newerFormDraws', id: string) => {
    const document = session.get(id)?.document
    const form = document?.records.form
    if (!document || !form) return {}
    const draws: Record<number, PlacedFormDraw[]> = {}
    for (const page of document.pages) {
      const placed = ownedFormPageDraws(form, page.id, document.records.formValues)
      if (placed.length) draws[page.sourceIndex] = placed
    }
    return { [key]: draws }
  }
  const formValuesOf = (key: 'olderFormValues' | 'newerFormValues', id: string) => {
    const values = session.get(id)?.document.records.formValues
    return values ? { [key]: values } : {}
  }
  let output: Awaited<ReturnType<typeof comparePdfPages>>
  try {
    const older = await bytesOf(plan.older.documentId, plan.older.name)
    const newer =
      plan.newer === plan.older ? null : await bytesOf(plan.newer.documentId, plan.newer.name)
    output = await comparePdfPages(
      older,
      newer,
      plan.pairs.map((pair) => ({
        olderPageIndex: pair.older.sourceIndex,
        newerPageIndex: pair.newer.sourceIndex,
        transform: pair.transform,
      })),
      {
        sensitivity: request.options.sensitivity,
        minChangeMm: request.options.minChangeMm,
        // Each side drawn with its document's form values.
        ...formValuesOf('olderFormValues', plan.older.documentId),
        ...formValuesOf('newerFormValues', plan.newer.documentId),
        ...formDrawsOf('olderFormDraws', plan.older.documentId),
        ...formDrawsOf('newerFormDraws', plan.newer.documentId),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
        ...(options.runner ? { runner: options.runner } : {}),
      },
    )
  } catch (error) {
    if (error instanceof MissingFile)
      return {
        status: 'refused',
        message: `The file of ${error.documentName} is missing. Open the PDF file again, then compare.`,
      }
    throw error
  }
  options.signal?.throwIfAborted()

  const newId = options.newId ?? newPdfId
  const input = {
    runId: newId(),
    plan,
    output,
    options: request.options,
    author: options.author,
    now: options.now ?? new Date().toISOString(),
    newId,
  }
  const pairs = compareResultPairs(input)
  const steps = compareRunSteps(input)
  if (!steps.length) return { status: 'empty', runId: input.runId, pairs }
  let clouds = 0
  const refusals: string[] = []
  const apply = options.apply ?? ((steps: () => void) => steps())
  apply(() => {
    for (const step of steps) {
      const refusal = pdfCommandRefusal(
        session.run(
          step.documentId,
          addCompareResultsMutation({ runId: input.runId, markups: step.markups }, { newId }),
        ),
      )
      if (refusal) refusals.push(`${session.get(step.documentId)?.document.name}: ${refusal}`)
      else clouds += step.markups.length
    }
  })
  if (!clouds) return { status: 'refused', message: refusals[0] ?? COMPARE_REFUSALS.notOpen }
  return {
    status: 'marked',
    runId: input.runId,
    pairs,
    clouds,
    ...(refusals.length ? { warning: `Some clouds were not added. ${refusals.join(' ')}` } : {}),
  }
}

/** `runCompare` with a project side: through the resolver, regions only (see the file comment). */
async function runThroughSource(
  source: NonNullable<RunCompareOptions['source']>,
  request: CompareRequest,
  options: RunCompareOptions,
): Promise<CompareRunResult> {
  const documents = [request.older.documentId, request.newer.documentId].flatMap(
    (id) => source.document(id) ?? [],
  )
  const plan = comparePlan(documents, request)
  if (typeof plan === 'string') return { status: 'refused', message: plan }
  const files: { older: PageFile; newer: PageFile }[] = []
  for (const pair of plan.pairs) {
    const older = await source.pageFile(plan.older.documentId, pair.older.id)
    if (!older) return { status: 'refused', message: missingPageFile(pair.older.label) }
    const newer = await source.pageFile(plan.newer.documentId, pair.newer.id)
    if (!newer) return { status: 'refused', message: missingPageFile(pair.newer.label) }
    files.push({ older, newer })
  }
  options.signal?.throwIfAborted()
  // One job per older and newer file, the pairs in the plan's order.
  const runs = new Map<string, number[]>()
  files.forEach(({ older, newer }, index) => {
    const key = `${older.fileKey}>${newer.fileKey}`
    const list = runs.get(key)
    if (list) list.push(index)
    else runs.set(key, [index])
  })
  const results: CompareJobPairResult[] = []
  const total = plan.pairs.length
  let done = 0
  for (const indexes of runs.values()) {
    const { older, newer } = files[indexes[0]]
    const before = done
    const output = await comparePdfPages(
      older.bytes,
      older.fileKey === newer.fileKey ? null : newer.bytes,
      indexes.map((index) => ({
        olderPageIndex: files[index].older.pageIndex,
        newerPageIndex: files[index].newer.pageIndex,
        transform: plan.pairs[index].transform,
      })),
      {
        sensitivity: request.options.sensitivity,
        minChangeMm: request.options.minChangeMm,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.onProgress
          ? { onProgress: (count: number) => options.onProgress!(before + count, total) }
          : {}),
        ...(options.runner ? { runner: options.runner } : {}),
      },
    )
    indexes.forEach((index, k) => {
      results[index] = output.pairs[k]
    })
    done += indexes.length
  }
  options.signal?.throwIfAborted()
  const newId = options.newId ?? newPdfId
  const runId = newId()
  const pairs = compareResultPairs({
    runId,
    plan,
    output: { pairs: results },
    options: { ...request.options, markOlder: false },
    author: options.author,
    now: options.now ?? new Date().toISOString(),
    newId,
  })
  const regions = pairs.reduce((sum, pair) => sum + pair.regions.length, 0)
  return regions ? { status: 'regions', runId, pairs, regions } : { status: 'empty', runId, pairs }
}

const missingPageFile = (label: string) =>
  `The file of ${label} is not stored on this device. Take it in again, then compare.`

class MissingFile extends Error {
  constructor(readonly documentName: string) {
    super(documentName)
  }
}

/** What Remove compare results needs of the session. */
export type CompareRemoveSession = Pick<PdfSession, 'get' | 'run' | 'openIds'>

/**
 * Remove compare results: the clouds of `runId` removed from every open document that has them,
 * one undo step in each. Resolves with the first refusal, or null.
 */
export function removeCompareRun(session: CompareRemoveSession, runId: string): string | null {
  const documents = compareRunDocuments(
    session.openIds.flatMap((id) => session.get(id)?.document ?? []),
    runId,
  )
  if (!documents.length) return 'These compare results are no longer in an open PDF.'
  const refusals = documents.flatMap(
    (document) =>
      pdfCommandRefusal(session.run(document.documentId, removeCompareRunMutation(runId))) ?? [],
  )
  return refusals[0] ?? null
}
