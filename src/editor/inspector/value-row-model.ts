/**
 * The model of the value row (`ValueRow`): one row for every field whose saved value is a family
 * `Value` (a literal, a formula, or a plane with an offset) or a `Toggle`. Pure.
 *
 * The row is drawn like a field that follows a default. Its override dot names what drives the
 * value and its reset writes the value now as a literal, so nothing moves:
 *
 * | State | Stored value | Dot |
 * | --- | --- | --- |
 * | `literal` | a number or yes/no | faint: "Not driven by a parameter" |
 * | `parameter` | a formula that is one name | filled: "Follows Width. Click to make it a plain value." |
 * | `formula` | any other formula | filled: "Set by a formula. Click to make it a plain value." |
 * | `plane` | a plane with an offset | filled: "On reference line Right. Click to unbind." |
 * | `held` | any, with a reason | filled, no reset; the tooltip is the reason |
 * | `mixed` | several items that differ | by how many are driven |
 *
 * The bind menu at the row's end lists the parameters of the field's kind, the references the value
 * can lie on, "New type parameter…" and "New instance parameter…", and "Plain value". A yes/no
 * field (Visible) lists the choice parameters too: one opens a checklist of its options, and a
 * formula of `choiceVisibleFormula`'s form shows as the chip "Visible in: A, B" (`choice` state).
 */
import {
  choiceVisibleFormula,
  type FamilyChoiceOption,
  readChoiceVisibleFormula,
} from '../../model/family/choice'
import { parseFamilyFormula } from '../../model/family/family-formula-syntax'
import { type FormulaKind, isFormulaReservedWord } from '../../model/formula'
import type { DisplayPreferences } from '../../units/display'
import { type FormulaFieldValue, literalText, type ParameterScope } from './formula-input-model'

/** A family's `Value` and `Toggle` (`src/model/family/types.ts`), as the row reads them. */
type Value = number | { plane: string; offsetMm?: number } | { formula: string }
type Toggle = boolean | { formula: string }

/** What a value row reads: a family `Value` or `Toggle`. */
export type StoredValue = Value | Toggle

/**
 * What a value row writes: a stored value, or a formula with the parameters to create first, in
 * the same edit ("Create parameter legHeight (type)", "New type parameter…").
 */
export type ValueRowWrite =
  | StoredValue
  | { formula: string; create: { names: string[]; scope: ParameterScope } }

/** What a family parameter holds (`FamilyParameterKind` of `src/model/family/types.ts`). */
type ParameterKind =
  | FormulaKind
  | 'integer'
  | 'choice'
  | 'text'
  | 'url'
  | 'material'
  | 'fill-pattern'
  | 'image'
  | 'profile'
  | 'component-type'
  | 'rebar-end-treatment'

/**
 * A parameter the field can follow: formulas read it by `name`. `label` is what the bind menu and
 * the chip show when it differs from the name (a derived yes/no such as TGF16's "Label is not
 * empty").
 */
export interface ValueRowParameter {
  name: string
  kind: ParameterKind
  options?: FamilyChoiceOption[]
  label?: string
}

/** A reference the value can lie on (a reference line, a plane, a level). */
export interface ValueRowReference {
  /** The `plane` of the stored value. */
  ref: string
  name: string
}

/** What the row knows beside the stored value. */
export interface ValueRowContext {
  /** The family's parameters; the bind menu lists those of the field's kind. */
  parameters: readonly ValueRowParameter[]
  /** The references the bind menu offers; none for a value that cannot lie on one (an angle). */
  references?: readonly ValueRowReference[]
  /** The name of the reference the value lies on when it is none of `references` (a face). */
  referenceName?: string
  /** What a reference is called in the dot's tooltip; default "reference line". */
  referenceNoun?: string
  /** Why the value cannot be edited ("Held by dimension 3. Release it first."). */
  held?: string
  /** Several items whose stored values differ, and how many of them are driven. */
  mixed?: ValueRowDriven
}

/**
 * What a generated inspector field of control kind `value` gives its row beside the merged stored
 * value (`InspectorField.valueContext`).
 */
