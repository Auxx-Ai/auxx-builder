/**
 * Scales set at intake (docs/tasks/project-sheets-store-gaps): once the background queue has read a
 * new or revised sheet file's views, Auto-setup's page scales and scale regions steps run on its
 * page, and only the readings the steps rate unambiguous are written. No scale system of its own:
 * the rows are the steps' (`pageScalesStep`, `scaleRegionsStep`), written by their mutations, as
 * the links made by themselves are (`project/auto-links.ts`).
 *
 * - **When:** the index store's write of a current, complete `views` entry for one of the intake's
 *   sheet files (`{ assetId: sha256, sourceIndex }`), heard through `DrawingIndexStore.subscribe`;
 *   never from the queue's or intake's internals. Files whose entries are already there are taken
 *   at once; the rest as they come, until their runs are settled (`settled`, the queue's).
 * - **What is clear** (`clearPageScaleRow`, `clearRegionRow`): an **add** or **update** row whose
 *   reading needs no judgment, read from the row's typed origin and agreement (never its note): a
 *   page scale from the title block not read with low confidence; from the largest view when every
 *   scaled view on the sheet names one scale, or there is one and it is not low confidence; from
 *   the file's `/VP` when it gives one scale or all its scales agree. A region ticked by default
 *   and not cut down to its largest piece, written only on a page that has its page scale.
 *   Everything else stays an Auto-setup row on the tab (SG5).
 * - **`/VP`** is read at intake for the sheets whose index names no scale, from each sheet's own
 *   file through the store (`pageViewports`, `pageFileOf`), and handed to both steps.
 * - **Never overwrites** a scale set by hand: such a page or region gives a **replace** row, which
 *   is never written here. The rows are computed inside the step, on the store's current view.
 * - **Carried over** (`./carry-scales.ts`): a revised drawing whose page scale intake wrote from
 *   its earlier revision (`IntakeFile.scaleCarried`) gets no page scale row here, so the two never
 *   race; it is counted at once. Its scale regions still come here once its views are in and it is
 *   aligned (the earlier revision's regions follow through the alignment at read time).
 * - **Where:** one project step per batch (`INTAKE_SCALES.batchMs` of arrivals), in the open
 *   project tab's store when there is one (its Undo takes the batch back), else a store made for
 *   the batch (`headlessProjectStore`), flushed at once.
 * - **A batch in pieces**: a batch is written `sheetsPerStep` sheets per store run, the main thread
 *   given back between them (`yieldToMain`), so a binding whose views are all in when the scales
 *   start (intake's own linework pass wrote them) is no single long task. The runs share a merge
 *   tag, so the batch still undoes as one step, and each piece's rows are its sheets' alone (both
 *   steps read a page on its own), so the edits are the ones one run makes. A cancel (`signal`)
 *   stops before the next piece; what was written stays.
 * - **Links after each sheet's scales**: `onSheetsDone` names a batch's sheets once it is written
 *   (or found nothing), so the links of those sheets (`./intake-links.ts`) run after them;
 *   `exclusive` keeps a batch and a links piece from writing at the same time; `onProgress` tells
 *   the panel what is set and what waits (WO10).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { currentRevision } from '../../persistence/project-register'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import type { PdfSourceViewport } from '../../integrations/pdf/viewports'
import {
  type PageScaleRowPayload,
  type PageScalesData,
  pageScalesStep,
  suggestedPageScale,
} from '../auto-setup/steps/page-scales'
import { type ScaleRegionRowPayload, scaleRegionsStep } from '../auto-setup/steps/scale-regions'
import type { AutoSetupChosenRow, AutoSetupRowDraft } from '../auto-setup/step'
import { joinStoreIndexes, loadedPageIds } from '../auto-setup/store-index'
import { drawingIndexStore, indexKeyAt, readIndexMeta } from '../drawing-index/cache'
import { pageScaleOf } from '../measure/regions'
import type { PdfAutoSetupStepKind as StepKind } from '../model/auto-setup-mark'
import type { PdfDocument } from '../model/document'
import { pageViewports } from '../store/page-viewports'
import type { ProjectSheetStore } from '../store/project-store'
import type { PageRef } from '../store/types'
import type { IntakeOutcome } from './intake'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { yieldToMain } from './yield'

/** The undo step's name. */
export const INTAKE_SCALES_LABEL = 'Set scales'

