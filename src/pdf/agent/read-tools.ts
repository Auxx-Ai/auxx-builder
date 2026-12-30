/**
 * Read tools of the open PDF (A3 layer 1): context, markups, measurements, takeoff and what the
 * Set's estimates price of it. None of them changes the PDF. Pages, page text, find text and a
 * picture of a page read any library PDF and are in `./document-read-tools.ts`.
 *
 * A Sheets tab showing the set as issued: `get_context` says `readOnly: true`; every edit there is
 * refused.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, withInputAliases } from '../../agent/core/define'
import { capList, listPage } from '../../agent/core/paging'
import { detailInput } from '../../agent/core/rows'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { estimateLinkSource } from '../../shell/estimate-link'
import { isMeasurementMarkup } from '../measure/scale'
import { isMeasurementKind } from '../model/measurement'
import { PDF_MARKUP_KINDS, type PdfMarkupKind } from '../model/markup'
import { conditionsOf } from '../model/takeoff-tree'
import { conditionCosts } from '../takeoff/cost-lines'
import { unknownConditionRefusal } from './condition-refs'
import { definePdfTool, PDF_FRAME_NOTE } from './define'
import type { PdfAgentHost } from './host'
import {
  markupPoints,
  markupRow,
  markupSummary,
  measurementRow,
  measurementSummary,
  measurementTypeSummaries,
} from './summaries'
import { takeoffReport } from './takeoff-report'
import { guideSource } from '../../guides/source'
import { guideTakeoffFor } from './guide-takeoff'
import { openChecklistSummary } from '../checklist/summary-source'
import { partialField } from './query-coverage'
import { projectViewMeta } from '../store/project-view'
import { markupWhereInput, resolveMarkupWhere } from './markup-where'
import { pageInput, resolveQueryPage, resolveQueryPages } from './page-resolver'

const markupKind = z.enum(PDF_MARKUP_KINDS as unknown as [PdfMarkupKind, ...PdfMarkupKind[]])

/**
 * A list's `cursor`: the `nextCursor` of the previous answer (opaque to the agent). Undescribed here,
 * unlike `../../agent/core/paging`'s, to keep the in-app core's tokens (`list_markups` is in it).
 */
const cursorInput = z.string().min(1).optional()

const getContext = definePdfTool({
  name: 'get_context',
  title: 'Get context',
  description: `The open PDF: id, name, pages, the page on screen, the selection, the running tool, markup layers and statuses, measurement types (those with a condition kind are takeoff conditions), how many markups exist, and the drawing phase (its project's, its own as a project member, or its own outside a project; null: unknown) with where it comes from. readOnly: true on a project's Sheets tab showing a set as issued (each sheet as an issue left it): nothing can be changed there. Call this first. ${PDF_FRAME_NOTE}`,
  effect: 'read',
  input: z.strictObject({}),
  async run(host: PdfAgentHost) {
    // The drawing phase that decides which takeoff guide entries apply.
    const takeoff = await guideTakeoffFor(guideSource(), host)
    const d = host.document()
    const query = host.query()
    const selection = host.selection()
    const shown = capList(selection, AGENT_LIMITS.maxReadIds).rows
    const byId = new Map((await query.records(shown)).map((markup) => [markup.id, markup]))
    const pages = query.pages()
    return agentOk({
      documentKind: 'pdf' as const,
      documentId: d.documentId,
      name: d.name,
      fileName: d.source.fileName,
      frame: PDF_FRAME_NOTE,
      pageCount: pages.length,
      activePageId: host.activePageId(),
      activeTool: host.activeTool(),
      author: host.author(),
      selection: shown.flatMap((id) => {
        const markup = byId.get(id)
        return markup ? [markupSummary(d, markup)] : []
      }),
      selectionCount: selection.length,
      markupCount: query.recordRefs().length,
      // A project's count while some sheets are not loaded.
      ...partialField(query, 'markupCount'),
      layers: d.layers.map(({ id, name, visible }) => ({ id, name, visible })),
      statuses: d.markupStatuses.map(({ id, name }) => ({ id, name })),
      measurementTypes: measurementTypeSummaries(d),
      calibratedPages: pages.filter((page) => page.scaleTag !== null).length,
      phase: takeoff?.phase ?? d.phase ?? null,
      phaseFrom: takeoff ? takeoff.phaseFrom : d.phase ? 'pdf' : null,
      ...(takeoff?.owner.kind === 'project' && {
        set: { id: takeoff.owner.id, name: takeoff.owner.name },
      }),
      // A set as issued is read-only; its pages name the issue they came with.
      ...(projectViewMeta(d)?.readOnly && { readOnly: true }),
    })
  },
})

