/**
 * The PDF selection bar's model: what the action bar shows for the selected markups while no tool,
 * modify tool or format painter runs. As the design builder's selection bars
 * (`src/app/selection-bars.ts`): a title, commands in the context row and fields in the options
 * row, no prompt and no Cancel or Accept; Delete is never a command.
 *
 * Commands are PDF action ids (`src/pdf/app/actions.ts`), so the bar, the menu and the chords run
 * the same code. Fields are bar fields (`PdfToolStatusField`); a change is written by
 * `pdfSelectionBarWrite` through the same mutations as the Inspector.
 *
 * - One group: its Name with Edit group, Ungroup and Add to Tool Chest.
 * - One markup: its subject as the title, Create similar, Match properties from this (every kind
 *   but a link) and Add to Tool Chest, with Edit text first for a text box, callout or note, Edit
 *   sketch for a measurement.
 * - One link: where it goes as the prompt, Edit link… and Match properties as its commands and its
 *   Shape as the field; links alone (or the Links category) show Shape and their look (Appearance,
 *   the Line row or Fill and Opacity it draws with, Hover), written over every selected link.
 * - Several groups or markups: Group, and Ungroup when one is grouped.
 *
 * Every markup or group selection ends its commands with Arrange, the dropdown of the draw order
 * actions, and then Convert where the selection can become another kind; the app supplies the items
 * of both.
 *
 * One or several markups that are not a single group show the fields of the tools that draw them
 * (S3: a text markup's Markup buttons, the Line row, Fill, Opacity, the line ends and the text
 * style row), each over the markups it applies to and Mixed where they differ, as the Inspector's
 * rows (`markupFieldStates`); the text style row of typed markups carries the Inspector's override
 * mark, whose reset is Reset to type (`MARKUP_TYPE_RESET_FIELD`). Measurements show their Type,
 * their Label prefix and their Line row, Fill and Opacity (`measurementFieldStates`): a change is
 * an own value over the type, and Reset to type is offered while one has own values. A selection
 * with a locked markup shows its fields disabled and Unlock alone.
 *
 * A selection of several categories (lines and shapes, a measurement and a note) shows the
 * category filter, as the builder's: Common holds the Line row's parts, Fill and Opacity that
 * every category has; a category holds its own fields, written to its markups alone. Group and
 * Ungroup stay whatever the category.
 *
 * Inside Edit group (`editGroupId`) the bar is that of the selected members, a group nested in the
 * edited one being one item; the app shows it in the Edit group bar, which keeps Finish.
 *
 * The `text` kind shows while the Select text tool runs, whatever markups are selected: with no
 * text selected the tool's name and its prompt; with text selected "Text · n characters", Copy, the
 * text markups, Search, Note and Callout as commands, and the Color and Opacity of the text markup
 * style the markup commands use (`pdfTextSelectionBarStyle` reads a change back).
 */
import { setMarkupsLabelFontMutation, setMarkupsLabelMutation } from '../commands/label'
import {
  labelLeaderState,
  labelRotationState,
  setLabelLeaderMutation,
  setLabelRotationMutation,
} from '../commands/label-position'
import {
  LABEL_NONE_VALUE,
  LABEL_LEADER_BAR_FIELD,
  LABEL_ROTATION_BAR_FIELD,
  LABEL_TEXT_BAR_FIELD,
  labelFontBarPatch,
  labelFontFieldStates,
  labelStatusField,
} from '../markup-types/label-font-fields'
import { labelFieldResult, labelFieldState } from '../measure/label-preview'
import { takesLabelFont } from '../model/label-font'
import {
  freeMarkupTypeName,
  makeMarkupTypeFromSelectionMutation,
  otherMarkupTypeFollowers,
  resetMarkupsToTypeMutation,
  setMarkupsTypeMutation,
  updateMarkupTypeFromSelectionMutation,
} from '../commands/markup-types'
import { markupTypeFieldStates } from '../markup-types/fields'
import {
  MARKUP_TYPE_FIELD,
  markupTypeOfFieldValue,
  markupTypeStatusField,
} from '../markup-types/tool-type'
import type { HistoryMutation } from '../../shell/history/document-history'
import { markupToolActionId } from './command-key'
import type { StatusFieldData } from '../../shell/ui/tool-status-bar'
import {
  createPdfGroupIndex,
  type GroupRecords,
  pdfGroupIndex,
  wholeGroupsOf,
} from '../commands/group-rules'
import { renameGroupMutation } from '../commands/groups'
import {
  isFreehandMarkup,
  setStrokeSmoothingMutation,
  strokeSmoothingState,
} from '../commands/stroke-smoothing'
import { FREEHAND_SMOOTHING_FIELD, strokeSmoothingStatusField } from '../tools/shapes/freehand'
import { updateMarkupsMutation } from '../commands/markups'
import {
  makeMeasurementTypeFromSelectionMutation,
  otherMeasurementTypeFollowers,
  resetMeasurementsToTypeMutation,
  setMeasurementOverridesMutation,
  setMeasurementsJustificationMutation,
  setMeasurementsTypeMutation,
  updateMeasurementTypeFromSelectionMutation,
} from '../commands/measurement-types'
import { BAND_JUSTIFICATION_LABELS } from '../measure/label-options'
import { measurementTypeOf, PDF_BAND_JUSTIFICATIONS } from '../model/measurement-type'
import {
  lineWidthPt,
  fieldState,
  markupFieldStates,
  markupTakesFrame,
  opacityPercent,
  type PdfFieldState,
  selectedMarkups,
  TEXT_MARKUP_VARIANT_LABELS,
} from '../inspector/markup-fields'
import { splitMeasurementWrite } from '../inspector/measurement-write'
import { markupFieldPatch, oneOf, VARIANT_FIELD } from './bar-field-patch'
import type { PdfEdgeRef } from '../model/edge-tags'
import {
  fieldBarStatusFields,
  fieldBarWrite,
  MEASUREMENT_FIELD_ROW_PREFIX,
  MEASUREMENT_FIELDS_FIELD,
  type PdfFieldBarDrill,
} from './field-bar'
import {
  measurementFieldStates,
  measurementIds,
  measurementLabelLookPatch,
  type PdfMeasurementFieldStates,
} from '../inspector/measurement-fields'
import { PDF_LABEL_LEADERS, type PdfLabelLeader, takesLabel } from '../model/label-text'
import type { PdfDocument } from '../model/document'
import { guideLinesOf } from '../model/guide-line'
import { DEFAULT_MARKUP_GROUP_NAME, groupWithDescendants } from '../model/group'
import {
  markupDefaultSubject,
  PDF_TEXT_MARKUP_VARIANTS,
  type PdfMarkup,
  type PdfMarkupFont,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  type PdfMeasurementMarkup,
  type PdfPlainMarkupKind,
  type PdfTextMarkupVariant,
} from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import {
  markupTypeById,
  type PdfMarkupTypeField,
  TYPED_MARKUP_KIND_LABELS,
} from '../model/markup-type'
import type { SelectionTreeItem } from '../../ui/selection-tree/types'
import { convertTargets } from '../edit/convert'
import { hasNodes } from '../edit/nodes'
import { pdfCombineOffered } from './combine'
import { isTakeoffKind } from '../model/takeoff'
import type { PdfLinePattern } from '../../model/sketch'
import {
  applyStyleField,
  barOpacityPart,
  FILL_OPACITY_FIELD,
  fillPatternStatusField,
  fillStatusField,
  END_SIZE_AUTO,
  LINE_END_FIELD,
  LINE_END_SIZE_FIELD,
  LINE_OPACITY_FIELD,
  LINE_START_FIELD,
  LINE_START_SIZE_FIELD,
  lineEndStatusField,
  opacityStatusField,
  type PdfBarOverride,
  type PdfBarValue,
  type PdfToolStatusField,
  selectField,
  styleStatusFields,
} from '../tools/common'
import { stampTakesColors, stampVectorArt } from '../model/stamp'
import type { PdfFillPatternFieldState } from '../model/fill-pattern-edit'
import { setLinksShapeMutation } from '../links/commands'
import { describeLinkAction } from '../links/targets'
import { PDF_LINK_SHAPES, type PdfLinkShape } from '../model/link'
import { LINK_SHAPE_FIELD } from '../tools/link'
import {
  LINK_APPEARANCE_FIELD,
  LINK_HOVER_FIELD,
  linkLookStatusFields,
} from '../tools/link/look-fields'
import { setLinksAppearanceMutation, setLinksHoverMutation } from '../commands/link-look'
import { linkLookFieldStates } from '../inspector/link-fields'
import { PDF_LINK_APPEARANCES, PDF_LINK_HOVERS } from '../model/link'
import { hasNote } from '../commands/note-edits'
import { notePopupColorOf } from '../model/note'
import { noteIconStatusField, notePopupColorStatusField } from '../tools/note-bar-fields'
import {
  ZONE_COLOR_FIELD,
  ZONE_TINT_FIELD,
  zoneCategoryStatusFieldOf,
  zoneFieldStates,
  zoneFieldWrite,
} from '../inspector/zone-fields'
import { zoneDrawColor } from '../takeoff/zones'
import { selectStringIds, wholeLengthString } from '../commands/dimension-strings'
import { lengthContinueEnds } from '../tools/measure/dimension/geometry'

