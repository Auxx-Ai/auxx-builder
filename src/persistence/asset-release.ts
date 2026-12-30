/**
 * The asset store's release scan over the saved documents: kept apart from `asset-store.ts` because
 * it reads a design's records (`assetIdsOf`, `design-assets.ts`). The PDF app's library dialog runs
 * it too.
 */
import { type MainThreadScheduler, scheduleTask } from '../platform/main-thread-scheduler'
import { assetIdsOf, linkSnapshotIdsOf, snapshotAssetIdsIn } from './design-assets'
import { type LinkPackageCache, linkPackageCache } from './links/link-package-cache'
import type { AssetStore } from './asset-store'
import { estimatorEntryAssetIds } from './estimator-entry'
import { pdfEntryAssetIds } from './library-entry'
import type { LibraryRepository, StoredEntry } from './library-store'
import { registerAssetIds } from './project-register'
import {
  assetIdsIn,
  type ProjectSheetStorage,
  releaseUnusedProjectSheets,
  sheetRecordsAssetIds,
} from './project-sheet-storage'
import { isSheetFileDocumentId } from './sheet-file-ref'
import { type SheetPreviewStore, sheetPreviewStore } from './sheet-preview-store'

/**
 * The asset ids a stored document names: a design's records; a PDF document's source, its derived
 * drawing copy and the asset ids its header carries (`assetIds`, written by the PDF app on every
 * save from `pdfDocumentAssetIds`, so this scan reads neither the PDF body nor `src/pdf`); a
 * template's `assetIds` (its Tool Chest sets' stamps and images); a takeoff guide's `assetIds` (its
 * entries' images; left out until `PS-5`, so a guide's images could be released while the guide was
 * stored); a cost book's or an estimate's header `assetIds` (record images, logos, attachments); a
 * project's Home files and the sheet files its register's revisions name (`sha256`: a project-owned
 * sheet file is named by nothing else).
 */
export const storedAssetIds = (entry: StoredEntry): string[] =>
  entry.kind === 'design'
    ? assetIdsOf(entry.document)
    : entry.kind === 'pdf'
      ? pdfEntryAssetIds(entry.document)
      : entry.kind === 'template' || entry.kind === 'guide'
        ? [...(entry.document.assetIds ?? [])]
        : entry.kind === 'cost-book' || entry.kind === 'estimate'
          ? estimatorEntryAssetIds(entry.document)
          : entry.kind === 'project'
            ? // H20: a project's files, and its register's sheet files; otherwise
              // it names its members, not files.
              [
                ...(entry.document.files ?? []).flatMap((file) =>
                  file.assetId ? [file.assetId] : [],
                ),
                ...registerAssetIds(entry.document.sheets),
              ]
            : [] // a board names its clips' PDFs, not files

/**
 * What the asset release scan reads of the project sheet storage (`ProjectSheetStorage`): the
 * stored sheet records, and the intake journal where the storage keeps one.
 */
export type SheetRecordsAssetSource = Pick<
  ProjectSheetStorage,
  'projectIds' | 'sheetIds' | 'getRecords' | 'intakeJournals' | 'getIntakeRecords'
>

/** The most sheets' records the scan reads at once (memory, not correctness). */
const SHEET_RECORDS_READ_BATCH = 200

/**
 * The asset ids the stored sheet records of every project name: imported stamps, images and
 * original appearances on intake sheets, and markups drawn in project mode. They are named nowhere
 * else (no library entry holds a project's sheet records), so without them the scan would release
 * those files after the grace period.
 *
 * Chosen: a generic scan of the stored records, not asset ids kept on the summaries. Intake writes
 * records without summaries, records outlive the code that wrote them, and `src/persistence` may
 * not read the PDF model (`pdfDocumentAssetIds`); so every string under an `assetId` or
 * `appearanceAssetId` key that is a SHA-256 counts, wherever it sits in a record (an image's
 * geometry, a stamp's source or signature art, an imported appearance). Counting too much only
 * keeps a file longer; counting too little loses it. Costs one read of every stored sheet per scan,
 * which runs on an idle moment, outside the library's writer lock: a file referenced by a sheet
 * write after this read was put (or used) moments ago and is inside its grace period.
 */
