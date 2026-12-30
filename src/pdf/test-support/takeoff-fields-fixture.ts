/**
 * Tests only: the takeoff fields fixture builder. Tests describe takeoff data in the compact model
 * from before fields (a condition's `inputFields`, `formulas` and `inputDefaults`, category sets,
 * values by hand in `inputValues` and `categories`), and this writes it as current-format records:
 * one list of fields (`records.fields`) and the values they hold (`fields`, `zoneFields`,
 * `fieldDefaults`). It is not an upgrade: it reads no saved file and stamps no version, and nothing
 * in production imports it (it was the PDF 74 to 75 conversion, kept here for the fixtures that use
 * its description).
 *
 * `moveOntoFields` is the entry point for a fixture (`oldModel` types the compact description);
 * `takeoffToFields` is the whole conversion of a records object.
 *
 * The conversion, as it was specified:
 * **What converts** (M5):
 * - a category set becomes a choice field **with the set's id**, so a Lines by, a Summary breakdown
 *   or a Markups List column that names the set names the field; its value records become choices
 *   (colour, pattern, template id, and their property values as what each brings, F7), and every
 *   name a zone, a hand value, a default, an edge tag or a view uses becomes a choice too. Its
 *   `usedBy`, `byView`, `appliesTo` and `templateLink` carry over; `severalValues` is copies mode
 *   (F11, Levels) and a set that applies to edges is tags mode (edge tags). Former categories split
 *   rows (F21).
 * - a set property, a condition's or a family's input and a Formula become one field per name and
 *   kind (M2, M3): the same name (case-insensitive), kind, quantity and choices make one field used
 *   by every family that had one, each keeping its own default. Where they differ, or the name is a
 *   category's or a measure's, each is named for its owners ("Thickness (Walls)") and the Formulas
 *   of those owners are rewritten to the new name. **Ids stay:** a field keeps one of its sources'
 *   ids, a fixed input's (`FIXED_INPUT_IDS`) first, then an input's, a Formula's, a property's, each
 *   kind in id order; every value and default of the others is remapped to it. A member PDF and its
 *   project holding the same sources agree.
 * - a Summary breakdown level of a set (`zone-set`) becomes a level of its field (`field`); a zone
 *   filter's `setId` (Summary and Markups List) is `fieldId`; a label's `[zone:<set>]` and
 *   `[zone:<set>:<property>]` are `[field:<id>]`; a form link's zone value is `zoneField`.
 * - Depth, Height, Deduct and Waste keep their fixed ids (`FIXED_INPUT_IDS`, `input-depth`…).
 * - a Formula is a formula default (F4) of its condition or family; an input's default, a
 *   condition's value of its family's input (`inputDefaults`) and a category default are constant
 *   defaults (`fieldDefaults`); `zoneOptOut` is `fieldZoneOptOut`, with the fields the sets' properties
 *   became (and Repeat, for the set whose multiplier it is: TF6); what the drawing reads
 *   (`drawFrom`) names the field, which is marked `drawingReads` (F8).
 * - the multiplier of the first set (in set order) that has one becomes the Repeat field (M4, F18):
 *   a zone's value, a value record's (what the value brings). Another set's multiplier is dropped.
 * - values by hand (`categories`, `moreCategories`, `inputValues`) on an object and a count's item
 *   group, and edge tags on an edge, become `fields`; a zone's `categories` and `values` become
 *   `zoneFields`. A value of a field with several values is a list of names by hand, one name on a
 *   zone or as a default.
 *
 * **What is dropped** (M1), each listed once in the notes: text properties, multipliers but one, a
 * multiplier's value outside every zone, values naming a set or input the document lacks, what the
 * drawing reads from a missing input, a zone value of a field the drawing reads, inputs' links to
 * cost book variables (pricing reads fields, F13), and a zone left with no value.
 *
 * Conditions are first put in the one list of inputs (`convertCondition` with `force`), so Depth,
 * Height, Deduct and Waste and the preset Formulas convert with the rest. A condition that cannot
 * (an input already named as a fixed field) keeps its fixed `quantities`.
 */
import {
  FIXED_INPUT_IDS,
  FIXED_INPUT_NAMES,
  OLD_DEPTH_NAME,
  convertObject,
} from '../../project-records/fixed-fields'
import type { PdfDocumentRecords } from '../model/document'
import type { PdfField } from '../model/field'
import type {
  PdfConditionFormula,
  PdfConditionInputField,
  PdfConditionInputValue,
} from '../model/measurement-type'
import type { PdfZoneSet } from '../model/zone'
import { convertCondition, fixedKeyOfInput, ownFixedFields } from './takeoff-conditions-fixture'

/**
 * The saved takeoff records the conversion reads and writes, raw (as saved; any of them absent):
 * a PDF's `records` or a project's `takeoff` section.
 */
export interface FieldsUpgradeRecords {
  zoneSets?: unknown[]
  measurementTypes?: unknown[]
  /** A project's `takeoff.conditions`. */
  conditions?: unknown[]
  takeoffFolders?: unknown[]
  markups?: unknown[]
  fields?: unknown[]
  /** A project's `takeoffRows.handRows`: their `inputs` and `categories` become `fields`. */
  handRows?: unknown[]
  [key: string]: unknown
}

/** What the conversion gives: the records in the new shape and the "What changed" lines (M1). */
export interface FieldsUpgradeResult {
  records: FieldsUpgradeRecords
  /** One line per thing dropped or merged ("Thickness (Walls) and Thickness (Slabs) were kept apart."). */
  notes: string[]
}

/** As `REPEAT_FIELD_ID` (`src/pdf/model/field.ts`, F18); `fields-upgrade.test.ts` holds them equal. */
export const UPGRADE_REPEAT_FIELD_ID = 'field:repeat'

/**
 * The names a project field may not take (`MEASURE_FIELD_NAMES` and `REPEAT_FIELD.name`); the test
 * holds them equal.
 */
export const UPGRADE_BUILT_IN_FIELD_NAMES: readonly string[] = [
  'Area',
  'Length',
  'Perimeter',
  'Count',
  'Object Area',
  'Object Length',
  'Object Perimeter',
  'Object Count',
  'Repeat',
]

/** The keys the conversion removes from a condition (and a family, those it has). */
export const UPGRADED_CONDITION_KEYS = [
  'categoryDefaults',
  'zoneOptOut',
  'inputFields',
  'formulas',
  'ownInputFields',
  'inputDefaults',
  'ownFormulas',
] as const

