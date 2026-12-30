/**
 * Visual Search's agent tools: `find_symbols` boxes one symbol on a page and finds it across the
 * set (or the document, or the page), with the same bands, Not counted reasons, notes, marks and
 * Similar, not the same groups as the Visual Search section, paged. Its searches are counted by
 * `place_symbol_counts` (`./count-symbols-tool.ts`).
 *
 * `find_symbols` is a `documentKind: 'any'` read tool over the background reader
 * (`./document-reader.ts`), registered with the other PDF read tools (`./read-entry.ts`); the walk
 * is `runVisualSearch` (`../visual-search/run.ts`) over the app's sources (the drawing index's
 * service and store), so it gives what the section gives. The search is kept
 * (`../visual-search/agent-searches.ts`) for paging and for `place_symbol_counts`.
 */
import {
  defaultVisualSearchOptions,
  VISUAL_SEARCH_DEFAULT_VIEW_KINDS,
  VISUAL_SEARCH_ELEVATION_VIEW_KINDS,
} from '../visual-search/options'
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { cursorOffset, listPage, pagingInputWithOffset } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import { isSupersededInRegister } from '../../persistence/project-register'
import { type ProjectDocument, pdfMembers } from '../../persistence/project-document'
import { SET_DISCIPLINES, type SetDiscipline } from '../../persistence/set-disciplines'
import { chooseOwner } from '../../shell/document-owner-rule'
import { drawingIndexStore } from '../drawing-index/cache'
import { readDocumentIndex } from '../drawing-index/index-view'
import type { ViewKind } from '../drawing-index/passes'
import {
  keepVisualSearch,
  type KeptVisualSearch,
  visualSearchByRef,
} from '../visual-search/agent-searches'
import { boxRasterTemplate, makeTemplate } from '../visual-search/matchers'
import type {
  VisualBand,
  VisualExcludedReason,
  VisualHit,
  VisualPageResult,
  VisualSearchOptions,
  VisualSearchScope,
  VisualTemplate,
} from '../visual-search/model'
import { runVisualSearch, type VisualSearchSources } from '../visual-search/run'
import { appVisualSearchSources } from '../visual-search/sources'
import { hasOwnFile } from '../store/project-view-source'
import { targetSheetsIndex } from './target-index'
import { mmToPt, round } from './define'
import { defineReadTool, documentIdField } from './document-read-tools'
import type { PdfDocumentReader, PdfReadTarget } from './document-reader-core'
import { type PdfVisualSearch, visualTemplateOf } from '../visual-search/saved'
import { drawingPageInput, drawingSource, pageOf } from './drawing-source'
import { boxInput, boxMmOf } from './area-input'
import { needsIndexOf } from './index-needs'
import { bandLevel, reviewed } from './review'
import { drawingIndexService } from '../drawing-index/service-lending'
import type { SetToolDeps } from './set-tools'

const BANDS = ['exact', 'strong', 'review'] as const satisfies readonly VisualBand[]
const BAND_RANK: Record<VisualBand, number> = { exact: 0, strong: 1, review: 2 }
const VIEW_KINDS = [
  'plan',
  'rcp',
  'elevation',
  'section',
  'detail',
  'schedule',
  'legend',
  'other',
] as const satisfies readonly ViewKind[]
/** The symbol's box (C5: either shape, as read_legend's rows give it). */
const box = boxInput

const optionsInput = z
  .strictObject({
    anySize: z
      .boolean()
      .optional()
      .describe('Match up to scale (symbols drawn in model units, details at another scale)'),
    sameRotation: z
      .boolean()
      .optional()
      .describe('Keep only matches turned like the boxed symbol (within 2°)'),
    elevations: z
      .boolean()
      .optional()
      .describe('Count hits in elevations too (plans and RCPs count by default)'),
    viewKinds: z
      .array(z.enum(VIEW_KINDS))
      .optional()
      .describe('The view kinds whose hits count, instead of plans and RCPs (and elevations)'),
    disciplines: z
      .array(z.enum(SET_DISCIPLINES))
      .optional()
      .describe('Only sheets of these disciplines'),
    levels: z
      .array(z.string().min(1))
      .optional()
      .describe('Only hits in views of these levels (as list_views names them)'),
  })
  .describe(
    'How to match and what counts; absent: same size, any rotation and mirror, plans and RCPs.',
  )

