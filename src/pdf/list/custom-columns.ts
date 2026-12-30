/**
 * Custom columns of the Markups List (PDF-4 plan, P4-g): the columns of `markupsList.customColumns`
 * (Bluebeam's `/BSIAnnotColumns`) as the list shows them: headings, each markup's value
 * (`markup.customValues`, Bluebeam's `/BSIColumnData`), and formula columns computed over the
 * markup's quantities.
 *
 * Formulas are Bluebeam's expressions, kept as the file writes them (`"[Length] * 2"`), read by the
 * shared formula engine (`src/formula`): numbers, `+ - * /`, parentheses, unary minus and names in
 * brackets, and also comparisons, `and`, `or`, `not`, `if`, `min`, `max`, `floor`, `ceil`, `round`
 * and unit literals (`10'`, `3m`). A name is a quantity (`Length`, `Area`, `Volume`, `Wall Area`,
 * `Count`, `Angle`, …) in the markup's own format units (feet, m², degrees: what its row shows;
 * length literals are read in the same unit), another number or formula column by name, or a field
 * of the project's list (`[Clear height]`, `[Phase]`, `[Repeat]`) read by the one order for the
 * markup or part (F5, F6). A choice field is only compared, with `=` or `!=`, with text in quotes
 * (`[Phase] = "Podium"`, without regard to case): a yes/no value for `if`, `and`, `or`, `not` and
 * rule bands; a yes/no field is a yes/no value. Names match without regard to case or spaces around
 * them. A formula whose names have no value for a markup, or that divides by zero, is blank for it;
 * a formula that does not parse, names nothing known or refers to itself is blank for every markup
 * and says why in the cell's tooltip.
 *
 * A rule column gives the label of the first of its bands whose condition (a formula giving yes or
 * no) holds, else its otherwise; a formula reads the band's value as `[Shoring band.value]`.
 *
 * Values are per part: a markup split by the zones that set fields has a context per part, with the
 * part's quantities, its share and its field values; a number column that divides over zones
 * (`split` `share`, the default) is read at the part's share, a rate (`whole`) as typed.
 */
import {
  evaluateFormula,
  type FormulaNode,
  type FormulaSyntax,
  type FormulaValue,
  formulaDependencies,
  parseFormula,
} from '../../formula/formula'
import type { PdfMeasureFormat } from '../model/calibration'
import { customColumnIdOf, customColumnKey, type PdfCustomColumn } from '../model/markups-list'
import type { PdfDocumentRecords } from '../model/document'
import { type PdfField, type PdfFieldValue, REPEAT_FIELD } from '../model/field'
import { rowsFieldsOf, rowsTotalsOfField } from '../model/rows-field'
import { measureQuantityInUnit, type PdfMeasureQuantityKind } from '../measure/format'
import type { MarkupsListColumnInfo } from './columns'

// ---------------------------------------------------------------------------------------------
// Headings

/** The kind names in the column setup dialog. */
export const CUSTOM_COLUMN_KIND_NAMES = Object.freeze({
  text: 'Text',
  number: 'Number',
  choice: 'Choice',
  formula: 'Formula',
  rule: 'Rule',
} as const)

const isNumericColumn = (column: PdfCustomColumn): boolean =>
  column.kind === 'number' || column.kind === 'formula'

/** A custom column as a list column: its name as the heading, numbers right-aligned. */
export function customColumnInfo(column: PdfCustomColumn): MarkupsListColumnInfo {
  const numeric = isNumericColumn(column)
  return {
    id: customColumnKey(column.id),
    heading: column.name,
    align: numeric ? 'right' : 'left',
    numeric,
  }
}

// ---------------------------------------------------------------------------------------------
// Formulas

/**
 * The grammar of custom formulas: the shared engine (`src/formula`) with Bluebeam's habits: names
 * only in brackets, `1,5` as a decimal outside a call, exponents; and text in double quotes, which
 * `customFormulaError` allows only compared with a choice field (`"` after digits stays inches).
 */