/** The family fields (`PDF_FAMILY_FIELDS`) that no longer exist once converted. */
const UPGRADED_FAMILY_FIELDS: readonly string[] = ['categoryDefaults', 'inputFields', 'formulas']

type Raw = Record<string, unknown>
type Kind = 'choice' | 'number' | 'length' | 'boolean'

const isRaw = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
/** As `categoryKey`: trimmed, case-insensitive. */
const keyOf = (name: string): string => name.trim().toLowerCase()

const TAKEOFF_KINDS: readonly string[] = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
]
const INPUT_KINDS: readonly string[] = ['number', 'length', 'choice', 'boolean']
const BUILT_IN_KEYS = new Set(UPGRADE_BUILT_IN_FIELD_NAMES.map(keyOf))

/** A short id made from `text` (32 bits, base 36): the same text, the same id. */
export function upgradeHashId(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36).padStart(7, '0')
}

/** Who holds a source: its words in a kept-apart name, and the families it is used by. */
interface Owner {
  label: string
  /** Folder ids; null: every family. */
  usedBy: readonly string[] | null
}

/** One input, property or Formula that becomes (part of) a field. */
interface Source {
  name: string
  kind: Kind
  /** `number` only: what it measures (a Formula's quantity), never `number`. */
  quantity?: string
  /** `choice` only. */
  choices?: string[]
  required: boolean
  owner: Owner
  /** A set property's value outside every zone. */
  default?: unknown
  /** The id it had: an input's, a Formula's or a property's; one of them becomes the field's. */
  originId: string
  origin: 'input' | 'formula' | 'property'
  group?: Group
}

/** The sources of one field (M2): the same name, kind, quantity and choices. */
interface Group {
  key: string
  sources: Source[]
  id: string
  name: string
  field: Raw
}

/** A condition or a family, with what it holds itself. */
interface Holder {
  raw: Raw
  owner: Owner
  /** A condition's families, nearest first; empty for a family. */
  families: Holder[]
  /** Its own inputs by id (a condition's inherited ones are its family's). */
  inputs: Map<string, { source: Source; input: Raw }>
  formulas: { source: Source; entry: Raw }[]
  /** Whether a condition takes `field` from a family (`familyGives` in `fixed-fields.ts`). */
  inherits(field: string): boolean
}

/** The kind and quantity of a Formula's field: a length stays a length, others are numbers. */
function formulaKind(entry: Raw): { kind: Kind; quantity?: string } {
  const quantity = textOf(entry.quantity)
  if (quantity === 'length') return { kind: 'length' }
  return quantity && quantity !== 'number' ? { kind: 'number', quantity } : { kind: 'number' }
}

const groupKey = (source: Source): string =>
  [
    keyOf(source.name),
    source.kind,
    source.quantity ?? '',
    [...new Set((source.choices ?? []).map(keyOf))].sort().join('\u0001'),
  ].join('\u0000')

/** `value` as a value of `field` (a choice by its name, several as names), or undefined. */
function fieldValueOf(field: Raw, value: unknown, several: boolean): unknown {
  switch (field.kind) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined
    case 'length':
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined
    case 'choice': {
      const names = (Array.isArray(value) ? value : [value]).map(textOf).filter(Boolean)
      // The first spelling of a name counts (`Exposed` over a later `exposed`).
      const firsts = new Map<string, string>()
      for (const name of names) if (!firsts.has(keyOf(name))) firsts.set(keyOf(name), name)
      const unique = [...firsts.values()]
      if (!unique.length) return undefined
      if (field.several !== undefined && several) return unique
      return unique[0]
    }
    default:
      return undefined
  }
}

/** `text` with each `[name]` that `renames` holds written as its new name (F4 formulas). */
function renameReferences(text: string, renames: ReadonlyMap<string, string>): string {
  if (!renames.size) return text
  return text.replace(/\[([^\]]+)\]/g, (whole, name: string) => {
    const next = renames.get(keyOf(name))
    return next === undefined ? whole : `[${next}]`
  })
}

/**
 * Converts `records` to fields (M1 to M5): sets to choice fields, edge-tag sets to tags fields,
 * Levels to copies fields, properties and inputs merged by name and kind (M2, M3) with each
 * family's default kept, Formulas to formula defaults, multipliers to Repeat (M4), `usedBy` carried,
 * `splitRows` on for former categories and off for former choice inputs (F21). Records that hold
 * `fields` already are given back as they are. A new object; `records` is not changed.
 */
