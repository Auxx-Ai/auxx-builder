/**
 * Add to Tool Chest: a tool from selected markups or a measurement type. The markups are saved
 * relative to the center of their bounding box with the scale they were drawn at: a measurement's
 * own scale from the file, else the scale at the center (`scaleAt`: a scale region or the page
 * scale), else a scale the tool's name states (`1/8" SCALE`, `1:50`), else none (paper).
 */
import { markupTypeById } from '../model/markup-type'
import { translation } from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import { PDF_MEASURE } from '../../config/pdf-policy'
import { createPdfGroupIndex, wholeGroupsOf } from '../commands/group-rules'
import {
  type MarkupCommandOptions,
  markupCommandId,
  markupExtent,
  transformedMarkup,
} from '../commands/markups'
import { usedMeasurementTypes } from '../commands/measurement-types'
import type { PdfDocument } from '../model/document'
import { DEFAULT_MARKUP_GROUP_NAME, type PdfMarkupGroup } from '../model/group'
import { withoutImported } from '../model/imported'
import { withoutSeamItem } from '../model/seam-item'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  type PdfMarkup,
  roundMarkupPoints,
} from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import type { PdfMeasurementType } from '../model/measurement-type'
import { scaleAt } from '../measure/scale'
import { normalizeScaleText, scalesInLine } from '../measure/scale-text'
import {
  defaultToolUse,
  measurementTypeTool,
  type PdfChestTool,
  type PdfToolScale,
  TOOL_PAGE_ID,
} from './model'

export const TOOL_CHEST_REFUSALS = Object.freeze({
  nothingSelected: 'Select markups to add to the Tool Chest.',
  onePage: 'Select markups on one page to add them as one tool.',
  zones: 'Zones belong to their document’s zone sets and cannot be added to the Tool Chest.',
})

/** The center of the markups' bounding box, page mm. */
export function markupsCenter(markups: readonly PdfMarkup[]): Point2 {
  const extents = markups.map(markupExtent)
  const minX = Math.min(...extents.map((e) => e.minX))
  const minY = Math.min(...extents.map((e) => e.minY))
  const maxX = Math.max(...extents.map((e) => e.maxX))
  const maxY = Math.max(...extents.map((e) => e.maxY))
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}

const inRange = (ratio: number) =>
  Number.isFinite(ratio) && ratio >= PDF_MEASURE.ratioRange[0] && ratio <= PDF_MEASURE.ratioRange[1]

/** A bare paper size before "scale": `1/8" SCALE`, `1-1/2" scale` (one foot to that size). */
const PAPER_SCALE = /(?<![\d./])(\d+\s*-\s*\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)\s*"\s*scale\b/i

function inches(text: string): number {
  const mixed = /^(\d+)\s*-\s*(\d+)\/(\d+)$/.exec(text)
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3])
  const fraction = /^(\d+)\/(\d+)$/.exec(text)
  if (fraction) return Number(fraction[1]) / Number(fraction[2])
  return Number(text)
}

/**
 * The drawing scale a tool's name states, real mm per paper mm, or null: a full scale as the
 * sheet's text gives it (`1/4" = 1'-0"`, `1:50`, `SCALE 1:20`, `scalesInLine`), else a paper size
 * per foot before "scale" (`1/8" SCALE` is 1/8″ = 1′-0″, ratio 96; `1/2" Scale` ratio 24).
 */
export function scaleFromToolName(name: string): number | null {
  const stated = scalesInLine(name)[0]
  if (stated) return stated.ratio
  const match = PAPER_SCALE.exec(normalizeScaleText(name))
  if (!match) return null
  const paper = inches(match[1].replace(/\s+/g, ''))
  const ratio = paper > 0 ? 12 / paper : Number.NaN
  return inRange(ratio) ? ratio : null
}

/**
 * The scale markups were drawn at: the first measurement's own scale from the file, else the scale
 * at `center` of their page, else the scale `name` states, else null.
 */
export function drawingScaleOf(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  center: Point2,
  name = '',
): PdfToolScale {
  for (const markup of markups)
    if (isMeasurementKind(markup.kind) && 'ownScale' in markup && markup.ownScale)
      return { ratio: markup.ownScale.ratio }
  const calibration = markups.length ? scaleAt(document, markups[0].pageId, center) : null
  if (calibration) return { ratio: calibration.ratio }
  const named = name ? scaleFromToolName(name) : null
  return named ? { ratio: named } : null
}

