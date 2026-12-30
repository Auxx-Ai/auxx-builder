/**
 * Clear downloaded sheets: frees a workspace project's sheet files on this device and nothing else.
 * The storage (`clearDownloadedSheets`, the synced one) keeps what has not reached the cloud; this
 * file works out what else must stay, from what the release scan reads (`asset-release.ts`):
 *
 * - a file a document or another project on this device names, Trash included, or this project's own
 *   Home files; on the web they share the asset store with the sheet files;
 * - a file stored records name, of any project, and one an intake still running names;
 * - a file of a sheet open in a tab, in any window (`openSheetFiles`).
 *
 * Only the files the project's register names are candidates, so a file the records name (a stamp,
 * an image) is never one. The preview for the button's size leaves out the stored records, which
 * would mean reading every sheet each time the page opens, and the cloud's listing: the result of the
 * clear itself says what was really freed. Clearing runs under the library's writer lock, as the
 * release scan does; the slow reads come before it.
 */
import { intakeJournalHolds, sheetRecordAssetIds, storedAssetIds } from './asset-release'
import { formatBytes } from './asset-store'
import type { LibraryRepository, StoredEntry } from './library-store'
import { registerAssetIds } from './project-register'
import type {
  ClearedSheets,
  ProjectSheetStorage,
  SheetFileKept,
  SheetFilesTally,
} from './project-sheet-storage'
import { openSheetFiles, type PresenceLocks } from './tab-presence'

type ClearStorage = ProjectSheetStorage
type LockQuery = Pick<PresenceLocks, 'query'> | null

const isProject = (entry: StoredEntry, projectId: string) =>
  entry.kind === 'project' && entry.document.documentId === projectId

/** What every other entry names, and this project's Home files: not its register's sheet files. */
function namedByEntries(entries: readonly StoredEntry[], projectId: string): Set<string> {
  const named = new Set<string>()
  for (const entry of entries) {
    if (entry.kind === 'project' && isProject(entry, projectId)) {
      for (const file of entry.document.files ?? []) if (file.assetId) named.add(file.assetId)
    } else for (const id of storedAssetIds(entry)) named.add(id)
  }
  return named
}

const registerOf = (entries: readonly StoredEntry[], projectId: string): string[] => {
  const entry = entries.find((candidate) => isProject(candidate, projectId))
  return entry?.kind === 'project' ? registerAssetIds(entry.document.sheets) : []
}

/**
 * What clearing would free, for the button (read when the page opens); null when there is nothing to
 * ask (no synced storage, no link), in which case there is no button.
 */
export async function previewDownloadedSheets(
  library: Pick<LibraryRepository, 'readLibrary'>,
  storage: ClearStorage,
  projectId: string,
  locks?: LockQuery,
): Promise<ClearedSheets | null> {
  if (!storage.clearDownloadedSheets) return null
  const local = storage.local ?? storage
  const entries = Object.values((await library.readLibrary()).documents)
  const [journaled, open] = await Promise.all([
    intakeJournalHolds(local),
    openSheetFiles(projectId, locks),
  ])
  return storage.clearDownloadedSheets(
    projectId,
    registerOf(entries, projectId),
    { named: new Set([...namedByEntries(entries, projectId), ...journaled.assets]), open },
    { preview: true },
  )
}

/**
 * Clears the project's downloaded sheets; what was freed and kept. Null: no synced storage or no
 * link. Anything it cannot read (the library, the stored records, the journal, who has what open)
 * rejects with nothing deleted.
 */
export async function clearDownloadedSheets(
  library: Pick<LibraryRepository, 'withStoredDocuments'>,
  storage: ClearStorage,
  projectId: string,
  locks?: LockQuery,
): Promise<ClearedSheets | null> {
  if (!storage.clearDownloadedSheets) return null
  const local = storage.local ?? storage
  const inCloud = (await storage.sheetFilesInCloud?.(projectId)) ?? null
  const records = await sheetRecordAssetIds(local)
  const journaled = await intakeJournalHolds(local)
  return library.withStoredDocuments(async (entries) =>
    storage.clearDownloadedSheets!(projectId, registerOf(entries, projectId), {
      named: new Set([...namedByEntries(entries, projectId), ...records, ...journaled.assets]),
      open: await openSheetFiles(projectId, locks),
      inCloud,
    }),
  )
}

const REASONS: readonly [SheetFileKept, string][] = [
  ['not-uploaded', 'not uploaded yet'],
  ['open', 'open in a tab'],
  ['named', 'used by another document'],
]

const filesLabel = (files: number) =>
  `${files.toLocaleString('en-US')} file${files === 1 ? '' : 's'}`

/** "Kept 30 MB: 3 files not uploaded yet, 1 file open in a tab."; null when nothing was kept. */
export function keptSheetsMessage({ kept }: ClearedSheets): string | null {
  const reasons = REASONS.flatMap(([reason, label]) =>
    kept[reason].files ? [`${filesLabel(kept[reason].files)} ${label}`] : [],
  )
  if (!reasons.length) return null
  const bytes = Object.values(kept).reduce((sum, tally: SheetFilesTally) => sum + tally.bytes, 0)
  return `Kept ${formatBytes(bytes)}: ${reasons.join(', ')}.`
}

/** The result of a clear: how much was freed and how much kept, and why (PW16). */
export function clearedSheetsMessage(cleared: ClearedSheets): string {
  const freed = cleared.freed.files
    ? `Freed ${formatBytes(cleared.freed.bytes)}.`
    : 'Nothing was freed.'
  const kept = keptSheetsMessage(cleared)
  return kept ? `${freed} ${kept}` : freed
}
