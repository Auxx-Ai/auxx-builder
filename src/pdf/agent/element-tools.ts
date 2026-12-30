/**
 * The drawing index's elements and checks as tools: `query_elements` lists the elements of a set's
 * drawings (schedule rows with their tags on the plans and the shapes those tag, and the element
 * findings) and `get_index_issues` the checks (rows without tags, tags without rows, untagged
 * shapes, counts that differ, count points off their shapes) with the findings detached from the
 * index. Both read the derived store only (`../drawing-index/index-view.ts`), never a page: a PDF
 * not indexed is named in `notIndexed`, to be read with `analyze_document`.
 *
 * Which drawings: every PDF member of the set (as the set tools find it, `./set-tools.ts`), at
 * most `MAX_MEMBERS`; with the PDF in no set, that PDF alone and no findings. `documentKind:
 * 'any'` read tools, registered app-wide with the set tools (`./read-entry.ts`).
 */
import { z } from 'zod'
import { agentOk, agentRefusal, defineAgentTool } from '../../agent/core/define'
import {
  capList,
  cappedList,
  listPage,
  pagingInputWithOffset,
  type ListPageFields,
} from '../../agent/core/paging'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { PdfBox } from '../../integrations/pdf'
import { pdfMembers, type ProjectDocument } from '../../persistence/project-document'
import {
  ELEMENT_KINDS,
  findingAttachments,
  type SetFinding,
  sheetToSheetLinks,
} from '../../persistence/set-findings'
import { foldMark } from '../drawing/schedule'
import { foldSheetNumber } from '../drawing/title-block'
import { drawingIndexStore } from '../drawing-index/cache'
import { drawingIndexService } from '../drawing-index/service-lending'
import {
  type DrawingElement,
  drawingElements,
  INDEX_CHECK_KINDS,
  indexChecks,
  indexSchedules,
} from '../drawing-index/elements'
import { type DocumentIndex, readDocumentIndex, readStoreIndex } from '../drawing-index/index-view'
import { levelChecks } from '../drawing-index/level-checks'
import { referenceChecks } from '../drawing-index/reference-checks'
import { type LinkedOccurrence, linkedOccurrences } from '../drawing-index/linked-sheets'
import { findingText } from '../drawing-index/panel-model'
import { scaleAt } from '../measure/scale'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import type { PdfDocument } from '../model/document'
import { mmToPt, pointToPt, round } from './define'
import type { PdfReadTarget } from './document-reader-core'
import { documentOfIndex } from './target-index'
import { needsIndexOfUnindexed } from './index-needs'
import {
  findingIndexOf,
  openDocumentId,
  ownProjectOf,
  setIdFor,
  type SetToolDeps,
} from './set-tools'
import { projectTabIdOf } from './open-pdfs'
import { rememberSetCalloutKeys } from '../drawing-index/callout-resolver'
import {
  registerCalloutKeysBesides,
  registerNamesSheetFiles,
} from '../drawing-index/register-callouts'
import {
  namedProjectIndex,
  projectIndexDocuments,
  projectIndexSheets,
  projectSheetDocument,
} from '../drawing-index/project-source'
import { boxOut } from './area-input'

/** Member PDFs read for one call at most (a set is a project, not a library). */
export const MAX_MEMBERS = 60

/** An element's occurrences (and linked occurrences) listed at most (`occurrencesTotal` past it). */
const MAX_OCCURRENCES = 500

/**
 * A paged answer's fields (C2) with the members `drawings` left out (C9), and `nextOffset`, the
 * deprecated name of `nextCursor`, kept one release (AT2).
 */
function pagedOut(page: ListPageFields, drawings: Drawings): Record<string, unknown> {
  const left = drawingsLeftOut(drawings)
  const notes = [...(page.notes ?? []), ...(left.notes ?? [])]
  return {
    ...page,
    ...(page.nextCursor ? { nextOffset: Number(page.nextCursor) } : {}),
    ...left,
    ...(notes.length ? { notes } : {}),
  }
}

