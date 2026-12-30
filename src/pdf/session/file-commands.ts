/**
 * The PDF app's File commands (PDF-1 brief, P1-g): Open, Import, Export PDF, Rename, Close and
 * Move to Trash (no Export backup since pdf-as-file.md D6: the exported PDF carries the Auxx data;
 * Open and Import still read `.auxx` backups), written once over the session and a small host the app frame
 * supplies (file picker, download, notices, tabs). The app frame (`src/pdf/app`) turns each row
 * into an `ActionDefinition` of its File menu; nothing here renders.
 */
import { extensionOf } from '../../import/contract'
import { sourceExtensions } from '../../import/registry'
import { TAKEOFF_SOURCES } from '../../import/takeoff-sources'
import { AUXX_EXTENSION } from '../../persistence/auxx-format'
import type { FileHost } from '../../platform/platform'
import type { SheetStore } from '../store/types'
import { IMAGE_FILE_ACCEPT, looksLikeImageFile } from '../tools/image/image-type'
import { PDF_EXTENSION, type PdfOpenResult, type PdfSession } from './pdf-session'

/** What the app frame lends the File commands. */
export interface PdfFileCommandHost {
  session: PdfSession
  /** The document of the active tab, or null. */
  activeDocumentId: string | null
  /**
   * The active tab's sheet store, whose tab says what Close, Rename, Export PDF and Move to Trash
   * do (`SheetStore.tab`): a tab with no file of its own (a project's sheets) has no session
   * document. Absent or null: the session's document decides, as before.
   */
  activeStore?: (Pick<SheetStore, 'tab'> & Partial<Pick<SheetStore, 'viewOf'>>) | null
  /** The platform's file access (plan D6): pickers and saving. */
  files: Pick<FileHost, 'pickFiles' | 'saveFile'>
  notify(kind: 'success' | 'warning' | 'error', message: string): void
  /** Shows the opened document in a tab (a new one or the tab it is in). */
  showDocument(documentId: string): void
  /** Removes the document's tabs after the session closed it. */
  closeTabs(documentId: string): void
  /**
   * A picked, dropped or handed-over file opened as `documentId`: the desktop links the document to
   * the `.pdf` it opened, whatever source the document got (a saved PDF with earlier page versions
   * gets a source of its own). Absent: nothing to tell.
   */
  fileOpened?(file: File, documentId: string): void
  /**
   * Desktop: opens picked `.pdf` and `.auxx` files from their paths, as a double-click does, so a
   * PDF stays linked to its file; resolves to the files it could not (no path), which open by their
   * bytes. Absent: every file opens by its bytes.
   */
  openByPath?(files: readonly File[]): Promise<File[]>
  /** Asks for the new name (the app bar's inline field or a dialog); null when cancelled. */
  askName(current: string): Promise<string | null>
  /** Asks to close without saving; true closes and loses the unsaved changes. */
  confirmDiscard(message: string): Promise<boolean>
  /** An `.auxx` of a design was picked: the design app opens it (P1-j's hand-off). */
  openDesignBackup?(file: File): void
  /**
   * An `.auxx` of a template was picked or dropped: the app adds it to the library's templates.
   * Absent: refused with the reader's message.
   */
  importTemplate?(file: File): Promise<void>
  /**
   * Export PDF with markups (PDF-2 brief, decision 12): the app opens its export dialog (pages,
   * annotations or flattened, statuses and layers). Absent: Export PDF downloads the original
   * bytes.
   */
  openExportDialog?(): void
  /**
   * File › Import takeoff project… and a takeoff project picked in Import… or dropped: the app
   * opens its Import takeoff dialog with the files (none: the dialog asks for them). Absent: the
   * command is unavailable and the files are refused.
   */
  openTakeoffImport?(files: readonly File[]): void
  /** File › New PDF: the app opens its page size dialog. */
  openNewDialog(): void
  /**
   * Picked images open as one new PDF, a page each: the app asks for the page size and writes it.
   * Absent: an image is refused as any file that is no PDF.
   */
  openImages?(files: readonly File[]): void
  /**
   * Save as template… and Update template…: the app opens its template dialog. Absent: the commands
   * are unavailable.
   */
  openTemplateDialog?(mode: 'create' | 'update'): void
  /** File › Apply template…: the app opens its Apply dialog. */
  openApplyTemplate?(): void
  /**
   * Whether a PDF created now takes the default template for new PDFs (false). Absent: it does.
   */
  newPdfTemplate?(): boolean
}

export type PdfFileCommandId =
  | 'pdf.file.new'
  | 'pdf.file.open'
  | 'pdf.file.import'
  | 'pdf.file.import-takeoff'
  | 'pdf.file.export-pdf'
  | 'pdf.file.save-template'
  | 'pdf.file.update-template'
  | 'pdf.file.apply-template'
  | 'pdf.file.rename'
  | 'pdf.file.close'
  | 'pdf.file.trash'

/** What a File command's state reads. */
export type PdfFileCommandState = Pick<
  PdfFileCommandHost,
  'session' | 'activeDocumentId' | 'activeStore'
