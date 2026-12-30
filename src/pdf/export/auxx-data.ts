/**
 * The writer of the Auxx data (format in `../import/auxx-data-format.ts`): an export with
 * annotations and Include Auxx data marks every annotation it writes with `/AuxxId` (and `/NM`),
 * then writes the document as a FlateDecode JSON stream on the catalog's `/AuxxData`, with the
 * digest of each markup's annotations, the written pages, the markup files as streams and the
 * earlier page versions as one PDF of their pages.
 *
 * The payload's document is what the file shows: markups written as annotations, zones of the
 * written pages and the markups of earlier page versions; markups left out by the export's
 * statuses and layers, and pages not exported, are not reopened.
 */
import {
  PDFBool,
  PDFDict,
  type PDFDocument,
  PDFDocument as PDFDocumentClass,
  PDFHexString,
  PDFName,
  type PDFPage,
  PDFRef,
  PDFString,
} from 'pdf-lib'
import { APP_VERSION } from '../../config/app-info'
import { MM_PER_POINT } from '../../units/paper'
import { sha256Hex } from '../../persistence/asset-store'
import {
  annotationDigest,
  assetMime,
  AUXX_ASSETS_KEY,
  AUXX_CONDITION_KEY,
  AUXX_CONDITION_NAME_KEY,
  AUXX_DATA_KEY,
  AUXX_DATA_TYPE,
  AUXX_DATA_VERSION,
  AUXX_DERIVED_KEY,
  AUXX_ID_KEY,
  AUXX_MIME_KEY,
  type AuxxDataPage,
  type AuxxDataPayload,
} from '../import/auxx-data-format'
import { pdfDocumentAssetIds } from '../model/assets'
import { PDF_SCHEMA_VERSION, type PdfDocument, type PdfPage } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { serializePdfDocument } from '../model/serialization'

const N = (name: string) => PDFName.of(name)

/** Every key of an annotation as the reader serializes it (`readPdfAnnotations`' `serialized`). */
export function serializedKeys(dict: PDFDict): Record<string, string> {
  const serialized: Record<string, string> = {}
  for (const [key, value] of dict.entries()) serialized[key.decodeText()] = value.toString()
  return serialized
}

const textOf = (dict: PDFDict, key: string): string | null => {
  const value = dict.lookup(N(key))
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : null
}

/**
 * The annotations `before` onward on `page` that make one markup: its own and, for a count, its
 * points (`/RT /Group` to the first); its popups and its comment replies are left out.
 */
export function markupAnnotationsSince(doc: PDFDocument, page: PDFPage, before: number): PDFDict[] {
  const annots = page.node.Annots()
  if (!annots) return []
  const out: PDFDict[] = []
  for (let i = before; i < annots.size(); i++) {
    const entry = annots.get(i)
    const dict = entry instanceof PDFRef ? doc.context.lookup(entry) : entry
    if (!(dict instanceof PDFDict)) continue
    const subtype = dict.lookup(N('Subtype'))
    if (subtype instanceof PDFName && subtype.decodeText() === 'Popup') continue
    const rt = dict.lookup(N('RT'))
    const groupReply = rt instanceof PDFName && rt.decodeText() === 'Group'
    if (dict.has(N('IRT')) && !groupReply) continue
    out.push(dict)
  }
  return out
}

/** The number of annotations on `page` now (`markupAnnotationsSince` reads from it). */
export const annotationCount = (page: PDFPage): number => page.node.Annots()?.size() ?? 0

/** Marks a markup's annotations with its `/AuxxId`, and `/NM` where an annotation has none. */
export function markAuxxAnnotations(dicts: readonly PDFDict[], markupId: string): void {
  for (const dict of dicts) {
    dict.set(N(AUXX_ID_KEY), PDFHexString.fromText(markupId))
    if (!dict.has(N('NM'))) dict.set(N('NM'), PDFHexString.fromText(markupId))
  }
}

/**
 * Marks each measurement's annotations with its condition (`/AuxxCondition`, `/AuxxConditionName`),
 * so an open without the payload keeps the condition ids.
 */
export function markAuxxConditions(
  document: Pick<PdfDocument, 'records'>,
  written: ReadonlyMap<string, readonly PDFDict[]>,
): void {
  const types = new Map(document.records.measurementTypes.map((type) => [type.id, type]))
  for (const markup of document.records.markups) {
    if (!('typeId' in markup)) continue
    const dicts = written.get(markup.id)
    const type = types.get(markup.typeId)
    if (!dicts?.length || !type) continue
    for (const dict of dicts) {
      dict.set(N(AUXX_CONDITION_KEY), PDFHexString.fromText(type.id))
      dict.set(N(AUXX_CONDITION_NAME_KEY), PDFHexString.fromText(type.name))
    }
  }
}

/** Marks annotations written for a record that is not a markup of its own (zones as polygons). */
export function markAuxxDerived(dicts: readonly PDFDict[]): void {
  for (const dict of dicts) dict.set(N(AUXX_DERIVED_KEY), PDFBool.True)
}

