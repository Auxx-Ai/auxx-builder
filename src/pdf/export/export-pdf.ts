/**
 * File › Export PDF with markups (PDF-2 brief, P2-l; decision 12): a new file written with pdf-lib
 * from the original bytes, which are never changed.
 *
 * - **With annotations** (default): every included markup becomes a standard annotation with an
 *   appearance stream (`annotations.ts`); the PDF's own annotations are kept. Measurements write
 *   their measure keys and the page its `/VP` viewports from its page scale and scale regions
 *   (`measurements.ts`).
 * - **Flattened:** the same appearance streams are drawn into the page content (`flatten.ts`); no
 *   `/VP` is written.
 * - **None:** no markups; the original bytes when every page is exported in its own order.
 *
 * Pages are all, the current one or a range (document page ids, written in document order). A
 * document whose pages are not the file's own in the file's order (a subset, a reorder, pages
 * deleted or added) is copied page by page into a new file, which keeps each page's content,
 * resources and annotations, the file's layer list, its form with the fields of the exported
 * pages and its outline without the bookmarks of pages left out; nothing of a page left out is
 * written (`structure.ts`). Page labels are the
 * document's. Markups are included or left out by status and layer.
 *
 * Imported markups (`imported.ts`): the source's imported annotations are taken off the exported
 * pages first; untouched markups write their source annotation back, edited ones ours with the kept
 * keys, deleted ones nothing. Groups (`groups.ts`), custom columns (`columns.ts`), Locked and the
 * layer's `/OC` are written for every exported markup; stamps and images draw their files
 * (`pictures.ts`, from `options.assetBytes`).
 *
 * Links (`links.ts`) are written with annotations only, as `/Link` annotations after the page's
 * markups, to the exported pages; an imported link is written as ours too (its source destination
 * points into the source file's pages), and its source annotation is taken off the page like any
 * imported markup's. A flattened export writes no link (L1).
 *
 * Form values (`form.ts`): with annotations (and Save, which writes through this export) the
 * document's overrides are written into the file's fields, with new appearances for those fields
 * only; flattened, the fields are drawn into their pages and the form leaves the file; None writes
 * the file's own values.
 *
 * An owned form (form authoring, FA42; `owned-form.ts`) is written from its records instead: the
 * file's form leaves the source, untouched adopted fields are written back as the file had them
 * (FA19), the others anew; flattened draws them into their pages. Formats, calculations, Tab order
 * and linked values come from `owned-form-hooks.ts` (links resolved with `options.formLinkContext`);
 * `options.formHooks` overrides them key by key.
 *
 * Include Auxx data (with annotations only; `auxx-data.ts`): every written annotation carries
 * `/AuxxId` and `/NM`, and the document goes into the catalog's `/AuxxData` with the digests of
 * what was written. Without it (and flattened or None) a source's `/AuxxData` is left out, so a
 * clean copy carries none.
 *
 * This module loads pdf-lib and fontkit; the app imports it lazily (`index.ts`, `runPdfExport`).
 */
