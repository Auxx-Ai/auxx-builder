/**
 * Links made by themselves (SR7 amended). No link system of its own: the rows are Auto-setup's
 * links step's (`linksStepReview`, Batch Link's matching), written as Batch Link writes them
 * (`linksMutation`, with the remembered link style), as **one undo step** of the project's sheet
 * store.
 *
 * - **What is written:** the step's **add** and **update** rows only (a New callout, a link an
 *   earlier run made that the index now reads otherwise or whose callout is gone). **Choose** rows
 *   (a callout naming several sheets) are left for Auto-setup's review and counted. Links drawn by
 *   hand and locked links are never touched: the step leaves them out already (AS9).
 * - **Which sheets** (`autoLinkAfterIntake`): the sheets an intake added or revised (their sheet
 *   and views passes in: the runner waits for the background queues), and the sheets already in
 *   the project whose raw callouts (`readCalloutCandidates`, stored per sheet file) name a sheet
 *   that is new in this intake (`sheetsNamingSheets`: one stored entry read per sheet, resolved
 *   against the new sheets' keys only), so a binding taken in after another links the first one's
 *   callouts to it.
 * - **Revisions:** a link already follows to its sheet's current revision (`resolveLinkAction`); a
 *   re-run on a revised sheet moves the links that sat on its earlier revision (update rows).
 * - **Where it is written:** the open project tab's store when the tab is open in this page (its
 *   Undo takes the whole run back), else a store made for the run over the platform's sheet
 *   storage (`headlessProjectStore`), flushed at once.
 * - **Off** with the project's `autoLinks: false` (project schema 26), set in Project settings ›
 *   Sheets.
 * - **In pieces**: the sheets are loaded and linked `AUTO_LINKS.sheetsPerStep` at a time, one store
 *   run each, the main thread given back between them (`yieldToMain`), so a binding's run is no
 *   single long task. The pieces share one Batch Link run id and one merge tag, so the run still
 *   undoes as one step; each piece's review sees the callouts of its own sheets (a page without
 *   callouts in a reading keeps its links) and the targets of all of them, so the rows are the ones
 *   one run gives. A cancel (`signal`) stops before the next piece; what was written stays.
 * - **Per sheet after intake** (amends intake-sheets-first.md SF4): intake no longer waits for
 *   every drawing's index and every Compare. `../intake/ intake-links.ts` runs `autoLinkPiece` on
 *   the sheets that are ready as they become so, all the pieces of one intake sharing one Batch
 *   Link run (`newAutoLinkRun`: one run id, one merge tag), so they still undo as one step where
 *   nothing else comes between them. What a piece needs is read here: `calloutNamesOf` (which
 *   sheets a sheet's stored callouts name) and `sheetsNamingSheetsBy`. `autoLinkAfterIntake` stays
 *   the whole run in one go.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { currentRevision, type ProjectSheet } from '../../persistence/project-register'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { SetEditOutcome } from '../../persistence/set-editor'
import { linkRowKind, linksMutation, linksStepReview } from '../auto-setup/steps/links'
import { batchLinkRowCheckable } from '../batch-link/review'
import type { DrawingIndexKey } from '../../persistence/drawing-index-store'
import { readIndexEntry, storeIndexKey } from '../drawing-index/cache'
import type { CalloutReading } from '../drawing-index/callout-reading'
import {
  type CalloutsEntry,
  calloutTargets,
  resolveCallouts,
} from '../drawing-index/callout-resolver'
import { registerCalloutKeys } from '../drawing-index/register-callouts'
import { projectSetupFromProject, projectWithSetup } from '../store/project-setup'
import { createProjectSheetStore, type ProjectSheetStore } from '../store/project-store'
import { projectViewMeta } from '../store/project-view'
import type { PageRef, SheetStore } from '../store/types'
import { yieldToMain } from '../intake/yield'
import { newPdfId, type PdfDocument } from '../model/document'
import { sheetsCalloutReading } from './sheets-callout-reading'

/** The undo step's name. */
export const AUTO_LINKS_LABEL = 'Link callouts'

/** Adjustable policy of the links made by themselves. */
export const AUTO_LINKS = Object.freeze({
  /** Sheets loaded and linked per store run, the main thread given back between. */
  sheetsPerStep: 24,
  /** After intake: sheets ready within this many ms are linked as one piece. */
  batchMs: 500,
})

/** Whether the project links callouts by itself (absent: yes). */
export const autoLinksOn = (project: Pick<ProjectDocument, 'autoLinks'>): boolean =>
  project.autoLinks !== false

