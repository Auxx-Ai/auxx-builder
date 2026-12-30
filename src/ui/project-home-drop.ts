/**
 * Files dropped on Project home: PDFs as drawings, images to the project's files, and the kinds the
 * full app adds (`extra-drops.ts`): Revit projects and AutoCAD drawings, asking at the drop point.
 */
import type { ReactNode } from 'react'
import type { DragGuess } from '../shell/file-drop/rules'
import { extraFileDrops } from '../shell/ui/file-drop/extra-drops'
import type { FileDropTarget } from '../shell/ui/file-drop/targets'

/** The label of a drag over Project home of the project named `name`. */
const projectHomeDragLabel = (guess: DragGuess, name: string): string =>
  guess.length && guess.every((item) => item === 'pdf')
    ? 'Add as drawings'
    : guess.length && guess.every((item) => item === 'image')
      ? 'Add to the project’s files'
      : (extraFileDrops()?.project.label(guess) ?? `Add to ${name}`)

/** Project home as a drop target: PDFs and images go to `drop`, the extra kinds where they say. */
export function projectHomeDropTarget(options: {
  projectId: string
  name: string
  /** Draws an extra kind's menu in the page; null closes it. */
  showMenu: (menu: ReactNode | null) => void
  drop: (files: File[]) => void
}): FileDropTarget {
  const { projectId, name, showMenu, drop } = options
  const extra = extraFileDrops()?.project
  return {
    accepts: ['pdf', 'image', ...(extra?.kinds ?? [])],
    label: (guess) => projectHomeDragLabel(guess, name),
    onDrop: (files, at) => {
      const rest = extra ? extra.drop(files, at, { projectId, showMenu }) : files
      if (rest.length) drop(rest)
    },
  }
}
