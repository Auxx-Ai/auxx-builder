/**
 * Project-aware document lookups for Compare, Overlay Pages, Align pages and Compare with previous
 * version: one resolver for "the documents the user can pick" and "a page's file and its page in
 * it", answering the session's PDFs exactly as before and the open project tabs' sheets as well.
 * Pure: the app hands it its session, its project tabs and the project's storage
 * (`src/pdf/app/document-source.ts`).
 *
 * **A project tab's pick document** stands for the tab's view (its id, the tab's: what the app
 * resolves) and is never edited or saved. Its pages are the sheets of the tab's scroll; each page
 * is labelled with its revision and issue, from the register, no file opened. Every earlier
 * revision of those sheets is there too, whether or not the view holds it (it does only while
 * records lie on it):
 *
 * - layout `versions` (Compare, Align pages, Compare with previous version): earlier revisions as
 *   the page's earlier versions (`pageVersions`, `previousVersionId`), as a slip sheet's are, so the
 *   dialogs list them as "(earlier version)" and never mark them;
 * - layout `pages` (Overlay Pages, which picks current pages only): each sheet's revisions as pages,
 *   oldest first, before its current one.
 *
 * The register's revision alignments, composed between any two revisions of a sheet
 * (`revisionTransformBetween`), are the pick document's page alignments, so the dialogs show them
 * and Compare and Overlay use them as they use a remembered alignment.
 *
 * **A page's file** (`pageFile`): a session PDF's source file and the page's `sourceIndex`; a
 * project page's sheet file from the project's storage (`getSheetFile`) at its page, or the member
 * PDF page a revision without a sheet file is. Read on demand, once per file per source; nothing is
 * written (SH6).
 */
import type { PageRef } from '../../persistence/page-ref'
import type { ProjectDocument } from '../../persistence/project-document'
import { type ProjectSheet, revisionLabel } from '../../persistence/project-register'
import type { PdfDocument, PdfPage, PdfPageIssue } from '../model/document'
import type {
  PdfAlignedPageRef,
  PdfPageAlignment,
  PdfSimilarityTransform,
} from '../model/page-alignment'
import { findPdfPage } from '../model/page-versions'
import { projectRegister, type RegisterPage } from '../store/project-pages'
import { hasOwnFile } from '../store/project-view-source'
import { revisionTransformBetween, type SheetRevisionPage } from '../store/sheet-revisions'
import { defaultAlignPagesRequest, type PdfAlignPagesRequest } from './align-pages-model'
import {
  type CompareOptions,
  type CompareRequest,
  defaultCompareOptions,
  defaultCompareRequest,
  previousVersionCompareRequest,
} from './compare-model'

/** A page's file: the bytes, the page in them (from 0) and the file's key (its asset id). */
export interface PageFile {
  bytes: Uint8Array
  pageIndex: number
  fileKey: string
}

/** An open project tab as the resolver reads it. */
export interface ProjectTabDocuments {
  /** The tab's id (`projectSheetsDocumentId`): the id its view carries. */
  documentId: string
  projectId: string
  project: ProjectDocument
  /** The tab's view (the scroll's sheets). */
  view: PdfDocument
  /** The store's `sheetRevisions`. */
  revisions(ref: PageRef): readonly SheetRevisionPage[]
}

export interface DocumentSourceInput {
  /** The session's open documents (their views), in tab order. */
  sessionDocuments: readonly PdfDocument[]
  /** A session document's source file (`PdfSession.fileBytes`); null when missing. */
  sessionFile(documentId: string): Promise<Uint8Array | null>
  /** The open project tabs. */
  projectTabs: readonly ProjectTabDocuments[]
  /** A sheet file's bytes from the project's storage; null when it is not stored. */
  sheetFile(projectId: string, sha256: string): Promise<Uint8Array | null>
}

/** How a pick document holds earlier revisions (see the file comment). */
export type PickLayout = 'versions' | 'pages'

/** A page of a project tab's pick document: its register revision. */
export interface ProjectPagePick {
  projectId: string
  /** The tab's id. */
  documentId: string
  sheet: ProjectSheet
  /** The revision's place among the sheet's, 0 oldest. */
  revisionIndex: number
  page: RegisterPage
}