export async function sheetRecordAssetIds(storage: SheetRecordsAssetSource): Promise<Set<string>> {
  const ids = new Set<string>()
  for (const projectId of await storage.projectIds()) {
    const sheetIds = await storage.sheetIds(projectId)
    for (let at = 0; at < sheetIds.length; at += SHEET_RECORDS_READ_BATCH) {
      const records = await storage.getRecords(
        projectId,
        sheetIds.slice(at, at + SHEET_RECORDS_READ_BATCH),
      )
      sheetRecordsAssetIds(records.values(), ids)
    }
  }
  return ids
}

/**
 * What the release scan holds while an intake journal entry exists:
 * - `assets`: every entry's received PDFs, its records blobs and its stored sheet files (on the
 *   web the sheet files are assets too), and the asset ids the imported records name (stamps and
 *   images, stored with the `records` checkpoint and saved to the sheets only at `recordsSaved`),
 *   read from each records blob as JSON by the rule of the stored sheet records (`assetIdsIn`);
 * - `files`: per project, the stored sheet files its entries name (desktop's `releaseSheetFiles`).
 */
export interface IntakeJournalHolds {
  assets: Set<string>
  files: Map<string, Set<string>>
}

/**
 * The asset ids and sheet files every stored intake journal entry names, so a slow resume never
 * loses them (D4). A records blob that is gone or not JSON holds nothing more; a journal that
 * cannot be read rejects, and the scan then releases nothing. Nothing without a journal.
 */
export async function intakeJournalHolds(
  storage: Pick<SheetRecordsAssetSource, 'intakeJournals' | 'getIntakeRecords'>,
): Promise<IntakeJournalHolds> {
  const holds: IntakeJournalHolds = { assets: new Set(), files: new Map() }
  for (const entry of (await storage.intakeJournals?.()) ?? []) {
    const files = holds.files.get(entry.projectId) ?? new Set<string>()
    holds.files.set(entry.projectId, files)
    for (const pdf of entry.pdfs) {
      holds.assets.add(pdf.sourceSha256)
      for (const file of Object.values(pdf.files ?? {})) {
        files.add(file.sha256)
        holds.assets.add(file.sha256)
      }
      if (!pdf.records) continue
      holds.assets.add(pdf.records.key)
      const blob = await storage.getIntakeRecords?.(entry.projectId, pdf.records.key)
      if (!blob) continue
      try {
        assetIdsIn(JSON.parse(await blob.text()), holds.assets)
      } catch {
        /* not JSON: it names nothing */
      }
    }
  }
  return holds
}

/**
 * The files a link snapshot names, per snapshot asset id: a snapshot never changes (its id is its
 * content's SHA-256), so it is read once per page. Bounded; past the bound it starts over.
 */
const snapshotNames = new Map<string, readonly string[]>()
const SNAPSHOT_NAMES_KEPT = 256

/**
 * The files the link snapshots `snapshotIds` name: the linked design's underlays, meshes and
 * textures, which only its snapshot names once the source has changed or gone. A snapshot that is
 * missing or not JSON names nothing more (and is not remembered, so a snapshot that arrives later
 * is read then).
 */
export async function linkSnapshotAssetIds(
  snapshotIds: Iterable<string>,
  store: Pick<AssetStore, 'get'>,
): Promise<Set<string>> {
  const ids = new Set<string>()
  for (const snapshotId of snapshotIds) {
    let named = snapshotNames.get(snapshotId)
    if (!named) {
      const blob = await store.get(snapshotId).catch(() => null)
      if (!blob) continue
      try {
        named = snapshotAssetIdsIn(JSON.parse(await blob.text()))
      } catch {
        continue // not JSON: it names nothing
      }
      if (snapshotNames.size >= SNAPSHOT_NAMES_KEPT) snapshotNames.clear()
      snapshotNames.set(snapshotId, named)
    }
    for (const id of named) ids.add(id)
  }
  return ids
}

