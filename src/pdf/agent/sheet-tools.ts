/**
 * Reading drawing sets as data (improvement plan IM-6, part A): `list_sheets`, `list_views`,
 * `to_real`, `resolve_reference` and `read_table`. The analysis is in `src/pdf/drawing/` (pure);
 * these tools read the pages through `drawingSource` (`./drawing-source.ts`) and answer in PDF
 * points with the evidence each value was read from (its box and text) and a confidence. They are
 * `documentKind: 'any'` read tools over the background reader: any library PDF by `documentId`,
 * from any route, registered with the other PDF read tools (`./read-entry.ts`).
 *
 * The user's hidden sheets: a view, not an edit. On a register's pages `list_sheets` marks a sheet
 * the user hid (`hiddenByUser: true`) and names every hidden sheet of the project
 * (`sheetsHiddenByUser`); the agent does not hide or unhide sheets.
 *
 * The set as issued: `list_sheets { asOfIssue }` on a project's sheets reads the set as that issue
 * left it (each sheet at its revision in force then, sheets issued later left out) and says
 * `readOnly: true`; so does a read of a Sheets tab showing a set as issued.
 *
 * The project's sheet collections: a read of a register's pages lists them with their live counts
 * (`collections`), and `collection` keeps one's sheets, as `discipline` does. Reading only: the
 * agent does not edit them.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import {
  capList,
  cappedList,
  listPage,
  PAGED_DESCRIPTION,
  pagingInput,
} from '../../agent/core/paging'
import { compactInput, fieldsInput, shapeItems } from '../../agent/core/rows'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { PdfBox } from '../../integrations/pdf'
import { formatLength } from '../../units/length'
import { parseScale } from '../../units/scale'
import { boxCenter } from '../drawing/frame'
import { parseReference, referenceAt } from '../drawing/references'
import { readColumnSchedule } from '../drawing/column-schedule'
import { readSchedule } from '../drawing/schedule'
import { readTable, type DrawingTable } from '../drawing/table'
import type { ScaleRead, SheetIndex, SheetRead } from '../drawing/title-block'
import {
  calloutTargets,
  sheetsNamed,
  specTargetsOf,
  viewWithDetail,
} from '../drawing-index/callout-resolver'
import { type CalloutKey, setDisciplineOf } from '../drawing-index/passes'
import { registerCalloutKeys } from '../drawing-index/register-callouts'
import { sectionText, specCandidates } from '../drawing-index/spec-references'
import { issueNamed, registerIndex } from '../../persistence/project-register'
import { projectViewMeta } from '../store/project-view'
import type { PdfReadTarget } from './document-reader-core'
import {
  type SheetCollectionChoice,
  type SheetCollectionsRegister,
  sheetCollectionChoices,
  sheetCollectionNamed,
} from '../project/sheet-collections'
import { sheetHiddenStore } from '../project/sheet-hidden'
import type { SheetRegister } from '../project/sheet-file-source'
import { type DrawingView, pageToReal, viewOrigin } from '../drawing/views'
import { formatMeasureLength, formatScaleName } from '../measure/format'
import {
  boxInput,
  type BoxInput,
  boxMmOf,
  boxOut,
  type ResolvedView,
  resolveViewRef,
  viewRef,
} from './area-input'
import { mmToPt, pointToMm, pointToPt, ptPoint, ptToMm, round } from './define'
import { defineReadTool, documentIdField } from './document-read-tools'
import { levelOf, reviewed } from './review'
import {
  familyOfRatio,
  type ResolvedScale,
  resolveScale,
  scaleNote,
  scaleReport,
  scalesAgree,
} from './scale-resolver'
import { drawingIndexAvailable, sheetDisciplineFilter, sheetWithViews } from './index-tools'
import { needsIndexOf } from './index-needs'
import { drawingIndexService } from '../drawing-index/service-lending'
import type { PdfDocumentReader } from './document-reader-core'
import {
  type DrawingPageInfo,
  type DrawingSource,
  drawingPageInput,
  drawingSource,
  listedSheetIndex,
  pageOf,
  registerPages,
  sheetIndex,
  tablesOf,
  viewsOf,
} from './drawing-source'

/** A region of the page (C5: `{ x, y, width, height }` or `{ min, max }`, PDF points). */
const regionInput = boxInput

const regionMm = (region: BoxInput): PdfBox => boxMmOf(region)

type Source = DrawingSource

const scaleOut = (scale: ScaleRead | null) =>
  scale
    ? {
        text: scale.text,
        ratio: scale.ratio === null ? null : round(scale.ratio, 6),
        name: scale.label,
      }
    : null