/** Two revisions of one sheet of one project tab, older first. */
export interface RevisionPair {
  projectId: string
  sheetId: string
  olderIndex: number
  newerIndex: number
  /** The newer revision directly follows the older one. */
  consecutive: boolean
  /** Older page mm → newer page mm along the stored alignments; null: a link missing or failed. */
  transform: PdfSimilarityTransform | null
}

export interface DocumentSource {
  /** The session's documents, then each open project tab's pick document. */
  pickableDocuments(layout?: PickLayout): PdfDocument[]
  /** One of `pickableDocuments`, by id; null when it is not open. */
  document(documentId: string, layout?: PickLayout): PdfDocument | null
  /**
   * Whether `documentId` is open as a view with no file of its own (`hasOwnFile`: a project's
   * Sheets tab, its pages its sheet files'). Compare lists its regions and writes nothing there,
   * Overlay cannot save it as a PDF, and Align pages aligns its register revisions (asked of the
   * document, not of its id).
   */
  viewOnly(documentId: string): boolean
  /** The register revision a project tab's page is; null for any other page. */
  projectPage(documentId: string, pageId: string): ProjectPagePick | null
  /** The page's file and its page in it, read on demand; null when it cannot be read. */
  pageFile(documentId: string, pageId: string): Promise<PageFile | null>
  /** The two pages as revisions of one sheet (older before newer); null otherwise. */
  revisionPair(older: PdfAlignedPageRef, newer: PdfAlignedPageRef): RevisionPair | null
}

/** "A-201 Rev 3 (Bulletin 3)": a project page's label in a pick document. */
export function revisionPickLabel(
  pageLabel: string,
  sheet: ProjectSheet,
  revisionIndex: number,
  issue: PdfPageIssue | undefined,
): string {
  return `${pageLabel} ${revisionLabel(sheet, revisionIndex)}${issue ? ` (${issue.name})` : ''}`
}

const picks = new WeakMap<
  PdfDocument,
  Map<PickLayout, { project: ProjectDocument; doc: PdfDocument }>
>()

/** The pick document of `tab` in `layout` (memoized per view and project document). */
export function projectPickDocument(tab: ProjectTabDocuments, layout: PickLayout): PdfDocument {
  let byLayout = picks.get(tab.view)
  const kept = byLayout?.get(layout)
  if (kept && kept.project === tab.project) return kept.doc
  const doc = buildPickDocument(tab, layout)
  if (!byLayout) picks.set(tab.view, (byLayout = new Map()))
  byLayout.set(layout, { project: tab.project, doc })
  return doc
}

