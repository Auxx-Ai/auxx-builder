/**
 * Links per sheet after intake (amends intake-sheets-first.md SF4): the links made by themselves
 * (`../project/auto-links.ts`) run in pieces as the intake's sheets become ready, instead of once
 * after every drawing's index and every revised drawing's Compare.
 *
 * - **Which sheets:** the drawings the intake added or revised, and the sheets already in the
 *   project whose stored callouts name an added one (`sheetsNamingSheetsBy`), as before.
 * - **When a sheet is ready:**
 *   - its own views are in (the index store's write of a complete `views` entry for its sheet
 *     file, heard through `DrawingIndexStore.subscribe` as `./intake-scales.ts` hears it, or its
 *     index run settled without one);
 *   - its scale step ran (`scaled`, from `scalesAfterIntake`'s `onSheetsDone`), so scales and links
 *     never write one sheet at the same time;
 *   - a **revised** sheet only: **its own** alignment settled (`aligned([sha])`). The run moves the
 *     links that sat on the earlier revision (update rows, `resolveLinkAction`) and the alignment
 *     moves the earlier revision's markups, so the two must not cross on one sheet. Added sheets
 *     and the sheets naming them wait for no alignment;
 *   - **the views of the intake's sheets it names are in** (its stored callouts resolved against
 *     them, `calloutNamesOf`): a detail callout links to its view on the target, read when the
 *     piece runs. Chosen over writing a sheet link first and updating it to the view link later:
 *     one write per link, no second pass to track, and the wait is short since `views` runs first
 *     (WO7). A sheet already in the project needs no wait for its views.
 * - **Pieces:** sheets ready within `AUTO_LINKS.batchMs` are linked together (`autoLinkPiece`,
 *   which itself works `sheetsPerStep` at a time), one piece at a time and never beside a scales
 *   batch (`exclusive`). Every piece joins **one Batch Link run** (`newAutoLinkRun`: one run id,
 *   one merge tag), so the intake's links undo as one step in the open tab where nothing else (a
 *   scales batch, the person's own edit) comes between two pieces; a headless store is made and
 *   flushed per piece, its links saved as they come.
 * - **Off** with the project's `autoLinks: false` (null). A **cancel** (`signal`) stops before the
 *   next piece; what was written stays.
 * - **Resume after a cut**: the journal owes `links` as one item until every piece ran; a resume
 *   runs them all again (a link already made gives no row, so nothing is written twice), and a
 *   revised sheet's piece still waits for its alignment, which the resumed run queues again before
 *   this starts (`runIntake`'s step 8): never links on a revised sheet before its alignment.
 * - **Progress** (WO10, `onProgress`): sheets linked, waiting for views, waiting for their revision
 *   compare. Resolves with the pieces' counts added up once every sheet's piece ran.
 */
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import { drawingIndexStore, indexKeyAt, readIndexMeta } from '../drawing-index/cache'
import {
  AUTO_LINKS,
  type AutoLinkAfterIntakeDeps,
  type AutoLinkResult,
  autoLinkPiece,
  autoLinksOn,
  calloutNamesOf,
  newAutoLinkRun,
  sheetsNamingSheetsBy,
} from '../project/auto-links'
import type { IntakeOutcome } from './intake'

/** The links of an intake as they go (WO10). */
export interface IntakeLinksProgress {
  /** Sheets whose links ran. */
  linked: number
  /** Sheets waiting for their own views or the views of the sheets they name, or their scales. */
  waitingForViews: number
  /** Revised sheets waiting for their own alignment (their revision compare). */
  waitingForCompare: number
}

export interface IntakeLinksDeps extends AutoLinkAfterIntakeDeps {
  /** Resolves once the sheet files' index runs are settled (ran, failed or cancelled). */
  settled(sha256s: readonly string[]): Promise<unknown>
  /** Resolves once the revised sheet files' alignments are settled. */
  aligned(sha256s: readonly string[]): Promise<unknown>
  /** Resolves once register sheet `sheetId`'s scale step ran (or the scales ended); absent: none. */
  scaled?(sheetId: string): Promise<unknown>
  /** Runs each piece alone among the after-work writes (the scales' batches); absent: at once. */
  exclusive?<T>(work: () => Promise<T>): Promise<T>
  /** The index store listened to; absent: the configured one (`drawingIndexStore`). */
  index?: Pick<DrawingIndexStore, 'subscribe'> | null
  /** Default `AUTO_LINKS.batchMs`. */
  batchMs?: number
  onProgress?(progress: IntakeLinksProgress): void
}

