/**
 * The project store's pages: the register's sheets resolved to their current revision (or, for a
 * set as issued, to the revision in force at that issue, `asOfPages`), as page entries of a view
 * (size, rotation, label: cheap at 10k sheets), filtered and ordered for the scroll; and the
 * references between a view's pages and the register (`PageRef` with `sheetId`).
 *
 * A view's page id is the revision's own `pageId` (a random id, unique in the project), so a markup
 * keeps naming its page through every view. Earlier revisions of a sheet that hold records come in
 * as the view's earlier page versions (read-only, as a slip sheet's in a single PDF) only while
 * their revision alignment failed or is not made yet; otherwise `PS-9` shows them on the current
 * revision (`project-alignment.ts`).
 *
 * A spec section (`ProjectSheet.kind: 'spec'`) is one sheet whose file holds every page of the
 * section: the view shows them all, in one column (SH5), the first by the revision's `pageId`, the
 * others by their sheet file page ids (`sheetFilePageId(sha256, i)`, as Export writes them), so a
 * markup on page 2 names its own page. The register resolves those ids (`page`) without knowing how
 * many pages a file has; the view learns that from `SheetPageInfoSource.pageCount` (`sheetPagesOf`).
 */
import type { PdfReader } from '../../integrations/pdf'
import type { PageRef } from '../../persistence/page-ref'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  currentRevision,
  issueOrder,
  type ProjectIssue,
  type ProjectSheet,
  type ProjectSheetRevision,
  revisionIndexAsOf,
} from '../../persistence/project-register'
import { SET_DISCIPLINES } from '../../persistence/set-disciplines'
import { sheetFileOfPage, sheetFilePageId, sheetFilePageOf } from '../../persistence/sheet-file-ref'
import { normalizePageRotation } from '../model/factory'
import type { PdfPage, PdfPageIssue } from '../model/document'
import {
  PROJECT_STORE,
  type ProjectScrollFilter,
  type SheetContentResolver,
  type SheetPageInfo,
  type SheetPageInfoSource,
} from './project-types'

/** A register page: one revision of one sheet. */
export interface RegisterPage {
  sheet: ProjectSheet
  /** The sheet's place in the register (SH12's first key). */
  rank: number
  revision: ProjectSheetRevision
  /** The revision's place among the sheet's, 0 oldest. */
  revisionIndex: number
  current: boolean
  /** The page of the revision's sheet file it is (0 when its page id names none). */
  sourceIndex: number
  /**
   * Its place in a spec section from 0: 0 for the revision's own page, k for the k-th page of the
   * section's file after it (`sheetFilePageId(sha256, sourceIndex)`, the id `ref` names).
   */
  sectionPage: number
  ref: PageRef
}

/**
 * The register read once per project document object: sheets by id, pages by page id, current
 * pages in register order. A page id that two revisions share (it cannot happen with random ids)
 * is the first one's; the other is left out.
 */
export interface ProjectRegister {
  readonly project: ProjectDocument
  readonly sheets: readonly ProjectSheet[]
  readonly current: readonly RegisterPage[]
  sheet(sheetId: string): ProjectSheet | undefined
  rank(sheetId: string): number
  /** A revision's page, or a page after the first of a spec section's file (`sectionPage` > 0). */
  page(pageId: string): RegisterPage | undefined
  /** Every revision of a sheet, oldest first. */
  revisions(sheetId: string): readonly RegisterPage[]
  issue(issueId: string | undefined): ProjectIssue | undefined
}

const registers = new WeakMap<ProjectDocument, ProjectRegister>()

