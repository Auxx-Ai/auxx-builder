/**
 * The PDF app's `PdfAgentServices` over the session, the library, the template store and the
 * platform's files: the same paths the user's Insert pages, Apply template… and File › Export PDF
 * take. Export saves as decision 3 says: a download on the web; on desktop beside the open
 * document's file under a free numbered name, without a dialog.
 */
import { AGENT_OUT_OF_SCOPE, agentCallScope, inAgentCallScope } from '../../agent/core/registry'
import type { CloudClient } from '../../cloud/types'
import { browserFontSource } from '../../integrations/pdf/fonts'
import type { DocumentFileHost, FileHost, LibraryStore } from '../../platform/platform'
import { insertPagesMutation } from '../commands/pages'
import { pdfCommandRefusal } from '../inspector/run-command'
import { browserExportImageEditor, markupExportFileName } from '../export'
import { sheetExportWriters } from '../export/writers'
import { sessionFormFieldCache } from '../forms/field-cache'
import { PDF_MIME, type PdfSession } from '../session/pdf-session'
import {
  capabilityRefusal,
  type SheetStore,
  type SheetStoreExportOutcome,
  type SheetStoreExportRequest,
} from '../store/types'
import { isStarterTemplateId } from '../template/starters'
import { pdfTemplateStore } from '../template/store'
import type { PdfImageCodec } from '../tools/image/import-image'
import type { PdfAgentServices } from './services'

