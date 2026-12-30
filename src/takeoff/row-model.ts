/**
 * The takeoff workbook's row model: pure functions from what the quantity port and the project
 * record answer to the contract's `TakeoffRow`, and from a project's conditions to its elements
 * (one tab each). Nothing here reads a store or names a trade (WB4): tabs come from the company's
 * trees and families, values from the rows themselves.
 *
 * - **Elements**. `elementOfCondition` finds a condition's tab: the template's group its folders
 *   link to, by id (WB20), once it is in a family; else its top family's tab by name, so one family
 *   in two member PDFs is one tab (WB39), and those keys stay equal across reloads; else Unsorted:
 *   no family has taken it on yet (WB56; WB75 says it in full, at `TAKEOFF_UNSORTED_ELEMENT`). A
 *   tab reads its family's label; its key stays the saved path.
 * - **Rows.** `measuredRow` makes a row of a markup part with the same id a pass makes
 *   (`takeoffRowId`), a correction taking its measure's place with the drawing's value beside it.
 *   A markup on several levels (WB59) gives a part per level, so a row per level. The first value it
 *   held has no zone of its own, so that row keeps the id it always had, and a correction with it;
 *   each further level's zone id is the level's (`levelZoneId`), and a correction there is its own.
 *   `handRow` makes one of a project hand row, every input and set present (null where none), so
 *   the grid finds a cell's field id on any row. Inputs read the one order for a value
 *   (`src/agent/core/value-order.ts`), as the bid side's `handPart` does.
 * - **Setup.** `elementSetup` is what the contract's rows leave out: the category sets and input
 *   fields with their names, for the column headers, and the tab's takeoff fields (F20).
 * - **Fields** (`field-columns.ts`). A row carries its part's value of every field with its origin
 *   (`TakeoffRow.fields`) and its Repeat (×N). A required field left blank reads Needs attention as
 *   a blank size does (WB77).
 */
import { PDF_ONLY } from '../config/app-edition'
import { FIXED_INPUT_NAMES, LEVELS_FIELD_ID, OLD_DEPTH_NAME } from '../project-records/fixed-fields'
import type {
  AgentCategoryOrigin,
  AgentConditionInputField,
  AgentMarkupPart,
  AgentTakeoffConditionInfo,
  AgentTakeoffConditions,
  AgentTakeoffFolderInfo,
} from '../agent/core/quantities'
import { inputDefaultsFrom, inputValueOrigin, orderedInputValue } from '../agent/core/value-order'
import { rowFormulaMoves } from '../formula/condition-formula'
import {
  type CorrectedMeasure,
  correctionsOver,
  type ProjectHandRow,
  cutOriginOf,
  cutRowZones,
  type ProjectTakeoffCorrection,
  sameMeasureName,
} from '../project-records/takeoff-rows'
import { TAKEOFF_UNSORTED_ELEMENT, type TakeoffMeasureTotal } from './contract/reader'
import {
  type TakeoffInputValue,
  type TakeoffRow,
  type TakeoffRowField,
  type TakeoffRowStatus,
  type TakeoffScope,
  type TakeoffValue,
  type TakeoffValueOrigin,
  takeoffRowId,
} from './contract/row'
import type { WorkItemClassRecord } from './contract/work-item-quantities'
import { pricedByWorkItems, type TakeoffWorkItemReach } from './contract/work-items'
import { familyLabel } from './family-label'
import {
  conditionFamilyIds,
  elementFields,
  handRowFields,
  isOwnFieldValue,
  partRepeat,
  rowFieldsOf,
  type TakeoffSetupField,
  type TakeoffTabHidden,
  type TakeoffTabScopeFields,
} from './field-columns'
import type { TemplateTabs } from './workbook-setup'

const fold = (text: string) => text.trim().toLowerCase()

/** A zone set as the port lists it (`AgentTakeoffConditions.zoneSets`). */
export interface TakeoffZoneSetInfo {
  id: string
  name: string
  /** Its id in its book's template (WB40): one column across PDFs, whatever its name in each. */
  templateId?: string
  /** The Levels set (WB59): a markup may hold several of its values, a row per level. */
  severalValues?: true
  properties?: readonly { name: string; kind: string }[]
  /** `properties`, a value's property values by name ("Labor factor"). */
  values?: readonly { name: string; properties?: Readonly<Record<string, number | string>> }[]
}

/** A value's "Labor factor" property (TK13), above 0; undefined: none. */
function laborFactorOf(properties: Readonly<Record<string, number | string>> | undefined) {
  for (const [name, value] of Object.entries(properties ?? {}))
    if (name.trim().toLowerCase() === 'labor factor' && typeof value === 'number' && value > 0)
      return value
  return undefined
}

