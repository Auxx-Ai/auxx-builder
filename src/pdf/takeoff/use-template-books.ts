/**
 * The takeoff templates of project `projectId`, each with its cost book's name, for Takeoff › Set
 * up: read through the workbook's port, and again after each step on the project (Apply template,
 * Add a template). Undefined outside a project, so the menu offers no Set up there.
 */
import { useEffect, useState } from 'react'
import { sharedSetEditor } from '../../persistence/set-editor'
import { usePlatform } from '../../platform/platform-context'
import { takeoffPorts } from '../../takeoff/contract/ports'
import { isWorkbookPorts } from '../../takeoff/workbook-ports'

export interface TemplateBook {
  bookId: string
  bookName: string
}

const NONE: readonly TemplateBook[] = []

export function useTemplateBooks(projectId: string | null): readonly TemplateBook[] | undefined {
  const { library } = usePlatform()
  const [held, setHeld] = useState<{ projectId: string; books: readonly TemplateBook[] } | null>(
    null,
  )
  const [steps, setSteps] = useState(0)
  useEffect(() => {
    if (!projectId || !library) return
    return sharedSetEditor(library).subscribe((id) => {
      if (id === projectId) setSteps((count) => count + 1)
    })
  }, [library, projectId])
  useEffect(() => {
    if (!projectId) return
    let current = true
    void takeoffPorts().then(async (ports) => {
      if (!isWorkbookPorts(ports)) return
      const templates = await ports.reader.workbook?.templates(projectId).catch(() => NONE)
      if (current)
        setHeld({
          projectId,
          books: (templates ?? NONE).map(({ bookId, bookName }) => ({ bookId, bookName })),
        })
    })
    return () => {
      current = false
    }
  }, [projectId, steps])
  if (!projectId) return undefined
  return held?.projectId === projectId ? held.books : NONE
}
