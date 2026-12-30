/**
 * Export as PDF from the project store ("Export as PDF writes a project store's records into a file
 * as annotations plus `/AuxxData`").
 *
 * The chosen sheets (a scroll filter, page references, or the store's scroll) at their current
 * revision are written into **one** PDF, or one PDF per sheet, through the PDF export
 * (`exportPdfWithMarkups`, with annotations and Auxx data), so the file reopens in Auxx PDF with its
 * takeoff and can be added to another project (`add-to-project.ts`).
 *
 * - **Batches.** Sheets are loaded `PROJECT_EXPORT.batch` at a time (`store.load`, then
 *   `store.viewOf` of the batch); the batch's records and pages are taken out and the next batch
 *   loaded, so the store's LRU (`PROJECT_STORE.keptSheets`) never pins the whole register.
 * - **The document** is built from the views: the chosen current pages renumbered 0..k−1 over the
 *   merged source (one page per sheet, copied with pdf-lib from page `sourceIndex` of each sheet
 *   file, normally 0), sizes and rotation from the copied page; subject and style already resolved
 *   from the conditions by the view (SH10); no earlier page versions.
 * - **Earlier revisions.** Records lying on an earlier revision of a sheet are mapped onto its
 *   current revision through `alignment`; without it, or when it answers null, they are left out
 *   (they do not show on the current sheet) and counted.
 * - **Never the received volume (SH6):** only the register revisions' sheet files are read
 *   (`sheetFile`, by SHA-256); a library volume (`role: 'source'`) is never a source.
 * - **Imported annotation references** (`markup.imported`) name objects of the file the records
 *   were imported from (a received volume, a library PDF), not of the merged file: they are
 *   dropped, and every markup is written as Auxx's own annotation.
 * - **Spec sections** (`kind: 'spec'`): every page of the section's file is written, the first with
 *   the view's page, the others after it with their sheet file page ids (`sheetFilePageId`, the ids
 *   the view shows them by, which records on them name) and labels "092900 (2)".
 *
 * Loads pdf-lib (through the export); the app imports this module lazily (`mode-entry.ts`).
 */
