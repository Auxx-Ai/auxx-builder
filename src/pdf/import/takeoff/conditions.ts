/**
 * The shared takeoff setup of a takeoff package: conditions as measurement types of the takeoff
 * kinds, folders, category sets and layers, built once with fixed ids so the same setup goes into
 * the template and into every document of the import. Pure.
 *
 * | Package                          | PDF                                                        |
 * | -------------------------------- | ---------------------------------------------------------- |
 * | linear                           | `measure-polylength`; Height → `quantities.heightMm`;     |
 * |                                  | Thickness > 0 → `drawAs: 'band'` with `thicknessMm`        |
 * | area                             | `measure-area`; Thickness → `quantities.depthMm`; Height   |
 * |                                  | → `quantities.heightMm`; a Perimeter slot → Perimeter from |
 * |                                  | Total (holes count, as the package measures)               |
 * | count, round with a width        | `measure-count`, `countShape: 'round'`, diameter = width   |
 * | count, square with a width       | `countShape: 'rectangular'`, width = length = width        |
 * | count, rectangular, both sizes   | `countShape: 'rectangular'`, width, length = depth         |
 * | count otherwise                  | `measure-count`, symbol (Height dropped)                   |
 * | color                            | stroke, text color, an area's fill                         |
 * | folder (OST condition type)      | a top-level `PdfTakeoffFolder`                             |
 * | category set (OST areas)         | a choice field with its values in order (`PdfField`,       |
 * |                                  | takeoff-fields.md F1, F21: splits rows)                    |
 * | layer                            | a markup layer (visibility; locks dropped)                 |
 *
 * Names are made unique deterministically: conditions per kind, folders, sets, values and layers
 * (trimmed, case-insensitive), the later ones in package order taking " (2)", " (3)"….
 */
import { adoptOneList } from '../../model/condition-inputs'
import type { PkgCondition, PkgQuantitySlot, TakeoffPackage } from '../../../import/takeoff-package'
import { MM_PER_INCH } from '../../../units/length'
import { DEFAULT_MARKUP_LAYERS, type PdfMarkupLayer } from '../../model/document'
import { DEFAULT_MARKUP_LAYER_ID } from '../../model/markup'
import type { PdfMeasurementKind } from '../../model/measurement'
import { giveBandFill } from '../../takeoff/swatches'
import {
  defaultMeasurementType,
  type PdfCountQuantity,
  type PdfMeasurementType,
} from '../../model/measurement-type'
import type { PdfTakeoffFolder } from '../../model/takeoff'
import type { PdfCondition } from '../../model/takeoff-tree'
import { PROTECTED_MEASURE_FIELD_NAMES, type PdfField, REPEAT_FIELD } from '../../model/field'

/** The layer texts and dimensions go on (OI9). */
export const OST_ANNOTATIONS_LAYER_NAME = 'OST annotations'

/** Why a condition was imported with less than the package says (for the report). */
export interface TakeoffConditionNote {
  conditionKey: string
  name: string
  message: string
}

/** A condition's non-zero prices, not imported without a cost book (OI11). */
export interface TakeoffConditionPrices {
  conditionKey: string
  name: string
  material: number
  labor: number
  sub: number
  /** How the source showed quantity 1 (`ft`, `sq ft`, `ea`…), the unit the prices are per. */
  perUnit: string | null
}

/** The shared setup, ids by package key. */
export interface TakeoffSetup {
  conditions: PdfCondition[]
  folders: PdfTakeoffFolder[]
  /**
   * The package's category sets as project fields: choice fields on the sets' ids, choices in
   * order, splitting rows (F21), so a markup's values by set id are its `fields`.
   */
  fields: PdfField[]
  /** The package's layers in use and, with annotations, "OST annotations"; not the default layer. */
  layers: PdfMarkupLayer[]
  ids: TakeoffSetupIds
  notes: TakeoffConditionNote[]
  prices: TakeoffConditionPrices[]
  /** Names changed to be unique: `{ kind, from, to }`. */
  renamed: { what: string; from: string; to: string }[]
  /** Condition notes (`PkgCondition.notes`) the PDF has no field for. */
  droppedNotes: { name: string; notes: string }[]
}

/** Package keys to PDF ids and names. */
export interface TakeoffSetupIds {
  /** Condition key → measurement type id. */
  conditions: Map<string, string>
  folders: Map<string, string>
  /** Category set key → zone set id. */
  sets: Map<string, string>
  /** `<set key>\u0000<value key>` → the value's name. */
  values: Map<string, string>
  layers: Map<string, string>
  /** The "OST annotations" layer id, or null without annotations. */
  annotationsLayer: string | null
}

export const categoryValueKey = (setKey: string, valueKey: string): string =>
  `${setKey}\u0000${valueKey}`