export interface ValueFieldContext extends Omit<ValueRowContext, 'mixed'> {
  /** The value now of the edited records when they agree; undefined otherwise. */
  evaluated?: number | boolean
  /**
   * The field's `write` takes writes that create parameters (`createdParameters`): the row offers
   * "Create parameter …" and the "New … parameter…" menu entries.
   */
  canCreate?: boolean
}

/** How many of the edited items follow a parameter, a formula or a reference. */
export type ValueRowDriven = 'none' | 'some' | 'all'

export type ValueRowState =
  /** No stored value: an empty field. */
  | { type: 'empty' }
  | { type: 'literal'; value: number | boolean }
  /**
   * A formula that is one parameter name; `name` as the family spells it, `label` what the row
   * shows for it when the parameter has one (`ValueRowParameter.label`).
   */
  | { type: 'parameter'; name: string; label?: string; formula: string }
  | { type: 'formula'; formula: string }
  /**
   * "Visible in …" (CH13): a formula of `choiceVisibleFormula`'s form over a known choice parameter;
   * `name` as the family spells it, `labels` the options it names, in the family's option order and
   * spelling (a label the parameter does not have is kept as written, at the end).
   */
  | { type: 'choice'; name: string; labels: string[]; formula: string }
  /** On a reference; `offset` is 0 when the value saves none. */
  | { type: 'plane'; ref: string; name: string; offset: number }
  | { type: 'held'; reason: string }
  | { type: 'mixed'; driven: ValueRowDriven }

const DEFAULT_REFERENCE_NOUN = 'reference plane'

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Whether `value` follows a parameter, a formula or a reference (not a plain literal). */
export const isDriven = (value: StoredValue | undefined): boolean =>
  typeof value === 'object' && value !== null

/** The one parameter name `formula` is, or null (an expression, a literal, unparsable text). */
export function followedName(formula: string): string | null {
  const parsed = parseFamilyFormula(formula)
  return parsed.ok && parsed.ast.type === 'name' ? parsed.ast.name : null
}

/** The row's state from the stored value (see the module comment). */
export function valueRowState(
  value: StoredValue | undefined,
  context: ValueRowContext,
): ValueRowState {
  if (context.held) return { type: 'held', reason: context.held }
  if (context.mixed) return { type: 'mixed', driven: context.mixed }
  if (value === undefined) return { type: 'empty' }
  if (typeof value !== 'object') return { type: 'literal', value }
  if ('formula' in value) {
    const choice = choiceVisibleState(value.formula, context.parameters)
    if (choice) return choice
    const name = followedName(value.formula)
    if (name === null) return { type: 'formula', formula: value.formula }
    const known = context.parameters.find((parameter) => sameName(parameter.name, name))
    return {
      type: 'parameter',
      name: known?.name ?? name,
      ...(known?.label !== undefined ? { label: known.label } : {}),
      formula: value.formula,
    }
  }
  const reference = context.references?.find((entry) => entry.ref === value.plane)
  return {
    type: 'plane',
    ref: value.plane,
    name: reference?.name ?? context.referenceName ?? value.plane,
    offset: value.offsetMm ?? 0,
  }
}

const fold = (text: string) => text.trim().toLowerCase()

/** The `choice` state of `formula` (CH13), or undefined for any other formula. */
function choiceVisibleState(
  formula: string,
  parameters: readonly ValueRowParameter[],
): Extract<ValueRowState, { type: 'choice' }> | undefined {
  const read = readChoiceVisibleFormula(formula)
  if (!read) return undefined
  const parameter = parameters.find(
    (entry) => entry.kind === 'choice' && sameName(entry.name, read.name),
  )
  if (!parameter) return undefined
  const named = new Set(read.labels.map(fold))
  const known = (parameter.options ?? []).filter((option) => named.has(fold(option.label)))
  const knownKeys = new Set(known.map((option) => fold(option.label)))
  const stale = read.labels.filter((label) => !knownKeys.has(fold(label)))
  return {
    type: 'choice',
    name: parameter.name,
    labels: [...known.map((option) => option.label), ...stale],
    formula,
  }
}

