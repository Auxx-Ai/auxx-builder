import { agentDesignSource } from '../../../agent/core/designs'
import { agentModelTakeoffSource } from '../../../agent/core/model-takeoff'
import type { AgentModelTakeoff } from '../../../agent/core/model-takeoff'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf'
import type { PageLinework } from '../../../integrations/pdf/linework'
import type { ProjectDocument } from '../../../persistence/project-document'
import { designSheetLinks } from '../../../persistence/set-findings'
import { denseInkOf } from '../../drawing/dense-ink'
import { furnitureMask } from '../../drawing/sheet-furniture'
import { drawingElements } from '../../drawing-index/elements'
import { inspectRegion } from '../../drawing-index/inspect'
import { enrichInspection, inheritedColumnMarks } from '../../drawing-index/inspect-related'
import { readLevelList } from '../../drawing-index/level-list'
import { levelOfName } from '../../../persistence/project-levels'
import { resolveScale, scaleName, scaleAgrees } from '../../agent/scale-resolver'
import { prepareWallPairs } from '../../jobs/snap-classes'
import { sheetFurnitureOf } from '../../view/sheet-furniture'
import type {
  InspectItem,
  InspectRegionInput,
  InspectResult,
} from '../../drawing-index/inspect-types'
import type { DocumentIndex } from '../../drawing-index/index-view'
import { markupExtentPoints } from '../../commands/markups'
import { measureValue, isMeasurementMarkup } from '../../measure/scale'
import { fieldOf } from '../../takeoff/field-list'
import { fieldValueText } from '../../takeoff/field-values'
import { markupText } from '../../model/markup'
import type { PdfDocument } from '../../model/document'
import { modelOverlayShapes } from '../../project/model-compare'
import { MM_PER_POINT } from '../../../units/paper'
import type { PageContent } from '../../store/types'
import { sheetIndexState } from '../../drawing-index/sheet-index-states'
import type { InspectWindow } from './inspect-tool'

export const inspectionBounds = (points: readonly Point2[]): PdfBox => ({
  minX: Math.min(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)),
  maxX: Math.max(...points.map((p) => p.x)),
  maxY: Math.max(...points.map((p) => p.y)),
})
const row = (item: InspectItem, label: string, value: string, numberMm?: number) => {
  item.values.push({
    id: label,
    label,
    value,
    source: item.kind === 'record' ? 'model' : 'takeoff',
    certainty: 'specified',
    evidence: item.evidence,
    ...(numberMm !== undefined ? { numberMm } : {}),
  })
}

/** Uses the page's ordinary measurement resolver, including own scales, conditions and quantities. */
export function inspectMarkupItems(
  document: PdfDocument,
  pageId: string,
  documentId = document.documentId,
): InspectItem[] {
  return document.records.markups
    .filter((m) => m.pageId === pageId)
    .flatMap((markup) => {
      const points = markupExtentPoints(markup)
      if (!points.length) return []
      const boxMm = inspectionBounds(points)
      const evidence = {
        documentId,
        pageId,
        boxMm,
        recordId: markup.id,
        label: markup.subject || markup.kind,
      }
      const item: InspectItem = {
        id: `markup:${markup.id}`,
        kind: 'markup',
        label: markup.subject || markup.kind,
        evidence,
        values: [],
        warnings: [],
        related: [],
      }
      row(item, 'Kind', markup.kind)
      const text = markupText(markup)
      if (text) row(item, 'Text', text)
      if (isMeasurementMarkup(markup)) {
        const condition = document.records.measurementTypes.find((t) => t.id === markup.typeId)
        if (condition) row(item, 'Condition', condition.name)
        try {
          row(item, 'Quantity', measureValue(document, markup).text.label)
        } catch {
          item.warnings.push('Measurement unavailable; check its scale.')
        }
        // Its field values by hand (takeoff-fields.md F5 level 2), by field name.
        for (const [fieldId, value] of Object.entries(markup.fields ?? {}))
          row(
            item,
            fieldOf(document, fieldId)?.name ?? fieldId,
            fieldValueText(document, fieldId, value),
          )
      }
      return [item]
    })
}

