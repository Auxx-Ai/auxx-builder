/**
 * The PDF app's file commands: the file command host, File › Open's picked and handed-over files,
 * Help › Open sample, the cloud-paused ways out and the file command runner. React-free; everything
 * the root owned comes from `deps()` at call time.
 */
import type { PdfReader } from '../../../../../integrations/pdf'
import { openDroppedByPath } from '../../../../../platform/dropped-files'
import { libraryEntriesStore } from '../../../../../shell/library-store'
import { openSample } from '../../../../../shell/getting-started/store'
import type { CloudPausedActions } from '../../../../../ui/document-location-status'
import { isCloudConflict } from '../../../../../ui/cloud-document'
import { markupExportFileName, writePdfFileBytes } from '../../../../export'
import { PDF_SAMPLE_NAME } from '../../../../getting-started/ids'
import {
  isTakeoffProjectFile,
  openPickedFile,
  PDF_FILE_COMMANDS,
  type PdfFileCommandHost,
  type PdfFileCommandId,
} from '../../../../session/file-commands'
import { PDF_EXTENSION, PDF_MIME, type PdfReaderHandle } from '../../../../session/pdf-session'
import { pdfTemplateStore } from '../../../../template/store'
import { looksLikeImageFile } from '../../../../tools/image'
import { releasePageTiles } from '../../../../view'
import { errorMessage } from '../../../app-helpers'
import { isOpenableFile } from '../../../pdf-app-support/files'
import type { SheetStores } from '../../../use-sheet-stores'
import type { TabsDocumentsDeps, Toast } from './tabs-documents'

/** The app bar's name field (its `aria-label`); File › Rename focuses it. */
export const PDF_NAME_FIELD = 'PDF name'

export interface TabsFileCommands {
  /** The file command host over the session, or null before it exists. */
  host(): PdfFileCommandHost | null
  /**
   * Help › Open sample: the sample plan set already in the library, or a new one drawn from
   * `sample-pdf.ts`; its id is remembered so no step counts it.
   */
  openPdfSample(): void
  /**
   * Handed-over, picked or dropped files: PDFs and backups open, images open as one new PDF, a
   * takeoff project (OST `.mdb`) opens the Import takeoff dialog.
   */
  openFiles(files: readonly File[]): void
  /**
   * The open document as one PDF with its Auxx data, when it cannot be saved here: what Export
   * backup (.auxx) downloaded before.
   */
  downloadLocalVersion(): Promise<void>
  /** Reload saved version: a cloud conflict takes theirs, the server's latest revision, first. */
  reloadSavedVersion(): Promise<void>
  /** The ways out of a paused cloud PDF (`CloudDocumentStatusMenu`). */
  readonly cloudPausedActions: CloudPausedActions
  runFileCommand(id: PdfFileCommandId): Promise<unknown> | undefined
  /** Lets go of the page tiles of `documentId`'s reader (closing or trashing it). */
  releaseTilesOf(documentId: string): void
}

export interface TabsFileCommandsInput {
  readonly deps: () => TabsDocumentsDeps
  readonly toast: Toast
  readonly sheetStores: () => SheetStores
  readonly readers: () => Readonly<Record<string, PdfReaderHandle>>
  readonly showLibraryDocument: (id: string) => void
}