/** A condition of a scope. */
export interface ScopedCondition {
  scope: TakeoffScope
  condition: AgentTakeoffConditionInfo
}

/** An element of no template: its id and label. Stable across reloads (`TakeoffElement.id`). */
export interface TakeoffElementKey {
  id: string
  label: string
}

/** The tab of a family with no template, by its saved path, whichever PDF holds it (WB39). */
const familyElement = (path: string, label: string): TakeoffElementKey => ({
  id: `family:${fold(path)}`,
  label,
})

const UNSORTED_KEY: TakeoffElementKey = { id: TAKEOFF_UNSORTED_ELEMENT, label: 'Unsorted' }

/** The folders from `folderId` to the top, outermost first (a cycle ends it). */
function chainOf(folders: readonly AgentTakeoffFolderInfo[], folderId: string | null | undefined) {
  const chain: AgentTakeoffFolderInfo[] = []
  const seen = new Set<string>()
  let id = folderId ?? null
  while (id && !seen.has(id)) {
    seen.add(id)
    const folder = folders.find((entry) => entry.id === id)
    if (!folder) break
    chain.unshift(folder)
    id = folder.parentId
  }
  return chain
}

/** The tree's place of the outermost link in `chain` (a group holds its families). */
const placeOfChain = (chain: readonly AgentTakeoffFolderInfo[], tree: TemplateTabs) =>
  chain.flatMap((folder) => {
    const place = folder.templateLink && tree.placeOf(folder.templateLink)
    return place ? [place] : []
  })

/**
 * The tab of `condition`, as `TakeoffElementId`. A folder's link decides, by id, so a group with no
 * values is the tab and a name carrying a bracket changes nothing. The group's tab takes conditions
 * a family holds: a project's own family in the group that gives them something, or the tree's.
 * Right in the group's folder no family gives it anything, so it is Unsorted (WB22).
 */
export function elementOfCondition(
  condition: Pick<AgentTakeoffConditionInfo, 'folderId' | 'family' | 'topFamily'>,
  folders: readonly AgentTakeoffFolderInfo[],
  tree: TemplateTabs,
  host?: Pick<AgentTakeoffConditionInfo, 'folderId' | 'family' | 'topFamily'>,
): TakeoffElementKey {
  // A condition that belongs to another reads on that condition's tab, under it (WB51).
  if (host) return elementOfCondition(host, folders, tree)
  const places = placeOfChain(chainOf(folders, condition.folderId), tree)
  const inFamily = !!condition.family || places.some((place) => place.family)
  // A group's tab stands already, with the book's name: the id is all that is read of this.
  if (places.length && inFamily) return { id: places[0].elementId, label: places[0].elementId }
  const top = condition.topFamily ?? condition.family
  if (!top) return UNSORTED_KEY
  // An older source lists no folders: its path is all there is to read.
  return familyElement(top.name, familyLabel(folders, top.id, tree.names) || top.name)
}

/**
 * The tabs of the families in `folders` that no template's group holds (WB39): a family that gives
 * something has one before it has a condition. The outermost is the tab, so Extras read on it.
 */
export function familyElements(
  folders: readonly AgentTakeoffFolderInfo[],
  tree: TemplateTabs,
): TakeoffElementKey[] {
  return folders.flatMap((folder) => {
    if (!folder.family) return []
    const chain = chainOf(folders, folder.id)
    if (placeOfChain(chain, tree).length || chain.find((entry) => entry.family) !== folder)
      return []
    const path = chain.map((entry) => entry.name).join(' › ')
    return [familyElement(path, familyLabel(folders, folder.id, tree.names))]
  })
}

/**
 * The row's status: `hand`, then `extra`, then `priced` when a work item with Priced by reaches it
 * (`conditionPriced`), else `unpriced`.
 */
export function rowStatus(
  condition: Pick<AgentTakeoffConditionInfo, 'extra'>,
  hand: boolean,
  priced: boolean,
): TakeoffRowStatus {
  if (hand) return 'hand'
  if (condition.extra) return 'extra'
  return priced ? 'priced' : 'unpriced'
}

/**
 * WE23 (replacing "has a Pricing"): whether a work item with Priced by reaches `condition` of a
 * scope whose field list is `fields` and folders `folders` (`pricedByWorkItems` over its families,
 * `conditionFamilyIds`). A hosted row asks with its host condition (WE36). Auxx PDF as its own app
 * prices nothing, so nothing there waits for a price.
 */