const sheetSummary = (sheet: SheetRead, evidence: boolean) => ({
  pageId: sheet.pageId,
  number: sheet.number,
  sheet: sheet.sheetNumber?.text ?? null,
  title: sheet.title?.text ?? null,
  scale: scaleOut(sheet.scale),
  // C3: `none` (not read yet) is low, with why.
  ...reviewed(levelOf(sheet.confidence), [
    sheet.confidence === 'none' && 'not-read',
    sheet.confidence !== 'none' && !sheet.sheetNumber && 'no-sheet-number',
    sheet.confidence !== 'none' && !sheet.title && 'no-title',
  ]),
  ...(evidence
    ? {
        evidence: {
          sheet: sheet.sheetNumber ? boxOut(sheet.sheetNumber.boxMm) : null,
          title: sheet.title ? boxOut(sheet.title.boxMm) : null,
          scale: sheet.scale ? boxOut(sheet.scale.boxMm) : null,
        },
      }
    : {}),
})

function viewSummary(source: Source, page: DrawingPageInfo, view: DrawingView) {
  const calibration = source.calibrationAt(page.id, boxCenter(view.boxMm))
  return {
    id: view.id,
    number: view.number,
    title: view.title,
    scale: view.scale ? { ...scaleOut(view.scale)!, source: view.scale.source } : null,
    ...(calibration
      ? {
          calibration: {
            ratio: round(calibration.ratio, 6),
            name: formatScaleName(calibration),
            region: calibration.region ? calibration.region.name : null,
          },
        }
      : {}),
    box: boxOut(view.boxMm),
    titleBox: view.titleBoxMm ? boxOut(view.titleBoxMm) : null,
    rotation: view.rotation,
    source: view.source,
    ...reviewed(view.confidence, [
      view.source === 'sheet' && 'whole-sheet',
      !view.scale?.ratio && 'no-scale',
      view.scale?.source === 'sheet' && 'scale-from-title-block',
      calibration &&
        view.scale?.ratio &&
        !scalesAgree(calibration.ratio, view.scale.ratio) &&
        'calibration-disagrees-with-title',
    ]),
  }
}

// ── list_sheets ───────────────────────────────────────────────────────────────────────────────

/** A project store's register, as `asOfIssue` reads its issues (`ProjectSheetStore`). */
interface IssuedStore {
  registerState?(): { issues: readonly { id: string; name: string; date: string }[] }
}

/**
 * `target` read as the set as issued `text` (an issue's id or name, IS1): its project store's view
 * of that set (every sheet, the tab's other filters not applied), with the issue; or why not.
 */
export function issuedSetTarget(
  target: PdfReadTarget,
  text: string,
): { target: PdfReadTarget; issue: { id: string; name: string; date: string } } | string {
  const store = target.store as (PdfReadTarget['store'] & IssuedStore) | undefined
  const issues = store?.registerState?.().issues
  if (!store || !issues?.length)
    return 'asOfIssue reads a project’s sheets: name the project or its Sheets tab as documentId.'
  const issue = issueNamed(issues, text)
  if (!issue)
    return `The project has no issue “${text}” (its issues: ${issues.map((each) => each.name).join(', ')}).`
  const document = store.viewOf(undefined, { asOfIssueId: issue.id })
  return { target: { ...target, document, activePageId: null }, issue }
}

/** How many collections an unknown `collection`'s answer names at most. */
const MAX_NAMED_COLLECTIONS = 50

/** The collections of what `source` reads: its store's register (unsaved steps too), else its register. */
function collectionsOf(source: Source): readonly SheetCollectionChoice[] {
  const store = source.store as
    | (NonNullable<Source['store']> & { registerState?(): SheetCollectionsRegister })
    | undefined
  return sheetCollectionChoices(store?.registerState?.() ?? source.register)
}

/** Why `text` names none of `collections`. */
function noSuchCollection(
  source: Source,
  collections: readonly SheetCollectionChoice[],
  text: string,
): string {
  if (!source.register)
    return 'collection reads a project’s sheets: name the project or its Sheets tab as documentId.'
  if (!collections.length) return `The project has no collection “${text}”: it has no collections.`
  const { rows, truncated } = capList(
    collections.map((each) => each.name),
    MAX_NAMED_COLLECTIONS,
  )
  return `The project has no collection “${text}” (its collections: ${rows.join(', ')}${truncated ? ', …' : ''}).`
}

/** The fields of a sheet `list_sheets { fields }` may name. */
const SHEET_FIELDS = [
  'pageId',
  'number',
  'sheet',
  'title',
  'scale',
  'confidence',
  'reasons',
  'evidence',
  'hiddenByUser',
  // `withViews` (was get_sheet_index).
  'id',
  'documentId',
  'discipline',
  'views',
] as const

/** The targets `follow_reference` lists at most for an ambiguous reference (`targetsTotal` past it). */
const MAX_TARGETS = 10

const listSheetsTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'list_sheets',
    title: 'List sheets',
    description: `The sheet index read from the title blocks: per page its sheet number, title and scale (ratio = real mm per paper mm; null for "As indicated"), with a confidence (high, medium, low; a sheet not read yet is low with reason not-read) and reasons. On a project's sheets, \`asOfIssue\` (an issue's id or name, e.g. "100CD") lists the set as that issue left it: each sheet at its revision in force then, sheets first issued later left out; such a read (and one of a Sheets tab showing a set as issued) says \`readOnly: true\`: nothing can be changed on it. The title block is found once per page size as the text repeated on most pages, or given as \`region\` (PDF points, on \`regionPageId\`, default the first page). \`evidence: true\` adds each value's box in PDF points. For a long set, "fields" (e.g. ["number", "sheet", "title"]) and "compact": true shorten the result. \`discipline\` ("structural" or a prefix "S") keeps one discipline's sheets, each with its discipline. On a project's sheets, \`collections\` lists the project's sheet collections (named lists of sheets the people on the project keep; id, name, count of sheets now), and \`collection\` (a collection's id or name) keeps its sheets; hidden sheets stay in, marked. \`withViews: true\` adds per sheet its entry id, discipline and views from the drawing index (id for to_real, entry id, number, title, kind plan, rcp, elevation, section, detail, schedule, legend or other, level, scale, box in PDF points); a page not indexed has views null and is listed in notIndexed and needsIndex (nothing is started: analyze_document). On a project's sheets, \`hiddenByUser: true\` marks a sheet the user hid for their own view in the Sheets section, and \`sheetsHiddenByUser\` names every such sheet: they are still part of the project (exports and every tool see them); do not treat them as removed, and mention them only when they matter. ${PAGED_DESCRIPTION}`,
    effect: 'read',
    // C1: `regionPage` is the old name of `regionPageId` (AT2: for one release).
    aliases: { regionPage: 'regionPageId' },
    input: z.strictObject({
      documentId: documentIdField,
      region: regionInput.optional(),
      regionPageId: drawingPageInput.optional(),
      evidence: z.boolean().default(false),
      fields: fieldsInput(SHEET_FIELDS),
      compact: compactInput,
      asOfIssue: z
        .string()
        .min(1)
        .optional()
        .describe('A project issue (id or name): list the set as that issue left it, read-only.'),
      discipline: z
        .string()
        .min(1)
        .optional()
        .describe('A discipline name ("structural") or sheet prefix ("S")'),
      collection: z
        .string()
        .min(1)
        .optional()
        .describe('A sheet collection of the project (id or name): keep its sheets.'),
      withViews: z.boolean().default(false).describe('Each sheet’s views from the drawing index'),
      ...pagingInput(AGENT_LIMITS.maxListedRecords, AGENT_LIMITS.maxListedRecords),
    }),
    async run(target, input) {
      const issued = input.asOfIssue ? issuedSetTarget(target, input.asOfIssue) : null
      if (typeof issued === 'string') return agentRefusal(issued)
      const source = drawingSource(issued?.target ?? target)
      const readOnly = !!projectViewMeta(source.document)?.readOnly
      const collections = collectionsOf(source)
      const collection = input.collection
        ? sheetCollectionNamed(collections, input.collection)
        : undefined
      if (input.collection && !collection)
        return agentRefusal(noSuchCollection(source, collections, input.collection))
      let region: { boxMm: PdfBox; page: DrawingPageInfo } | undefined
      if (input.region) {
        const page = await pageOf(source, input.regionPageId ?? 1)
        if (typeof page === 'string') return agentRefusal(page)
        region = { boxMm: regionMm(input.region), page }
      }
      // On a Sheets tab, a sheet not indexed yet is named by the register, not read.
      const { index, registered } = region
        ? { index: await sheetIndex(source, region), registered: null }
        : await listedSheetIndex(source)
      // One discipline's sheets (was get_sheet_index's filter), before the paging.
      const ofDiscipline = sheetDisciplineFilter(input.discipline)
      const ofDisciplineOnly = input.discipline ? index.sheets.filter(ofDiscipline) : index.sheets
      // SC22: one collection's sheets, the same way.
      const members = collection && new Set(collection.sheetIds)
      const pagesSheet = members && registerPages(source.register?.sheets ?? [])
      const matching = members
        ? ofDisciplineOnly.filter((sheet) => members.has(pagesSheet?.get(sheet.pageId)?.id ?? ''))
        : ofDisciplineOnly
      // C2: paged, `total`, `truncated` and `nextCursor` (was cut at 1000 with `truncated` only).
      const paged = listPage(matching, input, 'list_sheets')
      if (typeof paged === 'string') return agentRefusal(paged)
      const sheets = paged.rows
      // Each sheet's views from the index (was get_sheet_index); null: not indexed.
      const withViews: Awaited<ReturnType<typeof sheetWithViews>>[] = []
      if (input.withViews)
        for (const sheet of sheets) withViews.push(await sheetWithViews(source, sheet))
      const notIndexed = withViews.flatMap((sheet, i) => (sheet.views ? [] : [sheets[i].number]))
      // C4: the pages whose views are not indexed, per PDF (nothing is started here).
      const unindexedPages = new Map<string, string[]>()
      withViews.forEach((sheet, i) => {
        if (sheet.views) return
        const documentId = sheet.documentId ?? source.documentId
        unindexedPages.set(documentId, [
          ...(unindexedPages.get(documentId) ?? []),
          sheets[i].pageId,
        ])
      })
      const needsIndex = needsIndexOf(
        drawingIndexService(),
        [...unindexedPages].map(([documentId, pageIds]) => ({
          documentId,
          pageIds,
          passes: ['views'],
        })),
      )
      // HS5: the sheets the user hid for their own view (a register's only).
      const register = source.register
      const hidden = register ? sheetHiddenStore().hidden(register.projectId) : null
      const byPage = hidden?.size && register ? registerPages(register.sheets) : null
      const hiddenNumbers =
        hidden?.size && register
          ? register.sheets.filter((sheet) => hidden.has(sheet.id)).map((sheet) => sheet.number)
          : []
      return agentOk({
        documentId: source.documentId,
        titleBlocks: index.layouts.map((layout) => ({
          pageSize: { width: mmToPt(layout.widthMm), height: mmToPt(layout.heightMm) },
          box: boxOut(layout.boxMm),
          found: layout.source,
          pages: layout.pageCount,
        })),
        ...shapeItems(
          'sheets',
          sheets.map((sheet, i) => {
            const summary = {
              ...sheetSummary(sheet, input.evidence),
              ...(input.withViews
                ? withViews[i]
                : input.discipline
                  ? { discipline: setDisciplineOf(sheet.sheetNumber?.text) }
                  : {}),
            }
            const hiddenByUser = !!byPage && hidden!.has(byPage.get(sheet.pageId)?.id ?? '')
            const marked = hiddenByUser ? { ...summary, hiddenByUser: true } : summary
            const own = sheet.confidence === 'none' ? registered?.get(sheet.pageId) : undefined
            return own
              ? { ...marked, sheet: own.number, title: own.title ?? null, notIndexed: true }
              : marked
          }),
          input,
        ),
        ...paged.page,
        ...(hiddenNumbers.length
          ? cappedList('sheetsHiddenByUser', hiddenNumbers, AGENT_LIMITS.maxListedRecords)
          : {}),
        ...(collections.length
          ? cappedList(
              'collections',
              collections,
              AGENT_LIMITS.maxListedRecords,
              ({ id, name, count }) => ({ id, name, count }),
            )
          : {}),
        ...(issued ? { asOfIssue: issued.issue } : {}),
        ...(readOnly ? { readOnly: true } : {}),
        ...(input.withViews ? { indexed: drawingIndexAvailable() } : {}),
        ...(notIndexed.length
          ? {
              ...cappedList('notIndexed', notIndexed, AGENT_LIMITS.maxListedRecords),
              notIndexedCount: notIndexed.length,
            }
          : {}),
        ...(needsIndex ? { needsIndex } : {}),
      })
    },
  })