import * as PdfLib from 'pdf-lib'
import { pageFrameOf } from '../../integrations/pdf/annotations'
import type { PdfFontSource } from '../../integrations/pdf/fonts'
import { normalizeRotation, pageSizeMm } from '../../integrations/pdf/page-geometry'
import type { PageRef } from '../../persistence/page-ref'
import type { ProjectDocument } from '../../persistence/project-document'
import { SET_DISCIPLINE_LABELS } from '../../persistence/set-disciplines'
import { sheetFileOfPage, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { exportPdfWithMarkups } from '../export/export-pdf'
import { exportAbortError, type PdfMarkupExportOptions } from '../export/options'
import { sha256Hex } from '../import'
import type { PdfDocument, PdfPage } from '../model/document'
import { projectRegister, type RegisterPage, scrollPages } from '../store/project-pages'
import { setupOfView } from '../store/project-setup'
import type { ProjectSheetStore } from '../store/project-store'
import type { ProjectScrollFilter, ProjectSheetSetup } from '../store/project-types'
import { type SheetRecordSet, sheetDocument, sheetDocumentPage } from '../store/sheet-page-document'
import { exportSetFileNames } from './export-set'
import { projectLinkPages } from './export-link-pages'

/** Adjustable policy of Export as PDF from a project. */
export const PROJECT_EXPORT = Object.freeze({
  /** Sheets loaded and taken out per step (under the store's `keptSheets`, 200). */
  batch: 100,
})

export type { SheetRecordSet } from '../store/sheet-page-document'

/**
 * Maps the records lying on an earlier revision of a sheet onto its current revision (`PS-9`
 * provides it); null: they cannot be mapped (left out).
 */
export type ProjectExportAlignment = (
  input: { sheetId: string; fromPageId: string; toPageId: string } & SheetRecordSet,
) => SheetRecordSet | null

/** What of the PDF export's options a project export takes (the rest it sets itself). */
export type ProjectExportWriteOptions = Partial<
  Omit<
    PdfMarkupExportOptions,
    'pageIds' | 'fonts' | 'assetBytes' | 'now' | 'signal' | 'onProgress' | 'linkFilesBeside'
  >
>

/** Which sheets to export: a scroll filter, page references (their sheets), or the store's scroll. */
export type ProjectExportSheets = { filter: ProjectScrollFilter } | { refs: readonly PageRef[] }

export interface ProjectExportProgress {
  /** `loading`: sheets loaded and taken out; `writing`: pages of a file written. */
  stage: 'loading' | 'writing'
  done: number
  total: number
}

export interface ProjectExportInput {
  store: Pick<ProjectSheetStore, 'ready' | 'load' | 'viewOf' | 'scroll' | 'unreadable'>
  /** The project document now (its register and name; the store's `project()`). */
  project(): ProjectDocument
  /** A sheet file's bytes by SHA-256 (`ProjectSheetStorage.getSheetFile`); null when missing. */
  sheetFile(sha256: string): Promise<Uint8Array | null>
  fonts: PdfFontSource
  /** The files stamps and images draw (`PdfMarkupExportOptions.assetBytes`). */
  assetBytes?: (assetId: string) => Promise<Uint8Array | null>
  /** Absent: the store's scroll. */
  sheets?: ProjectExportSheets
  /** One PDF (default) or one per sheet. */
  split?: 'one' | 'perSheet'
  alignment?: ProjectExportAlignment
  /**
   * The export's options (File › Export PDF…'s mode, statuses, layers, zones, images, links);
   * absent: with annotations and the Auxx data, every status and layer.
   */
  options?: ProjectExportWriteOptions
  /** Default `PROJECT_EXPORT.batch`. */
  batchSize?: number
  now?: Date
  signal?: AbortSignal
  onProgress?(progress: ProjectExportProgress): void
}

/** A written file. */
export interface ProjectExportFile {
  /** A safe, unique file name with `.pdf`. */
  name: string
  bytes: Uint8Array
  /** Its sheets, in page order. */
  sheetIds: string[]
}

export interface ProjectExportResult {
  files: ProjectExportFile[]
  /** Sheets left out, with why. */
  skipped: { sheetId: string; number: string; reason: string }[]
  /** Sheets whose records could not be read: written without records. */
  unreadable: string[]
  /** Records on earlier revisions mapped onto the current one (`alignment`). */
  mappedRecords: number
  /** Records on earlier revisions left out (no alignment, or it answered null). */
  droppedRecords: number
}

/** The pages after the first of a spec section's file, as export pages (ids as the view's). */
function specPages(
  page: RegisterPage,
  viewPage: PdfPage,
  sha256: string,
  first: number,
  pdfPages: readonly PdfLib.PDFPage[],
  sourceIndexOf: (index: number) => number,
): PdfPage[] {
  if (page.sheet.kind !== 'spec') return []
  return pdfPages.map((pdfPage, index) =>
    exportPage(
      {
        ...viewPage,
        id: sheetFilePageId(sha256, first + index + 1),
        label: `${page.sheet.number} (${first + index + 2})`,
        scaleRegions: [],
      },
      sourceIndexOf(index),
      pdfPage,
    ),
  )
}

const sheetName = (page: RegisterPage) =>
  [page.sheet.number, page.sheet.title].filter((part) => part?.trim()).join(' ') || page.sheet.id

/** The current pages to export, in order (see `ProjectExportInput.sheets`). */
function chosenPages(
  input: Pick<ProjectExportInput, 'store' | 'sheets'>,
  project: ProjectDocument,
): RegisterPage[] {
  const register = projectRegister(project)
  const sheets = input.sheets
  if (sheets && 'filter' in sheets) return scrollPages(register, sheets.filter)
  const refs = sheets ? sheets.refs : input.store.scroll()
  const seen = new Set<string>()
  const pages: RegisterPage[] = []
  for (const ref of refs) {
    const sheetId = ref.sheetId ?? register.page(ref.pageId)?.sheet.id
    if (!sheetId || seen.has(sheetId)) continue
    const current = register.revisions(sheetId).at(-1)
    if (!current) continue
    seen.add(sheetId)
    pages.push(current)
  }
  return pages
}

/** The file name of the one PDF: the project's name, with the filter's discipline when one. */
function projectFileBase(project: ProjectDocument, sheets: ProjectExportSheets | undefined) {
  const name = project.name.trim() || 'Project'
  const disciplines = sheets && 'filter' in sheets ? (sheets.filter.disciplines ?? []) : []
  return disciplines.length === 1 ? `${name} ${SET_DISCIPLINE_LABELS[disciplines[0]!]}` : name
}

/**
 * The records of a batch's view by sheet: those on the current pages as they are, those on an
 * earlier revision mapped through `alignment` (or counted as dropped).
 */
function batchRecords(
  view: PdfDocument,
  batch: readonly RegisterPage[],
  project: ProjectDocument,
  alignment: ProjectExportAlignment | undefined,
  counts: { mapped: number; dropped: number },
): Map<string, SheetRecordSet> {
  const register = projectRegister(project)
  const chosen = new Map(batch.map((page) => [page.sheet.id, page]))
  const bySheet = new Map<string, SheetRecordSet>()
  const earlier = new Map<string, { sheetId: string; fromPageId: string } & SheetRecordSet>()
  const empty = (): SheetRecordSet => ({ markups: [], groups: [], calibrations: [] })
  const bucket = (pageId: string): SheetRecordSet | null => {
    const page = register.page(pageId)
    const current = page ? chosen.get(page.sheet.id) : undefined
    if (!page || !current) return null
    if (page.revision.pageId === current.revision.pageId) {
      let held = bySheet.get(page.sheet.id)
      if (!held) bySheet.set(page.sheet.id, (held = empty()))
      return held
    }
    let held = earlier.get(pageId)
    if (!held)
      earlier.set(pageId, (held = { sheetId: page.sheet.id, fromPageId: pageId, ...empty() }))
    return held
  }
  for (const markup of view.records.markups) bucket(markup.pageId)?.markups.push(markup)
  for (const group of view.records.groups) bucket(group.pageId)?.groups.push(group)
  for (const calibration of view.records.calibrations)
    bucket(calibration.pageId)?.calibrations.push(calibration)

  for (const records of earlier.values()) {
    const size = records.markups.length + records.groups.length + records.calibrations.length
    const toPageId = chosen.get(records.sheetId)!.revision.pageId
    const mapped = alignment?.({ ...records, toPageId }) ?? null
    if (!mapped) {
      counts.dropped += size
      continue
    }
    let held = bySheet.get(records.sheetId)
    if (!held) bySheet.set(records.sheetId, (held = empty()))
    const onto = <T extends { pageId: string }>(record: T): T => ({ ...record, pageId: toPageId })
    held.markups.push(...mapped.markups.map(onto))
    held.groups.push(...mapped.groups.map(onto))
    held.calibrations.push(...mapped.calibrations.map(onto))
    counts.mapped += mapped.markups.length + mapped.groups.length + mapped.calibrations.length
  }
  return bySheet
}

/** The export's document (`sheetDocument`). */
const exportDocument = sheetDocument

/** The page entry of a sheet in the export: the view's, placed and sized as the copied page. */
function exportPage(viewPage: PdfPage, sourceIndex: number, pdfPage: PdfLib.PDFPage): PdfPage {
  const size = pageSizeMm(pageFrameOf(PdfLib, pdfPage))
  return {
    ...sheetDocumentPage(viewPage, sourceIndex),
    widthMm: size.widthMm,
    heightMm: size.heightMm,
    rotation: normalizeRotation(pdfPage.getRotation().angle),
  }
}

/** Writes the chosen sheets (see the file comment). Rejects with an `AbortError` when cancelled. */
export async function exportProjectPdf(input: ProjectExportInput): Promise<ProjectExportResult> {
  const { store, signal } = input
  const check = () => {
    if (signal?.aborted) throw exportAbortError()
  }
  await store.ready
  check()
  const project = input.project()
  const pages = chosenPages(input, project)
  if (!pages.length) throw new Error('No sheet is chosen for export.')
  const split = input.split ?? 'one'
  const batchSize = Math.max(1, input.batchSize ?? PROJECT_EXPORT.batch)
  const exportOptions: PdfMarkupExportOptions = {
    mode: 'annotations',
    includeAuxxData: true,
    ...input.options,
    fonts: input.fonts,
    ...(input.assetBytes ? { assetBytes: input.assetBytes } : {}),
    ...(input.now ? { now: input.now } : {}),
    ...(signal ? { signal } : {}),
  }
  const result: ProjectExportResult = {
    files: [],
    skipped: [],
    unreadable: [],
    mappedRecords: 0,
    droppedRecords: 0,
  }
  const counts = { mapped: 0, dropped: 0 }
  const perSheetNames = exportSetFileNames(
    pages.map((page) => ({
      documentId: page.sheet.id,
      fileName: sheetName(page),
      name: sheetName(page),
    })),
  )

  // One PDF: the merged source and the document's parts, filled batch by batch.
  const merged = split === 'one' ? await PdfLib.PDFDocument.create({ updateMetadata: false }) : null
  const mergedPages: PdfPage[] = []
  const mergedRecords: SheetRecordSet = { markups: [], groups: [], calibrations: [] }
  const mergedSheets: string[] = []
  let setup: ProjectSheetSetup | null = null
  let revisionId = ''

  for (let start = 0; start < pages.length; start += batchSize) {
    check()
    const batch = pages.slice(start, start + batchSize)
    await store.load(batch.map((page) => page.sheet.id))
    check()
    const view = store.viewOf(batch.map((page) => page.ref))
    setup ??= setupOfView(view)
    revisionId ||= view.revisionId
    const unreadable = new Set(store.unreadable().map((entry) => entry.sheetId))
    const records = batchRecords(view, batch, project, input.alignment, counts)
    const viewPages = new Map(view.pages.map((page) => [page.id, page]))

    for (const page of batch) {
      check()
      const skip = (reason: string) =>
        result.skipped.push({ sheetId: page.sheet.id, number: page.sheet.number, reason })
      const viewPage = viewPages.get(page.revision.pageId)
      const file =
        sheetFileOfPage(page.revision.documentId, page.revision.pageId) ??
        (page.revision.sha256 ? { sha256: page.revision.sha256, sourceIndex: 0 } : null)
      const bytes = file ? await input.sheetFile(file.sha256) : null
      if (!viewPage || !file || !bytes) {
        skip(`${page.sheet.number}: its sheet file is missing`)
        continue
      }
      let source: PdfLib.PDFDocument
      try {
        source = await PdfLib.PDFDocument.load(bytes, { updateMetadata: false })
      } catch {
        skip(`${page.sheet.number}: its sheet file cannot be read`)
        continue
      }
      if (file.sourceIndex >= source.getPageCount()) {
        skip(`${page.sheet.number}: its page is missing from its sheet file`)
        continue
      }
      // A spec section: every page of its file after the sheet's own.
      const more =
        page.sheet.kind === 'spec'
          ? Array.from(
              { length: source.getPageCount() - file.sourceIndex - 1 },
              (_, i) => file.sourceIndex + 1 + i,
            )
          : []
      if (unreadable.has(page.sheet.id)) result.unreadable.push(page.sheet.id)
      const own = (unreadable.has(page.sheet.id) ? null : records.get(page.sheet.id)) ?? {
        markups: [],
        groups: [],
        calibrations: [],
      }

      if (merged) {
        const [copied, ...rest] = await merged.copyPages(source, [file.sourceIndex, ...more])
        merged.addPage(copied)
        mergedPages.push(exportPage(viewPage, mergedPages.length, copied!))
        for (const added of rest) merged.addPage(added)
        const at = mergedPages.length
        mergedPages.push(
          ...specPages(page, viewPage, file.sha256, file.sourceIndex, rest, (i) => at + i),
        )
        mergedRecords.markups.push(...own.markups)
        mergedRecords.groups.push(...own.groups)
        mergedRecords.calibrations.push(...own.calibrations)
        mergedSheets.push(page.sheet.id)
        continue
      }
      // One file per sheet: the sheet file itself is the source.
      const name = perSheetNames.get(page.sheet.id)!
      const entry = exportPage(viewPage, file.sourceIndex, source.getPage(file.sourceIndex))
      const document = exportDocument({
        documentId: page.sheet.id,
        name: name.replace(/\.pdf$/i, ''),
        revisionId: view.revisionId,
        source: {
          assetId: file.sha256,
          fileName: name,
          byteLength: bytes.byteLength,
          pageCount: source.getPageCount(),
        },
        pages: [
          entry,
          ...specPages(
            page,
            viewPage,
            file.sha256,
            file.sourceIndex,
            more.map((index) => source.getPage(index)),
            (i) => more[i],
          ),
        ],
        setup,
        records: own,
      })
      const written = await exportPdfWithMarkups(document, bytes, {
        ...exportOptions,
        // Links to other sheets name their files.
        linkPages: projectLinkPages(project.sheets, perSheetNames),
      })
      result.files.push({ name, bytes: written, sheetIds: [page.sheet.id] })
      input.onProgress?.({ stage: 'writing', done: result.files.length, total: pages.length })
    }
    input.onProgress?.({
      stage: 'loading',
      done: Math.min(start + batchSize, pages.length),
      total: pages.length,
    })
  }

  if (merged && setup) {
    if (!mergedPages.length) throw new Error('No sheet could be exported: their files are missing.')
    check()
    const sourceBytes = await merged.save()
    const name = exportSetFileNames([
      { documentId: 'project', fileName: projectFileBase(project, input.sheets), name: '' },
    ]).get('project')!
    const document = exportDocument({
      documentId: project.documentId,
      name: name.replace(/\.pdf$/i, ''),
      revisionId,
      source: {
        assetId: await sha256Hex(sourceBytes),
        fileName: name,
        byteLength: sourceBytes.byteLength,
        pageCount: mergedPages.length,
      },
      pages: mergedPages,
      setup,
      records: mergedRecords,
    })
    const written = await exportPdfWithMarkups(document, sourceBytes, {
      ...exportOptions,
      // Links to earlier revisions go to the current sheet (after the request's options, as in one
      // file per sheet, so a store export always follows them).
      linkPages: projectLinkPages(project.sheets),
      onProgress: (done, total) => input.onProgress?.({ stage: 'writing', done, total }),
    })
    result.files.push({ name, bytes: written, sheetIds: mergedSheets })
  }
  result.mappedRecords = counts.mapped
  result.droppedRecords = counts.dropped
  return result
}