function buildPickDocument(tab: ProjectTabDocuments, layout: PickLayout): PdfDocument {
  const register = projectRegister(tab.project)
  const pages: PdfPage[] = []
  const versions: PdfPage[] = []
  const alignments: PdfPageAlignment[] = []
  const seen = new Set<string>()
  const earlierOf = new Map<string, readonly SheetRevisionPage[]>()
  const pick = (entry: SheetRevisionPage, sheet: ProjectSheet) => ({
    ...entry.page,
    label: revisionPickLabel(entry.page.label, sheet, entry.index, entry.issue),
  })
  // The sheets in the scroll's order: their revisions and the alignments between them first.
  for (const page of tab.view.pages) {
    const at = register.page(page.id)
    if (!at || seen.has(at.sheet.id)) continue
    seen.add(at.sheet.id)
    const revisions = tab.revisions(at.ref)
    earlierOf.set(at.sheet.id, revisions.slice(0, -1))
    for (let i = 0; i < revisions.length; i++)
      for (let j = i + 1; j < revisions.length; j++) {
        const transform = revisionTransformBetween(
          at.sheet,
          revisions[i].pageId,
          revisions[j].pageId,
        )
        if (!transform) continue
        alignments.push({
          id: `revision:${revisions[i].pageId}>${revisions[j].pageId}`,
          older: { documentId: tab.documentId, pageId: revisions[i].pageId },
          newerPageId: revisions[j].pageId,
          transform,
          points: [],
          residualMm: 0,
          createdAt: '',
        })
      }
  }
  const placed = new Set<string>()
  for (const page of tab.view.pages) {
    const at = register.page(page.id)
    if (!at) continue
    const earlier = earlierOf.get(at.sheet.id) ?? []
    const label = revisionPickLabel(page.label, at.sheet, at.revisionIndex, page.issue)
    if (layout === 'pages') {
      if (!placed.has(at.sheet.id))
        for (const entry of earlier)
          pages.push({ ...pick(entry, at.sheet), sourceIndex: pages.length })
      placed.add(at.sheet.id)
      pages.push({ ...page, label, sourceIndex: pages.length })
      continue
    }
    // The revision's own page has its earlier revisions as earlier versions.
    const previous = at.sectionPage === 0 ? earlier.at(-1) : undefined
    const { previousVersionId: _previous, ...rest } = page
    pages.push({ ...rest, label, ...(previous ? { previousVersionId: previous.pageId } : {}) })
    if (at.sectionPage !== 0 || placed.has(at.sheet.id)) continue
    placed.add(at.sheet.id)
    earlier.forEach((entry, i) => {
      versions.push({
        ...pick(entry, at.sheet),
        supersededBy: earlier[i + 1]?.pageId ?? page.id,
        ...(i > 0 ? { previousVersionId: earlier[i - 1].pageId } : {}),
        sourceIndex: 0,
      })
    })
  }
  pages.forEach((page, index) => {
    page.sourceIndex = index
  })
  versions.forEach((page, index) => {
    page.sourceIndex = pages.length + index
  })
  const { pageVersions: _versions, ...view } = tab.view
  return {
    ...view,
    source: { ...view.source, pageCount: pages.length + versions.length },
    pages,
    ...(versions.length ? { pageVersions: versions } : {}),
    records: { ...view.records, pageAlignments: alignments },
  }
}

/** The resolver over `input` (see the file comment). */
export function createDocumentSource(input: DocumentSourceInput): DocumentSource {
  const tabOf = (documentId: string) =>
    input.projectTabs.find((tab) => tab.documentId === documentId)
  const files = new Map<string, Promise<Uint8Array | null>>()
  const once = (key: string, read: () => Promise<Uint8Array | null>) => {
    let file = files.get(key)
    if (!file) {
      file = read().catch(() => null)
      files.set(key, file)
    }
    return file
  }
  const projectPage = (documentId: string, pageId: string): ProjectPagePick | null => {
    const tab = tabOf(documentId)
    const page = tab ? projectRegister(tab.project).page(pageId) : undefined
    return tab && page
      ? {
          projectId: tab.projectId,
          documentId,
          sheet: page.sheet,
          revisionIndex: page.revisionIndex,
          page,
        }
      : null
  }
  const documentOf = (documentId: string, layout: PickLayout = 'versions'): PdfDocument | null => {
    const tab = tabOf(documentId)
    if (tab) return projectPickDocument(tab, layout)
    return input.sessionDocuments.find((document) => document.documentId === documentId) ?? null
  }
  return {
    pickableDocuments: (layout = 'versions') => [
      ...input.sessionDocuments,
      ...input.projectTabs.map((tab) => projectPickDocument(tab, layout)),
    ],
    document: documentOf,
    viewOnly(documentId) {
      const document = documentOf(documentId)
      return !!document && !hasOwnFile(document)
    },
    projectPage,
    async pageFile(documentId, pageId) {
      const tab = tabOf(documentId)
      if (tab) {
        const page = projectRegister(tab.project).page(pageId)
        if (!page) return null
        const { sha256 } = page.revision
        // SG7: a revision on a member PDF's page (no sheet file) is not read.
        if (!sha256) return null
        const bytes = await once(sha256, () => input.sheetFile(tab.projectId, sha256))
        return bytes ? { bytes, pageIndex: page.sourceIndex, fileKey: sha256 } : null
      }
      const document = input.sessionDocuments.find((each) => each.documentId === documentId)
      const page = document && findPdfPage(document, pageId)
      if (!document || !page) return null
      const bytes = await once(`document:${documentId}`, () => input.sessionFile(documentId))
      return bytes ? { bytes, pageIndex: page.sourceIndex, fileKey: document.source.assetId } : null
    },
    revisionPair(older, newer) {
      if (older.documentId !== newer.documentId) return null
      const a = projectPage(older.documentId, older.pageId)
      const b = projectPage(newer.documentId, newer.pageId)
      if (!a || !b || a.sheet !== b.sheet || a.page.sectionPage || b.page.sectionPage) return null
      if (a.revisionIndex >= b.revisionIndex) return null
      return {
        projectId: a.projectId,
        sheetId: a.sheet.id,
        olderIndex: a.revisionIndex,
        newerIndex: b.revisionIndex,
        consecutive: b.revisionIndex === a.revisionIndex + 1,
        transform: revisionTransformBetween(a.sheet, older.pageId, newer.pageId),
      }
    },
  }
}