/** The register of `project` (memoized per project document object). */
export function projectRegister(project: ProjectDocument): ProjectRegister {
  const kept = registers.get(project)
  if (kept) return kept
  const sheets = project.sheets ?? []
  const byId = new Map<string, ProjectSheet>()
  const ranks = new Map<string, number>()
  const pages = new Map<string, RegisterPage>()
  const bySheet = new Map<string, RegisterPage[]>()
  const current: RegisterPage[] = []
  // Spec sections' files by SHA-256 (their revisions' own pages): the pages after the first.
  const sections = new Map<string, RegisterPage>()
  sheets.forEach((sheet, rank) => {
    if (byId.has(sheet.id)) return
    byId.set(sheet.id, sheet)
    ranks.set(sheet.id, rank)
    const list: RegisterPage[] = []
    sheet.revisions.forEach((revision, revisionIndex) => {
      if (pages.has(revision.pageId)) return
      const isCurrent = revisionIndex === sheet.revisions.length - 1
      const page: RegisterPage = {
        sheet,
        rank,
        revision,
        revisionIndex,
        current: isCurrent,
        sourceIndex: sheetFileOfPage(revision.documentId, revision.pageId)?.sourceIndex ?? 0,
        sectionPage: 0,
        ref: { sheetId: sheet.id, documentId: revision.documentId, pageId: revision.pageId },
      }
      pages.set(revision.pageId, page)
      if (sheet.kind === 'spec' && revision.sha256 && !sections.has(revision.sha256))
        sections.set(revision.sha256, page)
      list.push(page)
      if (isCurrent) current.push(page)
    })
    bySheet.set(sheet.id, list)
  })
  // A page after the first of a section's file: made when first asked for, then kept.
  const sectionPage = (pageId: string): RegisterPage | undefined => {
    const file = sheetFilePageOf(pageId)
    const first = file ? sections.get(file.sha256) : undefined
    if (!file || !first || file.sourceIndex <= first.sourceIndex) return undefined
    const page: RegisterPage = {
      ...first,
      sourceIndex: file.sourceIndex,
      sectionPage: file.sourceIndex - first.sourceIndex,
      ref: { ...first.ref, pageId },
    }
    pages.set(pageId, page)
    return page
  }
  const issues = new Map((project.issues ?? []).map((issue) => [issue.id, issue]))
  const register: ProjectRegister = {
    project,
    sheets,
    current,
    sheet: (sheetId) => byId.get(sheetId),
    rank: (sheetId) => ranks.get(sheetId) ?? Number.MAX_SAFE_INTEGER,
    page: (pageId) => pages.get(pageId) ?? sectionPage(pageId),
    revisions: (sheetId) => bySheet.get(sheetId) ?? [],
    issue: (issueId) => (issueId === undefined ? undefined : issues.get(issueId)),
  }
  registers.set(project, register)
  return register
}

const DISCIPLINE_RANK = new Map<string, number>(SET_DISCIPLINES.map((name, i) => [name, i]))

/**
 * The issue a scroll filter shows the set as issued of (`asOfIssueId`, IS1), when the register's
 * project holds it; undefined for the current set (an unknown issue is ignored).
 */
export const asOfIssueOf = (
  register: ProjectRegister,
  filter: Pick<ProjectScrollFilter, 'asOfIssueId'> | undefined,
): ProjectIssue | undefined => register.issue(filter?.asOfIssueId)

const asOfMemo = new WeakMap<ProjectRegister, Map<string, readonly RegisterPage[]>>()

/**
 * The register's pages of the set as issued `issueId`, one per sheet in register order: each
 * sheet's latest revision at or before the issue in issue order (`revisionIndexAsOf`), sheets first
 * issued later left out. Memoized per register and issue.
 */
export function asOfPages(register: ProjectRegister, issueId: string): readonly RegisterPage[] {
  let byIssue = asOfMemo.get(register)
  if (!byIssue) asOfMemo.set(register, (byIssue = new Map()))
  const kept = byIssue.get(issueId)
  if (kept) return kept
  const order = issueOrder(register.project)
  const pages: RegisterPage[] = []
  for (const current of register.current) {
    const revisions = register.revisions(current.sheet.id)
    const index = revisionIndexAsOf(current.sheet, order, issueId)
    const page = index < 0 ? undefined : revisions.find((entry) => entry.revisionIndex === index)
    if (page) pages.push(page)
  }
  byIssue.set(issueId, pages)
  return pages
}

/**
 * The pages the scroll shows, in its order (SH2): `filter` over the register's current pages, or
 * over the set as issued (`asOfIssueId`, IS2: each sheet's revision in force then, which may be
 * an earlier one) with the other fields on those revisions (IS5).
 */
