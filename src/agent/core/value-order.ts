/**
 * The one order for a field's value, strongest first: a count's item (CI9, F17), the object by
 * hand, its zone, its view, the condition's default, the family's, the field's own default (the
 * assembly's, on the Estimator's side), then none. At each level a direct value beats what a picked
 * choice brings (F7). Origins are `TakeoffFieldOrigin`'s (`src/takeoff/contract/fields.ts`,
 * `PdfFieldOrigin`), copied as `FieldValueOrigin` because this module may import only config. Pure
 * and neutral: the PDF app, the Estimator's link and the workbook's grid all ask it and may not
 * import each other.
 *
 * `orderedFieldValue` is the order. `orderedInputValue` is the older entry, kept for the callers of
 * the input model until they read fields (streams A, G, J): it asks the same order, its zone and
 * category reads standing for zone and view, and gives the old origin words.
 *
 * **Nothing is matched by name.** A field is asked by what the caller holds of it.
 */
import type {
  AgentConditionInputField,
  AgentInputValue,
  AgentPartInputOrigin,
  AgentPartPlace,
  AgentTakeoffConditionInfo,
  AgentTakeoffConditions,
} from './quantities'

/** Where a field's value came from (F5), as `TakeoffFieldOrigin`; `drawing` a measure's (F3). */
export type FieldValueOrigin =
  | 'item'
  | 'hand'
  | 'zone'
  | 'view'
  | 'condition'
  | 'family'
  | 'default'
  | 'drawing'

/** The order's levels, strongest first (F5); `drawing` stands apart (a measure has one source). */
export const FIELD_VALUE_ORDER = [
  'item',
  'hand',
  'zone',
  'view',
  'condition',
  'family',
  'default',
] as const satisfies readonly FieldValueOrigin[]

/** A level's value: a direct one, and what a choice picked at that level brings (F7). */
export interface FieldLevelValue<V> {
  value?: V | null
  /** F7: brought by a choice at this level; a direct value at the same level wins. */
  brought?: { value: V; by: { field: string; choice: string } }
}

/** What each level holds of one field (F5); a level absent holds nothing. */
export type FieldLevels<V> = Partial<Record<(typeof FIELD_VALUE_ORDER)[number], FieldLevelValue<V>>>

/** A field's value by the one order, with what Reset would show (F5: "the value below it"). */
export interface OrderedFieldValue<V> {
  value: V | null
  origin: FieldValueOrigin | null
  broughtBy?: { field: string; choice: string }
  below?: { value: V | null; origin: FieldValueOrigin | null }
}

/**
 * The value of a field by the one order (F5): the strongest level that holds a value `fits`
 * accepts; at a level, a direct value before what a choice brings (F7). `below` is the next value
 * down, what Reset shows.
 */
export function orderedFieldValue<V>(
  levels: FieldLevels<V>,
  fits: (value: V) => boolean = () => true,
): OrderedFieldValue<V> {
  const found: { value: V; origin: FieldValueOrigin; by?: { field: string; choice: string } }[] = []
  for (const origin of FIELD_VALUE_ORDER) {
    const level = levels[origin]
    if (!level) continue
    if (level.value !== undefined && level.value !== null && fits(level.value))
      found.push({ value: level.value, origin })
    else if (level.brought && fits(level.brought.value))
      found.push({ value: level.brought.value, origin, by: level.brought.by })
    if (found.length === 2) break
  }
  const [first, second] = found
  if (!first) return { value: null, origin: null }
  return {
    value: first.value,
    origin: first.origin,
    ...(first.by ? { broughtBy: first.by } : {}),
    below: second ? { value: second.value, origin: second.origin } : { value: null, origin: null },
  }
}

/** A field's origin in words, for a tooltip ("From zone", "From the condition"). */
export function fieldOriginLabel(origin: FieldValueOrigin | null): string {
  switch (origin) {
    case 'item':
      return 'Set on the item'
    case 'hand':
      return 'Set by hand'
    case 'zone':
      return 'From zone'
    case 'view':
      return 'From view'
    case 'condition':
      return 'From the condition'
    case 'family':
      return 'From the family'
    case 'default':
      return 'Default'
    case 'drawing':
      return 'From the drawing'
    case null:
      return 'No value'
  }
}

/** An input-model origin (`AgentPartInputOrigin`) as the one order's (F5). */
export function fieldOriginOfInput(origin: AgentPartInputOrigin | null): FieldValueOrigin | null {
  switch (origin) {
    case 'markup':
      return 'hand'
    case 'category':
      return 'view'
    case 'default':
      return 'condition'
    case 'assembly':
      return 'default'
    default:
      return origin
  }
}

/** A part's place in one category set (the port's `AgentPartPlace`). */
export type ValuePlace = AgentPartPlace

export type ValueOrderField = Pick<
  AgentConditionInputField,
  'name' | 'kind' | 'choices' | 'default'
>

