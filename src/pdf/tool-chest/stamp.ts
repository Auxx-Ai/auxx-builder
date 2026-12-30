/**
 * Stamping a Tool Chest tool (brief decision 9): the tool's markups are added as new markups
 * centered on a point of a page, in one undo step, with their groups and the measurement types they
 * use. A scaled tool (drawn at a scale) stamped on a calibrated place is scaled by source ratio ÷
 * target ratio so it keeps its real size; on an uncalibrated place, or for a paper tool, it keeps
 * its paper size (and an uncalibrated place says so). Line widths and font sizes are never scaled
 * (as Scale, `RE`). Stamped markups are new annotations: never `imported`.
 */
import { rotationAbout, scaleAbout, translation } from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  addMarkupCopiesMutation,
  copiedMarkup,
  type MarkupCommandOptions,
  markupCommandId,
  refuse,
  transformedMarkup,
} from '../commands/markups'
import { adoptMeasurementTypes } from '../commands/measurement-types'
import type { PdfDocument } from '../model/document'
import { withoutImported } from '../model/imported'
import { DEFAULT_MARKUP_LAYER_ID, DEFAULT_MARKUP_STATUS_ID, type PdfMarkup } from '../model/markup'
import { pdfScaleLabel } from '../measure/format'
import { scaleAt } from '../measure/scale'
import type { PdfMeasurementType } from '../model/measurement-type'
import type { PdfChestTool, PdfMarkupsTool, PdfToolScale } from './model'

/**
 * Where a tool is stamped: a page and the point its center lands on, page mm, and the turn it is
 * placed with (degrees counterclockwise about that point; absent: 0).
 */
export interface PdfToolStampTarget {
  pageId: string
  point: Point2
  rotationDeg?: number
}

export const TOOL_STAMP_MESSAGES = Object.freeze({
  noPage: 'Click on a page.',
  uncalibrated: 'This place has no scale: the tool is placed at its paper size.',
})

/** A scale's label for the panel and the action bar (imperial preset, else metric, else `1:n`). */
export function toolScaleLabel(scale: PdfToolScale): string {
  if (!scale) return 'Paper size'
  const imperial = pdfScaleLabel(scale.ratio, 'imperial')
  return imperial.includes('=') ? imperial : pdfScaleLabel(scale.ratio, 'metric')
}

/**
 * The scale chip of a tool tile: the short form of `toolScaleLabel` as the pages' chip writes it
 * ("1/4″" for 1/4″ = 1′-0″, "1:50"), or null for a paper-size tool (no chip).
 */
export function toolScaleShortLabel(scale: PdfToolScale): string | null {
  if (!scale) return null
  const full = toolScaleLabel(scale)
  return full.endsWith(' = 1′-0″') ? full.slice(0, -' = 1′-0″'.length) : full
}

/** What a tool tile shows over its picture. */
export interface PdfToolBadges {
  /** The scale chip (`toolScaleShortLabel`), or null. */
  scale: string | null
  /** The full scale for the tooltip (`toolScaleLabel`). */
  scaleTitle: string
  /** The markup count for a tool of several markups or a group (the group marker), else null. */
  count: number | null
  /** The Draw or Place badge. */
  use: PdfChestTool['use']
}

export function toolBadges(tool: PdfChestTool): PdfToolBadges {
  const several = tool.markups.length > 1 || tool.groups.length > 0
  return {
    scale: toolScaleShortLabel(tool.scale),
    scaleTitle: toolScaleLabel(tool.scale),
    count: several ? tool.markups.length : null,
    use: tool.use,
  }
}

export interface PdfToolStampScale {
  /** The factor the tool's page geometry is scaled by (1: paper size). */
  factor: number
  /** Said in the action bar after the stamp (an uncalibrated place), or null. */
  note: string | null
}

/** How a tool stamps at `target`: source ratio ÷ the ratio of the scale there, else paper size. */
export function toolStampScale(
  document: PdfDocument,
  tool: Pick<PdfMarkupsTool, 'scale'>,
  target: PdfToolStampTarget,
): PdfToolStampScale {
  if (!tool.scale) return { factor: 1, note: null }
  const there = scaleAt(document, target.pageId, target.point)
  if (!there) return { factor: 1, note: TOOL_STAMP_MESSAGES.uncalibrated }
  return { factor: tool.scale.ratio / there.ratio, note: null }
}

