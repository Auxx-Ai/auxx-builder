/**
 * Reading and output tools of a PDF (P4 templates and P5): a markup's details (find text moved to
 * `./document-read-tools.ts`), templates (list and apply) and Export PDF. Export is File › Export
 * PDF's own writer, saved as decision 3 says (`PdfAgentServices.exportPdf`). Long jobs (Compare,
 * Overlay, Batch Link, Detect scales) are later.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { compactInput, fieldsInput, shapeItems } from '../../agent/core/rows'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { isMeasurementMarkup } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { leaderEndOf, markupText, type PdfMarkup } from '../model/markup'
import {
  edgeChainsOf,
  edgeRefsOf,
  hasTaggableEdges,
  isEdgeOf,
  type PdfEdgeRef,
  type PdfEdgeTagMarkup,
} from '../model/edge-tags'
import { markupEdgeLengths, measuredEdges } from '../takeoff/edge-lengths'
import {
  applyTemplateMutation,
  type TemplateApplyResult,
  type TemplateClashChoice,
  templateApplySummary,
  templateClashes,
  templateSectionsFor,
  templateSectionsPresent,
  TEMPLATE_SUMMARY_SETUP_CLASH,
} from '../template/apply'
import { TEMPLATE_SECTIONS, type TemplateSectionName } from '../template/model'
import {
  initialTemplateSections,
  templateSectionSummaries,
  templateSectionsToSave,
} from '../template/save'
import { definePdfTool, mmToPt, round } from './define'
import type { PdfAgentHost } from './host'
import { inPoints, markupSummary, measurementSummary } from './summaries'
import { edgeTagLengthsOut, namedFieldValues } from './field-refs'
import { partialField } from './query-coverage'
import { definePdfAsyncEditTool, pageRefs, resolvePages, servicesOf } from './tool-helpers'

// ── get_markup_details ─────────────────────────────────────────────────────────────────────────

/** The field values edge `ref` holds, by field id; undefined: none. */
export const edgeFieldsAt = (markup: PdfEdgeTagMarkup, ref: PdfEdgeRef) =>
  isEdgeOf(markup, ref) ? edgeChainsOf(markup)[ref.loop].vertices[ref.index].fields : undefined

/**
 * An area's, perimeter's or Linear's edges with their field values: each edge as `set_takeoff_field
 * { edges }` names it (loop, the vertex it starts from) with its real length and the values it
 * holds by field name (a tags field's list of choices), and the lengths per tag; undefined for
 * other kinds.
 */
function edgeFieldDetails(document: PdfDocument, markup: PdfMarkup) {
  if (!hasTaggableEdges(markup.kind)) return undefined
  const tagged = markup as PdfEdgeTagMarkup
  const measured = measuredEdges(document, markup)
  const lengths = markupEdgeLengths(document, markup)
  return {
    edges: edgeRefsOf(tagged).map((ref) => {
      const fields = edgeFieldsAt(tagged, ref)
      const length = measured?.find((edge) => edge.loop === ref.loop && edge.index === ref.index)
      return {
        loop: ref.loop,
        index: ref.index,
        ...(length ? { lengthMm: round(length.lengthMm, 3) } : {}),
        ...(fields && Object.keys(fields).length
          ? { fields: namedFieldValues(document, fields) }
          : {}),
      }
    }),
    ...(lengths
      ? {
          lengths: {
            totalMm: round(lengths.totalMm, 3),
            untaggedMm: round(lengths.untaggedMm, 3),
            tags: edgeTagLengthsOut(document, lengths),
          },
        }
      : {}),
  }
}

