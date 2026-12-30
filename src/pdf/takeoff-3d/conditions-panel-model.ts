/**
 * The 3D tile's Conditions panel as plain data: from the sheet's takeoff markups and what is
 * switched off, a tree of families and conditions with counts, or with a Color by chosen a list of
 * its values, and the markups the panel hides. A solid shows when neither the sheet nor the panel
 * hides it. Pure.
 *
 * A row's key is what the workspace preference holds: a condition's id, a value's `categoryKey`, and
 * `''` for the row with neither. Only the list of the grouping shown applies, so every solid the
 * panel hides has an eye off in front of the person; the other lists wait until their grouping
 * returns. A key with no markup on this sheet (a condition gone, or one on another sheet) matches no
 * row and hides nothing, and stays in the list, since the same panel serves every sheet.
 */
import type {
  Takeoff3dConditionRow,
  Takeoff3dNotShown,
  Takeoff3dNotShownReason,
  Takeoff3dScene,
} from '../../takeoff/contract/takeoff-3d'
import { groupState } from '../../ui/components/layer-toggles'
import {
  choiceOfLargestPart,
  COLOR_BY_NO_VALUE,
  fieldChoiceColor,
} from '../markups/render/measurements'
import { isMeasurementMarkup } from '../measure/scale'
import { SIDE_SLOPE_TEXTS } from '../measure/side-slope'
import type { PdfDocument } from '../model/document'
import type { PdfMeasurementMarkup } from '../model/markup'
import { isDefaultMeasurementType } from '../model/measurement-type'
import { isTakeoffKind } from '../model/takeoff'
import { categoryKey } from '../model/zone'
import { familyRows, familyTreeOf } from '../takeoff/family-rows'
import { NOT_SHOWN_REASONS, takeoff3dEmptyMessage } from './sheet-scene'

/** The key of the row for markups with no condition, or with no value of the Color by. */
export const CONDITIONS_PANEL_NONE_KEY = ''

const FAMILY_KEY_PREFIX = 'family:'

export interface ConditionsPanelInput {
  document: PdfDocument
  pageId: string
  /** The Color by field; absent: by condition. */
  colorBy?: string | undefined
  /** What the sheet hides now (`sheetHiddenMarkupIds`). */
  sheetHiddenMarkupIds: ReadonlySet<string>
  /** `PdfPresentation.takeoff3dHiddenConditions`. */
  hiddenConditions?: readonly string[] | undefined
  /** `PdfPresentation.takeoff3dHiddenColorValues`. */
  hiddenColorValues?: Readonly<Record<string, readonly string[]>> | undefined
}

export interface ConditionsPanelModel {
  rows: readonly Takeoff3dConditionRow[]
  /** The list of the grouping shown, keys of other sheets included: what a toggle starts from. */
  held: readonly string[]
  /** What the panel's switches name on this sheet, whether or not the sheet hides it too. */
  panelHiddenMarkupIds: ReadonlySet<string>
  /** What the panel alone is hiding: not hidden by the sheet as well. */
  panelOnlyHiddenCount: number
  /** What the sheet hides of this sheet's takeoff. */
  sheetHiddenCount: number
  /** A Color by value's swatch by markup, as the sheet colors it; absent without a Color by. */
  colorOverrides?: ReadonlyMap<string, string>
}

const sheetNote = (count: number, sheetHidden: number): string | undefined =>
  sheetHidden === 0
    ? undefined
    : sheetHidden === count
      ? 'Hidden on the sheet'
      : `${sheetHidden} hidden on the sheet`

function leafRow(
  kind: 'condition' | 'value',
  key: string,
  name: string,
  markupIds: readonly string[],
  sheetHidden: ReadonlySet<string>,
  held: ReadonlySet<string>,
  color?: string,
): Takeoff3dConditionRow {
  const sheetHiddenCount = markupIds.filter((id) => sheetHidden.has(id)).length
  const note = sheetNote(markupIds.length, sheetHiddenCount)
  return {
    key,
    kind,
    name,
    ...(color && { color }),
    count: markupIds.length,
    visibility: held.has(key) ? 'hidden' : 'shown',
    sheetHiddenCount,
    ...(note && { sheetNote: note }),
  }
}

/** A row the panel can still act on: the sheet does not hide all of it. */
const isLive = (row: Takeoff3dConditionRow) => row.sheetHiddenCount < row.count

function familyRow(
  key: string,
  name: string,
  children: readonly Takeoff3dConditionRow[],
): Takeoff3dConditionRow {
  const count = children.reduce((sum, child) => sum + child.count, 0)
  const sheetHiddenCount = children.reduce((sum, child) => sum + child.sheetHiddenCount, 0)
  const note = sheetNote(count, sheetHiddenCount)
  return {
    key,
    kind: 'family',
    name,
    count,
    visibility: groupState(
      children.filter(isLive).map((child) => child.visibility),
      'hidden',
    ),
    sheetHiddenCount,
    ...(note && { sheetNote: note }),
    children,
  }
}