/** Unique names (trimmed, case-insensitive), " (n)" added to later repeats. */
export function uniqueNamer(taken: Iterable<string> = []) {
  const used = new Set([...taken].map((name) => name.trim().toLowerCase()))
  return (name: string, fallback: string): string => {
    const base = name.trim() || fallback
    let candidate = base
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})`
    used.add(candidate.toLowerCase())
    return candidate
  }
}

const mm = (inches: number) => inches * MM_PER_INCH
const positive = (value: number) => Number.isFinite(value) && value > 0

const KIND: Readonly<Record<PkgCondition['kind'], PdfMeasurementKind>> = {
  linear: 'measure-polylength',
  area: 'measure-area',
  count: 'measure-count',
}

/** The sized count quantities in a count's slots (OST Quantity 2 and 3), completed to two. */
function countQuantitiesOf(
  slots: PkgCondition['quantities'],
): [PdfCountQuantity, PdfCountQuantity] | undefined {
  const chosen: PdfCountQuantity[] = []
  for (const slot of slots) {
    if (slot?.measure === 'volume' && !chosen.includes('volume')) chosen.push('volume')
    if (slot?.measure === 'contact-area' && !chosen.includes('contact-area'))
      chosen.push('contact-area')
  }
  if (!chosen.length) return undefined
  for (const other of ['contact-area', 'volume', 'footprint-area', 'perimeter'] as const)
    if (chosen.length < 2 && !chosen.includes(other)) chosen.push(other)
  return [chosen[0] as PdfCountQuantity, chosen[1] as PdfCountQuantity]
}

const usesMeasure = (condition: PkgCondition, ...measures: string[]) =>
  condition.quantities.some(
    (slot: PkgQuantitySlot | null) => slot !== null && measures.includes(slot.measure),
  )

/**
 * One condition as a measurement type (the mapping table above); notes say what was left out.
 */
export function conditionType(
  condition: PkgCondition,
  id: string,
  name: string,
  folderId: string | undefined,
  order: number,
  notes: TakeoffConditionNote[],
): PdfCondition {
  const kind = KIND[condition.kind]
  const type = defaultMeasurementType(kind)
  const note = (message: string) =>
    notes.push({ conditionKey: condition.key, name: condition.name, message })
  const color = condition.color
  type.id = id
  type.name = name
  type.order = order
  if (folderId) type.folderId = folderId
  type.style = {
    ...type.style,
    strokeColor: color,
    fillColor: kind === 'measure-area' ? color : null,
  }
  type.textColor = color
  const quantities: PdfMeasurementType['quantities'] = {}
  if (condition.kind === 'linear') {
    if (positive(condition.heightIn)) quantities.heightMm = mm(condition.heightIn)
    if (positive(condition.thicknessIn)) {
      type.drawAs = 'band'
      type.thicknessMm = mm(condition.thicknessIn)
      giveBandFill(type)
    } else if (usesMeasure(condition, 'volume'))
      note('Volume needs a thickness; the condition has none, so it shows no volume.')
    if (usesMeasure(condition, 'both-faces-area'))
      note('OST’s wall area counts both faces: twice the Wall area shown here.')
  } else if (condition.kind === 'area') {
    if (positive(condition.thicknessIn)) quantities.depthMm = mm(condition.thicknessIn)
    if (positive(condition.heightIn)) quantities.heightMm = mm(condition.heightIn)
    // The package's perimeter counts every loop, holes included (`takeoffQuantities`).
    if (usesMeasure(condition, 'perimeter')) quantities.perimeterFrom = 'total'
  } else {
    const shape = condition.countShape
    const w = condition.widthIn
    const d = condition.depthIn
    if (shape === 'round' && positive(w)) {
      type.countShape = 'round'
      type.countDiameterMm = mm(w)
    } else if (shape === 'square' && positive(w)) {
      type.countShape = 'rectangular'
      type.countWidthMm = mm(w)
      type.countLengthMm = mm(w)
    } else if (shape === 'rectangular' && positive(w) && positive(d)) {
      type.countShape = 'rectangular'
      type.countWidthMm = mm(w)
      type.countLengthMm = mm(d)
    } else if (shape) note(`A ${shape} count without its size is imported as a symbol count.`)
    if (type.countShape) {
      if (positive(condition.heightIn)) quantities.heightMm = mm(condition.heightIn)
      const chosen = countQuantitiesOf(condition.quantities)
      if (chosen) type.countQuantities = chosen
    } else if (positive(condition.heightIn))
      note('A symbol count has no height; the height is not imported.')
  }
  for (const [slot, quantity] of condition.quantities.entries())
    if (quantity?.measure.startsWith('unknown:'))
      note(`Quantity ${slot + 1} (OST code ${quantity.measure.slice(8)}) is not decoded.`)
  type.quantities = quantities
  adoptOneList(type)
  return type as PdfCondition
}

/** The shared setup of `pkg` with new ids from `newId`. */
export function takeoffSetup(pkg: TakeoffPackage, newId: () => string): TakeoffSetup {
  const renamed: TakeoffSetup['renamed'] = []
  const unique = (what: string, namer: ReturnType<typeof uniqueNamer>, name: string) => {
    const to = namer(name, what)
    if (to !== name) renamed.push({ what, from: name, to })
    return to
  }
  const ids: TakeoffSetupIds = {
    conditions: new Map(),
    folders: new Map(),
    sets: new Map(),
    values: new Map(),
    layers: new Map(),
    annotationsLayer: null,
  }

  // Folders: OST condition types, in package order (OI3).
  const folderNames = uniqueNamer()
  const folders: PdfTakeoffFolder[] = pkg.folders.map((folder, order) => {
    const id = newId()
    ids.folders.set(folder.key, id)
    return { id, name: unique('Family', folderNames, folder.name), parentId: null, order }
  })

  // Category sets: OST areas (OI2) as choice fields, values in order. A field may not take a
  // measure's or Repeat's name: OST's "Area" becomes "Area (2)".
  const setNames = uniqueNamer([...PROTECTED_MEASURE_FIELD_NAMES, REPEAT_FIELD.name])
  const fields: PdfField[] = pkg.categorySets.map((set, order) => {
    const id = newId()
    ids.sets.set(set.key, id)
    const valueNames = uniqueNamer()
    const choices = set.values.map((value) => {
      const name = unique(`${set.name} value`, valueNames, value.name)
      ids.values.set(categoryValueKey(set.key, value.key), name)
      return { id: newId(), name }
    })
    return {
      id,
      name: unique('Category set', setNames, set.name),
      kind: 'choice',
      order,
      choices,
      splitRows: true,
    }
  })

  // Layers: those conditions, markups or annotations use; the default layer's name is taken.
  const used = new Set<string>()
  for (const condition of pkg.conditions) if (condition.layerKey) used.add(condition.layerKey)
  for (const markup of pkg.markups) if (markup.layerKey) used.add(markup.layerKey)
  const layerNames = uniqueNamer(DEFAULT_MARKUP_LAYERS.map((layer) => layer.name))
  const layers: PdfMarkupLayer[] = []
  for (const layer of pkg.layers) {
    if (!used.has(layer.key)) continue
    const id = newId()
    ids.layers.set(layer.key, id)
    layers.push({ id, name: unique('Layer', layerNames, layer.name), visible: layer.visible })
  }
  if (pkg.annotations.length) {
    const id = newId()
    ids.annotationsLayer = id
    layers.push({
      id,
      name: unique('Layer', layerNames, OST_ANNOTATIONS_LAYER_NAME),
      visible: true,
    })
  }

  // Conditions: in package order within each folder, after the folders at the top level.
  const notes: TakeoffConditionNote[] = []
  const prices: TakeoffConditionPrices[] = []
  const droppedNotes: TakeoffSetup['droppedNotes'] = []
  const conditionNames = new Map<PdfMeasurementKind, ReturnType<typeof uniqueNamer>>()
  const orders = new Map<string, number>()
  const conditions = pkg.conditions.map((condition) => {
    const kind = KIND[condition.kind]
    const namer = conditionNames.get(kind) ?? uniqueNamer()
    conditionNames.set(kind, namer)
    const name = unique('Condition', namer, condition.name)
    const folderId = condition.folderKey ? ids.folders.get(condition.folderKey) : undefined
    const parent = folderId ?? ''
    const order = orders.get(parent) ?? (folderId ? 0 : folders.length)
    orders.set(parent, order + 1)
    const id = newId()
    ids.conditions.set(condition.key, id)
    if (condition.prices) {
      const { material, labor, sub } = condition.prices
      prices.push({
        conditionKey: condition.key,
        name,
        material,
        labor,
        sub,
        perUnit: condition.quantities[0]?.displayUnit ?? null,
      })
    }
    if (condition.notes?.trim()) droppedNotes.push({ name, notes: condition.notes.trim() })
    return conditionType(condition, id, name, folderId, order, notes)
  })
  return { conditions, folders, fields, layers, ids, notes, prices, renamed, droppedNotes }
}

/** The layer a markup of a package goes on: its own, its condition's, else the default. */
export function markupLayerId(
  ids: TakeoffSetupIds,
  markupLayerKey: string | null,
  conditionLayerKey: string | null,
): string {
  const key = markupLayerKey ?? conditionLayerKey
  return (key && ids.layers.get(key)) || DEFAULT_MARKUP_LAYER_ID
}