const NO_STORE =
  'The drawing index is not available here (no derived store): read the pages with the readers.'

const setIdField = z
  .string()
  .min(1)
  .optional()
  .describe(
    'A project of the library. Absent: the project the open document was opened from or is in.',
  )
const documentField = z
  .string()
  .min(1)
  .optional()
  .describe(
    'Only this PDF of the project (or, in no project, this PDF). Absent: every PDF of the project.',
  )

export interface Drawings {
  set: ProjectDocument | null
  documents: PdfDocument[]
  indexes: DocumentIndex[]
  findings: readonly SetFinding[]
  notIndexed: { documentId: string; name: string; state: string }[]
  /** Member PDFs that could not be read, with why (C9: named, never dropped silently). */
  notRead?: { documentId: string; reason: string }[]
  /**
   * Member PDFs past `MAX_MEMBERS`, not read by this call (C2): name one with `documentId` to read
   * it.
   */
  membersLeftOut?: string[]
  /**
   * The view the drawings were read through, when its pages are other documents' (a project's
   * Sheets tab, named or on screen): the indexes and documents are its pages' real documents (the
   * sheet files), and its page ids and numbers name their pages.
   */
  view?: PdfReadTarget
}

/** The set's PDFs and their stored index, or the refusal (also the quantity port's, `./element-source.ts`). */
export async function drawingsFor(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  input: { setId?: string; documentId?: string },
): Promise<Drawings | { refusal: string }> {
  const store = (deps.store ?? drawingIndexStore)()
  if (!store) return { refusal: NO_STORE }
  // A project's sheets tab named or on screen, or the project's id named as the document (SR18):
  // the project, every sheet of it.
  // SG-8: the project through the store of the view (`ownProjectOf`).
  const namedProject = ownProjectOf(host, input.documentId)
  const tab = namedProject ?? ownProjectOf(host, openDocumentId(host))
  const asProject = !!namedProject || (!!input.documentId && input.documentId === input.setId)
  const named = asProject ? undefined : input.documentId
  const id = input.setId ?? tab ?? (await setIdFor(deps, host, undefined, named ? [named] : []))
  let set: ProjectDocument | null = null
  let ids: string[]
  if (typeof id === 'string') {
    try {
      set = await deps.editor.read(id)
    } catch (error) {
      return {
        refusal: error instanceof Error ? error.message : `The project “${id}” cannot be read.`,
      }
    }
    // A project of sheet files asked by its id or tab: the register's current sheets (SR18).
    const fromRegister =
      tab || input.setId ? await projectDrawings(deps, host, set, store, named) : null
    if (fromRegister) return fromRegister
    ids = pdfMembers(set).map((member) => member.documentId)
    if (named) {
      if (!ids.includes(named))
        return {
          refusal: `“${named}” is no PDF of the project “${set.name}”.`,
        }
      ids = [named]
    }
  } else {
    // In no set: the named PDF or the one on screen, without findings.
    if (input.setId) return { refusal: id.refusal }
    const target = await deps.reader.target(host, input.documentId)
    if ('refusal' in target) return { refusal: id.refusal }
    ids = [target.documentId]
  }
  const documents: PdfDocument[] = []
  const indexes: DocumentIndex[] = []
  const notIndexed: Drawings['notIndexed'] = []
  const notRead: NonNullable<Drawings['notRead']> = []
  const members = capList(ids, MAX_MEMBERS)
  for (const documentId of members.rows) {
    const target = await deps.reader.target(set ? null : host, documentId)
    if ('refusal' in target) {
      notRead.push({ documentId, reason: target.refusal })
      continue
    }
    const index = await readDocumentIndex(target.document, store)
    documents.push(target.document)
    indexes.push(index)
    if (index.state !== 'current')
      notIndexed.push({
        documentId,
        name: target.document.name,
        state: index.state,
      })
  }
  return {
    set,
    documents,
    indexes,
    findings: set?.findings ?? [],
    notIndexed,
    ...(notRead.length ? { notRead } : {}),
    ...(members.truncated ? { membersLeftOut: ids.slice(members.rows.length) } : {}),
  }
}