/** The takeoff markups of the page, as `sheetTakeoffScene` walks them. */
const takeoffOnPage = ({ document, pageId }: ConditionsPanelInput): PdfMeasurementMarkup[] =>
  document.records.markups.filter(
    (markup): markup is PdfMeasurementMarkup =>
      markup.pageId === pageId && isMeasurementMarkup(markup) && isTakeoffKind(markup.kind),
  )

function push(groups: Map<string, string[]>, key: string, markupId: string) {
  const group = groups.get(key)
  if (group) group.push(markupId)
  else groups.set(key, [markupId])
}

/** Families and conditions in the takeoff panel's order, with only what this sheet uses. */
function conditionRows(
  input: ConditionsPanelInput,
  markups: readonly PdfMeasurementMarkup[],
  held: ReadonlySet<string>,
): { rows: Takeoff3dConditionRow[]; groups: Map<string, string[]> } {
  const { records } = input.document
  const conditions = new Map(records.measurementTypes.map((type) => [type.id, type]))
  const groups = new Map<string, string[]>()
  for (const markup of markups) {
    const type = markup.typeId ? conditions.get(markup.typeId) : undefined
    push(groups, type && !isDefaultMeasurementType(type) ? type.id : '', markup.id)
  }

  const tree = familyRows(records, familyTreeOf(records))
  const build = (parentId: string | null): Takeoff3dConditionRow[] =>
    tree
      .filter((row) => row.parentId === parentId)
      .flatMap((row): Takeoff3dConditionRow[] => {
        if (row.kind === 'condition') {
          const ids = groups.get(row.id)
          return ids
            ? [leafRow('condition', row.id, row.name, ids, input.sheetHiddenMarkupIds, held)]
            : []
        }
        const children = build(row.id)
        return children.length
          ? [familyRow(`${FAMILY_KEY_PREFIX}${row.id}`, row.name, children)]
          : []
      })
  const rows = build(null)
  const none = groups.get(CONDITIONS_PANEL_NONE_KEY)
  if (none)
    rows.push(
      leafRow(
        'condition',
        CONDITIONS_PANEL_NONE_KEY,
        'No condition',
        none,
        input.sheetHiddenMarkupIds,
        held,
      ),
    )
  return { rows, groups }
}

/** The Color by field's values on this sheet in the field's order, then no value. */
function valueRows(
  input: ConditionsPanelInput,
  fieldId: string,
  markups: readonly PdfMeasurementMarkup[],
  held: ReadonlySet<string>,
): {
  rows: Takeoff3dConditionRow[]
  groups: Map<string, string[]>
  colorOverrides: Map<string, string>
} {
  const { document } = input
  const groups = new Map<string, string[]>()
  const names = new Map<string, string>()
  const colorOverrides = new Map<string, string>()
  for (const markup of markups) {
    const name = choiceOfLargestPart(document, markup, fieldId)
    const key = name ? categoryKey(name) : CONDITIONS_PANEL_NONE_KEY
    if (name && !names.has(key)) names.set(key, name)
    push(groups, key, markup.id)
    colorOverrides.set(
      markup.id,
      name ? fieldChoiceColor(document, fieldId, name) : COLOR_BY_NO_VALUE,
    )
  }
  const field = document.records.fields?.find((each) => each.id === fieldId)
  const order = new Map((field?.choices ?? []).map((choice, at) => [categoryKey(choice.name), at]))
  const place = (key: string) =>
    key === CONDITIONS_PANEL_NONE_KEY ? Infinity : (order.get(key) ?? order.size)
  const rows = [...groups.keys()]
    .sort((a, b) => place(a) - place(b) || a.localeCompare(b))
    .map((key) =>
      leafRow(
        'value',
        key,
        names.get(key) ?? 'No value',
        groups.get(key)!,
        input.sheetHiddenMarkupIds,
        held,
        names.has(key) ? fieldChoiceColor(document, fieldId, names.get(key)!) : COLOR_BY_NO_VALUE,
      ),
    )
  return { rows, groups, colorOverrides }
}