const scopeInput = z
  .union([
    z.enum(['set', 'document', 'page']),
    z.strictObject({
      pages: z
        .array(
          z.strictObject({
            documentId: z.string().min(1).optional().describe('Absent: the PDF the symbol is on'),
            pages: z.array(drawingPageInput).min(1),
          }),
        )
        .min(1),
    }),
  ])
  .describe(
    'Where to search: "set" (default: every PDF of the project, earlier revisions left out; the PDF alone when it is in no project), "document", "page", or { pages } by PDF.',
  )

const findSymbolsInput = z.strictObject({
  documentId: documentIdField,
  pageId: drawingPageInput
    .optional()
    .describe('The page the symbol is boxed on; absent: the page on screen, else the first'),
  box: box.optional(),
  searchRef: z
    .string()
    .min(1)
    .optional()
    .describe(
      'An earlier find_symbols search (its searchRef): returns more of its hits (cursor) without searching again',
    ),
  searchId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'A saved Visual Search of the PDF (list_visual_searches, on the tab of the PDF or the Sheets tab of its project), searched again with its template and options; place_symbol_counts then adds to it',
    ),
  scope: scopeInput.optional(),
  setId: z
    .string()
    .min(1)
    .optional()
    .describe('The project for scope "set"; absent: the PDF’s project'),
  options: optionsInput.optional(),
  minBand: z
    .enum(BANDS)
    .default('review')
    .describe('The lowest band listed: exact, strong or review (default)'),
  notCounted: z
    .boolean()
    .default(false)
    .describe('List the hits not counted (legends, schedules, details, title blocks…) too'),
  ...pagingInputWithOffset(PDF_VISUAL_SEARCH.agent.pageSize, PDF_VISUAL_SEARCH.agent.maxPageSize),
})

type FindSymbolsInput = z.output<typeof findSymbolsInput>

/** The options of a call. */
function optionsOf(
  input: z.output<typeof optionsInput> | undefined,
  scope: VisualSearchScope,
): VisualSearchOptions {
  const defaults = defaultVisualSearchOptions()
  return {
    anySize: input?.anySize ?? defaults.anySize,
    sameRotation: input?.sameRotation ?? defaults.sameRotation,
    scope,
    countedViewKinds: input?.viewKinds
      ? [...input.viewKinds]
      : [
          ...(input?.elevations
            ? VISUAL_SEARCH_ELEVATION_VIEW_KINDS
            : VISUAL_SEARCH_DEFAULT_VIEW_KINDS),
        ],
    ...(input?.disciplines?.length
      ? { disciplines: [...input.disciplines] as SetDiscipline[] }
      : {}),
    ...(input?.levels?.length ? { levels: [...input.levels] } : {}),
  }
}

/**
 * The project to search for scope `set`: `setId`, else the one whose own view the document is
 * (`own`, its store's project: a project's Sheets tab), else the PDF's owner by the one rule
 * (`chooseOwner`: its home, else the one project holding it); null: none or several.
 */
async function projectFor(
  deps: SetToolDeps,
  documentId: string,
  setId: string | undefined,
  own: string | null = null,
): Promise<ProjectDocument | null | { refusal: string }> {
  setId ??= own ?? undefined
  if (setId)
    try {
      return await deps.editor.read(setId)
    } catch (error) {
      return {
        refusal: error instanceof Error ? error.message : `The project “${setId}” cannot be read.`,
      }
    }
  const containing = await deps.library.projectsContaining(documentId).catch(() => [])
  // A document no project lists as a member (a sheet file): the project whose register holds it.
  // C6: the owner rule (home, else the one project holding it), no UI state.
  const owner = chooseOwner(containing)
  const chosen =
    (owner.kind === 'project' ? owner.id : null) ??
    (await deps.reader.registerOf?.(documentId).catch(() => null))?.projectId
  if (!chosen) return null
  return deps.editor.read(chosen).catch(() => null)
}

/**
 * The sources over the app's drawing index, else over the tool's reader alone. A view with no file
 * of its own (a project's Sheets tab) reads its sheets' index through its store, per sheet file
 * (`targetSheetsIndex`); every other document as the sources read it.
 */
function sourcesOf(reader: PdfDocumentReader): VisualSearchSources {
  const sources = appVisualSearchSources() ?? {
    target: (documentId) => reader.target(null, documentId),
    index: (document) => readDocumentIndex(document, drawingIndexStore()),
  }
  return {
    ...sources,
    async index(document, signal) {
      if (hasOwnFile(document)) return sources.index(document, signal)
      const target = await reader.target(null, document.documentId).catch(() => null)
      if (!target || 'refusal' in target || !target.store) return sources.index(document, signal)
      const indexes = await target.store.indexOf(undefined, { store: drawingIndexStore(), signal })
      return targetSheetsIndex(target, indexes)
    },
  }
}

