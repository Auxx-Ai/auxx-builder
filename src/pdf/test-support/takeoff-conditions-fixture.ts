/**
 * Tests only, part of the takeoff fields fixture builder (`takeoff-fields-fixture.ts`): a condition
 * described in the compact pre-fields shape (Depth, Height, Deduct and Waste in `quantities`) put
 * in the one list of inputs and preset formulas, as the builder needs before it writes fields. Not
 * an upgrade: no saved file is read through it.
 */
import {
  FIXED_INPUT_IDS,
  FIXED_INPUT_KEYS,
  type FixedFormula,
  type FixedInputKey,
  OLD_DEPTH_NAME,
  presetFormulas,
  wasteFormulas,
} from '../../project-records/fixed-fields'

type Raw = Record<string, unknown>
const isRaw = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const lower = (text: unknown) => (typeof text === 'string' ? text.trim().toLowerCase() : '')

const TAKEOFF_KINDS: readonly string[] = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
]
/** Today's area Volume preset, and the text the builder writes for it (its name before PO13). */
const VOLUME_OF_AREA = presetFormulas('measure-area')[0]
const SAVED_VOLUME_OF_AREA = '[Solid area] * [Depth]'

/**
 * The fixed sizes as the upgrades of older files name them, whatever they are called today: which
 * input clashes with a fixed field in such a file was settled by these names (`clashes`).
 */
export const UPGRADE_INPUT_NAMES: Readonly<Record<FixedInputKey, string>> = {
  depthMm: OLD_DEPTH_NAME,
  heightMm: 'Height',
  deductMm: 'Deduct',
  wastePercent: 'Waste',
}

/** The fixed field an input id stands for, or undefined. */
export const fixedKeyOfInput = (id: string): FixedInputKey | undefined =>
  FIXED_INPUT_KEYS.find((key) => FIXED_INPUT_IDS[key] === id)

/** The fixed fields a condition of `kind` shows as inputs when it has none saved. */
export function presetInputKeys(kind: string, sized = false): FixedInputKey[] {
  switch (kind) {
    case 'measure-area':
      return ['depthMm']
    case 'measure-polylength':
    case 'measure-perimeter':
      return ['heightMm', 'deductMm']
    case 'measure-count':
      return sized ? ['heightMm', 'deductMm'] : []
    default:
      return []
  }
}

const inputOf = (key: FixedInputKey, value: unknown) => ({
  id: FIXED_INPUT_IDS[key],
  name: UPGRADE_INPUT_NAMES[key],
  kind: key === 'wastePercent' ? 'number' : 'length',
  unlinked: true,
  ...(typeof value === 'number' ? { default: value } : {}),
})

const isSized = (type: Raw) => type.countShape === 'round' || type.countShape === 'rectangular'

/** The nearest family above `type`'s folder that gives `field`, unless `type` overrides it. */
function familyGives(type: Raw, folders: readonly unknown[], field: string): Raw | undefined {
  if (Array.isArray(type.familyOverrides) && type.familyOverrides.includes(field)) return undefined
  const seen = new Set<unknown>()
  let id = type.folderId
  while (typeof id === 'string' && !seen.has(id)) {
    seen.add(id)
    const folder = folders.find((entry) => isRaw(entry) && entry.id === id) as Raw | undefined
    if (!folder) return undefined
    if (isRaw(folder.family) && folder.family[field] !== undefined) return folder.family
    id = folder.parentId
  }
  return undefined
}

/** Whether an assembly prices `type`: its own pricing, else its family's. */
function pricedByAssembly(type: Raw, folders: readonly unknown[]): boolean {
  const own = isRaw(type.pricing) ? type.pricing : undefined
  const family = familyGives(type, folders, 'pricing')?.pricing
  const pricing = own ?? (isRaw(family) ? family : undefined)
  return typeof pricing?.assemblyCode === 'string'
}

/** Whether `type` must stay as saved: an input already goes by a fixed field's name (see above). */
function clashes(fields: readonly unknown[]): boolean {
  const names = new Set(FIXED_INPUT_KEYS.map((key) => lower(UPGRADE_INPUT_NAMES[key])))
  return fields.some((field) => isRaw(field) && names.has(lower(field.name)))
}

