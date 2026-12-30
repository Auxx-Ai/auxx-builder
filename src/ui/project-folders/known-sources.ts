/**
 * The project's source records handed to its bound folders: the main process marks a folder's files
 * `recorded`, `changed` or `removed` only from what the renderer gives it (`setKnownSources`). So
 * while a project is open on desktop:
 *
 * - **Fed** (`feedKnownSources`): each bound folder gets its records' path, size and time when the
 *   project opens, and again whenever they change (after an intake, a record moved or restamped).
 *   What was sent is remembered per folder, so an unchanged list is not sent again (and the main
 *   process's `changed` that follows a feed does not start another).
 * - **Followed** (`followMovedSources`): a file the scanner found moved (`recorded` with
 *   `movedFrom`) takes its record along, one step of the project; the feed then sends the moved
 *   path.
 * - **Marked removed** (`markRemovedSources`): a file the scanner reports `removed` (missing from
 *   two complete scans) has `removedAt` set on its record, one step of the project; listed again,
 *   it is cleared. Sheets and revisions are never touched. A folder that is not reachable (PF10) is
 *   left alone: nothing is marked or cleared from it.
 *
 * `useKnownSourcesFeed(projectId, project)` runs all three for the project shown
 * (`shell-frame.tsx`), and first gives bindings without a folder hint one (`ensureFolderHints`).
 */
import { useEffect, useRef } from 'react'
import type { ProjectDocument } from '../../persistence/project-document'
import { reviseProjectDocument } from '../../persistence/project-document'
import {
  isSourceOf,
  knownSourceKeys,
  markRemovedSourceFiles,
  moveSourceFiles,
  type SourceFolderKey,
} from '../../persistence/project-sources'
import { sharedSetEditor } from '../../persistence/set-editor'
import { usePlatformLibrary, useProjectFolderHost } from '../../platform/platform-context'
import type { ProjectFolderHost } from '../../platform/project-folder-host'
import type { ProjectFolderStatus } from '../../platform/project-folders'
import { ensureFolderHints, type ProjectEdit } from './folder-hints'
import { folderKeyOf } from './new-in-folder'

/**
 * Sends each folder of `statuses` its keys from `project`, unless `sent` holds the same for it.
 * Updates `sent`; a folder no longer bound is forgotten.
 */
export async function feedKnownSources(
  host: Pick<ProjectFolderHost, 'setKnownSources'>,
  project: Pick<ProjectDocument, 'sourceFiles'>,
  statuses: readonly ProjectFolderStatus[],
  sent: Map<string, string>,
): Promise<number> {
  let fed = 0
  const bound = new Set(statuses.map((status) => status.binding.folderId))
  for (const folderId of [...sent.keys()]) if (!bound.has(folderId)) sent.delete(folderId)
  for (const status of statuses) {
    const keys = knownSourceKeys(project, folderKeyOf(status))
    const signature = JSON.stringify(keys)
    const { folderId } = status.binding
    if (sent.get(folderId) === signature) continue
    await host.setKnownSources(folderId, keys)
    sent.set(folderId, signature)
    fed++
  }
  return fed
}

/** The moves the scanner reported for records of `project`, by folder. */
export async function movedSources(
  host: Pick<ProjectFolderHost, 'files'>,
  projectId: string,
  project: Pick<ProjectDocument, 'sourceFiles'>,
  statuses: readonly ProjectFolderStatus[],
): Promise<{ key: SourceFolderKey; moves: { from: string; to: string }[] }[]> {
  const records = project.sourceFiles ?? []
  if (!records.length) return []
  const files = (await host.files(projectId, ['recorded'])).filter((file) => file.movedFrom)
  const found: { key: SourceFolderKey; moves: { from: string; to: string }[] }[] = []
  for (const status of statuses) {
    const key = folderKeyOf(status)
    const mine = records.filter((record) => isSourceOf(record, key))
    const moves = files
      .filter(
        (file) =>
          file.folderId === key.folderId &&
          mine.some((record) => record.relativePath === file.movedFrom) &&
          !mine.some((record) => record.relativePath === file.relativePath),
      )
      .map((file) => ({ from: file.movedFrom!, to: file.relativePath }))
    if (moves.length) found.push({ key, moves })
  }
  return found
}

/**
 * PF9: moves the records of files the scanner found moved, as one step of the project (`edit`).
 * Resolves to whether any record moved.
 */
export async function followMovedSources(
  host: Pick<ProjectFolderHost, 'files'>,
  projectId: string,
  project: Pick<ProjectDocument, 'sourceFiles'>,
  statuses: readonly ProjectFolderStatus[],
  edit: (
    label: string,
    change: (current: ProjectDocument) => ProjectDocument,
  ) => Promise<{ ok: boolean }>,
): Promise<boolean> {
  const found = await movedSources(host, projectId, project, statuses)
  if (!found.length) return false
  let moved = 0
  const done = await edit('Follow moved files', (current) => {
    let count = 0
    const next = reviseProjectDocument(current, (draft) => {
      for (const { key, moves } of found) count += moveSourceFiles(draft, key, moves)
    })
    moved = count
    return count ? next : current
  })
  return done.ok && moved > 0
}