function markupDetails(document: PdfDocument, markup: PdfMarkup) {
  const { style, geometry, comments } = markup
  return {
    ...markupSummary(document, markup),
    text: markupText(markup),
    style: {
      ...(inPoints(style) as object),
      ...(style.lineWidthMm !== undefined ? { lineWidth: round(mmToPt(style.lineWidthMm)) } : {}),
    },
    // Text boxes and callouts: `leaders` as saved and the end their tips draw (L5), absent saved.
    geometry: inPoints(
      markup.kind === 'text-box' || markup.kind === 'callout'
        ? { ...markup.geometry, leaderEnd: leaderEndOf(markup.geometry) }
        : geometry,
    ),
    comments: comments.map((comment) => ({
      id: comment.id,
      author: comment.author,
      text: comment.text,
      createdAt: comment.createdAt,
    })),
    createdAt: markup.createdAt,
    ...(isMeasurementMarkup(markup) ? { measurement: measurementSummary(document, markup) } : {}),
    ...(hasTaggableEdges(markup.kind) ? { edges: edgeFieldDetails(document, markup) } : {}),
  }
}

/** The fields of a markup `get_markup_details { fields }` may name. */
const DETAIL_FIELDS = [
  'id',
  'pageId',
  'kind',
  'subject',
  'author',
  'statusId',
  'layerId',
  'locked',
  'groupId',
  'text',
  'zoneFields',
  'zoneName',
  'fields',
  'parts',
  'typeId',
  'value',
  'bounds',
  'modifiedAt',
  'createdAt',
  'style',
  'geometry',
  'comments',
  'commentCount',
  'measurement',
  'quantities',
  'edges',
] as const

/** What `summary: true` keeps: the list_markups row, the comment count and the quantities. */
const SUMMARY_FIELDS: readonly (typeof DETAIL_FIELDS)[number][] = DETAIL_FIELDS.filter(
  (field) =>
    !['style', 'geometry', 'comments', 'measurement', 'createdAt', 'edges'].includes(field),
)

/** The details with the two short fields `summary` and `fields` may ask for. */
function markupRow(document: PdfDocument, markup: PdfMarkup) {
  const details = markupDetails(document, markup)
  return {
    ...details,
    commentCount: markup.comments.length,
    ...(details.measurement ? { quantities: details.measurement.quantities } : {}),
  }
}

const getMarkupDetails = definePdfTool({
  name: 'get_markup_details',
  title: 'Get markup details',
  description:
    'Everything about markups: the full row of list_markups (detail: "full"), the full text (rich text runs where the markup has them), style, geometry (page millimeters written as PDF points, keys ending in Pt), comments, and for measurements their values and quantities; takeoff objects add `fields`: every field that reaches the object with its value, text, origin (`from`, e.g. "From zone Podium") and the value Reset would show (`below`), and `parts` where zones split it; areas, perimeters and Linears add `edges`: every edge ({ loop, index } as set_takeoff_field names it, lengthMm, its own field values by name) and the lengths per tag (ET10, F10); a Linear whose segments hold their own values adds `measurement.segmentValues` (each value set’s segmentIndexes, name, share and fields by name), each set its own takeoff row. Shorter results (IL-78): `summary: true` keeps the full row of list_markups with commentCount and, for measurements, quantities (no style, geometry or comments); `fields` (e.g. ["id", "geometry"]) keeps only those fields; `compact: true` writes { columns, rows }.',
  effect: 'read',
  input: z.strictObject({
    ids: z.array(z.string()).min(1).max(AGENT_LIMITS.maxReadIds),
    summary: z
      .boolean()
      .default(false)
      .describe('The list_markups fields, commentCount and quantities only'),
    fields: fieldsInput(DETAIL_FIELDS),
    compact: compactInput,
  }),
  async run(host: PdfAgentHost, { ids, summary, fields, compact }) {
    const document = host.document()
    const byId = new Map((await host.query().records(ids)).map((markup) => [markup.id, markup]))
    const missing = ids.find((id) => !byId.has(id))
    if (missing) return agentRefusal(`There is no markup "${missing}".`)
    if (!summary && !fields && !compact)
      return agentOk({ markups: ids.map((id) => markupDetails(document, byId.get(id)!)) })
    const rows = ids.map((id) => markupRow(document, byId.get(id)!))
    return agentOk(
      shapeItems('markups', rows, {
        fields: fields ?? (summary ? SUMMARY_FIELDS : undefined),
        compact,
      }),
    )
  },
})

// ── export_pdf ─────────────────────────────────────────────────────────────────────────────────