export function takeoffToFields(records: FieldsUpgradeRecords): FieldsUpgradeResult {
  if (Array.isArray(records.fields)) return { records: { ...records }, notes: [] }
  const notes: string[] = []
  const note = (line: string) => {
    if (!notes.includes(line)) notes.push(line)
  }

  // ── The one list of inputs first, so the fixed sizes convert with the rest ──────
  const originalMarkups = listOf(records.markups)
  const ownFixed = ownFixedFields(originalMarkups)
  const folders: unknown[] = listOf(records.takeoffFolders).map((folder) =>
    isRaw(folder) && isRaw(folder.family) ? { ...folder, family: { ...folder.family } } : folder,
  )
  const toOneList = (type: unknown) =>
    isRaw(type)
      ? {
          ...convertCondition(
            type,
            folders,
            typeof type.id === 'string' ? ownFixed.get(type.id) : undefined,
            true,
          ),
        }
      : type
  const measurementTypes = listOf(records.measurementTypes).map(toOneList)
  const conditions = listOf(records.conditions).map(toOneList)
  const markups = originalMarkups.map((markup) =>
    isRaw(markup) ? itemHeightsAsInputs(convertObject({ ...markup })) : markup,
  )

  // ── Families and conditions ────────────────────────────────────────────────────────────────
  const folderById = new Map<string, Raw>()
  for (const folder of folders)
    if (isRaw(folder) && typeof folder.id === 'string') folderById.set(folder.id, folder)
  const familyHolders = new Map<string, Holder>()
  const makeHolder = (raw: Raw, owner: Owner, families: Holder[]): Holder => {
    const overrides = Array.isArray(raw.familyOverrides) ? raw.familyOverrides : []
    // Read now: the families are converted (their old fields removed) before the conditions.
    const inherited = new Set(
      UPGRADED_FAMILY_FIELDS.filter(
        (field) =>
          !overrides.includes(field) && families.some((family) => family.raw[field] !== undefined),
      ),
    )
    return {
      raw,
      owner,
      families,
      inputs: new Map(),
      formulas: [],
      inherits: (field) => inherited.has(field),
    }
  }
  for (const folder of folderById.values())
    if (isRaw(folder.family))
      familyHolders.set(
        folder.id as string,
        makeHolder(
          folder.family,
          {
            label: textOf(folder.name) || String(folder.id),
            usedBy: [folder.id as string],
          },
          [],
        ),
      )
  /** The families above folder `id`, nearest first. */
  const familiesAbove = (id: unknown): Holder[] => {
    const out: Holder[] = []
    const seen = new Set<unknown>()
    let at = id
    while (typeof at === 'string' && !seen.has(at)) {
      seen.add(at)
      const holder = familyHolders.get(at)
      if (holder) out.push(holder)
      at = folderById.get(at)?.parentId
    }
    return out
  }
  const conditionHolders = new Map<Raw, Holder>()
  const conditionById = new Map<string, Holder>()
  for (const type of [...measurementTypes, ...conditions]) {
    if (!isRaw(type) || !TAKEOFF_KINDS.includes(type.kind as string)) continue
    const families = familiesAbove(type.folderId)
    const folder = typeof type.folderId === 'string' ? folderById.get(type.folderId) : undefined
    const owner: Owner = families[0]
      ? families[0].owner
      : folder
        ? {
            label: textOf(folder.name) || String(folder.id),
            usedBy: [folder.id as string],
          }
        : { label: textOf(type.name) || String(type.id), usedBy: null }
    const holder = makeHolder(type, owner, families)
    conditionHolders.set(type, holder)
    if (typeof type.id === 'string') conditionById.set(type.id, holder)
  }

  // ── Sources: set properties, inputs, Formulas ──────────────────────────────────────────────
  const sources: Source[] = []
  const sets = listOf(records.zoneSets)
    .filter((set): set is Raw => isRaw(set) && typeof set.id === 'string')
    .sort(
      (a, b) => Number(a.order) - Number(b.order) || textOf(a.name).localeCompare(textOf(b.name)),
    )
  const isMultiplier = (property: Raw) => property.multiplier === true && property.kind === 'number'
  const repeatSet = sets.find((set) =>
    listOf(set.properties).some((p) => isRaw(p) && isMultiplier(p)),
  )
  for (const set of sets)
    if (set !== repeatSet && listOf(set.properties).some((p) => isRaw(p) && isMultiplier(p)))
      note(
        `The multiplier of the category set "${textOf(set.name)}" was dropped: only one Repeat counts, ` +
          `and "${textOf(repeatSet?.name)}"'s became it, where the two used to multiply together.`,
      )
  /** A set property's source by set id and property id. */
  const propertySources = new Map<string, Source>()
  for (const set of sets) {
    const usedBy = listOf(set.usedBy).filter((id): id is string => typeof id === 'string')
    const owner: Owner = {
      label: textOf(set.name),
      usedBy: usedBy.length ? usedBy : null,
    }
    for (const property of listOf(set.properties)) {
      if (!isRaw(property) || typeof property.id !== 'string') continue
      if (isMultiplier(property)) {
        if (set === repeatSet && property.default !== undefined && property.default !== 1)
          note(
            `The multiplier "${textOf(property.name)}" of "${textOf(set.name)}" outside every zone ` +
              `(${String(property.default)}) was dropped: Repeat is 1 there.`,
          )
        continue
      }
      const kind = property.kind
      if (kind !== 'length' && kind !== 'number' && kind !== 'choice') {
        note(
          `The text property "${textOf(property.name)}" of the category set "${textOf(set.name)}" was dropped.`,
        )
        continue
      }
      const source: Source = {
        name: textOf(property.name),
        kind,
        ...(kind === 'choice'
          ? { choices: listOf(property.choices).map(textOf).filter(Boolean) }
          : {}),
        required: false,
        owner,
        ...(property.default !== undefined ? { default: property.default } : {}),
        originId: property.id,
        origin: 'property',
      }
      sources.push(source)
      propertySources.set(`${set.id as string}\n${property.id}`, source)
    }
  }
  let answered = false
  const addInputs = (holder: Holder, list: unknown) => {
    for (const input of listOf(list)) {
      if (!isRaw(input) || typeof input.id !== 'string' || !textOf(input.name)) continue
      if (!INPUT_KINDS.includes(input.kind as string)) continue
      if (input.answers !== undefined) answered = true
      const kind = input.kind as Kind
      const source: Source = {
        name: textOf(input.name),
        kind,
        ...(kind === 'choice'
          ? { choices: listOf(input.choices).map(textOf).filter(Boolean) }
          : {}),
        required: input.required === true,
        owner: holder.owner,
        originId: input.id,
        origin: 'input',
      }
      sources.push(source)
      holder.inputs.set(input.id, { source, input })
    }
  }
  const addFormulas = (holder: Holder, list: unknown) => {
    for (const entry of listOf(list)) {
      if (!isRaw(entry) || !textOf(entry.name) || typeof entry.formula !== 'string') continue
      const source: Source = {
        name: textOf(entry.name),
        ...formulaKind(entry),
        required: false,
        owner: holder.owner,
        originId:
          typeof entry.id === 'string' && entry.id
            ? entry.id
            : `formula-${upgradeHashId(keyOf(textOf(entry.name)))}`,
        origin: 'formula',
      }
      sources.push(source)
      holder.formulas.push({ source, entry })
    }
  }
  for (const holder of familyHolders.values()) {
    addInputs(holder, holder.raw.inputFields)
    addFormulas(holder, holder.raw.formulas)
  }
  for (const holder of conditionHolders.values()) {
    if (!holder.inherits('inputFields')) addInputs(holder, holder.raw.inputFields)
    addInputs(holder, holder.raw.ownInputFields)
    if (!holder.inherits('formulas')) addFormulas(holder, holder.raw.formulas)
    addFormulas(holder, holder.raw.ownFormulas)
  }
  if (answered)
    note('Links from inputs to cost book variables were dropped: pricing reads fields by name now.')
  /** The input `id` as `holder` sees it: its own, else its families' (nearest first). */
  const inputOf = (holder: Holder | undefined, id: string) => {
    if (!holder) return undefined
    for (const at of [holder, ...holder.families]) {
      const found = at.inputs.get(id)
      if (found) return found
    }
    return undefined
  }
  // An object's own value of a fixed input stands with no field (`typeSizes`): give it one.
  const valueHolders: { holder: Holder | undefined; values: unknown }[] = []
  for (const markup of markups) {
    if (!isRaw(markup) || !TAKEOFF_KINDS.includes(markup.kind as string)) continue
    const holder = typeof markup.typeId === 'string' ? conditionById.get(markup.typeId) : undefined
    valueHolders.push({ holder, values: markup.inputValues })
    const geometry = isRaw(markup.geometry) ? markup.geometry : {}
    for (const group of listOf(geometry.itemGroups))
      if (isRaw(group)) valueHolders.push({ holder, values: group.inputValues })
  }
  for (const { holder, values } of valueHolders) {
    if (!holder || !isRaw(values)) continue
    for (const id of Object.keys(values)) {
      const fixed = fixedKeyOfInput(id)
      if (!fixed || inputOf(holder, id)) continue
      addInputs(holder, [
        {
          id,
          // As the conversion names it (`inputOf`): an older file's own name, not today's.
          name: fixed === 'depthMm' ? OLD_DEPTH_NAME : FIXED_INPUT_NAMES[fixed],
          kind: fixed === 'wastePercent' ? 'number' : 'length',
        },
      ])
    }
  }

  // ── Category sets as choice fields ─────────────────────────────────────────────────────────
  const takenIds = new Set<string>([UPGRADE_REPEAT_FIELD_ID])
  const takenNames = new Set<string>(BUILT_IN_KEYS)
  const setFields = new Map<string, Raw>()
  /** Every value name in use per set, for choices without a record. */
  const namesInUse = new Map<string, Map<string, string>>()
  const useName = (setId: unknown, name: unknown) => {
    const trimmed = textOf(name)
    if (typeof setId !== 'string' || !trimmed) return
    const names = namesInUse.get(setId) ?? new Map<string, string>()
    if (!names.has(keyOf(trimmed))) names.set(keyOf(trimmed), trimmed)
    namesInUse.set(setId, names)
  }
  const useNames = (record: unknown) => {
    if (isRaw(record)) for (const [setId, name] of Object.entries(record)) useName(setId, name)
  }
  const useNameLists = (record: unknown) => {
    if (isRaw(record))
      for (const [setId, names] of Object.entries(record))
        for (const name of listOf(names)) useName(setId, name)
  }
  for (const markup of markups) {
    if (!isRaw(markup)) continue
    useNames(markup.categories)
    useNameLists(markup.moreCategories)
    const geometry = isRaw(markup.geometry) ? markup.geometry : {}
    for (const group of listOf(geometry.itemGroups))
      if (isRaw(group)) {
        useNames(group.categories)
        useNameLists(group.moreCategories)
      }
    for (const chain of [geometry.points, ...listOf(geometry.loops)])
      for (const vertex of listOf(chain)) if (isRaw(vertex)) useNameLists(vertex.edgeTags)
  }
  for (const row of listOf(records.handRows)) if (isRaw(row)) useNames(row.categories)
  for (const holder of [...familyHolders.values(), ...conditionHolders.values()])
    useNames(holder.raw.categoryDefaults)
  for (const set of sets) {
    const byView = isRaw(set.byView) ? set.byView : undefined
    for (const view of listOf(byView?.views)) if (isRaw(view)) useName(set.id, view.name)
  }
  for (const set of sets) takenIds.add(set.id as string)
  for (const set of sets) {
    const id = set.id as string
    let name = textOf(set.name) || 'Category'
    if (takenNames.has(keyOf(name))) {
      const taken = name
      name = uniqueName(`${taken} (Category)`, takenNames)
      note(`The category set "${taken}" is now "${name}": its name is a measure's or Repeat's.`)
    }
    takenNames.add(keyOf(name))
    const appliesTo =
      set.appliesTo === 'edges' || set.appliesTo === 'both' ? set.appliesTo : undefined
    const several = appliesTo ? 'tags' : set.severalValues === true ? 'copies' : undefined
    if (appliesTo && set.severalValues === true)
      note(
        `"${name}" takes several values on edges as tags; its objects' several values (Levels) are tags too.`,
      )
    const usedBy = listOf(set.usedBy).filter((entry): entry is string => typeof entry === 'string')
    setFields.set(id, {
      id,
      name,
      kind: 'choice',
      order: 0,
      choices: [],
      ...(several ? { several } : {}),
      ...(appliesTo ? { appliesTo } : {}),
      splitRows: true,
      ...(usedBy.length ? { usedBy } : {}),
      ...(isRaw(set.byView) ? { byView: set.byView } : {}),
      ...(isRaw(set.templateLink) ? { templateLink: set.templateLink } : {}),
    })
  }

  // ── Inputs, properties and Formulas as fields (M2, M3) ─────────────────────────────────────
  const groups = new Map<string, Group>()
  for (const source of sources) {
    const key = groupKey(source)
    let group = groups.get(key)
    if (!group) {
      group = { key, sources: [], id: '', name: source.name, field: {} }
      groups.set(key, group)
    }
    group.sources.push(source)
    source.group = group
  }
  const byName = new Map<string, Group[]>()
  for (const group of groups.values()) {
    const named = byName.get(keyOf(group.name)) ?? []
    named.push(group)
    byName.set(keyOf(group.name), named)
  }
  for (const [nameKey, named] of byName) {
    const original = named[0].name
    const clash = named.length > 1 || takenNames.has(nameKey)
    for (const group of named) {
      if (clash) {
        const labels = [...new Set(group.sources.map((source) => source.owner.label))]
        group.name = uniqueName(`${original} (${labels.join(', ')})`, takenNames)
      }
      takenNames.add(keyOf(group.name))
    }
    if (named.length > 1)
      note(
        `${named.map((group) => `"${group.name}"`).join(' and ')} were kept apart: ` +
          `fields named "${original}" differ in kind, unit or choices.`,
      )
    else if (clash)
      note(`"${original}" is now "${named[0].name}": a category or a measure has its name.`)
  }
  // Ids stay (the resolver's bridges, stream A): a field takes one of its sources' ids, a fixed
  // input's first, then an input's, a Formula's, a property's, each kind in id order, so a member
  // PDF and its project holding the same sources agree. The others are remapped through the group.
  const fixedIds: readonly string[] = Object.values(FIXED_INPUT_IDS)
  const originRank = (source: Source) =>
    fixedIds.includes(source.originId)
      ? 0
      : source.origin === 'input'
        ? 1
        : source.origin === 'formula'
          ? 2
          : 3
  for (const group of groups.values()) {
    const first = group.sources[0]
    const candidates = [...group.sources]
      .sort(
        (a, b) =>
          originRank(a) - originRank(b) ||
          (a.originId < b.originId ? -1 : a.originId > b.originId ? 1 : 0),
      )
      .map((source) => source.originId)
    let id =
      candidates.find((candidate) => !takenIds.has(candidate)) ??
      `field-${upgradeHashId(group.key)}`
    for (let n = 2; takenIds.has(id); n++) id = `field-${upgradeHashId(group.key)}-${n}`
    takenIds.add(id)
    group.id = id
    const choices = [
      ...new Map(
        group.sources.flatMap((source) => source.choices ?? []).map((name) => [keyOf(name), name]),
      ).values(),
    ]
    const owners = group.sources.map((source) => source.owner.usedBy)
    const usedBy = owners.some((entry) => entry === null)
      ? []
      : [...new Set(owners.flatMap((entry) => entry ?? []))]
    group.field = {
      id,
      name: group.name,
      kind: first.kind,
      order: 0,
      ...(first.quantity ? { quantity: first.quantity } : {}),
      ...(first.kind === 'choice'
        ? {
            choices: choices.map((name) => ({
              id: `${id}-${upgradeHashId(keyOf(name))}`,
              name,
            })),
          }
        : {}),
      ...(usedBy.length ? { usedBy } : {}),
      ...(group.sources.some((source) => source.required) ? { required: true } : {}),
    }
    const defaults = group.sources.filter((source) => source.default !== undefined)
    const value = defaults.length
      ? fieldValueOf(group.field, defaults[0].default, false)
      : undefined
    if (value !== undefined) group.field.default = { kind: 'constant', value }
    if (
      defaults.some(
        (source) => JSON.stringify(source.default) !== JSON.stringify(defaults[0].default),
      )
    )
      note(`"${group.name}" keeps one value outside zones; its sets had different ones.`)
  }

  // ── Value records as choices, what they bring (F7) ─────────────────────────────────────────
  /** The field a property of set `setId` became: a group's, Repeat's, or none. */
  const propertyField = (setId: string, propertyId: string): Raw | 'repeat' | undefined => {
    const set = sets.find((entry) => entry.id === setId)
    const property = listOf(set?.properties).find(
      (entry): entry is Raw => isRaw(entry) && entry.id === propertyId,
    )
    if (!property) return undefined
    if (isMultiplier(property)) return set === repeatSet ? 'repeat' : undefined
    return propertySources.get(`${setId}\n${propertyId}`)?.group?.field
  }
  const propertyValues = (setIds: readonly string[], values: unknown): Raw => {
    const out: Raw = {}
    if (!isRaw(values)) return out
    for (const [propertyId, value] of Object.entries(values))
      for (const setId of setIds) {
        const field = propertyField(setId, propertyId)
        if (!field) continue
        if (field === 'repeat') {
          if (typeof value === 'number' && Number.isFinite(value) && value >= 0)
            out[UPGRADE_REPEAT_FIELD_ID] = value
        } else {
          // Two sets' merged properties (M3): the first set's value counts.
          const converted = fieldValueOf(field, value, false)
          if (converted !== undefined && out[field.id as string] === undefined)
            out[field.id as string] = converted
        }
        break
      }
    return out
  }
  for (const set of sets) {
    const field = setFields.get(set.id as string)!
    const choices: Raw[] = []
    const held = new Set<string>()
    for (const record of listOf(set.values)) {
      if (!isRaw(record) || !textOf(record.name) || held.has(keyOf(textOf(record.name)))) continue
      held.add(keyOf(textOf(record.name)))
      const brings = propertyValues([set.id as string], record.values)
      choices.push({
        id:
          typeof record.id === 'string'
            ? record.id
            : `${set.id}-${upgradeHashId(keyOf(textOf(record.name)))}`,
        name: textOf(record.name),
        ...(typeof record.color === 'string' ? { color: record.color } : {}),
        ...(isRaw(record.fillPattern) ? { fillPattern: record.fillPattern } : {}),
        ...(Object.keys(brings).length ? { brings } : {}),
        ...(typeof record.templateId === 'string' ? { templateId: record.templateId } : {}),
      })
    }
    for (const [key, name] of namesInUse.get(set.id as string) ?? [])
      if (!held.has(key)) {
        held.add(key)
        choices.push({ id: `${set.id}-${upgradeHashId(key)}`, name })
      }
    const ids = new Set<string>()
    for (const choice of choices) {
      let id = choice.id as string
      for (let n = 2; ids.has(id); n++) id = `${choice.id as string}-${n}`
      choice.id = id
      ids.add(id)
    }
    field.choices = choices
  }

  // ── Defaults, opt-outs and what the drawing reads on conditions and families ───────────────
  /** The new names of what `holder` reads by name, for its Formulas. */
  const renamesOf = (holder: Holder): Map<string, string> => {
    const renames = new Map<string, string>()
    for (const at of [holder, ...holder.families]) {
      const visible = [
        ...[...at.inputs.values()].map((entry) => entry.source),
        ...at.formulas.map((entry) => entry.source),
      ]
      for (const source of visible)
        if (source.group && source.group.name !== source.name && !renames.has(keyOf(source.name)))
          renames.set(keyOf(source.name), source.group.name)
    }
    return renames
  }
  const convertHolder = (holder: Holder, condition: boolean) => {
    const raw = holder.raw
    const defaults: Raw = isRaw(raw.fieldDefaults) ? { ...raw.fieldDefaults } : {}
    const constant = (fieldId: string, field: Raw, value: unknown) => {
      const converted = fieldValueOf(field, value, false)
      if (converted !== undefined) defaults[fieldId] = { kind: 'constant', value: converted }
    }
    if (!condition || !holder.inherits('categoryDefaults'))
      if (isRaw(raw.categoryDefaults))
        for (const [setId, name] of Object.entries(raw.categoryDefaults)) {
          const field = setFields.get(setId)
          if (field) constant(setId, field, name)
        }
    for (const { source, input } of holder.inputs.values())
      if (input.default !== undefined && source.group)
        constant(source.group.id, source.group.field, input.default)
    if (isRaw(raw.inputDefaults))
      for (const [id, value] of Object.entries(raw.inputDefaults)) {
        const group = inputOf(holder, id)?.source.group
        if (group) constant(group.id, group.field, value)
      }
    const renames = renamesOf(holder)
    for (const { source, entry } of holder.formulas)
      if (source.group)
        defaults[source.group.id] = {
          kind: 'formula',
          text: renameReferences(entry.formula as string, renames),
        }
    // Pricing reads fields by name (F13): an input its pricing maps a variable or spec to that is
    // now named for its owners (M2, "Mix (Walls)") is read under that name.
    const pricing = raw.pricing
    if (renames.size && isRaw(pricing) && isRaw(pricing.inputs)) {
      const inputs: Raw = {}
      for (const [name, read] of Object.entries(pricing.inputs))
        inputs[name] = typeof read === 'string' ? (renames.get(keyOf(read)) ?? read) : read
      raw.pricing = { ...pricing, inputs }
    }
    if (Array.isArray(raw.zoneOptOut)) {
      const setIds = raw.zoneOptOut.filter((id): id is string => setFields.has(id as string))
      // Opting out of a set's zones also left out what its values carried, so the fields its
      // properties became are opted out too (Repeat for its multiplier). New opt-outs are per
      // field.
      const carried = setIds.flatMap((setId) =>
        listOf(sets.find((set) => set.id === setId)?.properties).flatMap((property) => {
          if (!isRaw(property) || typeof property.id !== 'string') return []
          const field = propertyField(setId, property.id)
          if (field === 'repeat') return [UPGRADE_REPEAT_FIELD_ID]
          return field ? [field.id as string] : []
        }),
      )
      const optOut = [...new Set([...setIds, ...carried])]
      if (optOut.length) raw.fieldZoneOptOut = optOut
    }
    if (isRaw(raw.drawFrom)) {
      const drawFrom: Raw = {}
      for (const [slot, id] of Object.entries(raw.drawFrom)) {
        const group = typeof id === 'string' ? inputOf(holder, id)?.source.group : undefined
        if (group) {
          drawFrom[slot] = group.id
          group.field.drawingReads = true
        } else note(`What the drawing read from a missing input was dropped (${slot}).`)
      }
      if (Object.keys(drawFrom).length) raw.drawFrom = drawFrom
      else delete raw.drawFrom
    }
    for (const key of UPGRADED_CONDITION_KEYS) delete raw[key]
    if (Array.isArray(raw.familyOverrides)) {
      const kept = raw.familyOverrides.filter(
        (field) => !UPGRADED_FAMILY_FIELDS.includes(field as string),
      )
      if (kept.length) raw.familyOverrides = kept
      else delete raw.familyOverrides
    }
    if (Object.keys(defaults).length) raw.fieldDefaults = defaults
    // A family keeps being one (`conditionFamilyErrors`: at least one value).
    else if (!condition && !Object.keys(raw).length) raw.fieldDefaults = {}
  }
  for (const holder of familyHolders.values()) convertHolder(holder, false)
  for (const holder of conditionHolders.values()) convertHolder(holder, true)

  // ── Values by hand, on edges and on zones ──────────────────────────────────────────────────
  let droppedHand = 0
  const handValues = (holder: Holder | undefined, holderRaw: Raw): Raw | undefined => {
    const out: Raw = isRaw(holderRaw.fields) ? { ...holderRaw.fields } : {}
    const more = isRaw(holderRaw.moreCategories) ? holderRaw.moreCategories : {}
    if (isRaw(holderRaw.categories))
      for (const [setId, name] of Object.entries(holderRaw.categories)) {
        const field = setFields.get(setId)
        const value = field ? fieldValueOf(field, [name, ...listOf(more[setId])], true) : undefined
        if (value === undefined || !field) droppedHand++
        else out[setId] = field.several !== undefined && !Array.isArray(value) ? [value] : value
      }
    if (isRaw(holderRaw.inputValues))
      for (const [id, value] of Object.entries(holderRaw.inputValues)) {
        const group = inputOf(holder, id)?.source.group
        const converted = group ? fieldValueOf(group.field, value, true) : undefined
        const fixed = group ? undefined : fixedKeyOfInput(id)
        // A sheet's records travel without the setup (`readSheetRecords`): an object's own Depth,
        // Height, Deduct or Waste has no condition to name it, but its fixed field keeps its id.
        if (fixed && typeof value === 'number' && Number.isFinite(value))
          if (fixed === 'wastePercent' || value >= 0) out[FIXED_INPUT_IDS[fixed]] = value
          else droppedHand++
        else if (!group || converted === undefined) droppedHand++
        else out[group.id] = converted
      }
    delete holderRaw.categories
    delete holderRaw.moreCategories
    delete holderRaw.inputValues
    return Object.keys(out).length ? out : undefined
  }
  const withValues = (raw: Raw, values: Raw | undefined): Raw => {
    if (values) raw.fields = values
    else delete raw.fields
    return raw
  }
  const edgeValues = (vertex: unknown): unknown => {
    if (!isRaw(vertex) || !isRaw(vertex.edgeTags)) return vertex
    const { edgeTags, ...rest } = vertex
    const out: Raw = isRaw(rest.fields) ? { ...rest.fields } : {}
    for (const [setId, names] of Object.entries(edgeTags)) {
      const field = setFields.get(setId)
      const value =
        field && field.appliesTo !== undefined
          ? fieldValueOf(field, listOf(names), true)
          : undefined
      if (value === undefined) droppedHand++
      else out[setId] = Array.isArray(value) ? value : [value]
    }
    return withValues(rest, Object.keys(out).length ? out : undefined)
  }
  const groupFields = new Map([...groups.values()].map((group) => [group.id, group.field]))
  let droppedZoneValues = 0
  let droppedZones = 0
  const convertedMarkups: unknown[] = []
  for (const markup of markups) {
    if (!isRaw(markup)) {
      convertedMarkups.push(markup)
      continue
    }
    if (markup.kind === 'zone') {
      const zoneFields: Raw = isRaw(markup.zoneFields) ? { ...markup.zoneFields } : {}
      const setIds: string[] = []
      if (isRaw(markup.categories))
        for (const [setId, name] of Object.entries(markup.categories)) {
          const field = setFields.get(setId)
          const value = field ? fieldValueOf(field, name, false) : undefined
          if (value === undefined) continue
          zoneFields[setId] = value
          setIds.push(setId)
        }
      const fromProperties = propertyValues(setIds, markup.values)
      for (const [fieldId, value] of Object.entries(fromProperties)) {
        const field = groupFields.get(fieldId)
        if (field?.drawingReads) {
          droppedZoneValues++
          continue
        }
        zoneFields[fieldId] = value
      }
      if (isRaw(markup.values))
        droppedZoneValues += Math.max(
          0,
          Object.keys(markup.values).length - Object.keys(fromProperties).length,
        )
      const { categories: _categories, values: _values, ...rest } = markup
      if (!Object.keys(zoneFields).length) {
        droppedZones++
        continue
      }
      convertedMarkups.push({ ...rest, zoneFields })
      continue
    }
    if (!TAKEOFF_KINDS.includes(markup.kind as string)) {
      convertedMarkups.push(markup)
      continue
    }
    const holder = typeof markup.typeId === 'string' ? conditionById.get(markup.typeId) : undefined
    const next = withValues(markup, handValues(holder, markup))
    if (isRaw(next.geometry)) {
      const geometry: Raw = { ...next.geometry }
      if (Array.isArray(geometry.itemGroups))
        geometry.itemGroups = geometry.itemGroups.map((group) => {
          if (!isRaw(group)) return group
          const copy = { ...group }
          return withValues(copy, handValues(holder, copy))
        })
      if (Array.isArray(geometry.points)) geometry.points = geometry.points.map(edgeValues)
      if (Array.isArray(geometry.loops))
        geometry.loops = geometry.loops.map((loop) => listOf(loop).map(edgeValues))
      next.geometry = geometry
    }
    convertedMarkups.push(next)
  }
  if (droppedHand)
    note(
      `${droppedHand} value${droppedHand === 1 ? '' : 's'} set by hand named a category set or ` +
        'input the document no longer has, or did not fit it, and were dropped.',
    )
  if (droppedZoneValues)
    note(
      `${droppedZoneValues} zone value${droppedZoneValues === 1 ? '' : 's'} of text properties, ` +
        'other multipliers or sizes the drawing reads were dropped.',
    )
  if (droppedZones)
    note(
      `${droppedZones} zone${droppedZones === 1 ? '' : 's'} with no category of the document were dropped.`,
    )

  // ── A project's hand rows (`ProjectHandRow`): `inputs` and `categories` as `fields` ────────
  // A row's condition is the project's (`sheetSetup`) or a member PDF's, which this step does not
  // hold: there an input keeps its id (ids stay, so the PDF's own step agrees), as a set's value
  // keeps its set's id. "(No value)" (null) stays null over the condition's default.
  const fieldIdOfInput = (holder: Holder | undefined, id: string): string | undefined => {
    const own = inputOf(holder, id)?.source.group?.id
    if (own) return own
    const named = new Set(
      [...groups.values()]
        .filter((group) => group.sources.some((source) => source.originId === id))
        .map((group) => group.id),
    )
    return named.size === 1 ? [...named][0] : undefined
  }
  const fieldByIdOf = (id: string): Raw | undefined =>
    setFields.get(id) ?? [...groups.values()].find((group) => group.id === id)?.field
  let droppedRowValues = 0
  const handRows = listOf(records.handRows).map((row) => {
    if (!isRaw(row) || (row.inputs === undefined && row.categories === undefined)) return row
    const { inputs, categories, ...rest } = row
    const holder =
      typeof row.conditionId === 'string' ? conditionById.get(row.conditionId) : undefined
    const out: Raw = isRaw(rest.fields) ? { ...rest.fields } : {}
    const put = (fieldId: string | undefined, value: unknown, given: string) => {
      const field = fieldId ? fieldByIdOf(fieldId) : undefined
      if (!field && !holder && !(given in out)) {
        out[given] = value
        return
      }
      if (!fieldId || !field) return void droppedRowValues++
      if (fieldId in out) return
      if (value === null) {
        out[fieldId] = null
        return
      }
      const converted = fieldValueOf(field, value, false)
      if (converted === undefined) droppedRowValues++
      else out[fieldId] = field.several !== undefined ? [converted] : converted
    }
    if (isRaw(categories))
      for (const [setId, name] of Object.entries(categories)) put(setId, name, setId)
    if (isRaw(inputs))
      for (const [id, value] of Object.entries(inputs)) put(fieldIdOfInput(holder, id), value, id)
    return Object.keys(out).length ? { ...rest, fields: out } : rest
  })
  if (droppedRowValues)
    note(
      `${droppedRowValues} value${droppedRowValues === 1 ? '' : 's'} typed on hand rows named a ` +
        'category set or input the project no longer has, or did not fit it, and were dropped.',
    )

  // ── The list, in order: categories (set order), then the rest as first met ─────────────────
  const fields = [...setFields.values(), ...[...groups.values()].map((group) => group.field)]
  fields.forEach((field, index) => {
    field.order = index
  })
  const out: FieldsUpgradeRecords = { ...records, fields }
  delete out.zoneSets
  // Label references (stream K's `field:<id>` key, read up to the first colon, so Repeat's is
  // `[field:field:repeat]`): `zone:<set>` names the set's field, which kept its id;
  // `zone:<set>:<property>` the property's field, and the multiplier that became Repeat Repeat's.
  const relabel = (text: string) =>
    text.replace(
      /\[zone:([^:\]]+)(?::([^:\]]+))?\]/g,
      (whole, setId: string, propertyId?: string) => {
        if (propertyId === undefined) return setFields.has(setId) ? `[field:${setId}]` : whole
        const field = propertyField(setId, propertyId)
        if (field === 'repeat') return `[field:${UPGRADE_REPEAT_FIELD_ID}]`
        return field ? `[field:${field.id as string}]` : whole
      },
    )
  const relabelled = (list: unknown[]) =>
    list.map((entry) =>
      isRaw(entry) && typeof entry.labelText === 'string'
        ? { ...entry, labelText: relabel(entry.labelText) }
        : entry,
    )
  if (records.markups !== undefined) out.markups = relabelled(convertedMarkups)
  if (records.measurementTypes !== undefined) out.measurementTypes = relabelled(measurementTypes)
  if (Array.isArray(records.markupTypes)) out.markupTypes = relabelled(records.markupTypes)
  // A form field's link to a zone value (`zone: { zoneSetId, value }`) reads the set's field.
  if (isRaw(records.form) && Array.isArray(records.form.fields))
    out.form = {
      ...records.form,
      fields: records.form.fields.map((field) => {
        if (!isRaw(field) || !isRaw(field.link) || !isRaw(field.link.zone)) return field
        const { zone, ...link } = field.link
        return typeof zone.zoneSetId === 'string'
          ? {
              ...field,
              link: {
                ...link,
                zoneField: { fieldId: zone.zoneSetId, value: zone.value },
              },
            }
          : { ...field, link }
      }),
    }
  // Zone filters (`PdfTakeoffZoneRef`) by field: `setId` is `fieldId`.
  if (isRaw(records.markupsList) && isRaw(records.markupsList.filter))
    out.markupsList = {
      ...records.markupsList,
      filter: zoneRefsByField(records.markupsList.filter, 'zones'),
    }
  if (records.takeoffSummary !== undefined)
    out.takeoffSummary = upgradeSummarySetup(records.takeoffSummary)
  if (Array.isArray(records.takeoffViews))
    out.takeoffViews = records.takeoffViews.map((view) =>
      isRaw(view) ? { ...view, setup: upgradeSummarySetup(view.setup) } : view,
    )
  if (records.conditions !== undefined) out.conditions = conditions
  if (records.handRows !== undefined) out.handRows = handRows
  if (records.takeoffFolders !== undefined) out.takeoffFolders = folders
  return { records: out, notes }
}

