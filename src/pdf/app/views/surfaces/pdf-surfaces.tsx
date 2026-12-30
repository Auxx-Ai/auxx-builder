/**
 * The `surfaces` slot of the PDF app's frame: its dialogs, in groups. Each group reads its dialog
 * requests from the root's store (`useDialogRequest`) and what the root publishes on the results
 * board (the active tab, its document and store, the units, the features' results), so the root
 * passes only what is neither: its own state and helpers, once.
 *
 * The groups render in the root's former DOM order, which interleaves them: settings, document
 * (the first file dialogs), project, page, takeoff, markup, file (New PDF, Export).
 */
import {
  PdfDocumentDialogs,
  type PdfDocumentDialogsProps,
  PdfFileDialogs,
  type PdfFileDialogsProps,
} from './file-dialogs'
import { PdfMarkupDialogs, type PdfMarkupDialogsProps } from './markup-dialogs'
import { PdfPageSurfaces, type PdfPageSurfacesProps } from './page-surfaces'
import { PdfProjectDialogs, type PdfProjectDialogsProps } from './project-dialogs'
import { PdfSettingsDialogs, type PdfSettingsDialogsProps } from './settings-dialogs'
import { PdfTakeoffDialogs, type PdfTakeoffDialogsProps } from './takeoff-dialogs'

export type PdfSurfacesProps = PdfSettingsDialogsProps &
  PdfDocumentDialogsProps &
  PdfProjectDialogsProps &
  PdfPageSurfacesProps &
  PdfTakeoffDialogsProps &
  PdfMarkupDialogsProps &
  PdfFileDialogsProps

export function PdfSurfaces(props: PdfSurfacesProps) {
  return (
    <>
      <PdfSettingsDialogs {...props} />
      <PdfDocumentDialogs {...props} />
      <PdfProjectDialogs {...props} />
      <PdfPageSurfaces {...props} />
      <PdfTakeoffDialogs {...props} />
      <PdfMarkupDialogs {...props} />
      <PdfFileDialogs {...props} />
    </>
  )
}