export function createTabsFileCommands({
  deps,
  toast,
  sheetStores,
  readers,
  showLibraryDocument,
}: TabsFileCommandsInput): TabsFileCommands {
  const toastError = (error: unknown) => toast.error(errorMessage(error))
  const releaseTilesOf = (documentId: string) => {
    const reader = readers()[documentId]
    if (reader) releasePageTiles(reader as PdfReader)
  }
  const host = (): PdfFileCommandHost | null => {
    const {
      session,
      activeId,
      platform: { files, library, documentFiles },
      operations,
      headerRef,
      confirm,
      onOpenDesignBackup,
      setExportOpen,
      setNewOpen,
      setImagePages,
      setTemplateSave,
      setApplyTemplate,
      openTakeoffImport,
      noTemplateOnce,
      setNoTemplateOnce,
    } = deps()
    return (
      session && {
        session,
        activeDocumentId: activeId,
        // The tab's store says what Close, Rename, Export PDF and Trash do.
        activeStore: sheetStores().storeFor(activeId),
        files,
        notify: (kind, message) => toast[kind](message),
        showDocument: (id) => {
          showLibraryDocument(id)
          // "None this time" covers one open.
          setNoTemplateOnce(false)
        },
        closeTabs: (id) => operations.closeDocument(id),
        fileOpened: documentFiles
          ? (file, id) => void documentFiles.pdfFileOpened(file, id)
          : undefined,
        openByPath: documentFiles
          ? (picked) => openDroppedByPath(documentFiles, picked)
          : undefined,
        askName: async () => {
          // The app bar's name field renames in place.
          const field = headerRef.current?.querySelector<HTMLInputElement>(
            `input[aria-label="${PDF_NAME_FIELD}"]`,
          )
          field?.focus()
          field?.select()
          return null
        },
        confirmDiscard: async (message) =>
          (await confirm({
            title: 'Close without saving',
            description: message,
            confirmText: 'Close',
            destructive: true,
          })) === true,
        openDesignBackup: onOpenDesignBackup,
        openExportDialog: () => setExportOpen(true),
        openNewDialog: () => setNewOpen(true),
        openImages: (images) => setImagePages({ files: images, target: { kind: 'open' } }),
        openTemplateDialog: (mode) => setTemplateSave({ mode }),
        openApplyTemplate: () => setApplyTemplate({}),
        openTakeoffImport: (picked) => openTakeoffImport({ files: picked }),
        newPdfTemplate: () => !noTemplateOnce,
        // An `.auxx` of a template (File › Import, Open, a drop) joins the library's templates.
        importTemplate: async (file) => {
          try {
            const { template, missing } = await pdfTemplateStore(library).importAuxx(
              new Uint8Array(await file.arrayBuffer()),
              {
                put: (bytes, mime) => session.putAsset(bytes, mime),
              },
            )
            toast.success(`Template ${template.name} added to the library`)
            if (missing)
              toast.warning(
                `${missing} ${missing === 1 ? 'file' : 'files'} of its tool sets were not in the file.`,
              )
          } catch (error) {
            toast.error(
              error instanceof Error && error.message
                ? error.message
                : 'This template file could not be imported.',
            )
          }
        },
      }
    )
  }
  const downloadLocalVersion = async () => {
    const { session, activeId, platform, formLinkContext } = deps()
    const open = activeId ? session?.get(activeId) : undefined
    if (!session || !open) return
    try {
      const bytes = await writePdfFileBytes(open.document, {
        assetBytes: (assetId) => session.assetBytes(assetId),
        formLinkContext: formLinkContext(),
      })
      const name = markupExportFileName(open.document, 'annotations')
      if (await platform.files.saveFile(bytes, name, PDF_MIME)) toast.success('PDF downloaded')
    } catch (error) {
      toastError(error)
    }
  }
  const reloadSavedVersion = async () => {
    const { session, activeId, cloudDocument } = deps()
    if (!activeId) return
    if (isCloudConflict(cloudDocument))
      await cloudDocument!.host.reloadLatest(activeId).catch((error: unknown) => toastError(error))
    void session?.reload(activeId)
  }
  return {
    host,
    openPdfSample() {
      const fileHost = host()
      if (!fileHost) {
        toast.error('The PDF app is not ready yet.')
        return
      }
      void openSample({
        kind: 'pdf',
        entries: libraryEntriesStore(deps().platform.library).entries(),
        create: async () => {
          const { createSamplePdf } = await import('../../../../getting-started/sample-pdf')
          const result = await fileHost.session.openFile(
            `${PDF_SAMPLE_NAME}.pdf`,
            await createSamplePdf(),
            { newPdfTemplate: false, origin: 'sample' },
          )
          if (result.status !== 'opened') throw new Error(result.message)
          return result.documentId
        },
        open: (id) => fileHost.showDocument(id),
      }).catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : 'The sample could not be opened.'),
      )
    },
    openFiles(files) {
      const fileHost = host()
      if (!fileHost) return
      const { openTakeoffImport } = deps()
      const takeoff = files.filter(isTakeoffProjectFile)
      if (takeoff.length) openTakeoffImport({ files: takeoff })
      const images = files.filter((file) => !isOpenableFile(file) && looksLikeImageFile(file))
      for (const file of files)
        if (takeoff.includes(file)) continue
        else if (isOpenableFile(file))
          void openPickedFile(fileHost, file).catch((error) => toast.error(String(error)))
        else if (!images.includes(file))
          toast.error(`${file.name} is not a PDF (${PDF_EXTENSION}), an image or an .auxx backup`)
      if (images.length) fileHost.openImages?.(images)
    },
    downloadLocalVersion,
    reloadSavedVersion,
    cloudPausedActions: {
      reload: () => void reloadSavedVersion(),
      saveCopy: () => {
        const { activeId, cloudDocument } = deps()
        if (!activeId || !cloudDocument) return
        void cloudDocument.host.saveMineAsCopy(activeId).then(
          (copy) => showLibraryDocument(copy.id),
          (error: unknown) => toastError(error),
        )
      },
      downloadMine: () => void downloadLocalVersion(),
      deleteCopy: async () => {
        const { activeId, cloudDocument, session, operations } = deps()
        if (!activeId || !cloudDocument || !session) return
        const id = activeId
        releaseTilesOf(id)
        // Closed without saving first, so closing the tab finds nothing left to save.
        await session.close(id, true)
        operations.closeDocument(id)
        await cloudDocument.host.discardWorkingCopy(id)
      },
    },
    runFileCommand(id) {
      const fileHost = host()
      const command = PDF_FILE_COMMANDS.find((candidate) => candidate.id === id)
      if (!fileHost || !command || command.disabledReason(fileHost)) return
      if (command.shown?.(fileHost) === false) return
      const { activeId } = deps()
      if ((id === 'pdf.file.close' || id === 'pdf.file.trash') && activeId) releaseTilesOf(activeId)
      return command.run(fileHost).catch((error) => toast.error(String(error)))
    },
    releaseTilesOf,
  }
}
