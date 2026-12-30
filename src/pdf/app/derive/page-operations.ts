/**
 * The Pages section's operations on a document (out of `pdf-app.tsx`'s `pageOperationsFor`);
 * refusals are said through `toastError`.
 */
import { shownSizeMm } from '../../../integrations/pdf/page-geometry'
import type { FileHost } from '../../../platform/platform'
import {
  pageClipboard,
  pastedPagesRequest,
  readPageClipboard,
  writePageClipboard,
} from '../../clipboard/page-clipboard'
import { deletePagesMutation, movePagesMutation } from '../../commands/pages'
import { pdfCommandRefusal } from '../../inspector/run-command'
import { pdfPageCount } from '../../session/page-files'
import { PDF_EXTENSION, PDF_MIME, type PdfSession } from '../../session/pdf-session'
import { IMAGE_FILE_ACCEPT } from '../../tools/image/image-type'
import type { PdfPageOperations } from '../ports'
import type { SheetStores } from '../use-sheet-stores'

/** The Insert from images request: the page size dialog's pages inserted at `index`. */
export interface PdfInsertImagePagesRequest {
  files: readonly File[]
  target: {
    kind: 'insert'
    documentId: string
    index: number
    done(ids: string[] | null): void
  }
}

export interface PdfPageOperationsInput {
  session: Pick<PdfSession, 'addPages' | 'assetBytes'> | null
  sheetStores: Pick<SheetStores, 'viewOf' | 'run' | 'storeFor'>
  files: Pick<FileHost, 'pickFiles'>
  toastError: (message: string) => void
  /** Opens the image pages dialog (the root's `setImagePages`). */
  setImagePages: (request: PdfInsertImagePagesRequest) => void
  /** Opens an earlier page version (the root's `setVersionView`). */
  setVersionView: (view: { documentId: string; pageId: string }) => void
  comparePreviousVersion: (documentId: string, pageId: string) => void
}

/** The operations on `documentId`; undefined without a session or a document. */
export function pdfPageOperations(
  documentId: string | null,
  input: PdfPageOperationsInput,
): PdfPageOperations | undefined {
  const { session, sheetStores, files, toastError, setImagePages, setVersionView } = input
  if (!session || !documentId) return undefined
  const id = documentId
  const added = async (
    request: Parameters<PdfSession['addPages']>[1] | null,
  ): Promise<string[] | null> => {
    if (!request) return null
    const result = await session.addPages(id, request)
    if (result.status === 'committed' && result.pageIds) return result.pageIds
    const refusal = pdfCommandRefusal(result)
    if (refusal) toastError(refusal)
    return null
  }
  const copy = (pageIds: readonly string[]) => {
    const document = sheetStores.viewOf(id)
    const clipboard = document && pageClipboard(document, pageIds)
    if (clipboard) writePageClipboard(clipboard)
    return !!clipboard
  }
  const remove = (pageIds: readonly string[]) => {
    const refusal = pdfCommandRefusal(sheetStores.run(id, deletePagesMutation(pageIds)))
    if (refusal) toastError(refusal)
    return !refusal
  }
  return {
    insertBlank: (index) => {
      const pages = sheetStores.viewOf(id)?.pages ?? []
      const like = pages[Math.max(0, index - 1)]
      // The size of the page before, as it shows; Letter in an empty list.
      const size = like ? shownSizeMm(like, like.rotation) : { widthMm: 215.9, heightMm: 279.4 }
      return added({
        additions: [
          {
            kind: 'blank',
            ...size,
          },
        ],
        labels: [null],
        index,
      })
    },
    insertFromImages: async (index, dropped) => {
      const picked = dropped ?? (await files.pickFiles(IMAGE_FILE_ACCEPT, true))
      if (!picked.length) return null
      return new Promise<string[] | null>((done) =>
        setImagePages({
          files: picked,
          target: { kind: 'insert', documentId: id, index, done },
        }),
      )
    },
    insertFromFile: async (index) => {
      const [file] = await files.pickFiles(`${PDF_MIME},${PDF_EXTENSION}`)
      if (!file) return null
      const bytes = new Uint8Array(await file.arrayBuffer())
      let count: number
      try {
        count = await pdfPageCount(bytes)
      } catch (error) {
        toastError(error instanceof Error ? error.message : String(error))
        return null
      }
      return added({
        additions: Array.from({ length: count }, (_, sourceIndex) => ({
          kind: 'copy' as const,
          from: bytes,
          sourceIndex,
        })),
        labels: Array.from({ length: count }, () => null),
        index,
      })
    },
    copy: (pageIds) => void copy(pageIds),
    cut: (pageIds) => {
      if (copy(pageIds)) remove(pageIds)
    },
    paste: async (index) => {
      const document = sheetStores.viewOf(id)
      const clipboard = readPageClipboard()
      if (!document) return null
      if (!clipboard) {
        toastError('The clipboard holds no pages. Copy pages first.')
        return null
      }
      const from =
        clipboard.assetId === document.source.assetId
          ? ('self' as const)
          : await session.assetBytes(clipboard.assetId)
      if (!from) {
        toastError('The PDF the pages were copied from is no longer available.')
        return null
      }
      return added({
        ...pastedPagesRequest(document, clipboard, from),
        index,
      })
    },
    duplicate: (pageIds) => {
      const document = sheetStores.viewOf(id)
      const clipboard = document && pageClipboard(document, pageIds)
      if (!document || !clipboard) return Promise.resolve(null)
      const last = Math.max(
        ...pageIds.map((pageId) => document.pages.findIndex((page) => page.id === pageId)),
      )
      return added({
        ...pastedPagesRequest(document, clipboard, 'self'),
        index: last + 1,
      })
    },
    delete: remove,
    move: (pageIds, beforePageId) => {
      const refusal = pdfCommandRefusal(
        sheetStores.run(id, movePagesMutation(pageIds, beforePageId)),
      )
      if (refusal) toastError(refusal)
      return !refusal
    },
    openVersion: (pageId) => setVersionView({ documentId: id, pageId }),
    revisionsOf: (pageId) =>
      sheetStores.storeFor(id)?.revisionsOf({ documentId: id, pageId }) ?? [],
    comparePreviousVersion: (pageId) => input.comparePreviousVersion(id, pageId),
  }
}