const listMarkups = definePdfTool({
  name: 'list_markups',
  title: 'List markups',
  description:
    'Markups with id, page, kind, text, measured value and condition (measurements) and bounds in PDF points; subject only when not the kind\'s default, locked only when locked. `detail: "full"` adds subject, author, status, layer, lock, field values (with origin) and modifiedAt. Filter by page, kinds or layer, and by `where` (conditionId, folderId, pageIds, field { fieldId, value }, zone, noCondition: every field given must hold); at most `limit` are returned (the total says how many match). `include: ["points"]` adds each markup\'s `geometry` in PDF points as get_markup_details writes it, placing keys only: points (a count\'s with its rotations, radians counterclockwise, and marks), loops, strokes, quads, start/end, a/b, box, leaders (text boxes, callouts: side, knee, tips), anchor or center.',
  effect: 'read',
  input: z.strictObject({
    pageId: pageInput.optional(),
    kinds: z.array(markupKind).optional(),
    layerId: z.string().optional(),
    where: markupWhereInput.optional().describe(markupWhereInput.description!),
    limit: z.number().int().min(1).max(AGENT_LIMITS.maxListedRecords).default(200),
    cursor: cursorInput,
    include: z
      .array(z.enum(['points']))
      .optional()
      .describe('"points": each markup\'s placing geometry in PDF points'),
    detail: detailInput,
  }),
  async run(
    host: PdfAgentHost,
    { pageId: pageRef, kinds, layerId, where, limit, cursor, include, detail },
  ) {
    const withPoints = include?.includes('points') ?? false
    const row = detail === 'full' ? markupSummary : markupRow
    const d = host.document()
    const query = host.query()
    const pageId = pageRef === undefined ? undefined : resolveQueryPage(query, pageRef)
    if (typeof pageId === 'object') return agentRefusal(pageId.refusal)
    // The where filter narrows the refs the other filters match.
    const filtered = where ? resolveMarkupWhere(d, query, where) : null
    if (typeof filtered === 'string') return agentRefusal(filtered)
    const only = filtered ? new Set(filtered.ids) : null
    const matching = query
      .recordRefs({
        ...(pageId !== undefined ? { pageIds: [pageId] } : {}),
        ...(kinds ? { kinds } : {}),
        ...(layerId !== undefined ? { layerIds: [layerId] } : {}),
      })
      .filter((ref) => !only || only.has(ref.id))
    const page = listPage(matching, { limit, cursor }, 'list_markups')
    if (typeof page === 'string') return agentRefusal(page)
    const listed = await query.records(page.rows.map((row) => row.id))
    return agentOk({
      ...partialField(query),
      markups: listed.map((markup) =>
        withPoints ? { ...row(d, markup), geometry: markupPoints(markup) } : row(d, markup),
      ),
      ...page.page,
    })
  },
})

const getMeasurements = definePdfTool({
  name: 'get_measurements',
  title: 'Get measurements',
  description:
    'Measurement markups with their values: real quantities in mm, mm² and mm³ (angles in degrees, counts as numbers) from the scale under each, the value as the scale formats it, and issues; `calibrated: false` where the page has no scale (quantities null, counts and angles excepted), `holeCount` where it has holes, `itemValues` where points of a count hold their own values (rows of point `indexes` with Height and their own field values; a count’s value and quantities are the sum of all its points). `detail: "full"` adds the condition\'s name, the label, the scale used, every formatted value and each hole. Filter by page or ids, and by `where` (conditionId, folderId, pageIds, field { fieldId, value }, zone, noCondition: every field given must hold). At most `limit` are returned (default and most ' +
    `${AGENT_LIMITS.maxListedRecords}; the total says how many match; \`truncated\` and \`nextCursor\` when more are left: pass it as \`cursor\` for the next ones).`,
  effect: 'read',
  input: z.strictObject({
    pageId: pageInput.optional(),
    ids: z.array(z.string()).max(AGENT_LIMITS.maxListedRecords).optional(),
    where: markupWhereInput.optional().describe(markupWhereInput.description!),
    limit: z
      .number()
      .int()
      .min(1)
      .max(AGENT_LIMITS.maxListedRecords)
      .default(AGENT_LIMITS.maxListedRecords),
    cursor: cursorInput,
    detail: detailInput,
  }),
  async run(host: PdfAgentHost, { pageId: pageRef, ids, where, limit, cursor, detail }) {
    const d = host.document()
    const query = host.query()
    const pageId = pageRef === undefined ? undefined : resolveQueryPage(query, pageRef)
    if (typeof pageId === 'object') return agentRefusal(pageId.refusal)
    // The where filter narrows the refs the other filters match.
    const filtered = where ? resolveMarkupWhere(d, query, where, { measurementsOnly: true }) : null
    if (typeof filtered === 'string') return agentRefusal(filtered)
    const only = filtered ? new Set(filtered.ids) : null
    const measurements = query
      .recordRefs({
        ...(pageId !== undefined ? { pageIds: [pageId] } : {}),
        ...(ids ? { ids } : {}),
      })
      .filter((row) => isMeasurementKind(row.kind) && (!only || only.has(row.id)))
    const page = listPage(measurements, { limit, cursor }, 'get_measurements')
    if (typeof page === 'string') return agentRefusal(page)
    const listed = await query.records(page.rows.map((row) => row.id))
    return agentOk({
      ...partialField(query, 'These measurements'),
      measurements: listed
        .filter(isMeasurementMarkup)
        .map((markup) =>
          detail === 'full' ? measurementSummary(d, markup) : measurementRow(d, markup),
        ),
      ...page.page,
    })
  },
})