/** What one run wrote and left. */
export interface AutoLinkResult {
  /** New links. */
  added: number
  /** Links earlier runs made, moved, retargeted or removed. */
  updated: number
  /** Callouts naming several sheets, left for Auto-setup's review. */
  choose: number
  /** Sheets read. */
  sheets: number
}

const NOTHING = 'Nothing to link.'
const none = (): AutoLinkResult => ({ added: 0, updated: 0, choose: 0, sheets: 0 })

/** One Batch Link run: its id on every link it writes, and the merge tag of its undo step. */
export interface AutoLinkRun {
  runId: string
  mergeTag: string
}

/** A new run (see `AutoLinkRun`). */
export function newAutoLinkRun(): AutoLinkRun {
  const runId = newPdfId()
  return { runId, mergeTag: `auto-links:${runId}` }
}

export interface AutoLinkDeps {
  /** A PDF of the library (a revision that is a member's page, a member a callout names). */
  document?(documentId: string): Promise<PdfDocument | null>
  /** Default `AUTO_LINKS.sheetsPerStep`. */
  sheetsPerStep?: number
  /** Stops the run before its next piece; what was written stays. */
  signal?: AbortSignal
  /**
   * The run the pieces join (an intake's pieces over time share one); absent: a new one.
   */
  run?: AutoLinkRun
}

/**
 * The key under which a piece's reading carries the callouts of every sheet of the run
 * (`autoLinkSheets`). No page has it, so it gives no rows and takes no links; the review only reads
 * it for the register sheets the callouts name (`batchLinkReview`'s sheet targets), so a link an
 * earlier run made is matched against the same targets as in one run.
 */
const RUN_CALLOUTS = ''

/**
 * Links the callouts of the register sheets `sheetIds` in `store` as one undo step, in pieces of
 * `sheetsPerStep` sheets (see the file comment). Only sheets whose records the store's view holds
 * after loading them take part (a sheet whose links the view cannot see would get its links again).
 */
export async function autoLinkSheets(
  store: ProjectSheetStore,
  project: ProjectDocument,
  sheetIds: readonly string[],
  deps: AutoLinkDeps = {},
): Promise<AutoLinkResult> {
  const ids = [...new Set(sheetIds)]
  if (!ids.length) return none()
  const { reading, pages } = await sheetsCalloutReading(project.sheets ?? [], new Set(ids), {
    ...(deps.document ? { document: deps.document } : {}),
    store,
  })
  if (!reading.callouts.size) return none()
  await store.ready
  const per = Math.max(1, deps.sheetsPerStep ?? AUTO_LINKS.sheetsPerStep)
  const run = deps.run ?? newAutoLinkRun()
  const result = none()
  for (let at = 0; at < ids.length; at += per) {
    if (at > 0) await yieldToMain()
    if (deps.signal?.aborted) break
    const piece = ids.slice(at, at + per)
    await store.load(piece)
    const part = linkPiece(store, reading, pages, new Set(piece), run)
    result.added += part.added
    result.updated += part.updated
    result.choose += part.choose
    result.sheets += part.sheets
  }
  return result
}

/** One piece of `autoLinkSheets`: the sheets `piece` linked in one store run. */
function linkPiece(
  store: ProjectSheetStore,
  reading: CalloutReading,
  pages: ReadonlyMap<string, string>,
  piece: ReadonlySet<string>,
  run: AutoLinkRun,
): AutoLinkResult {
  const readings = new Map<string, CalloutReading>()
  const fileNames = new Map<string, string>()
  let result = none()
  const done = store.run(
    (candidate, view) => {
      const held = projectViewMeta(view)?.sheets
      const shown = new Set(view.pages.map((page) => page.id))
      const pageIds = new Set(
        [...pages]
          .filter(
            ([sheetId, pageId]) => piece.has(sheetId) && held?.has(sheetId) && shown.has(pageId),
          )
          .map(([, pageId]) => pageId),
      )
      const shownCallouts = [...reading.callouts].filter(([pageId]) => shown.has(pageId))
      const own: CalloutReading = {
        ...reading,
        callouts: new Map([
          [RUN_CALLOUTS, shownCallouts.flatMap(([, list]) => list)],
          ...shownCallouts.filter(([pageId]) => pageIds.has(pageId)),
        ]),
      }
      const rows = linksStepReview(view, {
        // Member PDFs are no project target: only the sheet files link.
        members: [],
        fileNames,
        readings: new Map([...readings, [view.documentId, own]]),
      })
      const written = rows.filter((row) => linkRowKind(row) !== 'choose')
      const writable = written.filter(batchLinkRowCheckable)
      result = {
        added: writable.filter((row) => row.state === 'new').length,
        updated: writable.length - writable.filter((row) => row.state === 'new').length,
        choose: rows.length - written.length,
        sheets: pageIds.size,
      }
      if (!writable.length) throw new Error(NOTHING)
      linksMutation(writable, run.runId)(candidate, view)
    },
    { label: AUTO_LINKS_LABEL, mergeTag: run.mergeTag },
  )
  if (done.status === 'committed') return result
  return { ...result, added: 0, updated: 0 }
}

