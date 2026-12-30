/**
 * The drawing index's elements as quantities for the estimate (`ES-8`): the `elements` question of
 * the quantity port (`AgentQuantitySource`, `src/agent/core/quantities.ts`). Each schedule row's
 * mark (a footing of the footing schedule, a column of the column schedule) with its tags on the
 * plans, as `query_elements` lists them (`../drawing-index/elements.ts`), and its measures of one
 * element read from the row's sizes, so a takeoff pass reads them as it reads a markup's:
 *
 * - `Count`: the tags of the mark on the set's plans, else the schedule's quantity column;
 *   `Tag count` and `Schedule quantity` each on their own.
 * - Sizes in mm, and the section's `Area`, `Perimeter` and `Volume`, as the kind registry says its
 *   row values mean (`KindMeasures`, `../drawing/schedule-kinds.ts`): `Width`, `Depth`, `Height`,
 *   `Thickness` for most kinds; a footing's "W × L × D" as `Width`, `Length` and `Depth` (its depth
 *   the third side), so "Footing depth" is the footing's depth; a pile's `Diameter` and `Length`
 *   with its round section; a slab's or a wall's `Thickness`; a bar bending schedule's bar: `Bar
 *   diameter`, `Bar length`, `Total length` and `Weight (kg)`.
 * - `Segments` of a column schedule.
 *
 * Read from the stored index only, as the element tools are; PDFs not indexed are named.
 */
import type {
  AgentDrawingElement,
  AgentDrawingElements,
  AgentDrawingElementsRequest,
  AgentTakeoffMeasure,
} from '../../agent/core/quantities'
import type { AgentHostBase } from '../../agent/core/types'
import { barsKg } from '../drawing/rebar'
import { foldMark, type ScheduleRow } from '../drawing/schedule'
import { SCHEDULE_KIND_DEFS, type SideRead, scheduleKindOfElement } from '../drawing/schedule-kinds'
import { type DrawingElement, drawingElements, indexSchedules } from '../drawing-index/elements'
import { drawingsFor } from './element-tools'
import type { SetToolDeps } from './set-tools'

const length = (name: string, value: number | undefined): AgentTakeoffMeasure[] =>
  value !== undefined && Number.isFinite(value) && value > 0
    ? [{ name, quantity: 'length', value }]
    : []

const positive = (value: number | undefined | null): value is number =>
  value !== undefined && value !== null && Number.isFinite(value) && value > 0

/** The kind registry's entry for an element: its schedule's kind, else its element kind's. */
const kindDefOf = (element: DrawingElement) =>
  element.schedule?.kind
    ? SCHEDULE_KIND_DEFS[element.schedule.kind]
    : (scheduleKindOfElement(element.elementKind, element.otherKind) ?? SCHEDULE_KIND_DEFS.generic)

/** The measures of one element (see the file comment). */
export function elementMeasures(element: DrawingElement): AgentTakeoffMeasure[] {
  const row = element.schedule?.row ?? null
  const segment = element.schedule?.segments?.[0]
  const tags = element.occurrences.length
  const quantity = element.quantity
  const count = tags > 0 ? tags : (quantity ?? null)
  const out: AgentTakeoffMeasure[] = [
    { name: 'Count', quantity: 'count', value: count },
    { name: 'Tag count', quantity: 'count', value: tags },
    { name: 'Schedule quantity', quantity: 'count', value: quantity ?? null },
  ]
  // What the kind's row values mean (`KindMeasures` of the registry).
  const measures = kindDefOf(element).measures
  const read = (side: SideRead): number | undefined => {
    switch (side) {
      case 'width':
        return row?.widthMm ?? segment?.widthMm ?? undefined
      case 'depth':
        return row?.depthMm ?? segment?.depthMm ?? undefined
      case 'height':
        return row?.heightMm
      case 'thickness':
        return row?.thicknessMm
      case 'length':
        return row?.lengthMm
      case 'diameter':
        return row?.diameterMm ?? segment?.diameterMm ?? row?.widthMm
      case 'vertical':
        return row?.thicknessMm ?? row?.heightMm
      case 'depthOrWidth':
        return read('depth') ?? read('width')
    }
  }
  for (const [name, side] of measures.sides) out.push(...length(name, read(side)))
  const vertical = measures.vertical ? read(measures.vertical) : undefined
  const section = (area: number, perimeter: number) => {
    out.push({ name: 'Area', quantity: 'area', value: area })
    out.push({ name: 'Perimeter', quantity: 'length', value: perimeter })
    if (positive(vertical)) out.push({ name: 'Volume', quantity: 'volume', value: area * vertical })
  }
  if (measures.plan) {
    const [a, b] = measures.plan.map(read)
    if (positive(a) && positive(b)) section(a * b, 2 * (a + b))
  } else if (measures.round) {
    const diameter = read(measures.round)
    if (positive(diameter)) section((Math.PI * diameter ** 2) / 4, Math.PI * diameter)
  }
  if (measures.bars) out.push(...barMeasures(row))
  if (element.schedule?.segments?.length)
    out.push({ name: 'Segments', quantity: 'count', value: element.schedule.segments.length })
  return out
}