/** Model facts use the existing design ports and sheet transform; the PDF never imports model records. */
export async function inspectModelItems(
  project: ProjectDocument | null | undefined,
  documentId: string,
  pageId: string,
): Promise<InspectItem[]> {
  const links = designSheetLinks(project?.sheetLinks).filter(
    (link) => link.pdf.documentId === documentId && link.pdf.pageId === pageId,
  )
  const source = agentDesignSource()
  if (!source?.planCut) return []
  const items: InspectItem[] = []
  for (const link of links) {
    const cut = await source.planCut(null, {
      documentId: link.design.documentId,
      level: link.design.levelId,
    })
    if ('refusal' in cut) continue
    const quantities = await agentModelTakeoffSource()
      ?.takeoff(null, { documentId: link.design.documentId, level: link.design.levelId })
      .catch(() => null)
    const model = quantities && !('refusal' in quantities) ? quantities : null
    const facts = new Map<
      string,
      | AgentModelTakeoff['columns'][number]
      | AgentModelTakeoff['walls'][number]
      | AgentModelTakeoff['slabs'][number]
    >(
      model
        ? [...model.columns, ...model.walls, ...model.slabs].map((item) => [item.id, item])
        : [],
    )
    for (const original of modelOverlayShapes(link, cut)) {
      const shape = {
        ...original,
        rings: original.rings.map((ring) =>
          ring.map((p) => ({ x: p.x * MM_PER_POINT, y: p.y * MM_PER_POINT })),
        ),
      }
      const points = shape.rings.flat()
      if (!points.length) continue
      const evidence = {
        documentId,
        pageId,
        boxMm: inspectionBounds(points),
        outline: shape.rings[0],
        recordId: shape.id,
        designId: cut.documentId,
        label: shape.label,
      }
      const item: InspectItem = {
        id: `model:${cut.documentId}:${shape.id}`,
        kind: 'record',
        ...(shape.kind !== 'opening' ? { modelKind: shape.kind } : {}),
        label: shape.label,
        evidence,
        values: [],
        warnings: [],
        related: [],
      }
      row(item, 'Level', cut.levelName)
      const fact = facts.get(shape.id)
      if (fact) {
        row(item, 'Type', fact.typeName)
        if (fact.mark) row(item, 'Mark', fact.mark)
        for (const key of ['widthMm', 'depthMm', 'thicknessMm', 'heightMm', 'lengthMm'] as const) {
          if (key in fact) {
            const value = (fact as unknown as Record<string, unknown>)[key]
            if (typeof value === 'number')
              row(item, key.replace('Mm', ''), `${Math.round(value)} mm`, value)
          }
        }
      }
      items.push(item)
    }
  }
  return items
}

export interface InspectContextOptions {
  document: PdfDocument
  documentId: string
  contentOf(pageId: string): Promise<PageContent>
  indexes: readonly DocumentIndex[]
  project?: ProjectDocument | null
  findings?: Parameters<typeof drawingElements>[1]
  extraItems?: readonly InspectItem[]
  formatLength?(mm: number): string
  roundDrawnLength?(realMm: number, gridPaperMm: number, ratio: number): number
  formatArea?(mm2: number): string
  relatedLinework?: (documentId: string, pageId: string) => Promise<PageLinework | null>
}

/** Pages of one file kept for Inspect. */
const INSPECT_KEPT_PAGES = 8
const pageReads = new WeakMap<object, Map<number, Promise<PageLinework>>>()
/** A page's linework once per reader: the reader reads it again on every call. */
export function inspectLinework(
  reader: Pick<PageContent['reader'], 'linework'>,
  sourceIndex: number,
): Promise<PageLinework> {
  const reads = pageReads.get(reader) ?? new Map<number, Promise<PageLinework>>()
  pageReads.set(reader, reads)
  let read = reads.get(sourceIndex)
  if (!read) {
    read = reader.linework(sourceIndex, undefined, { annotations: false, paths: true })
    read.catch(() => reads.delete(sourceIndex))
    reads.set(sourceIndex, read)
    if (reads.size > INSPECT_KEPT_PAGES) reads.delete(reads.keys().next().value as number)
  }
  return read
}