const exportPdf = definePdfTool({
  name: 'export_pdf',
  title: 'Export PDF',
  description:
    'Exports the PDF as File › Export › PDF does: markups as standard annotations (mode "annotations", optionally with the Auxx data so it reopens with its takeoff) or drawn into the pages ("flattened"), all pages or some. On a project’s Sheets tab it writes the sheets shown (or the pages named) at their current revision as one PDF. On the web it downloads; on desktop it is written beside the open document under a free numbered name, without a dialog. The open PDF does not change.',
  effect: 'edit',
  input: z.strictObject({
    mode: z.enum(['annotations', 'flattened']).default('annotations'),
    pageIds: pageRefs.optional().describe('Absent: every page'),
    includeAuxxData: z.boolean().default(false).describe('annotations only'),
  }),
  async run(host: PdfAgentHost, input) {
    const services = servicesOf(host)
    if ('refusal' in services) return agentRefusal(services.refusal)
    if (input.includeAuxxData && input.mode !== 'annotations')
      return agentRefusal('Auxx data is written with annotations only.')
    const pageIds = input.pageIds ? resolvePages(host.document(), input.pageIds) : undefined
    if (pageIds && !Array.isArray(pageIds)) return agentRefusal(pageIds.refusal)
    try {
      const written = await services.exportPdf({
        mode: input.mode,
        ...(pageIds ? { pageIds } : {}),
        ...(input.includeAuxxData ? { includeAuxxData: true } : {}),
      })
      return agentOk({ exported: true, mode: input.mode, ...written })
    } catch (error) {
      return agentRefusal(
        error instanceof Error && error.message ? error.message : 'The export failed.',
      )
    }
  },
})

// ── Templates ──────────────────────────────────────────────────────────────────────────────────

/** The sections an agent applies: the PDF's own (the Tool Chest is the browser's, not the PDF's). */
const PDF_SECTIONS = TEMPLATE_SECTIONS.filter((name) => name !== 'toolSets') as [
  TemplateSectionName,
  ...TemplateSectionName[],
]

const listTemplates = definePdfTool({
  name: 'list_templates',
  title: 'List templates',
  description:
    'The PDF templates of the library and the built-in starter templates: id, name, description and the sections each holds (conditions, fields, takeoffSummary, layers, statuses, markupsList, headerFooters, scales, toolSets), for apply_template.',
  effect: 'read',
  input: z.strictObject({}),
  async run(host: PdfAgentHost) {
    const services = servicesOf(host)
    if ('refusal' in services) return agentRefusal(services.refusal)
    const { templates, starterIds } = await services.templates()
    return agentOk({
      templates: templates.map((template) => ({
        id: template.documentId,
        name: template.name,
        ...(template.description ? { description: template.description } : {}),
        starter: starterIds.has(template.documentId),
        sections: templateSectionsPresent(template.sections),
      })),
    })
  },
})