export function createPdfAgentServices(deps: {
  session: PdfSession
  library: LibraryStore
  files: FileHost
  documentFiles?: DocumentFileHost
  documentId: string
  author: () => string | null
  /**
   * The document's sheet store: what it cannot do is refused up front in its wording, not with the
   * session's "not open". Absent: the session decides.
   */
  store?: () => Pick<SheetStore, 'capabilities' | 'tab' | 'exportPdf' | 'viewOf'> | null
  /** The image import's codec (`browserImageCodec`); absent: PNG and upright JPEG only. */
  imageCodec?: PdfImageCodec
  /**
   * The cloud client (`Platform.cloud.client`), which downloads the images the Auxx cloud fetched
   * by URL for a call (`blob`); absent: such calls are refused.
   */
  cloud?: Pick<CloudClient, 'blobDownloadUrl' | 'getBlob'>
}): PdfAgentServices {
  const { session, library, files, documentFiles, documentId } = deps
  const capabilities = () => deps.store?.()?.capabilities
  /** The export of the session's document, where no store is lent (as the store's outcome). */
  const sessionExport = async (
    options: Omit<SheetStoreExportRequest, 'fileName'>,
  ): Promise<SheetStoreExportOutcome> => {
    const open = session.get(documentId)
    const source = await session.fileBytes(documentId)
    if (!open || !source)
      return { status: 'failed', message: 'The PDF file of this document is not available.' }
    const { writers, ...rest } = options
    const outcome = await writers.pdf(open.document, source, {
      ...rest,
      fileName: markupExportFileName(open.document, rest.mode),
    })
    if (outcome.status !== 'done') return outcome
    const file = { name: outcome.fileName, bytes: outcome.bytes }
    return { status: 'done', files: [file], pages: outcome.pages, notes: [] }
  }
  return {
    async addPages({ additions, labels, index, label, andThen }) {
      const refusal = capabilityRefusal(capabilities(), 'insertPages', 'Inserting pages')
      if (refusal) return { ok: false, reason: refusal }
      const result = await session.addPages(documentId, {
        additions,
        labels,
        index,
        label,
        // What an import places on the new pages, in the same step.
        ...(andThen
          ? {
              command: (added) => (candidate, base) => {
                const pageIds = added.pages.map((page) => page.id)
                insertPagesMutation({ ...added, index, pages: added.pages })(candidate, base)
                andThen(pageIds)(candidate, base)
              },
            }
          : {}),
      })
      if (result.status === 'committed' && result.pageIds)
        return { ok: true, pageIds: result.pageIds }
      return { ok: false, reason: pdfCommandRefusal(result) ?? 'The pages could not be inserted.' }
    },
    // A cloud room's call lists and reads only its own cloud documents (`AgentCallScope`).
    async libraryPdfs() {
      return (await library.listLibrary())
        .filter(
          (entry) =>
            entry.kind === 'pdf' &&
            !entry.trashed &&
            inAgentCallScope(entry.cloud?.documentId, entry.id),
        )
        .map((entry) => ({ id: entry.id, name: entry.name }))
    },
    async libraryPdf(id) {
      if (agentCallScope()) {
        const entry = (await library.listLibrary()).find((item) => item.id === id)
        if (!inAgentCallScope(entry?.cloud?.documentId, entry?.id))
          return { refusal: AGENT_OUT_OF_SCOPE }
      }
      const read = await session.readLibraryDocument(id)
      if ('refusal' in read) return read
      const bytes = await session.assetBytes(read.document.source.assetId)
      return bytes
        ? { document: read.document, bytes }
        : { refusal: 'The PDF file of that document is not available.' }
    },
    async putAsset(bytes, mime) {
      return (await session.putAsset(bytes, mime)).id
    },
    // Images for agents.
    ...(deps.imageCodec ? { imageCodec: () => deps.imageCodec! } : {}),
    assetBytes: (assetId) => session.assetBytes(assetId),
    ...(deps.cloud ? { cloudImage: cloudImageReader(deps.cloud) } : {}),
    // Paths only where the device reads them, inside the folders the user granted (desktop).
    ...(documentFiles?.readAgentImage && documentFiles.listAgentImages
      ? {
          readImagePath: (path: string) => documentFiles.readAgentImage!(path),
          listImageFolder: (folder: string) => documentFiles.listAgentImages!(folder),
        }
      : {}),
    async templates() {
      const store = pdfTemplateStore(library)
      await store.load()
      const list = store.get()
      const templates = [...list.templates, ...list.starters]
      return {
        templates,
        starterIds: new Set(
          templates.filter((t) => isStarterTemplateId(t.documentId)).map((t) => t.documentId),
        ),
      }
    },
    async saveTemplate(request) {
      return pdfTemplateStore(library).create(request)
    },
    async formFields() {
      const refusal = capabilityRefusal(capabilities(), 'forms', 'Form fields')
      if (refusal) throw new Error(refusal)
      const open = session.get(documentId)
      if (!open) throw new Error('No PDF is open.')
      const index = await sessionFormFieldCache(session).load(open.document.source.assetId)
      return index.hasFields ? index : null
    },
    async exportPdf({ mode, pageIds, includeAuxxData }) {
      const author = deps.author()
      const options = {
        mode,
        ...(pageIds ? { pageIds } : {}),
        ...(includeAuxxData ? { includeAuxxData: true } : {}),
        ...(author ? { author } : {}),
        fonts: browserFontSource(),
        assetBytes: (assetId: string) => session.assetBytes(assetId),
        imageEditor: browserExportImageEditor(),
        linkFileNames: await session.linkTargetFileNames(),
        // An owned form's data links (form authoring FA35): today and the PDF author.
        formLinkContext: { now: new Date(), user: author || null },
        writers: sheetExportWriters,
      }
      // The tab's store writes it (a project's Sheets tab: its sheets as one PDF).
      const store = deps.store?.()
      const written = store
        ? await store.exportPdf({
            ...options,
            fileName: markupExportFileName(store.viewOf(), mode),
          })
        : await sessionExport(options)
      if (written.status === 'cancelled') throw new Error('The export was canceled.')
      if (written.status === 'failed') throw new Error(written.message)
      const [file] = written.files
      if (!file) throw new Error('Nothing was exported.')
      const outcome = { pages: written.pages, bytes: file.bytes, fileName: file.name }
      const base = { pages: outcome.pages, byteLength: outcome.bytes.byteLength }
      if (documentFiles) {
        const file = await documentFiles.writeBeside(documentId, outcome.fileName, outcome.bytes)
        return { ...base, fileName: file.name, path: file.path }
      }
      if (!(await files.saveFile(outcome.bytes, outcome.fileName, PDF_MIME)))
        throw new Error('The export was not saved.')
      return { ...base, fileName: outcome.fileName }
    },
  }
}

/**
 * An image the Auxx cloud fetched by URL and stored in the workspace's blobs, downloaded as any
 * file of the workspace is (the session's `download-url`, viewers too); null when it is not stored
 * there. The tool checks its size and SHA-256 (`image-tools.ts`).
 */
export function cloudImageReader(
  client: Pick<CloudClient, 'blobDownloadUrl' | 'getBlob'>,
): NonNullable<PdfAgentServices['cloudImage']> {
  // As `downloadSheetFile` reads a workspace file (not imported: this app loads no cloud code).
  return async ({ orgId, sha256 }) => {
    try {
      const target = await client.blobDownloadUrl(orgId, sha256)
      return await client.getBlob(target.url)
    } catch (error) {
      if ((error as { status?: unknown } | null)?.status === 404) return null
      throw error
    }
  }
}