export const conditionPriced = (
  fields: readonly TakeoffWorkItemReach[],
  folders: readonly AgentTakeoffFolderInfo[],
  condition: Pick<AgentTakeoffConditionInfo, 'folderId' | 'family' | 'topFamily'>,
): boolean => PDF_ONLY || pricedByWorkItems(fields, conditionFamilyIds(condition, folders))

const conditionOf = (condition: AgentTakeoffConditionInfo): TakeoffRow['condition'] => ({
  id: condition.id,
  name: condition.name,
  kind: condition.kind,
  ...(condition.color ? { color: condition.color } : {}),
})

const CATEGORY_ORIGINS: Record<AgentCategoryOrigin, TakeoffValueOrigin> = {
  hand: 'row',
  zone: 'zone',
  view: 'category',
  default: 'condition',
}

/**
 * An input's origin in the workbook's words. `WE-5d`: the workbook names no assembly (WE7, WE23); the
 * value order's last level (an assembly's default, which the PDF side never gives) reads as a
 * default, the condition's.
 */
const rowInputOrigin = (origin: Parameters<typeof inputValueOrigin>[0]): TakeoffValueOrigin => {
  const words = inputValueOrigin(origin)
  return words === 'assembly' ? 'condition' : words
}

/** An input that is no size column of its own: the grid shows Thickness and Height as sizes. */
const notSize = ({ name }: { name: string }) => !/^(depth|thickness|height)$/i.test(name.trim())

const valueOf = <T>(value: T | null, origin: TakeoffValueOrigin): TakeoffValue<T> =>
  value === null ? { value: null, origin: 'none' } : { value, origin }

/** The columns the common parts of a row share. */
function rowBase(
  projectId: string,
  condition: AgentTakeoffConditionInfo,
  hand: boolean,
  priced: boolean,
): Pick<TakeoffRow, 'projectId' | 'condition' | 'family' | 'status' | 'priced'> {
  const family = condition.topFamily ?? condition.family
  return {
    projectId,
    condition: conditionOf(condition),
    ...(family ? { family } : {}),
    status: rowStatus(condition, hand, priced),
    priced,
  }
}

/** WB69: `input` with what says it is the condition's value over its family's. */
const withOverride = (
  input: TakeoffValue<TakeoffInputValue>,
  fieldId: string,
  condition: Pick<AgentTakeoffConditionInfo, 'ownInputValues'>,
): TakeoffValue<TakeoffInputValue> =>
  input.origin === 'condition' &&
  condition.ownInputValues?.some((entry) => entry.id === fieldId && entry.overFamily)
    ? { ...input, overFamily: true }
    : input

/**
 * WB77, WB80: what a row of `condition` holding `inputs` has no value of, and what its name reads.
 * With fields, a required field (`required`, by id) the row's family uses and leaves blank too.
 */
function rowSizes(
  condition: Pick<AgentTakeoffConditionInfo, 'blankSizes' | 'nameSizes'>,
  inputs: TakeoffRow['inputs'],
  fields?: TakeoffRow['fields'],
  required?: ReadonlySet<string>,
): Pick<TakeoffRow, 'blankSizes' | 'nameSizes'> {
  const blank: { name: string; fieldId?: string }[] = (condition.blankSizes ?? []).filter(
    ({ fieldId }) =>
      !fieldId || (inputs[fieldId]?.value == null && fields?.[fieldId]?.value == null),
  )
  for (const id of required ?? []) {
    const cell = fields?.[id]
    if (!cell || cell.notUsed || cell.value !== null || cell.parts?.length) continue
    if (!blank.some((entry) => entry.fieldId === id)) blank.push({ name: cell.name, fieldId: id })
  }
  if (!blank.length) return {}
  return {
    blankSizes: blank,
    ...(condition.nameSizes ? { nameSizes: condition.nameSizes } : {}),
  }
}

/** A correction over the drawing's `value`. */
const correctedValue = (
  fix: CorrectedMeasure<ProjectTakeoffCorrection>,
  measured: number | null,
): TakeoffValue<number> => ({
  value: fix.value,
  origin: 'corrected',
  ...(fix.by.reason ? { reason: fix.by.reason } : {}),
  measured,
})

/** A part's label: a piece of a markup says which piece, so High bay and Typical read as rows. */
const splitLabel = (label: string, part: Pick<AgentMarkupPart, 'zones'>) =>
  [label, ...part.zones.flatMap((zone) => zone.name ?? [])].join(' · ')