/** The fixed fields objects hold on their own, by condition id (empty with no objects at hand). */
export type OwnFixedFields = ReadonlyMap<string, ReadonlySet<FixedInputKey>>

/**
 * One saved condition in the one list: its Depth, Height, Deduct and no-assembly Waste as inputs of
 * those names (`UPGRADE_INPUT_NAMES`), Volume, Wall area, Contact area and with-waste as preset formulas, Perimeter from as
 * the rule `perimeterReads`. A condition that cannot convert comes back unchanged. Not idempotent by
 * accident: one with `formulas` is left alone, so a step can run over a half-upgraded set.
 */
export function convertCondition(
  type: Raw,
  folders: readonly unknown[],
  own: ReadonlySet<FixedInputKey> = new Set(),
  force = false,
): Raw {
  if (!TAKEOFF_KINDS.includes(type.kind as string) || type.formulas !== undefined) return type
  const fields = Array.isArray(type.inputFields) ? type.inputFields : []
  if (clashes(fields)) return type
  const kind = type.kind as string
  const sized = isSized(type)
  const quantities: Raw = isRaw(type.quantities) ? { ...type.quantities } : {}
  // Nothing saved, nothing to convert: the fixed path reads an object's own value just the same,
  // and the condition takes the list when one is first typed (`adoptOneList` with `force`).
  const saved = [...FIXED_INPUT_KEYS, 'perimeterFrom'].some((key) => quantities[key] !== undefined)
  if (!saved && !own.size && !force) return type
  const added: Raw[] = []
  const add = (key: FixedInputKey) => {
    if (added.some((field) => field.id === FIXED_INPUT_IDS[key])) return
    added.push(inputOf(key, quantities[key]))
  }
  for (const key of presetInputKeys(kind, sized)) add(key)
  // An area's Height is its clear height, a symbol count's nothing: only when one was saved.
  for (const key of ['depthMm', 'heightMm', 'deductMm'] as const)
    if (quantities[key] !== undefined || own.has(key)) add(key)
  for (const key of ['depthMm', 'heightMm', 'deductMm'] as const) delete quantities[key]

  // An upgrade writes the preset of its time, as the name above (`UPGRADE_INPUT_NAMES`).
  const formulas: FixedFormula[] = presetFormulas(kind, sized).map((formula) =>
    formula.formula === VOLUME_OF_AREA.formula
      ? { ...formula, formula: SAVED_VOLUME_OF_AREA }
      : formula,
  )
  const waste = quantities.wastePercent
  const wasted = (typeof waste === 'number' && waste > 0) || own.has('wastePercent')
  if (wasted && !pricedByAssembly(type, folders)) {
    add('wastePercent')
    formulas.push(...wasteFormulas(kind))
    delete quantities.wastePercent
  } else if (waste === 0) delete quantities.wastePercent

  const { perimeterFrom, ...rest } = quantities
  const next: Raw = { ...type, quantities: rest }
  if (typeof perimeterFrom === 'string') next.perimeterReads = perimeterFrom
  if (added.length) {
    next.inputFields = [...fields, ...added]
    if (familyGives(type, folders, 'inputFields')) next.ownInputFields = added
  }
  next.formulas = formulas
  return next
}

/** The fixed fields each condition's objects hold, from a list of saved markups. */
export function ownFixedFields(markups: readonly unknown[]): OwnFixedFields {
  const out = new Map<string, Set<FixedInputKey>>()
  for (const markup of markups) {
    if (!isRaw(markup) || typeof markup.typeId !== 'string') continue
    const quantities = isRaw(markup.overrides) ? markup.overrides.quantities : undefined
    if (!isRaw(quantities)) continue
    for (const key of FIXED_INPUT_KEYS) {
      if (typeof quantities[key] !== 'number') continue
      const held = out.get(markup.typeId) ?? new Set<FixedInputKey>()
      held.add(key)
      out.set(markup.typeId, held)
    }
  }
  return out
}

/** A condition set (`{ folders, conditions }`, a template's section, a project's `takeoff`). */
export function convertConditionSet<T>(set: T): T {
  if (!isRaw(set) || !Array.isArray(set.conditions)) return set
  const folders = Array.isArray(set.folders) ? set.folders : []
  return {
    ...set,
    conditions: set.conditions.map((type) =>
      isRaw(type) ? convertCondition(type, folders) : type,
    ),
  } as T
}
