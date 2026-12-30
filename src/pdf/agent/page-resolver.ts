/**
 * One page reference for every agent tool that takes a page (pages part): a page is named by its id
 * (or a unique id prefix of 8 characters or more, as edits take record ids), its number in the page
 * order from 1, or its sheet number ("S2.09", "209" for S2.09). The field of one page is `pageId`,
 * of several `pageIds` (C1); the old names (`page`, `pages`, `ids`, `toPages`, …) stay as input
 * aliases for one release (AT2) and are refused after.
 *
 * The rule, in order:
 *
 * 1. a number is the page at that place (1 is the first page);
 * 2. a page's id, exactly;
 * 3. a string of digits ("3") is a page number, unless exactly one sheet is numbered so ("3",
 *    case, spaces, dots and dashes aside) or the document has no such page (then step 4);
 * 4. a sheet number ("S2.09"; "209" for S2.09 when one sheet ends so after its letters);
 * 5. a unique id prefix of 8 characters or more.
 *
 * Sheet numbers come from the caller: the page labels (a drawing set's pages are labelled with
 * their sheet numbers, `apply_page_labels`), the register's numbers, or the sheet index the
 * drawing readers read from the title blocks (`./drawing-source.ts`, `pageOf`, which runs steps 1,
 * 2 and 5 here and reads the title blocks only when they do not name the page). Refusals name the
 * reference as written and the tool that lists the pages.
 */
import { z, ZodObject, type ZodType } from 'zod'
import type { AgentInputAliases } from '../../agent/core/define'
import { ID_PREFIX_SHAPE, listCandidates, recordsByIdPrefix } from '../../agent/core/record-refs'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { matchSheetNumbers } from '../drawing/references'
import { foldSheetNumber } from '../drawing/title-block'
import type { PdfDocument } from '../model/document'
import { PAGE_IDS_INPUT_DESCRIPTION, PAGE_INPUT_DESCRIPTION } from './page-input-text'

export { PAGE_IDS_INPUT_DESCRIPTION, PAGE_INPUT_DESCRIPTION } from './page-input-text'

/** A page as written in a tool's input: an id, a number from 1 or a sheet number. */
export type PageInput = string | number

/** The `pageId` field: one page, by id, number or sheet number. */
export const pageInput = z
  .union([z.string().min(1), z.number().int().min(1)])
  .describe(PAGE_INPUT_DESCRIPTION)

/** The `pageIds` field: pages by id, number or sheet number, at most `max`. */
export const pageIdsInputOf = (max: number = AGENT_LIMITS.maxRecordsPerEdit) =>
  z
    .array(pageInput)
    .min(1)
    .max(max, `At most ${max} pages per call; split them.`)
    .describe(PAGE_IDS_INPUT_DESCRIPTION)

/** The `pageIds` field of an edit: at most `maxRecordsPerEdit` pages. */
export const pageIdsInput = pageIdsInputOf()

/** A page a reference is matched against. */
export interface PageCandidate {
  id: string
  /** Its place in the page order, from 1. */
  number: number
}

/** What a page resolves against beyond ids and numbers. */
export interface PageResolveOptions<P extends PageCandidate> {
  /** The sheet number of a page, if it has one (its label, its register sheet's number). */
  sheetNumberOf?: (page: P) => string | null | undefined
  /** The tool the refusal names to list the pages (default `list_pages`). */
  listWith?: string
}

/** A reference resolved: the page, or the refusal in tool terms. */
export type PageResolution<P> = { page: P } | { refusal: string }

/** The tools a refusal names to list pages, unless the caller names its own. */
const DEFAULT_LIST_WITH = 'list_pages or list_sheets'

/** The refusal of a page number past the last page. */
export const noPageNumberRefusal = (number: number, count: number): string =>
  count === 0 ? 'The PDF has no pages.' : `There is no page ${number}; the PDF has ${count}.`

/** The refusal of a reference no page or sheet answers to. */
export const noPageRefusal = (ref: string, listWith = DEFAULT_LIST_WITH): string =>
  `There is no page or sheet "${ref}". List them with ${listWith}.`

/** The refusal of a sheet number several sheets answer to. */
export const severalSheetsRefusal = (ref: string, named: readonly string[]): string =>
  `"${ref}" names several sheets: ${named.join(', ')}.`

/** The refusal of an id prefix several pages share. */
export const ambiguousPagePrefixRefusal = (ref: string, ids: readonly string[]): string =>
  `"${ref}" is the start of several page ids (${listCandidates(ids, (id) => id, 5)}); give more of the id.`

