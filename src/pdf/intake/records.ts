/**
 * A received volume's annotations as sheet records (in a project, data lives in the project, not in
 * the PDF). The volume's annotations are read once from the loaded volume (pdf-lib,
 * `readDocumentAnnotations`) and imported as the PDF import does (`planPdfImport`,
 * `finishPdfImport`), over a view of the volume whose page ids are placeholders. The imported
 * annotations are then taken off the volume's pages (`removeImportedAnnotations`, the drawing
 * copy's removal) **before** the split, so each sheet file is itself the drawing, without the
 * annotations its records now hold: no drawing copy (PS-5 decision).
 *
 * Once a sheet file is written and its SHA-256 known, `sheetFileRecords` gives that file's records
 * with the placeholders replaced by the file's page ids (`sheetFilePageId`), as `SheetRecords`
 * content for `ProjectSheetStorage.saveRecords`.
 *
 * - **Links** (`/Link`) are not imported: they stay in the file under the split's rules (a link to
 *   a page of the same file kept, others dropped); links between sheets are callouts'.
 * - **Setup:** the import runs over the project's setup (`options.setup`), so a layer, status or
 *   column of a name the project has is the project's (by id); what the import adds (layers,
 *   statuses, custom columns, placeholder conditions and their folder) is returned (`setup`) and
 *   joins the project's setup with the register (`mergeImportedSetup`); markups name it by id.
 */
