/**
 * The drawing index's callouts as Batch Link reads them: a document's stored sheet numbers and its
 * pages' current callouts, and the sheet numbers of the other PDF members of its set that the
 * callouts are matched against (LK3).
 *
 * A page's callouts are its raw candidates (of the page alone) resolved now against the document's
 * own sheet numbers, its page labels where no sheet number was read and the set's sheets
 * (`resolveCallouts`); a page without a complete entry is not indexed yet for Batch Link.
 *
 * In project mode the set's sheets are the register's (`registerCalloutKeys`): when the document
 * belongs to a register that names sheet files, a callout names a register sheet at its current
 * revision, and no member's index is opened to find its numbers. The register's spec sections are
 * keys too: a section number on the page names its spec section.
 */
import type { PageRef } from '../../persistence/page-ref'
import type { LibraryStore } from '../../platform/platform'
import { pdfMembers } from '../../persistence/project-document'
import { projectOf } from '../../shell/document-set-rule'
import type { SetRegionEdges } from '../../persistence/set-region-edges'
import type { SheetIndex } from '../drawing/title-block'
import type { DrawingView } from '../drawing/views'
import type { PdfDocument } from '../model/document'
import type { SheetRegister } from '../project/sheet-file-source'
import type { SheetStore } from '../store/types'
import type { ProjectSheet } from '../../persistence/project-register'
import { indexKey, readIndexEntry } from './cache'
import {
  type CalloutsEntry,
  calloutTargets,
  documentTargetKeys,
  rememberSetCalloutKeys,
  resolveCallouts,
  targetKey,
} from './callout-resolver'
import {
  type CalloutKey,
  documentCalloutKeys,
  documentSheetContext,
  type IndexedCallout,
  type SheetEntry,
  sheetIndexOf,
  type ViewsEntry,
  viewsBasis,
} from './passes'
import {
  registerCalloutKeys,
  registerCalloutViews,
  registerNamesSheetFiles,
  registerOfCalloutKeys,
} from './register-callouts'

/** The document's sheet index from the store, when every page has a current entry; else null. */
export async function storedDocumentSheetIndex(document: PdfDocument): Promise<SheetIndex | null> {
  const assetId = document.source?.assetId
  if (!assetId || !document.pages.length) return null
  const entries: SheetEntry[] = []
  for (const page of document.pages) {
    const key = indexKey(document, page.id, 'sheet')
    if (!key) return null
    const entry = await readIndexEntry<SheetEntry>(key)
    if (!entry) return null
    entries.push(entry.value)
  }
  // A project sheet file made without opening it (as the Drawing index's project source) takes its
  // stored context (`documentSheetContext`); any other document its pages' own.
  const context = documentSheetContext(document, assetId, entries)
  if (entries.some((entry) => entry.context !== context)) return null
  return sheetIndexOf(
    document.pages.map((page, i) => ({ id: page.id, number: i + 1 })),
    entries,
  )
}

/**
 * `storedDocumentSheetIndex` through a sheet store: the sheet index of the real document of `ref`'s
 * page (a project's sheet file, never the view; its pages the view's page ids), or null.
 */
export async function storedSheetIndexOf(
  store: Pick<SheetStore, 'indexDocumentOf'>,
  ref: PageRef,
): Promise<SheetIndex | null> {
  const document = store.indexDocumentOf(ref)
  return document ? storedDocumentSheetIndex(document) : null
}

/**
 * `storedPageViews` through a sheet store: the views the index found on `ref`'s page, read in its
 * own file, and its sheet number; null when not indexed.
 */
export async function storedPageViewsOf(
  store: Pick<SheetStore, 'indexDocumentOf' | 'resolve'>,
  ref: PageRef,
): Promise<{ sheet: string | null; views: readonly DrawingView[] } | null> {
  const document = store.indexDocumentOf(ref)
  if (!document) return null
  return storedPageViews(document, store.resolve(ref)?.pageId ?? ref.pageId)
}

/** A document's callouts as the index has them now. */
export interface CalloutReading {
  /** The sheet number read on each page (by page id); pages without one are absent. */
  sheetNumbers: ReadonlyMap<string, string>
  /** Each page's current callouts by page id; a page not indexed for them is absent. */
  callouts: ReadonlyMap<string, readonly IndexedCallout[]>
  /**
   * Each page's current views by page id (LK8: a callout's region is the view with its detail
   * number); a page whose views are not indexed is absent.
   */
  views: ReadonlyMap<string, readonly DrawingView[]>
  /** A run reading the views is going (Batch Link waits for a page's views, LK8); set by readers. */
  viewsComing?: boolean
  /**
   * The views of register target sheets in other files the callouts name (a sheet file's page, read
   * only for the sheets named), by `documentId:pageId`; absent without register keys.
   */
  targetViews?: ReadonlyMap<string, readonly DrawingView[]>
  /** The register the set's keys came from (`registerOfCalloutKeys`); absent without one. */
  sheets?: readonly ProjectSheet[]
}