/** "Visible in: A, B", the chip of a `choice` state (CH13). */
export const choiceChipText = (state: Extract<ValueRowState, { type: 'choice' }>): string =>
  `Visible in: ${state.labels.join(', ')}`

/** One entry of the "Visible in …" checklist of a choice parameter (CH13). */
export interface ChoiceChecklistItem {
  label: string
  checked: boolean
}

/**
 * The checklist of choice parameter `name` (CH13): its options in order, checked where the value
 * row's `state` is visible in them (none checked unless the state is "Visible in" that parameter).
 */
export function choiceChecklist(
  name: string,
  state: ValueRowState,
  parameters: readonly ValueRowParameter[],
): ChoiceChecklistItem[] {
  const parameter = parameters.find(
    (entry) => entry.kind === 'choice' && sameName(entry.name, name),
  )
  const checked =
    state.type === 'choice' && sameName(state.name, name)
      ? new Set(state.labels.map(fold))
      : new Set<string>()
  return (parameter?.options ?? []).map((option) => ({
    label: option.label,
    checked: checked.has(fold(option.label)),
  }))
}

/**
 * What toggling `label` in the checklist of choice parameter `name` writes (CH13): the
 * `choiceVisibleFormula` of the checked labels in option order, or `false` when none is checked.
 */
export function choiceChecklistWrite(
  name: string,
  items: readonly ChoiceChecklistItem[],
  label: string,
  checked: boolean,
): Toggle {
  const labels = items
    .filter((item) => (sameName(item.label, label) ? checked : item.checked))
    .map((item) => item.label)
  return labels.length ? { formula: choiceVisibleFormula(name, labels) } : false
}

/** What the field shows and edits: the literal, the offset from the reference, or the formula. */
export function valueRowFieldValue(value: StoredValue | undefined): FormulaFieldValue | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'object') return { literal: value }
  if ('formula' in value) return { formula: value.formula }
  return { literal: value.offsetMm ?? 0 }
}

/**
 * The stored value after the field applies `next`: a formula replaces the value, the reference
 * included; a typed number is the new offset while the value lies on a reference (none saved when
 * 0), else the new literal.
 */
export function typedStoredValue(
  current: StoredValue | undefined,
  next: FormulaFieldValue,
): StoredValue {
  if ('formula' in next) return { formula: next.formula }
  if (typeof next.literal === 'boolean') return next.literal
  if (typeof current === 'object' && 'plane' in current)
    return next.literal === 0
      ? { plane: current.plane }
      : { plane: current.plane, offsetMm: next.literal }
  return next.literal
}

/**
 * What a reset writes: the value now as a literal, so nothing moves. Undefined when the field is
 * a plain literal already, is held, or has no value now (a formula that does not evaluate).
 */
export function resetValue(
  state: ValueRowState,
  evaluated: number | boolean | undefined,
): number | boolean | undefined {
  if (
    state.type !== 'parameter' &&
    state.type !== 'formula' &&
    state.type !== 'choice' &&
    state.type !== 'plane'
  )
    return undefined
  return typeof evaluated === 'number' && !Number.isFinite(evaluated) ? undefined : evaluated
}

/** "On Right", "On Right + 50 mm", "On Right − 50 mm": a value on a reference, as text. */
export function referenceText(
  state: Extract<ValueRowState, { type: 'plane' }>,
  preferences: DisplayPreferences,
): string {
  if (state.offset === 0) return `On ${state.name}`
  const offset = literalText(Math.abs(state.offset), 'length', preferences)
  return `On ${state.name} ${state.offset < 0 ? '−' : '+'} ${offset}`
}

/** The override dot of a value row (`OverrideDot`). */
export interface ValueRowDot {
  /** Faint (`none`), hollow (`some`, several items of which some are driven) or filled. */
  state: ValueRowDriven
  tooltip: string
  /** The dot's accessible name. */
  label: string
  /** A click resets; false leaves the dot with its tooltip only. */
  canReset: boolean
}