import * as PdfLib from 'pdf-lib'
import type { PdfRawAnnotationFile } from '../../integrations/pdf/annotations'
import { readDocumentAnnotations } from '../../integrations/pdf/annotations'
import type { SheetRecordsContent } from '../../persistence/project-sheet-storage'
import { sheetFilePageId } from '../../persistence/sheet-file-ref'
import { removeImportedAnnotations } from '../import/drawing-copy'
import {
  extractImportAssets,
  finishPdfImport,
  type PdfImportAsset,
  type PdfImportSummary,
  planPdfImport,
} from '../import'
import { importedAnnotationRefs } from '../import/drawing-copy'
import type { PdfCalibration } from '../model/calibration'
import { PDF_SCHEMA_VERSION, type PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import type { ImportedSetup } from '../store/project-setup'
import type { ProjectSheetSetup } from '../store/project-types'
import type { SplitSource } from '../volume-split/write'

/** The placeholder page id of volume page `index` until its file's SHA-256 is known. */
const placeholder = (index: number) => `intake-page-${index}-x`
const PLACEHOLDER = /intake-page-(\d+)-x/g

interface PageRecords {
  markups: PdfMarkup[]
  groups: PdfMarkupGroup[]
  calibrations: PdfCalibration[]
}

/** What the volume's annotations became. */
export interface VolumeRecords {
  /** By volume page (from 0): the records on it, with placeholder page ids. */
  byPage: ReadonlyMap<number, PageRecords>
  /** Bytes the imported stamps and images need, for the asset store. */
  assets: PdfImportAsset[]
  /**
   * The setup the imported markups name: the layers, statuses and columns of the setup the import
   * ran over with its own added, the placeholder conditions and their folder.
   */
  setup: ImportedSetup
  summary: PdfImportSummary
  /** Annotations taken off the volume's pages before the split. */
  removed: number
}

/** The volume's annotations without its links (see the file comment). */
function withoutLinks(raw: PdfRawAnnotationFile): PdfRawAnnotationFile {
  return {
    ...raw,
    pages: raw.pages.map((page) => ({
      ...page,
      annotations: page.annotations.filter((annotation) => annotation.subtype !== 'Link'),
    })),
  }
}

/**
 * Imports the annotations of the loaded volume `source` (its file `bytes`, for the stamps' and
 * images' bytes) and takes them off its pages; null when it has none to import (nothing changed).
 * `pages` are the volume's page sizes in order.
 */
export async function importVolumeRecords(
  source: SplitSource,
  bytes: Uint8Array,
  pages: readonly { widthMm: number; heightMm: number; rotation: number }[],
  options: { now?: Date; setup?: ProjectSheetSetup } = {},
): Promise<VolumeRecords | null> {
  const raw = withoutLinks(readDocumentAnnotations(PdfLib, source.pdf))
  if (
    !raw.pages.some((page) => page.annotations.some((annotation) => annotation.subtype !== 'Popup'))
  )
    return null
  const base = createPdfDocument({
    assetId: '0'.repeat(64),
    fileName: 'volume.pdf',
    byteLength: bytes.byteLength,
    pageCount: pages.length,
    pages: pages.map((page, sourceIndex) => ({ sourceIndex, ...page })),
  })
  const setup = options.setup
  const view: PdfDocument = {
    ...base,
    pages: base.pages.map((page) => ({ ...page, id: placeholder(page.sourceIndex) })),
    ...(setup
      ? {
          markupStatuses: structuredClone(setup.markupStatuses),
          layers: structuredClone(setup.layers),
          records: {
            ...structuredClone(setup.records),
            markups: [],
            groups: [],
            calibrations: [],
          },
        }
      : {}),
  }
  const plan = planPdfImport(view, raw, options.now ? { now: options.now } : {})
  if (!plan.markups.length && !plan.calibrations.length) return null
  const assets = await extractImportAssets(bytes, plan.assetNeeds)
  const result = finishPdfImport(plan, assets)
  const byPage = new Map<number, PageRecords>()
  const pageOf = (pageId: string) => {
    const index = Number(/^intake-page-(\d+)-x$/.exec(pageId)?.[1] ?? Number.NaN)
    let records = byPage.get(index)
    if (!records) byPage.set(index, (records = { markups: [], groups: [], calibrations: [] }))
    return records
  }
  for (const markup of result.markups) pageOf(markup.pageId).markups.push(markup)
  for (const group of result.groups) pageOf(group.pageId).groups.push(group)
  for (const calibration of result.calibrations)
    pageOf(calibration.pageId).calibrations.push(calibration)
  const refs = importedAnnotationRefs(result.markups)
  const removed = refs.length
  removeImportedAnnotations(source.pdf, refs)
  return {
    byPage,
    assets: result.assets,
    setup: {
      layers: result.layers,
      markupStatuses: result.markupStatuses,
      customColumns: result.customColumns,
      missingConditions: result.missingConditions,
      missingConditionsFolder: result.missingConditionsFolder,
    },
    summary: result.summary,
    removed,
  }
}

/**
 * The records of the sheet file `sha256` holding the volume's pages `sourceIndexes` (in file
 * order), with its page ids; null when none of its pages has any.
 */
export function sheetFileRecords(
  records: VolumeRecords | null,
  sha256: string,
  sourceIndexes: readonly number[],
): SheetRecordsContent | null {
  if (!records) return null
  const held = sourceIndexes.flatMap((index) => {
    const page = records.byPage.get(index)
    return page ? [page] : []
  })
  if (!held.length) return null
  const inFile = new Map(sourceIndexes.map((index, at) => [index, at]))
  // Every placeholder (a markup's page, a group's, a calibration's, a reference in a markup) to
  // the file's page id, in one pass over the JSON.
  const json = JSON.stringify({
    markups: held.flatMap((page) => page.markups),
    groups: held.flatMap((page) => page.groups),
    calibrations: held.flatMap((page) => page.calibrations),
  }).replace(PLACEHOLDER, (whole, index: string) => {
    const at = inFile.get(Number(index))
    return at === undefined ? whole : sheetFilePageId(sha256, at)
  })
  const content = JSON.parse(json) as Pick<
    SheetRecordsContent,
    'markups' | 'groups' | 'calibrations'
  >
  return { pdfSchemaVersion: PDF_SCHEMA_VERSION, setupRevision: 0, ...content }
}

/** An import summary of records that were not imported from annotations (`documentVolumeRecords`). */
const notImported = (records: PageRecords): PdfImportSummary => ({
  annotations: 0,
  markups: records.markups.length,
  byKind: {},
  comments: 0,
  statuses: 0,
  groups: records.groups.length,
  calibrations: records.calibrations.length,
  ownScales: 0,
  customColumns: 0,
  kept: [],
  droppedKeys: {},
})

/**
 * A document's own records as `VolumeRecords` (Add to project), for intake's `records` hook: volume
 * page `i` is the document's page `pageIds[i]`, and every mention of that page id in the records (a
 * markup's page, a group's, a calibration's, a reference inside a markup) becomes the placeholder
 * of volume page `i`, so `sheetFileRecords` maps it to the sheet file's page id. Records on pages
 * not listed are left out. No assets (the document's files are in the asset store already) and
 * nothing removed from the volume.
 */
export function documentVolumeRecords(
  records: PageRecords,
  pageIds: readonly string[],
  setup: VolumeRecords['setup'],
): VolumeRecords {
  const listed = new Set(pageIds)
  const on = (record: { pageId: string }) => listed.has(record.pageId)
  const kept: PageRecords = {
    markups: records.markups.filter(on),
    groups: records.groups.filter(on),
    calibrations: records.calibrations.filter(on),
  }
  // Page ids are unique random ids: a rewrite of the quoted ids in the JSON is exact.
  let json = JSON.stringify(kept)
  pageIds.forEach((pageId, index) => {
    json = json.split(`"${pageId}"`).join(`"${placeholder(index)}"`)
  })
  const placed = JSON.parse(json) as PageRecords
  const byPage = new Map<number, PageRecords>()
  const pageOf = (pageId: string) => {
    const index = Number(/^intake-page-(\d+)-x$/.exec(pageId)?.[1] ?? Number.NaN)
    let held = byPage.get(index)
    if (!held) byPage.set(index, (held = { markups: [], groups: [], calibrations: [] }))
    return held
  }
  for (const markup of placed.markups) pageOf(markup.pageId).markups.push(markup)
  for (const group of placed.groups) pageOf(group.pageId).groups.push(group)
  for (const calibration of placed.calibrations)
    pageOf(calibration.pageId).calibrations.push(calibration)
  return { byPage, assets: [], setup, summary: notImported(kept), removed: 0 }
}