export const CUSTOM_FORMULA_SYNTAX: FormulaSyntax = Object.freeze({
  bracketedNamesOnly: true,
  decimalComma: true,
  exponent: true,
  text: true,
})

export type CustomFormulaParse =
  | { ok: true; node: FormulaNode; names: string[] }
  | { ok: false; error: string }

/** A name as formulas compare it: trimmed, inner spaces single, lower case. */
export const formulaNameKey = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').toLowerCase()

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/** Parses are reused: one expression is read for every markup and every zone part. */
const parseCache = new Map<string, CustomFormulaParse>()
const PARSE_CACHE_LIMIT = 500

/** Parses a formula; the names it uses, each once (compared as `formulaNameKey`), as written. */
export function parseCustomFormula(expression: string): CustomFormulaParse {
  const cached = parseCache.get(expression)
  if (cached) return cached
  const parsed = parseFormula(expression, CUSTOM_FORMULA_SYNTAX)
  let result: CustomFormulaParse
  if (!parsed.ok) result = { ok: false, error: sentence(parsed.error) }
  else {
    const names = new Map<string, string>()
    for (const name of formulaDependencies(parsed.ast))
      if (!names.has(formulaNameKey(name))) names.set(formulaNameKey(name), name)
    result = { ok: true, node: parsed.ast, names: [...names.values()] }
  }
  if (parseCache.size >= PARSE_CACHE_LIMIT) parseCache.clear()
  parseCache.set(expression, result)
  return result
}

/**
 * The quantities a formula can name, with how each is read: a list quantity in the markup's format
 * units, or `percent` (Waste, a plain number). `ST-2` adds the takeoff quantities and settings
 * formwork needs: Perimeter, Plan Area, Contact Area, Footprint Area, Height, Thickness, Deduct and
 * Waste (`depth`: Thickness's old name, still read: PO13).
 */
export const CUSTOM_FORMULA_QUANTITIES = Object.freeze({
  length: { name: 'Length', quantity: 'length' },
  area: { name: 'Area', quantity: 'area' },
  volume: { name: 'Volume', quantity: 'volume' },
  'wall area': { name: 'Wall Area', quantity: 'wall-area' },
  count: { name: 'Count', quantity: 'count' },
  angle: { name: 'Angle', quantity: 'angle' },
  perimeter: { name: 'Perimeter', quantity: 'length' },
  'plan area': { name: 'Plan Area', quantity: 'area' },
  'contact area': { name: 'Contact Area', quantity: 'area' },
  'footprint area': { name: 'Footprint Area', quantity: 'area' },
  height: { name: 'Height', quantity: 'length' },
  depth: { name: 'Depth', quantity: 'length' },
  thickness: { name: 'Thickness', quantity: 'length' },
  deduct: { name: 'Deduct', quantity: 'length' },
  waste: { name: 'Waste', quantity: 'percent' },
} as const satisfies Record<string, { name: string; quantity: PdfMeasureQuantityKind | 'percent' }>)
export type FormulaQuantityKey = keyof typeof CUSTOM_FORMULA_QUANTITIES

const formulaQuantity = (name: string) =>
  Object.hasOwn(CUSTOM_FORMULA_QUANTITIES, formulaNameKey(name))
    ? CUSTOM_FORMULA_QUANTITIES[formulaNameKey(name) as FormulaQuantityKey]
    : null

/**
 * The quantities that divide over zone parts (a part has its share of them); the others (Angle,
 * Height, Thickness, Deduct, Waste) are the same in every part.
 */
const EXTENSIVE_QUANTITIES: readonly FormulaQuantityKey[] = [
  'length',
  'area',
  'volume',
  'wall area',
  'count',
  'perimeter',
  'plan area',
  'contact area',
  'footprint area',
]