/** The markup as a tool keeps it: on the tool page, default status and layer, nothing per document. */
function toolMarkup(markup: PdfMarkup, groupId: string | undefined, now: string): PdfMarkup {
  const copy = withoutImported(structuredClone(markup))
  copy.pageId = TOOL_PAGE_ID
  copy.statusId = DEFAULT_MARKUP_STATUS_ID
  copy.layerId = DEFAULT_MARKUP_LAYER_ID
  copy.comments = []
  copy.locked = false
  copy.createdAt = now
  copy.modifiedAt = now
  delete copy.customValues
  withoutSeamItem(copy)
  if (groupId) copy.groupId = groupId
  else delete copy.groupId
  if ('ownScale' in copy) delete copy.ownScale
  // A markup type travels by name on the tool (`typeName`), never by id.
  delete copy.markupTypeId
  delete copy.ownStyle
  return copy
}

/** A name for a tool of `markups`: the one whole named group's, else the one markup's subject. */
export function suggestedToolName(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): string {
  const { groupIds, looseIds } = wholeGroupsOf(
    document.records,
    markups.map((markup) => markup.id),
    createPdfGroupIndex(document.records),
  )
  if (groupIds.length === 1 && !looseIds.length) {
    const name = document.records.groups.find((group) => group.id === groupIds[0])?.name.trim()
    if (name) return name
  }
  if (markups.length === 1) return markups[0].subject.trim() || 'Tool'
  if (groupIds.length === 1 && !looseIds.length) return DEFAULT_MARKUP_GROUP_NAME
  return `${markups.length} markups`
}

export interface CaptureOptions extends MarkupCommandOptions {
  /** The tool's name; absent: `suggestedToolName`. */
  name?: string
}

/**
 * A markups tool of `ids` (in document order), or the refusal: something selected and all on one
 * page. Groups the selection holds whole come along (nested as saved, new ids); members of a group
 * not held whole are taken ungrouped. Locked markups may be taken (tools are unlocked).
 */
export function toolFromMarkups(
  document: PdfDocument,
  ids: readonly string[],
  options: CaptureOptions = {},
): PdfChestTool | { refusal: string } {
  const wanted = new Set(ids)
  const markups = document.records.markups.filter((markup) => wanted.has(markup.id))
  if (!markups.length) return { refusal: TOOL_CHEST_REFUSALS.nothingSelected }
  if (markups.some((markup) => markup.kind === 'zone'))
    return { refusal: TOOL_CHEST_REFUSALS.zones }
  const pageId = markups[0].pageId
  if (markups.some((markup) => markup.pageId !== pageId))
    return { refusal: TOOL_CHEST_REFUSALS.onePage }
  const name = options.name?.trim() || suggestedToolName(document, markups)
  const now = options.now ?? new Date().toISOString()
  const center = markupsCenter(markups)
  const scale = drawingScaleOf(document, markups, center, name)

  const index = createPdfGroupIndex(document.records)
  const { groupIds } = wholeGroupsOf(
    document.records,
    markups.map((markup) => markup.id),
    index,
  )
  const tops = new Set(groupIds)
  const kept = document.records.groups.filter((group) =>
    index.ancestry(group.id).some((id) => tops.has(id)),
  )
  const newIds = new Map(kept.map((group) => [group.id, markupCommandId(options)]))
  const groups: PdfMarkupGroup[] = kept.map((group) => ({
    id: newIds.get(group.id) as string,
    pageId: TOOL_PAGE_ID,
    name: group.name,
    ...(group.parentGroupId && newIds.has(group.parentGroupId) && !tops.has(group.id)
      ? { parentGroupId: newIds.get(group.parentGroupId) as string }
      : {}),
    rotationDeg: group.rotationDeg,
  }))
  // One typed markup: its type by name.
  const typeName =
    markups.length === 1 && markups[0].markupTypeId
      ? markupTypeById(document.records, markups[0].markupTypeId, markups[0].kind)?.name
      : undefined
  const toOrigin = translation({ x: -center.x, y: -center.y })
  const toolMarkups = markups.map((markup) =>
    roundMarkupPoints(
      transformedMarkup(
        toolMarkup(markup, markup.groupId ? newIds.get(markup.groupId) : undefined, now),
        toOrigin,
      ),
    ),
  )
  return {
    id: markupCommandId(options),
    name,
    use: defaultToolUse({ markups: toolMarkups, groups }),
    markups: toolMarkups,
    groups,
    measurementTypes: usedMeasurementTypes(document, markups),
    scale,
    ...(typeName ? { typeName } : {}),
  }
}

/**
 * A Draw tool of a measurement type (T3): one sample measurement of the type, which carries it into
 * a document when used.
 */
export function toolFromMeasurementType(
  type: PdfMeasurementType,
  options: MarkupCommandOptions & { name?: string } = {},
): PdfChestTool {
  return measurementTypeTool(type, {
    id: markupCommandId(options),
    name: options.name?.trim() || type.name,
    markupId: markupCommandId(options),
    now: options.now ?? new Date().toISOString(),
  })
}