export interface ValueOrderInput {
  field: ValueOrderField
  /** What the item groups of a count hold for this row. */
  item?: AgentInputValue | null
  /** The row's own value. */
  own?: AgentInputValue | null
  /** What a Category property read for it; only a caller that saw the field can say. */
  category?: { value: AgentInputValue; origin: 'zone' | 'category' }
  /** Who gives `field.default`: its family, else the condition (`default`). */
  defaultFrom?: 'default' | 'family'
  /** The default of the assembly variable it answers, when the caller has the book. */
  assemblyDefault?: AgentInputValue
}

export interface OrderedValue {
  value: AgentInputValue | null
  origin: AgentPartInputOrigin | null
}

const fold = (text: string) => text.trim().toLowerCase()

/** Whether `value` is a value of `field`'s kind (`conditionInputRefusal`'s rule). */
function fits(field: ValueOrderField, value: unknown): value is AgentInputValue {
  switch (field.kind) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'length':
      return typeof value === 'number' && Number.isFinite(value) && value > 0
    case 'choice':
      return typeof value === 'string' && (field.choices ?? []).includes(value)
    case 'boolean':
      return typeof value === 'boolean'
  }
}

/**
 * The value of `input.field` with its origin, by the one order (F5) in the input model's words:
 * item, row, zone (or a category read, standing for a view), the condition's or family's default,
 * the assembly's.
 */
export function orderedInputValue(input: ValueOrderInput): OrderedValue {
  const { field, item, own, category, defaultFrom = 'default', assemblyDefault } = input
  const defaultLevel = defaultFrom === 'family' ? 'family' : 'condition'
  const ordered = orderedFieldValue<AgentInputValue>(
    {
      item: { value: item },
      hand: { value: own },
      ...(category
        ? { [category.origin === 'zone' ? 'zone' : 'view']: { value: category.value } }
        : {}),
      [defaultLevel]: { value: field.default },
      default: { value: assemblyDefault },
    },
    (value) => fits(field, value),
  )
  switch (ordered.origin) {
    case null:
      return { value: null, origin: null }
    case 'hand':
      return { value: ordered.value, origin: 'markup' }
    case 'view':
      return { value: ordered.value, origin: 'category' }
    case 'condition':
      return { value: ordered.value, origin: 'default' }
    case 'default':
      return { value: ordered.value, origin: 'assembly' }
    case 'drawing':
      return { value: ordered.value, origin: 'markup' }
    default:
      return { value: ordered.value, origin: ordered.origin }
  }
}

/**
 * The places of a row with no geometry (a project hand row): its values by hand, else its
 * condition's defaults, each with its value record's properties. `zoneSets` as the port lists them.
 * What a field may read, as a markup part's `places`; no input takes them.
 */
export function handRowPlaces(
  categories: Readonly<Record<string, string | null>> | undefined,
  condition: Pick<AgentTakeoffConditionInfo, 'categoryDefaults'>,
  zoneSets: AgentTakeoffConditions['zoneSets'],
): ValuePlace[] {
  return zoneSets.flatMap((set): ValuePlace[] => {
    const own = categories?.[set.id]
    const value = own === undefined ? condition.categoryDefaults?.[set.id] : own
    if (value === undefined || value === null) return []
    const record = set.values?.find((entry) => fold(entry.name) === fold(value))
    return [
      {
        setId: set.id,
        setName: set.name,
        ...(set.templateId ? { templateId: set.templateId } : {}),
        value,
        ...(record?.templateId ? { valueTemplateId: record.templateId } : {}),
        origin: own === undefined ? 'default' : 'hand',
        properties: record?.properties ?? {},
        propertyKinds: Object.fromEntries(set.properties.map(({ name, kind }) => [name, kind])),
        ...propertyTemplateIds(set.properties),
      },
    ]
  })
}

/** A set's properties that have a template id, id → name (`AgentPartPlace.propertyIds`). */
export function propertyTemplateIds(properties: readonly { name: string; templateId?: string }[]): {
  propertyIds?: Record<string, string>
} {
  const held = properties.flatMap(({ name, templateId }) =>
    templateId ? [[templateId, name] as const] : [],
  )
  return held.length ? { propertyIds: Object.fromEntries(held) } : {}
}

/** Who gives a condition's input `fieldId` its default, from what the port says of it (WB69). */
export const inputDefaultsFrom = (
  condition: Pick<AgentTakeoffConditionInfo, 'inputsFromFamily' | 'ownInputValues'>,
  fieldId?: string,
): 'default' | 'family' =>
  condition.inputsFromFamily && !condition.ownInputValues?.some((entry) => entry.id === fieldId)
    ? 'family'
    : 'default'

/** Whether an input's value is its row's own: a markup's, or the items' of a count (CI9). */
export const isOwnInputOrigin = (origin: AgentPartInputOrigin | null | undefined): boolean =>
  origin === 'markup' || origin === 'item'

/** An input's origin in the workbook's words (`TakeoffValueOrigin`); an item's row is its own. */
export function inputValueOrigin(
  origin: AgentPartInputOrigin | null,
): 'row' | 'zone' | 'category' | 'condition' | 'family' | 'assembly' | 'none' {
  switch (origin) {
    case 'item':
    case 'markup':
      return 'row'
    case 'default':
      return 'condition'
    case null:
      return 'none'
    default:
      return origin
  }
}