const applyTemplate = definePdfAsyncEditTool({
  name: 'apply_template',
  title: 'Apply template',
  description:
    'Applies a template to the open PDF as Apply template… does: its sections merged in, nothing deleted. `sections` limits which (default all the template holds but toolSets, which belong to the browser’s Tool Chest); `conflicts` decides every item the PDF already has: skip (keep the PDF’s, default), replace or rename (where the item offers it); the Summary setup (breakdown, columns, sort, filter) is taken only with replace, else `summarySetup` says it was skipped. One undo step.',
  input: z.strictObject({
    templateId: z.string(),
    sections: z.array(z.enum(PDF_SECTIONS)).min(1).optional(),
    conflicts: z.enum(['skip', 'replace', 'rename']).default('skip'),
  }),
  async prepare(host, input) {
    const services = servicesOf(host)
    if ('refusal' in services) return services.refusal
    const { templates } = await services.templates()
    const template = templates.find((item) => item.documentId === input.templateId)
    if (!template)
      return `There is no template "${input.templateId}". List them with list_templates.`
    const present = templateSectionsPresent(
      template.sections,
      input.sections ?? PDF_SECTIONS,
    ).filter((name) => name !== 'toolSets')
    if (!present.length) return 'The template holds none of these sections.'
    // R8: sections the store cannot take are left out with its reason, up front.
    const { taken: names, left } = templateSectionsFor(present, host.store?.()?.capabilities)
    if (!names.length) return left.map((item) => item.reason).join(' ')
    const document = host.document()
    // A condition's objects on every sheet (the store's usage), not the view's alone.
    const query = host.query()
    const objectsOf = (typeId: string) =>
      query.usage({ kind: 'condition', id: typeId }).markupIds.length
    const clashes = templateClashes(document, objectsOf, template.sections, names)
    const conflicts: TemplateClashChoice = input.conflicts
    const choices = new Map(
      clashes.map((clash) => [
        clash.key,
        clash.choices.includes(conflicts) ? conflicts : ('skip' as const),
      ]),
    )
    // A merge keeps the PDF's Summary setup unless replaced; say so.
    const summaryKept =
      choices.get(TEMPLATE_SUMMARY_SETUP_CLASH) === 'skip'
        ? {
            summarySetup:
              'Skipped: the PDF keeps its own Summary breakdown, columns, sort and filter. Apply the takeoffSummary section with conflicts "replace" to take the template’s.',
          }
        : {}
    let result: TemplateApplyResult | null = null
    return {
      label: `Apply ${template.name}`,
      mutate: applyTemplateMutation(template.sections, {
        sections: names,
        choices,
        onResult: (next) => void (result = next),
      }),
      result: () => ({
        template: { id: template.documentId, name: template.name },
        sections: names,
        ...(left.length ? { leftOut: left } : {}),
        conflicts: clashes.length,
        ...summaryKept,
        ...partialField(query, 'The object counts of these conflicts'),
        ...(result ? { result, summary: templateApplySummary(template.name, result) } : {}),
      }),
    }
  },
})

// ── save_template ──

const saveTemplate = definePdfTool({
  name: 'save_template',
  title: 'Save template',
  description:
    'Saves the open PDF’s setup as a new template in the library, as Save as template… does: `sections` (default every section the PDF has something of: conditions, fields (the project field list, choices with what they bring), takeoffSummary, layers, statuses, markupsList (custom columns, rule columns included), headerFooters, scales), `folderId` to save one condition folder as the Conditions section. References to what the template does not hold (pages, other conditions) are dropped and counted. The PDF does not change. Returns the template for apply_template.',
  effect: 'edit',
  input: z.strictObject({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).optional(),
    sections: z.array(z.enum(PDF_SECTIONS)).min(1).optional(),
    folderId: z.string().optional().describe('Conditions: this folder only'),
  }),
  async run(host: PdfAgentHost, input) {
    const services = servicesOf(host)
    if ('refusal' in services) return agentRefusal(services.refusal)
    const document = host.document()
    if (
      input.folderId !== undefined &&
      !document.records.takeoffFolders.some((folder) => folder.id === input.folderId)
    )
      return agentRefusal(`There is no takeoff folder "${input.folderId}".`)
    const names =
      input.sections ??
      initialTemplateSections(
        templateSectionSummaries(document, [], { folderId: input.folderId ?? null }),
      )
    if (!names.length) return agentRefusal('The PDF has nothing to save in a template yet.')
    const taken = templateSectionsToSave(document, [], {
      sections: names,
      ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
    })
    try {
      const template = await services.saveTemplate({
        name: input.name,
        ...(input.description ? { description: input.description } : {}),
        sections: taken.sections,
      })
      return agentOk({
        template: { id: template.documentId, name: template.name },
        sections: templateSectionsPresent(template.sections),
        dropped: taken.dropped,
      })
    } catch (error) {
      return agentRefusal(
        error instanceof Error && error.message ? error.message : 'The template was not saved.',
      )
    }
  },
})

/** Read tools of P4 (templates) and P5. */
export const PDF_OUTPUT_READ_TOOLS = [getMarkupDetails, listTemplates]

/** Tools of P4 and P5 outside `apply_batch` (asynchronous work, a file written). */
export const PDF_OUTPUT_ASYNC_TOOLS = [exportPdf, applyTemplate, saveTemplate]
