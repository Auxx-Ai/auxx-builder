/**
 * The model of a formula-capable field (`FormulaInput`). Pure.
 *
 * What the user types is read in this order:
 * 1. empty: nothing to apply;
 * 2. a literal of the field's kind (a length in the design's units with the usual unit grammar,
 *    degrees, a plain number, yes/no), unless the text starts with `=`; a lone formula literal
 *    (`1'-6"`) is a literal too;
 * 3. a formula (`parseFamilyFormula` unless `InterpretOptions.syntax` says otherwise, so text in
 *    double quotes reads; bare numbers in a formula are millimetres for lengths). Names the family
 *    does not have are returned as `unknown`, so the field can offer "Create parameter legHeight
 *    (type)"; otherwise the formula must fit the field's kind (`checkFormulaKind`).
 */
import {
  checkFormulaKind,
  displayValue,
  type FormulaKind,
  type FormulaValue,
  formatFormula,
  formulaDependencies,
  type FormulaSyntax,
  parseFormula,
} from '../../model/formula'
import { FAMILY_FORMULA_SYNTAX } from '../../model/family/family-formula-syntax'
import { formatDegrees, parseDegrees } from '../../units/angle'
import { defaultUnitFor, type DisplayPreferences, formatDisplayLength } from '../../units/display'
import { parseLength } from '../../units/length'

/** A field's stored value as the field sees it: a literal of its kind, or a formula. */
export type FormulaFieldValue = { literal: number | boolean } | { formula: string }

/** What typed text means for a field. */
export type TypedFormula =
  | { type: 'empty' }
  | { type: 'literal'; value: number | boolean }
  /** `formula` is the canonical text (`formatFormula`); `unknown` the names to create first. */
  | { type: 'formula'; formula: string; unknown: string[]; bareName: boolean }
  | { type: 'error'; error: string }

export interface InterpretOptions {
  preferences: DisplayPreferences
  /** The family's parameters (names are matched case-insensitively). */
  parameters: readonly { name: string; kind: string }[]
  /** Only literals (instance parameter values). */
  literalOnly?: boolean
  /** Formulas must be a single parameter name (the sizes); the message when not. */
  nameOnly?: string
  /** The formula grammar; default `FAMILY_FORMULA_SYNTAX` (CH7). */
  syntax?: FormulaSyntax
}

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