/** The panel over one sheet. */
export function conditionsPanelModel(input: ConditionsPanelInput): ConditionsPanelModel {
  const markups = takeoffOnPage(input)
  const heldList = input.colorBy
    ? (input.hiddenColorValues?.[input.colorBy] ?? [])
    : (input.hiddenConditions ?? [])
  const held = new Set(heldList)
  const built: {
    rows: Takeoff3dConditionRow[]
    groups: Map<string, string[]>
    colorOverrides?: Map<string, string>
  } = input.colorBy
    ? valueRows(input, input.colorBy, markups, held)
    : conditionRows(input, markups, held)

  const panelHiddenMarkupIds = new Set<string>()
  let panelOnlyHiddenCount = 0
  for (const key of held)
    for (const id of built.groups.get(key) ?? []) {
      panelHiddenMarkupIds.add(id)
      if (!input.sheetHiddenMarkupIds.has(id)) panelOnlyHiddenCount++
    }
  return {
    rows: built.rows,
    held: heldList,
    panelHiddenMarkupIds,
    panelOnlyHiddenCount,
    sheetHiddenCount: markups.filter((markup) => input.sheetHiddenMarkupIds.has(markup.id)).length,
    ...(built.colorOverrides && { colorOverrides: built.colorOverrides }),
  }
}

/** TP8's rule: what stays out of the scene is what either side hides. */
export function takeoff3dHiddenMarkupIds(
  sheet: ReadonlySet<string>,
  panel: ReadonlySet<string>,
): ReadonlySet<string> {
  if (!panel.size) return sheet
  if (!sheet.size) return panel
  return new Set([...sheet, ...panel])
}

function findRow(
  rows: readonly Takeoff3dConditionRow[],
  key: string,
): Takeoff3dConditionRow | undefined {
  for (const row of rows) {
    if (row.key === key) return row
    const below = row.children && findRow(row.children, key)
    if (below) return below
  }
  return undefined
}

/** The conditions or values under `row` the panel can act on. */
const liveLeaves = (row: Takeoff3dConditionRow): string[] =>
  row.children ? row.children.flatMap(liveLeaves) : isLive(row) ? [row.key] : []

/**
 * The list to hold after a click on `key`'s eye: hidden turns shown, shown or mixed turns hidden, as
 * a sidebar family's eye does. A family is held as its conditions. Rows the sheet hides entirely keep
 * what they hold, and other sheets' keys stay.
 */
export function heldAfterToggle(model: ConditionsPanelModel, key: string): string[] {
  const next = new Set(model.held)
  const row = findRow(model.rows, key)
  if (!row) return [...next]
  for (const leaf of liveLeaves(row))
    if (row.visibility === 'hidden') next.delete(leaf)
    else next.add(leaf)
  return [...next]
}

const noun = (count: number) => (count === 1 ? '1 object' : `${count} objects`)

/**
 * What the tile says with no solid, honest about the panel: `takeoff3dEmptyMessage` alone when the
 * panel hides nothing, since what it says of the sheet's takeoff is then the whole story.
 */
export function takeoff3dPanelEmptyMessage(
  notShown: readonly Takeoff3dNotShown[],
  model: Pick<ConditionsPanelModel, 'panelOnlyHiddenCount' | 'sheetHiddenCount'>,
): string {
  const { panelOnlyHiddenCount: hidden, sheetHiddenCount: onSheet } = model
  if (!hidden) return takeoff3dEmptyMessage(notShown)
  return [
    `The Conditions panel is hiding ${noun(hidden)} on this sheet.`,
    onSheet > 0 && `The sheet hides ${noun(onSheet)}.`,
    notShown.length > 0 && `${noun(notShown.length)} cannot be shown in 3D.`,
    'Show all in the panel brings back what it hides.',
  ]
    .filter(Boolean)
    .join(' ')
}

/** One line of the "not shown" list. */
export interface NotShownLine {
  markupId: string
  name: string
  why: string
}

/** Reasons that come from what a condition is, not from something to put right on this sheet. */
const NO_SIZE_REASONS: ReadonlySet<Takeoff3dNotShownReason> = new Set(['no-size', 'unsupported'])

const NO_HOST_WHY = 'Placed Under or On with no area there: drawn from the sheet’s plane'

/**
 * The "not shown" list in two (TP8): what should draw and does not, with what is placed Under or On
 * with no host, though it draws; then what has no size at all, closed in the tile.
 */
export function notShownParts(
  scene: Pick<Takeoff3dScene, 'notShown' | 'noHost' | 'slopeLeftOut'>,
  hidden?: ReadonlySet<string>,
): { attention: NotShownLine[]; noSize: NotShownLine[] } {
  const attention: NotShownLine[] = []
  const noSize: NotShownLine[] = []
  for (const { markupId, name, reason } of scene.notShown)
    (NO_SIZE_REASONS.has(reason) ? noSize : attention).push({
      markupId,
      name,
      why: NOT_SHOWN_REASONS[reason],
    })
  for (const { markupId, name } of scene.noHost ?? [])
    if (!hidden?.has(markupId)) attention.push({ markupId, name, why: NO_HOST_WHY })
  for (const { markupId, name } of scene.slopeLeftOut ?? [])
    if (!hidden?.has(markupId))
      attention.push({ markupId, name, why: SIDE_SLOPE_TEXTS.ownDepthVaries })
  return { attention, noSize }
}