const breakdownLevel = z.union([
  z.enum(['page', 'layer', 'status']),
  // takeoff-fields.md: `categorySetId` (and its older `zoneSet`) are the old names of `fieldId`.
  withInputAliases(
    z.strictObject({
      fieldId: z.string().min(1).describe('A choice field: id, name or id prefix'),
    }),
    { categorySetId: 'fieldId', zoneSet: 'fieldId' },
  ),
  z.strictObject({ column: z.string().describe('A rule, choice or text column id or name') }),
])

const CHECKLIST_HINT =
  'Open checklist items: resolve them with resolve_checklist_item (items[] for several) before reporting quantities (get_takeoff_checklist lists them), and run check_takeoff for the audit (default conditions, unscaled objects, empty conditions, duplicates, coverage per sheet).'

const getTakeoff = definePdfTool({
  name: 'get_takeoff',
  title: 'Get takeoff',
  // takeoff-fields.md: `categorySetId` (and its older `zoneSet`) are the old names of `fieldId`.
  aliases: { categorySetId: 'fieldId', zoneSet: 'fieldId' },
  description:
    "The takeoff conditions (measurement types of the Linear, Area, Perimeter and Count kinds) with their totals over their objects: object count, objects on uncalibrated pages, and Quantity 1 to 3 each with its label, kind (length mm, area mm², volume mm³, count), raw value and formatted text. Narrow with pageIds, folderId (its subfolders included) or conditionIds. `breakdown` (up to 3 levels: page, layer, status, { fieldId } of a choice field, { column } of a rule, choice or text column) nests lines as the Summary does, each with its quantities; `fieldId` (a choice field's id, name or id prefix; categorySetId is its old name) is a first level by that field's values. `columns` (custom column ids or names) adds number and formula totals per line and, for a rule column, the parts in no band (\"without a band\"). Where objects hold rows of a Rows field, `rows` lists each field's totals (as `Field · Variable`, in mm, mm², mm³ or plain numbers, Repeat and Levels counted) and each object's rows by variable name, what a row reads included. `zoneParts: true` lists each object's parts by the zones that set the fields used, with their zones, share, quantities and column values; points of a count with their own values are parts of their own, `origin: \"item\"` with `itemIndexes`, and the value sets of a Linear parts of their own with `segmentIndexes` (`origin: \"item\"` for a set, none for the segments on its own values) (at most 1000 per condition, `partsTruncated` when more). Values are split per part, as the Summary splits them. The Repeat field (×N, from a zone, a choice it brings, by hand or a default) multiplies quantities and number and formula column totals per part, already applied (do not multiply again); each part gives its `repeat` when not 1. `checklist` counts the takeoff checklist's open and total items of the owner get_takeoff_checklist reads (where: set or pdf, setId), or gives the error why none is chosen (the PDF in several projects: get_takeoff_checklist with setId). Edge tags (a field that applies to edges): Area, Perimeter and Linear conditions, lines and parts carry `edgeLengths` { totalMm, untaggedMm, tags: [{ field, value, lengthMm }] }, cut by zones and multiplied as quantities; an edge with two tags counts in both (set them with set_takeoff_field { markupId, edges }). An Area condition whose objects have holes (on a page with a scale) lists `holes`: [{ markupId, loop, areaMm2, perimeterMm, values: [{ field, value, origin }] }], one hole's size, before Repeat, with each holes field's value (at most 1000 per condition, `holesTruncated` when more; set them with set_hole_fields).",
  effect: 'read',
  input: z.strictObject({
    pageIds: z.array(pageInput).optional(),
    folderId: z.string().optional().describe('Only conditions in this takeoff folder'),
    conditionIds: z.array(z.string()).max(AGENT_LIMITS.maxListedRecords).optional(),
    fieldId: z.string().min(1).optional(),
    columns: z.array(z.string()).max(20).optional(),
    breakdown: z.array(breakdownLevel).max(3).optional(),
    zoneParts: z.boolean().optional(),
  }),
  async run(host: PdfAgentHost, input) {
    const d = host.document()
    const query = host.query()
    const pageIds = input.pageIds && resolveQueryPages(query, input.pageIds)
    if (pageIds && !Array.isArray(pageIds)) return agentRefusal(pageIds.refusal)
    const { pageIds: _refs, ...rest } = input
    const report = takeoffReport(query, d, pageIds ? { ...rest, pageIds } : rest)
    if (typeof report === 'string') return agentRefusal(report)
    // The takeoff checklist's open items, so the agent resolves them before reporting.
    const checklist = await openChecklistSummary(host, d)
    return agentOk({
      ...report,
      ...partialField(query, 'These totals', 'takeoff'),
      ...('error' in checklist
        ? { checklist: { error: checklist.error } }
        : checklist.summary.total
          ? {
              checklist: {
                open: checklist.summary.open,
                total: checklist.summary.total,
                where: checklist.where,
                ...(checklist.setId ? { setId: checklist.setId } : {}),
                ...(checklist.summary.open ? { hint: CHECKLIST_HINT } : {}),
              },
            }
          : {}),
    })
  },
})