export interface ToolStampOptions extends MarkupCommandOptions {
  /** The author of the stamped markups; absent: the tool's markups keep theirs. */
  author?: string
}

/**
 * The markups stamping `tool` at `target` adds (not yet added, groups not yet given): new ids and
 * times, unlocked, on the target page, scaled (`toolStampScale`) and moved onto the point. Statuses
 * and layers the document lacks fall back to the defaults. Null when the page is unknown.
 */
export function stampedToolMarkups(
  document: PdfDocument,
  tool: PdfMarkupsTool,
  target: PdfToolStampTarget,
  options: ToolStampOptions = {},
): PdfMarkup[] | null {
  if (!document.pages.some((page) => page.id === target.pageId)) return null
  const { factor } = toolStampScale(document, tool, target)
  const move = translation(target.point)
  const grow = Math.abs(factor - 1) > 1e-12 ? scaleAbout(target.point, factor) : null
  const turnDeg = target.rotationDeg ?? 0
  const turn =
    Math.abs(turnDeg) > 1e-9 ? rotationAbout(target.point, (turnDeg * Math.PI) / 180) : null
  const statuses = new Set(document.markupStatuses.map((status) => status.id))
  const layers = new Set(document.layers.map((layer) => layer.id))
  return tool.markups.map((markup) => {
    let copy = withoutImported(copiedMarkup(markup, { ...options, pageId: target.pageId }))
    copy = transformedMarkup(copy, move)
    if (grow) copy = transformedMarkup(copy, grow)
    if (turn) copy = transformedMarkup(copy, turn)
    if (options.author !== undefined) copy.author = options.author
    if (!statuses.has(copy.statusId)) copy.statusId = DEFAULT_MARKUP_STATUS_ID
    if (!layers.has(copy.layerId)) copy.layerId = DEFAULT_MARKUP_LAYER_ID
    return copy
  })
}

/**
 * Stamps `tool` at `target` in one step: the markups (`stampedToolMarkups`), the tool's groups as
 * new groups, and the measurement types they use (the target's type of the same kind and name
 * wins, as a paste). `onStamped` gets the new markup ids and the note to show.
 */
export function stampToolMutation(
  tool: PdfMarkupsTool,
  target: PdfToolStampTarget,
  options: ToolStampOptions & { onStamped?: (ids: string[], note: string | null) => void } = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const copies = stampedToolMarkups(candidate, tool, target, options)
    if (!copies) refuse(TOOL_STAMP_MESSAGES.noPage)
    const { note } = toolStampScale(candidate, tool, target)
    adoptMeasurementTypes(candidate, copies, tool.measurementTypes)
    const turnDeg = target.rotationDeg ?? 0
    const sourceGroups = turnDeg
      ? tool.groups.map((group) => ({
          ...group,
          rotationDeg: (((group.rotationDeg + turnDeg) % 360) + 360) % 360,
        }))
      : tool.groups
    addMarkupCopiesMutation(tool.markups, copies, { ...options, sourceGroups })(candidate, base)
    options.onStamped?.(
      copies.map((copy) => copy.id),
      note,
    )
  }
}

/**
 * The document's type a tool's measurement type stands for: the same id and kind, else the same
 * kind and name (case-insensitive), else null (`adoptMeasurementTypeMutation` adds it).
 */
export function documentMeasurementType(
  document: Pick<PdfDocument, 'records'>,
  type: Pick<PdfMeasurementType, 'id' | 'kind' | 'name'>,
): string | null {
  const types = document.records.measurementTypes
  const lower = type.name.trim().toLowerCase()
  return (
    types.find((t) => t.id === type.id && t.kind === type.kind)?.id ??
    types.find((t) => t.kind === type.kind && t.name.trim().toLowerCase() === lower)?.id ??
    null
  )
}

/**
 * Adds a tool's measurement type to the document (a new id when its id is taken); `onType` gets
 * the id a Draw run uses. A type the document has already (`documentMeasurementType`) is not added.
 */
export function adoptMeasurementTypeMutation(
  type: PdfMeasurementType,
  options: MarkupCommandOptions & { onType?: (typeId: string) => void } = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const known = documentMeasurementType(candidate, type)
    if (known) {
      options.onType?.(known)
      return
    }
    const copy = structuredClone(type)
    if (candidate.records.measurementTypes.some((t) => t.id === copy.id))
      copy.id = markupCommandId(options)
    candidate.records.measurementTypes.push(copy)
    options.onType?.(copy.id)
  }
}
