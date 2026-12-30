/**
 * `export_rows` (agent token budget; agent speed): a PDF's pages, markups, takeoff conditions and
 * page text as JSONL rows, in chunks bounded by size (under 1 MiB as the answer travels, with a
 * cursor), for the in-app agent's virtual shell (`server/agent/shell/`), which writes them into its
 * files, and for an MCP client, which reaches it through `call_document_tool` and computes over the
 * rows in its own files. The in-app agent never lists it (`inAppToolsFor`). The contracts (kinds,
 * manifest, chunk) are `src/agent/core/export-rows.ts`'.
 *
 * Rows are narrow: no geometry, bounds rounded to 2 decimals, a markup's field values by field
 * name. `kind: 'meta'` answers the manifest: the document's name, counts, the datasets, coverage
 * and the revision the rows are read at, a fingerprint of what the rows hold, so the shell rebuilds
 * its files when it moves. Condition rows are `get_takeoff`'s totals (`takeoffReport`) with the
 * condition's dimensions, field defaults, object counts per value of each choice field (the
 * Summary's split).
 *
 * The one `export_rows` of a registry: on a design, estimate or cost book route it answers the
 * open document's rows through the port (`openDocumentProvider`) unless `documentId` names a
 * library PDF.
 *
 * Over the background reader (`./document-reader-core.ts`) as `list_pages` and `get_page_text`: any
 * library PDF by `documentId`, else the PDF on screen; registered with them (`./read-entry.ts`,
 * `./headless.ts`). Pages and markups come from the target's sheet store query (`targetQuery`),
 * never the target's document whole: on a project tab the document is a view of the loaded sheets,
 * while the rows are every sheet's.
 */
import { isViewingField } from '../../project-records/fixed-fields'
import { agentOk, agentRefusal, defineAgentTool } from '../../agent/core/define'
import {
  EXPORT_CHUNK_CHARS,
  EXPORT_ROWS_DESCRIPTION,
  EXPORT_ROWS_KINDS_BY_DOCUMENT,
  EXPORT_ROWS_TITLE,
  EXPORT_ROWS_TOOL,
  type ExportDataset,
  type ExportRowsChunk,
  type ExportRowsManifest,
  escapedLength,
  exportChunkOf,
  exportKindRefusal,
  exportRowsInput,
  openDocumentProvider,
  openDocumentRows,
} from '../../agent/core/export-rows'
import { AgentNeedReached, withAgentNeeds } from '../../agent/core/needs'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import type { PdfPageText } from '../../integrations/pdf/text'
import { isMeasurementMarkup } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasurementType } from '../model/measurement-type'
import { PDF_SCHEMA_VERSION } from '../model/document'
import { isTakeoffKind } from '../model/takeoff'
import { fieldsInContext } from '../takeoff/field-list'
import { fieldNameOf, namedFieldDefaults, projectFieldsOf } from './field-refs'
import type { PageRef, PageRow, RecordRef, SheetQuery } from '../store/types'
import { round } from './define'
import type { PdfDocumentReader } from './document-reader-core'
import { markupSummary, measurementSummary } from './summaries'
import { partialField } from './query-coverage'
import { targetQuery } from './target-query'
import { takeoffReport } from './takeoff-report'

export { EXPORT_CHUNK_CHARS, EXPORT_ROWS_TOOL, type ExportRowsChunk }

/** Adjustable policy: the most pages of text one chunk reads (a headless call reads up to 20). */
export const EXPORT_TEXT_PAGES_PER_CHUNK = 40
/** How many full records one chunk loads at a time (a project loads sheets for them). */
const EXPORT_RECORDS_PER_LOAD = 500
/** The most sheets one load reads (a project store keeps 200 loaded beyond its pinned ones). */
const EXPORT_SHEETS_PER_LOAD = 50
/** A markup's own text in a row is cut to this many characters. */
export const EXPORT_TEXT_CHARS = 1_000

export type ExportRowsKind = (typeof EXPORT_ROWS_KINDS_BY_DOCUMENT)['pdf'][number]

/** The PDF's manifest (`kind: 'meta'`). */
export type ExportRowsMeta = ExportRowsManifest & {
  kind: 'pdf'
  pageCount: number
  markupCount: number
}