/**
 * A Summary setup (`PdfTakeoffSummarySetup`, raw) with each breakdown level of a set (`zone-set`,
 * `setId`) as a level of its field (`field`, `fieldId`: the set's id, which its field kept). Anything
 * else is given back as it is.
 */
export function upgradeSummarySetup(setup: unknown): unknown {
  if (!isRaw(setup) || !Array.isArray(setup.breakdown)) return setup
  return {
    ...setup,
    ...(isRaw(setup.filter) ? { filter: zoneRefsByField(setup.filter, 'zoneIds') } : {}),
    breakdown: setup.breakdown.map((level) =>
      isRaw(level) && level.kind === 'zone-set' && typeof level.setId === 'string'
        ? { kind: 'field', fieldId: level.setId }
        : level,
    ),
  }
}

/** `filter` with its zone refs under `key` (`{ setId, name }`) as `{ fieldId, name }`. */
function zoneRefsByField(filter: Raw, key: string): Raw {
  if (!Array.isArray(filter[key])) return filter
  return {
    ...filter,
    [key]: filter[key].map((ref) => {
      if (!isRaw(ref) || ref.setId === undefined) return ref
      const { setId, ...rest } = ref
      return { ...rest, fieldId: setId }
    }),
  }
}

/** `name`, else `name 2`, `name 3`… the first not in `taken` (case-insensitive). */
function uniqueName(name: string, taken: ReadonlySet<string>): string {
  let next = name
  for (let n = 2; taken.has(keyOf(next)); n++) next = `${name} ${n}`
  return next
}