import fontkitModule from '@pdf-lib/fontkit'
import * as pdfLib from 'pdf-lib'
import { type PDFDict, PDFDocument, type PDFFont, type PDFRef, degrees } from 'pdf-lib'
import {
  familyFaceFonts,
  fontByFace,
  registerPdfFontkit,
} from '../../integrations/pdf/embedded-fonts'
import { normalizeRotation } from '../../integrations/pdf/page-geometry'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { markupsInDrawOrder } from '../markups/geometry'
import { addMarkupAnnotation, addReplies, type AddAnnotationContext } from './annotations'
import { ColumnsWriter, hasSourceColumns } from './columns'
import { flattenMarkups } from './flatten'
import { writeExportForm } from './form'
import { embedFormButtonImages } from './form-buttons'
import { type OwnedFormSourcePlan, prepareOwnedFormSource, writeOwnedForm } from './owned-form'
import { documentFormExportHooks } from './owned-form-hooks'
import { writeHeaderFooters } from './header-footer'
import { type ExportedAnnotation, writePageGroups } from './groups'
import {
  type ImportedSource,
  ImportedPlacer,
  LayerGroups,
  annotationNm,
  dictAt,
  editedCarry,
  readImportedSource,
  repliesAsImported,
  stripImportedAnnotations,
  writeLocked,
} from './imported'
import { addLinkAnnotation, exportedLinks, type LinkExportTargets } from './links'
import { exportPictures } from './pictures'
import { writePageViewports } from './measurements'
import { writeOcrTextLayer } from './ocr-text'
import { exportAbortError, type PdfMarkupExportOptions } from './options'
import { AUXX_DATA_KEY } from '../import/auxx-data-format'
import {
  annotationCount,
  markAuxxAnnotations,
  markAuxxDerived,
  markupAnnotationsSince,
  removeAuxxData,
  writeAuxxData,
} from './auxx-data'
import { pageSpace, pdfLibPageFrame } from './page-space'
import { appendDocumentOutline } from './document-outline'
import { isZoneExportMarkup, zoneExportMarkups, zonesContentGroup } from './zones'
import {
  type PageCopier,
  carryAcroForm,
  carryLayers,
  copyPagesInto,
  createPageCopier,
  dropLeftOutDestinations,
  rebuildOutline,
  writePageLabels,
} from './structure'

/** Refusal of a file pdf-lib cannot rewrite (encrypted, or damaged beyond its parser). */
const EXPORT_UNREADABLE_REASON =
  'This PDF could not be rewritten (it may be encrypted). Export without markups instead.'

/** The document pages to write, in document order. */
export function exportPages(document: PdfDocument, pageIds?: readonly string[]): PdfPage[] {
  if (!pageIds) return document.pages
  const wanted = new Set(pageIds)
  return document.pages.filter((page) => wanted.has(page.id))
}

/**
 * The markups `options` include on `page`, in drawing order (the saved order). Links are left out:
 * they draw nothing, a flattened export writes none and an export with annotations writes them as
 * `/Link` (`exportedLinks`, `links.ts`).
 */
export function exportedMarkups(
  document: PdfDocument,
  page: PdfPage,
  options: Pick<PdfMarkupExportOptions, 'statusIds' | 'layerIds'>,
): PdfMarkup[] {
  const statuses = options.statusIds ? new Set(options.statusIds) : null
  const layers = options.layerIds ? new Set(options.layerIds) : null
  return markupsInDrawOrder({ id: page.id, markups: document.records.markups }).filter(
    (markup) =>
      markup.kind !== 'link' &&
      // Zones are written only by Include zones, as polygons (`zones.ts`; A7).
      markup.kind !== 'zone' &&
      (!statuses || statuses.has(markup.statusId)) &&
      (!layers || layers.has(markup.layerId)),
  )
}

/** Whether `pages` are every page of the source file in its own order. */
function isWholeFile(pages: readonly PdfPage[], sourcePageCount: number): boolean {
  return (
    pages.length === sourcePageCount && pages.every((page, index) => page.sourceIndex === index)
  )
}

/**
 * The exported file's bytes. `source` is the document's original PDF (not changed). Rejects with an
 * `AbortError` when `signal` aborts, and with an `Error` carrying the reason to show when the file
 * cannot be rewritten or no page is chosen.
 */
