/**
 * The drawing readers' way into the derived store ("the existing readers read from the index when
 * it is current and fill it when not"). The store is configured once by the app
 * (`configureDrawingIndex`, from the drawing index's registration, `registerDrawingIndex`); without
 * one the readers compute as before, and so do unit tests that set none. A store that fails (out of
 * space) is a cache miss: reading never fails for it, and the writes it lost are counted for the
 * job's status.
 *
 * The analysis job holds a page's writes in a batch (`openIndexBatch`) and writes them in one step.
 *
 * A project's view has no file of its own (`PROJECT_VIEW_SOURCE`, its pages renumbered 0..n−1 over
 * a stand-in asset shared by every project): no key is ever made for it, and a write keyed by the
 * stand-in is refused. The entries an earlier build stored under it are deleted once per store when
 * it is configured (SG2).
 */
import type {
  DrawingIndexEntry,
  DrawingIndexEntryMeta,
  DrawingIndexKey,
  DrawingIndexStore,
} from '../../persistence/drawing-index-store'
import type { PdfDocument } from '../model/document'
import type { PageRef } from '../../persistence/page-ref'
import { isProjectViewAsset, PROJECT_VIEW_SOURCE } from '../store/project-view-source'
import type { PageIndexKey, SheetStore } from '../store/types'
import { type AreaEntry, type IndexPass, PASS_VERSIONS, withVariant } from './passes'

const PROJECT_VIEW_ASSET_ID = PROJECT_VIEW_SOURCE.assetId

let configured: DrawingIndexStore | null = null
const listeners = new Set<() => void>()

/** Stores whose stand-in entries were deleted (SG2: once per store, so once per page load). */
const cleaned = new WeakSet<DrawingIndexStore>()

/**
 * SG2: deletes every entry stored under a project view's stand-in asset (written before the guard
 * of `SG-0`; another project's title blocks and views read back through it), once per store. Cheap
 * when there are none: one listing of the stand-in's entries.
 */
export async function dropStandInIndexEntries(store: DrawingIndexStore): Promise<void> {
  if (cleaned.has(store)) return
  cleaned.add(store)
  try {
    const assetId = PROJECT_VIEW_ASSET_ID
    if ((await store.entries(assetId)).length) await store.clear(assetId)
  } catch {
    // A store that fails is a cache miss; the next page load tries again.
  }
}

/** Sets the store the readers read through (null: none); returns the undo. */
export function configureDrawingIndex(store: DrawingIndexStore | null): () => void {
  const before = configured
  configured = store
  if (store) void dropStandInIndexEntries(store)
  if (before !== store) for (const listener of [...listeners]) listener()
  return () => {
    if (configured !== store) return
    configured = before
    if (before !== store) for (const listener of [...listeners]) listener()
  }
}

/** The configured store, or null. */
export const drawingIndexStore = (): DrawingIndexStore | null => configured

/**
 * Calls `listener` when the configured store changes (the PDF app's index registers after the
 * page renders); returns the unsubscribe. For `useSyncExternalStore` with `drawingIndexStore`.
 */