/**
 * The fields of an answer naming the members `drawings` could not read or left out (C2, C9), with
 * the next step in `notes`.
 */
export function drawingsLeftOut(drawings: Drawings): {
  notRead?: Drawings['notRead']
  membersLeftOut?: string[]
  notes?: string[]
} {
  const notes: string[] = []
  if (drawings.notRead?.length)
    notes.push(
      `${drawings.notRead.length} PDF${drawings.notRead.length === 1 ? '' : 's'} of the project could not be read (notRead): the answer leaves them out.`,
    )
  if (drawings.membersLeftOut?.length)
    notes.push(
      `The project has more than ${MAX_MEMBERS} PDFs: ${drawings.membersLeftOut.length} were not read (membersLeftOut); name one with documentId to read it.`,
    )
  return {
    ...(drawings.notRead?.length ? { notRead: drawings.notRead } : {}),
    ...(drawings.membersLeftOut?.length ? { membersLeftOut: drawings.membersLeftOut } : {}),
    ...(notes.length ? { notes } : {}),
  }
}

/**
 * The project's Sheets tab while it is open: the PDF on screen when its store shows the project's
 * register (`PdfReadTarget.register`), else the tab open in another pane; null when it is not open.
 * (SG-8 gives the store its project id.)
 */
async function sheetsTabTarget(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  projectId: string,
): Promise<PdfReadTarget | null> {
  const usable = (target: PdfReadTarget | { refusal: string } | null) =>
    target && !('refusal' in target) && target.store && target.register?.projectId === projectId
      ? target
      : null
  const screen =
    host?.kind === 'pdf' ? await deps.reader.target(host, undefined).catch(() => null) : null
  return (
    usable(screen) ??
    usable(await deps.reader.target(null, projectTabIdOf(projectId)).catch(() => null))
  )
}

/**
 * The drawings of a project whose register names sheet files (the Drawing index's project source,
 * `../drawing-index/project-source.ts`): its drawing sheets at their current revisions in register
 * order, a sheet file read from its stored entries without opening it; named by the register. With
 * `documentId` one of them (a sheet file of the register); a member PDF outside the register (a
 * received volume, a spec book) is read as before: null, as for any other project. While the
 * project's Sheets tab is open, read through its sheet store (`readStoreIndex`), each sheet's
 * document its view with its scales and loaded records.
 */
async function projectDrawings(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  set: ProjectDocument,
  store: NonNullable<ReturnType<typeof drawingIndexStore>>,
  documentId: string | undefined,
): Promise<Drawings | null> {
  const sheets = set.sheets
  if (!sheets || !registerNamesSheetFiles(sheets)) return null
  let wanted = projectIndexDocuments(projectIndexSheets(set))
  if (documentId) {
    wanted = wanted.filter((each) => each.documentId === documentId)
    if (!wanted.length) return null
  }
  const documents: PdfDocument[] = []
  const indexes: DocumentIndex[] = []
  const notIndexed: Drawings['notIndexed'] = []
  const noteIndex = (index: DocumentIndex) => {
    indexes.push(index)
    if (index.state !== 'current')
      notIndexed.push({
        documentId: index.documentId,
        name: index.name,
        state: index.state,
      })
  }
  const view = await sheetsTabTarget(deps, host, set.documentId)
  if (view?.store) {
    // SG7: the register's sheet files only (a member PDF's register page has no index here).
    const refs = wanted.flatMap((each) =>
      each.sheets.map((sheet) => ({
        sheetId: sheet.sheetId,
        documentId: each.documentId,
        pageId: sheet.pageId,
      })),
    )
    for (const index of await readStoreIndex(view.store, store, refs)) {
      documents.push(documentOfIndex(view, index))
      noteIndex(index)
    }
    return {
      set,
      documents,
      indexes,
      findings: set.findings ?? [],
      notIndexed,
      view,
    }
  }
  for (const each of wanted) {
    const [first] = each.sheets
    // SG7: sheet files only, as through the tab; a member PDF's register page is left out.
    if (!first?.sha256) continue
    const document = projectSheetDocument({ ...first, sha256: first.sha256 })
    rememberSetCalloutKeys(each.documentId, registerCalloutKeysBesides(sheets, each.documentId))
    documents.push(document)
    noteIndex(namedProjectIndex(await readDocumentIndex(document, store), each))
  }
  return { set, documents, indexes, findings: set.findings ?? [], notIndexed }
}