/** The fields of a PDF's rows, as the manifest lists them. */
const PDF_FIELDS = {
  pages: ['id', 'number', 'label'],
  markups: [
    'id',
    'pageId',
    'page',
    'pageLabel',
    'kind',
    'subject',
    'statusId',
    'layerId',
    'groupId',
    'typeId',
    'value',
    'quantities',
    'fields',
    'zoneFields',
    'zoneName',
    'text',
    'bounds',
  ],
  conditions: [
    'id',
    'name',
    'kind',
    'measurementKind',
    'folder',
    'dimensions',
    'objectCount',
    'uncalibrated',
    'quantities',
    'fieldDefaults',
    'zoneOptOut',
    'assignments',
  ],
  page_text: ['page', 'text'],
} as const

/** A page's row: id, number from 1, label. */
export function pageRow(page: Pick<PageRow, 'id' | 'index' | 'label'>) {
  return { id: page.id, number: page.index + 1, label: page.label }
}

/**
 * A markup's row: `markupSummary`'s fields that tell markups apart, its page's number and label,
 * its field values by field name (the text of each, F5), its value as the app writes it and
 * (measurements) its real quantities, and its bounds in PDF points rounded to 2 decimals. No
 * geometry or author.
 */
export function markupRow(
  document: PdfDocument,
  markup: PdfMarkup,
  pages: ReadonlyMap<string, { number: number; label: string }>,
) {
  const summary = markupSummary(document, markup)
  const page = pages.get(markup.pageId)
  const quantities = isMeasurementMarkup(markup)
    ? measurementSummary(document, markup).quantities
    : null
  const text = 'text' in summary && typeof summary.text === 'string' ? summary.text : undefined
  return {
    id: summary.id,
    pageId: summary.pageId,
    page: page?.number ?? null,
    pageLabel: page?.label ?? null,
    kind: summary.kind,
    subject: summary.subject,
    statusId: summary.statusId,
    layerId: summary.layerId,
    ...(summary.groupId ? { groupId: summary.groupId } : {}),
    ...('typeId' in summary ? { typeId: summary.typeId, value: summary.value } : {}),
    ...(quantities ? { quantities: roundedValues(quantities) } : {}),
    ...(summary.fields
      ? { fields: Object.fromEntries(summary.fields.map((field) => [field.name, field.value])) }
      : {}),
    ...('zoneName' in summary
      ? { zoneFields: summary.zoneFields, zoneName: summary.zoneName }
      : {}),
    ...(text
      ? { text: text.length > EXPORT_TEXT_CHARS ? text.slice(0, EXPORT_TEXT_CHARS) : text }
      : {}),
    bounds: roundedValues(summary.bounds),
  }
}

function roundedValues(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      typeof value === 'number' ? round(value, 2) : value,
    ]),
  )
}

/** A page's text as `get_page_text` joins it: runs with spaces, lines where a run ends one. */
export function pageTextOf(text: PdfPageText): string {
  let joined = ''
  for (const run of text.runs) {
    joined += run.text
    joined += run.endsLine ? '\n' : ' '
  }
  return joined.replace(/ +\n/g, '\n').trim()
}

/**
 * The revision the rows are read at: the document's revision and a fingerprint of what the rows are
 * made of, read from `query` (pages; markups by id, page, kind, layer, condition, change time,
 * status and subject; zones; the field list, measurement types and statuses), so an edit not yet
 * saved moves it too. A project's answers come from its index, so loading a sheet to read its rows
 * does not move it.
 */
export function exportRevision(document: PdfDocument, query: SheetQuery): string {
  let hash = 0x811c9dc5
  const add = (value: unknown) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value ?? null)
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193)
    }
    hash ^= 0x1f
  }
  for (const page of query.pages()) add([page.id, page.label])
  for (const ref of query.recordRefs()) add([ref.id, ref.pageId, ref.kind, ref.layerId, ref.typeId])
  for (const row of query.markups()) add([row.id, row.modifiedAt, row.statusId, row.subject])
  for (const zone of query.zones()) add([zone.id, zone.pageId, zone.setId, zone.name])
  add(document.records.fields ?? [])
  // What a condition row reads of its condition.
  add(document.records.measurementTypes.map(conditionSetup))
  add(document.records.takeoffFolders.map((folder) => [folder.id, folder.name]))
  add(document.markupStatuses)
  return `${document.revisionId}.${(hash >>> 0).toString(36)}`
}