/**
 * The request `Document › Compare…` opens on: on a project tab the page against its revision before
 * (from the register, whether or not the view holds it), else as for a PDF (`defaultCompareRequest`).
 */
export function defaultCompareRequestOf(
  source: DocumentSource,
  activeId: string,
  pageId: string | null,
  options: CompareOptions = defaultCompareOptions(),
): CompareRequest | null {
  const active = source.document(activeId)
  if (active && pageId && source.viewOnly(activeId)) {
    const previous = previousVersionCompareRequest(active, pageId, options)
    if (previous) return previous
  }
  return defaultCompareRequest(source.pickableDocuments(), activeId, pageId, options)
}

/** Where Align pages goes for a pair. */
export type AlignPagesRoute =
  /** Pages of PDFs: the Align pages dialog, saving a page alignment on the newer PDF. */
  | { kind: 'pages'; request: PdfAlignPagesRequest }
  /** A sheet's revision and the one before it: the register's revision alignment. */
  | { kind: 'revision'; target: { projectId: string; sheetId: string; pageId: string } }
  | { kind: 'refused'; message: string }

export const ALIGN_PAGES_PROJECT_REFUSALS = Object.freeze({
  pair: 'On project sheets, Align pages aligns a revision of a sheet with the revision before it. Pick two revisions of one sheet, one after the other.',
  first: (label: string) => `${label} has no earlier revision to align with.`,
})

/**
 * The documents the Align pages dialog picks from (PS-7 decision 2): `open` without the project
 * tabs. A page alignment is saved on a PDF and names the older page's document, so a project's
 * sheets are never offered there: their revisions are aligned in the register (`alignPagesRoute`),
 * and nothing is saved naming a Sheets tab.
 */
export function alignPagesDocuments(open: readonly PdfDocument[]): PdfDocument[] {
  return open.filter(hasOwnFile)
}

/** Where Align pages goes for `request` (see `AlignPagesRoute`). */
export function alignPagesRoute(
  source: DocumentSource,
  request: PdfAlignPagesRequest,
): AlignPagesRoute {
  if (!source.viewOnly(request.older.documentId) && !source.viewOnly(request.newer.documentId))
    return { kind: 'pages', request }
  const pair = source.revisionPair(request.older, request.newer)
  if (!pair?.consecutive) return { kind: 'refused', message: ALIGN_PAGES_PROJECT_REFUSALS.pair }
  return {
    kind: 'revision',
    target: { projectId: pair.projectId, sheetId: pair.sheetId, pageId: request.newer.pageId },
  }
}

/**
 * `Document › Align pages…`: on a project tab the page's revision with the one before it (the
 * register's revision alignment), else the Align pages dialog on its default pair.
 */
export function defaultAlignPagesRoute(
  source: DocumentSource,
  activeId: string,
  pageId: string | null,
): AlignPagesRoute | null {
  if (!source.viewOnly(activeId)) {
    const request = defaultAlignPagesRequest(source.pickableDocuments(), activeId, pageId)
    return request ? { kind: 'pages', request } : null
  }
  const active = source.document(activeId)
  const page = active?.pages.find((each) => each.id === pageId) ?? active?.pages[0]
  if (!active || !page) return null
  const previous = previousVersionCompareRequest(active, page.id)
  if (!previous) {
    const at = source.projectPage(activeId, page.id)
    return {
      kind: 'refused',
      message: ALIGN_PAGES_PROJECT_REFUSALS.first(at?.sheet.number ?? page.label),
    }
  }
  return alignPagesRoute(source, { older: previous.older, newer: previous.newer })
}