/**
 * The dot of `state` for the field named `label`. `canReset` is the caller's: a reset value
 * exists (`resetValue`), or for several items a reset of the field.
 */
export function valueRowDot(
  state: ValueRowState,
  label: string,
  options: { canReset: boolean; referenceNoun?: string },
): ValueRowDot {
  const plain = {
    state: 'none' as const,
    tooltip: 'Not driven by a parameter',
    label: `${label} is not driven by a parameter`,
    canReset: false,
  }
  const driven = (source: string, action = 'Click to make it a plain value.'): ValueRowDot => ({
    state: 'all',
    tooltip: options.canReset ? `${source}. ${action}` : source,
    label: options.canReset ? `Make ${label} a plain value` : `${label}: ${source}`,
    canReset: options.canReset,
  })
  switch (state.type) {
    case 'empty':
    case 'literal':
      return plain
    case 'parameter':
      return driven(`Follows ${state.label ?? state.name}`)
    case 'formula':
      return driven('Set by a formula')
    case 'choice':
      return driven(`Follows ${state.name}`)
    case 'plane': {
      const dot = driven(
        `On ${options.referenceNoun ?? DEFAULT_REFERENCE_NOUN} ${state.name}`,
        'Click to unbind.',
      )
      return options.canReset ? { ...dot, label: `Unbind ${label}` } : dot
    }
    case 'held':
      return {
        state: 'all',
        tooltip: state.reason,
        label: `${label} is held`,
        canReset: false,
      }
    case 'mixed':
      if (state.driven === 'none') return plain
      return {
        ...driven(
          state.driven === 'some'
            ? 'Some items follow a parameter, a formula or a reference'
            : 'The items follow a parameter, a formula or a reference',
          'Click to make them plain values.',
        ),
        state: state.driven,
      }
  }
}

// -------------------------------------------------------------------------------------------------
// The bind menu
// -------------------------------------------------------------------------------------------------

/** The bind menu's key of "Plain value". */
export const PLAIN_VALUE_KEY = 'plain'
export const PLAIN_VALUE_LABEL = 'Plain value'

export type BindOption =
  | { type: 'parameter'; key: string; label: string; name: string }
  /** A choice parameter of a yes/no field (CH13): opens the checklist of its options. */
  | { type: 'choice'; key: string; label: string; name: string }
  | { type: 'reference'; key: string; label: string; ref: string }
  /** Asks for a name, then creates the parameter and follows it (`newParameterWrite`). */
  | { type: 'new'; key: string; label: string; scope: ParameterScope }
  | { type: 'plain'; key: typeof PLAIN_VALUE_KEY; label: typeof PLAIN_VALUE_LABEL }

export interface BindMenu {
  /** In menu order: parameters, choice parameters (yes/no fields), references, the "New … parameter…" entries, "Plain value". */
  options: BindOption[]
  /** The key of the entry the value is on now; null for a formula, a held or a Mixed value. */
  selected: string | null
}

const parameterKey = (name: string) => `parameter:${name.toLowerCase()}`
const referenceKey = (ref: string) => `reference:${ref}`
const choiceKey = (name: string) => `choice:${name.toLowerCase()}`

/**
 * The bind menu of a field of `kind` in `state`: the parameters of that kind, for a yes/no field
 * the choice parameters below them (CH13), the references,
 * "New type parameter…" and "New instance parameter…" (with `canCreate`), then "Plain value".
 */