/** The PDF actions a selection bar offers (ids of `PDF_ACTION_DEFINITIONS`). */
export type PdfSelectionBarCommand =
  | 'edit-group'
  | 'group'
  | 'ungroup'
  | 'add-to-tool-chest'
  | 'unlock-markups'
  | 'create-similar'
  | 'continue-count'
  /** A Linear dimension's string. */
  | 'dimension-continue-start'
  | 'dimension-continue-end'
  | 'dimension-split'
  /**
   * Not a button: where Split would be with a whole string selected, the hint that Tab picks one
   * segment (`PDF_DIMENSION_SEGMENT_HINT`).
   */
  | 'dimension-segment-hint'
  | 'dimension-select-string'
  /** Shown for selected Lengths; disabled with its reason unless exactly two meet (as the builder). */
  | 'dimension-merge'
  /** Reset values in a count's item mode. */
  | 'reset-item-values'
  /** Item mode's Split and Move to condition. */
  | 'split-count-items'
  | 'move-count-items'
  /** Two or more counts selected; a refused Join shows why. */
  | 'join-counts'
  /** Join (`JN`) with two or more Linears selected; a refused Join shows why. */
  | 'join'
  | 'edit-sketch'
  /**
   * Not a plain button: the split Simplify *n* ▾ after Edit sketch, for the node kinds and a
   * multi-selection holding any.
   */
  | 'simplify'
  | 'edit-text'
  /** Text boxes and callouts. */
  | 'add-leader'
  | 'match-properties'
  | 'reset-measurements-to-type'
  /** A moved label back at its default place. */
  | 'reset-label-position'
  | 'edit-link'
  /** Placed images. */
  | 'image-crop'
  | 'image-replace'
  | 'image-flip-horizontal'
  | 'image-flip-vertical'
  /** Colors… on snapshots. */
  | 'snapshot-colors'
  /** Guide lines: Flip orientation, Copy to pages, Lock. */
  | 'flip-guide-lines'
  | 'copy-guide-lines-to-pages'
  | 'lock-markups'
  /** Not an action: the Arrange dropdown of the four draw order actions. */
  | 'arrange'
  /** Not an action: the Convert dropdown of Convert to and Duplicate as. */
  | 'convert'
  /**
   * Not an action: the Merge button with its ▾ of keepers, Subtract and Intersect; two or more
   * combinable markups on one page.
   */
  | 'combine'
  | PdfTextSelectionBarCommand

/** The categories of the filter, in the order of the plan's table; Common is every category. */
export const PDF_BAR_CATEGORIES = [
  'lines',
  'shapes',
  'freehand',
  'text',
  'text-markups',
  'measurements',
  'pictures',
  'notes',
  'links',
  'zones',
] as const
export type PdfBarKindCategory = (typeof PDF_BAR_CATEGORIES)[number]
export type PdfBarCategory = 'common' | PdfBarKindCategory

/** One entry of the category filter: "Common (3)", "Lines (2)". */
export interface PdfBarCategoryEntry {
  value: PdfBarCategory
  label: string
  count: number
  /** The category's markups, for the filter's expandable rows (SP1); absent for Common. */
  items?: readonly SelectionTreeItem[]
}

/** The commands on a text selection, PDF action ids as the others. */
export type PdfTextSelectionBarCommand =
  | 'copy-text'
  | 'text-selection-highlight'
  | 'text-selection-underline'
  | 'text-selection-strikeout'
  | 'search-text'
  | 'text-selection-note'
  | 'text-selection-callout'
  | 'text-selection-replace'

/**
 * The text bar's commands in order: Copy, the text markups, then Search, Note and Callout, then
 * Replace text. PTS-3 adds Link.
 */
export const TEXT_SELECTION_BAR_COMMANDS: readonly PdfTextSelectionBarCommand[] = [
  'copy-text',
  'text-selection-highlight',
  'text-selection-underline',
  'text-selection-strikeout',
  'search-text',
  'text-selection-note',
  'text-selection-callout',
  'text-selection-replace',
]

/** What the Select text tool gives the bar while it runs. */
export interface PdfTextSelectionBarInput {
  /** Characters the selection covers (`textSelectionCharCount`); 0: nothing selected. */
  charCount: number
  /** The text markup style the commands use (the text markup tool's last one). */
  style: PdfMarkupStyle
  /** The tool's message (a page still loading or without text), shown instead of the prompt. */
  message?: string | null
}

export const SELECT_TEXT_BAR_TITLE = 'Select text'
export const SELECT_TEXT_BAR_PROMPT = 'Drag over text to select. Alt-drag selects a rectangle.'

export interface PdfSelectionBar {
  title: string
  /** The action of the tool that draws this one markup: its keys show after the title. */
  toolAction?: string
  /**
   * The widest title the bar may show while it stays up: the title is held at its width, so a
   * count in it does not move what follows as it changes (the text bar's characters).
   */
  titleReserve?: string
  /** The text bar with nothing selected: what to do, where a selection's bar has commands. */
  prompt?: string
  /** Replaces the prompt while shown. */
  error?: string
  commands: readonly PdfSelectionBarCommand[]
  fields: readonly PdfToolStatusField[]
  /** A selection of several categories: the filter, before the fields of its category. */
  filter?: { entries: readonly PdfBarCategoryEntry[]; value: PdfBarCategory }
}

/** What the bar depends on beside the selection. */
export interface PdfSelectionBarContext {
  /** The group open in Edit group, if any: the selection is of its members. */
  editGroupId?: string | null
  /** The filter's category (Common when absent or not in the selection). */
  category?: PdfBarCategory
  /** The Select text tool runs: the bar is the text bar, whatever is selected or edited. */
  text?: PdfTextSelectionBarInput | null
  /**
   * The edges picked on the one selected markup: the bar is drilled into them, its Fields chip and
   * rows edit the edges.
   */
  edges?: readonly PdfEdgeRef[]
  /** The selected count is open in item mode. */
  countItems?: boolean
  /**
   * In item mode, the picked items (point indexes): the bar is drilled into them ("Columns 600×600
   * › Item 3 of 12"), its Fields chip and rows edit the items.
   */
  countItemPicks?: readonly number[]
}

/** Where the bar is drilled in: the picked count items (in item mode), the picked edges. */
const drillOf = (context: PdfSelectionBarContext): PdfFieldBarDrill => ({
  ...(context.countItems && context.countItemPicks?.length
    ? { countItemPicks: context.countItemPicks }
    : {}),
  ...(context.edges?.length ? { edges: context.edges } : {}),
})

/** The field name of a group's Name (`pdfSelectionBarWrite`). */
export const GROUP_NAME_FIELD = 'group.name'