/** Whether `ref` is a page number written as digits ("3"). */
export const isPageNumberText = (ref: string): boolean => /^\s*\d+\s*$/.test(ref)

/**
 * Steps 1, 2 and 5 of the rule: the page at number `ref`, with id `ref`, or whose id starts with
 * `ref` (8 characters or more, one page only); null when none does (the sheet numbers decide).
 * A digit string is not taken as a number here: step 3 needs the sheet numbers first.
 */
export function pageByIdOrNumber<P extends PageCandidate>(
  pages: readonly P[],
  ref: PageInput,
  options: { prefix?: boolean } = {},
): PageResolution<P> | null {
  if (typeof ref === 'number') {
    const page = pages[ref - 1]
    return page ? { page } : { refusal: noPageNumberRefusal(ref, pages.length) }
  }
  const byId = pages.find((page) => page.id === ref)
  if (byId) return { page: byId }
  if (options.prefix === false) return null
  // C1: the prefix step every record reference shares (8 characters or more), on id-shaped text.
  if (!ID_PREFIX_SHAPE.test(ref.trim())) return null
  const starting = recordsByIdPrefix(pages, ref)
  if (starting.length === 1) return { page: starting[0]! }
  if (starting.length > 1)
    return {
      refusal: ambiguousPagePrefixRefusal(
        ref,
        starting.map((page) => page.id),
      ),
    }
  return null
}

/** Sheet numbers with their pages, in page order (a number may repeat: two sheets, one number). */
export type NumberedPages<P> = readonly (readonly [number: string, page: P])[]

/**
 * Steps 3 and 4 of the rule over `numbered`: the page a digit string or a sheet number names, the
 * refusal of a sheet number several sheets answer to, or null when no sheet answers.
 */
export function pageBySheetNumber<P extends PageCandidate>(
  pages: readonly P[],
  ref: string,
  numbered: NumberedPages<P>,
): PageResolution<P> | null {
  if (isPageNumberText(ref)) {
    const wanted = foldSheetNumber(ref)
    const exact = numbered.filter(([number]) => foldSheetNumber(number) === wanted)
    if (exact.length === 1) return { page: exact[0]![1] }
    const byNumber = pages[Number(ref) - 1]
    if (byNumber) return { page: byNumber }
  }
  const matched = new Set(
    matchSheetNumbers(
      ref,
      numbered.map(([number]) => number),
    ),
  )
  const found = numbered.filter(([number]) => matched.has(number))
  if (found.length === 1) return { page: found[0]![1] }
  if (found.length > 1)
    return {
      refusal: severalSheetsRefusal(
        ref,
        found.map(([number, page]) => `${number} (page ${page.number})`),
      ),
    }
  return null
}

/** The sheet numbers of `pages` by `sheetNumberOf` (blank numbers left out). */
export function sheetNumbersOf<P extends PageCandidate>(
  pages: readonly P[],
  sheetNumberOf: ((page: P) => string | null | undefined) | undefined,
): [string, P][] {
  if (!sheetNumberOf) return []
  const out: [string, P][] = []
  for (const page of pages) {
    const number = sheetNumberOf(page)?.trim()
    if (number) out.push([number, page])
  }
  return out
}

/** The page `ref` names among `pages` (the rule above), or the refusal. */
export function resolvePageRef<P extends PageCandidate>(
  pages: readonly P[],
  ref: PageInput,
  options: PageResolveOptions<P> = {},
): PageResolution<P> {
  if (typeof ref === 'number') return pageByIdOrNumber(pages, ref)!
  const exact = pageByIdOrNumber(pages, ref, { prefix: false })
  if (exact) return exact
  const bySheet = pageBySheetNumber(pages, ref, sheetNumbersOf(pages, options.sheetNumberOf))
  if (bySheet) return bySheet
  return pageByIdOrNumber(pages, ref) ?? { refusal: noPageRefusal(ref, options.listWith) }
}

/**
 * The pages `refs` name (once each, in the order named), or one refusal naming every reference
 * that names no page (and the first other refusal: an ambiguous sheet number or prefix).
 */