export function bindMenu(
  kind: FormulaKind,
  state: ValueRowState,
  context: Pick<ValueRowContext, 'parameters' | 'references'> & { canCreate?: boolean },
): BindMenu {
  const options: BindOption[] = [
    ...context.parameters
      .filter((parameter) => parameter.kind === kind)
      .map((parameter) => ({
        type: 'parameter' as const,
        key: parameterKey(parameter.name),
        label: parameter.label ?? parameter.name,
        name: parameter.name,
      })),
    ...(kind === 'boolean'
      ? context.parameters
          .filter((parameter) => parameter.kind === 'choice')
          .map((parameter) => ({
            type: 'choice' as const,
            key: choiceKey(parameter.name),
            label: `${parameter.label ?? parameter.name}…`,
            name: parameter.name,
          }))
      : []),
    ...(context.references ?? []).map((reference) => ({
      type: 'reference' as const,
      key: referenceKey(reference.ref),
      label: reference.name,
      ref: reference.ref,
    })),
    ...(context.canCreate
      ? (['type', 'instance'] as const).map((scope) => ({
          type: 'new' as const,
          key: `new:${scope}`,
          label: `New ${scope} parameter…`,
          scope,
        }))
      : []),
    { type: 'plain', key: PLAIN_VALUE_KEY, label: PLAIN_VALUE_LABEL },
  ]
  const selected =
    state.type === 'literal' || state.type === 'empty'
      ? PLAIN_VALUE_KEY
      : state.type === 'parameter'
        ? parameterKey(state.name)
        : state.type === 'choice'
          ? choiceKey(state.name)
          : state.type === 'plane'
            ? referenceKey(state.ref)
            : null
  return {
    options,
    selected: options.some((option) => option.key === selected) ? selected : null,
  }
}

/**
 * What choosing `option` writes: `{ formula: name }` for a parameter, `{ plane }` for a reference
 * (offset 0), the value now as a literal for "Plain value". Undefined when nothing changes (the
 * entry the value is on already), when the value now is unknown, for a "New … parameter…"
 * entry, which asks for a name first, and for a choice parameter, which opens its checklist.
 */
export function bindWrite(
  option: BindOption,
  state: ValueRowState,
  evaluated: number | boolean | undefined,
): StoredValue | undefined {
  switch (option.type) {
    case 'parameter':
      return state.type === 'parameter' && sameName(state.name, option.name)
        ? undefined
        : { formula: option.name }
    case 'reference':
      return state.type === 'plane' && state.ref === option.ref ? undefined : { plane: option.ref }
    case 'plain':
      return resetValue(state, evaluated)
    case 'new':
    case 'choice':
      return undefined
  }
}

/**
 * The write of "New type parameter…" or "New instance parameter…" for the typed `name`: the
 * parameter is created at the value now and the field follows it, so nothing moves. Refused for
 * an empty name, text that is not one name, a formula word and a name the family has.
 */
export function newParameterWrite(
  name: string,
  scope: ParameterScope,
  parameters: readonly { name: string }[],
): { ok: true; write: Extract<ValueRowWrite, { create: unknown }> } | { ok: false; error: string } {
  const typed = name.trim()
  if (!typed) return { ok: false, error: 'Enter a name for the parameter.' }
  if (isFormulaReservedWord(typed))
    return { ok: false, error: `${typed} is a formula word. Choose another name.` }
  if (followedName(typed) === null)
    return {
      ok: false,
      error: 'Enter one parameter name, without operators.',
    }
  const existing = parameters.find((parameter) => sameName(parameter.name, typed))
  if (existing)
    return { ok: false, error: `${existing.name} exists already. Choose it in the bind menu.` }
  return { ok: true, write: { formula: typed, create: { names: [typed], scope } } }
}

/** The parameters `write` creates first, or null for a plain stored value. */
export function createdParameters(
  write: ValueRowWrite,
): { names: string[]; scope: ParameterScope; formula: string } | null {
  return typeof write === 'object' && 'create' in write
    ? { ...write.create, formula: write.formula }
    : null
}

/**
 * Whether two stored values are the same, for the Mixed test of several items: literals within
 * `tolerance`, formulas by their text, references by reference and offset.
 */
export function sameStoredValue(
  a: StoredValue | undefined,
  b: StoredValue | undefined,
  tolerance = 1e-9,
): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tolerance
  if (typeof a !== 'object' || typeof b !== 'object') return a === b
  if ('formula' in a || 'formula' in b)
    return 'formula' in a && 'formula' in b && a.formula === b.formula
  return a.plane === b.plane && Math.abs((a.offsetMm ?? 0) - (b.offsetMm ?? 0)) <= tolerance
}