/** What a condition's row reads of its setup (the revision's part of it). */
const conditionSetup = (type: PdfMeasurementType) => [
  type.id,
  type.name,
  type.kind,
  type.folderId,
  type.quantities,
  dimensionsOf(type),
  type.fieldDefaults,
  // F9: only when set, so the other conditions' revisions stay.
  ...(type.fieldZoneOptOut ? [type.fieldZoneOptOut] : []),
]

/**
 * A condition's real dimensions the drawing reads, mm (slope in degrees, waste in percent); only
 * those set. Thickness, Height, Deduct and Waste are fields since takeoff-fields.md (M5): they are in
 * `fieldDefaults`.
 */
function dimensionsOf(type: PdfMeasurementType): Record<string, number | string> {
  const q = type.quantities
  const out: Record<string, number | string | undefined> = {
    depthMm: q.depthMm,
    heightMm: q.heightMm,
    deductMm: q.deductMm,
    slopeDegrees: q.slopeRad === undefined ? undefined : round((q.slopeRad * 180) / Math.PI, 3),
    wastePercent: q.wastePercent,
    perimeterFrom: q.perimeterFrom,
    thicknessMm: type.thicknessMm,
    drawAs: type.drawAs,
    countShape: type.countShape,
    countDiameterMm: type.countDiameterMm,
    countWidthMm: type.countWidthMm,
    countLengthMm: type.countLengthMm,
    // TF1, TF2: a pilaster's faces against the wall, and its size as the projection.
    attachedFaces: type.attachedFaces,
    sizeIsProjection: type.sizeIsProjection === true ? 'yes' : undefined,
  }
  return Object.fromEntries(
    Object.entries(out).filter(([, value]) => value !== undefined && value !== null),
  ) as Record<string, number | string>
}

/** A totals' quantities as a row keeps them: number, label, quantity kind and value. */
type ReportQuantity = {
  number: number
  label: string
  quantity: string | null
  value: number | null
}

/**
 * The takeoff conditions as rows: `get_takeoff`'s totals (`takeoffReport` over `query`) with each
 * condition's dimensions, field defaults by field name (F4), its objects counted per value of each
 * choice field that reaches it (the Summary's split, F6). A condition holds no pricing (WE8): the
 * work items on its family's tab price it.
 */
export function conditionRows(document: PdfDocument, query: SheetQuery): Record<string, unknown>[] {
  const report = takeoffReport(query, document, {})
  if (typeof report === 'string') return []
  const choiceFields = projectFieldsOf(document).filter((field) => field.kind === 'choice')
  const types = new Map(document.records.measurementTypes.map((type) => [type.id, type]))
  const conditions = report.conditions as {
    id: string
    name: string
    kind: string
    measurementKind: string
    folder: string | null
    objectCount: number
    uncalibrated: number
    quantities: (ReportQuantity & { text?: string })[]
  }[]
  return conditions.flatMap((row) => {
    const type = types.get(row.id)
    if (!type) return []
    // U1: the choice fields that reach the condition's family.
    const fields = choiceFields.length
      ? fieldsInContext(document, {
          familyIds: type.folderId ? [type.folderId] : [],
          kinds: [type.kind],
          target: 'objects',
        }).filter((field) => field.kind === 'choice' && !isViewingField(field))
      : []
    const objects = fields.length && row.objectCount ? query.objects({ typeIds: [type.id] }) : []
    const assignments = Object.fromEntries(
      fields.flatMap((field) => {
        if (!objects.length) return []
        const values = query
          .split({ kind: 'field', fieldId: field.id }, objects)
          .map((group) => [
            group.label,
            new Set(group.objects.map((object) => object.markup.id)).size,
          ])
        return values.length ? [[field.name, Object.fromEntries(values)]] : []
      }),
    )
    const defaults = namedFieldDefaults(document, type.fieldDefaults)
    return [
      {
        id: row.id,
        name: row.name,
        kind: row.kind,
        measurementKind: row.measurementKind,
        folder: row.folder,
        dimensions: dimensionsOf(type),
        objectCount: row.objectCount,
        uncalibrated: row.uncalibrated,
        quantities: row.quantities.map(({ number, label, quantity, value }) => ({
          number,
          label,
          quantity,
          value,
        })),
        ...(Object.keys(defaults).length ? { fieldDefaults: defaults } : {}),
        ...(type.fieldZoneOptOut
          ? { zoneOptOut: type.fieldZoneOptOut.map((id) => fieldNameOf(document, id)) }
          : {}),
        ...(Object.keys(assignments).length ? { assignments } : {}),
      },
    ]
  })
}

