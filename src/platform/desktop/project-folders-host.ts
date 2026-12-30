/**
 * The desktop platform's project folders: the bridge's `projectFolders` group as
 * `Platform.projectFolders`. Every call goes straight to the main process; `onChanged` keeps one
 * bridge subscription while any listener is attached, so a page with many rows (and `PF-3`'s New in
 * folder) costs one IPC listener.
 */
import type { ProjectFolderHost } from '../project-folder-host'
import type { AuxxDesktopProjectFolders } from './bridge-types'

export function desktopProjectFolders(bridge: AuxxDesktopProjectFolders): ProjectFolderHost {
  const listeners = new Set<(projectId: string) => void>()
  let unsubscribe: (() => void) | null = null
  return {
    bind: (projectId, options) => bridge.bind(projectId, options),
    setExisting: (folderId, choice) => bridge.setExisting(folderId, choice),
    update: (folderId, change) => bridge.update(folderId, change),
    unbind: (folderId) => bridge.unbind(folderId),
    list: (projectId) => bridge.list(projectId),
    files: (projectId, states) => bridge.files(projectId, states),
    scanNow: (folderId) => bridge.scanNow(folderId),
    ignore: (folderId, paths, ignored) => bridge.ignore(folderId, paths, ignored),
    setKnownSources: (folderId, keys) => bridge.setKnownSources(folderId, keys),
    read: (folderId, relativePath) => bridge.read(folderId, relativePath),
    connect: (folderId) => bridge.connect(folderId),
    reveal: (folderId, relativePath) => bridge.reveal(folderId, relativePath),
    resolveHint: (place, options) => bridge.resolveHint(place, options),
    onChanged(listener) {
      listeners.add(listener)
      unsubscribe ??= bridge.onChanged((projectId) => {
        for (const each of [...listeners]) each(projectId)
      })
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && unsubscribe) {
          unsubscribe()
          unsubscribe = null
        }
      }
    },
  }
}