export function resolvePageRefs<P extends PageCandidate>(
  pages: readonly P[],
  refs: readonly PageInput[],
  options: PageResolveOptions<P> = {},
): { pages: P[] } | { refusal: string; unknown: string[] } {
  const out: P[] = []
  const unknown: { ref: string; refusal: string }[] = []
  let other: string | null = null
  for (const ref of refs) {
    const found = resolvePageRef(pages, ref, options)
    if ('page' in found) {
      if (!out.includes(found.page)) out.push(found.page)
    } else if (found.refusal.startsWith('There is no'))
      unknown.push({ ref: String(ref), refusal: found.refusal })
    else other ??= found.refusal
  }
  const names = unknown.map((item) => item.ref)
  if (other) return { refusal: other, unknown: names }
  if (unknown.length === 1) return { refusal: unknown[0]!.refusal, unknown: names }
  if (unknown.length)
    return {
      refusal: `There are no pages or sheets ${names.map((ref) => `"${ref}"`).join(', ')}; the PDF has ${pages.length}. List them with ${options.listWith ?? DEFAULT_LIST_WITH}.`,
      unknown: names,
    }
  return { pages: out }
}

/**
 * The old names of the page fields (AT2): `page` for `pageId`, `pages` for `pageIds`. Taken for one
 * release, then refused; the listed schemas show only the new names.
 */
export const OLD_PAGE_FIELDS: Readonly<Record<string, string>> = {
  page: 'pageId',
  pages: 'pageIds',
}

/**
 * `aliases` with the old page field names of `input` added (`OLD_PAGE_FIELDS`): for each of
 * `pageId` and `pageIds` the input has at its top level, unless the input still has the old field
 * itself or `aliases` names it. Undefined when there are none.
 */
export function withPageFieldAliases(
  input: ZodType,
  aliases?: AgentInputAliases,
): AgentInputAliases | undefined {
  const out: Record<string, string> = { ...aliases }
  if (input instanceof ZodObject) {
    const shape = input.shape as Record<string, unknown>
    for (const [old, current] of Object.entries(OLD_PAGE_FIELDS))
      if (current in shape && !(old in shape) && !(old in out)) out[old] = current
  }
  return Object.keys(out).length ? out : undefined
}

/** A page of a document as the edit tools match it: its label as its sheet number. */
interface DocumentPage extends PageCandidate {
  label: string
}

/** The pages of `document` with their numbers. */
export const documentPages = (document: PdfDocument): readonly DocumentPage[] =>
  document.pages.map((page, index) => ({ id: page.id, number: index + 1, label: page.label }))

/** A page's label as its sheet number (`apply_page_labels` labels a set’s pages so). */
export const labelAsSheetNumber = (page: { label?: string | null }): string | null =>
  page.label?.trim() || null

/**
 * The id of the page of `document` that `ref` names (id, number, label as sheet number, id
 * prefix), or the refusal: the edit tools' resolver (synchronous: `plan` runs in `apply_batch`).
 */
export function resolveDocumentPage(
  document: PdfDocument,
  ref: PageInput,
): string | { refusal: string } {
  const found = resolvePageRef(documentPages(document), ref, {
    sheetNumberOf: labelAsSheetNumber,
    listWith: 'list_pages',
  })
  return 'page' in found ? found.page.id : found
}

/** The ids of the pages of `document` that `refs` name (once each), or the refusal. */
export function resolveDocumentPages(
  document: PdfDocument,
  refs: readonly PageInput[],
): string[] | { refusal: string } {
  const found = resolvePageRefs(documentPages(document), refs, {
    sheetNumberOf: labelAsSheetNumber,
    listWith: 'list_pages',
  })
  return 'pages' in found ? found.pages.map((page) => page.id) : { refusal: found.refusal }
}

/** The pages of a store as references resolve against them (`SheetQuery.pages`). */
export type PageRowsQuery = { pages(): readonly { id: string; label: string }[] }

/**
 * The ids of the pages `refs` name among a store's pages (`SheetQuery.pages()`: a project tab's
 * every sheet, loaded or not), by id, number, label as sheet number or id prefix; or the refusal.
 */
export function resolveQueryPages(
  query: PageRowsQuery,
  refs: readonly PageInput[],
): string[] | { refusal: string } {
  const pages = query
    .pages()
    .map((row, index) => ({ id: row.id, number: index + 1, label: row.label }))
  const found = resolvePageRefs(pages, refs, {
    sheetNumberOf: labelAsSheetNumber,
    listWith: 'list_pages',
  })
  return 'pages' in found ? found.pages.map((page) => page.id) : { refusal: found.refusal }
}

/** The id of the page `ref` names among a store's pages (`resolveQueryPages`), or the refusal. */
export function resolveQueryPage(
  query: PageRowsQuery,
  ref: PageInput,
): string | { refusal: string } {
  const found = resolveQueryPages(query, [ref])
  return Array.isArray(found) ? found[0]! : found
}