/** The current views of the pages of `document` read against `index` (absent: not indexed). */
async function storedViews(
  document: PdfDocument,
  index: SheetIndex,
  pageIds: readonly string[],
): Promise<Map<string, readonly DrawingView[]>> {
  const views = new Map<string, readonly DrawingView[]>()
  for (const pageId of pageIds) {
    const i = document.pages.findIndex((page) => page.id === pageId)
    const sheet = index.sheets[i]
    if (i < 0 || !sheet) continue
    const entry = await readIndexEntry<ViewsEntry>(indexKey(document, pageId, 'views'))
    if (entry && entry.value.basis === viewsBasis(sheet)) views.set(pageId, entry.value.views)
  }
  return views
}

/**
 * The views the index found on a page and the page's sheet number (the link dialog's Pick view,
 * LK9); null when the page's sheet or views are not indexed.
 */
export async function storedPageViews(
  document: PdfDocument,
  pageId: string,
): Promise<{ sheet: string | null; views: readonly DrawingView[] } | null> {
  const index = await storedDocumentSheetIndex(document)
  if (!index) return null
  const views = (await storedViews(document, index, [pageId])).get(pageId)
  if (!views) return null
  const i = document.pages.findIndex((page) => page.id === pageId)
  return { sheet: index.sheets[i]?.sheetNumber?.text.trim() || null, views }
}

/** `document`'s reading, its callouts resolved against `setKeys` (the set's other sheets) too. */
export async function calloutReading(
  document: PdfDocument,
  setKeys: readonly CalloutKey[],
): Promise<CalloutReading> {
  const sheetNumbers = new Map<string, string>()
  const callouts = new Map<string, readonly IndexedCallout[]>()
  const index = await storedDocumentSheetIndex(document)
  if (!index) return { sheetNumbers, callouts, views: new Map() }
  index.sheets.forEach((sheet, i) => {
    const number = sheet.sheetNumber?.text.trim()
    if (number) sheetNumbers.set(document.pages[i].id, number)
  })
  const targets = calloutTargets(
    documentTargetKeys(
      index,
      document.pages.map((page) => page.label),
      setKeys,
    ),
  )
  for (const [i, page] of document.pages.entries()) {
    const key = indexKey(document, page.id, 'callouts')
    const entry = key ? await readIndexEntry<CalloutsEntry>(key) : null
    if (entry?.meta.complete && Array.isArray(entry.value.lines))
      callouts.set(
        page.id,
        resolveCallouts(entry.value, targets, index.sheets[i]?.titleBlockMm ?? null),
      )
  }
  const views = await storedViews(
    document,
    index,
    document.pages.map((page) => page.id),
  )
  const sheets = registerOfCalloutKeys(setKeys)
  if (!sheets) return { sheetNumbers, callouts, views }
  // The views of the register sheets named in other files (LK8), read only for those; a spec
  // section has none.
  const named = new Map<string, CalloutKey>()
  for (const list of callouts.values())
    for (const callout of list)
      for (const target of callout.targets)
        if (
          !target.spec &&
          target.pageId &&
          target.documentId &&
          target.documentId !== document.documentId
        )
          named.set(`${target.documentId}:${target.pageId}`, target)
  const byTarget = await registerCalloutViews([...named.values()])
  const targetViews = new Map<string, readonly DrawingView[]>()
  for (const [at, key] of named) {
    const found = byTarget.get(targetKey(key))
    if (found) targetViews.set(at, found)
  }
  return { sheetNumbers, callouts, views, targetViews, sheets }
}

/**
 * `calloutReading` of `view`'s pages through its sheet store: each page read in the document its
 * index is kept with (`indexDocumentOf`: a single PDF itself, a project tab's sheet file) against
 * that document's set keys (`keysOf`), the readings joined under the view's page ids (the index
 * documents' pages carry them). A page with no index document is absent.
 */
