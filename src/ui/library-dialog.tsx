/**
 * The library dialog of the Estimator (`ES-1`) and of the shell on a project page (the app
 * switcher's Design Library…): the shared library dialog listing every kind, so a document opens in
 * its app (`onOpen` routes it out; a template opens nowhere and its row checks it). The list is
 * read from the platform's library while the dialog is open and again after every action; rename,
 * Trash, restore and permanent deletion are the library's kind-neutral methods with the stored
 * revision. A PDF or design joins a set with Add to set…. Its code (`library-dialog-body.tsx`) is
 * fetched when it first opens, so the pages with a library button show without it.
 */
import type { DocumentKind } from '../persistence/library-entry'
import { deferredDialog } from '../shell/ui/deferred-dialog'
import type { LibraryPlace } from './library-places'

export interface LibraryDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  /** The view shown when the dialog opens (default Projects). */
  initialView?: LibraryPlace
  /** The open document (its row reads Current). */
  activeId?: string
  /** Opens a document of any kind; false keeps the dialog open. */
  onOpen(kind: DocumentKind, id: string): Promise<boolean>
  /** New › Estimate or Cost book; `from`: the place the library showed. */
  onNew(kind: 'estimate' | 'cost-book', from: LibraryPlace): void
  /** Import: the Estimator's Import dialog; absent: no button. */
  onImport?(): void
  /** New › Cost book from company data (the Import dialog for a new book). */
  onCompanyData?(): void
  /** A document was renamed, moved to Trash or restored here (the app reads it again). */
  onChanged?(id: string): void
  /** New › Design and PDF (the other apps' New dialogs); absent: New › Design does nothing. */
  onNewDesign?(): void
  onNewPdf?(): void
}

export const LibraryDialog = deferredDialog<LibraryDialogProps>(() =>
  import('./library-dialog-body').then((module) => module.LibraryDialog),
)