/**
 * Whether a stored project's register names an intake sheet file (`sf-<sha256>`): the projects
 * whose sheets can have stored records.
 */
const holdsSheetFiles = (entry: StoredEntry): boolean =>
  entry.kind === 'project' &&
  (entry.document.sheets ?? []).some((sheet) =>
    sheet.revisions.some((revision) => isSheetFileDocumentId(revision.documentId)),
  )

/**
 * The release scan over the saved documents of both kinds, under the repository's writer lock so
 * no tab saves a document while it runs. Returns the released ids; nothing is released when the
 * documents cannot be read. Runs at startup and after a permanent deletion (`DesignSession`).
 *
 * `projectSheets`: the platform's sheet storage, whose stored records and intake journal name
 * assets too (`sheetRecordAssetIds`, `intakeJournalHolds`). Without it the scan cannot see them, so it releases nothing while any
 * stored project holds intake sheet files (the only projects with sheet records); a storage that cannot
 * be read rejects and releases nothing. Callers should use `releaseUnusedStorage`.
 *
 * `previews`: the picture store; the pictures of files the same kept set does not name are deleted,
 * in the same cases the assets are released (also where the asset store is empty).
 *
 * Design links (DLK2, DLK36): a link's snapshot asset is kept while a stored design's link names
 * it, and so are the files that snapshot names (`linkSnapshotAssetIds`); the cached link packages
 * whose snapshot asset is no longer stored are dropped after the release (`packages`).
 */
export async function releaseUnusedAssets(
  repository: Pick<LibraryRepository, 'writable' | 'withStoredDocuments'>,
  store: AssetStore,
  projectSheets?: SheetRecordsAssetSource,
  previews?: Pick<SheetPreviewStore, 'release'>,
  packages: Pick<LinkPackageCache, 'retain'> = linkPackageCache(),
): Promise<string[]> {
  if (!repository.writable) return []
  const noAssets = !(await store.list()).length
  if (noAssets && !previews) return []
  const sheetAssets = projectSheets ? await sheetRecordAssetIds(projectSheets) : null
  const journaled = projectSheets ? (await intakeJournalHolds(projectSheets)).assets : null
  return repository.withStoredDocuments(async (entries) => {
    if (!sheetAssets && entries.some(holdsSheetFiles)) return []
    const kept = new Set([
      ...entries.flatMap(storedAssetIds),
      ...(sheetAssets ?? []),
      ...(journaled ?? []),
    ])
    const snapshots = entries.flatMap((entry) =>
      entry.kind === 'design' ? linkSnapshotIdsOf(entry.document) : [],
    )
    if (!noAssets) for (const id of await linkSnapshotAssetIds(snapshots, store)) kept.add(id)
    await previews?.release(kept)
    if (noAssets) return []
    const released = await store.release(kept)
    await packages.retain(new Set((await store.list()).map((entry) => entry.id)))
    return released
  })
}

/** The storages `persist()` was asked of (once each, when a project with sheets is first seen). */
const persistAsked = new WeakSet<ProjectSheetStorage>()