/** One adapter for click/window reads. */
export async function loadInspection(
  window: InspectWindow,
  options: InspectContextOptions,
  refinement: Partial<InspectRegionInput> = {},
): Promise<InspectResult> {
  const content = await options.contentOf(window.pageId)
  const settled = await Promise.allSettled([
    inspectLinework(content.reader, content.sourceIndex),
    content.reader.pageText(content.sourceIndex),
    inspectModelItems(options.project, options.documentId, window.pageId),
  ])
  const linework = settled[0].status === 'fulfilled' ? settled[0].value : null
  const runs = settled[1].status === 'fulfilled' ? settled[1].value.runs : []
  const model = settled[2].status === 'fulfilled' ? settled[2].value : []
  const at = window.point ?? {
    x: (window.boxMm.minX + window.boxMm.maxX) / 2,
    y: (window.boxMm.minY + window.boxMm.maxY) / 2,
  }
  const index = options.indexes.find((i) => i.documentId === options.documentId)
  const sheet = index?.sheets?.find((s) => s.pageId === window.pageId)
  const views = (sheet?.views ?? [])
    .filter(
      (v) =>
        v.boxMm.minX <= at.x &&
        v.boxMm.maxX >= at.x &&
        v.boxMm.minY <= at.y &&
        v.boxMm.maxY >= at.y,
    )
    .sort(
      (a, b) =>
        (a.boxMm.maxX - a.boxMm.minX) * (a.boxMm.maxY - a.boxMm.minY) -
        (b.boxMm.maxX - b.boxMm.minX) * (b.boxMm.maxY - b.boxMm.minY),
    )
  const view = refinement.viewId
    ? sheet?.views?.find((v) => v.entryId === refinement.viewId)
    : views[0]
  const scale = resolveScale({
    document: options.document,
    pageId: window.pageId,
    area: window.boxMm,
    at,
    runs,
    view: view?.scale ?? sheet?.scale,
    ...(refinement.realMmPerPaperMm != null ? { input: refinement.realMmPerPaperMm } : {}),
  })
  const list = readLevelList(options.indexes, {
    findings: options.findings ?? [],
    ...(options.project
      ? {
          register: options.project.sheets,
          members: options.project.members,
          levels: options.project.levels,
          rejectedLevels: options.project.rejectedLevels,
          levelShifts: options.project.levelShifts,
        }
      : {}),
  })
  const furniture = await sheetFurnitureOf(options.document.pages, async (pageId) => {
    const sheet = await options.contentOf(pageId)
    return inspectLinework(sheet.reader, sheet.sourceIndex)
  })
  if (linework && typeof scale === 'object' && scale)
    await prepareWallPairs(linework, scale.ratio, runs, { furniture })
  const read = (assumedMarks?: InspectRegionInput['assumedMarks']) =>
    inspectRegion({
      documentId: options.documentId,
      pageId: window.pageId,
      ...(window.point
        ? { point: window.point, reachMm: (window.boxMm.maxX - window.boxMm.minX) / 2 }
        : { box: window.boxMm, crossing: window.crossing }),
      index,
      // A sheet file still in the background index.
      indexing: ['queued', 'running'].includes(sheetIndexState(content.fileKey) ?? ''),
      indexes: options.indexes,
      elements: drawingElements(options.indexes, options.findings ?? []),
      findings: options.findings,
      linework,
      ...(linework && !linework.tooDense
        ? {
            denseInk: denseInkOf(linework),
            ...(furniture ? { furniture: furnitureMask(linework, furniture.keys) } : {}),
          }
        : {}),
      runs,
      levelOrder: (name: string) => levelOfName(list.levels, name)?.order ?? null,
      extraItems: [
        ...inspectMarkupItems(options.document, window.pageId, options.documentId),
        ...model,
        ...(options.extraItems ?? []),
      ],
      ...(options.formatLength ? { formatLength: options.formatLength } : {}),
      ...(options.roundDrawnLength ? { roundDrawnLength: options.roundDrawnLength } : {}),
      ...(options.formatArea ? { formatArea: options.formatArea } : {}),
      ...Object.fromEntries(Object.entries(refinement).filter(([, value]) => value !== undefined)),
      // Null clears an override and restores the canonical page/view scale; only the resolver decides.
      realMmPerPaperMm: typeof scale === 'object' ? (scale?.ratio ?? null) : null,
      ...(assumedMarks ? { assumedMarks } : {}),
    })
  const first = read()
  const marks = inheritedColumnMarks(first, {
    indexes: options.indexes,
    set: options.project,
    findings: options.findings,
  })
  const result = Object.keys(marks).length ? read(marks) : first
  if (scale && typeof scale !== 'string') {
    result.place.scale = scaleName(scale)
    result.scale = {
      ratio: scale.ratio,
      name: scaleName(scale),
      source: scale.source,
      ...(scale.detail ? { detail: scale.detail } : {}),
    }
    if (!scaleAgrees(scale))
      result.notices.push(
        'Scale sources disagree. Review calibration, view scale and text before using these measurements.',
      )
  } else if (typeof scale === 'string') result.notices.push(scale)
  for (const [i, read] of settled.entries())
    if (read.status === 'rejected')
      result.notices.push(
        `${['Linework', 'Text', 'Linked model'][i]} unavailable: ${read.reason instanceof Error ? read.reason.message : String(read.reason)}`,
      )
  return enrichInspection(result, {
    indexes: options.indexes,
    set: options.project,
    findings: options.findings,
    linework: options.relatedLinework,
    prepareWalls: (linework, ratio) => prepareWallPairs(linework, ratio, [], { furniture }),
    ...(options.formatLength ? { formatLength: options.formatLength } : {}),
    ...(options.roundDrawnLength ? { roundDrawnLength: options.roundDrawnLength } : {}),
    ...(options.formatArea ? { formatArea: options.formatArea } : {}),
  })
}
