/**
 * The file dialogs' async answers, out of the JSX of `pdf-app.tsx`: Export PDF, Compare, New PDF,
 * and Overlay pages' Create and Export overlay as PDF. The root builds them once per render with
 * that render's values, as the inline handlers read them.
 */
import { startTransition } from 'react'
import { toast } from '../../../ui/components/sonner'
import { joinNewInProject } from '../../../ui/project-home/new-in-project'
import { browserFontSource } from '../../../integrations/pdf/fonts'
import type { Platform } from '../../../platform/platform'
import type { PdfCompareDialogProps } from '../../compare/compare-dialog'
import {
  type CompareOptions,
  type CompareResultPair,
  mergeCompareResults,
} from '../../compare/compare-model'
import type { DocumentSource } from '../../compare/document-source'
import { type CompareLayerInclude, replaceIssueCompares } from '../../compare/project-compare'
import { runCompare } from '../../compare/run-compare'
import { browserExportImageEditor, type PdfExportDialogProps, runPdfExport } from '../../export'
import { sheetExportWriters } from '../../export/writers'
import { createOverlayDocument, exportOverlayFile } from '../../overlay'
import type { OverlayDialogProject, PdfOverlayPagesDialogProps } from '../../overlay/overlay-dialog'
import { sharedSetEditor } from '../../project/set-editor'
import { createBlankPdf } from '../../session/blank-pdf'
import type { PdfFileCommandHost } from '../../session/file-commands'
import { PDF_MIME, PDF_MISSING_FILE_MESSAGE, type PdfSession } from '../../session/pdf-session'
import { pdfAuthorStore } from '../../settings'
import { appMarkupAuthor, resolveMarkupAuthor } from '../../tools/common'
import type { NewPdfDialogProps } from '../new-pdf-dialog'
import { saveStoreExport } from '../store-export'
import type { SheetStores } from '../use-sheet-stores'

type StateUpdate<T> = (update: T | ((current: T) => T)) => void

export interface FileHandlersDeps {
  session: PdfSession | null
  activeId: string | null
  host: () => PdfFileCommandHost | null
  documentSource: () => DocumentSource
  files: Platform['files']
  documentFiles: Platform['documentFiles']
  library: Platform['library']
  sheetStores: Pick<SheetStores, 'storeFor' | 'projectTab'>
  /** Read when the export runs (the root's `latestFormLinkContext.current`). */
  formLinkContext: () => Parameters<typeof runPdfExport>[2]['formLinkContext']
  setCompareOptions: (options: CompareOptions | undefined) => void
  setCompareResults: StateUpdate<CompareResultPair[]>
  setCompareLayerInclude: StateUpdate<CompareLayerInclude>
  sidebarSections: { setOpen(section: 'compare', open: boolean): void }
}

