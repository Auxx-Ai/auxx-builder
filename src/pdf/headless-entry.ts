/**
 * PDF documents for the in-app runner of local documents (headless document tools;
 * `src/agent/local/runner.ts`): a library PDF no window shows opened through HL-4's binding
 * (`PDF_HEADLESS`) and saved through the PDF app's own path, `LibraryStore.savePdf` of the
 * serialized document over the revision read (as `PdfSession.store` writes it, without making it
 * the last open document) with the files it names, so the working copy, cloud sync and, on desktop,
 * its `.pdf` (the host's next interval, close or quit write packs the working copy into the file
 * with `writePdfFileBytes`, `documentsToWrite`) see it as an editor's save. The router loads this
 * module lazily (`router-only-pdf-entry`).
 *
 * The page content is this browser's pdf.js on the drawn file from the asset store, the whole file
 * at once (`wholeSets`), as the PDF app reads it; page pictures are drawn as the read tools draw a
 * closed PDF's (`renderPagePicture`), so `render_page` runs here (HL-9b decision). Export with
 * images and form fields stay refused (`canvas`, `pdf-content`) as in the Worker.
 *
 * Images for agents: `images` lends what a window's PDF app lends its tools, on the platform that
 * runs the runner: image paths read by the desktop app's main process inside the folders the user
 * granted (`DocumentFileHost.readAgentImage`, the same bridge and grant checks as an open
 * document's), and the images the Auxx cloud fetched by URL, downloaded through this window's cloud
 * session. Without them (the web, signed out), paths and fetched images are refused as before. A
 * project's sheet pictures draw their image markups' files from the asset store.
 *
 * A project's sheets too (`projectLocalKind`): the project document opened through
 * `PROJECT_HEADLESS` over the platform's sheet storage, its sheet files read by this browser's
 * pdf.js (`sheetFileResolver`, as the Sheets tab reads them), saved through the store's flush and
 * the library's `saveProject`. Its presence and writer lock are `project-sheets`, the Sheets tab's,
 * so a project a window shows in a Sheets tab is left to it.
 *
 * A project in a workspace runs the same way: the platform's sheet storage is then the synced one,
 * so this device stays the working copy, what it lacks is fetched and a failed read refuses the
 * call rather than reading as an empty sheet. Its role and plan gate the edits as they gate its
 * Sheets tab (`cloudStatus`).
 */
import type { HeadlessLocalKind, HeadlessLocalStorage } from '../agent/core/headless'
import type { CloudDocumentStatus } from '../cloud/types'
import type { GuideDocument } from '../guides/document'
import { createProjectDocument, type ProjectDocument } from '../persistence/project-document'
import type { ProjectSheetStorage } from '../persistence/project-sheet-storage'
import { cloudReviewerReason, cloudViewOnlyReason } from '../ui/cloud-document'
import { PDF_HEADLESS, type PdfHeadlessPorts } from './agent/headless'
import {
  PROJECT_HEADLESS,
  type ProjectHeadlessBody,
  type ProjectHeadlessPorts,
} from './agent/headless-project'
import { sheetFileResolver } from './app/project-sheet-content'
import { drawnPageContent } from './agent/page-content'
import { renderPagePicture } from './agent/page-render'
import { drawingCopyBytes } from './import/drawing-copy'
import { pdfDocumentAssetIds } from './model/assets'
import type { PdfDocument } from './model/document'
import { createPdfDocument } from './model/factory'
import { readPdfDocument, serializePdfDocument } from './model/serialization'
import type { PdfReaderHandle } from './session/pdf-session'

/** The library as the PDF kind reads and writes it (`LibraryStore`'s methods). */
export interface PdfLocalLibrary {
  readPdf(id: string): Promise<unknown>
  savePdf(
    document: unknown,
    baseRevisionId: string | null,
    makeActive?: boolean,
    shouldWrite?: () => boolean,
    assetIds?: readonly string[],
  ): Promise<void>
}

/** The asset store's bytes of a file, or null. */
export type PdfLocalBytes = (assetId: string) => Promise<Uint8Array | null>

/** What the runner lends the image tools on this platform (see the file comment). */
export interface PdfLocalImages {
  imagePaths?: PdfHeadlessPorts['imagePaths']
  cloudImage?: PdfHeadlessPorts['cloudImage']
}

/** `images` as ports, without absent members. */
const imagePorts = ({ imagePaths, cloudImage }: PdfLocalImages = {}) => ({
  ...(imagePaths ? { imagePaths } : {}),
  ...(cloudImage ? { cloudImage } : {}),
})

const openBrowserReader = async (bytes: Uint8Array): Promise<PdfReaderHandle> => {
  const { openPdf } = await import('../integrations/pdf')
  return openPdf(bytes.slice())
}

/** The PDF's own ports in a window: pdf.js on the asset store's files, page pictures drawn. */
export function pdfLocalPorts(
  bytesOf: PdfLocalBytes,
  openReader: (bytes: Uint8Array) => Promise<PdfReaderHandle> = openBrowserReader,
): PdfHeadlessPorts {
  return {
    openReader,
    wholeSets: true,
    async renderPage({ document, pageId, request, author }) {
      const bytes = await drawingCopyBytes({ document, bytesOf })
      if (!bytes) throw new Error('The PDF file of this document is not available.')
      const reader = await openReader(bytes)
      try {
        reader.setFormValues(document.records.formValues)
        const content = await drawnPageContent(document, pageId, async () => reader)
        // Image markups drawn with their files from the asset store.
        return await renderPagePicture({
          document,
          pageId,
          content,
          request,
          author,
          assetBytes: bytesOf,
        })
      } finally {
        reader.close()
      }
    },
  }
}