/** A hit as the tools give it: PDF points, degrees, the page by number and sheet. */
function hitOut(hit: VisualHit, page: VisualPageResult) {
  return {
    id: hit.id,
    documentId: hit.documentId,
    page: hit.pageIndex + 1,
    ...(hit.pageId ? { pageId: hit.pageId } : {}),
    ...(page.sheetNumber ? { sheet: page.sheetNumber } : {}),
    x: mmToPt(hit.pose.x),
    y: mmToPt(hit.pose.y),
    rotationDeg: round((hit.pose.rotation * 180) / Math.PI, 1),
    ...(hit.pose.mirrored ? { mirrored: true } : {}),
    ...(hit.pose.scale !== 1 ? { scale: round(hit.pose.scale, 3) } : {}),
    score: round(hit.score, 3),
    band: hit.band,
    // C3: the band as the one vocabulary (exact high, strong medium, review low).
    ...reviewed(bandLevel(hit.band), [
      hit.band === 'review' && 'review-band',
      page.scopePending && 'views-not-indexed',
      ...(hit.notes ?? []),
    ]),
    source: hit.source,
    ...(hit.mark ? { mark: hit.mark } : {}),
    ...(hit.excluded ? { excluded: hit.excluded } : {}),
    ...(hit.notes?.length ? { notes: hit.notes } : {}),
    ...(hit.view ? { view: hit.view } : {}),
    ...(hit.countedTwiceWith?.length ? { countedTwiceWith: hit.countedTwiceWith } : {}),
  }
}

/** A search's answer, or the refusal of a cursor `find_symbols` did not give. */
const answered = <T>(out: T | string) =>
  typeof out === 'string' ? agentRefusal(out) : agentOk(out)

/** A kept search's answer: totals, the page of hits asked for, the groups. */
function searchOut(
  search: KeptVisualSearch,
  input: Pick<FindSymbolsInput, 'minBand' | 'notCounted' | 'offset' | 'cursor' | 'limit'>,
) {
  const minRank = BAND_RANK[input.minBand]
  const totals = { exact: 0, strong: 0, review: 0 }
  const notCounted: Partial<Record<VisualExcludedReason, number>> = {}
  const listed: { hit: VisualHit; page: VisualPageResult }[] = []
  const sheets = new Set<string>()
  const marks: Record<string, number> = {}
  const similar = new Map<
    string,
    { signature: string; count: number; sheets: Set<string>; sample: ReturnType<typeof hitOut>[] }
  >()
  for (const page of search.pages) {
    const hits = [...page.hits].sort((a, b) => b.score - a.score)
    for (const hit of hits) {
      if (hit.excluded) {
        notCounted[hit.excluded] = (notCounted[hit.excluded] ?? 0) + 1
        if (input.notCounted) listed.push({ hit, page })
        continue
      }
      totals[hit.band]++
      if (BAND_RANK[hit.band] > minRank) continue
      sheets.add(`${page.documentId}|${page.pageIndex}`)
      if (hit.mark) marks[hit.mark] = (marks[hit.mark] ?? 0) + 1
      listed.push({ hit, page })
    }
    for (const group of page.similar) {
      const entry = similar.get(group.signature) ?? {
        signature: group.signature,
        count: 0,
        sheets: new Set<string>(),
        sample: [],
      }
      entry.count += group.hits.length
      entry.sheets.add(`${page.documentId}|${page.pageIndex}`)
      for (const hit of group.hits)
        if (entry.sample.length < PDF_VISUAL_SEARCH.agent.similarSample)
          entry.sample.push(hitOut(hit, page))
      similar.set(group.signature, entry)
    }
  }
  const paged = listPage(listed, input, 'find_symbols')
  if (typeof paged === 'string') return paged
  const start = input.cursor !== undefined ? (cursorOffset(input.cursor) ?? 0) : (input.offset ?? 0)
  // C4: pages searched before their views were indexed, per PDF (their hits count everywhere).
  const pendingPages = new Map<string, string[]>()
  for (const page of search.pages)
    if (page.scopePending && page.pageId) {
      const pages = pendingPages.get(page.documentId) ?? []
      if (!pages.includes(page.pageId)) pages.push(page.pageId)
      pendingPages.set(page.documentId, pages)
    }
  const needsIndex = needsIndexOf(
    drawingIndexService(),
    [...pendingPages].map(([documentId, pageIds]) => ({
      documentId,
      pageIds,
      passes: [...PDF_VISUAL_SEARCH.job.indexPasses],
    })),
  )
  return {
    searchRef: search.ref,
    needsReview: totals.review,
    template: {
      kind: search.template.kind,
      segments: search.template.segments.length / 4,
      sizeMm: round(search.template.radiusMm * 2, 2),
      ...(search.template.tag ? { tag: search.template.tag.literal } : {}),
    },
    scope: search.options.scope.kind,
    members: search.members,
    pagesSearched: search.pages.length,
    totals: {
      found: totals.exact + totals.strong + totals.review,
      ...totals,
      sheets: sheets.size,
      notCounted,
      ...(Object.keys(marks).length ? { byMark: marks } : {}),
      similar: [...similar.values()].reduce((sum, group) => sum + group.count, 0),
    },
    hits: paged.rows.map(({ hit, page }) => hitOut(hit, page)),
    ...paged.page,
    // `offset` and `nextOffset`, the names before C2, kept one release (AT2).
    offset: start,
    nextOffset: paged.page.nextCursor ? Number(paged.page.nextCursor) : null,
    similar: [...similar.values()].map((group) => ({
      signature: group.signature,
      count: group.count,
      sheets: group.sheets.size,
      sample: group.sample,
    })),
    notSearched: search.pages
      .filter((page) => page.notSearched)
      .map((page) => ({
        documentId: page.documentId,
        page: page.pageIndex + 1,
        ...(page.sheetNumber ? { sheet: page.sheetNumber } : {}),
        reason: page.notSearched,
      })),
    ...(search.pages.some((page) => page.scopePending)
      ? {
          scopePending: search.pages.filter((page) => page.scopePending).length,
        }
      : {}),
    ...(needsIndex ? { needsIndex } : {}),
    ...(search.failed.length ? { failed: search.failed } : {}),
    ms: Math.round(search.ms),
  }
}