/** The field names of a line's Start and End (the tools' too) and a text markup's variant. */
export {
  END_SIZE_AUTO,
  LINE_END_FIELD,
  LINE_END_SIZE_FIELD,
  LINE_START_FIELD,
  LINE_START_SIZE_FIELD,
  VARIANT_FIELD,
}

/** The field names of a measurement's Type and Label prefix. */
export const MEASUREMENT_TYPE_FIELD = 'measurement.typeId'

/**
 * The values a Type field emits for its own values' actions: Update type to match, Save as new type
 * and Reset to type, beside a type id.
 */
export const TYPE_UPDATE_VALUE = '__type-update'
export const TYPE_SAVE_NEW_VALUE = '__type-save-new'
export const TYPE_RESET_VALUE = '__type-reset'

/**
 * The own values of a selection on its Type field's `data` (the picker's badge and its section):
 * how many values it sets itself and how many other items follow the type.
 */
export function typeOverridesData(count: number, others: number): StatusFieldData {
  return { 'data-own-count': String(count), 'data-own-others': String(others) }
}
/** The field names of the bar's Fields chip and number rows. */
export { MEASUREMENT_FIELD_ROW_PREFIX, MEASUREMENT_FIELDS_FIELD }
/** The field name of a Linear band's Justification. */
export const MEASUREMENT_JUSTIFICATION_FIELD = 'measurement.justification'
/**
 * The field name of a bar field's Reset to type (`PdfBarOverride`): the value names the chain
 * fields reset, comma-separated (`font`).
 */
export const MARKUP_TYPE_RESET_FIELD = 'markupType.reset'

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Kinds drawn from a picture: no line color. */
const PICTURE_KINDS: ReadonlySet<PdfMarkupKind> = new Set(['stamp', 'image'])

const KIND_CATEGORY: Readonly<Record<PdfPlainMarkupKind, PdfBarKindCategory>> = {
  line: 'lines',
  arrow: 'lines',
  polyline: 'lines',
  polygon: 'shapes',
  rectangle: 'shapes',
  ellipse: 'shapes',
  cloud: 'shapes',
  pen: 'freehand',
  highlighter: 'freehand',
  'text-box': 'text',
  callout: 'text',
  'text-markup': 'text-markups',
  stamp: 'pictures',
  image: 'pictures',
  note: 'notes',
  // Links (P5-d): their own category, with Edit link and no fields (a link has no style).
  link: 'links',
  // Zones: Category and Color.
  zone: 'zones',
}
const CATEGORY_LABELS: Readonly<Record<PdfBarKindCategory, string>> = {
  lines: 'Lines',
  shapes: 'Shapes',
  freehand: 'Pen strokes',
  text: 'Text',
  'text-markups': 'Text markups',
  measurements: 'Measurements',
  pictures: 'Stamps and images',
  notes: 'Notes',
  links: 'Links',
  zones: 'Zones',
}

const categoryOf = (markup: PdfMarkup): PdfBarKindCategory =>
  isMeasurementKind(markup.kind) ? 'measurements' : KIND_CATEGORY[markup.kind as PdfPlainMarkupKind]

/**
 * A markup's row in a selection tree: its subject (its kind's name when emptied), under its type's
 * name when it follows one (a measurement always does; a typed plain markup by `markupTypeId`).
 */
export function pdfMarkupTreeItem(document: PdfDocument, markup: PdfMarkup): SelectionTreeItem {
  const label = markup.subject.trim() || markupDefaultSubject(markup)
  const group = isMeasurementKind(markup.kind)
    ? measurementTypeOf(document, markup as PdfMeasurementMarkup).name
    : markupTypeById(document.records, markup.markupTypeId, markup.kind)?.name
  return group ? { id: markup.id, label, group } : { id: markup.id, label }
}

/** One row of the status bar's selection menu. */
export interface PdfSelectionTreeRow extends SelectionTreeItem {
  /** The kind it is listed under: its bar category's label ("Lines"), or "Guide lines". */
  kind: string
}

const GUIDE_LINES_KIND = 'Guide lines'
const OTHER_KIND = 'Other'

/**
 * The rows of the status bar's selection menu for `ids`: the markups under their bar categories in
 * the filter's order (a whole group's markups under their own kinds), then guide lines, then any
 * id the document no longer holds, so the rows always count the selection.
 */
export function pdfSelectionTreeRows(
  document: PdfDocument,
  ids: readonly string[],
): PdfSelectionTreeRow[] {
  const markups = selectedMarkups(document, ids)
  const rows: PdfSelectionTreeRow[] = []
  for (const [category, group] of markupsByCategory(markups))
    for (const markup of group)
      rows.push({ ...pdfMarkupTreeItem(document, markup), kind: CATEGORY_LABELS[category] })
  const listed = new Set(rows.map((row) => row.id))
  const wanted = new Set(ids)
  for (const line of guideLinesOf(document))
    if (wanted.has(line.id) && !listed.has(line.id)) {
      rows.push({ id: line.id, label: 'Guide line', kind: GUIDE_LINES_KIND })
      listed.add(line.id)
    }
  for (const id of wanted) if (!listed.has(id)) rows.push({ id, label: 'Item', kind: OTHER_KIND })
  return rows
}

/** The markups per category, categories in the filter's order. */
function markupsByCategory(markups: readonly PdfMarkup[]): Map<PdfBarKindCategory, PdfMarkup[]> {
  const groups = new Map<PdfBarKindCategory, PdfMarkup[]>()
  for (const category of PDF_BAR_CATEGORIES) {
    const group = markups.filter((markup) => categoryOf(markup) === category)
    if (group.length) groups.set(category, group)
  }
  return groups
}

const mapped = <V, W>(state: PdfFieldState<V>, map: (value: V) => W): PdfFieldState<W> =>
  state.mixed || state.value === undefined
    ? { value: undefined, mixed: state.mixed }
    : { value: map(state.value), mixed: false }

/** A state without what a chain state adds (its field and override mark). */
const plain = <V>(state: PdfFieldState<V>): PdfBarValue<V> => ({
  value: state.value,
  mixed: state.mixed,
})

const labelled = <V extends string>(values: readonly V[], labels: Readonly<Record<V, string>>) =>
  values.map((value) => ({ value, label: labels[value] }))

/** The Line row's parts, Fill and Opacity of some markups; a part they do not have is null. */
interface BarStyle {
  widthPt: PdfBarValue<number> | null
  pattern: PdfBarValue<PdfLinePattern> | null
  color: PdfBarValue<string | null> | null
  /** The line color may be None (kinds with an area). */
  allowNone: boolean
  fill: PdfBarValue<string | null> | null
  /** The closed shapes' fill pattern. */
  fillPattern: PdfFillPatternFieldState | null
  /** A whole percentage: Mixed where line and fill differ too (`barOpacity`). */
  opacity: PdfBarValue<number>
  /** Each color's own opacity, a whole percentage; the fill's null without a fill. */
  lineOpacity: PdfBarValue<number>
  fillOpacity: PdfBarValue<number> | null
}

/** The style of `markups` (none a measurement), as the Inspector's Appearance section reads it. */
function markupStyle(markups: readonly PdfMarkup[]): BarStyle | null {
  const states = markupFieldStates(markups)
  if (!states) return null
  return {
    widthPt: states.lineWidthMm && mapped(states.lineWidthMm, lineWidthPt),
    pattern: states.linePattern,
    // A signature of vector art is drawn in its stroke color, so its Color shows; a snapshot's is
    // its border's.
    color: markups.some(
      (markup) =>
        !PICTURE_KINDS.has(markup.kind) ||
        markupTakesFrame(markup) ||
        (markup.kind === 'stamp' && !!stampVectorArt(markup.geometry.source)),
    )
      ? states.strokeColor
      : null,
    allowNone: states.strokeMayBeNone,
    fill: states.fillColor,
    fillPattern: states.fillPattern,
    opacity: barOpacity(states.opacity, states.fillOpacity),
    lineOpacity: mapped(states.opacity, opacityPercent),
    fillOpacity: states.fillOpacity && mapped(states.fillOpacity, opacityPercent),
  }
}