export async function exportPdfWithMarkups(
  document: PdfDocument,
  source: Uint8Array,
  options: PdfMarkupExportOptions,
): Promise<Uint8Array> {
  const { signal, onProgress } = options
  if (signal?.aborted) throw exportAbortError()
  const pages = exportPages(document, options.pageIds)
  if (!pages.length) throw new Error('No page is chosen for export.')

  let original: PDFDocument
  try {
    original = await PDFDocument.load(source, { updateMetadata: false })
  } catch {
    throw new Error(EXPORT_UNREADABLE_REASON)
  }
  const whole = isWholeFile(pages, original.getPageCount())
  // Include Auxx data: with annotations only.
  const auxx = options.mode === 'annotations' && options.includeAuxxData === true
  const hasOcrText =
    options.includeOcrText !== false &&
    !!options.ocrRunsByPage &&
    pages.some((page) => (options.ocrRunsByPage?.get(page.id)?.length ?? 0) > 0)
  // A file saved with Auxx data is rewritten without it.
  if (
    options.mode === 'none' &&
    whole &&
    !hasOcrText &&
    !document.records.outline?.length &&
    !original.catalog.has(pdfLib.PDFName.of(AUXX_DATA_KEY))
  )
    return source.slice()
  if (pages.some((page) => page.sourceIndex < 0 || page.sourceIndex >= original.getPageCount()))
    throw new Error('A page of this document is missing from its PDF.')

  // Imported annotations leave the exported pages before they are copied.
  const imported = options.mode === 'none' ? null : readImportedSource(pdfLib, original, document)
  // Earlier page versions travel in the Auxx data as a PDF of their pages, without the markups
  // the import took (as the exported pages).
  const versionIndexes = auxx ? (document.pageVersions ?? []).map((page) => page.sourceIndex) : []
  if (imported)
    stripImportedAnnotations(imported, [
      ...pages.map((page) => page.sourceIndex),
      ...versionIndexes,
    ])
  const sourceHadColumns = hasSourceColumns(original)
  // An owned form (form authoring, FA42, `owned-form.ts`): the file's form leaves the source before
  // pages are copied; only the fields written as the file had them (FA19) stay on its pages.
  const ownedForm: OwnedFormSourcePlan | null =
    options.mode !== 'none' && document.records.form
      ? prepareOwnedFormSource(original, document, new Set(pages.map((page) => page.id)))
      : null

  let doc: PDFDocument
  let copier: PageCopier | null = null
  if (whole) doc = original
  else {
    doc = await PDFDocument.create({ updateMetadata: false })
    const sourceIndexes = pages.map((page) => page.sourceIndex)
    await original.flush()
    copier = createPageCopier(original, doc, sourceIndexes)
    dropLeftOutDestinations(original, copier)
    const copies = copyPagesInto(original, doc, copier, sourceIndexes)
    carryLayers(original, doc, copier)
    carryAcroForm(original, doc, copier)
    rebuildOutline(original, doc, copier, copies)
  }
  writePageLabels(
    doc,
    pages.map((page) => page.label),
  )
  // The document's own outline (AS16) after the file's, as its own top-level branch.
  appendDocumentOutline(doc, document.records.outline, pages)
  if (signal?.aborted) throw exportAbortError()

  registerPdfFontkit(doc, fontkitModule)
  // One embedded subset per family face, only for faces a markup draws.
  const fontOf = fontByFace(familyFaceFonts(doc, options.fonts))
  // Form values (`form.ts`), or the owned form (FA42): before the markups, so a flattened field is
  // under them.
  if (ownedForm)
    await writeOwnedForm(doc, document, ownedForm, {
      mode: options.mode,
      pages,
      fontOf,
      auxx,
      carry: (object) => (copier ? copier.copier.copy(object) : object),
      // Formats, calculations, Tab order and linked values (`owned-form-hooks.ts`); the
      // caller's own hooks win key by key.
      hooks: {
        ...documentFormExportHooks(
          document,
          options.formLinkContext ?? { now: options.now ?? new Date() },
        ),
        ...options.formHooks,
      },
      // Buttons' images (FA28), each file embedded once.
      ...(document.records.form
        ? {
            images: await embedFormButtonImages(
              doc,
              document.records.form,
              options.assetBytes ?? (async () => null),
            ),
          }
        : {}),
    })
  else await writeExportForm(doc, document.records.formValues, options.mode, fontOf)
  if (signal?.aborted) throw exportAbortError()
  const now = options.now ?? new Date()
  const pictureOf = exportPictures(doc, options.assetBytes, {
    ...(options.imageEditor ? { editor: options.imageEditor } : {}),
    ...(options.reduceImagesAbovePpi ? { reduceAbovePpi: options.reduceImagesAbovePpi } : {}),
  })
  const placer = imported ? new ImportedPlacer(imported, doc, whole, copier?.copier) : null
  const untouchedOf = (markup: PdfMarkup) =>
    !!placer && !!markup.imported && !markup.imported.editedSinceImport
  const columns =
    options.mode === 'annotations' ? new ColumnsWriter(doc, document, sourceHadColumns) : null
  const layers = options.mode === 'annotations' ? new LayerGroups(doc, document) : null
  const outputIndex = new Map(pages.map((page, index) => [page.id, index]))
  const linkTargets: LinkExportTargets = {
    pageOf: (pageId) => {
      const index = outputIndex.get(pageId)
      return index === undefined ? null : doc.getPage(index)
    },
    fileNames: options.linkFileNames,
    beside: options.linkFilesBeside,
    ...(options.linkPages ? { pages: options.linkPages } : {}),
  }
  // The annotations of each written markup, for the Auxx data's digests.
  const written = auxx ? new Map<string, PDFDict[]>() : null
  // Include zones: each page's zones under its markups, on a "Zones" layer.
  let zonesOc: PDFRef | null = null
  const zonesLayer = () => (zonesOc ??= zonesContentGroup(doc))
  let ocrFont: PDFFont | undefined

  for (const [index, page] of pages.entries()) {
    if (signal?.aborted) throw exportAbortError()
    const target = doc.getPage(index)
    // The document's rotation is the page's (`/Rotate`); a turned page is written turned.
    if (normalizeRotation(target.getRotation().angle) !== page.rotation)
      target.setRotation(degrees(page.rotation))
    if (options.mode !== 'none') {
      const markups = [
        ...(options.includeZones ? zoneExportMarkups(document, page.id, now.toISOString()) : []),
        ...exportedMarkups(document, page, options),
      ]
      const space = pageSpace(pdfLibPageFrame(target))
      // Headers and footers: page content under the markups, in both markup modes.
      await writeHeaderFooters(doc, target, document, page, space, fontOf, now, options.author)
      if (options.mode === 'flattened')
        await flattenMarkups(doc, target, markups, space, fontOf, document, {
          pictureOf,
          notePopups: options.flattenNotePopups !== false,
          originalAppearance: (markup) =>
            placer && untouchedOf(markup) ? placer.originalAppearance(markup) : null,
        })
      else {
        const context: AddAnnotationContext = {
          doc,
          page: target,
          space,
          fontOf,
          statuses: document.markupStatuses,
          document,
          now,
          pictureOf,
        }
        await writePageAnnotations(context, page.id, markups, {
          placer,
          imported,
          columns: columns as ColumnsWriter,
          layers: layers as LayerGroups,
          zonesLayer,
          written,
        })
        for (const link of exportedLinks(document, page, options)) {
          const planned = link.imported
            ? imported?.planned.get(link.imported.annotationRef)
            : undefined
          const carry = link.imported ? editedCarry(doc, document, link, planned) : {}
          const ref = addLinkAnnotation(doc, target, space, link, linkTargets, carry)
          const dict = ref ? dictAt(doc.context, ref) : null
          const oc = dict ? (layers as LayerGroups).ocOf(link) : null
          if (dict && oc) dict.set(pdfLib.PDFName.of('OC'), oc)
          if (dict && written) {
            markAuxxAnnotations([dict], link.id)
            written.set(link.id, [dict])
          }
        }
        writePageViewports(
          doc,
          target,
          document.records.calibrations.filter((c) => c.pageId === page.id),
          space,
        )
      }
    }
    if (options.includeOcrText !== false) {
      const ocrRuns = options.ocrRunsByPage?.get(page.id)
      if (ocrRuns?.length) {
        ocrFont ??= await doc.embedFont(pdfLib.StandardFonts.Helvetica)
        await writeOcrTextLayer(doc, target, ocrRuns, ocrFont)
      }
    }
    onProgress?.(index + 1, pages.length)
  }
  columns?.writeCatalog()
  if (written)
    await writeAuxxData(doc, {
      document,
      pages,
      written,
      original,
      assetBytes: options.assetBytes,
    })
  else removeAuxxData(doc)
  if (signal?.aborted) throw exportAbortError()
  // Only the fields `form.ts` wrote get new appearances; pdf-lib would redraw others too.
  const bytes = await doc.save({ updateFieldAppearances: false })
  if (signal?.aborted) throw exportAbortError()
  return bytes
}

