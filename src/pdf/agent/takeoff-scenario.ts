/**
 * What a takeoff edit would read: `scenarioReads` gives the quantity source a reader whose scopes
 * have the edit made on a copy, by the funnel's own reconcile step, so the source reads as it will
 * once the edit is real and a bid's $ effect comes from the code that will price it. Nothing is
 * committed and no store sees it.
 *
 * A PDF answers from its copy through the file query. A project's query reads its sheets, loaded or
 * not, so it stays, with the markups the edit touched answered from the copy of its view. Such an
 * edit needs those markups loaded; one that cannot run answers its refusal.
 */
import type { AgentTakeoffChange } from '../../agent/core/quantities'
import { reconcilePdfDocument } from '../commands/reconcile'
import type { PdfDocument } from '../model/document'
import { fileSheetQuery } from '../store/file-query'
import type { ObjectFilter, RecordFilter, SheetQuery, TotalsFilter } from '../store/types'
import { summedTakeoffMeasures } from '../takeoff/measures'
import type { PdfDocumentReader } from './document-reader-core'
import type { PdfProjectTakeoff, PdfTakeoffSourceOptions } from './takeoff-quantity-source'

/** `document` with `change` made, or the refusal. */
function changed(document: PdfDocument, change: AgentTakeoffChange): PdfDocument | string {
  const candidate = structuredClone(document)
  try {
    change.mutate(candidate, document)
    reconcilePdfDocument(document, candidate)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return candidate
}

/** The markups of `after` that differ from `before`'s. */
function touchedMarkups(before: PdfDocument, after: PdfDocument): ReadonlySet<string> {
  const was = new Map(before.records.markups.map((markup) => [markup.id, markup]))
  const touched = new Set<string>()
  for (const markup of after.records.markups) {
    const old = was.get(markup.id)
    if (!old || JSON.stringify(old) !== JSON.stringify(markup)) touched.add(markup.id)
  }
  return touched
}

/** `query` with `touched` read from `view`, the copy with the edit made. */
function queryWith(query: SheetQuery, view: PdfDocument, touched: ReadonlySet<string>): SheetQuery {
  if (!touched.size) return query
  const made = fileSheetQuery(view)
  const objects = (filter?: ObjectFilter) => [
    ...query.objects(filter).filter((object) => !touched.has(object.markup.id)),
    ...made.objects(filter).filter((object) => touched.has(object.markup.id)),
  ]
  const recordRefs = (filter?: RecordFilter) => [
    ...query.recordRefs(filter).filter((row) => !touched.has(row.id)),
    ...made.recordRefs(filter).filter((row) => touched.has(row.id)),
  ]
  const typesTouched = new Set(
    made
      .objects()
      .flatMap((object) => (touched.has(object.markup.id) ? [object.markup.typeId] : [])),
  )
  const totals = (typeId: string, filter?: TotalsFilter) =>
    query.sum(typeId, objects({ ...filter, typeIds: [typeId] })) ??
    made.sum(typeId, objects({ ...filter, typeIds: [typeId] }))
  return Object.create(query, {
    objects: { value: objects },
    recordRefs: { value: recordRefs },
    totals: {
      value: (typeId: string, filter?: TotalsFilter) =>
        typesTouched.has(typeId) ? totals(typeId, filter) : query.totals(typeId, filter),
    },
    group: {
      value: (...args: Parameters<SheetQuery['group']>) => {
        const [filter, by] = args
        const typeId = filter.typeIds?.length === 1 ? filter.typeIds[0] : undefined
        if (!typeId || by.length || !typesTouched.has(typeId)) return query.group(...args)
        const list = objects(filter)
        const type = view.records.measurementTypes.find((entry) => entry.id === typeId)
        return [
          {
            totals: totals(typeId, filter),
            ...(type ? { measures: summedTakeoffMeasures(view, list, type) } : {}),
          },
        ]
      },
    },
  }) as SheetQuery
}

/** The reads of `reader` and `options` with `changes` made in their scopes. */
export function scenarioReads(
  reader: PdfDocumentReader,
  options: PdfTakeoffSourceOptions,
  changes: readonly AgentTakeoffChange[],
): { reader: PdfDocumentReader; options: PdfTakeoffSourceOptions } {
  const byScope = new Map(changes.map((change) => [change.scopeId, change]))
  const made = new Map<string, PdfDocument | string>()
  const once = (id: string, document: PdfDocument, change: AgentTakeoffChange) => {
    const known = made.get(id)
    if (known !== undefined) return known
    const next = changed(document, change)
    made.set(id, next)
    return next
  }
  return {
    reader: {
      ...reader,
      async target(host, documentId) {
        const target = await reader.target(host, documentId)
        if ('refusal' in target) return target
        const change = byScope.get(target.documentId)
        // A project's own view reads through the project below.
        if (!change || target.store?.projectId()) return target
        const document = once(target.documentId, target.document, change)
        if (typeof document === 'string') return { refusal: document }
        return { ...target, document, sheets: undefined }
      },
    },
    options: {
      ...(options.projectTakeoff
        ? {
            async projectTakeoff(projectId): Promise<PdfProjectTakeoff | null> {
              const project = await options.projectTakeoff!(projectId)
              const change = byScope.get(projectId)
              if (!project || !change) return project
              const view = once(projectId, project.view, change)
              if (typeof view === 'string') throw new Error(view)
              return {
                view,
                query: queryWith(project.query, view, touchedMarkups(project.view, view)),
              }
            },
          }
        : {}),
    },
  }
}