/** A drawing sheet's current revision as a page reference of the register. */
function sheetRefOf(sheet: ProjectSheet): PageRef | null {
  if (sheet.kind === 'spec' || !sheet.revisions.length) return null
  const revision = currentRevision(sheet)
  return { sheetId: sheet.id, documentId: revision.documentId, pageId: revision.pageId }
}

/**
 * Which of the sheets `named` the stored raw callouts of each of `sheetIds` name (resolved against
 * those sheets' keys alone, `resolveCallouts`; a sheet never names itself): one stored entry read
 * per sheet file (`keyOf`), none opened. A sheet whose callouts are not stored yet names none.
 */
export async function calloutNamesOf(
  project: Pick<ProjectDocument, 'sheets'>,
  sheetIds: readonly string[],
  named: ReadonlySet<string>,
  keyOf: (sheet: ProjectSheet) => DrawingIndexKey | null,
): Promise<Map<string, Set<string>>> {
  const sheets = project.sheets ?? []
  const found = new Map<string, Set<string>>()
  const keys = registerCalloutKeys(sheets).filter((key) => named.has(key.sheetId ?? ''))
  if (!keys.length) return found
  const targets = calloutTargets(keys)
  const wanted = new Set(sheetIds)
  for (const sheet of sheets) {
    if (!wanted.has(sheet.id)) continue
    const key = keyOf(sheet)
    const entry = key && (await readIndexEntry<CalloutsEntry>(key))
    if (!entry?.meta.complete || !Array.isArray(entry.value?.lines)) continue
    const names = new Set(
      resolveCallouts(entry.value, targets).flatMap((callout) =>
        callout.targets.flatMap((target) =>
          target.sheetId && target.sheetId !== sheet.id ? [target.sheetId] : [],
        ),
      ),
    )
    if (names.size) found.set(sheet.id, names)
  }
  return found
}

/** A sheet's callouts entry at its current revision, keyed through the project's sheet store. */
const calloutsKeyIn =
  (store: Pick<SheetStore, 'indexKeyOf'>) =>
  (sheet: ProjectSheet): DrawingIndexKey | null => {
    const ref = sheetRefOf(sheet)
    return ref ? storeIndexKey(store, ref, 'callouts') : null
  }

/**
 * The sheets of `project` outside `named` and `leaveOut` whose stored raw callouts name one of the
 * sheets `named`, with the ones each names (`calloutNamesOf`), keyed through the project's sheet
 * store (`storeIndexKey`). A sheet whose callouts are not stored yet, or whose current revision is
 * a member PDF's page, is not found.
 */
export async function sheetsNamingSheetsBy(
  project: Pick<ProjectDocument, 'sheets'>,
  named: ReadonlySet<string>,
  leaveOut: ReadonlySet<string>,
  store: Pick<SheetStore, 'indexKeyOf'>,
): Promise<Map<string, Set<string>>> {
  const ids = (project.sheets ?? []).flatMap((sheet) =>
    named.has(sheet.id) || leaveOut.has(sheet.id) ? [] : [sheet.id],
  )
  return calloutNamesOf(project, ids, named, calloutsKeyIn(store))
}

/** `sheetsNamingSheetsBy`'s sheets alone. */
export async function sheetsNamingSheets(
  project: Pick<ProjectDocument, 'sheets'>,
  named: ReadonlySet<string>,
  leaveOut: ReadonlySet<string>,
  store: Pick<SheetStore, 'indexKeyOf'>,
): Promise<string[]> {
  return [...(await sheetsNamingSheetsBy(project, named, leaveOut, store)).keys()]
}

/** One sheet's place in an intake (`IntakeSheetResult`'s). */
export interface IntakeSheetLinked {
  sheetId: string
  action: string
}

export interface AutoLinkAfterIntakeDeps extends AutoLinkDeps {
  readProject(projectId: string): Promise<ProjectDocument>
  /** The store of the project's tab when it is open in this page, else null. */
  openStore?(projectId: string): ProjectSheetStore | null
  /** A store for the run when no tab is open (`headlessProjectStore`). */
  makeStore(project: ProjectDocument): ProjectSheetStore
}

/**
 * After an intake of project `projectId` (`results`: each sheet file's sheet and what intake did
 * with it), the links step on its added and revised sheets and on the sheets naming the added ones
 * (see the file comment). Null when the project turned it off.
 */