/** The corrections of `part`'s row. WB-T8: a piece cut at its zone reads the row it was cut from. */
export function rowCorrections(
  scope: TakeoffScope,
  part: Pick<AgentMarkupPart, 'markupId' | 'zones' | 'linearChangedAt'>,
  corrections: readonly ProjectTakeoffCorrection[],
): ProjectTakeoffCorrection[] {
  const zones = part.zones.map(({ setId, zoneId }) => ({ setId, zoneId }))
  const id = takeoffRowId({ kind: 'measured', scope, markupId: part.markupId, zones })
  const cut = cutRowZones(part.markupId, zones, { linear: !!part.linearChangedAt })
  const cutFrom = cut
    ? takeoffRowId({ kind: 'measured', scope, markupId: cutOriginOf(part.markupId), zones: cut })
    : null
  return corrections.filter((entry) => entry.rowId === id || entry.rowId === cutFrom)
}

/**
 * `part` as its row reads, corrections in: what the row's Formulas work out from with no bid
 * (`takeoffRowFormulas`), so the worked-out columns agree with the cell a person corrected.
 * `formulas`: the condition's own, which follow (`WB-Z-rows`).
 */
export function correctedRowPart<T extends AgentMarkupPart>(
  scope: TakeoffScope,
  part: T,
  corrections: readonly ProjectTakeoffCorrection[],
  formulas?: AgentTakeoffConditionInfo['formulas'],
): T {
  const own = rowCorrections(scope, part, corrections)
  if (!own.length) return part
  const over = correctionsOver(own, rowFormulaMoves(formulas, part))
  const read = (name: string, value: number | null) => over(name, value)?.value ?? value
  return {
    ...part,
    ...(part.formulas
      ? {
          formulas: part.formulas.map((formula) => ({
            ...formula,
            value: read(formula.name, formula.value),
          })),
        }
      : {}),
    ...(part.measures
      ? {
          measures: part.measures.map((measure) => ({
            ...measure,
            value: read(measure.name, measure.value),
          })),
        }
      : {}),
    quantities: part.quantities.map((quantity) => ({
      ...quantity,
      value: read(quantity.label, quantity.value),
    })),
  }
}

/**
 * `cells` with each work item of `hosted` (WE36) reading the value worked out on its host's tab, so
 * the cell agrees with the row's measure: one value, counted on this row, no formula error.
 */
function hostedCells<C extends { name: string; value: unknown }>(
  cells: Record<string, C>,
  hosted: NonNullable<AgentMarkupPart['hostedWorkItems']>,
): Record<string, C> {
  if (!hosted.length) return cells
  const out: Record<string, C> = {}
  for (const [id, cell] of Object.entries(cells)) {
    const item = hosted.find((entry) => sameMeasureName(entry.name, cell.name))
    if (!item) {
      out[id] = cell
      continue
    }
    const {
      notUsed: _notUsed,
      error: _error,
      parts: _parts,
      ...rest
    } = cell as C & {
      notUsed?: true
      error?: string
      parts?: unknown
    }
    out[id] = { ...rest, value: item.value } as unknown as C
  }
  return out
}

/**
 * WE3, WE10: `cells` with each formula field a correction reaches (its own, or one it moves) reading
 * the row's corrected measure of its name, so a calculated cell and a work item's cell agree with the
 * measure the work item reads. A person's own value (F5 levels 1 and 2) stands.
 */
function correctedCells<C extends TakeoffRowField>(
  cells: Record<string, C>,
  measures: Readonly<Record<string, TakeoffValue<number>>>,
): Record<string, C> {
  const corrected = Object.entries(measures).filter(([, measure]) => measure.origin === 'corrected')
  if (!corrected.length) return cells
  const out: Record<string, C> = {}
  for (const [id, cell] of Object.entries(cells)) {
    const held =
      cell.formula !== undefined && !cell.notUsed && !isOwnFieldValue(cell)
        ? corrected.find(([name]) => sameMeasureName(name, cell.name))
        : undefined
    if (!held) {
      out[id] = cell
      continue
    }
    const { error: _error, parts: _parts, ...rest } = cell
    out[id] = { ...rest, value: held[1].value } as C
  }
  return out
}

/**
 * A hand row's `cells` with each formula field reading what the port worked out on the row
 * (`formulas`, by name); a value typed on the row stands.
 */
function handFormulaCells<C extends TakeoffRowField>(
  cells: Record<string, C>,
  formulas: readonly { name: string; value: number | null }[],
): Record<string, C> {
  if (!formulas.length) return cells
  const out: Record<string, C> = {}
  for (const [id, cell] of Object.entries(cells)) {
    const worked = isOwnFieldValue(cell)
      ? undefined
      : formulas.find((formula) => sameMeasureName(formula.name, cell.name))
    out[id] = worked ? { ...cell, value: worked.value } : cell
  }
  return out
}