>

export interface PdfFileCommand {
  id: PdfFileCommandId
  label: string
  /** A separator precedes the item in the File menu. */
  separator?: boolean
  /** Why the command is unavailable now, or null when it runs. */
  disabledReason(host: PdfFileCommandState): string | null
  /** False: the active tab does not offer the command, which is hidden. Absent: offered. */
  shown?(host: PdfFileCommandState): boolean
  run(host: PdfFileCommandHost): Promise<void>
}

/** What File › Open takes: PDFs, and images, which open as a new PDF. */
export const PDF_OPEN_ACCEPT = `${PDF_EXTENSION},application/pdf,${IMAGE_FILE_ACCEPT}`
const isPdfOrBackup = (file: File) =>
  file.type === 'application/pdf' ||
  file.name.toLowerCase().endsWith(PDF_EXTENSION) ||
  file.name.toLowerCase().endsWith(AUXX_EXTENSION)
/** The extensions of takeoff projects (`TAKEOFF_SOURCES`: OST's `.mdb`). */
export const TAKEOFF_IMPORT_EXTENSIONS: readonly string[] = sourceExtensions(TAKEOFF_SOURCES)
export const TAKEOFF_IMPORT_ACCEPT = TAKEOFF_IMPORT_EXTENSIONS.join(',')
/** A takeoff program's project by its name (the import detects the content). */
export const isTakeoffProjectFile = (file: Pick<File, 'name'>): boolean =>
  TAKEOFF_IMPORT_EXTENSIONS.includes(extensionOf(file.name))
export const PDF_IMPORT_ACCEPT = `${PDF_EXTENSION},${AUXX_EXTENSION},application/pdf,${TAKEOFF_IMPORT_ACCEPT}`
/** What File › Open picks (and the welcome card's Open or import file): Open's and Import's files. */
export const PDF_OPEN_OR_IMPORT_ACCEPT = `${PDF_OPEN_ACCEPT},${AUXX_EXTENSION},${TAKEOFF_IMPORT_ACCEPT}`

const NO_DOCUMENT = 'Open a PDF first.'
/** The active tab's session document (none for a tab with no file of its own). */
const ownDocument = (host: PdfFileCommandState) =>
  host.activeDocumentId && host.activeStore?.tab.ownFile !== false
    ? host.session.get(host.activeDocumentId)
    : undefined
/** A tab is open: its store (a project's sheets too), else the session's document. */
const needsTab = (host: PdfFileCommandState) =>
  host.activeDocumentId && (host.activeStore || host.session.get(host.activeDocumentId))
    ? null
    : NO_DOCUMENT
const needsDocument = (host: PdfFileCommandState) => (ownDocument(host) ? null : NO_DOCUMENT)
/** The active tab's own PDF file is gone from this browser. */
const missingFile = (host: PdfFileCommandState) =>
  ownDocument(host)?.file === 'missing'
    ? 'The PDF file is not in this browser. Open the file again.'
    : null
/** Offered unless the active tab has no file of its own. */
const ownFileShown = (host: PdfFileCommandState) => host.activeStore?.tab.ownFile !== false

/** Shows the result of an open or import: the document in a tab and its notices. */
export async function showOpenResult(
  host: PdfFileCommandHost,
  file: File,
  result: PdfOpenResult,
): Promise<void> {
  if (result.status === 'opened') {
    host.fileOpened?.(file, result.documentId)
    host.showDocument(result.documentId)
    for (const notice of result.notices) host.notify('warning', notice.message)
  } else if (result.status === 'design-backup') {
    if (host.openDesignBackup) host.openDesignBackup(file)
    else host.notify('error', result.message)
  } else if (result.status === 'template' && host.importTemplate) await host.importTemplate(file)
  else host.notify('error', result.message)
}

/**
 * A picked or dropped file: a PDF opens, an `.auxx` imports. Used by Open, Import and a drop on
 * the PDF app.
 */
export async function openPickedFile(host: PdfFileCommandHost, file: File): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const create = { newPdfTemplate: host.newPdfTemplate?.() ?? true }
  await showOpenResult(host, file, await host.session.importFile(file.name, bytes, create))
}

/** PDFs and `.auxx` files opened from their paths where the host can; the rest. */
async function openByPath(host: PdfFileCommandHost, files: readonly File[]): Promise<File[]> {
  const byPath = host.openByPath ? files.filter(isPdfOrBackup) : []
  const left = byPath.length ? await host.openByPath!(byPath) : []
  return files.filter((file) => !byPath.includes(file) || left.includes(file))
}