export async function autoLinkAfterIntake(
  deps: AutoLinkAfterIntakeDeps,
  input: { projectId: string; results: readonly IntakeSheetLinked[] },
): Promise<AutoLinkResult | null> {
  const project = await deps.readProject(input.projectId)
  if (!autoLinksOn(project)) return null
  const taken = input.results.filter((result) => result.action !== 'unchanged')
  const intake = new Set(taken.map((result) => result.sheetId))
  const added = new Set(
    taken.filter((result) => result.action === 'added').map((result) => result.sheetId),
  )
  if (!intake.size) return none()
  const open = deps.openStore?.(input.projectId) ?? null
  const store = open ?? deps.makeStore(project)
  const later = added.size ? await sheetsNamingSheets(project, added, intake, store) : []
  const ids = [...intake, ...later]
  const result = await autoLinkSheets(store, project, ids, deps)
  return (await flushed(store, open, result)) ? result : { ...result, added: 0, updated: 0 }
}

/** A store made for the run saves now; an open tab's saves on its autosave. Whether it saved. */
async function flushed(
  store: ProjectSheetStore,
  open: ProjectSheetStore | null,
  result: AutoLinkResult,
): Promise<boolean> {
  if (open || !(result.added + result.updated)) return true
  const done = await store.flush()
  return !(done.error || done.conflicts.length || done.setup === 'conflict')
}

/**
 * One piece of an intake's links (`../intake/intake-links.ts`): the sheets `sheetIds` of project
 * `projectId` linked in the open tab's store, else in a store made for the piece (read from the
 * project as it is now) and flushed at once; `deps.run` joins it to the run's undo step.
 */
export async function autoLinkPiece(
  deps: AutoLinkAfterIntakeDeps,
  projectId: string,
  sheetIds: readonly string[],
): Promise<AutoLinkResult> {
  if (deps.signal?.aborted) return none()
  const project = await deps.readProject(projectId)
  const open = deps.openStore?.(projectId) ?? null
  const store = open ?? deps.makeStore(project)
  const result = await autoLinkSheets(store, project, sheetIds, deps)
  return (await flushed(store, open, result)) ? result : { ...result, added: 0, updated: 0 }
}

export interface HeadlessProjectStoreDeps {
  storage: ProjectSheetStorage
  /** One edit of the project document (`SetEditor.edit`): the Links layer the run may add. */
  editProject(
    projectId: string,
    label: string,
    change: (project: ProjectDocument) => ProjectDocument,
  ): Promise<SetEditOutcome>
}

/**
 * A project store for one run while no tab of the project is open: records from the platform's
 * sheet storage, no sheet file opened (page sizes stand in, records do not hold them), no reindex;
 * the setup (the Links layer a first run seeds) saved as one edit of the project document.
 */
export function headlessProjectStore(
  project: ProjectDocument,
  deps: HeadlessProjectStoreDeps,
): ProjectSheetStore {
  let current = project
  return createProjectSheetStore({
    projectId: project.documentId,
    project: () => current,
    setup: {
      read: () => ({
        setup: projectSetupFromProject(current),
        setupRevision: current.setupRevision ?? 0,
      }),
      async write(setup, setupRevision) {
        const outcome = await deps.editProject(project.documentId, AUTO_LINKS_LABEL, (now) =>
          projectWithSetup(now, setup, setupRevision),
        )
        if (!outcome.ok) return 'conflict'
        current = outcome.set
        return 'saved'
      },
    },
    storage: deps.storage,
    content: { readerOf: () => null },
    pageInfo: { pageInfo: () => null },
    reindex: false,
  })
}

let openStores: ((projectId: string) => ProjectSheetStore | null) | null = null

/**
 * Lends the open project tabs' stores (the PDF app's `useSheetStores`), so a run after intake is
 * an undo step of the tab the person sees; returns the take-back.
 */
export function lendOpenProjectStores(
  lookup: (projectId: string) => ProjectSheetStore | null,
): () => void {
  openStores = lookup
  return () => {
    if (openStores === lookup) openStores = null
  }
}

/** The store of project `projectId`'s tab when one is open in this page, else null. */
export const openProjectStore = (projectId: string): ProjectSheetStore | null =>
  openStores?.(projectId) ?? null

/**
 * The open project's store among the app's sheet stores (its session's, whichever of its Sheets
 * tabs are open), never opening a tab.
 */
export const openProjectStoreOf =
  (stores: {
    projectTabs: { sessionOf(projectId: string): { store(): ProjectSheetStore | null } | null }
  }) =>
  (projectId: string): ProjectSheetStore | null =>
    stores.projectTabs.sessionOf(projectId)?.store() ?? null
