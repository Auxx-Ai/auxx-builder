/**
 * The files of a takeoff import: each planned document's PDF written with pdf-lib (copies of the
 * drawing pages OST uses, in OST's order, or blank pages of OST's paper size), hashed for the asset
 * store, and the document finished with its real source and validated in full. Saving to the
 * library (documents, assets, the template, a Set) is the caller's.
 */
import { PDFDocument } from 'pdf-lib'
import { MM_PER_POINT } from '../../../units/paper'
import { clonePdfDocument, type PdfDocument } from '../../model/document'
import { pdfDocumentErrors } from '../../model/validation'
import type { PdfTemplateDocument } from '../../template/model'
import { templateDocumentErrors } from '../../template/model'
import { sha256Hex } from '../assets'
import type { TakeoffImportPlan, TakeoffPlannedDocument } from './plan'

export interface TakeoffAssembledDocument extends Omit<TakeoffPlannedDocument, 'document'> {
  /** The finished, valid document; `source.assetId` is the hash of `bytes`. */
  document: PdfDocument
  /** The new PDF file. */
  bytes: Uint8Array
  assetId: string
}

export interface TakeoffAssembly extends Omit<TakeoffImportPlan, 'documents'> {
  documents: TakeoffAssembledDocument[]
}

/** Thrown when a drawing file's bytes are missing or cannot be read. */
export class TakeoffAssemblyError extends Error {}

async function load(bytes: Uint8Array, fileName: string): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (error) {
    const encrypted = error instanceof Error && /encrypt/i.test(error.message)
    throw new TakeoffAssemblyError(
      encrypted
        ? `“${fileName}” is encrypted; its pages cannot be copied.`
        : `“${fileName}” could not be read as a PDF.`,
    )
  }
}

/** The bytes of one planned document's PDF. */
async function writePdf(
  planned: TakeoffPlannedDocument,
  sources: ReadonlyMap<string, Uint8Array>,
  fileNames: ReadonlyMap<string, string>,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.setTitle(planned.document.name)
  const loaded = new Map<string, PDFDocument>()
  for (const source of planned.pageSources) {
    if (source.kind === 'blank') {
      pdf.addPage([source.widthMm / MM_PER_POINT, source.heightMm / MM_PER_POINT])
      continue
    }
    const fileName = fileNames.get(source.fileId) ?? source.fileId
    let from = loaded.get(source.fileId)
    if (!from) {
      const bytes = sources.get(source.fileId)
      if (!bytes) throw new TakeoffAssemblyError(`The drawing file “${fileName}” was not given.`)
      from = await load(bytes, fileName)
      loaded.set(source.fileId, from)
    }
    if (source.pageIndex < 0 || source.pageIndex >= from.getPageCount())
      throw new TakeoffAssemblyError(
        `“${fileName}” has no page ${source.pageIndex + 1} (it has ${from.getPageCount()}).`,
      )
    const [copied] = await pdf.copyPages(from, [source.pageIndex])
    pdf.addPage(copied)
  }
  return await pdf.save()
}

/**
 * Writes the PDF of every planned document from `sourceBytes` (drawing file bytes by `fileId`) and
 * finishes the documents: `source` names the new file (hash, byte length, page count); every
 * document and the template are validated (`pdfDocumentErrors`, `templateDocumentErrors`). Throws
 * `TakeoffAssemblyError` for a missing or unreadable file, and an `Error` listing what the model
 * refuses. The plan is not changed.
 */
export async function assembleTakeoffImport(
  plan: TakeoffImportPlan,
  sourceBytes: ReadonlyMap<string, Uint8Array>,
  options: { fileNames?: ReadonlyMap<string, string> } = {},
): Promise<TakeoffAssembly> {
  const fileNames = options.fileNames ?? new Map()
  const documents: TakeoffAssembledDocument[] = []
  for (const planned of plan.documents) {
    const bytes = await writePdf(planned, sourceBytes, fileNames)
    const assetId = await sha256Hex(bytes)
    const document = clonePdfDocument(planned.document)
    document.source = {
      assetId,
      fileName: planned.fileName,
      byteLength: bytes.byteLength,
      pageCount: planned.pageSources.length,
    }
    const errors = pdfDocumentErrors(document)
    if (errors.length)
      throw new Error(`The imported PDF “${document.name}” is not valid: ${errors.join(' ')}`)
    documents.push({ ...planned, document, bytes, assetId })
  }
  const templateErrors = takeoffTemplateErrors(plan.template)
  if (templateErrors.length)
    throw new Error(`The imported conditions template is not valid: ${templateErrors.join(' ')}`)
  return { ...plan, documents }
}

/** The errors of a takeoff import's template (`templateDocumentErrors`). */
export const takeoffTemplateErrors = (template: PdfTemplateDocument): string[] =>
  templateDocumentErrors(template)