/** Adjustable policy of the scales set at intake. */
export const INTAKE_SCALES = Object.freeze({
  /** Sheet files whose views arrive within this many ms are written as one step. */
  batchMs: 500,
  /** Sheets written per store run within a batch, the main thread given back between. */
  sheetsPerStep: 24,
})

const NOTHING = 'No clear scales to set.'

const writable = (row: AutoSetupRowDraft): boolean => row.kind === 'add' || row.kind === 'update'

/**
 * Whether a page scale row is a reading intake may write by itself (L1, see the file comment): an
 * add or an update whose origin's readings agree.
 */
export function clearPageScaleRow(row: AutoSetupRowDraft<PageScaleRowPayload>): boolean {
  if (!writable(row) || !row.payload.scale) return false
  const { from, agreement, low } = row.payload
  switch (from) {
    case 'title-block':
      return !low
    case 'largest-view':
      return agreement === 'all' || (agreement === 'single' && !low)
    case 'vp':
      return agreement === 'single' || agreement === 'all'
    default:
      return false
  }
}

/** Whether a scale region row is one intake may write: ticked by default, not split (L1). */
export function clearRegionRow(row: AutoSetupRowDraft<ScaleRegionRowPayload>): boolean {
  return writable(row) && row.ticked !== false && !row.payload.split
}

/** Drafts as a step's mutation takes them (ticked; no choice). */
const chosen = <P>(
  step: StepKind,
  rows: readonly AutoSetupRowDraft<P>[],
): AutoSetupChosenRow<P>[] => rows.map((row) => ({ ...row, id: row.key, step, ticked: true }))

/** The page of the current revision of register sheet `sheetId`, as the store names it. */
function sheetRef(project: ProjectDocument, sheetId: string): PageRef | null {
  const sheet = project.sheets?.find((each) => each.id === sheetId)
  if (!sheet?.revisions.length) return null
  const revision = currentRevision(sheet)
  return { sheetId, documentId: revision.documentId, pageId: revision.pageId }
}

/**
 * The clear page scales and scale regions of register sheets `sheetIds` written in `store` as one
 * undo step (see the file comment); the number of sheets given a scale. `mergeTag` joins the step
 * to the one before it of the same tag (a batch written in pieces).
 */
export async function setClearScales(
  store: ProjectSheetStore,
  project: ProjectDocument,
  sheetIds: readonly string[],
  options: { mergeTag?: string; carried?: ReadonlySet<string> } = {},
): Promise<number> {
  const refs = [...new Set(sheetIds)].flatMap((id) => sheetRef(project, id) ?? [])
  // Pages whose page scale intake carried over: their regions only, not counted again.
  const carried = new Set(
    refs.flatMap((ref) => (options.carried?.has(ref.sheetId!) ? [ref.pageId] : [])),
  )
  if (!refs.length) return 0
  await store.ready
  await store.load(refs.map((ref) => ref.sheetId!))
  const parts = await store.indexOf(refs)
  const pages = new Set(refs.map((ref) => ref.pageId))
  // `/VP` of the sheets whose index names no scale, each from its own file (L1).
  const viewports = new Map<string, readonly PdfSourceViewport[]>()
  const unscaled = new Set(
    parts
      .flatMap((part) => part.sheets ?? [])
      .flatMap((sheet) => (suggestedPageScale(sheet) ? [] : [sheet.pageId])),
  )
  await Promise.all(
    refs
      .filter((ref) => unscaled.has(ref.pageId))
      .map(async (ref) => {
        const read = await pageViewports(store, ref).catch(() => [])
        if (read.length) viewports.set(ref.pageId, read)
      }),
  )
  let scaled = 0
  const done = store.run(
    (candidate, view) => {
      // Only the sheets the view holds: a sheet not loaded would be refused.
      const held = loadedPageIds(view)
      const ours = (row: AutoSetupRowDraft) =>
        !!row.pageId && pages.has(row.pageId) && (!held || held.has(row.pageId))
      const index = joinStoreIndexes(view, parts)
      const data = scalesData(view, viewports)
      const dataOf = (kind: StepKind) => (kind === 'page-scales' ? data : undefined)
      const scales = pageScalesStep
        .rows({ document: view, index, data })
        .filter((row) => ours(row) && !carried.has(row.pageId!) && clearPageScaleRow(row))
      if (scales.length)
        pageScalesStep.mutation(chosen('page-scales', scales), {
          document: view,
          index,
          data,
        })(candidate, view)
      // Regions on the pages that have their page scale now, read against it.
      const regions = scaleRegionsStep
        .rows({ document: candidate, index, data: undefined, dataOf })
        .filter(
          (row) => ours(row) && clearRegionRow(row) && !!pageScaleOf(candidate, row.pageId ?? ''),
        )
      if (regions.length)
        scaleRegionsStep.mutation(chosen('scale-regions', regions), {
          document: candidate,
          index,
          data: undefined,
          dataOf,
        })(candidate, view)
      if (!scales.length && !regions.length) throw new Error(NOTHING)
      scaled = new Set(
        [...scales, ...regions].flatMap((row) => (carried.has(row.pageId!) ? [] : [row.pageId])),
      ).size
    },
    {
      label: INTAKE_SCALES_LABEL,
      ...(options.mergeTag !== undefined ? { mergeTag: options.mergeTag } : {}),
    },
  )
  return done.status === 'committed' ? scaled : 0
}