/** `text` as a literal of `kind`, or the error of that kind's grammar. */
export function parseLiteral(
  text: string,
  kind: FormulaKind,
  preferences: DisplayPreferences,
): { ok: true; value: number | boolean } | { ok: false; error: string } {
  const trimmed = text.trim()
  switch (kind) {
    case 'length': {
      const parsed = parseLength(trimmed, defaultUnitFor(preferences))
      return parsed.ok ? { ok: true, value: parsed.millimeters } : parsed
    }
    case 'angle': {
      const parsed = parseDegrees(trimmed)
      return parsed.ok ? { ok: true, value: parsed.degrees } : parsed
    }
    case 'number':
      return NUMBER.test(trimmed) && Number.isFinite(Number(trimmed))
        ? { ok: true, value: Number(trimmed) }
        : { ok: false, error: 'Enter a number.' }
    case 'boolean': {
      const word = trimmed.toLowerCase()
      if (word === 'yes' || word === 'true') return { ok: true, value: true }
      if (word === 'no' || word === 'false') return { ok: true, value: false }
      return { ok: false, error: 'Enter yes or no.' }
    }
  }
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** What `text` typed in a field of `kind` means (see the module comment). */
export function interpretFormulaText(
  text: string,
  kind: FormulaKind,
  options: InterpretOptions,
): TypedFormula {
  const trimmed = text.trim()
  if (trimmed === '' || trimmed === '=') return { type: 'empty' }
  const explicit = trimmed.startsWith('=')
  if (!explicit) {
    const literal = parseLiteral(trimmed, kind, options.preferences)
    if (literal.ok) return { type: 'literal', value: literal.value }
    // Text without a letter or an operator was meant as a literal: its grammar's message reads best.
    if (options.literalOnly || !/[\p{L}_+*/()<>=]|.-/u.test(trimmed))
      return { type: 'error', error: literal.error }
  } else if (options.literalOnly) return { type: 'error', error: 'This value takes no formula.' }
  const parsed = parseFormula(trimmed, options.syntax ?? FAMILY_FORMULA_SYNTAX)
  if (!parsed.ok) return { type: 'error', error: parsed.error }
  // A lone literal the length grammar does not take (`1'-6"`) is still a literal.
  const lone =
    parsed.ast.type === 'unary' && parsed.ast.op === '-' && parsed.ast.operand.type === 'number'
      ? -parsed.ast.operand.value
      : parsed.ast.type === 'number'
        ? parsed.ast.value
        : undefined
  if (!explicit && lone !== undefined && kind !== 'boolean') return { type: 'literal', value: lone }
  const bareName = parsed.ast.type === 'name'
  if (options.nameOnly && !bareName) return { type: 'error', error: options.nameOnly }
  const unknown = formulaDependencies(parsed.ast).filter(
    (name) => !options.parameters.some((parameter) => sameName(parameter.name, name)),
  )
  const formula = formatFormula(parsed.ast)
  if (unknown.length) return { type: 'formula', formula, unknown, bareName }
  const problem = checkFormulaKind(parsed.ast, kind, (name) => {
    const found = options.parameters.find((parameter) => sameName(parameter.name, name))?.kind
    // CH8: a formula reads a choice as its label, text.
    return found === 'choice' ? 'text' : found
  })
  if (problem) return { type: 'error', error: problem }
  return { type: 'formula', formula, unknown: [], bareName }
}

/** Where a new family parameter lives (`FamilyParameterScope`). */
export type ParameterScope = 'type' | 'instance'

/** One "Create parameter …" choice for the unknown names of a typed formula. */
export interface CreateParameterOffer {
  names: string[]
  scope: ParameterScope
  label: string
}

/** "Create parameter legHeight (type)" and "(instance)"; one entry per scope for every name. */
export function createParameterOffers(unknown: readonly string[]): CreateParameterOffer[] {
  if (!unknown.length) return []
  const names =
    unknown.length === 1
      ? `parameter ${unknown[0]}`
      : `parameters ${unknown.slice(0, -1).join(', ')} and ${unknown[unknown.length - 1]}`
  return (['type', 'instance'] as const).map((scope) => ({
    names: [...unknown],
    scope,
    label: `Create ${names} (${scope})`,
  }))
}

/**
 * The default of a parameter created from a field: the field's value now when it has the kind's
 * shape (so a bare name changes nothing), else 0 or no.
 */
export function createdParameterDefault(
  kind: FormulaKind,
  current: number | boolean | undefined,
): number | boolean {
  if (kind === 'boolean') return typeof current === 'boolean' ? current : false
  return typeof current === 'number' && Number.isFinite(current) ? current : 0
}

/** A literal as the field shows it for editing. */
export function literalText(
  value: number | boolean,
  kind: FormulaKind,
  preferences: DisplayPreferences,
): string {
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (kind === 'length') return formatDisplayLength(value, preferences)
  if (kind === 'angle') return formatDegrees(value)
  if (kind === 'boolean') return value ? 'yes' : 'no'
  return String(Number(value.toFixed(6)))
}

/** The editable text of a stored value: the literal, or the formula without its `=`. */
export function fieldText(
  value: FormulaFieldValue | undefined,
  kind: FormulaKind,
  preferences: DisplayPreferences,
): string {
  if (!value) return ''
  return 'formula' in value ? value.formula : literalText(value.literal, kind, preferences)
}

/** The evaluated value beside the `fx` mark ("= 300 mm"); a dash when it does not evaluate. */
export function evaluatedText(
  value: FormulaValue | undefined,
  kind: FormulaKind,
  preferences: DisplayPreferences,
): string {
  return value === undefined ? '—' : displayValue(value, kind, preferences)
}

/** Whether applying `typed` would change `current` (an unchanged entry closes the field). */
export function changesValue(current: FormulaFieldValue | undefined, typed: TypedFormula): boolean {
  if (typed.type === 'literal') {
    if (!current || !('literal' in current)) return true
    if (typeof typed.value === 'boolean' || typeof current.literal === 'boolean')
      return typed.value !== current.literal
    return Math.abs(typed.value - current.literal) > 1e-9
  }
  if (typed.type === 'formula')
    return !current || !('formula' in current) || current.formula !== typed.formula
  return false
}
