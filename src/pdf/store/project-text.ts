/**
 * The project's text search ("`searchText` reads the stored text and opens no reader. Budget: the
 * 2,137-page spec book searched in under 1 s"): `SheetQuery.searchText` of the project query
 * (`project-query.ts`) over the register's pages.
 *
 * - **Stored text first.** A sheet file's pages are read from their `text` entries in the derived
 *   store (`../drawing-index/text-pass.ts`), two reads of the store for the whole search (every
 *   searched revision's first page, then the rest of the spec sections' pages), no reader opened.
 *   Runs are made again only for pages whose text may hold the query; the hits are the reader's
 *   matcher's (`searchText` of `src/integrations/pdf/text.ts`), so they are those a reader gives.
 * - **Through the file otherwise:** a sheet file with a page not stored yet (taken in before the
 *   pass, or its intake still writing) is read as before, through its reader (seam 2, opening the
 *   file), and the pages read are stored, so the next search reads them from the store; the
 *   results stay complete.
 * - **Spec sections:** every page of the section's file from the sheet's own, each hit with its
 *   own page's id (`sectionPageOf`).
 * - **Earlier revisions** (`includeSuperseded`): after each sheet's current revision, its earlier
 *   ones, newest first, every hit naming its revision (`TextHit.revision`).
 * - **Stored only** (`storedOnly`, the agent's whole-project `find_text`): a sheet file not stored
 *   yet is skipped and named once to `onNotStored`; no reader is opened at all, so a search over
 *   hundreds of sheets answers from two store reads.
 */
import {
  pageSearchText,
  type PdfPageText,
  type PdfReader,
  isWholeWordAt,
  searchText as searchPageText,
} from '../../integrations/pdf'
import {
  pageTextOf,
  readTextEntries,
  type TextEntry,
  textKey,
  textMayMatch,
  writeTextEntries,
} from '../drawing-index/text-pass'
import { withStoredOcr } from '../ocr/ocr-pass'
import { readerPageTexts } from '../panel/reader-cache'
import { type ProjectRegister, type RegisterPage, sectionPageOf } from './project-pages'
import type { SheetContentResolver } from './project-types'
import type { TextHit, TextHitRevision, TextSearchOptions } from './types'

/** What the project's text search reads. */
export interface RegisterTextInput {
  register: ProjectRegister
  content: SheetContentResolver
}

/** A revision searched, and which of its pages (a spec section's) are asked for. */
interface Target {
  page: RegisterPage
  keep: (at: RegisterPage) => boolean
}

const revisionOf = (register: ProjectRegister, page: RegisterPage): TextHitRevision => {
  const issue = register.issue(page.revision.issueId)?.name
  return {
    pageId: page.revision.pageId,
    ...(page.revision.revision ? { label: page.revision.revision } : {}),
    ...(issue ? { issue } : {}),
    current: page.current,
  }
}

/** The revisions searched, in order (see the file comment). */
function targetsOf(register: ProjectRegister, options: TextSearchOptions): Target[] {
  const wanted = options.pageIds ? new Set(options.pageIds) : null
  // The revisions `wanted` names a page of (a spec section's page after the first names its own).
  const wantedRevisions = wanted
    ? new Set([...wanted].map((id) => register.page(id)?.revision))
    : null
  const wantedSheets = wanted ? new Set([...wanted].map((id) => register.page(id)?.sheet)) : null
  const every = () => true
  const targets: Target[] = []
  for (const page of register.current) {
    if (!wantedRevisions || wantedRevisions.has(page.revision))
      targets.push({ page, keep: wanted ? (at) => wanted.has(at.ref.pageId) : every })
    if (!options.includeSuperseded || (wantedSheets && !wantedSheets.has(page.sheet))) continue
    const earlier = register.revisions(page.sheet.id).filter((at) => !at.current)
    for (let i = earlier.length - 1; i >= 0; i--) targets.push({ page: earlier[i]!, keep: every })
  }
  return targets
}

/**
 * The stored entries of each sheet file target's pages from its own (index 0) on: a spec section's
 * every page of its file, else the one page; null for a page not stored.
 */
async function storedOf(targets: readonly Target[]): Promise<Map<Target, (TextEntry | null)[]>> {
  const files = targets.filter((target) => target.page.revision.sha256)
  const firsts = await readTextEntries(
    files.map(({ page }) => textKey(page.revision.sha256!, page.sourceIndex)),
  )
  const stored = new Map<Target, (TextEntry | null)[]>()
  const restKeys: ReturnType<typeof textKey>[] = []
  const restOf: Target[] = []
  files.forEach((target, i) => {
    const first = firsts[i] ?? null
    stored.set(target, [first])
    const { page } = target
    if (!first || page.sheet.kind !== 'spec') return
    for (let k = 1; page.sourceIndex + k < first.pages; k++) {
      restKeys.push(textKey(page.revision.sha256!, page.sourceIndex + k))
      restOf.push(target)
    }
  })
  const rest = await readTextEntries(restKeys)
  rest.forEach((entry, i) => stored.get(restOf[i]!)!.push(entry))
  return stored
}