/** One sheet of the run and what it waits for. */
interface Waiting {
  sheetId: string
  /** The intake's sheet file; null: a sheet already in the project (its views are in). */
  sha256: string | null
  sourceIndex: number
  revised: boolean
  /** Its own views in (or its index run over). */
  views: boolean
  /** Its scale step ran. */
  scaled: boolean
  /** Its alignment settled (a revised sheet). */
  aligned: boolean
  /** The intake's sheets its callouts name; null until read (once its own views are in). */
  names: Set<string> | null
  /** The read of `names` once started. */
  reading?: Promise<void>
  queued: boolean
}

/** A lock that runs work one at a time, in the order asked (the after-work's writes). */
export function serialWork(): <T>(work: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return (work) => {
    const run = tail.then(work, work)
    tail = run.catch(() => undefined)
    return run
  }
}

/**
 * Per-sheet gates (the scale step of each sheet): `wait(id)` resolves once `open([id])` or
 * `openAll()` was called.
 */
export function sheetGates(): {
  wait(sheetId: string): Promise<void>
  open(sheetIds: readonly string[]): void
  openAll(): void
} {
  const gates = new Map<string, { promise: Promise<void>; resolve: () => void }>()
  let all = false
  const gate = (id: string) => {
    let held = gates.get(id)
    if (!held) {
      let resolve!: () => void
      const promise = new Promise<void>((done) => {
        resolve = done
      })
      held = { promise, resolve }
      gates.set(id, held)
    }
    return held
  }
  return {
    wait: (id) => (all ? Promise.resolve() : gate(id).promise),
    open: (ids) => {
      for (const id of ids) gate(id).resolve()
    },
    openAll: () => {
      all = true
      for (const held of gates.values()) held.resolve()
    },
  }
}

const none = (): AutoLinkResult => ({ added: 0, updated: 0, choose: 0, sheets: 0 })

/**
 * After intake `outcome` of project `projectId`: its links in pieces as its sheets become ready
 * (see the file comment). Null when the project turned them off.
 */