const setsNotUsedOf = ({ setsNotUsed }: Pick<AgentTakeoffConditionInfo, 'setsNotUsed'>) =>
  setsNotUsed?.length ? { setsNotUsed } : {}

/**
 * The row of `part`, a markup or its piece in one zone of each set. Measures by name, corrections
 * over them; an input's measure stays with the inputs, and a correction of a measure the part does
 * not give reads nothing.
 */
export function measuredRow(
  projectId: string,
  scope: TakeoffScope,
  part: AgentMarkupPart,
  condition: AgentTakeoffConditionInfo,
  corrections: readonly ProjectTakeoffCorrection[],
  conditions: readonly Pick<AgentTakeoffConditionInfo, 'id' | 'name'>[] = [],
  required?: ReadonlySet<string>,
  readOnly?: ReadonlySet<string>,
  /** Whether a work item with Priced by reaches it (`conditionPriced`). */
  priced = false,
  /**
   * WE3, WE10: what the corrections move each of the condition's formula fields by (a hosted part's
   * work items too), by lower-case name, as the port's one evaluator works them out on the row
   * (`rowFormulas`, `rowFormulaMoves` in the reader). Absent: the row's own reading of the
   * condition's formulas (`rowFormulaMoves`).
   */
  formulaMoves?: ReadonlyMap<string, number>,
): TakeoffRow {
  const hostCondition = conditions.find((entry) => entry.id === part.hostConditionId)
  // A condition keeps its host when the host is deleted, and then prices nothing at all.
  const hostGone =
    !hostCondition &&
    !!condition.hostConditionId &&
    conditions.length > 0 &&
    !conditions.some((entry) => entry.id === condition.hostConditionId)
  const zones = part.zones.map(({ setId, zoneId }) => ({ setId, zoneId }))
  const id = takeoffRowId({ kind: 'measured', scope, markupId: part.markupId, zones })
  const categories: Record<string, TakeoffValue<string>> = {}
  for (const entry of part.categories ?? [])
    if (!condition.setsNotUsed?.includes(entry.setId))
      categories[entry.setId] = valueOf(
        entry.value,
        entry.origin ? CATEGORY_ORIGINS[entry.origin] : 'none',
      )
  const inputs: Record<string, TakeoffValue<TakeoffInputValue>> = {}
  // The inputs the upgrade made are columns too (`quietInputs`); Thickness and Height are sizes already.
  const shown = [...(part.inputs ?? []), ...(part.quietInputs ?? []).filter(notSize)]
  for (const input of shown)
    inputs[input.fieldId] = withOverride(
      valueOf(input.value, rowInputOrigin(input.origin)),
      input.fieldId,
      condition,
    )
  const inputNames = shown.map((input) => input.name)
  const over = correctionsOver(
    rowCorrections(scope, part, corrections),
    formulaMoves ? () => formulaMoves : rowFormulaMoves(condition.formulas, part),
  )
  const measures: Record<string, TakeoffValue<number>> = {}
  for (const measure of part.measures ?? []) {
    if (inputNames.some((name) => sameMeasureName(name, measure.name))) continue
    const fix = over(measure.name, measure.value)
    measures[measure.name] = fix
      ? correctedValue(fix, measure.value)
      : valueOf(measure.value, 'measured')
  }
  // The workbook's columns are the same list (WB47): a condition's formulas with the measures.
  for (const formula of part.formulas ?? []) {
    if (measures[formula.name]) continue
    const fix = over(formula.name, formula.value)
    measures[formula.name] = fix
      ? correctedValue(fix, formula.value)
      : valueOf(formula.value, 'measured')
  }
  // WE36: a hosted part's work items, worked out as one of its host's rows, stand over its own.
  const hosted = part.hostConditionId ? (part.hostedWorkItems ?? []) : []
  for (const item of hosted) {
    for (const held of Object.keys(measures))
      if (held !== item.name && sameMeasureName(held, item.name)) delete measures[held]
    const fix = over(item.name, item.value)
    measures[item.name] = fix ? correctedValue(fix, item.value) : valueOf(item.value, 'measured')
  }
  // takeoff-fields.md F20: the part's fields; a source that gives none leaves the row without.
  const fields = part.fields
    ? correctedCells(hostedCells(rowFieldsOf(part, readOnly), hosted), measures)
    : undefined
  const repeat = partRepeat(part)
  return {
    id,
    ...rowBase(projectId, condition, false, priced),
    ...(hostCondition ? { hostCondition: { id: hostCondition.id, name: hostCondition.name } } : {}),
    ...(hostGone ? { hostGone: true as const } : {}),
    source: {
      kind: 'measured',
      scope,
      markupId: part.markupId,
      pageId: part.pageId,
      ...(part.sheetId ? { sheetId: part.sheetId } : {}),
      zones,
      ...(part.seamPieces ? { pieces: part.seamPieces.map((piece) => piece.markupId) } : {}),
    },
    label: splitLabel(part.label ?? condition.name, part),
    categories,
    ...setsNotUsedOf(condition),
    measures,
    inputs,
    ...(fields ? { fields } : {}),
    ...(repeat !== 1 ? { repeat } : {}),
    ...rowSizes(condition, inputs, fields, required),
    ...(part.unconfirmed ? { unconfirmed: true as const } : {}),
  }
}