/**
 * A count's item groups' Height as the fixed Height input's value, as the count's own is after
 * `convertObject`. A new markup when it changes.
 */
function itemHeightsAsInputs(markup: Raw): Raw {
  if (markup.kind !== 'measure-count' || !isRaw(markup.geometry)) return markup
  const groups = markup.geometry.itemGroups
  if (!Array.isArray(groups)) return markup
  const next = groups.map((group) => {
    if (!isRaw(group) || !isRaw(group.quantities)) return group
    const { quantities, ...rest } = group
    const height = quantities.heightMm
    const values = isRaw(rest.inputValues) ? { ...rest.inputValues } : {}
    if (typeof height === 'number' && values[FIXED_INPUT_IDS.heightMm] === undefined)
      values[FIXED_INPUT_IDS.heightMm] = height
    return Object.keys(values).length ? { ...rest, inputValues: values } : rest
  })
  return { ...markup, geometry: { ...markup.geometry, itemGroups: next } }
}

/**
 * A choice field of the project's list, the field a zone set became: `choices` by name, in order
 * (none: any value is taken, as a set without values).
 */
export function testChoiceField(
  id: string,
  name: string,
  choices: readonly string[] = [],
  extra: Partial<PdfField> = {},
): PdfField {
  return {
    id,
    name,
    kind: 'choice',
    order: 0,
    choices: choices.map((choice, at) => ({ id: `${id}-${at}`, name: choice })),
    ...extra,
  }
}