// ── list_views ────────────────────────────────────────────────────────────────────────────────

const listViewsTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'list_views',
    title: 'List views',
    description:
      'The drawings on a sheet: id (v1, v2… for to_real), detail number, title ("1 Level 20-32" gives number 1 and its title), scale read beside the title (else the sheet\'s), the page scale or region the user set there (calibration), box and title box in PDF points, and rotation (degrees counterclockwise the drawing is turned on the unrotated page; pageRotation is the display rotation of the page). A sheet with no view titles is one view over the drawing area (source "sheet"). Each view has a confidence and reasons (calibration-disagrees-with-title: the user\'s calibration there is another scale than the title\'s; readers take the calibration).',
    effect: 'read',
    input: z.strictObject({ documentId: documentIdField, pageId: drawingPageInput }),
    async run(target, input) {
      const source = drawingSource(target)
      const page = await pageOf(source, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const { views, sheet } = await viewsOf(source, page)
      return agentOk({
        pageId: page.id,
        number: page.number,
        sheet: sheet.sheetNumber?.text ?? null,
        sheetTitle: sheet.title?.text ?? null,
        pageRotation: page.rotation,
        needsReview: views.filter((view) => view.confidence === 'low').length,
        views: views.map((view) => viewSummary(source, page, view)),
      })
    },
  })

// ── to_real ───────────────────────────────────────────────────────────────────────────────────

/** A real length as the scale's family writes it. */
const realText = (mm: number, family: 'imperial' | 'metric') =>
  formatLength(mm, family, { notation: 'marks' })

const toRealTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'to_real',
    title: 'Page points to real units',
    description:
      'Converts page points (PDF points) to real millimeters through a view of list_views: x along the view\'s title, y up from it (its own axes, whatever its rotation on the page), from `origin` (PDF points; default the view box\'s corner that is lower left as the view reads), with the text as the scale writes it, and the distance between consecutive points. Scale, as every reader takes it: `scale` if given ("1/8\\" = 1\'-0\\"", "1:50"), else the user\'s calibration under the view (a scale region, else the page scale), else the scale read beside the view or in the title block; "scale" says its source, the other sources found and whether they agree.',
    effect: 'read',
    input: z.strictObject({
      documentId: documentIdField,
      pageId: drawingPageInput,
      view: viewRef,
      points: z.array(ptPoint).min(1).max(AGENT_LIMITS.maxReadIds),
      origin: ptPoint.optional(),
      scale: z.string().min(1).optional(),
    }),
    async run(target, input) {
      const source = drawingSource(target)
      const page = await pageOf(source, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const view = await resolveViewRef(source, page, input.view)
      if (typeof view === 'string') return agentRefusal(view)
      if (!view) return agentRefusal('Give view: a view of list_views, or { box, scale? }.')
      const scale = scaleFor(source, page, view, input.scale)
      if (typeof scale === 'string') return agentRefusal(scale)
      const origin = input.origin ? pointToMm(input.origin) : viewOrigin(view.boxMm, view.rotation)
      const frame = { boxMm: view.boxMm, rotation: view.rotation, ratio: scale.resolved.ratio }
      const reals = input.points.map((point) => pageToReal(frame, pointToMm(point), origin))
      const distances = reals.slice(1).map((real, i) => {
        const mm = Math.hypot(real.x - reals[i].x, real.y - reals[i].y)
        return { mm: round(mm, 1), text: scale.text(mm) }
      })
      const note = scaleNote(scale.resolved)
      return agentOk({
        pageId: page.id,
        view: { id: view.id, number: view.number, title: view.title, rotation: view.rotation },
        scale: scaleReport(scale.resolved),
        ...(note ? { notes: [note] } : {}),
        origin: pointToPt(origin),
        points: reals.map((real) => ({
          x: round(real.x, 1),
          y: round(real.y, 1),
          text: `${scale.text(real.x)}, ${scale.text(real.y)}`,
        })),
        ...(distances.length ? { distances } : {}),
      })
    },
  })

/** The scale `to_real` converts through (the one resolver, C5) and its text, or why there is none. */
function scaleFor(
  source: Source,
  page: DrawingPageInfo,
  view: ResolvedView,
  given: string | undefined,
): { resolved: ResolvedScale; text(mm: number): string } | string {
  let input: number | undefined
  let family: 'imperial' | 'metric' | undefined
  if (given !== undefined) {
    family = /^\s*\d+(?:\.\d+)?\s*:/.test(given) ? 'metric' : 'imperial'
    const parsed = parseScale(given, family)
    if (!parsed.ok) return parsed.error
    input = parsed.ratio
  }
  const resolved = resolveScale({
    document: source.document,
    pageId: page.id,
    area: view.boxMm,
    at: boxCenter(view.boxMm),
    input,
    view: view.scale,
  })
  if (typeof resolved === 'string') return resolved
  if (!resolved) {
    const read = view.view?.scale
    return `View ${view.id ?? 'by hand'} has no scale${read ? ` ("${read.text}")` : ''}; pass scale, or set the page scale.`
  }
  const chosen: ResolvedScale =
    resolved.source === 'input' && given !== undefined
      ? { ...resolved, name: given, ...(family ? { family } : {}) }
      : resolved
  const calibration = chosen.calibration
  return {
    resolved: chosen,
    text: calibration
      ? (mm) => formatMeasureLength(mm, calibration.format)
      : (mm) => realText(mm, chosen.family ?? familyOfRatio(chosen.ratio)),
  }
}

// ── resolve_reference ─────────────────────────────────────────────────────────────────────────

/**
 * The sheets of `index` a reference's sheet names, through the callouts' resolver (`sheetsNamed`):
 * the same number, else those ending with it after letters only, in page order.
 */
function sheetsOfReference(index: SheetIndex): (sheet: string) => SheetRead[] {
  const numbered = index.sheets.filter((item) => item.sheetNumber)
  const targets = calloutTargets(numbered.map((item) => ({ sheet: item.sheetNumber!.text })))
  return (sheet) => {
    const found = new Set(sheetsNamed(targets, sheet))
    return found.size ? numbered.filter((item) => found.has(item.sheetNumber!.text)) : []
  }
}

/**
 * The register sheets a reference's sheet names: the register's drawing sheets as callout keys
 * (`registerCalloutKeys`, each with its sheet and current revision), resolved as the callouts
 * resolve (`sheetsNamed`).
 */
function registerSheetsOfReference(register: SheetRegister): (sheet: string) => CalloutKey[] {
  const keys = registerCalloutKeys(register.sheets)
  const targets = calloutTargets(keys)
  return (sheet) => {
    const found = new Set(sheetsNamed(targets, sheet))
    return found.size ? keys.filter((key) => !key.spec && found.has(key.sheet)) : []
  }
}

/**
 * The register spec sections a text's section number names: its first number naming one ("SEE SPEC
 * 09 21 16", "092116.13" falling back to 092116), as the callouts resolve; else null.
 */