/** The style in force of measurements, as the Inspector's Measurement section reads it. */
const measurementStyle = (measured: PdfMeasurementFieldStates): BarStyle => ({
  widthPt: mapped(measured.lineWidthMm, lineWidthPt),
  pattern: plain(measured.linePattern),
  color: plain(measured.strokeColor),
  allowNone: false,
  fill: measured.fillColor && plain(measured.fillColor),
  fillPattern: measured.fillPattern?.state ?? null,
  opacity: barOpacity(measured.opacity, measured.fillOpacity),
  lineOpacity: mapped(measured.opacity, opacityPercent),
  fillOpacity: measured.fillOpacity && mapped(measured.fillOpacity, opacityPercent),
})

/** One value over several: null when one has none, Mixed where they differ. */
function merged<V>(values: readonly (PdfBarValue<V> | null)[]): PdfBarValue<V> | null {
  const [first, ...rest] = values
  if (!first || rest.some((value) => !value)) return null
  return first.mixed || rest.some((value) => value!.mixed || !Object.is(value!.value, first.value))
    ? { value: undefined, mixed: true }
    : first
}

/**
 * The bar's one Opacity, a whole percentage: it writes line and fill together, so it shows one
 * value only where they agree. `fill` null: none has a fill.
 */
function barOpacity(
  line: PdfBarValue<number>,
  fill: PdfBarValue<number> | null,
): PdfBarValue<number> {
  const percent = mapped(line, opacityPercent)
  return fill ? merged([percent, mapped(fill, opacityPercent)])! : percent
}

/** What every one of `styles` has (Common): a part one lacks is left out. */
const commonStyle = (styles: readonly BarStyle[]): BarStyle => ({
  widthPt: merged(styles.map((style) => style.widthPt)),
  pattern: merged(styles.map((style) => style.pattern)),
  color: merged(styles.map((style) => style.color)),
  allowNone: styles.every((style) => style.allowNone),
  fill: merged(styles.map((style) => style.fill)),
  fillPattern: mergedFillPattern(styles.map((style) => style.fillPattern)),
  opacity: merged(styles.map((style) => style.opacity))!,
  lineOpacity: merged(styles.map((style) => style.lineOpacity))!,
  fillOpacity: merged(styles.map((style) => style.fillOpacity)),
})

/** The Pattern over several groups: null when one has none, each part Mixed where they differ. */
function mergedFillPattern(
  states: readonly (PdfFillPatternFieldState | null)[],
): PdfFillPatternFieldState | null {
  if (!states.length || states.some((state) => !state)) return null
  const all = states as readonly PdfFillPatternFieldState[]
  return {
    pattern: merged(all.map((state) => state.pattern))!,
    color: merged(all.map((state) => state.color))!,
    spacingMm: merged(all.map((state) => state.spacingMm))!,
    angleDeg: merged(all.map((state) => state.angleDeg))!,
  }
}

/** The Line row, Fill and Opacity of `style`. */
function styleFields(style: BarStyle, disabled: boolean): PdfToolStatusField[] {
  const fields: PdfToolStatusField[] = []
  const fillOpacity = style.fillOpacity
    ? barOpacityPart(FILL_OPACITY_FIELD, style.fillOpacity, 0)
    : undefined
  if (style.widthPt || style.pattern || style.color)
    fields.push({
      kind: 'line-style',
      field: 'style.line',
      widthPt: style.widthPt,
      pattern: style.pattern,
      color: style.color,
      colorLabel: style.fill ? 'Line color' : 'Color',
      allowNone: style.allowNone,
      opacity: style.color ? barOpacityPart(LINE_OPACITY_FIELD, style.lineOpacity, 0) : null,
      ...(disabled ? { disabled } : {}),
    })
  if (style.fill) fields.push(fillStatusField(style.fill, disabled, fillOpacity))
  if (style.fillPattern)
    fields.push(fillPatternStatusField(style.fillPattern, disabled, fillOpacity))
  fields.push(opacityStatusField(style.opacity, { min: 0, disabled }))
  return fields
}

/**
 * A text markup's variant, the tool's Markup buttons. No button is pressed while Mixed. Buttons
 * read `disabledReason` where a select reads `disabled`.
 */
function variantField(
  state: PdfFieldState<PdfTextMarkupVariant>,
  disabled: boolean,
): PdfToolStatusField {
  return {
    kind: 'choice',
    field: VARIANT_FIELD,
    label: 'Markup',
    // As the Text markup tool's bar: picture tiles, `GR-C1`'s drawings.
    as: 'gallery',
    value: state.mixed ? '' : (state.value ?? ''),
    options: PDF_TEXT_MARKUP_VARIANTS.map((value) => ({
      value,
      label: TEXT_MARKUP_VARIANT_LABELS[value],
      tooltip: TEXT_MARKUP_VARIANT_LABELS[value],
      picture: `text-markup/${value}`,
    })),
    ...(state.mixed ? { mixed: true } : {}),
    ...(disabled ? { disabledReason: 'Locked' } : {}),
  }
}

/** The fields of `markups` (none a measurement), as the tools that draw them show them. */
function markupBarFields(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  disabled: boolean,
): PdfToolStatusField[] {
  const states = markupFieldStates(markups)
  const style = markupStyle(markups)
  if (!states || !style) return []
  // The Type of markups of one kind that takes types, first.
  const typed = markupTypeFieldStates(document, markups)
  const fields: PdfToolStatusField[] = typed
    ? [
        {
          ...markupTypeStatusField(
            document,
            typed.kind,
            typed.typeId.value ?? null,
            MARKUP_TYPE_FIELD,
            {
              mixed: typed.typeId.mixed,
              disabled,
            },
          ),
          ...(typed.anyTyped
            ? {
                data: typeOverridesData(
                  typed.ownCount,
                  typed.typeId.mixed || !typed.typeId.value
                    ? 0
                    : otherMarkupTypeFollowers(document, typed.typeId.value, typed.ids),
                ),
              }
            : {}),
        } as PdfToolStatusField,
      ]
    : []
  if (states.variant) fields.push(variantField(states.variant, disabled))
  // A note's Icon, before its Color (the icon's and the title bar's).
  const icon = fieldState(markups, (markup) =>
    markup.kind === 'note' ? markup.style.noteIcon : undefined,
  )
  if (icon) fields.push(noteIconStatusField(icon, disabled))
  fields.push(...styleFields(style, disabled))
  // The popup's paper of notes and of text markups' notes.
  const popupColor = fieldState(markups, (markup) =>
    hasNote(markup) ? notePopupColorOf(markup.style) : undefined,
  )
  if (popupColor) fields.push(notePopupColorStatusField(popupColor, disabled))
  // The Smoothing of pen and highlighter strokes, after the style.
  const smoothing = strokeSmoothingState(markups)
  if (smoothing) fields.push(strokeSmoothingStatusField(smoothing, disabled))
  // Each end with its size (ES3), as the Inspector's.
  const auto = { value: null, mixed: false }
  if (states.lineStart)
    fields.push(
      lineEndStatusField(
        LINE_START_FIELD,
        'Start',
        states.lineStart,
        states.lineStartSize ?? auto,
        states.lineEndAutoSizeMm,
        disabled,
      ),
    )
  if (states.lineEnd)
    fields.push(
      lineEndStatusField(
        LINE_END_FIELD,
        'End',
        states.lineEnd,
        states.lineEndSize ?? auto,
        states.lineEndAutoSizeMm,
        disabled,
      ),
    )
  // The text style row of text boxes and callouts; a note's text is formatted while it is edited,
  // in the format bar that then takes the bar's place.
  const frames = markups.filter((markup) => markup.kind === 'text-box' || markup.kind === 'callout')
  const font = frames.length ? markupFieldStates(frames) : null
  if (font?.fontSizePt)
    fields.push({
      kind: 'text-style',
      field: 'font',
      sizePt: font.fontSizePt,
      bold: font.bold,
      italic: font.italic,
      underline: font.underline,
      strike: font.strike,
      color: font.fontColor,
      ...(disabled ? { disabled } : {}),
      ...oneFamily(frames),
      // A typed markup's own font, marked as the Inspector's Text row.
      ...(typed?.anyTyped && 'font' in typed.own
        ? {
            override: {
              state: typed.own.font,
              label: 'Text',
              field: MARKUP_TYPE_RESET_FIELD,
              value: 'font',
              ...(typed.anyLocked ? { disabled: true } : {}),
            },
          }
        : {}),
    })
  // One Label button over labelled plain markups, shown with or without a label so one can be
  // added: the label text and its font in a popover, with the marks of typed markups' own
  // `labelText` and `labelFont`.
  const labelFonts = markups.every((markup) => takesLabelFont(markup.kind))
    ? labelFontFieldStates(markups)
    : null
  const labelText = labelFonts ? labelFieldState(document, markups) : null
  const ownMark = (field: 'labelText' | 'labelFont', label: string): PdfBarOverride | undefined =>
    typed?.anyTyped && field in typed.own
      ? {
          state: typed.own[field],
          label,
          field: MARKUP_TYPE_RESET_FIELD,
          value: field,
          ...(typed.anyLocked ? { disabled: true } : {}),
        }
      : undefined
  if (labelFonts) {
    const textMark = ownMark('labelText', 'Label')
    const fontMark = ownMark('labelFont', 'Label font')
    const [first] = markups
    fields.push(
      labelStatusField(labelFonts, {
        ...(disabled ? { disabled } : {}),
        ...(fontMark ? { override: fontMark } : {}),
        lineColor: first ? (first.style.strokeColor ?? first.style.fillColor ?? null) : null,
        rotation: labelRotationState(markups),
        leader: labelLeaderState(markups),
        ...(labelText
          ? {
              text: {
                state: labelText.text,
                badges: labelText.badges,
                result: (text: string) => labelFieldResult(document, markups, text),
                ...(textMark ? { override: textMark } : {}),
              },
            }
          : {}),
      }),
    )
  }
  return fields
}