/** The sheet number of a page (or "page 3"), from the index. */
function sheetOf(indexes: readonly DocumentIndex[], documentId: string, pageId: string): string {
  const index = indexes.find((item) => item.documentId === documentId)
  const sheet = index?.sheets?.find((item) => item.pageId === pageId)
  if (sheet?.sheetNumber) return sheet.sheetNumber
  const number = sheet?.pageNumber
  return number ? `page ${number}` : 'a page'
}

/** The views (with their level: a classification over the reading) holding a point. */
function viewsAt(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  documentId: string,
  pageId: string,
  at: { x: number; y: number },
) {
  const index = indexes.find((item) => item.documentId === documentId)
  const sheet = index?.sheets?.find((item) => item.pageId === pageId)
  return (sheet?.views ?? [])
    .filter(
      (view) =>
        at.x >= view.boxMm.minX &&
        at.x <= view.boxMm.maxX &&
        at.y >= view.boxMm.minY &&
        at.y <= view.boxMm.maxY,
    )
    .map((view) => {
      let level = view.level
      for (const finding of findings)
        if (
          finding.kind === 'classification' &&
          finding.field === 'level' &&
          finding.entry.documentId === documentId &&
          finding.entry.entryId === view.entryId
        )
          level = finding.value
      return { ...view, level }
    })
}

const INCLUDE = ['occurrences', 'row', 'shapes'] as const

/**
 * `needsIndex` (C4) for the PDFs of `drawings` not indexed, to spread into an answer: the run going
 * for each (the app's lent service; none headless), else analyze_document to call.
 */
export const needsIndexOut = (drawings: Pick<Drawings, 'notIndexed'>) => {
  const needsIndex = needsIndexOfUnindexed(drawingIndexService(), drawings.notIndexed)
  return needsIndex ? { needsIndex } : {}
}

// ── query_elements ────────────────────────────────────────────────────────────────────────────