/**
 * The row of hand row `hand`, of `condition`; `sets` are the scope's `zoneSets`. `fields`: the
 * tab's field columns, every one present on the row (null where none), as sets are. `priced`: a
 * work item with Priced by reaches it (`conditionPriced`).
 */
export function handRow(
  projectId: string,
  hand: ProjectHandRow,
  condition: AgentTakeoffConditionInfo,
  sets: AgentTakeoffConditions['zoneSets'],
  fields?: readonly TakeoffSetupField[],
  priced = false,
  /**
   * WE3, WE10: the condition's formula fields on this row, as the port's one evaluator works them
   * out from its typed measures and values (`rowFormulas`): measures of the row where it types none
   * of the name, and its formula cells. Absent: none worked out.
   */
  formulas?: readonly { name: string; value: number | null }[],
): TakeoffRow {
  const categories: Record<string, TakeoffValue<string>> = {}
  for (const { id } of sets) {
    if (condition.setsNotUsed?.includes(id)) continue
    const own = hand.categories?.[id]
    categories[id] =
      own !== undefined
        ? valueOf(own, 'row')
        : valueOf(condition.categoryDefaults?.[id] ?? null, 'condition')
  }
  const inputs: Record<string, TakeoffValue<TakeoffInputValue>> = {}
  for (const field of condition.inputFields ?? []) {
    const own = hand.inputs?.[field.id]
    const defaultFrom = inputDefaultsFrom(condition, field.id)
    const { value, origin } = orderedInputValue({ field, own, defaultFrom })
    inputs[field.id] = withOverride(valueOf(value, rowInputOrigin(origin)), field.id, condition)
  }
  const measures: Record<string, TakeoffValue<number>> = {}
  // A row saved with a Depth holds it under that name; it is the Thickness column's.
  for (const [name, measure] of Object.entries(hand.measures ?? {}))
    measures[
      name.trim().toLowerCase() === OLD_DEPTH_NAME.toLowerCase() ? FIXED_INPUT_NAMES.depthMm : name
    ] = valueOf(measure.value, 'row')
  // A formula reads the row's own measure of its name first, so one typed stands.
  for (const formula of formulas ?? [])
    if (!Object.keys(measures).some((name) => sameMeasureName(name, formula.name)))
      measures[formula.name] = valueOf(formula.value, 'condition')
  const rowFields = fields?.length
    ? handFormulaCells(
        handRowFields(fields, hand.fields, condition.fieldDefaults as never),
        formulas ?? [],
      )
    : undefined
  return {
    id: takeoffRowId({ kind: 'hand', handRowId: hand.id }),
    ...rowBase(projectId, condition, true, priced),
    source: { kind: 'hand', handRowId: hand.id, scope: hand.scope },
    label: hand.note || 'Hand row',
    categories,
    ...setsNotUsedOf(condition),
    measures,
    inputs,
    ...(rowFields ? { fields: rowFields } : {}),
    // A hand row holds no field value of its own yet (`handRowFields`), so none is asked for.
    ...rowSizes(condition, inputs, rowFields),
  }
}

/** A category set of an element across its scopes: one column, whatever the ids. */
export interface TakeoffSetupSet {
  key: string
  name: string
  /** The set's id in each scope. */
  ids: readonly string[]
  values: readonly string[]
  /** The Levels set (WB59). */
  severalValues?: true
  /**
   * Each value's "Labor factor" property, by value name, the first scope's; what an estimate starts
   * a new value's labor factor from. Absent: none has one.
   */
  laborFactors?: Readonly<Record<string, number>>
}

/** An input field of an element across its conditions: one column, by name. */
export interface TakeoffSetupInput {
  key: string
  name: string
  kind: AgentConditionInputField['kind']
  choices?: readonly string[]
  /** The field's id in each condition. */
  ids: readonly string[]
}

