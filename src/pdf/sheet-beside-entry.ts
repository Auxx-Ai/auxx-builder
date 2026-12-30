/**
 * The page renderer of the design app's sheet tabs (IL-8 step 3; `SheetPageRenderer` in
 * `src/shell/sheet-beside.ts`). The router loads this module lazily the first time a sheet tab is
 * drawn (the one other `src/pdf` entry it may import beside the PDF app and the read tools). Pages
 * are drawn as `render_page` draws them, markups included unless asked otherwise, through IM-5's
 * background reader: the PDF on screen in the PDF app is never involved, and nothing is written.
 */
import { shownSizeMm } from '../integrations/pdf/page-geometry'
import type { AssetStore } from '../persistence/asset-store'
import type { ProjectSheetStorage } from '../persistence/project-sheet-storage'
import type { LibraryStore } from '../platform/platform'
import { followPage, resolvePageRef } from '../persistence/page-ref-resolve'
import type { SheetPageRenderer } from '../shell/sheet-beside'
import { createPdfDocumentReader } from './agent/document-reader'
import { sheetPreviewTone } from './appearance/preview-tone-port'
import { createSheetFileSource } from './project/sheet-file-source'

/** How long a read of the stored document serves further draws. */
const TARGET_KEEP_MS = 10_000

/** The renderer over the library and the asset store. */
export function createSheetPageRenderer(deps: {
  library: LibraryStore
  assets: AssetStore
  /** The platform's project sheet storage: register revisions' sheet files (`sf-`). */
  projectSheets?: ProjectSheetStorage
}): SheetPageRenderer {
  const { library, assets } = deps
  const sheetFiles = createSheetFileSource({ library, storage: deps.projectSheets ?? null })
  const reader = createPdfDocumentReader({
    library: {
      entries: () => library.listLibrary(),
      readPdf: (id) => library.readPdf(id),
      async bytes(assetId) {
        const blob = await assets.get(assetId).catch(() => null)
        return blob ? new Uint8Array(await blob.arrayBuffer()) : null
      },
    },
    sheetFiles,
    // One PDF beside a design at a time, as a rule.
    maxKept: 1,
  })
  // The stored document is read once per burst of draws (a resize or zoom redraws the page).
  let recent: { documentId: string; at: number; target: ReturnType<typeof reader.target> } | null =
    null
  const targetOf = (documentId: string) => {
    const now = Date.now()
    if (!recent || recent.documentId !== documentId || now - recent.at > TARGET_KEEP_MS)
      recent = { documentId, at: now, target: reader.target(null, documentId) }
    return recent.target
  }
  return {
    previewTone: sheetPreviewTone,
    async document(documentId) {
      // The page list is read fresh: pages may have changed in the PDF app since.
      recent = null
      const target = await targetOf(documentId)
      if ('refusal' in target) return target
      const { document } = target
      return {
        documentId: document.documentId,
        name: document.name,
        pages: document.pages.map((page, index) => {
          return {
            id: page.id,
            number: index + 1,
            label: page.label,
            ...shownSizeMm(page, page.rotation),
          }
        }),
      }
    },
    async render(documentId, pageId, width, options) {
      const target = await targetOf(documentId)
      if ('refusal' in target) throw new Error(target.refusal)
      const picture = await target.renderPage(pageId, {
        width: Math.round(width),
        ...(options?.markups === false ? { markups: false } : {}),
      })
      return new Blob([picture.png as BlobPart], { type: 'image/png' })
    },
    // A tab of a register sheet shows its current revision.
    async follow(ref) {
      const register = await sheetFiles.registerOfDocument(ref.documentId).catch(() => null)
      if (!register) return ref
      if (ref.sheetId === undefined) return followPage(ref.documentId, ref.pageId, register.sheets)
      const shown = resolvePageRef(ref, register.sheets)
      return { sheetId: ref.sheetId, ...shown }
    },
  }
}