/** The page scales step's data of `view`: the `/VP` read per page, by the view's `sourceIndex`. */
function scalesData(
  view: Pick<PdfDocument, 'pages'>,
  byPage: ReadonlyMap<string, readonly PdfSourceViewport[]>,
): PageScalesData | undefined {
  if (!byPage.size) return undefined
  const viewports: (readonly PdfSourceViewport[])[] = []
  for (const page of view.pages) {
    const read = byPage.get(page.id)
    if (read) viewports[page.sourceIndex] = read
  }
  return { viewports }
}

export interface IntakeScalesDeps {
  readProject(projectId: string): Promise<ProjectDocument>
  /** The store of the project's tab when it is open in this page, else null. */
  openStore?(projectId: string): ProjectSheetStore | null
  /** A store for one batch when no tab is open (`headlessProjectStore`). */
  makeStore(project: ProjectDocument): ProjectSheetStore
  /** Resolves once the sheet files' index runs are settled (ran, failed or cancelled). */
  settled(sha256s: readonly string[]): Promise<unknown>
  /**
   * Resolves once the revised sheet files' alignments are settled (the alignment queue's). A
   * revised sheet waits for it: its earlier revision's scale follows onto the new revision only
   * once aligned, and a scale written before would collide with it. Absent: no wait.
   */
  aligned?(sha256s: readonly string[]): Promise<unknown>
  /** The index store listened to; absent: the configured one (`drawingIndexStore`). */
  index?: Pick<DrawingIndexStore, 'subscribe'> | null
  /** Default `INTAKE_SCALES.batchMs`. */
  batchMs?: number
  /** Default `INTAKE_SCALES.sheetsPerStep`. */
  sheetsPerStep?: number
  /** Stops the scales before their next piece; what was written stays. */
  signal?: AbortSignal
  /** A batch's sheets once it was written or found nothing (their links may run). */
  onSheetsDone?(sheetIds: readonly string[]): void
  /** Runs each batch's write alone among the after-work writes; absent: at once. */
  exclusive?<T>(work: () => Promise<T>): Promise<T>
  /** What is set and what waits, on each change (WO10). */
  onProgress?(progress: IntakeScalesProgress): void
}

/** The scales of an intake as they go (WO10). */
export interface IntakeScalesProgress {
  /** Sheets given a scale so far (the carried ones among them). */
  set: number
  /** Sheets whose views are not read yet. */
  waitingForViews: number
  /** Revised sheets whose views are in, waiting for their alignment. */
  waitingForCompare: number
}

let batches = 0

/**
 * A batch of sheets written in the project's store, `sheetsPerStep` sheets per run with a yield
 * between them, as one undo step (see the file comment).
 */
async function writeBatch(
  deps: IntakeScalesDeps,
  projectId: string,
  sheetIds: readonly string[],
  carried: ReadonlySet<string>,
): Promise<number> {
  if (deps.signal?.aborted) return 0
  const project = await deps.readProject(projectId)
  const open = deps.openStore?.(projectId) ?? null
  const store = open ?? deps.makeStore(project)
  const per = Math.max(1, deps.sheetsPerStep ?? INTAKE_SCALES.sheetsPerStep)
  const mergeTag = `intake-scales:${++batches}`
  const ids = [...new Set(sheetIds)]
  let scaled = 0
  for (let at = 0; at < ids.length; at += per) {
    if (at > 0) await yieldToMain()
    if (deps.signal?.aborted) break
    scaled += await setClearScales(store, project, ids.slice(at, at + per), { mergeTag, carried })
  }
  // A store made for the batch saves now; an open tab's saves on its autosave.
  if (!open && scaled) {
    const flushed = await store.flush()
    if (flushed.error || flushed.conflicts.length || flushed.setup === 'conflict') return 0
  }
  return scaled
}

