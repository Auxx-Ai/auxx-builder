/**
 * The push toward a template: the first takeoff action in a project with no template opens the
 * picker, once per project in this browser, and the action goes on when it closes, whichever way. A
 * person may stay template-free (WB39), so nothing is refused. Only a takeoff action calls this:
 * markups, sheets and loose PDFs (no project) never do.
 */
import { useCallback, useMemo } from 'react'
import { sharedSetEditor } from '../../persistence/set-editor'
import { usePlatformLibrary } from '../../platform/platform-context'
import { requestTakeoffSetUp } from '../../shell/takeoff-setup-request'

const KEY = 'auxx:takeoff:template-asked'

interface GateDeps {
  /** Whether project `projectId` was asked already. */
  asked(projectId: string): boolean
  remember(projectId: string): void
  /** Whether the project holds a template; a project that cannot be read counts as having one. */
  hasTemplate(projectId: string): Promise<boolean>
  /** Opens the picker; false where nothing can, and `onClosed` is not called. */
  ask(projectId: string, onClosed: () => void): boolean
}

/** Runs `proceed` at once, or after the picker the first time. */
export function createFirstTakeoffGate(deps: GateDeps) {
  return function gate(projectId: string | null, proceed: () => void): void {
    if (!projectId || deps.asked(projectId)) {
      proceed()
      return
    }
    deps.remember(projectId)
    void deps.hasTemplate(projectId).then((held) => {
      if (held || !deps.ask(projectId, proceed)) proceed()
    })
  }
}

const readAsked = (): readonly string[] => {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(held) ? held : []
  } catch {
    return []
  }
}

/** The gate for the project shown; null outside one. */
export function useFirstTakeoffGate(projectId: string | null) {
  const library = usePlatformLibrary()
  const gate = useMemo(
    () =>
      createFirstTakeoffGate({
        asked: (id) => readAsked().includes(id),
        remember(id) {
          try {
            localStorage.setItem(KEY, JSON.stringify([...readAsked(), id]))
          } catch {
            // Storage refused: the push may come once more.
          }
        },
        hasTemplate: async (id) => {
          if (!library) return true
          const project = await sharedSetEditor(library)
            .read(id)
            .catch(() => null)
          return !project || !!project.takeoffTemplates?.length
        },
        ask: (id, onClosed) => requestTakeoffSetUp({ projectId: id, prompt: true, onClosed }),
      }),
    [library],
  )
  return useCallback((proceed: () => void) => gate(projectId, proceed), [gate, projectId])
}
