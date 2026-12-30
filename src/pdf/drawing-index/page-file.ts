/**
 * A page's file through its content (Seam 2): the bytes of the file a page is drawn from and its
 * index there, for the readers that work on file bytes (the level stack's visual diff,
 * `comparePdfPages`). A page of a project's sheet file (`sf-<sha256>-p<n>`,
 * `src/persistence/sheet-file-ref.ts`) is read from the sheet storage at its own index; any other
 * page from the file its store gives (`SheetStore.pageFileOf`).
 */
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import type { PdfSheetFileSource } from '../project/sheet-file-source'
import type { PageFile as StorePageFile } from '../store/types'

/**
 * A page's file: the page's index in it, the file's key (equal keys: one file, read once) and its
 * bytes when asked (null: not available).
 */
export interface PageFile {
  sourceIndex: number
  fileKey: string
  bytes(): Promise<Uint8Array | null>
}

/** The file page `pageId` of `documentId` is drawn from, or null when it cannot be read here. */
export type PageFileOf = (documentId: string, pageId: string) => Promise<PageFile | null>

export interface PageFileDeps {
  /** The file of a page of an open document, from its store (`SheetStore.pageFileOf`); null: none. */
  storeFile?(documentId: string, pageId: string): StorePageFile | null
  /** Project sheet files. */
  sheetFiles?: Pick<PdfSheetFileSource, 'bytes'> | null
}

/** The page files over `deps`; null when neither PDFs nor sheet files can be read. */
export function pageFileOf(deps: PageFileDeps): PageFileOf | null {
  const { storeFile, sheetFiles } = deps
  if (!storeFile && !sheetFiles) return null
  return async (documentId, pageId) => {
    const sheet = sheetFileOfPage(documentId, pageId)
    if (sheet) {
      if (!sheetFiles) return null
      return {
        sourceIndex: sheet.sourceIndex,
        fileKey: sheet.sha256,
        bytes: () => sheetFiles.bytes(sheet.sha256).catch(() => null),
      }
    }
    const file = storeFile?.(documentId, pageId) ?? null
    if (!file) return null
    return {
      sourceIndex: file.sourceIndex,
      fileKey: file.assetId,
      bytes: () => file.bytes().catch(() => null),
    }
  }
}
