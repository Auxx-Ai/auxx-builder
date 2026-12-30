/**
 * Apply tool style to selection (item views IV-3): the selected markups take the style of a tool's
 * markup when they are of its kind or of its shape family on the Convert rules: **open paths**
 * (line, arrow, polyline, length, polylength) and **closed shapes** (rectangle, ellipse, polygon,
 * cloud, area, perimeter). Every other kind takes the style of a tool of its own kind only. A
 * measurement takes the style as its own values (overrides of its type; measurements have no font);
 * geometry, subject and type stay. Locked markups are skipped and counted, as Convert does. One
 * undo step. Pure.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  type MarkupCommandOptions,
  type PdfMarkupStylePatch,
  refuse,
  updateMarkupsMutation,
} from '../commands/markups'
import { setMeasurementOverridesMutation } from '../commands/measurement-types'
import { closedOutline, openPathVertices } from '../edit/convert'
import { MEASUREMENT_STYLE_FIELDS } from '../measure/chain'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMarkupStyle } from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import type { PdfChestTool } from './model'

export const APPLY_TOOL_STYLE_MESSAGES = Object.freeze({
  nothingSelected: 'Select markups to restyle.',
  severalMarkups: 'Only a tool of one markup can lend its style.',
  noMatch: 'None of the selected markups is of the tool’s kind or shape family.',
  allLocked: 'The selected markups are locked.',
})

/** The family a markup's style goes across (Convert's D1), or its own kind. */
export function styleFamilyOf(markup: PdfMarkup): string {
  if (openPathVertices(markup)) return 'open-path'
  if (closedOutline(markup)) return 'closed-shape'
  return markup.kind
}

/** Whether `target` takes the style of the tool markup `source`. */
export const takesToolStyle = (source: PdfMarkup, target: PdfMarkup): boolean =>
  source.kind === target.kind || styleFamilyOf(source) === styleFamilyOf(target)

export interface ApplyToolStylePlan {
  /** The markups restyled. */
  ids: string[]
  /** Selected markups of another family. */
  otherFamily: number
  /** Selected markups skipped because they are locked. */
  locked: number
}

/** Which of `selected` take the tool's style, or the refusal. */
export function applyToolStylePlan(
  tool: PdfChestTool,
  selected: readonly PdfMarkup[],
): ApplyToolStylePlan | { refusal: string } {
  if (!selected.length) return { refusal: APPLY_TOOL_STYLE_MESSAGES.nothingSelected }
  if (tool.markups.length !== 1) return { refusal: APPLY_TOOL_STYLE_MESSAGES.severalMarkups }
  const source = tool.markups[0]
  const matching = selected.filter((markup) => takesToolStyle(source, markup))
  if (!matching.length) return { refusal: APPLY_TOOL_STYLE_MESSAGES.noMatch }
  const unlocked = matching.filter((markup) => !markup.locked)
  if (!unlocked.length) return { refusal: APPLY_TOOL_STYLE_MESSAGES.allLocked }
  return {
    ids: unlocked.map((markup) => markup.id),
    otherFamily: selected.length - matching.length,
    locked: matching.length - unlocked.length,
  }
}

// A tool without a fill pattern clears the measurement's (null: none over its type's; schema 45).
const measurementStyle = (style: PdfMarkupStyle) =>
  Object.fromEntries(
    MEASUREMENT_STYLE_FIELDS.map((key) => [
      key,
      key === 'fillPattern' ? (style.fillPattern ?? null) : style[key],
    ]),
  )

/**
 * Restyles the markups `ids` (from `applyToolStylePlan`) with the tool's markup style, in one step:
 * plain markups through the Inspector's edit (`updateMarkupsMutation`, the font on text kinds),
 * measurements through their own values (`setMeasurementOverridesMutation`).
 */
export function applyToolStyleMutation(
  tool: PdfChestTool,
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const source = tool.markups[0]
    if (!source) refuse(APPLY_TOOL_STYLE_MESSAGES.severalMarkups)
    const wanted = new Set(ids)
    const markups = candidate.records.markups.filter((markup) => wanted.has(markup.id))
    const measurements = markups.filter((markup) => isMeasurementKind(markup.kind))
    const plain = markups.filter((markup) => !isMeasurementKind(markup.kind))
    if (plain.length) {
      const { font, fillPattern, ...rest } = structuredClone(source.style)
      // A tool without a fill pattern removes the markups', as for measurements.
      const patch: PdfMarkupStylePatch = {
        ...rest,
        fillPattern: fillPattern ?? null,
        ...(font ? { font } : {}),
      }
      updateMarkupsMutation(
        plain.map((markup) => markup.id),
        { style: patch },
        options,
      )(candidate, base)
    }
    if (measurements.length)
      setMeasurementOverridesMutation(
        measurements.map((markup) => markup.id),
        { style: measurementStyle(source.style) },
        options,
      )(candidate, base)
  }
}