/**
 * Tests only: `records` (in place) with what a fixture wrote in the old takeoff model (a condition's
 * `inputFields`, `formulas`, `inputDefaults`; values by hand in `inputValues`, `categories`) moved
 * onto fields by the builder (`takeoffToFields`).
 * Fields the fixture already put on the list are kept (by id), after the converted ones.
 */
export function moveOntoFields(records: PdfDocumentRecords): PdfDocumentRecords {
  const raw = structuredClone(records) as unknown as Record<string, unknown>
  const kept = (records.fields ?? []) as PdfField[]
  delete raw.fields
  const out = takeoffToFields(raw).records as unknown as PdfDocumentRecords
  const ids = new Set((out.fields ?? []).map((field) => field.id))
  Object.assign(records, out, {
    fields: [...(out.fields ?? []), ...kept.filter((field) => !ids.has(field.id))],
  })
  return records
}

/**
 * Tests only: what the old takeoff model saved, which `PdfDocument` no longer has. A fixture writes
 * it for `moveOntoFields`.
 */
export interface OldTakeoffModel {
  zoneSets?: PdfZoneSet[]
  categoryDefaults?: Record<string, string>
  zoneOptOut?: string[]
  inputFields?: PdfConditionInputField[]
  formulas?: PdfConditionFormula[]
  ownInputFields?: PdfConditionInputField[]
  inputDefaults?: Record<string, PdfConditionInputValue>
  ownFormulas?: PdfConditionFormula[]
  categories?: Record<string, string>
  moreCategories?: Record<string, string[]>
  inputValues?: Record<string, PdfConditionInputValue>
  /** A zone's values of its sets' properties. */
  values?: Record<string, number | string>
}

/** Tests only: `holder` as the old takeoff model wrote it. */
export const oldModel = (holder: unknown) => holder as OldTakeoffModel
