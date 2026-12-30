/**
 * Seam 1 in project mode: a **valid** `PdfDocument` of some sheets (`buildProjectView`), as
 * `boardPageDocument` builds a board's page. It holds:
 *
 * - the page entries of the whole scroll (and of any sheet asked for outside it), `sourceIndex`
 *   renumbered 0..n−1 over a synthetic `source` (`validatePdfDocument` refuses a repeated source
 *   page, and every sheet file's page is its `sourceIndex` 0); a spec section's every page
 *   (`sheetPagesOf`: once its file's page count is known, and always the pages its records lie on);
 * - the records of the loaded sheets among them, settled (`settleSheetRecords`: lazy cascades,
 *   resolved subject and style), in the project-wide order (SH12: the sheet's place in the
 *   register, then the record's place on the sheet); earlier revisions those records lie on as
 *   earlier page versions;
 * - the project's full setup, so `reconcile` drops no reference and the validation finds every one;
 * - records drawn on an earlier revision shown on the current one through the register's revision
 *   alignments (`mapSheetRecords`); only those whose alignment failed or is not made yet keep their
 *   earlier page version;
 * - records left over on a page that is not their sheet's in the register, on that page as the
 *   sheet's earliest page version (flagged, never moved);
 * - records a Delete of an issue moved unchanged for want of an alignment (IO18), flagged while
 *   they lie where it put them (`unaligned`, kept by the store for the session).
 *
 * Which sheets a view holds records of, and what each held, is kept beside it (`projectViewMeta`),
 * so `applyView` diffs only those sheets: a sheet that is not loaded is not a sheet without records.
 *
 * **A set as issued**: `pages` may hold a sheet's earlier revision (`scrollPages` with
 * `asOfIssueId`). Such a page is a page of the view like any other (drawn from its revision's own
 * sheet file, `resolve` pins the exact revision); its records are `earlier`'s (the snapshot kept
 * with the revision, `readRevisionSnapshot`, or the records stored on that revision's pages), never
 * the sheet's live records, which lie on its current revision. A revision still current takes the
 * live records. Such a view is `readOnly`: marked so in its meta and for the command layer
 * (`markReadOnlyDocument`), which refuses every change through it.
 */
import { PDF_SCHEMA_VERSION, type PdfDocument, type PdfPage } from '../model/document'
import { markReadOnlyDocument } from '../model/page-versions'
import type { RegisterPage, ProjectRegister } from './project-pages'
import { registerPageEntry, pageInfoOf, sectionPageOf, sheetPagesOf } from './project-pages'
import { type SettledSheetRecords, settleSheetRecords } from './project-content'
import {
  leftOverPageIds,
  mapSheetRecords,
  type MovedRecords,
  type RevisionFlag,
  setRevisionFlags,
} from './project-alignment'
import type { ProjectSheetContent, ProjectSheetSetup, SheetPageInfoSource } from './project-types'

import { PROJECT_VIEW_SOURCE } from './project-view-source'

// The stand-in source lives apart (`./project-view-source.ts`) so the drawing index can refuse it
// without loading this module.
export { PROJECT_VIEW_SOURCE }

/** The page of a view with no sheet (an empty register or a filter matching none). */
export const PROJECT_EMPTY_PAGE_ID = 'project-no-sheets'

/** What a view was made of, for `applyView`. */
export interface ProjectViewMeta {
  /** The history revision the view shows. */
  revisionId: string
  /** The sheets whose records it holds, with the settled records it holds of each. */
  sheets: ReadonlyMap<string, SettledSheetRecords>
  /** Its pages and earlier versions → their sheet. */
  pageSheets: ReadonlyMap<string, string>
  /** The sheets of its pages whose records are not in it (not loaded, unreadable). */
  unloaded: ReadonlySet<string>
  /**
   * Per sheet, the records drawn on an earlier revision that the view shows on the current one
   * (`project-alignment.ts`): `applyView` writes the unchanged ones back as stored.
   */
  moved: ReadonlyMap<string, MovedRecords>
  /**
   * A set as issued (IS3): every change through the view is refused (`markReadOnlyDocument`);
   * absent on an editable view.
   */
  readOnly?: true
  /** The sheets shown at an earlier revision (a set as issued), with their records known (IS4). */
  earlier?: ReadonlySet<string>
}

const metas = new WeakMap<PdfDocument, ProjectViewMeta>()

/** What `view` was made of, when it is a project view. */
export const projectViewMeta = (view: PdfDocument): ProjectViewMeta | undefined => metas.get(view)

/**
 * Whether two views made for one revision of the project show the same: the same pages at the same
 * sizes, holding the same sheets' records. The rest of a view follows the revision and the project.
 */