const cents = (value: number) => Math.round(value * 100) / 100

const getConditionCosts = definePdfTool({
  name: 'get_condition_costs',
  title: 'Get condition costs',
  description:
    'TK-5: what the estimates of the open PDF’s projects price of it: per estimate its bid total, the $ per condition (its lines that read this PDF and count in the bid; a line reading several conditions shared evenly) and their running total, and with lines: true each line with its category values ("Podium · 8000 psi"), quantity, total, whether it counts and its sync state. A condition is priced by the work items on its family’s tab of the takeoff sheet; its rows reach a Live estimate by themselves once they have objects, and a project without an estimate gets one, so a condition priced but not listed has no objects yet, no quantity, or waits for its open estimate.',
  effect: 'read',
  input: z.strictObject({
    conditionIds: z.array(z.string()).max(AGENT_LIMITS.maxListedRecords).optional(),
    lines: z.boolean().optional().describe('Also list each line that reads the PDF.'),
  }),
  async run(host: PdfAgentHost, input) {
    const d = host.document()
    const unknown = unknownConditionRefusal(d, input.conditionIds)
    if (unknown) return agentRefusal(unknown)
    const link = estimateLinkSource()
    if (!link) return agentRefusal('Estimates are not available here.')
    let views: Awaited<ReturnType<Awaited<typeof link>['costs']>>
    try {
      views = await (await link).costs(d.documentId)
    } catch (error) {
      return agentRefusal(error instanceof Error ? error.message : String(error))
    }
    const names = new Map(conditionsOf(d.records).map((type) => [type.id, type.name]))
    const wanted = input.conditionIds ? new Set(input.conditionIds) : null
    return agentOk({
      estimates: views.map((view) => {
        const costs = conditionCosts(view)
        return {
          estimateId: view.estimateId,
          name: view.name,
          setId: view.setId,
          currency: view.currency,
          bidTotal: cents(view.total),
          runningTotal: cents(costs.total),
          conditions: [...costs.byCondition]
            .filter(([id]) => !wanted || wanted.has(id))
            .map(([id, cost]) => ({
              conditionId: id,
              name: names.get(id) ?? id,
              cost: cents(cost),
            })),
          ...(input.lines
            ? {
                lines: view.lines
                  .filter((line) => !wanted || line.conditionIds.some((id) => wanted.has(id)))
                  .map((line) => ({
                    lineId: line.lineId,
                    description: line.description,
                    ...(line.category ? { category: line.category } : {}),
                    quantity: line.quantity,
                    unit: line.unit,
                    total: cents(line.total),
                    counted: line.counted,
                    ...(line.state ? { state: line.state } : {}),
                    conditionIds: line.conditionIds,
                  })),
              }
            : {}),
        }
      }),
      ...(views.length
        ? {}
        : {
            note: 'No estimate of a project that holds this PDF reads it. Add the PDF to a project (add_to_project); its conditions then reach the project’s estimates through the work items on their families’ tabs of the takeoff sheet.',
          }),
    })
  },
})

/** Base64 of `bytes`. */
export function base64Of(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** The read tools. */
export const PDF_READ_TOOLS = [
  getContext,
  listMarkups,
  getMeasurements,
  getTakeoff,
  getConditionCosts,
]
