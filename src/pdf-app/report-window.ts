/**
 * Reports what this window shows to the main process: its project, its open documents and their
 * files, the recent projects for the native menus, and whether windows reopen at the next launch.
 */
import {
  activeWindowDocument,
  subscribeWindowDocuments,
  windowDocuments,
} from '../app-windows/window-documents'
import { reportRecentProjects, reportWindowState } from '../platform/desktop/window-state'
import type { Platform } from '../platform/platform'
import { activeWorkspace, subscribeActiveWorkspace } from '../shell/active-workspace'
import { recentSets, subscribeDocumentSets } from '../shell/document-set-rule'
import { libraryEntriesStore } from '../shell/library-store'
import { preferenceStore } from '../shell/preferences/store'
import { shownProject, subscribeShownProject } from '../shell/shown-project'

export function reportWindow({ documentWindows: host, documentFiles, library }: Platform): void {
  if (!host) return
  const store = preferenceStore()
  let reported: boolean | null = null
  const reportRestore = () => {
    const on = store.get('startup.openLast')
    if (on === reported) return
    reported = on
    host.setRestoreAtStartup?.(on)
  }
  store.subscribe(reportRestore)
  reportRestore()
  reportWindowState(host, {
    projectId: { get: shownProject, subscribe: subscribeShownProject },
    workspaceId: { get: activeWorkspace, subscribe: subscribeActiveWorkspace },
    documents: { get: windowDocuments, subscribe: subscribeWindowDocuments },
    activeDocumentId: activeWindowDocument,
    files: {
      pathOf: (id) => {
        try {
          return documentFiles?.status(id).file?.path ?? null
        } catch {
          return null
        }
      },
      subscribe: (listener) => documentFiles?.subscribe(listener) ?? (() => {}),
    },
  })
  const listing = libraryEntriesStore(library)
  reportRecentProjects(host, {
    recentIds: { get: recentSets, subscribe: subscribeDocumentSets },
    entries: { get: () => listing.entries(), subscribe: (listener) => listing.subscribe(listener) },
  })
}