export function subscribeDrawingIndex(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/**
 * Where page `pageId` of `document` keeps its entries (the file store's `indexKeyOf`): the
 * document's file and the page's place in it; null for a page not in it and for a document with no
 * file of its own (a project's view).
 */
export function pageIndexKeyOf(
  document: Pick<PdfDocument, 'documentId' | 'source' | 'pages'>,
  pageId: string,
): PageIndexKey | null {
  const page = document.pages.find((item) => item.id === pageId)
  const assetId = document.source?.assetId
  if (!page || !assetId || isProjectViewAsset(assetId)) return null
  return { documentId: document.documentId, fileKey: assetId, sourceIndex: page.sourceIndex }
}

/** The key of the entry of `pass` at its current version at `key`, or null without a store. */
export function indexKeyAt(key: PageIndexKey | null, pass: IndexPass): DrawingIndexKey | null {
  if (!configured || !key || isProjectViewAsset(key.fileKey)) return null
  return {
    assetId: key.fileKey,
    sourceIndex: key.sourceIndex,
    pass,
    passVersion: PASS_VERSIONS[pass],
  }
}

/**
 * The key of page `pageId`'s entry of `pass` at its current version, or null without a store, and
 * for a document with no file of its own (a project's view).
 */
export const indexKey = (
  document: PdfDocument,
  pageId: string,
  pass: IndexPass,
): DrawingIndexKey | null =>
  configured ? indexKeyAt(pageIndexKeyOf(document, pageId), pass) : null

/**
 * `indexKey` through a sheet store: the entry of `pass` of the page `ref` names, in its own file (a
 * project's sheet file, never the view), or null.
 */
export const storeIndexKey = (
  store: Pick<SheetStore, 'indexKeyOf'>,
  ref: PageRef,
  pass: IndexPass,
): DrawingIndexKey | null => (configured ? indexKeyAt(store.indexKeyOf(ref), pass) : null)

/** Whether a write may be stored at `key`: never under a view's stand-in asset. */
const writable = (key: DrawingIndexKey) => !isProjectViewAsset(key.assetId)

// ── Write batches ────────────────────────────────────────────────────────────────────────────

/**
 * Writes held while a batch is open (the analysis job's page, the sheet pass), written in one step
 * when it closes; readers see them meanwhile.
 */
interface Pending {
  key: DrawingIndexKey
  value: unknown
  complete: boolean
  writtenAt: number
}
const pending = new Map<string, Pending>()
let openBatches = 0
const keyText = (key: DrawingIndexKey) =>
  `${key.assetId}|${key.sourceIndex}|${key.pass}|${key.passVersion}`

/** What failed to be stored since the page loaded: a cache that fails is a miss, and is counted. */
export interface IndexWriteFailures {
  /** Entries not stored. */
  count: number
  /** The newest failure's message, or null. */
  message: string | null
}
const failures: IndexWriteFailures = { count: 0, message: null }

/** The write failures so far (compare two to know a run's own). */
export const indexWriteFailures = (): IndexWriteFailures => ({ ...failures })

const failed = (count: number, error: unknown) => {
  failures.count += count
  failures.message = error instanceof Error ? error.message : String(error)
}

async function flushPending(): Promise<void> {
  if (!pending.size) return
  const writes = [...pending.values()]
  pending.clear()
  if (!configured) return
  try {
    await configured.putMany(writes.map(({ key, value, complete }) => ({ key, value, complete })))
  } catch (error) {
    failed(writes.length, error)
  }
}

/**
 * Opens a write batch: until `close`, `writeIndexEntry` holds its writes (readers here see them),
 * and `close` writes everything held in one step. Batches may overlap (two documents' runs): each
 * close writes what is held so far.
 */
export function openIndexBatch(): { close(): Promise<void> } {
  openBatches++
  let closed = false
  return {
    async close() {
      if (closed) return
      closed = true
      openBatches--
      await flushPending()
    },
  }
}

const pendingEntry = <V>(key: DrawingIndexKey): DrawingIndexEntry<V> | null => {
  const held = pending.get(keyText(key))
  if (!held) return null
  return {
    meta: { ...key, complete: held.complete, writtenAt: held.writtenAt, usedAt: held.writtenAt },
    value: structuredClone(held.value) as V,
  }
}

/** The entry at `key`, or null (no store, none stored, or the store failed). */
export async function readIndexEntry<V>(
  key: DrawingIndexKey | null,
): Promise<DrawingIndexEntry<V> | null> {
  if (!key || !configured) return null
  const held = pendingEntry<V>(key)
  if (held) return held
  try {
    return await configured.get<V>(key)
  } catch {
    return null
  }
}

/** The entry's meta at `key` without reading its value, or null (as `readIndexEntry`). */
export async function readIndexMeta(
  key: DrawingIndexKey | null,
): Promise<DrawingIndexEntryMeta | null> {
  if (!key || !configured) return null
  const held = pending.get(keyText(key))
  if (held)
    return { ...key, complete: held.complete, writtenAt: held.writtenAt, usedAt: held.writtenAt }
  try {
    return await configured.meta(key)
  } catch {
    return null
  }
}

/**
 * Writes `value` at `key` (held until the batch closes while one is open); a failure is ignored
 * (the reading stands, uncached) and counted (`indexWriteFailures`).
 */
export async function writeIndexEntry(
  key: DrawingIndexKey | null,
  value: unknown,
  complete = true,
): Promise<void> {
  if (!key || !configured) return
  if (!writable(key)) {
    failed(1, new Error('An index entry keyed by a project view was refused.'))
    return
  }
  if (openBatches > 0) {
    pending.set(keyText(key), { key, value, complete, writtenAt: Date.now() })
    return
  }
  try {
    await configured.put(key, value, { complete })
  } catch (error) {
    failed(1, error)
  }
}

/**
 * One area reading of page `pageId` (`grids`, `levels`) through the store: the stored reading of
 * the same `variant` (`areaVariant`), else `compute`'s, added to the page's entry. A string from
 * `compute` is a refusal, returned and not stored.
 */
export async function areaReading<R>(
  document: PdfDocument,
  pageId: string,
  pass: 'grids' | 'levels',
  variant: string,
  compute: () => Promise<R | string>,
): Promise<R | string> {
  const key = indexKey(document, pageId, pass)
  const entry = await readIndexEntry<AreaEntry<R>>(key)
  const stored = entry?.value.variants?.[variant]
  if (stored !== undefined) return stored
  const value = await compute()
  if (typeof value === 'string' || !key) return value
  // Read again just before writing: the analysis job may have added areas meanwhile.
  const latest = await readIndexEntry<AreaEntry<R>>(key)
  await writeIndexEntry(
    key,
    { variants: withVariant(latest?.value.variants, variant, value) },
    latest?.meta.complete ?? false,
  )
  return value
}