/** A blank PDF document, which the runner opens to list the PDF tools. */
const blankPdf = () =>
  createPdfDocument({
    assetId: '0'.repeat(64),
    name: 'Tools',
    fileName: 'Tools.pdf',
    byteLength: 0,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 863.6, heightMm: 558.8, rotation: 0 }],
  })

function pdfStorage(library: PdfLocalLibrary, id: string, now: () => Date): HeadlessLocalStorage {
  let revision: string | null = null
  return {
    revisionId: () => revision,
    async load() {
      const read = readPdfDocument(await library.readPdf(id))
      if (read.status === 'refused') throw new Error(read.errors[0] ?? 'The PDF is not valid.')
      revision = read.document.revisionId
      return read.document
    },
    async save(body) {
      const document = body as PdfDocument
      const saved = JSON.parse(
        serializePdfDocument({ ...document, modifiedAt: now().toISOString() }),
      )
      await library.savePdf(saved, revision, false, undefined, pdfDocumentAssetIds(document))
      revision = document.revisionId
    },
  }
}

/** PDF documents for the in-app runner, over `library` and the asset store's `bytesOf`. */
export function pdfLocalKinds(
  library: PdfLocalLibrary,
  bytesOf: PdfLocalBytes,
  images: PdfLocalImages = {},
  now: () => Date = () => new Date(),
): HeadlessLocalKind[] {
  return [
    {
      kind: 'pdf',
      presence: 'pdf',
      binding: PDF_HEADLESS as HeadlessLocalKind['binding'],
      explicitContext: true,
      blank: blankPdf,
      kindPorts: { ...pdfLocalPorts(bytesOf), ...imagePorts(images) },
      storage: (id) => pdfStorage(library, id, now),
    },
  ]
}

/** The library as a project's sheets read and write it (`LibraryStore`'s methods). */
export interface ProjectLocalLibrary {
  readProject(id: string): Promise<ProjectDocument>
  saveProject(document: unknown, baseRevisionId: string | null): Promise<ProjectDocument>
  readGuides?(): Promise<GuideDocument[]>
}

/** A project's sheets' ports in a window: sheet files from `storage`, read by `openReader`. */
export function projectLocalPorts(
  library: ProjectLocalLibrary,
  storage: ProjectSheetStorage,
  openReader: (bytes: Uint8Array) => Promise<PdfReaderHandle> = openBrowserReader,
): ProjectHeadlessPorts {
  return {
    storage,
    content: (projectId) =>
      sheetFileResolver({ projectId, storage, open: (bytes) => openReader(bytes) }),
    readProject: (id) => library.readProject(id),
    saveProject: (document, base) => library.saveProject(document, base),
    openReader,
    renderPage: (input) => renderPagePicture(input),
    ...(library.readGuides ? { guides: () => library.readGuides!() } : {}),
  }
}

function projectStorage(library: ProjectLocalLibrary, id: string): HeadlessLocalStorage {
  let revision: string | null = null
  return {
    revisionId: () => revision,
    async load() {
      const project = await library.readProject(id)
      revision = project.revisionId
      return project
    },
    async save(body) {
      revision = await (body as ProjectHeadlessBody).save()
    },
  }
}

/** A blank project, which the runner opens to list a project's tools. */
const blankProject = () => createProjectDocument({ name: 'Tools', documentId: 'project-tools' })

/** What `projectLocalKind` takes besides the library and the storage. */
export interface ProjectLocalOptions {
  /** A project's cloud status (`CloudDocuments.status`), which gates its edits; absent: none. */
  cloudStatus?(id: string): CloudDocumentStatus | null
  /** Replaces the window's ports (tests). */
  ports?: ProjectHeadlessPorts
  /** Image paths and the images the cloud fetched (`PdfLocalImages`). */
  images?: PdfLocalImages
}

/**
 * A project's sheets for the in-app runner (OP4), over `library` and the platform's sheet
 * `storage`.
 */
export function projectLocalKind(
  library: ProjectLocalLibrary,
  storage: ProjectSheetStorage,
  { cloudStatus, ports: given, images }: ProjectLocalOptions = {},
): HeadlessLocalKind {
  const ports: ProjectHeadlessPorts = {
    ...(given ?? projectLocalPorts(library, storage)),
    ...imagePorts(images),
    ...(cloudStatus && {
      gates(id: string) {
        const status = cloudStatus(id)
        return {
          viewOnly: cloudViewOnlyReason(status, true),
          reviewer: cloudReviewerReason(status, true),
        }
      },
    }),
  }
  return {
    kind: 'project',
    hostKind: 'pdf',
    presence: 'project-sheets',
    binding: PROJECT_HEADLESS as HeadlessLocalKind['binding'],
    explicitContext: true,
    blank: blankProject,
    kindPorts: ports,
    storage: (id) => projectStorage(library, id),
  }
}