/** `quantities` of a whole markup taken at `share` (a part whose own quantities are unknown). */
export function sharedFormulaQuantities(
  quantities: CustomFormulaContext['quantities'],
  share: number,
): CustomFormulaContext['quantities'] {
  const out = { ...quantities }
  for (const key of EXTENSIVE_QUANTITIES) {
    const value = out[key]
    if (value !== undefined) out[key] = value * share
  }
  return out
}

/**
 * The fields formulas can name: the project's list and Repeat. The same array while
 * `records.fields` is (the faults are cached by it).
 */
export function formulaFieldsOf(records: Pick<PdfDocumentRecords, 'fields'>): readonly PdfField[] {
  const fields = records.fields ?? NO_FIELDS
  let held = formulaFieldsCache.get(fields)
  if (!held)
    formulaFieldsCache.set(
      fields,
      (held = Object.freeze([
        ...fields,
        // OP12: a Rows field's totals read as `[Field · Variable]`, its Qty among them (OP41).
        ...rowsFieldsOf(fields).flatMap((rows) =>
          rowsTotalsOfField(rows).map((total) => total.definition),
        ),
        REPEAT_FIELD,
      ])),
    )
  return held
}
const NO_FIELDS: readonly PdfField[] = Object.freeze([])
const formulaFieldsCache = new WeakMap<readonly PdfField[], readonly PdfField[]>()

/**
 * The field `name` names among `fields` (F2: names are unique in the list, measures included, so
 * the name alone is enough); `null` when it names none. The drawing's measures are read as the
 * quantities of `CUSTOM_FORMULA_QUANTITIES`, which win over a field of the same name.
 */
export function namedField(name: string, fields: readonly PdfField[]): PdfField | null {
  const key = formulaNameKey(name)
  return fields.find((field) => formulaNameKey(field.name) === key) ?? null
}

const RULE_VALUE_SUFFIX = '.value'

/**
 * The rule column a name reads the band value of: `[Shoring band.value]` names the value of the
 * band of rule column "Shoring band" that holds; `null` otherwise.
 */
export function ruleValueColumn(
  name: string,
  byName: ReadonlyMap<string, PdfCustomColumn>,
): PdfCustomColumn | null {
  const key = formulaNameKey(name)
  if (!key.endsWith(RULE_VALUE_SUFFIX)) return null
  const other = byName.get(formulaNameKey(key.slice(0, -RULE_VALUE_SUFFIX.length)))
  return other?.kind === 'rule' ? other : null
}
/** The formulas a column computes with: a formula's expression, a rule column's band conditions. */
type ComputedColumn = Pick<PdfCustomColumn, 'id' | 'expression'> &
  Partial<Pick<PdfCustomColumn, 'kind' | 'bands'>>
const expressionsOf = (column: ComputedColumn): string[] =>
  column.kind === 'rule' ? (column.bands ?? []).map((band) => band.when) : [column.expression ?? '']

/**
 * Why a formula of `columns`, or the band conditions of a rule column, cannot be evaluated (one
 * does not parse, names something unknown, or reaches itself through other formulas or rules), or
 * `null`. Quantities win over a custom column of the same name, and columns over a field of
 * `fields` (F2); a text or choice column cannot be named, a choice field only compared with text in
 * quotes (`textUseError`), a rule column only by its band value (`[Shoring band.value]`).
 */