function registerSpecOfReference(
  register: SheetRegister,
  text: string,
): { section: string; keys: CalloutKey[] } | null {
  const targets = calloutTargets(registerCalloutKeys(register.sheets))
  if (!targets.hasSpecs) return null
  for (const candidate of specCandidates(text)) {
    const keys = specTargetsOf(targets, candidate)
    if (keys.length) return { section: text.slice(candidate.start, candidate.end), keys }
  }
  return null
}

/**
 * A register sheet a reference resolved to, answered with its current revision: the view with the
 * reference's detail number read from that revision's document (`reader.target`, sheet files by
 * `sf-`).
 */
async function registerTarget(
  reader: PdfDocumentReader,
  register: SheetRegister,
  key: CalloutKey,
  detail: string | null,
) {
  const sheet = registerIndex(register.sheets).byId(key.sheetId!)
  let view: Record<string, unknown> | null = null
  let number: number | null = null
  const revision = await reader.target(null, key.documentId)
  if (!('refusal' in revision)) {
    const source = drawingSource(revision)
    const page = source.pages.find((item) => item.id === key.pageId)
    if (page) {
      number = page.number
      if (detail !== null) {
        const match = viewWithDetail((await viewsOf(source, page)).views, detail)
        if (match)
          view = {
            id: match.id,
            number: match.number,
            title: match.title,
            box: boxOut(match.boxMm),
          }
      }
    }
  }
  return {
    sheetId: key.sheetId!,
    sheet: key.sheet,
    title: sheet?.title ?? null,
    documentId: key.documentId!,
    pageId: key.pageId!,
    number,
    ...(detail !== null ? { view } : {}),
  }
}

const resolveReferenceTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'resolve_reference',
    title: 'Resolve reference',
    description:
      'Finds where a callout or section mark points: `text` ("1/A3.50", "SEE 1/2.09", "3/S4.01", "DETAIL 3 ON S4.01") or the mark at `at` on `pageId` (PDF points; the detail number stacked over the sheet number in a bubble counts). Returns the target sheets (page, sheet number, title) and on each the view with that detail number when found. A sheet without its discipline ("2.09") matches every sheet ending so ("S2.09", "A2.09"). In a project with a drawing register the sheets are the register\'s: each target gives its sheetId and the documentId and pageId of its current revision (read those with documentId and pageId). A spec section number ("09 21 16", "SEE SPEC 092116", "09 21 16.13") names the register\'s spec section with that number (kind "spec", its first page).',
    effect: 'read',
    input: z.strictObject({
      documentId: documentIdField,
      text: z.string().min(1).max(200).optional(),
      pageId: drawingPageInput.optional(),
      at: ptPoint.optional(),
      radius: z.number().positive().max(720).default(36).describe('PDF points around `at`'),
    }),
    async run(target, input) {
      const source = drawingSource(target)
      if ((input.text === undefined) === (input.at === undefined))
        return agentRefusal('Give either text, or page and at.')
      // In a project with a register, the reference names a sheet of the register.
      const register = (await reader.registerOf?.(target.documentId)) ?? null
      const inRegister = register?.sheets.length ? registerSheetsOfReference(register) : null
      let ownNamed: ((sheet: string) => SheetRead[]) | null = null
      const named = async (sheet: string) => {
        ownNamed ??= sheetsOfReference(await sheetIndex(source))
        return ownNamed(sheet)
      }
      let reference: ReturnType<typeof parseReference>
      let found: Record<string, unknown> = {}
      // A spec section number names the register's spec section (its first page).
      const spec =
        input.text !== undefined && register?.sheets.length
          ? registerSpecOfReference(register, input.text)
          : null
      if (spec) {
        const targets: Record<string, unknown>[] = []
        for (const key of capList(spec.keys, MAX_TARGETS).rows)
          targets.push({
            kind: 'spec',
            section: sectionText(key.sheet),
            ...(await registerTarget(reader, register!, key, null)),
          })
        return agentOk({
          reference: { section: spec.section } as Record<string, unknown>,
          status: spec.keys.length > 1 ? 'ambiguous' : 'found',
          targets,
          ...(spec.keys.length > MAX_TARGETS && { targetsTotal: spec.keys.length }),
        })
      }
      if (input.text !== undefined) {
        reference = parseReference(input.text)
        if (!reference) return agentRefusal(`"${input.text}" names no sheet or detail.`)
      } else {
        if (input.pageId === undefined)
          return agentRefusal('Give the page the mark is on (pageId).')
        const page = await pageOf(source, input.pageId)
        if (typeof page === 'string') return agentRefusal(page)
        // Without a register (or naming none of its sheets) the PDF's own sheets.
        const own = inRegister ? null : sheetsOfReference(await sheetIndex(source))
        const runs = await source.text(page.id)
        const near = (test: (sheet: string) => boolean) =>
          referenceAt(runs, pointToMm(input.at!), ptToMm(input.radius), test)
        let at = near((sheet) => (inRegister ?? own!)(sheet).length > 0)
        if (!at && inRegister) {
          const fallback = sheetsOfReference(await sheetIndex(source))
          at = near((sheet) => fallback(sheet).length > 0)
        }
        if (!at)
          return agentRefusal('There is no reference to a sheet of this PDF near that point.')
        reference = at.reference
        found = { pageId: page.id, text: at.text, box: boxOut(at.boxMm) }
      }
      const registered = inRegister?.(reference.sheet) ?? []
      if (registered.length) {
        const targets: Record<string, unknown>[] = []
        for (const key of capList(registered, MAX_TARGETS).rows)
          targets.push(await registerTarget(reader, register!, key, reference.detail))
        return agentOk({
          reference: { detail: reference.detail, sheet: reference.sheet, ...found },
          status: registered.length > 1 ? 'ambiguous' : 'found',
          targets,
          ...(registered.length > MAX_TARGETS && { targetsTotal: registered.length }),
        })
      }
      const sheets = await named(reference.sheet)
      const targets: Record<string, unknown>[] = []
      for (const sheet of capList(sheets, MAX_TARGETS).rows) {
        const page = source.pages[sheet.number - 1]
        let view: Record<string, unknown> | null = null
        if (reference.detail !== null) {
          const { views } = await viewsOf(source, page)
          const match = viewWithDetail(views, reference.detail)
          if (match)
            view = {
              id: match.id,
              number: match.number,
              title: match.title,
              box: boxOut(match.boxMm),
            }
        }
        targets.push({
          pageId: sheet.pageId,
          number: sheet.number,
          sheet: sheet.sheetNumber?.text ?? null,
          title: sheet.title?.text ?? null,
          ...(reference.detail !== null ? { view } : {}),
        })
      }
      return agentOk({
        reference: { detail: reference.detail, sheet: reference.sheet, ...found },
        status: !sheets.length ? 'not-found' : sheets.length > 1 ? 'ambiguous' : 'found',
        targets,
        ...(sheets.length > MAX_TARGETS && { targetsTotal: sheets.length }),
      })
    },
  })