const queryDrawing = (deps: SetToolDeps) =>
  defineAgentTool<AgentHostBase | null, z.ZodObject, Record<string, unknown>>({
    name: 'query_elements',
    title: 'Query elements',
    description: `The elements of a project's drawings from the drawing index: each schedule row's mark (its kind from the schedule: a door, window, column, beam, room, fixture or equipment schedule, as classified with record_findings or guessed from its title and headers) with its row (index in read_table's rows, values, sizes in mm, quantity; a column schedule's segments per level range) and its occurrences: the tags on the project's pages whose text is the mark (case, spaces and dashes aside; outside tables), each with its page, sheet, point (PDF points), symbol and the filled shape it tags (shapes pass) with its size; plus the element findings (status agent until the user checks them, confirmed after; candidates are read from the drawing and not yet recorded). Filters: kind, mark, sheet (an occurrence on it), view (an occurrence in it: its id, number or a part of its title), level (an occurrence in a view of that level). With a filter, sheets linked to sheets (link_sheets) count too: "linked" lists the occurrences of a linked sheet mapped onto the sheet asked for (a half's beam tags on the overall plan: point on this sheet, linkId, and where it is on its own sheet), each place once (one the sheet already has is left out); "linkedCount" counts them apart from occurrenceCount. "include" picks occurrences, row and shapes (default all). Reads the index only: PDFs not indexed are listed in notIndexed and needsIndex (nothing is started: analyze_document; shapes need analyze_document { passes: ["shapes"] }). Without setId the project of the open document; a PDF in no project alone. Pair with get_index_issues for what does not match.`,
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      documentId: documentField,
      kind: z.enum(ELEMENT_KINDS).optional(),
      mark: z.string().min(1).max(200).optional(),
      sheet: z.string().min(1).max(200).optional(),
      view: z.string().min(1).max(200).optional(),
      level: z.string().min(1).max(200).optional(),
      status: z.enum(['candidate', 'agent', 'confirmed']).optional(),
      include: z.array(z.enum(INCLUDE)).max(INCLUDE.length).optional(),
      ...pagingInputWithOffset(100, AGENT_LIMITS.maxListedRecords),
    }),
    async run(host, rawInput) {
      const input = rawInput as {
        setId?: string
        documentId?: string
        kind?: (typeof ELEMENT_KINDS)[number]
        mark?: string
        sheet?: string
        view?: string
        level?: string
        status?: DrawingElement['status']
        include?: (typeof INCLUDE)[number][]
        offset?: number
        cursor?: string
        limit: number
      }
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const { indexes, findings, documents } = drawings
      const include = new Set(input.include ?? INCLUDE)
      const schedules = indexSchedules(indexes, findings)
      const all = drawingElements(indexes, findings, schedules)
      const wantMark = input.mark ? foldMark(input.mark) : null
      const wantSheet = input.sheet ? foldSheetNumber(input.sheet) : null
      const wantView = input.view?.trim().toUpperCase()
      const wantLevel = input.level?.trim().toUpperCase()
      const placeFilter = wantSheet || wantView || wantLevel
      const inPlace = (occurrence: {
        documentId: string
        pageId: string
        atMm: { x: number; y: number }
      }) => {
        if (
          wantSheet &&
          foldSheetNumber(sheetOf(indexes, occurrence.documentId, occurrence.pageId)) !== wantSheet
        )
          return false
        if (!wantView && !wantLevel) return true
        const views = viewsAt(
          indexes,
          findings,
          occurrence.documentId,
          occurrence.pageId,
          occurrence.atMm,
        )
        return views.some(
          (view) =>
            (!wantView ||
              view.id.toUpperCase() === wantView ||
              view.number?.toUpperCase() === wantView ||
              !!view.title?.toUpperCase().includes(wantView)) &&
            (!wantLevel || !!view.level?.toUpperCase().includes(wantLevel)),
        )
      }
      // Sheets linked to sheets: with a place asked for, the occurrences on a linked sheet mapped
      // onto it (the halves' tags on the overall plan), each place counted once.
      const links = sheetToSheetLinks(drawings.set?.sheetLinks)
      const linkEnds = new Map<string, { documentId: string; pageId: string }>()
      for (const link of links)
        for (const end of [link.pdf, link.to]) linkEnds.set(`${end.documentId}|${end.pageId}`, end)
      const linkedIn = new Map<DrawingElement, LinkedOccurrence[]>()
      const linkedOf = (element: DrawingElement) => {
        if (!placeFilter || !links.length) return []
        let found = linkedIn.get(element)
        if (!found) {
          found = [...linkEnds.values()]
            .flatMap((end) =>
              linkedOccurrences(element.occurrences, links, indexes, end.documentId, end.pageId),
            )
            .filter(inPlace)
          linkedIn.set(element, found)
        }
        return found
      }
      const matching = all.filter(
        (element) =>
          (!input.kind || element.elementKind === input.kind) &&
          (!wantMark || foldMark(element.mark) === wantMark) &&
          (!input.status || element.status === input.status) &&
          (!placeFilter || element.occurrences.some(inPlace) || linkedOf(element).length > 0),
      )
      const paged = listPage(matching, input, 'query_elements')
      if (typeof paged === 'string') return agentRefusal(paged)
      const page = paged.rows
      const document = (id: string) => documents.find((item) => item.documentId === id)
      const realSize = (documentId: string, pageId: string, box: PdfBox, paperMm: number) => {
        const pdf = document(documentId)
        const scale = pdf
          ? scaleAt(pdf, pageId, {
              x: (box.minX + box.maxX) / 2,
              y: (box.minY + box.maxY) / 2,
            })
          : null
        return scale ? round(paperMm * scale.ratio, 1) : null
      }
      const elements = page.map((element) => {
        const row = element.schedule?.row
        const occurrences = placeFilter ? element.occurrences.filter(inPlace) : element.occurrences
        const linked = linkedOf(element)
        return {
          kind: element.elementKind,
          ...(element.otherKind ? { otherKind: element.otherKind } : {}),
          mark: element.mark,
          status: element.status,
          ...(element.finding ? { findingId: element.finding.id } : {}),
          ...(include.has('row') && element.schedule
            ? {
                schedule: {
                  documentId: element.schedule.documentId,
                  pageId: element.schedule.pageId,
                  sheet: sheetOf(indexes, element.schedule.documentId, element.schedule.pageId),
                  table: element.schedule.tableEntryId,
                  title: element.schedule.title,
                  ...(row
                    ? {
                        row: row.index,
                        values: row.values,
                        ...(row.widthMm !== undefined ? { width: round(row.widthMm, 1) } : {}),
                        ...(row.heightMm !== undefined ? { height: round(row.heightMm, 1) } : {}),
                        ...(row.depthMm !== undefined ? { depth: round(row.depthMm, 1) } : {}),
                        ...(row.levels ? { levels: row.levels } : {}),
                      }
                    : {}),
                  ...(element.schedule.segments?.length
                    ? {
                        segments: element.schedule.segments.map((segment) => ({
                          fromLevel: segment.fromLevel,
                          toLevel: segment.toLevel,
                          size: segment.size,
                          width: segment.widthMm === null ? null : round(segment.widthMm, 1),
                          depth: segment.depthMm === null ? null : round(segment.depthMm, 1),
                          ...(segment.reinf ? { reinf: segment.reinf } : {}),
                        })),
                      }
                    : {}),
                },
              }
            : {}),
          ...(element.quantity !== undefined ? { quantity: element.quantity } : {}),
          occurrenceCount: occurrences.length,
          ...(linked.length
            ? {
                linkedCount: linked.length,
                ...(include.has('occurrences')
                  ? {
                      ...cappedList('linked', linked, MAX_OCCURRENCES, (item) => ({
                        documentId: item.documentId,
                        pageId: item.pageId,
                        sheet: sheetOf(indexes, item.documentId, item.pageId),
                        at: pointToPt(item.atMm),
                        linkId: item.linkId,
                        from: {
                          documentId: item.occurrence.documentId,
                          pageId: item.occurrence.pageId,
                          sheet: sheetOf(
                            indexes,
                            item.occurrence.documentId,
                            item.occurrence.pageId,
                          ),
                          at: pointToPt(item.occurrence.atMm),
                          ...(item.occurrence.tagId
                            ? {
                                tagId: item.occurrence.tagId,
                                text: item.occurrence.text,
                              }
                            : {}),
                        },
                      })),
                    }
                  : {}),
              }
            : {}),
          ...(include.has('occurrences')
            ? {
                ...cappedList('occurrences', occurrences, MAX_OCCURRENCES, (occurrence) => ({
                  documentId: occurrence.documentId,
                  pageId: occurrence.pageId,
                  sheet: sheetOf(indexes, occurrence.documentId, occurrence.pageId),
                  at: pointToPt(occurrence.atMm),
                  from: occurrence.from,
                  ...(occurrence.tagId ? { tagId: occurrence.tagId, text: occurrence.text } : {}),
                  ...(occurrence.symbol ? { symbol: occurrence.symbol } : {}),
                  ...(occurrence.markupId ? { markupId: occurrence.markupId } : {}),
                  ...(include.has('shapes') && occurrence.shape
                    ? {
                        shape: {
                          entryId: occurrence.shape.entryId,
                          fill: occurrence.shape.fill,
                          box: boxOut(occurrence.shape.boxMm),
                          widthPt: round(mmToPt(occurrence.shape.widthMm), 2),
                          lengthPt: round(mmToPt(occurrence.shape.lengthMm), 2),
                          width: realSize(
                            occurrence.documentId,
                            occurrence.pageId,
                            occurrence.shape.boxMm,
                            occurrence.shape.widthMm,
                          ),
                          length: realSize(
                            occurrence.documentId,
                            occurrence.pageId,
                            occurrence.shape.boxMm,
                            occurrence.shape.lengthMm,
                          ),
                          rotationDeg: occurrence.shape.rotationDeg,
                        },
                      }
                    : {}),
                })),
              }
            : {}),
        }
      })
      const byKind: Record<string, number> = {}
      for (const element of matching)
        byKind[element.elementKind] = (byKind[element.elementKind] ?? 0) + 1
      const noShapes = indexes
        .filter((index) => !index.shapePages.length)
        .map((index) => index.name)
      return agentOk({
        setId: drawings.set?.documentId ?? null,
        ...(drawings.set ? { setName: drawings.set.name } : {}),
        documents: indexes.map((index) => ({
          documentId: index.documentId,
          name: index.name,
          indexedPages: index.indexedPages,
          pageCount: index.pageCount,
        })),
        schedules: schedules.map((schedule) => ({
          documentId: schedule.documentId,
          table: schedule.table.entryId,
          sheet: sheetOf(indexes, schedule.documentId, schedule.table.pageId),
          title: schedule.table.title,
          kind: schedule.reading.kind,
          from: schedule.kindSource,
          keyColumn: schedule.reading.keyColumn,
        })),
        byKind,
        elements,
        ...pagedOut(paged.page, drawings),
        ...(drawings.notIndexed.length ? { notIndexed: drawings.notIndexed } : {}),
        // C4: the same PDFs as analyze_document takes them; nothing is started here.
        ...needsIndexOut(drawings),
        ...(noShapes.length && include.has('shapes')
          ? {
              note: `No shapes indexed for ${noShapes.join(', ')}: analyze_document { passes: ["shapes"] } ties tags to the shapes they tag.`,
            }
          : {}),
      })
    },
  })