/**
 * The fields of measurements: the Type (one kind only), the Fields chip and the number rows of
 * takeoff objects (drilled into items or edges, theirs, after the breadcrumb), the Label (the
 * Inspector's Label prefix), then the Line row, Fill and Opacity in force. The scale used is not a
 * field: it is read only (Calibrate changes it) and the Inspector and the status bar show it.
 */
function measurementBarFields(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  measured: PdfMeasurementFieldStates,
  disabled: boolean,
  drill: PdfFieldBarDrill = {},
): PdfToolStatusField[] {
  const fields: PdfToolStatusField[] = []
  if (measured.typeId)
    fields.push({
      ...selectField(
        MEASUREMENT_TYPE_FIELD,
        measured.kind && isTakeoffKind(measured.kind) ? 'Condition' : 'Type',
        measured.typeId,
        measured.typeOptions,
        disabled,
      ),
      data: typeOverridesData(
        measured.ownFieldCount,
        measured.typeId.mixed || !measured.typeId.value
          ? 0
          : otherMeasurementTypeFollowers(
              document,
              measured.typeId.value,
              markups.map((markup) => markup.id),
            ),
      ),
    } as PdfToolStatusField)
  if (markups.every((markup) => isTakeoffKind(markup.kind)))
    // The breadcrumb leads the bar, before the Condition (the mockup's bar).
    for (const field of fieldBarStatusFields(document, markups, drill, disabled))
      if (field.kind === 'field-crumb') fields.unshift(field)
      else fields.push(field)
  // A Linear band's Justification (J6): Left, Center, Right; Reset to type takes the condition's.
  // Mixed too for one band whose segments differ; a value then sets every segment (B16). The bar
  // adds the icons (`withJustificationIcons`): these fields also run headless (Match properties).
  if (measured.justification)
    fields.push({
      kind: 'choice',
      field: MEASUREMENT_JUSTIFICATION_FIELD,
      label: 'Justification',
      as: 'tabs',
      iconOnly: true,
      value: measured.justification.mixed ? '' : (measured.justification.value ?? ''),
      ...(measured.justification.mixed ? { mixed: true } : {}),
      options: PDF_BAND_JUSTIFICATIONS.map((value) => ({
        value,
        label: BAND_JUSTIFICATION_LABELS[value],
        tooltip: BAND_JUSTIFICATION_LABELS[value],
      })),
      ...(disabled ? { disabledReason: 'Locked' } : {}),
    })
  return [
    ...fields,
    ...styleFields(measurementStyle(measured), disabled),
    measurementLabelField(document, markups, measured, disabled),
  ]
}

/**
 * The Label button of measurements (it was the Inspector's and the T popover's only): their label
 * text and its look, the text style's parts emitted as `labelFont.<part>`
 * (`applyMeasurementLabelFont`). Reset to type is the bar's command, so no mark.
 */
function measurementLabelField(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  measured: PdfMeasurementFieldStates,
  disabled: boolean,
): PdfToolStatusField {
  const text = labelFieldState(document, markups)
  const line = measured.strokeColor.mixed
    ? null
    : (measured.strokeColor.value ?? measured.fillColor?.value ?? null)
  return labelStatusField(
    {
      family: measured.textFamily,
      sizePt: measured.textSizePt,
      bold: measured.textBold,
      italic: measured.textItalic,
      color: measured.textColor,
      background: measured.textBackground,
    },
    {
      ...(disabled ? { disabled } : {}),
      lineColor: line,
      rotation: labelRotationState(markups),
      ...(text
        ? {
            text: {
              state: text.text,
              badges: text.badges,
              result: (value: string) => labelFieldResult(document, markups, value),
            },
          }
        : {}),
    },
  )
}

const LINK_SHAPE_LABELS: Readonly<Record<PdfLinkShape, string>> = {
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
}

/**
 * The Shape of links' hotspots (the Link tool's Shape field), Mixed where they differ, then their
 * look (LK11) as the Link tool's bar shows it.
 */
function linkBarFields(links: readonly PdfMarkup[], disabled: boolean): PdfToolStatusField[] {
  const shapes = new Set(
    links.flatMap((link) => (link.kind === 'link' ? [link.geometry.shape] : [])),
  )
  const [only] = shapes
  const state: PdfFieldState<PdfLinkShape> =
    shapes.size === 1 ? { value: only, mixed: false } : { value: undefined, mixed: true }
  const look = linkLookFieldStates(links)
  return [
    selectField(
      LINK_SHAPE_FIELD,
      'Shape',
      state,
      labelled(PDF_LINK_SHAPES, LINK_SHAPE_LABELS),
      disabled,
    ),
    ...(look
      ? linkLookStatusFields(
          {
            appearance: plain(look.appearance),
            hover: plain(look.hover),
            lined: look.lined,
            filled: look.filled,
            widthPt: mapped(look.lineWidthMm, lineWidthPt),
            pattern: plain(look.linePattern),
            color: plain(look.strokeColor),
            fill: plain(look.fillColor),
            opacityPct: barOpacity(
              look.lined ? look.opacity : look.fillOpacity,
              look.lined && look.filled ? look.fillOpacity : null,
            ),
            lineOpacity: mapped(look.opacity, opacityPercent),
            fillOpacity: mapped(look.fillOpacity, opacityPercent),
          },
          disabled,
        )
      : []),
  ]
}

/** The Category and Color of zones (A7), as Draw zone's bar shows them. */
function zoneBarFields(
  document: PdfDocument,
  zones: readonly PdfMarkup[],
  disabled: boolean,
): PdfToolStatusField[] {
  const states = zoneFieldStates(document, zones)
  if (!states) return []
  return [
    zoneCategoryStatusFieldOf(states, disabled),
    {
      kind: 'fill',
      field: ZONE_COLOR_FIELD,
      label: 'Color',
      value: plain(states.color),
      noNone: true,
      colorName: 'Zone color',
      opacity: barOpacityPart(ZONE_TINT_FIELD, mapped(states.tint, opacityPercent), 0),
      ...(disabled ? { disabled } : {}),
    },
    fillPatternStatusField(states.fillPattern, disabled),
    zoneLabelField(document, zones, disabled),
  ]
}