// ── read_table ────────────────────────────────────────────────────────────────────────────────

/** A column schedule read as sizes per mark and level range, in mm to 0.1. */
function columnScheduleSummary(table: DrawingTable) {
  const schedule = readColumnSchedule(table.rows)
  if (!schedule)
    return {
      title: table.title,
      box: boxOut(table.boxMm),
      columnSchedule: null,
      note: 'Not read as a column schedule: no header row of marks with a level column beside it.',
    }
  const mm = (value: number | null) => (value === null ? null : round(value, 1))
  return {
    title: table.title,
    box: boxOut(table.boxMm),
    rowCount: table.rows.length,
    columnSchedule: {
      levels: schedule.levels,
      marks: schedule.marks.map((m) => ({
        mark: m.mark,
        segments: m.segments.map((segment) => ({
          from: segment.from,
          to: segment.to,
          size: segment.size,
          width: mm(segment.widthMm),
          depth: mm(segment.depthMm),
          ...(segment.diameterMm ? { diameter: mm(segment.diameterMm) } : {}),
        })),
      })),
    },
  }
}

const mm1 = (value: number | undefined | null) =>
  value === undefined || value === null ? undefined : round(value, 1)

/** A table read as a schedule: kind, key column and rows by mark with parsed values. */
function scheduleSummary(table: DrawingTable, entryId: string | undefined) {
  const reading = readSchedule(table.title, table.rows)
  const rows = capList(reading.rows, AGENT_LIMITS.maxListedRecords).rows
  return {
    title: table.title,
    ...(entryId ? { entryId } : {}),
    box: boxOut(table.boxMm),
    schedule: {
      kind: reading.kind,
      kindConfidence: reading.confidence,
      keyColumn: reading.keyColumn,
      quantityColumn: reading.quantityColumn,
      headers: reading.headers,
      headerRows: reading.headerRows,
      rows: rows.map((row) => ({
        row: row.index,
        mark: row.mark,
        values: row.values,
        ...(row.size !== undefined ? { size: row.size } : {}),
        ...(row.widthMm !== undefined ? { width: mm1(row.widthMm) } : {}),
        ...(row.heightMm !== undefined ? { height: mm1(row.heightMm) } : {}),
        ...(row.depthMm !== undefined ? { depth: mm1(row.depthMm) } : {}),
        ...(row.thicknessMm !== undefined ? { thickness: mm1(row.thicknessMm) } : {}),
        ...(row.levels ? { levels: row.levels } : {}),
        ...(row.quantity !== undefined ? { quantity: row.quantity } : {}),
      })),
      ...(rows.length < reading.rows.length ? { truncated: true } : {}),
      ...(reading.columns
        ? {
            columns: reading.columns.map((entry) => ({
              mark: entry.mark,
              fromLevel: entry.fromLevel,
              toLevel: entry.toLevel,
              size: entry.size,
              width: mm1(entry.widthMm) ?? null,
              depth: mm1(entry.depthMm) ?? null,
              ...(entry.diameterMm ? { diameter: mm1(entry.diameterMm) } : {}),
              ...(entry.reinf ? { reinf: entry.reinf } : {}),
            })),
          }
        : {}),
      ...(reading.beams
        ? {
            beams: reading.beams.map((beam) => ({
              mark: beam.mark,
              width: mm1(beam.widthMm) ?? null,
              depth: mm1(beam.depthMm) ?? null,
              size: beam.size,
            })),
          }
        : {}),
    },
  }
}