/** What the grid needs beside an element's rows (not in the contract's answer). */
export interface TakeoffElementSetup {
  /** The tab's families, in the tree's order, for a tab with nothing in it yet. Absent: none. */
  families?: readonly { id: string; name: string; depth: number }[]
  sets: readonly TakeoffSetupSet[]
  inputs: readonly TakeoffSetupInput[]
  /**
   * takeoff-fields.md F20: the tab's field columns, in the field list's order, Repeat last. Absent:
   * a project not upgraded (no scope gives a field list), whose sets and inputs are its columns.
   */
  fields?: readonly TakeoffSetupField[]
  /** Its sets' length properties by name, which show as columns and name no unit of their own. */
  lengthProperties?: readonly string[]
  /** Its sets' number and length properties by name: a place's value, which adds up to nothing. */
  placeProperties?: readonly string[]
  /** Its conditions' Formulas by name (WB48), which show as columns of the rows' measures. */
  formulas?: readonly { name: string; formula: string; quantity?: string }[]
  /** Its conditions, in order: what a new hand row can be tied to. */
  conditions: readonly {
    scope: TakeoffScope
    id: string
    name: string
    kind: string
    /** A work item with Priced by reaches it (`conditionPriced`; WE23). */
    priced: boolean
    /** Every PDF's Default of its kind, which stays out of families. */
    seeded?: true
    /** WB75: the family it reads in, labelled; absent: none. */
    family?: { id: string; name: string }
    /** This condition's own Formulas, as the export's lists show them. */
    formulas?: readonly { name: string; formula: string; quantity?: string }[]
    /**
     * What its work items' lines are classed as, its nearest family's class record
     * (`AgentTakeoffConditionInfo.classRecord`; `WorkItemRowRead.classRecord`). Absent: none.
     */
    classRecord?: WorkItemClassRecord
  }[]
}

/**
 * `rows` with each row that belongs to a condition after that condition's own (WB51), so a tab reads
 * a wall, then its blockouts. Stable, and the same rows when none belongs to one.
 */
export function rowsUnderHosts<T extends Pick<TakeoffRow, 'hostCondition' | 'condition'>>(
  rows: readonly T[],
): T[] {
  if (!rows.some((row) => row.hostCondition)) return [...rows]
  const own = rows.filter((row) => !row.hostCondition)
  const lastOf = new Map(own.map((row, at) => [row.condition.id, at]))
  const hosted = new Map<string, T[]>()
  for (const row of rows) {
    if (!row.hostCondition) continue
    const list = hosted.get(row.hostCondition.id)
    if (list) list.push(row)
    else hosted.set(row.hostCondition.id, [row])
  }
  const out: T[] = []
  const place = (hostId: string) => {
    for (const row of hosted.get(hostId) ?? []) out.push(row)
    hosted.delete(hostId)
  }
  own.forEach((row, at) => {
    out.push(row)
    if (lastOf.get(row.condition.id) === at) place(row.condition.id)
  })
  // A host with no row of its own: its rows together, last, in the order they first came.
  for (const hostId of [...hosted.keys()]) place(hostId)
  return out
}

/**
 * The setup of an element: its conditions, and the sets of each of their scopes. `fields`: each
 * scope's field list and folders (F20), with what the tab hides; absent: no field columns.
 */