/** The Label button of zones (schema 56): their label text and its font, as a plain markup's. */
function zoneLabelField(
  document: PdfDocument,
  zones: readonly PdfMarkup[],
  disabled: boolean,
): PdfToolStatusField {
  const text = labelFieldState(document, zones)
  const [first] = zones
  return labelStatusField(labelFontFieldStates(zones)!, {
    ...(disabled ? { disabled } : {}),
    lineColor: first?.kind === 'zone' ? zoneDrawColor(document, first) : null,
    rotation: labelRotationState(zones),
    leader: labelLeaderState(zones),
    ...(text
      ? {
          text: {
            state: text.text,
            badges: text.badges,
            result: (value: string) => labelFieldResult(document, zones, value),
          },
        }
      : {}),
  })
}

/** The fields of markups of one category, or of a selection of one category (no filter). */
function scopeFields(
  document: PdfDocument,
  scope: readonly PdfMarkup[],
  disabled: boolean,
  drill?: PdfFieldBarDrill,
): PdfToolStatusField[] {
  if (scope.length && scope.every((markup) => markup.kind === 'zone'))
    return zoneBarFields(document, scope, disabled)
  const markups = withoutLinks(scope)
  if (!markups.length) return scope.length ? linkBarFields(scope, disabled) : []
  const measured = measurementFieldStates(document, markups)
  return measured?.onlyMeasurements
    ? measurementBarFields(document, markups, measured, disabled, drill)
    : markupBarFields(document, markups, disabled)
}

/**
 * The bar's fields of one markup, whatever its group (Match properties reads which style values a
 * markup has from them).
 */
export const pdfMarkupBarFields = (
  document: PdfDocument,
  markup: PdfMarkup,
): PdfToolStatusField[] => scopeFields(document, [markup], false)

/** Common's fields: the Line row's parts, Fill and Opacity every category of `groups` has. */
function commonFields(
  document: PdfDocument,
  groups: readonly (readonly PdfMarkup[])[],
  disabled: boolean,
): PdfToolStatusField[] {
  const styles = groups.flatMap((all) => {
    const group = withoutLinks(all)
    if (!group.length) return []
    const measured = measurementFieldStates(document, group)
    return (measured ? measurementStyle(measured) : markupStyle(group)) ?? []
  })
  return styles.length ? styleFields(commonStyle(styles), disabled) : []
}

/**
 * The markups that have a style (a link draws nothing of its own; a zone's look is fixed and its
 * color is its Zone field).
 */
const withoutLinks = (markups: readonly PdfMarkup[]): PdfMarkup[] =>
  markups.filter((markup) => markup.kind !== 'link' && markup.kind !== 'zone')

/**
 * The commands of one selected markup (`ownValues`: a measurement with values of its own; a moved
 * label offers Reset label position, LB20).
 */
/**
 * The bar's commands in a count's item mode (CI6), in place of the whole count's: the place for
 * Split and Move to condition and Reset values.
 */
const COUNT_ITEM_COMMANDS: readonly PdfSelectionBarCommand[] = [
  'split-count-items',
  'move-count-items',
  'reset-item-values',
]

/**
 * The string commands of the selected markups: what their Lengths offer, Merge when all are. A
 * whole string selected (DL6) offers Continue at both its ends and Merge; the hint that Tab picks
 * one segment stands where Split would be.
 */
function dimensionStringCommands(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
): PdfSelectionBarCommand[] {
  if (!markups.some((markup) => markup.kind === 'measure-length')) return []
  const ids = markups.map((markup) => markup.id)
  if (wholeLengthString(document, ids))
    return [
      'dimension-continue-start',
      'dimension-continue-end',
      'dimension-segment-hint',
      'dimension-merge',
    ]
  const one = markups.length === 1 ? markups[0].id : null
  const ends = one ? lengthContinueEnds(document, one) : []
  return [
    ...(ends.includes('start') ? (['dimension-continue-start'] as const) : []),
    ...(ends.includes('end') ? (['dimension-continue-end'] as const) : []),
    ...(one ? (['dimension-split'] as const) : []),
    ...dimensionSelectStringCommand(document, ids),
    ...(markups.every((markup) => markup.kind === 'measure-length')
      ? (['dimension-merge'] as const)
      : []),
  ]
}

/** Select string, while a selected Length's string has other segments; it changes nothing saved. */
const dimensionSelectStringCommand = (
  document: PdfDocument,
  ids: readonly string[],
): PdfSelectionBarCommand[] =>
  selectStringIds(document, ids).length > ids.length ? ['dimension-select-string'] : []

function markupCommands(markup: PdfMarkup, ownValues: boolean): PdfSelectionBarCommand[] {
  const moved = markup.labelOffset ? (['reset-label-position'] as const) : []
  // A polygon link's hotspot is edited in Edit sketch (`ED`).
  if (markup.kind === 'link')
    return [
      'edit-link',
      ...(markup.geometry.shape === 'polygon' ? (['edit-sketch'] as const) : []),
      'match-properties',
    ]
  if (markup.kind === 'zone') return ['edit-sketch', 'simplify', 'match-properties', ...moved]
  const frame = markup.kind === 'text-box' || markup.kind === 'callout'
  return [
    ...(frame || markup.kind === 'note' ? (['edit-text'] as const) : []),
    ...(frame ? (['add-leader'] as const) : []),
    'create-similar',
    ...(markup.kind === 'measure-count' ? (['continue-count'] as const) : []),
    ...(isMeasurementKind(markup.kind) ? (['edit-sketch'] as const) : []),
    ...(hasNodes(markup.kind) ? (['simplify'] as const) : []),
    'match-properties',
    ...(ownValues ? (['reset-measurements-to-type'] as const) : []),
    ...moved,
    ...(markup.kind === 'image'
      ? (['image-crop', 'image-replace', 'image-flip-horizontal', 'image-flip-vertical'] as const)
      : []),
    ...(markup.kind === 'stamp' && stampTakesColors(markup.geometry.source)
      ? (['snapshot-colors'] as const)
      : []),
    'add-to-tool-chest',
  ]
}

/** The text bar holds room for a count of this many digits; a longer count widens it. */
const TEXT_COUNT_RESERVE_DIGITS = 5

/** The Select text tool's bar: its prompt, or the selection's commands and markup style. */
function textSelectionBar(text: PdfTextSelectionBarInput): PdfSelectionBar {
  const error = text.message ? { error: text.message } : {}
  if (text.charCount <= 0)
    return {
      title: SELECT_TEXT_BAR_TITLE,
      prompt: SELECT_TEXT_BAR_PROMPT,
      ...error,
      commands: [],
      fields: [],
    }
  return {
    title: `Text · ${plural(text.charCount, 'character', 'characters')}`,
    titleReserve: `Text · ${'8'.repeat(Math.max(TEXT_COUNT_RESERVE_DIGITS, String(text.charCount).length))} characters`,
    ...error,
    commands: TEXT_SELECTION_BAR_COMMANDS,
    fields: styleStatusFields(text.style, { lines: false }),
  }
}

/**
 * The text markup style with a field of the text bar changed (Color, Opacity), or null when
 * `field` is not one of its fields or the value is not valid. The app writes it as the text markup
 * tool's style, so the tool and the selection's commands share one (decision S3).
 */
export function pdfTextSelectionBarStyle(
  style: PdfMarkupStyle,
  field: string | null,
  value: number | string | boolean,
): PdfMarkupStyle | null {
  return applyStyleField(style, field, value)
}

/**
 * `records` as Edit group of `editGroupId` sees them: only the groups nested in it are items, its
 * own markups are loose.
 */
