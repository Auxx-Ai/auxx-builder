/**
 * The PDF import (`P4-c`): annotations of the source file as editable markups. The app (`P4-k`)
 * reads the raw annotations in a worker (`readPdfAnnotationsInWorker`), then calls
 * `importPdfAnnotations` once per document (when `importedAt` is absent), stores the returned
 * assets in the asset store, writes the drawing copy (`drawing-copy.ts`, `P4-d`) and saves the
 * document. A document imported before PDF-5 imports its `/Link` annotations once (`linksOnly`;
 * `links.ts`).
 */
import type { PdfRawAnnotationFile } from '../../integrations/pdf/annotations'
import type { PdfDocument } from '../model/document'
import { extractImportAssets } from './assets'
import {
  applyPdfImport,
  applyPdfLinkImport,
  finishPdfImport,
  type PdfImportAsset,
  type PdfImportOptions,
  type PdfImportSummary,
  planPdfImport,
} from './import'

export { extractImportAssets, sha256Hex } from './assets'
export { TEXT_DEPENDENT_EXTRA_KEYS } from './extra'
export {
  applyPdfImport,
  applyPdfLinkImport,
  finishPdfImport,
  type PdfImportAsset,
  type PdfImportAssetNeed,
  type PdfImportKept,
  type PdfImportOptions,
  type PdfImportPlan,
  type PdfImportResult,
  type PdfImportSummary,
  planPdfImport,
} from './import'
export type { ImportAssetNeed, ImportKeptReason } from './markups'
export {
  isMissingConditionPlaceholder,
  MISSING_CONDITIONS_FOLDER_ID,
  missingConditionsMessage,
  type MissingConditionsCount,
} from './missing-conditions'
export {
  fileNameOfSpecification,
  type LinkDocumentCandidate,
  type LinkDocumentQuery,
  matchLinkDocument,
} from './links'

export interface PdfImportOutcome {
  /** The document with the imported records and `importedAt` (or, `linksOnly`, `linksImportedAt`). */
  document: PdfDocument
  /** Bytes to put in the asset store before the document is saved. */
  assets: PdfImportAsset[]
  summary: PdfImportSummary
}

/**
 * Imports the annotations `raw` read from the source PDF's `bytes` into `document`: plan, read the
 * assets, finish and apply (one replacement of the records, not an undo step). With `linksOnly`
 * the links alone (no asset to read). Throws only when the result would not be a valid document.
 */
export async function importPdfAnnotations(
  document: PdfDocument,
  bytes: Uint8Array,
  raw: PdfRawAnnotationFile,
  options: PdfImportOptions = {},
): Promise<PdfImportOutcome> {
  const plan = planPdfImport(document, raw, options)
  if (options.linksOnly) {
    const result = finishPdfImport(plan, new Map())
    return { document: applyPdfLinkImport(document, result), assets: [], summary: result.summary }
  }
  const assets = await extractImportAssets(bytes, plan.assetNeeds)
  const result = finishPdfImport(plan, assets)
  return {
    document: applyPdfImport(document, result),
    assets: result.assets,
    summary: result.summary,
  }
}
