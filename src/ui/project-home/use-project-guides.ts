/**
 * What Home's Takeoff guides card and the project's view of a guide read: the library's guides, the
 * person's refusal on the project, the project's edit as one step of its history, and the request
 * that opens the view (drawn once by the shell, `ProjectGuideDialogHost`, so Home and the PDF app's
 * Guide adjustments open the same one).
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { GuideDocument } from '../../guides'
import { sharedSetEditor } from '../../persistence/set-editor'
import type { LibraryStore } from '../../platform/platform'
import { useCloudDocumentsHost } from '../../platform/platform-context'
import { toast } from '../components/sonner'
import type { ProjectEdit } from './parts'
import { projectGuidesRefusal, workspaceGuides } from './project-guides'

// --- Opening the view ------------------------------------------------------------------------------

type GuideViewRequest =
  | { open: false }
  | { open: true; projectId: string; guideId: string; entryId?: string; serial: number }

let request: GuideViewRequest = { open: false }
let serial = 0
let hosts = 0
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The request the host shows (`useSyncExternalStore`). */
export const useProjectGuideRequest = (): GuideViewRequest =>
  useSyncExternalStore(
    subscribe,
    () => request,
    () => request,
  )

/** Opens guide `guideId` as project `projectId` sees it (PG14), on entry `entryId` when given. */
export function openProjectGuide(projectId: string, guideId: string, entryId?: string): void {
  request = { open: true, projectId, guideId, ...(entryId && { entryId }), serial: ++serial }
  notify()
}

export function closeProjectGuide(): void {
  if (!request.open) return
  request = { open: false }
  notify()
}

/** The host counts itself while mounted; returns the release. */
export function registerProjectGuideHost(): () => void {
  hosts++
  notify()
  return () => {
    hosts--
    notify()
  }
}

/** Whether a shell draws the view here (the embed and tests have none). */
export const useProjectGuideViewAvailable = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => hosts > 0,
    () => false,
  )

// --- Reading -------------------------------------------------------------------------------------

/** The library's guides outside Trash, read again on every library change; [] while read. */
export function useLibraryGuides(
  library: Pick<LibraryStore, 'readGuides' | 'subscribe'> | null,
): readonly GuideDocument[] {
  const [guides, setGuides] = useState<readonly GuideDocument[]>([])
  useEffect(() => {
    if (!library) return
    let live = true
    const read = () =>
      void library
        .readGuides()
        .catch(() => [])
        .then((found) => {
          if (live) setGuides(found)
        })
    read()
    const unsubscribe = library.subscribe(read)
    return () => {
      live = false
      unsubscribe()
    }
  }, [library])
  return guides
}

/**
 * The project's guides and what the person may do with them: the library's guides (`all`, to
 * name the listed ones), those of the project's workspace (`offered`, Add guide…'s), and why the
 * person cannot change them (`readOnly`, PG6), following the project's cloud status.
 */
export function useProjectGuides(
  library: Pick<LibraryStore, 'readGuides' | 'subscribe'> | null,
  projectId: string,
): { all: readonly GuideDocument[]; offered: readonly GuideDocument[]; readOnly: string | null } {
  const all = useLibraryGuides(library)
  const cloud = useCloudDocumentsHost()
  const subscribeCloud = useCallback(
    (listener: () => void) => (cloud ? cloud.subscribe(listener) : () => {}),
    [cloud],
  )
  // A string snapshot (organization and refusal), so an unchanged status does not render again.
  const snapshot = () => {
    const status = cloud?.status(projectId) ?? null
    return `${status?.orgId ?? ''}\n${projectGuidesRefusal(status) ?? ''}`
  }
  const key = useSyncExternalStore(subscribeCloud, snapshot, snapshot)
  const [org, refusal] = key.split('\n') as [string, string]
  const offered = useMemo(
    () => workspaceGuides(all, org || null, (id) => cloud?.status(id)?.orgId ?? null),
    [all, org, cloud],
  )
  return { all, offered, readOnly: refusal || null }
}

/** Each change one step of project `projectId`'s history (the tab's shared project editor). */
export function useProjectEdit(
  library: Parameters<typeof sharedSetEditor>[0],
  projectId: string,
): ProjectEdit {
  return useCallback<ProjectEdit>(
    (label, change) =>
      void sharedSetEditor(library)
        .edit(projectId, label, change)
        .then(
          (done) => {
            if (!done.ok) toast.error(done.reason)
          },
          (error: unknown) =>
            toast.error(
              error instanceof Error && error.message
                ? error.message
                : 'The project could not be saved.',
            ),
        ),
    [library, projectId],
  )
}