function editGroupRecords(records: GroupRecords, editGroupId: string): GroupRecords {
  const nested = new Set(groupWithDescendants(records.groups, editGroupId))
  nested.delete(editGroupId)
  return {
    groups: records.groups
      .filter((group) => nested.has(group.id))
      .map((group) => {
        if (group.parentGroupId !== editGroupId) return group
        const { parentGroupId: _parent, ...top } = group
        return top
      }),
    markups: records.markups.map((markup) =>
      markup.groupId && nested.has(markup.groupId) ? markup : { id: markup.id },
    ),
  }
}

/** What a bar and its writes are about: the selection's items, and the markups its fields edit. */
interface BarTarget {
  markups: PdfMarkup[]
  locked: boolean
  /** The one group the selection is exactly, or null. */
  groupId: string | null
  /** Whole groups and loose markups. */
  items: number
  /** A selected markup is in a group (Ungroup is offered). */
  grouped: boolean
  /** Per category, when the selection holds several (the filter shows). */
  categories: Map<PdfBarKindCategory, PdfMarkup[]> | null
  /** The filter's category in effect. */
  category: PdfBarCategory
  /** The markups the fields edit: those of the category, else all. */
  scope: PdfMarkup[]
}

function barTarget(
  document: PdfDocument,
  markupIds: readonly string[],
  context: PdfSelectionBarContext,
): BarTarget | null {
  const markups = selectedMarkups(document, markupIds)
  if (!markups.length) return null
  const ids = markups.map((markup) => markup.id)
  const editing = context.editGroupId
    ? editGroupRecords(document.records, context.editGroupId)
    : null
  const index = editing ? createPdfGroupIndex(editing) : pdfGroupIndex(document.records)
  const { groupIds, looseIds } = wholeGroupsOf(editing ?? document.records, ids, index)
  const groupId = groupIds.length === 1 && !looseIds.length ? groupIds[0] : null
  const byCategory = markupsByCategory(markups)
  const categories = !groupId && byCategory.size > 1 ? byCategory : null
  const chosen =
    categories && context.category && context.category !== 'common'
      ? categories.get(context.category)
      : undefined
  return {
    markups,
    locked: markups.some((markup) => markup.locked),
    groupId,
    items: groupIds.length + looseIds.length,
    grouped: ids.some((id) => index.groupOf.has(id)),
    categories,
    category: chosen && context.category ? context.category : 'common',
    scope: chosen ?? markups,
  }
}

/** `commands` with the Convert dropdown last when the markups can become another kind. */
const withConvert = (
  commands: PdfSelectionBarCommand[],
  markups: readonly PdfMarkup[],
): PdfSelectionBarCommand[] =>
  convertTargets(markups, 'convert').length || convertTargets(markups, 'duplicate').length
    ? [...commands, 'convert']
    : commands

/**
 * The bar for `markupIds` in `document`; null when it has none (nothing selected). Inside Edit
 * group (`context.editGroupId`) it is the bar of the selected members. With `context.text` (the
 * Select text tool runs) it is the text bar.
 */
/**
 * Selected guide lines (no markups): Flip orientation between horizontal and vertical, Copy to
 * pages and Lock; a locked one Unlock only. Null when no guide line is selected.
 */
function guideLineBar(document: PdfDocument, ids: readonly string[]): PdfSelectionBar | null {
  const wanted = new Set(ids)
  const lines = guideLinesOf(document).filter((line) => wanted.has(line.id))
  if (!lines.length) return null
  const locked = lines.every((line) => line.locked)
  return {
    title: lines.length === 1 ? 'Guide line' : plural(lines.length, 'guide line', 'guide lines'),
    commands: locked
      ? ['unlock-markups']
      : ['flip-guide-lines', 'copy-guide-lines-to-pages', 'lock-markups'],
    fields: [],
  }
}

export function resolvePdfSelectionBar(
  document: PdfDocument,
  markupIds: readonly string[],
  context: PdfSelectionBarContext = {},
): PdfSelectionBar | null {
  if (context.text) return textSelectionBar(context.text)
  const target = barTarget(document, markupIds, context)
  if (!target) return guideLineBar(document, markupIds)
  const { markups, locked, scope, categories } = target
  if (target.groupId) {
    const group = document.records.groups.find((item) => item.id === target.groupId)
    return {
      title: 'Group',
      commands: withConvert(
        locked
          ? ['unlock-markups', 'arrange']
          : ['edit-group', 'ungroup', 'add-to-tool-chest', 'arrange'],
        markups,
      ),
      fields: [
        {
          kind: 'name',
          field: GROUP_NAME_FIELD,
          label: 'Name',
          value: group?.name ?? '',
          placeholder: DEFAULT_MARKUP_GROUP_NAME,
          disabled: locked,
        },
      ],
    }
  }
  const measured = measurementFieldStates(document, scope)
  // Reset to type runs over the selected measurements: offered while the fields are theirs alone.
  const ownValues = !!measured?.onlyMeasurements && measured.anyOverridden
  if (target.items < 2) {
    const markup = markups.length === 1 ? markups[0] : null
    if (!markup) return null
    return {
      title: markup.subject || 'Markup',
      toolAction: markupToolActionId(
        markup.kind,
        markup.kind === 'text-markup' ? markup.geometry.variant : undefined,
      ),
      ...(markup.kind === 'link'
        ? { prompt: describeLinkAction(document, markup.geometry.action) }
        : {}),
      commands: withConvert(
        context.countItems
          ? [...COUNT_ITEM_COMMANDS]
          : locked
            ? ['unlock-markups', ...dimensionSelectStringCommand(document, [markup.id]), 'arrange']
            : [
                ...markupCommands(markup, ownValues),
                ...dimensionStringCommands(document, markups),
                'arrange',
              ],
        markups,
      ),
      // Item mode: the fields edit the picked items (after the breadcrumb); none picked, none.
      fields: scopeFields(document, markups, locked, drillOf(context)).filter(
        (field) =>
          !context.countItems ||
          !!context.countItemPicks?.length ||
          (field.kind !== 'fields' && field.kind !== 'field-number' && field.kind !== 'field-rows'),
      ),
    }
  }
  return {
    title: plural(target.items, 'item', 'items'),
    commands: withConvert(
      locked
        ? [
            'unlock-markups',
            ...dimensionSelectStringCommand(
              document,
              markups.map((markup) => markup.id),
            ),
            'arrange',
          ]
        : [
            'group',
            ...(target.grouped ? (['ungroup'] as const) : []),
            ...(ownValues ? (['reset-measurements-to-type'] as const) : []),
            ...(markups.some((markup) => markup.labelOffset)
              ? (['reset-label-position'] as const)
              : []),
            ...(markups.some((markup) => hasNodes(markup.kind)) ? (['simplify'] as const) : []),
            ...(pdfCombineOffered(document, markupIds) ? (['combine'] as const) : []),
            ...(markups.every((markup) => markup.kind === 'measure-count')
              ? (['join-counts'] as const)
              : []),
            ...(markups.length > 1 &&
            markups.every((markup) => markup.kind === 'measure-polylength')
              ? (['join'] as const)
              : []),
            ...dimensionStringCommands(document, markups),
            'arrange',
          ],
      markups,
    ),
    fields:
      categories && target.category === 'common'
        ? commonFields(document, [...categories.values()], locked)
        : scopeFields(document, scope, locked, drillOf(context)),
    ...(categories
      ? {
          filter: {
            entries: [
              {
                value: 'common',
                label: `All (${markups.length})`,
                count: markups.length,
              },
              ...[...categories].map(([value, group]) => ({
                value,
                label: `${CATEGORY_LABELS[value]} (${group.length})`,
                count: group.length,
                items: group.map((markup) => pdfMarkupTreeItem(document, markup)),
              })),
            ],
            value: target.category,
          },
        }
      : {}),
  }
}