interface PageWriters {
  placer: ImportedPlacer | null
  imported: ImportedSource | null
  columns: ColumnsWriter
  layers: LayerGroups
  /** The "Zones" optional content group (Include zones), made on first use. */
  zonesLayer?: () => PDFRef
  /** With Auxx data: each written markup's annotations, filled by markup id (`auxx-data.ts`). */
  written?: Map<string, PDFDict[]> | null
}

/**
 * Writes one page's markups as annotations (drawing order): untouched imported markups as their
 * source annotation, the others as ours; then what every annotation carries beyond its kind
 * (Locked, `/OC`, custom values) and the page's groups.
 */
async function writePageAnnotations(
  context: AddAnnotationContext,
  pageId: string,
  markups: readonly PdfMarkup[],
  { placer, imported, columns, layers, zonesLayer, written: auxxWritten }: PageWriters,
): Promise<void> {
  const { doc, page, document } = context
  const written: ExportedAnnotation[] = []
  const untouched = new Set<string>()
  for (const markup of markups) {
    const before = annotationCount(page)
    const planned = markup.imported
      ? imported?.planned.get(markup.imported.annotationRef)
      : undefined
    const original = placer && markup.imported ? placer.originalDict(markup) : null
    let ref: PDFRef | null = null
    if (placer && original && !markup.imported?.editedSinceImport) {
      const withReplies = repliesAsImported(markup, planned)
      ref = placer.place(markup, page, withReplies)
      if (ref) {
        untouched.add(markup.id)
        const dict = dictAt(doc.context, ref) as PDFDict
        if (!withReplies) addReplies(context, markup, ref, rectOf(dict))
      }
    }
    if (!ref)
      ref = await addMarkupAnnotation(
        context,
        markup,
        markup.imported ? editedCarry(doc, document, markup, planned) : {},
      )
    const dict = dictAt(doc.context, ref)
    if (!dict) continue
    const isUntouched = untouched.has(markup.id)
    writeLocked(dict, markup)
    const sourceOc = !isUntouched && original ? original.get(pdfLib.PDFName.of('OC')) : undefined
    if (isUntouched) layers.write(dict, markup, true, planned)
    else {
      const oc =
        zonesLayer && isZoneExportMarkup(markup)
          ? zonesLayer()
          : layers.ocOf(markup, sourceOc && placer ? placer.carry(sourceOc) : undefined)
      if (oc) dict.set(pdfLib.PDFName.of('OC'), oc)
    }
    columns.write(dict, markup, isUntouched)
    written.push({ markup, ref, dict, nm: annotationNm(dict, markup) })
    if (auxxWritten) {
      const own = markupAnnotationsSince(doc, page, before)
      if (isZoneExportMarkup(markup)) markAuxxDerived(own)
      else {
        markAuxxAnnotations(own, markup.id)
        auxxWritten.set(markup.id, own)
      }
    }
  }
  writePageGroups(
    doc,
    document.records.groups.filter((group) => group.pageId === pageId),
    written,
    untouched,
  )
}

/** `/Rect` of an annotation (replies are placed at its corner). */
function rectOf(dict: PDFDict): [number, number, number, number] {
  const rect = dict.lookup(pdfLib.PDFName.of('Rect'))
  if (rect instanceof pdfLib.PDFArray && rect.size() >= 4) {
    const n = [0, 1, 2, 3].map((i) => {
      const v = rect.lookup(i)
      return v instanceof pdfLib.PDFNumber ? v.asNumber() : 0
    })
    return [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])]
  }
  return [0, 0, 0, 0]
}