/** The project's text hits, in register order (see the file comment). */
export async function* searchRegisterText(
  input: RegisterTextInput,
  query: string,
  options: TextSearchOptions = {},
): AsyncIterable<TextHit> {
  const may = textMayMatch(query)
  if (!may) return
  const { register, content } = input
  const targets = targetsOf(register, options)
  const stored = await storedOf(targets)
  const searchOptions = (left: number) => ({
    limit: left,
    ...(options.contextChars !== undefined ? { contextChars: options.contextChars } : {}),
    ...(options.matchCase ? { matchCase: true } : {}),
    // Whole words in the matcher, so `limit` counts those only.
    ...(options.wholeWord ? { wholeWord: true } : {}),
  })
  if (options.storedOnly) {
    const missing = targets.filter(
      (target) => !stored.get(target)?.every((entry) => entry !== null),
    )
    options.onNotStored?.(missing.map((target) => target.page.ref.pageId))
  }
  let left = options.limit ?? 1000
  for (const target of targets) {
    if (left <= 0) return
    const { page, keep } = target
    const sha = page.revision.sha256
    const entries = stored.get(target)
    let shown: Map<number, RegisterPage>
    let texts: PdfPageText[]
    if (entries?.every((entry) => entry !== null)) {
      // From the store: no reader.
      shown = new Map()
      texts = []
      entries.forEach((entry, k) => {
        const at = k === 0 ? page : sectionPageOf(register, page, k)
        if (!at || !keep(at)) return
        const index = page.sourceIndex + k
        shown.set(index, at)
        if (may(entry!.text)) texts.push(pageTextOf(entry!, index))
      })
    } else {
      // Through the file, as before the pass; a sheet file's pages read are stored.
      if (!sha || options.storedOnly) continue
      const reader: PdfReader | null = content.readerOf(sha) ?? (await content.load?.(sha)) ?? null
      const index = page.sourceIndex
      if (!reader) continue
      shown = new Map([[index, page]])
      if (sha && page.sheet.kind === 'spec')
        for (let k = 1; index + k < reader.pageCount; k++) {
          const next = sectionPageOf(register, page, k)
          if (next) shown.set(index + k, next)
        }
      const indexes = [...shown].filter(([, at]) => keep(at)).map(([at]) => at)
      if (!indexes.length) continue
      texts = await withStoredOcr(sha, await readerPageTexts(reader, indexes))
      // A page whose text failed to read reads as empty: not stored, read again next time.
      if (sha)
        await writeTextEntries(
          sha,
          reader.pageCount,
          texts.filter((text) => text.runs.length > 0),
        )
    }
    if (!texts.length) continue
    const revision = options.includeSuperseded ? revisionOf(register, page) : null
    const searchable = new Map<number, string>()
    const matchOf = (pageIndex: number, start: number, end: number) => {
      let text = searchable.get(pageIndex)
      if (text === undefined) {
        const page = texts.find((each) => each.pageIndex === pageIndex)
        text = page ? pageSearchText(page) : ''
        searchable.set(pageIndex, text)
      }
      return { text: text.slice(start, end), wholeWord: isWholeWordAt(text, start, end) }
    }
    for (const { pageIndex, ...hit } of searchPageText(texts, query, searchOptions(left))) {
      if (left <= 0) return
      const at = shown.get(pageIndex) ?? page
      const match = options.withMatch ? matchOf(pageIndex, hit.start, hit.end) : null
      left--
      yield {
        ...hit,
        ref: at.ref,
        pageId: at.ref.pageId,
        ...(revision ? { revision } : {}),
        ...(options.withMatch && match ? { match } : {}),
      }
    }
  }
}

/**
 * The text of the register's pages `pageIds`, in their order (`SheetQuery.pageTexts`, the
 * `export_rows` page text of a project): from the stored text pass, one read of the store for them
 * all, else through each page's sheet file (its pages read are stored, as the search stores them).
 * Null for a page the register does not have, of no sheet file, or whose file cannot be opened.
 */
export async function readRegisterPageTexts(
  input: RegisterTextInput,
  pageIds: readonly string[],
): Promise<(PdfPageText | null)[]> {
  const { register, content } = input
  const pages = pageIds.map((id) => {
    const page = register.page(id)
    return page?.revision.sha256 ? { sha: page.revision.sha256, index: page.sourceIndex } : null
  })
  const filed = pages.flatMap((page, i) => (page ? [{ ...page, i }] : []))
  const entries = await readTextEntries(filed.map(({ sha, index }) => textKey(sha, index)))
  const texts: (PdfPageText | null)[] = pageIds.map(() => null)
  const unstored = new Map<string, { index: number; i: number }[]>()
  filed.forEach(({ sha, index, i }, k) => {
    const entry = entries[k]
    if (entry) texts[i] = pageTextOf(entry, index)
    else unstored.set(sha, [...(unstored.get(sha) ?? []), { index, i }])
  })
  for (const [sha, wanted] of unstored) {
    const reader: PdfReader | null = content.readerOf(sha) ?? (await content.load?.(sha)) ?? null
    if (!reader) continue
    const read = await withStoredOcr(
      sha,
      await readerPageTexts(
        reader,
        wanted.map(({ index }) => index),
      ),
    )
    for (const { index, i } of wanted) texts[i] = read.find((t) => t.pageIndex === index) ?? null
    // A page whose text failed to read reads as empty: not stored, read again next time.
    await writeTextEntries(
      sha,
      reader.pageCount,
      read.filter((text) => text.runs.length > 0),
    )
  }
  return texts
}