/** Runs a new search for `find_symbols`; the kept search, or the refusal. */
async function newSearch(
  deps: SetToolDeps & { sources?: () => VisualSearchSources | null },
  target: PdfReadTarget,
  input: FindSymbolsInput,
): Promise<KeptVisualSearch | { refusal: string }> {
  // C4: the agent's search starts no index run and waits on none (`needsIndex` names the pages).
  const { indexInBackground: _indexInBackground, ...sources } =
    deps.sources?.() ?? sourcesOf(deps.reader)
  let template: VisualTemplate | null
  let originPageId: string
  let saved: PdfVisualSearch | null = null
  if (input.searchId) {
    // A saved Visual Search: its template and options, searched again.
    saved =
      target.document.records.visualSearches?.find((item) => item.id === input.searchId) ?? null
    if (!saved)
      return {
        refusal: `There is no saved Visual Search "${input.searchId}" in this PDF (list_visual_searches lists them).`,
      }
    template = visualTemplateOf(saved.template)
    const from =
      template.source.documentId === target.documentId
        ? target.document.pages[template.source.pageIndex]
        : null
    originPageId = from?.id ?? target.activePageId ?? target.document.pages[0]?.id ?? ''
  } else {
    if (!input.box)
      return {
        refusal:
          'Give box (the symbol on page), searchId (a saved search), or searchRef to page through an earlier search.',
      }
    const source = drawingSource(target)
    const page = await pageOf(source, input.pageId)
    if (typeof page === 'string') return { refusal: page }
    const pageIndex = page.number - 1
    originPageId = page.id
    const boxMm = boxMmOf(input.box)
    try {
      const [linework, text] = await Promise.all([
        source.linework(page.id, PDF_VISUAL_SEARCH.job.lineworkPaths),
        source.pageText(page.id),
      ])
      template = makeTemplate({ linework, text }, boxMm, target.documentId, pageIndex)
      // A page too dense to read, or a symbol that is no linework (an image): boxed in gray.
      if (!template && sources.rasterPages) {
        const raster = await sources.rasterPages(target).catch(() => null)
        if (raster) template = await boxRasterTemplate(raster, target.documentId, pageIndex, boxMm)
      }
    } catch (error) {
      return {
        refusal: `The drawing could not be read: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
    if (!template)
      return {
        refusal:
          'The box holds no drawing to search for: box one symbol (its lines wholly inside the box).',
      }
  }

  // The scope (P7): the set, the document, the page, or pages by PDF.
  const raw = input.scope ?? 'set'
  let scope: VisualSearchScope
  let members: { documentId: string; name: string; discipline?: SetDiscipline | null }[] | undefined
  let keepPage: ((documentId: string, pageId: string) => boolean) | undefined
  if (raw === 'set') {
    const own = target.store?.projectId() ?? null
    const project = await projectFor(deps, target.documentId, input.setId, own)
    if (project && 'refusal' in project) return project
    scope = { kind: 'set' }
    if (project && own === project.documentId) {
      // The project's own view: its sheets are the view's pages, from its store.
      members = [{ documentId: target.documentId, name: target.document.name }]
      keepPage = (documentId, pageId) => !isSupersededInRegister(project.sheets, documentId, pageId)
    } else if (project) {
      members = pdfMembers(project).map((member) => ({
        documentId: member.documentId,
        name: member.fileName,
        discipline: member.discipline ?? null,
      }))
      if (!members.some((member) => member.documentId === target.documentId))
        members.unshift({ documentId: target.documentId, name: target.document.name })
      keepPage = (documentId, pageId) => !isSupersededInRegister(project.sheets, documentId, pageId)
    }
  } else if (raw === 'document' || raw === 'page') scope = { kind: raw }
  else {
    const documentPages: { documentId: string; pageIndexes: number[] }[] = []
    for (const entry of raw.pages) {
      const other = entry.documentId ? await deps.reader.target(null, entry.documentId) : target
      if ('refusal' in other) return other
      const otherSource = drawingSource(other)
      const pageIndexes: number[] = []
      for (const ref of entry.pages) {
        const found = await pageOf(otherSource, ref)
        if (typeof found === 'string') return { refusal: found }
        pageIndexes.push(found.number - 1)
      }
      documentPages.push({ documentId: other.documentId, pageIndexes })
    }
    scope = { kind: 'pages', documentPages }
  }
  const options =
    saved && !input.options ? { ...saved.options, scope } : optionsOf(input.options, scope)
  const outcome = await runVisualSearch(
    {
      templates: [template],
      options,
      origin: { documentId: target.documentId, pageId: originPageId || null },
      ...(members ? { members } : {}),
      ...(keepPage ? { keepPage } : {}),
      signal: new AbortController().signal,
      status: 'Visual Search (agent)',
      unindexedPending: true,
    },
    sources,
  )
  const run = outcome.runs[0]
  return keepVisualSearch({
    template,
    options,
    ...(saved ? { savedSearchId: saved.id } : {}),
    pages: run.pages,
    members: members?.map(({ documentId, name }) => ({ documentId, name })) ?? [
      { documentId: target.documentId, name: target.document.name },
    ],
    failed: outcome.failed,
    ms: outcome.ms,
  })
}

/** `find_symbols` over the background reader (`deps.sources` for tests). */
export function createVisualSearchReadTools(
  deps: SetToolDeps & { sources?: () => VisualSearchSources | null },
): AnyAgentTool[] {
  const findSymbols = defineReadTool(deps.reader, {
    name: 'find_symbols',
    title: 'Find symbols',
    description:
      'Visual Search: finds every copy of one drawn symbol (a receptacle, a fixture, a door tag) across the project’s PDFs, matched by its linework at any rotation and mirrored, as the Visual Search section does. Box one symbol on a page (`pageId`, `box` in PDF points: { x, y, width, height } as read_legend rows give it, or { min, max }); the search walks the scope (default the project, earlier revisions left out) and returns `searchRef`, totals per band (exact, strong, review), hits Not counted by reason (legends, schedules, details, sections, elevations, title blocks: only plans and RCPs count by default), Similar, not the same groups, and pages not searched. Hits come paged (`limit`, `cursor` from nextCursor; again with `searchRef` to page without searching again), best first per page, each with its page, sheet, position (PDF points), rotation, score, band, mark, view and notes (may-be-counted-twice: an enlarged plan another plan of its level also shows; such hits are in the Review band). Each hit has a confidence from its band (exact high, strong medium, review low) and reasons; needsReview counts the review band: review it before counting. Pages whose views are not indexed are searched with their hits counting everywhere (scopePending): needsIndex names them, and nothing is indexed here (analyze_document, then search again). Count them with place_symbol_counts { searchRef } (a PDF tool: on a project it needs the Sheets tab of the project).',
    input: findSymbolsInput,
    async run(target, input) {
      if (input.searchRef) {
        const kept = visualSearchByRef(input.searchRef)
        if (!kept)
          return agentRefusal(
            `There is no search "${input.searchRef}" (searches are kept for this page only): search again with page and box.`,
          )
        return answered(searchOut(kept, input))
      }
      const search = await newSearch(deps, target, input)
      if ('refusal' in search) return agentRefusal(search.refusal)
      return answered(searchOut(search, input))
    },
  })
  return [findSymbols as AnyAgentTool]
}