export function sameProjectView(a: PdfDocument, b: PdfDocument): boolean {
  const sameIds = (x: ReadonlySet<string>, y: ReadonlySet<string>) =>
    x.size === y.size && [...x].every((id) => y.has(id))
  const samePages = (x: readonly PdfPage[], y: readonly PdfPage[]) =>
    x.length === y.length &&
    x.every(
      (page, index) =>
        page.id === y[index].id &&
        page.widthMm === y[index].widthMm &&
        page.heightMm === y[index].heightMm &&
        page.rotation === y[index].rotation,
    )
  const [metaA, metaB] = [metas.get(a), metas.get(b)]
  return (
    !!metaA &&
    !!metaB &&
    samePages(a.pages, b.pages) &&
    samePages(a.pageVersions ?? [], b.pageVersions ?? []) &&
    sameIds(new Set(metaA.sheets.keys()), new Set(metaB.sheets.keys())) &&
    sameIds(metaA.unloaded, metaB.unloaded)
  )
}

/** What a view is built from. */
export interface ProjectViewInput {
  projectId: string
  name: string
  revisionId: string
  parentRevisionId: string | null
  setup: ProjectSheetSetup
  register: ProjectRegister
  pageInfo: SheetPageInfoSource
  /** The current pages, in the view's order. */
  pages: readonly RegisterPage[]
  /** The records of the sheets to hold (loaded), stored content; others are left out. */
  records: ReadonlyMap<string, ProjectSheetContent>
  /**
   * By sheet, the records a Delete of an issue moved unchanged (no alignment, IO18) and the page
   * they were put on: flagged `stays`/`unaligned` while their stored page is still that one. Kept
   * by the store for the session only (not saved).
   */
  unaligned?: ReadonlyMap<string, ReadonlyMap<string, string>>
  /**
   * A set as issued (IS4): by sheet shown at an earlier revision, the records shown on it (settled,
   * on that revision's pages). A sheet of `pages` at an earlier revision missing here is unloaded.
   * `records` must not hold such a sheet.
   */
  earlier?: ReadonlyMap<string, SettledSheetRecords>
  /** The view is read-only (a set as issued, IS3). */
  readOnly?: boolean
}