export function scrollPages(
  register: ProjectRegister,
  filter: ProjectScrollFilter = {},
): RegisterPage[] {
  const asOf = asOfIssueOf(register, filter)
  const disciplines = filter.disciplines?.length ? new Set<string>(filter.disciplines) : null
  const issues = filter.issueIds?.length ? new Set(filter.issueIds) : null
  const revisions = filter.revisions?.length
    ? new Set(filter.revisions.map((name) => name.trim().toLowerCase()))
    : null
  const sheetIds = filter.sheetIds?.length ? new Set(filter.sheetIds) : null
  const kinds = filter.kinds?.length ? new Set(filter.kinds) : null
  const excluded = filter.excludeSheetIds?.length ? new Set(filter.excludeSheetIds) : null
  const pages = (asOf ? asOfPages(register, asOf.id) : register.current).filter(
    (page) =>
      (!kinds || kinds.has(page.sheet.kind === 'spec' ? 'spec' : 'drawing')) &&
      (!disciplines || (page.sheet.discipline && disciplines.has(page.sheet.discipline))) &&
      (!issues || (page.revision.issueId && issues.has(page.revision.issueId))) &&
      (!revisions ||
        (page.revision.revision && revisions.has(page.revision.revision.trim().toLowerCase()))) &&
      (!sheetIds || sheetIds.has(page.sheet.id)) &&
      (!excluded || !excluded.has(page.sheet.id)),
  )
  if (filter.order === 'discipline') {
    const rank = (page: RegisterPage) =>
      page.sheet.discipline
        ? (DISCIPLINE_RANK.get(page.sheet.discipline) ?? DISCIPLINE_RANK.size)
        : DISCIPLINE_RANK.size + 1
    pages.sort((a, b) => rank(a) - rank(b) || a.rank - b.rank)
  }
  return pages
}

/**
 * The page `sectionPage` pages into the spec section `page` is a page of (from 0, its revision's own
 * page), or undefined when it is no spec section's sheet file page.
 */
export function sectionPageOf(
  register: ProjectRegister,
  page: RegisterPage,
  sectionPage: number,
): RegisterPage | undefined {
  const first = register.page(page.revision.pageId)
  if (!first || sectionPage === 0) return first
  const sha256 = page.revision.sha256
  if (page.sheet.kind !== 'spec' || !sha256) return undefined
  return register.page(sheetFilePageId(sha256, first.sourceIndex + sectionPage))
}

/**
 * The pages a register page shows in a view: a spec section's every page (its file's page count,
 * `source.pageCount`), else the page. While the count is not known, the first page and any page
 * `named` (the record page ids of the sheet) lies on or after, so a sheet's records always find
 * their page; the rest come once the file is read.
 */
export function sheetPagesOf(
  register: ProjectRegister,
  page: RegisterPage,
  source: SheetPageInfoSource,
  named: Iterable<string> = [],
): RegisterPage[] {
  const sha256 = page.revision.sha256
  if (page.sheet.kind !== 'spec' || !sha256 || page.sectionPage) return [page]
  let count = (source.pageCount?.(sha256) ?? 1) - page.sourceIndex
  for (const pageId of named) {
    const at = register.page(pageId)
    if (at && at.sheet === page.sheet) count = Math.max(count, at.sectionPage + 1)
  }
  const shown = [page]
  for (let k = 1; k < count; k++) {
    const next = sectionPageOf(register, page, k)
    if (next) shown.push(next)
  }
  return shown
}

/** A revision's issue as a page shows it (`PdfPage.issue`). */
export function pageIssueOf(
  register: ProjectRegister,
  revision: ProjectSheetRevision,
): PdfPageIssue | undefined {
  const issue = register.issue(revision.issueId)
  return issue ? { name: issue.name, date: issue.date } : undefined
}

/**
 * A page's size and rotation: its sheet file's page's (`page.sourceIndex`: the pages of one file
 * may differ), else the stand-in until it is read.
 */