const tableSummary = (
  table: DrawingTable,
  evidence: boolean,
  interpret: 'rows' | 'column-schedule' | 'schedule' = 'rows',
  entryId?: string,
) => {
  if (interpret === 'column-schedule') return columnScheduleSummary(table)
  if (interpret === 'schedule') return scheduleSummary(table, entryId)
  const rows = capList(table.rows, AGENT_LIMITS.maxListedRecords).rows
  return {
    title: table.title,
    box: boxOut(table.boxMm),
    ruled: table.ruled,
    confidence: table.confidence,
    ...(entryId ? { entryId } : {}),
    rowCount: table.rows.length,
    columnCount: table.rows[0]?.length ?? 0,
    rows,
    ...(rows.length < table.rows.length ? { truncated: true } : {}),
    ...(evidence
      ? {
          cells: table.cells
            .filter((cell) => cell.row < rows.length)
            .map((cell) => ({ row: cell.row, column: cell.column, box: boxOut(cell.boxMm) })),
        }
      : {}),
  }
}

const readTableTool = (reader: PdfDocumentReader) =>
  defineReadTool(reader, {
    name: 'read_table',
    title: 'Read table',
    description:
      'Tables on a page as rows of cell texts (schedules, level and elevation lists), from ruling lines or, in a `region`, from text alignment when it has none. Without `region` every ruled table on the page (outside the title block); with it the one table in that region (PDF points). A first row holding one text is the table\'s title. `evidence: true` adds each cell\'s box in PDF points. `interpret: "column-schedule"` reads a column schedule (a header row of marks C1…C12, level names on the boundaries between bands, SIZE rows) as sizes per mark and level range instead of rows: each segment from its bottom level to its top level with the size as written and in mm; a blank continues the size below. Pair with locate_marks for where each mark stands. `interpret: "schedule"` reads any schedule: its kind guessed from the title and headers (door, window, column, beam, finish, room, hardware, fixture, equipment, generic; kindConfidence high when the title names it), its key column (MARK, TAG, NO., TYPE, ID) and quantity column, and each row (its index in rows) by mark with its values by header and the sizes parsed to mm (SIZE "3\'-0" x 7\'-0"" as width and height for doors and windows, width and depth for beams; WIDTH, HEIGHT, DEPTH, THICKNESS columns), level ranges (FROM and TO, or "L1–P1") and quantity; a column schedule adds columns [{ mark, fromLevel, toLevel, size, width, depth, reinf }], a beam schedule beams [{ mark, width, depth }]. Ruled tables found without a region carry their drawing index entryId (for record_findings).',
    effect: 'read',
    input: z.strictObject({
      documentId: documentIdField,
      pageId: drawingPageInput,
      region: regionInput.optional(),
      evidence: z.boolean().default(false),
      interpret: z.enum(['rows', 'column-schedule', 'schedule']).default('rows'),
    }),
    async run(target, input) {
      const source = drawingSource(target)
      const page = await pageOf(source, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      if (input.region) {
        const runs = await source.text(page.id)
        const lines = await source.lines(page.id, true)
        const base = { runs, lines, widthMm: page.widthMm, heightMm: page.heightMm }
        const box = regionMm(input.region)
        if (box.maxX - box.minX < 1 || box.maxY - box.minY < 1)
          return agentRefusal('The region has no area.')
        const table = readTable(base, box)
        if (!table)
          return agentRefusal(
            'No table found in the region: it needs text in at least two rows and two columns.',
          )
        return agentOk({
          pageId: page.id,
          tables: [tableSummary(table, input.evidence, input.interpret)],
        })
      }
      const { tables, ids } = await tablesOf(source, page)
      return agentOk({
        pageId: page.id,
        tables: tables.map((table, i) =>
          tableSummary(table, input.evidence, input.interpret, ids[i]),
        ),
        ...(tables.length
          ? {}
          : { note: 'No ruled table found. Give a region to read a table without ruling lines.' }),
      })
    },
  })

/** The sheet readers (IM-6 part A) over `reader`. */
export const createPdfSheetTools = (reader: PdfDocumentReader): AnyAgentTool[] =>
  [
    listSheetsTool(reader),
    listViewsTool(reader),
    toRealTool(reader),
    resolveReferenceTool(reader),
    readTableTool(reader),
  ] as AnyAgentTool[]