export function customFormulaError(
  column: ComputedColumn,
  columns: readonly PdfCustomColumn[],
  fields: readonly PdfField[] = [],
): string | null {
  const byName = new Map(columns.map((other) => [formulaNameKey(other.name), other]))
  // A name that reads a choice field (quantities and columns win over fields).
  const textField = (name: string): PdfField | null => {
    if (formulaQuantity(name) || byName.has(formulaNameKey(name)) || ruleValueColumn(name, byName))
      return null
    const named = namedField(name, fields)
    return named && isTextField(named) ? named : null
  }
  const visit = (current: ComputedColumn, path: string[]): string | null => {
    const own = current.id === column.id
    const expressions = expressionsOf(current)
    for (const [index, expression] of expressions.entries()) {
      const where = current.kind === 'rule' && own ? `Band ${index + 1}: ` : ''
      const parsed = parseCustomFormula(expression)
      if (!parsed.ok) {
        if (own) return `${where}${parsed.error}`
        continue
      }
      for (const name of parsed.names) {
        if (formulaQuantity(name)) continue
        const other = byName.get(formulaNameKey(name)) ?? ruleValueColumn(name, byName)
        if (!other) {
          if (!namedField(name, fields))
            return `${where}The formula names "${name}", which is no quantity, no number, formula or rule column and no field.`
          continue
        }
        if (other.kind === 'rule' && formulaNameKey(other.name) === formulaNameKey(name))
          return `${where}The formula names "${other.name}", a rule column; its band value is [${other.name}.value].`
        if (other.kind === 'text' || other.kind === 'choice')
          return `${where}The formula names "${other.name}", a ${other.kind} column; only numbers can be computed.`
        if (other.kind !== 'formula' && other.kind !== 'rule') continue
        if (other.id === column.id || path.includes(other.id))
          return `${where}The formula reaches itself through "${other.name}".`
        // Another formula's own fault shows on that column.
        const nested = visit(other, [...path, other.id])
        if (nested) return `${where}${nested}`
      }
      const text = textUseError(parsed.node, textField)
      if (text) return `${where}${text}`
    }
    return null
  }
  return visit(column, [column.id])
}

const isTextField = (field: Pick<PdfField, 'kind'>): boolean => field.kind === 'choice'

/**
 * Why `node` uses text where formulas cannot: text in quotes and the choice fields names read
 * (`textField`) are only compared with each other, by `=` or `!=` (a yes/no value); `null` when it
 * does not.
 */
function textUseError(
  node: FormulaNode,
  textField: (name: string) => PdfField | null,
): string | null {
  const isText = (side: FormulaNode) =>
    side.type === 'text' || (side.type === 'name' && textField(side.name) !== null)
  switch (node.type) {
    case 'text':
      return `Text in quotes ("${node.value}") is only compared with a choice field, with = or !=.`
    case 'name': {
      const field = textField(node.name)
      return field
        ? `The formula names "${field.name}", a choice field; compare it with text in quotes, as [${node.name}] = "…".`
        : null
    }
    case 'unary':
      return textUseError(node.operand, textField)
    case 'call':
      for (const arg of node.args) {
        const error = textUseError(arg, textField)
        if (error) return error
      }
      return null
    case 'binary':
      if ((node.op === '=' || node.op === '!=') && (isText(node.left) || isText(node.right)))
        return isText(node.left) && isText(node.right)
          ? null
          : `\`${node.op}\` compares text only with text: a choice field with text in quotes.`
      return textUseError(node.left, textField) ?? textUseError(node.right, textField)
    default:
      return null
  }
}

/**
 * The fields a column reads, directly or through the formulas and rules it names, in the order of
 * `fields`: the fields a markup is split by before the column's values are grouped (the Summary's
 * column level, the list's grouping by a column, the list's parts).
 */
export function columnFieldIds(
  column: PdfCustomColumn,
  columns: readonly PdfCustomColumn[],
  fields: readonly PdfField[],
): string[] {
  const byName = new Map(columns.map((other) => [formulaNameKey(other.name), other]))
  const found = new Set<string>()
  const seen = new Set<string>()
  const visit = (current: PdfCustomColumn) => {
    if (seen.has(current.id)) return
    seen.add(current.id)
    if (current.kind !== 'formula' && current.kind !== 'rule') return
    for (const expression of expressionsOf(current)) {
      const parsed = parseCustomFormula(expression)
      if (!parsed.ok) continue
      for (const name of parsed.names) {
        if (formulaQuantity(name)) continue
        const other = byName.get(formulaNameKey(name)) ?? ruleValueColumn(name, byName)
        if (other) visit(other)
        else {
          const named = namedField(name, fields)
          if (named) found.add(named.id)
        }
      }
    }
  }
  visit(column)
  return fields.filter((field) => found.has(field.id)).map((field) => field.id)
}