/**
 * A bar bending schedule row's bar: `Bar diameter`, `Bar length`, `Total length` of every bar and
 * `Weight (kg)` from the bar's mass per metre.
 */
function barMeasures(row: ScheduleRow | null): AgentTakeoffMeasure[] {
  const bar = row?.bars?.[0]
  if (!bar) return []
  const out = [
    ...length('Bar diameter', bar.size.diameterMm),
    ...length('Bar length', bar.lengthMm),
  ]
  if (positive(bar.lengthMm) && positive(bar.count)) {
    out.push(...length('Total length', bar.lengthMm * bar.count))
    out.push({
      name: 'Weight (kg)',
      quantity: 'number',
      value: barsKg(bar.size, bar.lengthMm, bar.count),
    })
  }
  return out
}

const kindOf = (element: DrawingElement) =>
  element.elementKind === 'other' && element.otherKind
    ? `other:${element.otherKind}`
    : element.elementKind

/** The port's answer for `element`. */
function elementOut(element: DrawingElement): AgentDrawingElement {
  const row = element.schedule?.row
  return {
    kind: kindOf(element),
    mark: element.mark,
    status: element.status,
    schedule: element.schedule
      ? {
          documentId: element.schedule.documentId,
          pageId: element.schedule.pageId,
          title: element.schedule.title,
          ...(row ? { row: row.index, values: row.values } : {}),
          ...(element.schedule.segments?.length
            ? {
                segments: element.schedule.segments.map((segment) => ({
                  fromLevel: segment.fromLevel,
                  toLevel: segment.toLevel,
                  size: segment.size,
                })),
              }
            : {}),
        }
      : null,
    occurrenceCount: element.occurrences.length,
    ...(element.quantity !== undefined ? { quantity: element.quantity } : {}),
    measures: elementMeasures(element),
  }
}

/** The `elements` question over the set tools' dependencies. */
export async function drawingElementsAnswer(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  request: AgentDrawingElementsRequest,
): Promise<AgentDrawingElements | { refusal: string }> {
  const drawings = await drawingsFor(deps, host, { setId: request.setId })
  if ('refusal' in drawings) return drawings
  if (!drawings.set)
    return {
      refusal:
        'The PDF is in no project: elements are read from a project’s drawings (add_to_project, or name setId).',
    }
  const schedules = indexSchedules(drawings.indexes, drawings.findings)
  const marks = request.marks?.length ? new Set(request.marks.map(foldMark)) : null
  const kind = request.kind?.trim().toLowerCase()
  const elements = drawingElements(drawings.indexes, drawings.findings, schedules)
    .filter((element) => !kind || kindOf(element) === kind)
    .filter((element) => !marks || marks.has(foldMark(element.mark)))
    .map(elementOut)
  return {
    setId: drawings.set.documentId,
    revisions: Object.fromEntries(
      drawings.documents.map((document) => [document.documentId, document.revisionId]),
    ),
    elements,
    notIndexed: drawings.notIndexed,
  }
}