/** What a folder's scan says of its records' paths: gone (with since when) and listed. */
export interface RemovedSourcesFound {
  key: SourceFolderKey
  removed: { relativePath: string; at: string }[]
  present: string[]
}

/**
 * PF9: per reachable folder of `statuses` (PF10: a `not-reachable` one is skipped, and nothing is
 * asked of the host when none is reachable), the `removed` files whose record is not marked yet and
 * the listed files whose record is marked. Empty when nothing is to change.
 */
export async function removedSources(
  host: Pick<ProjectFolderHost, 'files'>,
  projectId: string,
  project: Pick<ProjectDocument, 'sourceFiles'>,
  statuses: readonly ProjectFolderStatus[],
): Promise<RemovedSourcesFound[]> {
  const records = project.sourceFiles ?? []
  const reachable = statuses.filter((status) => status.state !== 'not-reachable')
  if (!records.length || !reachable.length) return []
  const files = await host.files(projectId)
  const found: RemovedSourcesFound[] = []
  for (const status of reachable) {
    const key = folderKeyOf(status)
    const mine = records.filter((record) => isSourceOf(record, key))
    const listed = files.filter((file) => file.folderId === key.folderId)
    const removed = listed
      .filter(
        (file) =>
          file.state === 'removed' &&
          mine.some((record) => record.relativePath === file.relativePath && !record.removedAt),
      )
      .map((file) => ({ relativePath: file.relativePath, at: removedTime(file.firstSeenAt) }))
    const present = listed
      .filter(
        (file) =>
          file.state !== 'removed' &&
          mine.some((record) => record.relativePath === file.relativePath && record.removedAt),
      )
      .map((file) => file.relativePath)
    if (removed.length || present.length) found.push({ key, removed, present })
  }
  return found
}

/** When a file was found gone: the scanner's first miss, else now. */
const removedTime = (since: number): string =>
  new Date(Number.isFinite(since) && since > 0 ? since : Date.now()).toISOString()

/**
 * PF9: marks the records of files the scanner found removed (`removedAt`) and clears it on files
 * back in their folder, as one step of the project (`edit`). Never removes a record, a sheet or a
 * revision. Resolves to whether any record changed.
 */
export async function markRemovedSources(
  host: Pick<ProjectFolderHost, 'files'>,
  projectId: string,
  project: Pick<ProjectDocument, 'sourceFiles'>,
  statuses: readonly ProjectFolderStatus[],
  edit: (
    label: string,
    change: (current: ProjectDocument) => ProjectDocument,
  ) => Promise<{ ok: boolean }>,
): Promise<boolean> {
  const found = await removedSources(host, projectId, project, statuses)
  if (!found.length) return false
  let changed = 0
  const done = await edit('Note files no longer in folder', (current) => {
    let count = 0
    const next = reviseProjectDocument(current, (draft) => {
      for (const { key, removed, present } of found)
        count += markRemovedSourceFiles(draft, key, { removed, present })
    })
    changed = count
    return count ? next : current
  })
  return done.ok && changed > 0
}

/**
 * Feeds and follows the source records of project `projectId` while it is shown (see the file
 * comment): when it opens, when `project` changes and on every `onChanged` of its folders. Nothing
 * on the web or without a project.
 */
export function useKnownSourcesFeed(projectId: string | null, project: ProjectDocument | null) {
  const host = useProjectFolderHost()
  const library = usePlatformLibrary()
  const latest = useRef(project)
  latest.current = project
  const kick = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!host || !projectId || !library) return
    let live = true
    const sent = new Map<string, string>()
    let running: Promise<void> = Promise.resolve()
    let again = false
    const sync = async () => {
      const current = latest.current
      if (!live || !current || current.documentId !== projectId) return
      const statuses = await host.list(projectId)
      if (!live || !statuses.length) return
      const edit: ProjectEdit = (label, change) =>
        sharedSetEditor(library).edit(projectId, label, change, { quiet: true })
      // PF2: bindings without a folder hint get one (their `onChanged` syncs again).
      await ensureFolderHints(host, statuses, edit)
      await feedKnownSources(host, current, statuses, sent)
      await followMovedSources(host, projectId, current, statuses, edit)
      // A moved file's old path is never `removed` (the scanner pairs them), so the order is safe.
      await markRemovedSources(host, projectId, current, statuses, edit)
    }
    // One at a time; a request while one runs runs once more after it.
    const request = () => {
      if (again) return
      again = true
      running = running.then(async () => {
        again = false
        await sync().catch(() => {
          /* tried again on the next change */
        })
      })
    }
    kick.current = request
    request()
    const stop = host.onChanged((changed) => {
      if (changed === projectId) request()
    })
    return () => {
      live = false
      kick.current = null
      stop()
    }
  }, [host, projectId, library])
  // The project changed (an intake, a record moved): its keys again.
  const revision = project?.documentId === projectId ? project?.revisionId : undefined
  useEffect(() => {
    if (revision) kick.current?.()
  }, [revision])
}