/** What a formula reads of one markup, or of one zone part of it. */
export interface CustomFormulaContext {
  /**
   * Real quantities (mm, mm², mm³, items, radians) and settings (mm; Waste in percent) the markup
   * has, by formula name.
   */
  quantities: Partial<Record<FormulaQuantityKey, number | undefined>>
  /** The format its values are written in; `null` without a scale (counts and angles still read). */
  format: PdfMeasureFormat | null
  /** Its saved custom values by column id. */
  values: Readonly<Record<string, string | number>>
  /**
   * The part's share of the markup: a number column that divides over zones (`split` `share`) is
   * read at this share. Absent: 1 (the whole markup).
   */
  share?: number
  /** The fields formulas can name (`formulaFieldsOf`); absent: none. */
  fields?: readonly PdfField[]
  /**
   * The markup's or part's value of a field by the one order (F5, F6), by field id; `null` or
   * undefined: no value here (also a whole markup whose parts differ: only its parts know). Absent:
   * no field has a value.
   */
  fieldIn?: (fieldId: string) => PdfFieldValue | null | undefined
}

/** Bounds the evaluation of formulas through other formulas (cycles are refused before this). */
const MAX_FORMULA_DEPTH = 32

/** A real length (mm) in the format's length unit, as formulas read lengths; null without one. */
const formulaLength = (mm: number, format: PdfMeasureFormat | null): number | null =>
  format ? measureQuantityInUnit(mm, 'length', format) : null

/**
 * `node` with its length literals (`10'`, `3m`, millimetres in the engine) in the format's length
 * unit, as lengths are read; `null` when it has one and there is no format.
 */
function withFormulaLengths(
  node: FormulaNode,
  format: PdfMeasureFormat | null,
): FormulaNode | null {
  switch (node.type) {
    case 'number': {
      if (node.unit !== 'length') return node
      const value = formulaLength(node.value, format)
      return value === null ? null : { ...node, value }
    }
    case 'unary': {
      const operand = withFormulaLengths(node.operand, format)
      return operand && { ...node, operand }
    }
    case 'binary': {
      const left = withFormulaLengths(node.left, format)
      const right = left && withFormulaLengths(node.right, format)
      return right && { ...node, left: left as FormulaNode, right }
    }
    case 'call': {
      const args: FormulaNode[] = []
      for (const arg of node.args) {
        const converted = withFormulaLengths(arg, format)
        if (!converted) return null
        args.push(converted)
      }
      return { ...node, args }
    }
    default:
      return node
  }
}

/**
 * The value of field `field` for a markup or part (F5, F6), as formulas read it: a number (a length
 * in the format's unit), yes/no, or a choice's name. Several choices are not read.
 */
function fieldFormulaValue(
  field: PdfField,
  context: CustomFormulaContext,
): FormulaValue | undefined {
  const value = context.fieldIn?.(field.id)
  if (value === null || value === undefined || Array.isArray(value)) return undefined
  if (field.kind === 'choice') return typeof value === 'string' ? value : undefined
  if (field.kind === 'boolean') return typeof value === 'boolean' ? value : undefined
  if (typeof value !== 'number') return undefined
  return field.kind === 'length' ? (formulaLength(value, context.format) ?? undefined) : value
}

/**
 * A rule column's result for one markup or part: the band that holds (its index, or `otherwise`),
 * its label and its value.
 */
export interface RuleResult {
  band: number | 'otherwise'
  label: string
  value?: number
}