export function pageInfoOf(
  source: SheetPageInfoSource,
  page: Pick<RegisterPage, 'revision' | 'sourceIndex'>,
): SheetPageInfo & { known: boolean } {
  const sha256 = page.revision.sha256
  const info = sha256 ? source.pageInfo(sha256, page.sourceIndex) : null
  return info ? { ...info, known: true } : { ...PROJECT_STORE.unknownPageSize, known: false }
}

/**
 * The page entry of a register page (without its place: `sourceIndex` is set per view), the label
 * the sheet number ("092900 (2)" for page 2 of a spec section, as Export labels it). Memoized per
 * revision object, page and size.
 */
const entries = new WeakMap<ProjectSheetRevision, Map<string, { key: string; page: PdfPage }>>()
export function registerPageEntry(
  register: ProjectRegister,
  page: RegisterPage,
  info: SheetPageInfo,
): PdfPage {
  const key = `${page.sheet.number}|${info.widthMm}|${info.heightMm}|${info.rotation}|${page.revision.issueId ?? ''}|${register.issue(page.revision.issueId)?.name ?? ''}`
  let byPage = entries.get(page.revision)
  if (!byPage) entries.set(page.revision, (byPage = new Map()))
  const kept = byPage.get(page.ref.pageId)
  if (kept && kept.key === key) return kept.page
  const issue = pageIssueOf(register, page.revision)
  const entry: PdfPage = {
    id: page.ref.pageId,
    sourceIndex: 0,
    label: page.sectionPage ? `${page.sheet.number} (${page.sectionPage + 1})` : page.sheet.number,
    widthMm: info.widthMm,
    heightMm: info.heightMm,
    rotation: info.rotation,
    scaleRegions: [],
    ...(issue ? { issue } : {}),
  }
  byPage.set(page.ref.pageId, { key, page: entry })
  return entry
}

/**
 * A `SheetPageInfoSource` that reads each page of a sheet file through `content` once and keeps it
 * (for files intake stored no size for), with the file's page count; a file open in `content` gives
 * its page count at once. `known` seeds it (sizes intake stored: a file's first page).
 */
export function cachedSheetPageInfo(
  content: SheetContentResolver,
  known: ReadonlyMap<string, SheetPageInfo> = new Map(),
): SheetPageInfoSource {
  const keyOf = (sha256: string, sourceIndex: number) => `${sha256}#${sourceIndex}`
  const infos = new Map([...known].map(([sha256, info]) => [keyOf(sha256, 0), info]))
  const counts = new Map<string, number>()
  const pending = new Map<string, Promise<SheetPageInfo | null>>()
  const readFrom = async (reader: PdfReader, at: number): Promise<SheetPageInfo | null> => {
    if (at >= reader.pageCount) return null
    const page = reader.page ? await reader.page(at) : (await reader.pages())[at]
    if (!page) return null
    return {
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      rotation: normalizePageRotation(page.rotation),
    }
  }
  return {
    pageInfo: (sha256, sourceIndex = 0) => infos.get(keyOf(sha256, sourceIndex)) ?? null,
    pageCount: (sha256) => counts.get(sha256) ?? content.readerOf(sha256)?.pageCount ?? null,
    readPageInfo(sha256, sourceIndex = 0) {
      const key = keyOf(sha256, sourceIndex)
      const known = infos.get(key)
      if (known && counts.has(sha256)) return Promise.resolve(known)
      let read = pending.get(key)
      if (!read) {
        read = (async () => {
          const reader = content.readerOf(sha256) ?? (await content.load?.(sha256)) ?? null
          const info =
            known ?? (reader ? await readFrom(reader, sourceIndex).catch(() => null) : null)
          if (info) infos.set(key, info)
          if (reader) counts.set(sha256, reader.pageCount)
          pending.delete(key)
          return info
        })()
        pending.set(key, read)
      }
      return read
    },
  }
}

/** The current revision's ref of a sheet. */
export const currentRefOf = (sheet: ProjectSheet): PageRef => {
  const revision = currentRevision(sheet)
  return { sheetId: sheet.id, documentId: revision.documentId, pageId: revision.pageId }
}