export function createFileHandlers(deps: FileHandlersDeps) {
  const {
    session,
    activeId,
    host,
    documentSource,
    files,
    documentFiles,
    library,
    sheetStores,
    formLinkContext,
    setCompareOptions,
    setCompareResults,
    setCompareLayerInclude,
    sidebarSections,
  } = deps
  /** Overlay pages on a project: Export overlay as PDF… saves a file out. */
  const exportOverlay: OverlayDialogProject['onExport'] = async (request) => {
    const written = await exportOverlayFile(documentSource(), request)
    if (written.status === 'refused') return written.message
    if (await files.saveFile(written.bytes, written.fileName, PDF_MIME))
      toast.success(`${written.fileName} saved.`)
    return null
  }
  /** Overlay pages' Create: the overlay as a new PDF, shown. */
  const createOverlay: PdfOverlayPagesDialogProps['onCreate'] = async (request, location) => {
    const fileHost = host()
    if (!fileHost) return 'The PDF app is not ready yet.'
    try {
      const result = await createOverlayDocument(fileHost.session, request, {
        viewOnly: (id) => documentSource().viewOnly(id),
      })
      if (result.status === 'refused') return result.message
      if (result.warning) toast.warning(result.warning)
      fileHost.showDocument(result.documentId)
      // Desktop: its `.pdf` is written in the Save in folder.
      if (location) await documentFiles?.createFile(result.documentId, location)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  /** The Compare dialog's run; the dialog is shown only with a session. */
  const compare: PdfCompareDialogProps['onCompare'] = async (request, control) => {
    setCompareOptions(request.options)
    const source = documentSource()
    // On a project's sheets nothing is written, so no author is asked for.
    const listedOnly =
      source.viewOnly(request.older.documentId) || source.viewOnly(request.newer.documentId)
    // The dialog renders only with a session.
    const result = await runCompare(session!, request, {
      ...control,
      author: listedOnly ? '' : await resolveMarkupAuthor(appMarkupAuthor()),
      apply: startTransition,
      source,
    })
    if (result.status === 'refused') return result.message
    startTransition(() => setCompareResults((pairs) => mergeCompareResults(pairs, result.pairs)))
    // A run with results opens Compare results, through the saved open state so it can be collapsed
    // again; a section the user hid stays hidden.
    if (result.status !== 'empty') sidebarSections.setOpen('compare', true)
    // A project's sheets: the clouds drawn, and a sheet's revision pair that came with an issue
    // replaces the issue's result (one project step).
    if (listedOnly) {
      setCompareLayerInclude((include) => ({
        ...include,
        run: true,
      }))
      void replaceIssueCompares(source, result.pairs, (projectId, label, change) =>
        sharedSetEditor(library).edit(projectId, label, change),
      ).then((refusal) => refusal && toast.error(refusal))
    }
    if (result.status === 'empty') toast.info('Compare found no differences.')
    // A project's sheets: the regions are listed, nothing is written.
    else if (result.status === 'regions')
      toast.success(
        `Compare found ${result.regions} ${result.regions === 1 ? 'change' : 'changes'}.`,
      )
    else if (result.warning) toast.warning(result.warning)
    else
      toast.success(
        `Compare marked ${result.clouds} ${result.clouds === 1 ? 'change' : 'changes'}.`,
      )
    return null
  }
  /** File › New PDF: the blank PDF written, opened and shown. */
  const createNewPdf: NewPdfDialogProps['onCreate'] = async (
    options,
    create,
    location,
    storeIn,
  ) => {
    const fileHost = host()
    if (!fileHost) return 'The PDF app is not ready yet.'
    try {
      const bytes = await createBlankPdf(options)
      const result = await fileHost.session.openFile(`${options.title}.pdf`, bytes, {
        ...create,
        origin: 'blank',
      })
      if (result.status !== 'opened') return result.message
      fileHost.showDocument(result.documentId)
      // Desktop: its `.pdf` is written in the Save in folder now.
      if (location) await documentFiles?.createFile(result.documentId, location)
      // The Location row's organization: the PDF, open here, becomes its cloud document.
      const moveError = await storeIn?.create(result.documentId, 'pdf')
      if (moveError) toast.error(`The PDF was kept in this browser. ${moveError}`)
      // New PDF… of a project's Items: it joins once stored, as a workspace project
      // takes only documents of its workspace.
      await joinNewInProject(library, 'pdf', {
        id: result.documentId,
        name: options.title,
      })
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  /** File › Export PDF: the tab's store writes it, a project's Sheets tab its sheets. */
  const exportPdf: PdfExportDialogProps['onExport'] = async (request, { signal, onProgress }) => {
    const store = activeId ? sheetStores.storeFor(activeId) : null
    if (!store || !session)
      return {
        status: 'failed',
        message: PDF_MISSING_FILE_MESSAGE,
      }
    // HS5: every sheet of the tab's filter, the user's hidden ones too.
    const projectTab = activeId ? sheetStores.projectTab(activeId) : null
    const outcome = await store.exportPdf({
      ...request,
      ...(projectTab ? { pageIds: [...projectTab.exportPageIds(request.pageIds)] } : {}),
      writers: sheetExportWriters,
      // An owned form's data links (form authoring FA35, FA36).
      formLinkContext: formLinkContext(),
      // The Author field of headers and footers.
      ...(pdfAuthorStore().getSnapshot().name
        ? { author: pdfAuthorStore().getSnapshot().name as string }
        : {}),
      fonts: browserFontSource(),
      // Stamps and images embed their files.
      assetBytes: (assetId) => session.assetBytes(assetId),
      // A cropped or flipped image is written as the picture it shows.
      imageEditor: browserExportImageEditor(),
      // Links to other documents name their exported files.
      linkFileNames: await session.linkTargetFileNames(),
      signal,
      onProgress,
    })
    return saveStoreExport(files, outcome, store.viewOf().name || 'Export')
  }
  return { exportOverlay, createOverlay, compare, createNewPdf, exportPdf }
}
