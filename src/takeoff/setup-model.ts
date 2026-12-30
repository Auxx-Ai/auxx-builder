/**
 * How a condition or a family is measured, in words shared by the PDF app's condition dialog and
 * the book's template screen, which may not import each other. Its values are fields: the rules
 * name a field by id, and the fields themselves are edited in the Fields section. `SetupInput` and
 * `SetupFormula` are the look-only mockup's and the book pane's until it moves. Pure, and nothing
 * here names a trade (WB4).
 */
import type { FormulaToken } from '../ui/formula-field/formula-field-model'

export type SetupInputKind = 'number' | 'length' | 'choice' | 'boolean'
export type SetupValue = number | string | boolean
export type SetupDrawnAs = 'area' | 'linear' | 'perimeter' | 'count'
export type SetupQuantity = 'length' | 'area' | 'volume' | 'count' | 'number'
export type SetupMeasureTo = 'inside' | 'centerline' | 'outside'
export type SetupPerimeter = 'outer' | 'inner' | 'total'

export interface SetupInput {
  id: string
  name: string
  kind: SetupInputKind
  choices?: string[]
  default?: SetupValue
  required?: boolean
}

export interface SetupFormula {
  id: string
  name: string
  formula: string
  quantity?: SetupQuantity
  /** A preset's own text; changing the text ends it. */
  preset?: string
}

export interface SetupRules {
  measureTo?: SetupMeasureTo
  band?: string
  countWidth?: string
  countLength?: string
  slope?: string
  perimeterReads?: SetupPerimeter
  /** The condition this one belongs to (WB51), its id. */
  hostConditionId?: string
}

export interface SetupDraft {
  inputs: SetupInput[]
  formulas: SetupFormula[]
  rules: SetupRules
}

/**
 * What a rule's blank says (CBK12). A count with no field takes its size from the drawn shape; a band
 * or a slope with none keeps the condition's own thickness or slope, which no drawn shape gives.
 */
export const RULE_BLANK_WORDS = {
  band: 'no field',
  countWidth: 'the drawn shape',
  countLength: 'the drawn shape',
  slope: 'no field',
} as const

/** What "How it is measured" edits. */
export type SetupRulesDraft = Pick<SetupDraft, 'rules'>

/** A field a rule's picker offers (F8): its id, its name and what it holds. */
export interface SetupFieldOption {
  value: string
  label: string
  kind: SetupInputKind
}

export const FORMULA_SYNTAX = Object.freeze({ bracketedNamesOnly: true })

const fold = (text: string) => text.trim().toLowerCase()

/**
 * What the formula at `index` can read, for the formula field: the inputs, the formulas before it
 * and the measures, each name once (a condition's Depth is an input and a measure).
 */
export function setupFormulaTokens(
  draft: SetupDraft,
  measures: readonly string[],
  index: number,
): FormulaToken[] {
  const tokens: FormulaToken[] = [
    ...draft.inputs.map(
      (input): FormulaToken => ({
        kind: 'variable',
        id: input.id,
        name: input.name,
        group: 'Inputs',
      }),
    ),
    ...draft.formulas.slice(0, index).map(
      (formula): FormulaToken => ({
        kind: 'formula',
        id: formula.id,
        name: formula.name,
        group: 'Formulas',
        description: formula.formula,
      }),
    ),
    ...measures.map(
      (name): FormulaToken => ({
        kind: 'field',
        id: `measure:${name}`,
        name,
        group: 'Measures',
      }),
    ),
  ]
  return tokens.filter(
    (token, at) => tokens.findIndex((other) => fold(other.name) === fold(token.name)) === at,
  )
}

const DRAWN_WORDS: Readonly<Record<SetupDrawnAs, string>> = {
  area: 'an area',
  linear: 'a line',
  perimeter: 'a perimeter',
  count: 'a count',
}

export const MEASURE_TO_WORDS: Readonly<Record<SetupMeasureTo, string>> = {
  inside: 'the inside face',
  centerline: 'the centerline',
  outside: 'the outside face',
}

export const PERIMETER_WORDS: Readonly<Record<SetupPerimeter, string>> = {
  outer: 'the outer perimeter',
  inner: 'the hole perimeter',
  total: 'the total perimeter',
}

/** The input a rule names, by id. */
const inputName = (draft: SetupDraft, id: string | undefined) =>
  draft.inputs.find((input) => input.id === id)?.name

/**
 * How it is measured, read back as sentences (WB47): the words the family or condition shows, the
 * template's preview and the agent's summary say the same thing.
 */
export function setupSentences(draft: SetupDraft, drawnAs: SetupDrawnAs | undefined): string[] {
  const { rules } = draft
  const out = [drawnAs ? `Drawn as ${DRAWN_WORDS[drawnAs]}.` : 'Drawn as its conditions are.']
  if (drawnAs === 'area' || drawnAs === 'perimeter')
    out.push(`Measure to ${MEASURE_TO_WORDS[rules.measureTo ?? 'inside']}.`)
  const band = inputName(draft, rules.band)
  if (band) out.push(`Draw the band from: ${band}.`)
  const width = inputName(draft, rules.countWidth)
  const length = inputName(draft, rules.countLength)
  if (width && length) out.push(`Draw W × L from: ${width} × ${length}.`)
  else if (width) out.push(`Draw the size from: ${width}.`)
  const slope = inputName(draft, rules.slope)
  if (slope) out.push(`Draw the slope from: ${slope}.`)
  if (rules.perimeterReads) out.push(`Perimeter reads ${PERIMETER_WORDS[rules.perimeterReads]}.`)
  return out
}