/** Whether a band's condition holds: yes, or a number other than 0. */
const holds = (value: FormulaValue): boolean =>
  value === true || (typeof value === 'number' && value !== 0)

/**
 * Formulas and rules of `columns` over one context; each call follows names through other formulas
 * and rules' band values (`[Shoring band.value]`).
 */
function columnEvaluator(columns: readonly PdfCustomColumn[], context: CustomFormulaContext) {
  const byName = new Map(columns.map((other) => [formulaNameKey(other.name), other]))
  const share = context.share ?? 1
  const expression = (text: string, depth: number): FormulaValue | null => {
    if (depth > MAX_FORMULA_DEPTH) return null
    const parsed = parseCustomFormula(text)
    if (!parsed.ok) return null
    const node = withFormulaLengths(parsed.node, context.format)
    if (!node) return null
    const read = (name: string): FormulaValue | undefined => {
      const quantity = formulaQuantity(name)
      if (quantity) {
        const value = context.quantities[formulaNameKey(name) as FormulaQuantityKey]
        if (value === undefined) return undefined
        if (quantity.quantity === 'count' || quantity.quantity === 'percent') return value
        if (quantity.quantity === 'angle') return (value * 180) / Math.PI
        return context.format
          ? measureQuantityInUnit(value, quantity.quantity, context.format)
          : undefined
      }
      const other = byName.get(formulaNameKey(name))
      if (!other) {
        const ruled = ruleValueColumn(name, byName)
        if (ruled) return rule(ruled, depth + 1)?.value
        const named = namedField(name, context.fields ?? [])
        return named ? fieldFormulaValue(named, context) : undefined
      }
      if (other.kind === 'formula') return formula(other, depth + 1) ?? undefined
      const value = context.values[other.id]
      if (other.kind !== 'number' || typeof value !== 'number') return undefined
      return other.split === 'whole' ? value : value * share
    }
    const result = evaluateFormula(node, read)
    return result.ok ? result.value : null
  }
  const formula = (column: PdfCustomColumn, depth: number): FormulaValue | null =>
    expression(column.expression ?? '', depth)
  /**
   * The first band whose condition holds, else `otherwise`; `null` when none holds and there is no
   * otherwise, or when a condition before the one that holds has no value here (a zone with no
   * height is no band, not "otherwise").
   */
  const rule = (column: PdfCustomColumn, depth: number): RuleResult | null => {
    const bands = column.bands ?? []
    for (const [index, band] of bands.entries()) {
      const value = expression(band.when, depth)
      if (value === null) return null
      if (holds(value))
        return {
          band: index,
          label: band.label,
          ...(band.value === undefined ? {} : { value: band.value }),
        }
    }
    const otherwise = column.otherwise
    if (!otherwise) return null
    return {
      band: 'otherwise',
      label: otherwise.label,
      ...(otherwise.value === undefined ? {} : { value: otherwise.value }),
    }
  }
  return { formula, rule }
}

/**
 * The value of formula `column` for one markup or part (a number, or yes/no for a comparison), or
 * `null` (blank: a name with no value here, a division by zero). Assumes `customFormulaError`
 * found nothing; a fault still yields `null`, never a throw.
 */
export function evaluateCustomFormulaValue(
  column: PdfCustomColumn,
  columns: readonly PdfCustomColumn[],
  context: CustomFormulaContext,
): FormulaValue | null {
  return columnEvaluator(columns, context).formula(column, 0)
}

/**
 * The band of rule column `column` for one markup or part, or `null`: no band (shown "—" and
 * counted "without a band"). Assumes `customFormulaError` found nothing.
 */
export function evaluateRuleColumn(
  column: PdfCustomColumn,
  columns: readonly PdfCustomColumn[],
  context: CustomFormulaContext,
): RuleResult | null {
  return columnEvaluator(columns, context).rule(column, 0)
}