/** What `writeAuxxData` needs from the export. */
export interface AuxxDataInput {
  document: PdfDocument
  /** The exported pages in file order. */
  pages: readonly PdfPage[]
  /** Each written markup's annotations, by markup id (`markAuxxAnnotations`). */
  written: ReadonlyMap<string, readonly PDFDict[]>
  /** The source file (earlier page versions are copied from it). */
  original: PDFDocument
  /** The bytes of a markup file; absent or null: that file is not written. */
  assetBytes?: (assetId: string) => Promise<Uint8Array | null>
  /** The app version written into the payload; default the build's. */
  app?: string
}

const pageEntry = (page: PdfPage): AuxxDataPage => ({
  pageId: page.id,
  widthPt: page.widthMm / MM_PER_POINT,
  heightPt: page.heightMm / MM_PER_POINT,
  rotation: page.rotation,
})

/**
 * Writes `/AuxxData` into `doc` (after every annotation is written, so the digests are of what the
 * file holds). Returns the payload (for tests and size measurements).
 */
export async function writeAuxxData(
  doc: PDFDocument,
  input: AuxxDataInput,
): Promise<AuxxDataPayload> {
  const { document, pages, written } = input
  const pageIds = new Set(pages.map((page) => page.id))
  const versions = (document.pageVersions ?? []).filter(
    (page) => page.sourceIndex >= 0 && page.sourceIndex < input.original.getPageCount(),
  )
  const versionIds = new Set(versions.map((page) => page.id))
  // Before the digests: they are of what the file holds.
  markAuxxConditions(document, written)

  const annotations: AuxxDataPayload['annotations'] = {}
  for (const [id, dicts] of written) {
    if (!dicts.length) continue
    annotations[id] = {
      nm: textOf(dicts[0], 'NM') ?? id,
      digest: await annotationDigest(dicts.map(serializedKeys)),
    }
  }

  // The document as the file shows it.
  const body = JSON.parse(serializePdfDocument(document)) as Record<string, unknown> & {
    records: { markups: PdfMarkup[] }
    pageVersions?: PdfPage[]
  }
  body.records.markups = body.records.markups.filter(
    (markup) =>
      written.has(markup.id) ||
      (markup.kind === 'zone' && pageIds.has(markup.pageId)) ||
      versionIds.has(markup.pageId),
  )
  if (!versions.length) delete body.pageVersions
  const { source: _source, ...withoutSource } = body

  // Markup files as streams.
  const assets: AuxxDataPayload['assets'] = {}
  const assetsDict = doc.context.obj({}) as PDFDict
  const keep = (id: string, bytes: Uint8Array, mime: string) => {
    const stream = doc.context.flateStream(bytes, { [AUXX_MIME_KEY]: PDFString.of(mime) })
    const ref = doc.context.register(stream)
    assetsDict.set(N(id), ref)
    assets[id] = ref.toString()
  }
  if (input.assetBytes) {
    const ids = pdfDocumentAssetIds({
      source: document.source,
      records: { ...document.records, markups: body.records.markups },
    }).filter((id) => id !== document.source.assetId && id !== document.source.drawingAssetId)
    for (const id of ids) {
      const bytes = await input.assetBytes(id).catch(() => null)
      if (bytes) keep(id, bytes, assetMime(bytes))
    }
  }

  // Earlier page versions: their pages as one PDF, in order.
  let pageVersionsAsset: string | undefined
  if (versions.length) {
    const copy = await PDFDocumentClass.create({ updateMetadata: false })
    const copied = await copy.copyPages(
      input.original,
      versions.map((page) => page.sourceIndex),
    )
    for (const page of copied) copy.addPage(page)
    const bytes = await copy.save()
    pageVersionsAsset = await sha256Hex(bytes)
    keep(pageVersionsAsset, bytes, 'application/pdf')
  }

  const payload: AuxxDataPayload = {
    auxxDataVersion: AUXX_DATA_VERSION,
    app: input.app ?? APP_VERSION,
    pdfSchemaVersion: PDF_SCHEMA_VERSION,
    document: withoutSource,
    annotations,
    pages: pages.map(pageEntry),
    assets,
    ...(versions.length && pageVersionsAsset
      ? { pageVersions: versions.map(pageEntry), pageVersionsAsset }
      : {}),
  }
  // UTF-8 bytes: given a string, pdf-lib writes one byte per UTF-16 unit (`ft²` became 0xB2).
  const stream = doc.context.flateStream(new TextEncoder().encode(JSON.stringify(payload)), {
    Type: AUXX_DATA_TYPE,
    AuxxDataVersion: AUXX_DATA_VERSION,
    [AUXX_ASSETS_KEY]: assetsDict,
  })
  doc.catalog.set(N(AUXX_DATA_KEY), doc.context.register(stream))
  return payload
}

/** Takes `/AuxxData` off the catalog (an export without it, of a file that had it). */
export function removeAuxxData(doc: PDFDocument): void {
  doc.catalog.delete(N(AUXX_DATA_KEY))
}