export async function linksAfterIntake(
  deps: IntakeLinksDeps,
  projectId: string,
  outcome: Pick<IntakeOutcome, 'files'>,
): Promise<AutoLinkResult | null> {
  const project = await deps.readProject(projectId)
  if (!autoLinksOn(project)) return null
  const sheets = new Map<string, Waiting>()
  const bySha = new Map<string, Waiting>()
  const added = new Set<string>()
  for (const file of outcome.files) {
    const result = file.kind === 'drawing' ? file.result : null
    if (!result || result.action === 'unchanged') continue
    if (result.action === 'added') added.add(result.sheetId)
    const place = sheetFileOfPage(result.documentId, result.pageId)
    const sheet: Waiting = {
      sheetId: result.sheetId,
      sha256: result.sha256,
      sourceIndex: place?.sourceIndex ?? 0,
      revised: result.action === 'revised',
      views: false,
      scaled: !deps.scaled,
      aligned: result.action !== 'revised',
      names: null,
      queued: false,
    }
    sheets.set(sheet.sheetId, sheet)
    bySha.set(result.sha256, sheet)
  }
  if (!sheets.size) return none()
  const intake = new Set(sheets.keys())
  // The sheets already in the project naming an added one: they wait for those views alone.
  if (added.size) {
    const store = deps.openStore?.(projectId) ?? deps.makeStore(project)
    for (const [sheetId, names] of await sheetsNamingSheetsBy(project, added, intake, store))
      sheets.set(sheetId, {
        sheetId,
        sha256: null,
        sourceIndex: 0,
        revised: false,
        views: true,
        scaled: true,
        aligned: true,
        names,
        queued: false,
      })
  }
  const all = [...sheets.values()]
  const run = newAutoLinkRun()
  const batchMs = deps.batchMs ?? AUTO_LINKS.batchMs
  const result = none()
  let linked = 0
  let writes: Promise<void> = Promise.resolve()
  let batch: string[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  const viewsIn = (sheetId: string) => sheets.get(sheetId)?.views ?? true
  const ready = (sheet: Waiting) =>
    sheet.views &&
    sheet.scaled &&
    sheet.aligned &&
    !!sheet.names &&
    [...sheet.names].every((named) => viewsIn(named))
  const progress = () => {
    if (!deps.onProgress) return
    const waiting = all.filter((sheet) => !sheet.queued)
    const compare = waiting.filter((sheet) => sheet.revised && !sheet.aligned).length
    deps.onProgress({
      linked,
      waitingForViews: waiting.length - compare,
      waitingForCompare: compare,
    })
  }
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const sheetIds = batch
    batch = []
    if (!sheetIds.length) return writes
    const piece = () => autoLinkPiece({ ...deps, run }, projectId, sheetIds).catch(() => none())
    writes = writes.then(async () => {
      if (deps.signal?.aborted) return
      const part = await (deps.exclusive ? deps.exclusive(piece) : piece())
      result.added += part.added
      result.updated += part.updated
      result.choose += part.choose
      result.sheets += part.sheets
      linked += sheetIds.length
      progress()
    })
    return writes
  }
  const evaluate = () => {
    for (const sheet of all) {
      if (sheet.queued || !ready(sheet)) continue
      sheet.queued = true
      batch.push(sheet.sheetId)
    }
    if (batch.length) timer ??= setTimeout(flush, batchMs)
    progress()
  }
  /** Its own views are in: the intake's sheets its callouts name, read once. */
  const viewsArrived = (sheet: Waiting): Promise<void> => {
    sheet.views = true
    sheet.reading ??= (async () => {
      if (!sheet.names && sheet.sha256) {
        const sha256 = sheet.sha256
        const names = await calloutNamesOf(project, [sheet.sheetId], intake, () =>
          indexKeyAt(
            { documentId: '', fileKey: sha256, sourceIndex: sheet.sourceIndex },
            'callouts',
          ),
        ).catch(() => new Map<string, Set<string>>())
        sheet.names = names.get(sheet.sheetId) ?? new Set()
      }
      evaluate()
    })()
    return sheet.reading
  }
  const check = async (sha256: string) => {
    const sheet = bySha.get(sha256)
    if (!sheet || sheet.reading) return
    const meta = await readIndexMeta(
      indexKeyAt({ documentId: '', fileKey: sha256, sourceIndex: sheet.sourceIndex }, 'views'),
    )
    if (meta?.complete) await viewsArrived(sheet)
  }
  const index = deps.index === undefined ? drawingIndexStore() : deps.index
  const stop = index?.subscribe((change) => {
    if (change.assetId === null) for (const sha256 of bySha.keys()) void check(sha256)
    else if (bySha.has(change.assetId)) void check(change.assetId)
  })
  const { signal } = deps
  const cancelled = new Promise<void>((resolve) => {
    if (signal?.aborted) resolve()
    else signal?.addEventListener('abort', () => resolve(), { once: true })
  })
  const waits: Promise<unknown>[] = []
  for (const sheet of bySha.values()) {
    const sha256 = sheet.sha256!
    // Its index run over without a views entry: nothing more comes, it goes on without.
    waits.push(
      deps
        .settled([sha256])
        .catch(() => undefined)
        .then(() => check(sha256))
        .then(() => viewsArrived(sheet)),
    )
    if (!sheet.aligned)
      waits.push(
        deps
          .aligned([sha256])
          .catch(() => undefined)
          .then(() => {
            sheet.aligned = true
            evaluate()
          }),
      )
    if (!sheet.scaled)
      waits.push(
        deps.scaled!(sheet.sheetId)
          .catch(() => undefined)
          .then(() => {
            sheet.scaled = true
            evaluate()
          }),
      )
  }
  await Promise.all([...bySha.keys()].map(check))
  evaluate()
  await Promise.race([Promise.all(waits), cancelled])
  stop?.()
  await flush()
  await writes
  return result
}
