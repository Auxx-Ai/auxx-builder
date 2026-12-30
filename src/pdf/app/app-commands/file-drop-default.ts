/**
 * The PDF app's drop target for files dropped outside every other one, out of `pdf-app.tsx`.
 */
import { openDroppedByPath } from '../../../platform/dropped-files'
import type { Platform } from '../../../platform/platform'
import { fileDropKind, openLabel } from '../../../shell/file-drop/rules'
import { extraFileDrops } from '../../../shell/ui/file-drop/extra-drops'
import type { FileDropTarget } from '../../../shell/ui/file-drop/targets'
import { requestPdfOpen } from '../../../ui/pdf-open/pdf-open'
import type { TakeoffImportRequest } from '../takeoff-import-dialog'

export interface FileDropDefaultDeps {
  documentFiles: Platform['documentFiles']
  openTakeoffImport: (request: TakeoffImportRequest) => void
  openFiles: (files: readonly File[]) => void
}

/**
 * The app's default for files dropped outside every drop target: PDFs and `.auxx` files open (on
 * desktop from their paths: a PDF stays linked to its file), images open as one new PDF, and the
 * kinds the full app adds (`extra-drops.ts`: Revit files and AutoCAD drawings) ask at the drop
 * point.
 */
export function createFileDropDefault(deps: FileDropDefaultDeps): FileDropTarget {
  const { documentFiles, openTakeoffImport, openFiles } = deps
  const extra = extraFileDrops()?.app
  return {
    accepts: ['auxx', 'pdf', 'image', 'takeoff', ...(extra?.kinds ?? [])],
    label: (guess) =>
      guess.length > 0 && guess.every((item) => item === 'pdf')
        ? 'Drop for options'
        : (extra?.label(guess) ?? openLabel(guess)),
    onDrop: (all, at) => {
      const dropped = extra ? extra.drop(all, at) : all
      // A takeoff project opens the Import takeoff dialog.
      const takeoff = dropped.filter((file) => fileDropKind(file) === 'takeoff')
      if (takeoff.length) openTakeoffImport({ files: takeoff })
      const images = dropped.filter((file) => fileDropKind(file) === 'image')
      const pdfs = dropped.filter((file) => fileDropKind(file) === 'pdf')
      const documents = dropped.filter(
        (file) => !images.includes(file) && !takeoff.includes(file) && !pdfs.includes(file),
      )
      if (images.length) openFiles(images)
      if (pdfs.length)
        requestPdfOpen({
          files: pdfs,
          at: { x: at.clientX, y: at.clientY },
          place: 'outside-project',
          onOpenPdf: (chosen) => {
            void openDroppedByPath(documentFiles, chosen).then((left) => {
              if (left.length) openFiles(left)
            })
          },
        })
      if (documents.length)
        void openDroppedByPath(documentFiles, documents).then((left) => {
          if (left.length) openFiles(left)
        })
    },
  }
}