/**
 * Every release scan of local storage, in one call for the places that run the asset scan (at
 * startup and after a permanent deletion):
 * 1. `releaseUnusedProjectSheets`: the records, summaries (and desktop sheet files) of projects no
 *    stored document is any more; first, so the files only their records named go in step 2;
 * 2. `releaseUnusedAssets` with the sheet records' asset ids (web: sheet files are assets too); the
 *    stored pictures of files that kept set does not name go with them;
 * 3. `releaseSheetFiles` of each stored project the storage holds, its register's sheet files
 *    (`registerAssetIds`) and those its intake journal entries name (`intakeJournalHolds`)
 *    referenced: on desktop the project folder's unreferenced files after the grace period; on the
 *    web a no-op (step 2 did it). Skipped when the journal cannot be read. Driven by
 *    `projectIds()`, which the cloud's storage answers empty, so a cloud project's files are never
 *    touched.
 *
 * The first time the storage holds a project, asks the browser to keep the storage
 * (`persist?.()`, once per storage, so once per page). A step that fails does not stop the next ones; the asset scan's
 * released ids are returned.
 */
export async function releaseUnusedStorage(
  repository: Pick<LibraryRepository, 'writable' | 'withStoredDocuments'>,
  store: AssetStore,
  projectSheets: ProjectSheetStorage,
  previews: Pick<SheetPreviewStore, 'release'> = sheetPreviewStore(),
): Promise<string[]> {
  if (!repository.writable) return []
  // What this device holds, and never a fetch: a linked project's scan must not bring back what was
  // cleared. `releaseSheetFiles` below is the synced storage's, which keeps what has not reached
  // the cloud.
  const local = projectSheets.local ?? projectSheets
  await releaseUnusedProjectSheets(repository, local).catch(() => [])
  const released = await releaseUnusedAssets(repository, store, local, previews).catch(
    (): string[] => [],
  )
  const held = await local.projectIds().catch((): string[] => [])
  if (held.length && !persistAsked.has(projectSheets) && projectSheets.persist) {
    persistAsked.add(projectSheets)
    void projectSheets.persist().catch(() => false)
  }
  const journaled = held.length ? await intakeJournalHolds(local).catch(() => null) : null
  if (held.length && journaled)
    await repository
      .withStoredDocuments(async (entries) => {
        const projects = new Map(
          entries.flatMap((entry) =>
            entry.kind === 'project' ? [[entry.document.documentId, entry.document] as const] : [],
          ),
        )
        for (const id of held) {
          const project = projects.get(id)
          if (project)
            await projectSheets
              .releaseSheetFiles(
                id,
                new Set([...registerAssetIds(project.sheets), ...(journaled.files.get(id) ?? [])]),
              )
              .catch(() => [])
        }
      })
      .catch(() => {})
  return released
}

/** The release scan waiting in the background lane, per repository, and its cancel. */
const pendingStorageRelease = new WeakMap<object, () => void>()

/**
 * `releaseUnusedStorage` in the background lane (`whenIdle`), for a permanent deletion. A scan reads
 * every stored sheet and queues on the library's writer lock, so deleting must not wait for one or start
 * one per document: a request while one is waiting replaces it. A scan lost to closing the page is
 * made up at the next start.
 */
export function releaseUnusedStorageWhenIdle(
  repository: Pick<LibraryRepository, 'writable' | 'withStoredDocuments'>,
  store: AssetStore,
  projectSheets: ProjectSheetStorage,
): void {
  pendingStorageRelease.get(repository)?.()
  pendingStorageRelease.set(
    repository,
    whenIdle(() => {
      pendingStorageRelease.delete(repository)
      void releaseUnusedStorage(repository, store, projectSheets).catch(() => {})
    }),
  )
}

const mainThread: Pick<MainThreadScheduler, 'scheduleTask'> = { scheduleTask }

/**
 * Runs `task` in `scheduler`'s `background` lane: after visible work and waiting input, with no
 * forced timeout, so the release scan stays out of the open path. Returns the cancel: a task not
 * run yet is dropped.
 */
export function whenIdle(
  task: () => void,
  scheduler: Pick<MainThreadScheduler, 'scheduleTask'> = mainThread,
): () => void {
  const controller = new AbortController()
  scheduler
    .scheduleTask(task, { priority: 'background', signal: controller.signal })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) throw error
    })
  return () => controller.abort()
}
