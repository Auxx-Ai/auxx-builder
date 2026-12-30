/**
 * The PDF app's link previews over the app's platform: targets are read through a background reader
 * of the library (`createPdfDocumentReader`, which reads the open PDFs live, `lendOpenPdfs`, and
 * loads a closed PDF's reader on first use), captions through the drawing index's stored sheets,
 * and a click follows through the app's follow path. View › Link previews (`useLinkPreviewsOn`)
 * turns them on.
 */
import { useEffect, useMemo, useRef } from 'react'
import { usePlatform } from '../../../platform/platform-context'
import { createPdfDocumentReader } from '../../agent/document-reader'
import { drawingIndexStore } from '../../drawing-index/cache'
import { DocumentIndexReader } from '../../drawing-index/index-view'
import type { PdfDocument } from '../../model/document'
import type { SheetStore } from '../../store/types'
import { createSheetFileSource } from '../../project/sheet-file-source'
import { useLinkPreviewsOn } from '../../settings/link-previews'
import { type PdfLinkPreviewHost, usePdfLinkPreviews } from './link-previews'
import { currentRevisionDocument, type LinkPreviewSheet, previewSheetOf } from './preview-model'
import { sheetFileOfDocument } from '../../../persistence/sheet-file-ref'

export function useAppLinkPreviews(input: {
  document(documentId: string): PdfDocument | null
  /**
   * The sheet store of an open document: a page's caption from its own file's index (a project
   * tab's sheet file); absent or null: the document's own index.
   */
  store?(documentId: string): Pick<SheetStore, 'indexOf'> | null
  follow(documentId: string, markupId: string): void
  /** False while a session owns the page (a sketch, a form, a crop): no preview opens. */
  allowed: boolean
}) {
  const { library, assets, projectSheets } = usePlatform()
  const latest = useRef(input)
  latest.current = input
  const sheetFiles = useMemo(
    () => createSheetFileSource({ library, storage: projectSheets ?? null }),
    [library, projectSheets],
  )
  const reader = useMemo(
    () =>
      createPdfDocumentReader({
        library: {
          entries: () => library.listLibrary(),
          readPdf: (id) => library.readPdf(id),
          async bytes(assetId) {
            const blob = await assets.get(assetId).catch(() => null)
            return blob ? new Uint8Array(await blob.arrayBuffer()) : null
          },
        },
        // A link to a register sheet's revision names a sheet file: drawn from the project's sheet
        // storage.
        sheetFiles,
        // A preview reads one other PDF at a time, as a rule.
        maxKept: 1,
      }),
    [library, assets, sheetFiles],
  )
  useEffect(() => () => reader.dispose(), [reader])
  const index = useRef<{ store: unknown; reader: DocumentIndexReader } | null>(null)
  const host = useMemo<PdfLinkPreviewHost>(
    () => ({
      document: (documentId) => latest.current.document(documentId),
      // A register sheet's earlier revision previews its current one (as following the link does).
      async target(documentId) {
        const sha256 = sheetFileOfDocument(documentId)
        const register = sha256 ? await sheetFiles.registerOfFile(sha256).catch(() => null) : null
        return reader.target(null, currentRevisionDocument(documentId, register?.sheets))
      },
      async sheet(document, pageId): Promise<LinkPreviewSheet | null> {
        const store = drawingIndexStore()
        if (!store) return null
        if (index.current?.store !== store)
          index.current = { store, reader: new DocumentIndexReader(store) }
        // An open document's page through its store (its own file), else the document's.
        return previewSheetOf(
          document,
          pageId,
          index.current.reader,
          latest.current.store?.(document.documentId),
        )
      },
      follow: (documentId, markupId) => latest.current.follow(documentId, markupId),
    }),
    [reader, sheetFiles],
  )
  const on = useLinkPreviewsOn()
  return usePdfLinkPreviews(host, on && input.allowed)
}