/**
 * After intake `outcome` of project `projectId`: the clear scales of its added and revised drawing
 * sheets, each batch written as its views arrive (see the file comment). Resolves with the number
 * of sheets given a scale once every sheet file's run is settled and the last batch written.
 */
export function scalesAfterIntake(
  deps: IntakeScalesDeps,
  projectId: string,
  outcome: Pick<IntakeOutcome, 'files'>,
): Promise<number> {
  // Sheet file → its register sheet and the views entry's key.
  const pending = new Map<string, { sheetId: string; sourceIndex: number; revised: boolean }>()
  // Sheets whose page scale intake carried over: counted at once, their regions later.
  const carried = new Set<string>()
  for (const file of outcome.files) {
    const result = file.kind === 'drawing' ? file.result : null
    if (!result || result.action === 'unchanged') continue
    if (file.scaleCarried) carried.add(result.sheetId)
    const place = sheetFileOfPage(result.documentId, result.pageId)
    pending.set(result.sha256, {
      sheetId: result.sheetId,
      sourceIndex: place?.sourceIndex ?? 0,
      revised: result.action === 'revised',
    })
  }
  if (!pending.size) return Promise.resolve(carried.size)
  const shas = [...pending.keys()]
  const batchMs = deps.batchMs ?? INTAKE_SCALES.batchMs
  let total = carried.size
  let writes: Promise<void> = Promise.resolve()
  let batch: string[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Revised sheets whose views are in, waiting for their alignment. */
  let waitingForCompare = 0
  const progress = () =>
    deps.onProgress?.({ set: total, waitingForViews: pending.size, waitingForCompare })
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const sheetIds = batch
    batch = []
    if (!sheetIds.length || deps.signal?.aborted) return writes
    const write = () => writeBatch(deps, projectId, sheetIds, carried).catch(() => 0)
    writes = writes.then(async () => {
      total += await (deps.exclusive ? deps.exclusive(write) : write())
      deps.onSheetsDone?.(sheetIds)
      progress()
    })
    return writes
  }
  // A file whose current views entry is in: into the batch, once.
  const check = async (sha256: string) => {
    const file = pending.get(sha256)
    if (!file) return
    const meta = await readIndexMeta(
      indexKeyAt({ documentId: '', fileKey: sha256, sourceIndex: file.sourceIndex }, 'views'),
    )
    if (!meta?.complete || !pending.has(sha256)) return
    pending.delete(sha256)
    if (file.revised && deps.aligned) {
      const waiting = deps.aligned([sha256]).catch(() => undefined)
      aligning.add(waiting)
      waitingForCompare++
      progress()
      await waiting
      aligning.delete(waiting)
      waitingForCompare--
    }
    progress()
    batch.push(file.sheetId)
    timer ??= setTimeout(flush, batchMs)
  }
  /** Revised sheets whose views are in, waiting for their alignment. */
  const aligning = new Set<Promise<unknown>>()
  const index = deps.index === undefined ? drawingIndexStore() : deps.index
  const stop = index?.subscribe((change) => {
    if (change.assetId === null) for (const sha256 of [...pending.keys()]) void check(sha256)
    else if (pending.has(change.assetId)) void check(change.assetId)
  })
  const first = Promise.all(shas.map(check))
  progress()
  return (async () => {
    await first
    // A cancel does not wait for the queue: the batch in hand stops at its next piece.
    const { signal } = deps
    const cancelled = new Promise<void>((resolve) => {
      if (signal?.aborted) resolve()
      else signal?.addEventListener('abort', () => resolve(), { once: true })
    })
    await Promise.race([deps.settled(shas).catch(() => undefined), cancelled])
    // What came in by the end (a write heard late), then the last batch.
    await Promise.all([...pending.keys()].map(check))
    // Revised sheets still aligning, unless cancelled.
    await Promise.race([Promise.all([...aligning]), cancelled])
    stop?.()
    await flush()
    return total
  })()
}