/** The PDF's manifest: counts, datasets, coverage (a project's unloaded sheets named). */
function pdfManifest(
  documentId: string,
  document: PdfDocument,
  query: SheetQuery,
  revision: string,
): ExportRowsMeta {
  const pageCount = query.pages().length
  const markupCount = query.recordRefs().length
  const conditionCount = document.records.measurementTypes.filter((type) =>
    isTakeoffKind(type.kind),
  ).length
  const partial = partialField(query, 'These rows')
  const datasets: ExportDataset[] = [
    { kind: 'pages', file: 'pages.jsonl', rows: pageCount, fields: PDF_FIELDS.pages },
    { kind: 'markups', file: 'markups.jsonl', rows: markupCount, fields: PDF_FIELDS.markups },
    {
      kind: 'conditions',
      file: 'conditions.jsonl',
      rows: conditionCount,
      fields: PDF_FIELDS.conditions,
    },
    {
      kind: 'page_text',
      file: 'pages/<n>/text.txt',
      rows: pageCount,
      fields: PDF_FIELDS.page_text,
    },
  ]
  return {
    documentId,
    kind: 'pdf',
    name: document.name,
    revision,
    schemaVersion: PDF_SCHEMA_VERSION,
    units: {
      length: 'mm',
      area: 'mm2',
      volume: 'mm3',
      count: 'ea',
      bounds: 'PDF points from the page top left',
      slope: 'degrees',
    },
    datasets,
    coverage: {
      complete: !partial.partial,
      included: [
        'every page (id, number, label) and its text',
        'every markup, one summary row each (no geometry)',
        'every takeoff condition with its totals, dimensions and field defaults',
      ],
      leftOut: [
        {
          what: 'markup geometry (points, paths, holes)',
          why: 'rows stay narrow; read it with get_markups',
        },
        {
          what: 'zone parts and custom columns of the takeoff',
          why: 'per-part splits grow with the zones; read them with get_takeoff { zoneParts, columns }',
        },
        ...(partial.partial
          ? [{ what: 'markups of sheets not loaded or indexed', why: partial.partial.message }]
          : []),
      ],
    },
    pageCount,
    markupCount,
    ...partial,
  }
}

/** Records `from` on, while a load stays within its records and sheets. */
function loadBatch(refs: readonly RecordRef[], from: number): RecordRef[] {
  const sheets = new Set<string>()
  const batch: RecordRef[] = []
  for (const ref of refs.slice(from, from + EXPORT_RECORDS_PER_LOAD)) {
    const sheet = ref.ref.sheetId ?? ref.ref.documentId
    if (!sheets.has(sheet) && sheets.size >= EXPORT_SHEETS_PER_LOAD) break
    sheets.add(sheet)
    batch.push(ref)
  }
  return batch
}

/**
 * Markup lines from `from` while the chunk stays within `EXPORT_CHUNK_CHARS` (always one at least),
 * their full records loaded from `query` a batch at a time (a project loads their sheets) and each
 * summarized against a view of their pages (`view`: their scales, conditions and setup).
 */
async function recordChunk(
  query: SheetQuery,
  refs: readonly RecordRef[],
  from: number,
  view: (refs: readonly PageRef[]) => PdfDocument,
  line: (document: PdfDocument, markup: PdfMarkup) => string,
) {
  let rows = ''
  let size = 0
  let index = from
  while (index < refs.length) {
    const batch = loadBatch(refs, index)
    const ids = batch.map((ref) => ref.id)
    const byId = new Map((await query.records(ids)).map((markup) => [markup.id, markup]))
    const document = view(batch.map((ref) => ref.ref))
    for (const id of ids) {
      const markup = byId.get(id)
      // A record gone since its reference was read: left out, the rest as they are.
      const next = markup ? `${line(document, markup)}\n` : ''
      const nextSize = escapedLength(next)
      if (rows && size + nextSize > EXPORT_CHUNK_CHARS)
        return { rows, count: index - from, next: index }
      rows += next
      size += nextSize
      index++
    }
  }
  return { rows, count: index - from }
}

