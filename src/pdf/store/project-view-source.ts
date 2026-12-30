/**
 * The stand-in source of a project view (`project-view.ts`), apart so the drawing index's cache and
 * service can tell a view from a file without loading the view's builder
 * (docs/tasks/project-sheets-store-gaps): a view has no file of its own, its pages are renumbered
 * 0..n−1 over this source, so nothing may be indexed or read under its key.
 */
import type { PdfDocument } from '../model/document'

/** The stand-in source of a view: no bytes are read through it (`contentOf` per page instead). */
export const PROJECT_VIEW_SOURCE = Object.freeze({
  assetId: 'a'.repeat(64),
  fileName: '',
  /** `importedAt` and `linksImportedAt`: a view is never imported from a file. */
  importedAt: '1970-01-01T00:00:00.000Z',
})

/** Whether `assetId` is the stand-in of a view (no file: never an index key). */
export const isProjectViewAsset = (assetId: string | null | undefined): boolean =>
  assetId === PROJECT_VIEW_SOURCE.assetId

/**
 * Whether `document` has a file of its own: a source asset that is not a view's stand-in. A
 * project's view has none (its sheets are each indexed and read through their own file).
 */
export const hasOwnFile = (document: Pick<PdfDocument, 'source'>): boolean =>
  !!document.source?.assetId && !isProjectViewAsset(document.source.assetId)

/** The refusal of indexing a document with no file of its own. */
export const NO_OWN_FILE_MESSAGE =
  'This view has no file of its own: its sheets are indexed per sheet file, in the background as they are added.'