export async function storeCalloutReading(
  view: PdfDocument,
  store: Pick<SheetStore, 'indexDocumentOf'>,
  keysOf: (documentId: string) => Promise<readonly CalloutKey[]>,
): Promise<CalloutReading> {
  const owners = new Map<PdfDocument, Set<string>>()
  for (const page of view.pages) {
    const own = store.indexDocumentOf({ documentId: view.documentId, pageId: page.id })
    if (!own) continue
    const pages = owners.get(own) ?? new Set<string>()
    pages.add(page.id)
    owners.set(own, pages)
  }
  const sheetNumbers = new Map<string, string>()
  const callouts = new Map<string, readonly IndexedCallout[]>()
  const views = new Map<string, readonly DrawingView[]>()
  const targetViews = new Map<string, readonly DrawingView[]>()
  let sheets: readonly ProjectSheet[] | undefined
  for (const [own, pages] of owners) {
    const reading = await calloutReading(own, await keysOf(own.documentId))
    const onView = <T>(from: ReadonlyMap<string, T>, to: Map<string, T>) => {
      for (const [pageId, value] of from) if (pages.has(pageId)) to.set(pageId, value)
    }
    onView(reading.sheetNumbers, sheetNumbers)
    onView(reading.callouts, callouts)
    onView(reading.views, views)
    for (const [key, found] of reading.targetViews ?? []) targetViews.set(key, found)
    sheets ??= reading.sheets
  }
  return {
    sheetNumbers,
    callouts,
    views,
    ...(targetViews.size ? { targetViews } : {}),
    ...(sheets ? { sheets } : {}),
  }
}

/** What `setCalloutKeys` reads. */
export interface SetCalloutKeysDeps {
  library: Pick<LibraryStore, 'projectsContaining' | 'readProject'>
  /** A PDF of the library (live when open), or null when it cannot be read. */
  document(documentId: string): Promise<PdfDocument | null>
  /**
   * The register `documentId` belongs to (`PdfSheetFileSource.registerOfDocument`: a sheet file's
   * project, else the project the shell chooses for a member PDF), or null. Absent: the register
   * of the set `projectOf` chooses (a sheet file then belongs to none).
   */
  register?(documentId: string): Promise<SheetRegister | null>
}

/** The register's keys for `documentId` when the register names sheet files, else null. */
function registerKeysOf(
  documentId: string,
  sheets: readonly ProjectSheet[] | undefined,
): readonly CalloutKey[] | null {
  if (!sheets || !registerNamesSheetFiles(sheets)) return null
  return registerCalloutKeys(sheets, { leaveOut: documentId })
}

/**
 * The sheets `documentId`'s callouts can name besides its own. In project mode, when its register
 * names sheet files: the register's drawing sheets at their current revisions
 * (`registerCalloutKeys`, the sheets with a revision in `documentId` left out; one array per
 * register, so readers comparing remembered keys see the same keys). Otherwise the sheet numbers of
 * the other PDF members of its set (the set the shell chooses for it, `projectOf`), in member
 * order: each member's read sheet numbers, and the labels of its pages whose number was not read.
 * None outside a set.
 */
export async function setCalloutKeys(
  documentId: string,
  deps: SetCalloutKeysDeps,
): Promise<readonly CalloutKey[]> {
  if (deps.register) {
    const register = await deps.register(documentId).catch(() => null)
    const fromRegister = registerKeysOf(documentId, register?.sheets)
    if (fromRegister) {
      rememberSetCalloutKeys(documentId, fromRegister)
      return fromRegister
    }
  }
  const containing = (await deps.library.projectsContaining(documentId)).filter(
    (entry) => !entry.trashed,
  )
  const chosen = projectOf(documentId, containing)
  if (!chosen) return []
  const set = await deps.library.readProject(chosen.id)
  const fromSet = deps.register ? null : registerKeysOf(documentId, set.sheets)
  if (fromSet) {
    rememberSetCalloutKeys(documentId, fromSet)
    return fromSet
  }
  const keys: CalloutKey[] = []
  for (const member of pdfMembers(set)) {
    if (member.documentId === documentId) continue
    const document = await deps.document(member.documentId).catch(() => null)
    if (!document) continue
    const index = await storedDocumentSheetIndex(document)
    keys.push(
      ...documentCalloutKeys(
        index,
        document.pages.map((page) => page.label),
        member.documentId,
      ),
    )
  }
  rememberSetCalloutKeys(documentId, keys)
  return keys
}

/**
 * The edge rules of `documentId`'s project (the project the shell chooses for it, as
 * `setCalloutKeys`), or null outside a project or without rules. With `register`, a document a
 * register names (a sheet file, `sf-<sha256>`, which no project lists as a member) is its
 * register's project's.
 */
export async function setRegionEdges(
  documentId: string,
  deps: Pick<SetCalloutKeysDeps, 'library' | 'register'>,
): Promise<SetRegionEdges | null> {
  const register = deps.register ? await deps.register(documentId).catch(() => null) : null
  if (register) return (await deps.library.readProject(register.projectId)).regionEdges ?? null
  const containing = (await deps.library.projectsContaining(documentId)).filter(
    (entry) => !entry.trashed,
  )
  const chosen = projectOf(documentId, containing)
  if (!chosen) return null
  return (await deps.library.readProject(chosen.id)).regionEdges ?? null
}