/** `export_rows` over `reader`, with its needs (page text reads the drawn file). */
export function createPdfExportTools(reader: PdfDocumentReader): AnyAgentTool[] {
  const exportRows = defineAgentTool<AgentHostBase | null, typeof exportRowsInput, unknown>({
    name: EXPORT_ROWS_TOOL,
    title: EXPORT_ROWS_TITLE,
    description: EXPORT_ROWS_DESCRIPTION,
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: exportRowsInput,
    async run(host, input) {
      const { documentId, kind, page, cursor } = input
      // The open design, estimate or cost book, through the port.
      const open = openDocumentProvider(host, documentId)
      if (open && host) return openDocumentRows(open, host, input)
      const target = await reader.target(host, documentId)
      if ('refusal' in target) {
        // A cloud id a tab of that document was asked for (not a library PDF).
        const routed = openDocumentProvider(host, documentId, true)
        if (routed && host) return openDocumentRows(routed, host, input)
        return agentRefusal(target.refusal)
      }
      const pdfKinds: readonly string[] = EXPORT_ROWS_KINDS_BY_DOCUMENT.pdf
      if (!pdfKinds.includes(kind)) return exportKindRefusal('pdf', kind)
      const d = target.document
      const query = targetQuery(target)
      const revision = exportRevision(d, query)
      const pageRows = query.pages()
      if (kind === 'meta') return agentOk(pdfManifest(target.documentId, d, query, revision))
      const from = cursor ?? 0
      if (kind === 'pages' || kind === 'conditions') {
        const head = { documentId: target.documentId, kind, revision }
        const lines =
          kind === 'pages'
            ? pageRows.map((row) => JSON.stringify(pageRow(row)))
            : conditionRows(d, query).map((row) => JSON.stringify(row))
        const chunk = exportChunkOf(lines, from, (line) => line)
        return agentOk({
          ...head,
          total: lines.length,
          from,
          count: chunk.count,
          rows: chunk.rows,
          ...(chunk.next !== undefined ? { next: chunk.next } : {}),
          ...(kind === 'conditions' ? partialField(query, 'These totals', 'takeoff') : {}),
        } satisfies ExportRowsChunk)
      }
      const head = {
        documentId: target.documentId,
        kind: kind as 'markups' | 'page_text',
        revision,
      }
      if (kind === 'markups') {
        const pages = new Map(
          pageRows.map((row) => [row.id, { number: row.index + 1, label: row.label }]),
        )
        const refs = query.recordRefs()
        const view = (pageRefs: readonly PageRef[]) => target.sheets?.viewOf?.(pageRefs) ?? d
        const chunk = await recordChunk(query, refs, from, view, (document, markup) =>
          JSON.stringify(markupRow(document, markup, pages)),
        )
        return agentOk({
          ...head,
          total: refs.length,
          from,
          ...chunk,
          ...partialField(query, 'These rows'),
        } satisfies ExportRowsChunk)
      }
      // page_text: one page, or every page from `from` while the chunk has room.
      if (page !== undefined && page > pageRows.length)
        return agentRefusal(`There is no page ${page}: the PDF has ${pageRows.length}.`)
      const first = page !== undefined ? page - 1 : from
      const last = page !== undefined ? page : pageRows.length
      // A project's pages from its stored text pass in one read (no sheet file opened for a page
      // stored); a single PDF's, and a page the store cannot read, through the target page by page.
      const end = Math.min(last, first + EXPORT_TEXT_PAGES_PER_CHUNK)
      const stored = query.pageTexts
        ? await query.pageTexts(pageRows.slice(first, end).map((row) => row.id))
        : []
      let rows = ''
      let size = 0
      let index = first
      while (index < end) {
        let text: string
        try {
          const read = stored[index - first] ?? (await target.pageText(pageRows[index]!.id))
          text = pageTextOf(read)
        } catch (error) {
          // A headless call's page budget: the pages read so far, the rest in the next chunk.
          if (error instanceof AgentNeedReached && index > first) break
          throw error
        }
        const line = `${JSON.stringify({ page: index + 1, text })}\n`
        const lineSize = escapedLength(line)
        if (rows && size + lineSize > EXPORT_CHUNK_CHARS) break
        rows += line
        size += lineSize
        index++
      }
      return agentOk({
        ...head,
        total: d.pages.length,
        from: first,
        count: index - first,
        rows,
        ...(index < last ? { next: index } : {}),
      } satisfies ExportRowsChunk)
    },
  })
  // As get_page_text: the library for another document, the drawn file for the text.
  return withAgentNeeds([exportRows as AnyAgentTool], {
    [EXPORT_ROWS_TOOL]: ['pdf-content', 'library'],
  })
}