/** A view of `input.pages` with the records of the loaded sheets among them (see the file comment). */
export function buildProjectView(input: ProjectViewInput): PdfDocument {
  const { register, setup } = input
  const pageSheets = new Map<string, string>()
  const pages: PdfPage[] = []
  const shownSheets: string[] = []
  for (const sheetPage of input.pages) {
    const content = sheetPage.sheet.kind === 'spec' ? input.records.get(sheetPage.sheet.id) : null
    const named = content ? recordPageIds(content) : []
    for (const page of sheetPagesOf(register, sheetPage, input.pageInfo, named)) {
      const entry = registerPageEntry(register, page, pageInfoOf(input.pageInfo, page))
      pages.push({ ...entry, sourceIndex: pages.length })
      pageSheets.set(entry.id, page.sheet.id)
    }
    shownSheets.push(sheetPage.sheet.id)
  }
  const held = new Map<string, SettledSheetRecords>()
  const moved = new Map<string, MovedRecords>()
  const flags = new Map<string, readonly RevisionFlag[]>()
  const unloaded = new Set<string>()
  const ordered = [...new Set(shownSheets)].sort((a, b) => register.rank(a) - register.rank(b))
  const shownEarlier = new Set(
    input.pages.filter((page) => !page.current).map((page) => page.sheet.id),
  )
  for (const sheetId of ordered) {
    const content = input.records.get(sheetId)
    // A sheet shown at an earlier revision (a set as issued): its records are `earlier`'s.
    if (shownEarlier.has(sheetId)) {
      if (!input.earlier?.has(sheetId)) unloaded.add(sheetId)
      continue
    }
    if (content) {
      // Markups follow the sheet: earlier revisions' records on the current one.
      const mapped = mapSheetRecords(register, sheetId, settleSheetRecords(setup, content))
      held.set(sheetId, mapped.records)
      if (mapped.moved.markups.size || mapped.moved.groups.size || mapped.moved.calibrations.size)
        moved.set(sheetId, mapped.moved)
      for (const [id, list] of mapped.flags) flags.set(id, list)
      const unaligned = input.unaligned?.get(sheetId)
      if (unaligned?.size)
        for (const list of [content.markups, content.groups, content.calibrations])
          for (const record of list)
            if (unaligned.get(record.id) === record.pageId)
              flags.set(record.id, [
                ...(flags.get(record.id) ?? []),
                { kind: 'stays', sheetId, reason: 'unaligned', at: record.pageId },
              ])
    } else unloaded.add(sheetId)
  }

  // Earlier revisions the held records lie on: the sheet's chain of earlier versions, whole (per
  // page of a spec section: page k of each revision's file, when every revision has one). Pages
  // left over (not the sheet's in the register) come first in page 0's chain, so their records stay
  // readable on their stored page ids.
  const versions: PdfPage[] = []
  const byId = new Map(pages.map((page, index) => [page.id, index]))
  const used = new Set(byId.keys())
  for (const [sheetId, records] of held) {
    const revisions = register.revisions(sheetId)
    const leftOver = [...leftOverPageIds(register, sheetId, records)].filter((id) => !used.has(id))
    if (revisions.length < 2 && !leftOver.length) continue
    const named = new Set<string>()
    for (const list of [records.markups, records.groups, records.calibrations])
      for (const record of list) named.add(record.pageId)
    const sectionPages = new Set([0])
    for (const pageId of named) {
      const page = register.page(pageId)
      if (page && page.sheet.id === sheetId && !page.current) sectionPages.add(page.sectionPage)
    }
    for (const k of sectionPages) {
      const lane = revisions.map((page) => sectionPageOf(register, page, k))
      if (!lane.length || lane.some((page) => !page)) continue
      const earlier = (lane as RegisterPage[]).slice(0, -1)
      const left = k === 0 ? leftOver : []
      if (!left.length && !earlier.some((page) => named.has(page.ref.pageId))) continue
      const own = (lane as RegisterPage[]).map((page) =>
        registerPageEntry(register, page, pageInfoOf(input.pageInfo, page)),
      )
      const chain = [...left.map((id) => leftOverPageEntry(own[0], id)), ...own]
      const currentAt = byId.get(chain[chain.length - 1].id)
      if (currentAt === undefined) continue
      pages[currentAt] = { ...pages[currentAt], previousVersionId: chain[chain.length - 2].id }
      for (let i = 0; i < chain.length - 1; i++) {
        versions.push({
          ...chain[i],
          sourceIndex: pages.length + versions.length,
          supersededBy: chain[i + 1].id,
          ...(i > 0 ? { previousVersionId: chain[i - 1].id } : {}),
        })
        pageSheets.set(chain[i].id, sheetId)
        used.add(chain[i].id)
      }
    }
  }

  if (!pages.length)
    pages.push({
      id: PROJECT_EMPTY_PAGE_ID,
      sourceIndex: 0,
      label: 'No sheets',
      widthMm: 100,
      heightMm: 100,
      rotation: 0,
      scaleRegions: [],
    })

  const markups = []
  const groups = []
  const calibrations = []
  const earlierHeld = new Set<string>()
  for (const sheetId of ordered) {
    const records = held.get(sheetId) ?? (shownEarlier.has(sheetId) && input.earlier?.get(sheetId))
    if (!records) continue
    if (!held.has(sheetId)) earlierHeld.add(sheetId)
    markups.push(...records.markups)
    groups.push(...records.groups)
    calibrations.push(...records.calibrations)
  }
  const view: PdfDocument = {
    documentId: input.projectId,
    name: input.name.trim() || 'Project',
    kind: 'pdf',
    pdfSchemaVersion: PDF_SCHEMA_VERSION,
    revisionId: input.revisionId,
    parentRevisionId: input.parentRevisionId,
    source: {
      assetId: PROJECT_VIEW_SOURCE.assetId,
      fileName: PROJECT_VIEW_SOURCE.fileName,
      byteLength: 0,
      pageCount: pages.length + versions.length,
    },
    importedAt: PROJECT_VIEW_SOURCE.importedAt,
    linksImportedAt: PROJECT_VIEW_SOURCE.importedAt,
    pages,
    ...(versions.length ? { pageVersions: versions } : {}),
    records: { ...setup.records, markups, groups, calibrations },
    markupStatuses: setup.markupStatuses,
    layers: setup.layers,
    ...(setup.colorPalettes ? { colorPalettes: setup.colorPalettes } : {}),
  }
  metas.set(view, {
    revisionId: input.revisionId,
    sheets: held,
    pageSheets,
    unloaded,
    moved,
    ...(input.readOnly ? { readOnly: true as const } : {}),
    ...(earlierHeld.size ? { earlier: earlierHeld } : {}),
  })
  setRevisionFlags(view, flags)
  if (input.readOnly) markReadOnlyDocument(view)
  return view
}

/**
 * The page entry of a page left over: the stored page id, sized as the sheet's first revision (its
 * file is no longer named), labelled as left over.
 */
function leftOverPageEntry(first: PdfPage, pageId: string): PdfPage {
  const { issue: _issue, ...rest } = first
  return { ...rest, id: pageId, label: `${first.label} (left over)`, scaleRegions: [] }
}

/** The pages a sheet's stored records lie on. */
function recordPageIds(content: ProjectSheetContent): string[] {
  const ids = new Set<string>()
  for (const list of [content.markups, content.groups, content.calibrations])
    for (const record of list) ids.add(record.pageId)
  return [...ids]
}

/**
 * One sheet as a view of its own (its revisions' pages, its records): what the history validates a
 * sheet with, and what a cascade runs its command on for a sheet that is not loaded.
 */
export function sheetView(
  input: Omit<ProjectViewInput, 'pages' | 'records'>,
  sheetId: string,
  content: ProjectSheetContent,
): PdfDocument {
  const revisions = input.register.revisions(sheetId)
  const current = revisions[revisions.length - 1]
  return buildProjectView({
    ...input,
    pages: current ? [current] : [],
    records: new Map([[sheetId, content]]),
  })
}