export function elementSetup(
  conditions: readonly ScopedCondition[],
  zoneSets: ReadonlyMap<string, readonly TakeoffZoneSetInfo[]>,
  fields?: {
    scopes: ReadonlyMap<string, Omit<TakeoffTabScopeFields, 'conditions'>>
    hidden?: TakeoffTabHidden
  },
): TakeoffElementSetup {
  const sets = new Map<
    string,
    {
      name: string
      ids: Set<string>
      values: Set<string>
      severalValues?: true
      laborFactors?: Record<string, number>
    }
  >()
  const inputs = new Map<string, TakeoffSetupInput & { ids: string[]; choices?: string[] }>()
  const scopes = new Set<string>()
  const lengthProperties = new Set<string>()
  const placeProperties = new Set<string>()
  for (const { scope, condition } of conditions) {
    if (!scopes.has(scope.id)) {
      scopes.add(scope.id)
      for (const set of zoneSets.get(scope.id) ?? []) {
        // A tab shows a set one of its conditions uses (TK28).
        const used = conditions.some(
          (entry) => entry.scope.id === scope.id && !entry.condition.setsNotUsed?.includes(set.id),
        )
        if (!used) continue
        for (const property of set.properties ?? []) {
          if (property.kind === 'length') lengthProperties.add(property.name)
          if (property.kind === 'length' || property.kind === 'number')
            placeProperties.add(property.name)
        }
        const key = set.templateId ?? fold(set.name)
        const entry = sets.get(key) ?? { name: set.name, ids: new Set(), values: new Set() }
        entry.ids.add(set.id)
        for (const value of set.values ?? []) {
          entry.values.add(value.name)
          const factor = laborFactorOf(value.properties)
          if (factor !== undefined && entry.laborFactors?.[value.name] === undefined)
            (entry.laborFactors ??= {})[value.name] = factor
        }
        if (set.severalValues) entry.severalValues = true
        sets.set(key, entry)
      }
    }
    for (const field of [
      ...(condition.inputFields ?? []),
      ...(condition.quietInputFields ?? []).filter(notSize),
    ]) {
      const key = fold(field.name)
      const entry = inputs.get(key)
      if (!entry) {
        inputs.set(key, {
          key,
          name: field.name,
          kind: field.kind,
          ...(field.choices ? { choices: [...field.choices] } : {}),
          ids: [field.id],
        })
        continue
      }
      if (!entry.ids.includes(field.id)) entry.ids.push(field.id)
      for (const choice of field.choices ?? [])
        if (!entry.choices?.includes(choice)) (entry.choices ??= []).push(choice)
    }
  }
  const fieldColumns = fields
    ? elementFields(
        [...fields.scopes].map(([scopeId, entry]) => ({
          ...entry,
          conditions: conditions
            .filter(({ scope }) => scope.id === scopeId)
            .map(({ condition }) => condition),
        })),
        fields.hidden,
      )
    : []
  return {
    ...(fields ? { fields: fieldColumns } : {}),
    sets: [...sets].map(([key, set]) => ({
      key,
      name: set.name,
      ids: [...set.ids],
      values: [...set.values],
      ...(set.severalValues ? { severalValues: true as const } : {}),
      ...(set.laborFactors ? { laborFactors: { ...set.laborFactors } } : {}),
    })),
    inputs: [...inputs.values()],
    ...(lengthProperties.size ? { lengthProperties: [...lengthProperties] } : {}),
    ...(placeProperties.size ? { placeProperties: [...placeProperties] } : {}),
    formulas: [
      ...new Map(
        conditions
          .flatMap(({ condition }) => condition.formulas ?? [])
          .reverse()
          .map((formula) => [fold(formula.name), formula]),
      ).values(),
    ].reverse(),
    conditions: conditions.map(({ scope, condition }) => ({
      scope,
      id: condition.id,
      name: condition.name,
      kind: condition.kind,
      priced: conditionPriced(
        fields?.scopes.get(scope.id)?.fields ?? [],
        fields?.scopes.get(scope.id)?.folders ?? [],
        condition,
      ),
      ...(condition.seeded ? { seeded: true as const } : {}),
      ...(condition.formulas?.length ? { formulas: condition.formulas } : {}),
    })),
  }
}

/**
 * The level of a row in the Levels set of `setup` (WB53, WB59), null where there is none: rows by
 * level are a view, so a wall on three levels reads as three rows, each a whole copy of the wall.
 */
export function rowLevel(
  row: Pick<TakeoffRow, 'categories' | 'fields'>,
  setup: Pick<TakeoffElementSetup, 'sets' | 'fields'>,
): string | null {
  // takeoff-fields.md F11: Levels is a choice field of several values, copies mode.
  for (const field of setup.fields ?? [])
    if (field.ids.includes(LEVELS_FIELD_ID))
      for (const id of field.ids) {
        const value = row.fields?.[id]?.value
        if (typeof value === 'string' && value) return value
        if (Array.isArray(value) && value.length === 1) return String(value[0])
      }
  for (const set of setup.sets)
    if (set.severalValues)
      for (const id of set.ids) {
        const value = row.categories[id]?.value
        if (value) return value
      }
  return null
}

/** `measures` of several conditions added by name; a name of two quantities adds nothing. */
export function addMeasureTotals(
  into: Map<string, TakeoffMeasureTotal>,
  measures: readonly TakeoffMeasureTotal[],
): void {
  for (const measure of measures) {
    const key = fold(measure.name)
    const held = into.get(key)
    if (!held) into.set(key, { ...measure })
    else if (held.quantity === measure.quantity)
      into.set(key, {
        ...held,
        value:
          held.value === null && measure.value === null
            ? null
            : (held.value ?? 0) + (measure.value ?? 0),
      })
  }
}