// ── get_index_issues ─────────────────────────────────────────────────────────────────────────

const getIndexIssues = (deps: SetToolDeps) =>
  defineAgentTool<AgentHostBase | null, z.ZodObject, Record<string, unknown>>({
    name: 'get_index_issues',
    title: 'Drawing index issues',
    description: `The checks of a project's drawings, from the drawing index and the findings, without asking: untagged-row (a schedule row with no tag on any indexed sheet), unscheduled-tag (a tag of a schedule's mark family, C15 beside C1 to C12, in no row), untagged-shape (a filled shape like the tagged ones, an untagged column; needs the shapes pass), count-differs (tags of a mark against the schedule's quantity), count-off-shape (a count markup point with no shape under it while the markup's other points sit on shapes, IL-76), drawing-list (a drawing list against the sheets found: a listed sheet in no PDF of the project, a sheet of a listed series not listed, a title that differs); levels and grids across the project (LG-9): grid-spacing (two neighboring gridlines of the project grid spaced differently between disciplines, or at one level of a discipline against its other levels), grid-missing (a gridline some disciplines' plans name and another's never do, or a name the saved project grid lacks; the text proposes an alias where the other discipline names a line between the same neighbors, “3A” against “3.5”; aliases are set by the person in Project › Levels and grids), level-elevation (a level whose difference between two disciplines' elevations is unlike the other levels'), view-without-level (a plan view at no level), level-missing-discipline (a level without a plan of a discipline whose plans run above and below it), column-stack (a column tag, through its view's fit, with no column on the next level up or down where that level's plan covers the spot); unresolved-reference (a SEE, SHEET or detail reference, "3/S501", "SEE S300", naming a sheet no drawing or register sheet of the project is; a series, "S300 SHEET SERIES", only when no sheet starts with its prefix, S3); and detached findings (their drawing entry is gone after a re-run; reattachable names the one near their old place). Each check has a stable id, its kind, text, document, page, sheet, point and box (PDF points), the element kind and mark it is about and the entries it names. Rejected entries are left out, and an exclusion finding over a check's place (record_findings { kind: "exclusion", scope: { documentId, page, region } }) dismisses it. Without setId the project of the open document; a PDF in no project alone.`,
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      documentId: documentField,
      kinds: z
        .array(z.enum([...INDEX_CHECK_KINDS, 'detached']))
        .min(1)
        .optional(),
      ...pagingInputWithOffset(200, AGENT_LIMITS.maxListedRecords),
    }),
    async run(host, rawInput) {
      const input = rawInput as {
        setId?: string
        documentId?: string
        kinds?: string[]
        offset?: number
        cursor?: string
        limit: number
      }
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const { indexes, findings } = drawings
      const kinds = input.kinds ? new Set(input.kinds) : null
      const set = drawings.set
      const checks = [
        ...indexChecks(indexes, findings),
        // Levels and grids across the project's drawings.
        ...levelChecks(indexes, {
          findings,
          register: set?.sheets,
          members: set?.members,
          aspects: aspectListFor(drawingTagsStore().getSnapshot()),
          levels: set?.levels,
          rejectedLevels: set?.rejectedLevels,
          levelShifts: set?.levelShifts,
          grid: set?.grid,
        }),
        // RY20: references to sheets the project does not have.
        ...referenceChecks(indexes, { findings, register: set?.sheets }),
      ].filter((check) => !kinds || kinds.has(check.kind))
      const issues: Record<string, unknown>[] = checks.map((check) => ({
        id: check.id,
        kind: check.kind,
        text: check.text,
        documentId: check.documentId,
        pageId: check.pageId,
        ...(check.pageId ? { sheet: sheetOf(indexes, check.documentId, check.pageId) } : {}),
        ...(check.atMm ? { at: pointToPt(check.atMm) } : {}),
        ...(check.boxMm ? { box: boxOut(check.boxMm) } : {}),
        ...(check.elementKind ? { elementKind: check.elementKind } : {}),
        ...(check.mark ? { mark: check.mark } : {}),
        ...(check.entryIds.length ? { entryIds: check.entryIds } : {}),
        ...(check.markupId ? { markupId: check.markupId } : {}),
      }))
      if ((!kinds || kinds.has('detached')) && findings.length) {
        const index = findingIndexOf(deps)
        if (index) {
          const attachments = await findingAttachments(findings, index)
          for (const finding of findings) {
            const attachment = attachments.get(finding.id)
            if (attachment?.status !== 'detached') continue
            issues.push({
              id: `detached:${finding.id}`,
              kind: 'detached',
              text: `${findingText(finding)}: its drawing entry is gone after the index was read again`,
              findingId: finding.id,
              missing: attachment.missing,
              ...(Object.keys(attachment.reattach).length
                ? { reattachable: attachment.reattach }
                : {}),
            })
          }
        }
      }
      const byKind: Record<string, number> = {}
      for (const issue of issues)
        byKind[issue.kind as string] = (byKind[issue.kind as string] ?? 0) + 1
      const paged = listPage(issues, input, 'get_index_issues')
      if (typeof paged === 'string') return agentRefusal(paged)
      return agentOk({
        setId: drawings.set?.documentId ?? null,
        byKind,
        issues: paged.rows,
        ...pagedOut(paged.page, drawings),
        ...(drawings.notIndexed.length ? { notIndexed: drawings.notIndexed } : {}),
        // C4: the same PDFs as analyze_document takes them; nothing is started here.
        ...needsIndexOut(drawings),
      })
    },
  })

/** The element and check tools over the set tools' dependencies. */
export const createPdfElementTools = (deps: SetToolDeps): AnyAgentTool[] =>
  [queryDrawing(deps), getIndexIssues(deps)] as AnyAgentTool[]
