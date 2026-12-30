/**
 * The location chip's Make local copy and, on desktop, Show in Finder / Explorer for a project on
 * this device (L8), as `ProjectLocationActions` for the actions provider
 * (`project-location-actions.tsx`). Make local copy runs `makeLocalCopyOfProject` with a toast that
 * follows it and offers Open when it is done.
 */
import { type ReactNode, useCallback, useContext } from 'react'
import {
  useDocumentFiles,
  usePlatformLibrary,
  usePlatformSheets,
} from '../platform/platform-context'
import { useCloudDocuments } from './cloud-document'
import { toast } from './components/sonner'
import { localCopyNotes, makeLocalCopyOfProject } from './project-local-copy'
import { ProjectLocationActionsContext } from './project-location-actions'
import type { ProjectLocationActions } from './project-location-chip'

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** Whether library document `id` has a file on this computer (desktop). */
function hasFile(files: { status(id: string): { file: unknown } }, id: string): boolean {
  try {
    return !!files.status(id).file
  } catch {
    return false
  }
}

/**
 * Make local copy and Show in folder for project `projectId`; `onOpen` opens a project (the new
 * copy, from the toast). Each is absent where it cannot run (no cloud, not desktop).
 */
export function useProjectLocalCopyActions(
  onOpen?: (projectId: string) => void,
): (projectId: string) => Pick<ProjectLocationActions, 'onMakeLocalCopy' | 'onShowInFolder'> {
  const host = useCloudDocuments()
  const library = usePlatformLibrary()
  const files = useDocumentFiles()
  const sheets = usePlatformSheets()
  return useCallback(
    (projectId: string) => {
      const actions: Pick<ProjectLocationActions, 'onMakeLocalCopy' | 'onShowInFolder'> = {}
      if (host && library)
        actions.onMakeLocalCopy = () => {
          const toastId = toast.loading('Copying the project to this device…')
          void makeLocalCopyOfProject(host, library, projectId, {
            ...(sheets ? { sheets } : {}),
            onProgress: (done, total) =>
              total > 0 &&
              toast.loading(`Copying the project to this device… ${done} of ${total}`, {
                id: toastId,
              }),
          }).then(
            (copy) => {
              const left = copy.failed.length
              const message = `“${copy.name}” is on this device.`
              const notes = localCopyNotes(copy)
              const options = {
                id: toastId,
                ...(notes && { description: notes }),
                ...(onOpen && {
                  action: { label: 'Open', onClick: () => onOpen(copy.projectId) },
                }),
              }
              if (left > 0 || copy.filesLeftOut.length > 0) toast.warning(message, options)
              else toast.success(message, options)
            },
            (error: unknown) =>
              toast.error(messageOf(error, 'The project could not be copied.'), { id: toastId }),
          )
        }
      if (files && hasFile(files, projectId))
        actions.onShowInFolder = () => void files.reveal(projectId)
      return actions
    },
    [host, library, files, onOpen, sheets],
  )
}

/**
 * Supplies Make local copy and Show in folder to the location chips below it, merged over an outer
 * provider (`ProjectLocationActionsContext`); `onOpenProject` opens the copy from the toast.
 */
export function ProjectLocalCopyProvider({
  children,
  onOpenProject,
}: {
  children: ReactNode
  onOpenProject?: (projectId: string) => void
}) {
  const parent = useContext(ProjectLocationActionsContext)
  const own = useProjectLocalCopyActions(onOpenProject)
  const actions = useCallback(
    (projectId: string) => ({ ...parent?.(projectId), ...own(projectId) }),
    [parent, own],
  )
  return (
    <ProjectLocationActionsContext.Provider value={actions}>
      {children}
    </ProjectLocationActionsContext.Provider>
  )
}