/**
 * The command of a bar field change over `markupIds`, or null when `field` is not a field of the
 * selection's bar (the caller ignores it). The group's Name renames the selected group. A markup
 * field writes the Inspector's patch over the markups of the filter's category
 * (`updateMarkupsMutation`), a measurement taking its style as own values over its type
 * (`splitMeasurementWrite`). A measurement's Type and Label prefix are the Measurement section's
 * writes (`setMeasurementsTypeMutation`, `setMeasurementOverridesMutation`).
 */
export function pdfSelectionBarWrite(
  document: PdfDocument,
  markupIds: readonly string[],
  field: string | null,
  value: number | string | boolean,
  context: PdfSelectionBarContext = {},
): HistoryMutation<PdfDocument> | null {
  const target = field ? barTarget(document, markupIds, context) : null
  if (!field || !target) return null
  if (target.groupId)
    return field === GROUP_NAME_FIELD && typeof value === 'string'
      ? renameGroupMutation(target.groupId, value)
      : null
  if (field === LINK_SHAPE_FIELD) {
    const links = target.scope.filter((markup) => markup.kind === 'link').map((link) => link.id)
    const shape = oneOf(PDF_LINK_SHAPES, value)
    return links.length && shape ? setLinksShapeMutation(links, shape) : null
  }
  const zoneWrite = zoneFieldWrite(
    target.scope.filter((markup) => markup.kind === 'zone').map((zone) => zone.id),
    field,
    value,
  )
  if (zoneWrite) return zoneWrite
  // Links' look (LK11): Appearance and Hover, and their style when only links are in scope (with
  // other kinds, the bar shows and writes the others' style).
  const linkIds = target.scope.filter((markup) => markup.kind === 'link').map((link) => link.id)
  if (field === LINK_APPEARANCE_FIELD) {
    const appearance = oneOf(PDF_LINK_APPEARANCES, value)
    return linkIds.length && appearance ? setLinksAppearanceMutation(linkIds, appearance) : null
  }
  if (field === LINK_HOVER_FIELD) {
    const hover = oneOf(PDF_LINK_HOVERS, value)
    return linkIds.length && hover ? setLinksHoverMutation(linkIds, hover) : null
  }
  const ids = withoutLinks(target.scope).map((markup) => markup.id)
  if (!ids.length) {
    const patch = linkIds.length ? markupFieldPatch(field, value) : null
    return patch?.style ? updateMarkupsMutation(linkIds, { style: patch.style }) : null
  }
  const measuredIds = measurementIds(target.scope)
  if (field === MEASUREMENT_JUSTIFICATION_FIELD) {
    const measured = measurementFieldStates(document, target.scope)
    const justification = oneOf(PDF_BAND_JUSTIFICATIONS, value)
    return measured?.onlyMeasurements && measured.bandIds.length && justification
      ? setMeasurementsJustificationMutation(measured.bandIds, justification)
      : null
  }
  if (field === MEASUREMENT_FIELDS_FIELD || field.startsWith(MEASUREMENT_FIELD_ROW_PREFIX)) {
    // The Fields chip and its rows (F19): values by hand on the objects, items or edges.
    return fieldBarWrite(
      document,
      target.scope.filter((markup) => measuredIds.includes(markup.id)),
      drillOf(context),
      field,
      value,
    )
  }
  if (field === MEASUREMENT_TYPE_FIELD) {
    const measured = measurementFieldStates(document, target.scope)
    if (!measured?.onlyMeasurements || typeof value !== 'string') return null
    if (value === TYPE_UPDATE_VALUE) return updateMeasurementTypeFromSelectionMutation(measuredIds)
    if (value === TYPE_SAVE_NEW_VALUE) return makeMeasurementTypeFromSelectionMutation(measuredIds)
    if (value === TYPE_RESET_VALUE) return resetMeasurementsToTypeMutation(measuredIds, 'all')
    return measured.typeOptions.some((option) => option.value === value)
      ? setMeasurementsTypeMutation(measuredIds, value)
      : null
  }
  if (field === FREEHAND_SMOOTHING_FIELD) {
    // PS13: re-smoothed from the strokes as drawn, the pen and highlighter markups in scope only.
    const strokes = target.scope.filter(isFreehandMarkup).map((markup) => markup.id)
    const number = Number(value)
    return strokes.length && Number.isFinite(number)
      ? setStrokeSmoothingMutation(strokes, number)
      : null
  }
  if (field === MARKUP_TYPE_FIELD) {
    const typed = markupTypeFieldStates(document, withoutLinks(target.scope))
    if (typed && value === TYPE_UPDATE_VALUE)
      return updateMarkupTypeFromSelectionMutation(typed.ids)
    if (typed && value === TYPE_SAVE_NEW_VALUE)
      return makeMarkupTypeFromSelectionMutation(
        typed.ids,
        freeMarkupTypeName(document, typed.kind, `${TYPED_MARKUP_KIND_LABELS[typed.kind]} type`),
      )
    if (typed && value === TYPE_RESET_VALUE) return resetMarkupsToTypeMutation(typed.ids, 'all')
    return typed ? setMarkupsTypeMutation(typed.ids, markupTypeOfFieldValue(value)) : null
  }
  if (field === MARKUP_TYPE_RESET_FIELD) {
    const typed = markupTypeFieldStates(document, withoutLinks(target.scope))
    const fields = String(value)
      .split(',')
      .filter((name): name is PdfMarkupTypeField => !!typed && name in typed.own)
    return typed?.anyTyped && fields.length ? resetMarkupsToTypeMutation(typed.ids, fields) : null
  }
  if (field === LABEL_TEXT_BAR_FIELD) {
    // The Label popover's text (the saved bracket syntax), on every labelled markup in scope.
    const labelled = target.scope.filter((markup) => takesLabel(markup.kind))
    return labelled.length && typeof value === 'string'
      ? setMarkupsLabelMutation(
          labelled.map((markup) => markup.id),
          value,
        )
      : null
  }
  if (field === LABEL_LEADER_BAR_FIELD) {
    // The Label popover's Leader: an own leader, or the type's, on every labelled markup (LB32).
    const labelled = target.scope.filter((markup) => takesLabel(markup.kind))
    const leader =
      value === LABEL_NONE_VALUE
        ? null
        : PDF_LABEL_LEADERS.find((option): option is PdfLabelLeader => option === value)
    return labelled.length && leader !== undefined
      ? setLabelLeaderMutation(
          labelled.map((markup) => markup.id),
          leader,
        )
      : null
  }
  if (field === LABEL_ROTATION_BAR_FIELD) {
    // The Label popover's wheel: degrees, or Auto, on every labelled markup in scope (LB28).
    const labelled = target.scope.filter((markup) => takesLabel(markup.kind))
    const degrees = value === LABEL_NONE_VALUE ? null : Number(value)
    return labelled.length && (degrees === null || Number.isFinite(degrees))
      ? setLabelRotationMutation(
          labelled.map((markup) => markup.id),
          degrees,
        )
      : null
  }
  const labelFont = labelFontBarPatch(field, value)
  if (labelFont && measuredIds.length && !target.scope.some((m) => takesLabelFont(m.kind)))
    // A measurement's label look is its text fields (schema 56).
    return setMeasurementOverridesMutation(measuredIds, measurementLabelLookPatch(labelFont))
  if (labelFont) {
    const labelled = target.scope.filter((markup) => takesLabelFont(markup.kind))
    return labelled.length
      ? setMarkupsLabelFontMutation(
          labelled.map((markup) => markup.id),
          labelFont,
        )
      : null
  }
  const patch = markupFieldPatch(field, value)
  if (!patch) return null
  return measuredIds.length
    ? splitMeasurementWrite(ids, measuredIds, patch)
    : updateMarkupsMutation(ids, patch)
}

/** The text boxes' and callouts' one font family, for Bold's availability (FNTQ5); none when mixed. */
function oneFamily(frames: readonly PdfMarkup[]): { family?: PdfMarkupFont['family'] } {
  const families = new Set(
    frames.map(
      (markup) => ('font' in markup.style ? markup.style.font?.family : undefined) ?? 'inter',
    ),
  )
  const [family] = families
  return families.size === 1 && family ? { family } : {}
}