/** The number formula `column` gives one markup or part, or `null` (blank, or a yes/no value). */
export function evaluateCustomFormula(
  column: PdfCustomColumn,
  columns: readonly PdfCustomColumn[],
  context: CustomFormulaContext,
): number | null {
  const value = evaluateCustomFormulaValue(column, columns, context)
  return typeof value === 'number' ? value : null
}

/**
 * Whether formula `column` exports to Bluebeam as a formula (Q6): plain arithmetic (numbers,
 * `+ - * /`, parentheses) over quantities, number columns and other such formulas. A formula with
 * conditions, functions, unit literals or fields exports its values.
 */
export function isBluebeamFormula(
  column: Pick<PdfCustomColumn, 'id' | 'kind' | 'expression'>,
  columns: readonly PdfCustomColumn[],
): boolean {
  if (column.kind !== 'formula') return false
  const byName = new Map(columns.map((other) => [formulaNameKey(other.name), other]))
  const plain = (current: Pick<PdfCustomColumn, 'id' | 'expression'>, path: string[]): boolean => {
    const parsed = parseCustomFormula(current.expression ?? '')
    if (!parsed.ok) return false
    const arithmetic = (node: FormulaNode): boolean => {
      switch (node.type) {
        case 'number':
          return node.unit === 'number'
        case 'name':
          return true
        case 'unary':
          return node.op === '-' && arithmetic(node.operand)
        case 'binary':
          return (
            (node.op === '+' || node.op === '-' || node.op === '*' || node.op === '/') &&
            arithmetic(node.left) &&
            arithmetic(node.right)
          )
        default:
          return false
      }
    }
    if (!arithmetic(parsed.node)) return false
    return parsed.names.every((name) => {
      if (formulaQuantity(name)) return true
      const other = byName.get(formulaNameKey(name))
      if (!other) return false
      if (other.kind === 'number') return true
      if (other.kind !== 'formula' || path.includes(other.id)) return false
      return plain(other, [...path, other.id])
    })
  }
  return plain(column, [column.id])
}

/**
 * `expression` with every bracketed name equal to `from` written as `to` (a renamed column),
 * the rest unchanged; `null` when nothing changed.
 */
export function renameInFormula(expression: string, from: string, to: string): string | null {
  const key = formulaNameKey(from)
  let changed = false
  const next = expression.replace(/\[([^\]]*)\]/g, (whole, name: string) => {
    const named = formulaNameKey(name)
    // A rule column's band value is renamed with its column.
    if (named === `${key}${RULE_VALUE_SUFFIX}`) {
      changed = true
      return `[${to}${RULE_VALUE_SUFFIX}]`
    }
    if (named !== key) return whole
    changed = true
    return `[${to}]`
  })
  return changed ? next : null
}

// ---------------------------------------------------------------------------------------------
// Cells

/** Decimals of a number shown without set decimals (no float noise). */
const PLAIN_DECIMALS = 6

/** A number of a number or formula column as its cells show it. */
export function formatCustomNumber(value: number, decimals: number | undefined): string {
  return decimals === undefined
    ? String(Number(value.toFixed(PLAIN_DECIMALS)))
    : value.toFixed(decimals)
}

/** One markup's cell of a custom column. */
export interface CustomColumnCell {
  /** As shown ('' for none). */
  text: string
  /** The sort key: a number (number, formula), a text (text, choice) or `null` for blank. */
  sort: number | string | null
  /** The number a subtotal sums (number and formula columns). */
  number?: number
  /** A rule column's band. */
  rule?: RuleResult
}

const BLANK: CustomColumnCell = Object.freeze({ text: '', sort: null })

/** A formula cell: a number as its column writes it, a yes/no value as `yes` or `no` (not summed). */
const formulaCell = (value: FormulaValue | null, decimals: number | undefined): CustomColumnCell =>
  value === null
    ? BLANK
    : typeof value === 'boolean'
      ? { text: value ? 'yes' : 'no', sort: value ? 1 : 0 }
      : typeof value === 'string'
        ? BLANK
        : { text: formatCustomNumber(value, decimals), sort: value, number: value }