export const PDF_FILE_COMMANDS: readonly PdfFileCommand[] = [
  {
    id: 'pdf.file.new',
    label: 'New PDF…',
    disabledReason: () => null,
    async run(host) {
      host.openNewDialog()
    },
  },
  {
    id: 'pdf.file.open',
    label: 'Open PDF…',
    disabledReason: () => null,
    async run(host) {
      const picked = await host.files.pickFiles(PDF_OPEN_OR_IMPORT_ACCEPT, true)
      // Takeoff projects go to their import dialog; images open together as one new PDF; every
      // other file (a PDF, an `.auxx`) opens as it did.
      const takeoff = picked.filter(isTakeoffProjectFile)
      if (takeoff.length) {
        if (host.openTakeoffImport) host.openTakeoffImport(takeoff)
        else
          for (const file of takeoff) host.notify('error', `${file.name} cannot be imported here.`)
      }
      const rest = picked.filter((file) => !takeoff.includes(file))
      const images = host.openImages
        ? rest.filter((file) => !isPdfOrBackup(file) && looksLikeImageFile(file))
        : []
      const documents = await openByPath(
        host,
        rest.filter((file) => !images.includes(file)),
      )
      for (const file of documents) await openPickedFile(host, file)
      if (images.length) host.openImages?.(images)
    },
  },
  {
    id: 'pdf.file.import',
    label: 'Import PDF or backup…',
    disabledReason: () => null,
    async run(host) {
      const [file] = await host.files.pickFiles(PDF_IMPORT_ACCEPT)
      if (!file) return
      if (isTakeoffProjectFile(file)) {
        if (host.openTakeoffImport) host.openTakeoffImport([file])
        else host.notify('error', `${file.name} cannot be imported here.`)
        return
      }
      for (const left of await openByPath(host, [file])) await openPickedFile(host, left)
    },
  },
  {
    id: 'pdf.file.import-takeoff',
    label: 'Import takeoff project…',
    disabledReason: () => null,
    async run(host) {
      host.openTakeoffImport?.([])
    },
  },
  {
    id: 'pdf.file.export-pdf',
    label: 'Export PDF…',
    separator: true,
    // Every tab exports through its store (a project's Sheets tab its sheets), so the file is asked
    // for only where the tab is one.
    disabledReason: (host) => needsTab(host) ?? missingFile(host),
    async run(host) {
      const id = host.activeDocumentId
      if (!id) return
      if (host.openExportDialog) return host.openExportDialog()
      if (!ownDocument(host)) return
      const result = await host.session.exportPdf(id)
      if (result.status === 'ok') {
        if (!(await host.files.saveFile(result.bytes, result.fileName, result.mime))) return
        host.notify('success', 'PDF exported')
      } else host.notify('error', result.message)
    },
  },
  {
    id: 'pdf.file.save-template',
    label: 'Save as template…',
    // The store's view holds the setup: a project's sheets too.
    disabledReason: needsTab,
    async run(host) {
      if (host.activeDocumentId) host.openTemplateDialog?.('create')
    },
  },
  {
    id: 'pdf.file.update-template',
    label: 'Update template…',
    disabledReason: needsTab,
    async run(host) {
      if (host.activeDocumentId) host.openTemplateDialog?.('update')
    },
  },
  {
    id: 'pdf.file.apply-template',
    label: 'Apply template…',
    // The sections the store cannot take are left out (`templateSectionsFor`).
    disabledReason: needsTab,
    async run(host) {
      host.openApplyTemplate?.()
    },
  },
  {
    id: 'pdf.file.rename',
    label: 'Rename…',
    separator: true,
    // A project's Sheets tab is renamed too (it renames the project).
    disabledReason: (host) => (host.activeStore?.tab.rename ? null : needsDocument(host)),
    // Hidden where the tab is not renamed here (`SheetStore.tab.rename`).
    shown: (host) => host.activeStore?.tab.rename !== null,
    async run(host) {
      const id = host.activeDocumentId
      const open = ownDocument(host)
      const rename = host.activeStore?.tab.rename
      const current = open?.document.name ?? host.activeStore?.viewOf?.().name
      if (!id || current === undefined || (!open && !rename)) return
      const name = await host.askName(current)
      if (name === null) return
      // The store's tab renames (the session's document, or the project of a Sheets tab).
      if (rename) {
        const refusal = rename(name)
        if (refusal) host.notify('error', refusal)
        return
      }
      const result = host.session.rename(id, name)
      if (result.status === 'rejected') host.notify('error', result.errors[0])
    },
  },
  {
    id: 'pdf.file.close',
    label: 'Close Document',
    disabledReason: needsTab,
    async run(host) {
      const id = host.activeDocumentId
      if (!id) return
      // A tab with no file of its own closes as a tab: its store saves as it goes.
      if (!ownDocument(host)) return host.closeTabs(id)
      if (await host.session.close(id)) return host.closeTabs(id)
      const message = host.session.status(id).message ?? 'This PDF could not be saved.'
      if (await host.confirmDiscard(`${message} Close it and lose the unsaved changes?`)) {
        await host.session.close(id, true)
        host.closeTabs(id)
      }
    },
  },
  {
    id: 'pdf.file.trash',
    label: 'Move to Trash',
    disabledReason: needsDocument,
    shown: ownFileShown,
    async run(host) {
      const id = host.activeDocumentId
      if (!id) return
      const result = await host.session.trash(id)
      if (result.status === 'ok') {
        host.closeTabs(id)
        host.notify('success', 'PDF moved to Trash')
      } else host.notify('error', result.message)
    },
  },
]