/**
 * A rule cell: the band's label, sorted in band order (otherwise after the bands), with the band's
 * place and value; blank without a band. Labels are not summed.
 */
const ruleCell = (column: PdfCustomColumn, result: RuleResult | null): CustomColumnCell =>
  result === null
    ? BLANK
    : {
        text: result.label,
        sort: result.band === 'otherwise' ? (column.bands?.length ?? 0) : result.band,
        rule: result,
      }

/**
 * The cells of every custom column for one markup or zone part (`context.share`: a number column
 * that divides over zones shows its share), by column id.
 */
export function customColumnCells(
  columns: readonly PdfCustomColumn[],
  context: CustomFormulaContext,
  formulaErrors: ReadonlyMap<string, string | null>,
  /** The columns whose cells are wanted (default: all); formulas still read every column. */
  wanted: readonly PdfCustomColumn[] = columns,
): Record<string, CustomColumnCell> {
  const cells: Record<string, CustomColumnCell> = {}
  const share = context.share ?? 1
  for (const column of wanted) {
    if (column.kind === 'formula') {
      cells[column.id] = formulaCell(
        formulaErrors.get(column.id) ? null : evaluateCustomFormulaValue(column, columns, context),
        column.decimals,
      )
      continue
    }
    if (column.kind === 'rule') {
      cells[column.id] = ruleCell(
        column,
        formulaErrors.get(column.id) ? null : evaluateRuleColumn(column, columns, context),
      )
      continue
    }
    const value = context.values[column.id]
    if (column.kind === 'number') {
      const number =
        typeof value !== 'number' ? null : column.split === 'whole' ? value : value * share
      cells[column.id] =
        number === null
          ? BLANK
          : { text: formatCustomNumber(number, column.decimals), sort: number, number }
    } else
      cells[column.id] = typeof value === 'string' && value ? { text: value, sort: value } : BLANK
  }
  return cells
}

/** The last faults worked out per list of columns, for the fields they were checked against. */
const errorsCache = new WeakMap<
  readonly PdfCustomColumn[],
  { fields: readonly PdfField[]; errors: ReadonlyMap<string, string | null> }
>()

/**
 * Each formula and rule column's fault (`customFormulaError`) by id; other kinds are absent.
 * Reused while the columns and fields are the same arrays (documents are immutable;
 * `formulaFieldsOf` keeps its array).
 */
export function customFormulaErrors(
  columns: readonly PdfCustomColumn[],
  fields: readonly PdfField[] = [],
): ReadonlyMap<string, string | null> {
  const cached = errorsCache.get(columns)
  if (cached?.fields === fields) return cached.errors
  const errors = new Map(
    columns
      .filter((column) => column.kind === 'formula' || column.kind === 'rule')
      .map((column) => [column.id, customFormulaError(column, columns, fields)]),
  )
  errorsCache.set(columns, { fields, errors })
  return errors
}

/** The value a custom cell's editor starts from; `undefined` for formulas (computed). */
export function customEditValue(
  column: PdfCustomColumn,
  values: Readonly<Record<string, string | number>> | undefined,
): string | undefined {
  if (column.kind === 'formula' || column.kind === 'rule') return undefined
  const value = values?.[column.id]
  if (column.kind === 'choice') return typeof value === 'string' && value ? value : NO_CHOICE
  return value === undefined ? '' : String(value)
}

/** The choice cell's blank entry (a select cannot hold an empty value). */
export const NO_CHOICE = '\u0000none'

/** The custom column of a list key in `columns`, or `undefined`. */
export function customColumnOfKey(
  columns: readonly PdfCustomColumn[],
  key: string,
): PdfCustomColumn | undefined {
  const id = customColumnIdOf(key)
  return id === null ? undefined : columns.find((column) => column.id === id)
}
