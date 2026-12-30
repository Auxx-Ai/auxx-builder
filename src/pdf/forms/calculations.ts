/**
 * Form calculations (`FA-g`): a field's **Calculate** formula (`qty * price`, `sum(a, b)`,
 * `round(subtotal * 0.0825, 2)`, on the shared formula engine with `FORM_CALCULATION_SYNTAX`) and
 * its three lives:
 *
 * - **Export (`calculationScript`, `calculationOrder`):** each calculated field gets a plain
 *   JavaScript `/AA /C`: `AFSimple_Calculate("SUM", new Array ("a", "b"));` when the formula is a
 *   pure sum, product, average, min or max of fields (Acrobat's own Calculate tab writes the same),
 *   else a short generated script reading `this.getField(name).value` with Acrobat's numeric
 *   coercion, headed by the marker line `// auxx-formula: "<formula>"` so Auxx knows its own
 *   scripts. The form's `/CO` is `formCalculationOrder` (each field after the fields it reads).
 * - **Open (`formulaOfCalculationScript`, `fileFormCalculations`):** a file's `/AA /C` that is
 *   `AFSimple_Calculate` or carries the marker is read back as a formula; the file's calculated
 *   fields whose formula is valid on its fields (names, the subset, no cycle) run in Auxx. Any other
 *   script stays as the file has it, and the scripts notice (F11) names only those fields
 *   (`unrecognizedScriptFields`).
 * - **Fill (`computedFormValues`):** every calculated field's value from the others in calculation
 *   order, as Acrobat computes it: an empty or non-numeric value reads 0, a ticked checkbox its
 *   export value (`Yes` reads 0), a result that is no finite number shows empty. Calculated fields
 *   are read-only in fill.
 */
import {
  evaluateFormula,
  type FormulaNode,
  formatFormula,
  formulaDependencies,
} from '../../formula/formula'
import type { PdfFormField, PdfFormFields } from '../../integrations/pdf'
import type { PdfFormValue, PdfFormValues } from '../model/form'
import {
  formCalculationCycle,
  formCalculationError,
  formCalculationOrder,
  type PdfFormFieldRecord,
  parseFormCalculation,
} from '../model/owned-form'

// ---------------------------------------------------------------------------------------------
// Values

/**
 * A field value as a number, as Acrobat's `AFMakeNumber` reads it: digits with one decimal point or
 * comma and an optional sign, spaces ignored; anything else (empty text, `Off`, `Yes`) is 0.
 */
export function formNumber(value: PdfFormValue | number | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (value === null || value === undefined || typeof value === 'boolean') return 0
  const text = Array.isArray(value)
    ? (value[0] ?? '')
    : typeof value === 'object'
      ? value.radio
      : value
  const plain = text.replace(/\s/g, '').replace(',', '.')
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(plain) ? Number.parseFloat(plain) : 0
}

/** A computed number as the field's text: rounded off float noise; empty for no finite number. */
export function formNumberText(value: number): string {
  if (!Number.isFinite(value)) return ''
  const rounded = Number(value.toPrecision(15))
  return String(rounded === 0 ? 0 : rounded)
}

/** What `computedFormValues` reads of a field. */
export interface PdfCalculatedFormField {
  name: string
  kind: string
  calculate?: string
  /** What the field shows without an override (else `defaultValue`). */
  baseValue?: PdfFormValue | null
  defaultValue?: PdfFormValue | null
  /** A checkbox's export value when on, from its first widget. */
  widgets?: readonly { onValue?: string }[]
}

/**
 * The form's values with every calculated field's value computed (module notes), in calculation
 * order. `values` itself when nothing differs, so a store that compares by identity keeps it. A
 * form with a cycle or a formula that does not parse leaves those fields as they are.
 */
export function computedFormValues(
  form: { readonly fields: readonly PdfCalculatedFormField[] },
  values: PdfFormValues | undefined,
): PdfFormValues | undefined {
  const calculated = form.fields.filter((field) => field.calculate !== undefined)
  if (!calculated.length) return values
  const order = formCalculationOrder(calculated)
  if (!order) return values
  const byName = new Map(form.fields.map((field) => [field.name, field]))
  const computed = new Map<string, string>()
  const numberOf = (name: string): number => {
    const own = computed.get(name)
    if (own !== undefined) return formNumber(own)
    const field = byName.get(name)
    if (!field) return 0
    const value =
      values && Object.hasOwn(values, name)
        ? values[name]
        : (field.baseValue ?? field.defaultValue ?? null)
    if (field.kind === 'checkbox')
      return value === true
        ? formNumber(field.widgets?.find((w) => w.onValue)?.onValue ?? 'Yes')
        : 0
    return formNumber(value)
  }
  for (const name of order) {
    const field = byName.get(name)
    if (field?.calculate === undefined) continue
    const parsed = parseFormCalculation(field.calculate)
    if (!parsed.ok) continue
    const result = evaluateFormula(parsed.ast, numberOf)
    computed.set(
      name,
      result.ok && typeof result.value === 'number' ? formNumberText(result.value) : '',
    )
  }
  let out: PdfFormValues | undefined
  for (const [name, text] of computed) {
    const current = values && Object.hasOwn(values, name) ? values[name] : undefined
    if (current === text) continue
    out ??= { ...values }
    out[name] = text
  }
  return out ?? values
}

/** Whether a field is calculated, so read-only in fill (FA26). */
export const formFieldCalculated = (field: { calculate?: string }): boolean =>
  field.calculate !== undefined

// ---------------------------------------------------------------------------------------------
// Export: scripts

/** The marker line that heads the scripts Auxx generates (module notes). */
export const CALCULATION_SCRIPT_MARKER = '// auxx-formula: '

/** `AFSimple_Calculate`'s operations by formula function. */
const SIMPLE_OPERATIONS = {
  sum: 'SUM',
  product: 'PRD',
  average: 'AVG',
  min: 'MIN',
  max: 'MAX',
} as const
type SimpleFunction = keyof typeof SIMPLE_OPERATIONS
const SIMPLE_FUNCTIONS = Object.fromEntries(
  Object.entries(SIMPLE_OPERATIONS).map(([fn, op]) => [op, fn as SimpleFunction]),
) as Record<string, SimpleFunction>

/** A JavaScript string literal. */
const jsString = (text: string): string =>
  JSON.stringify(text).replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`)

/** The field names of a pure aggregate (`sum(a, b)`), or null. */
function simpleAggregate(ast: FormulaNode): { op: string; names: string[] } | null {
  if (ast.type !== 'call' || !Object.hasOwn(SIMPLE_OPERATIONS, ast.fn)) return null
  if (!ast.args.length || ast.args.some((arg) => arg.type !== 'name')) return null
  return {
    op: SIMPLE_OPERATIONS[ast.fn as SimpleFunction],
    names: ast.args.map((arg) => (arg as { name: string }).name),
  }
}

/** The JavaScript of a formula's node (the subset of FA26; `v(name)` reads a field). */
function jsExpression(node: FormulaNode, helpers: Set<string>): string {
  const js = (child: FormulaNode) => jsExpression(child, helpers)
  switch (node.type) {
    case 'number':
      return String(node.value)
    case 'name':
      helpers.add('v')
      return `v(${jsString(node.name)})`
    case 'unary':
      return `(-${js(node.operand)})`
    case 'binary': {
      // JavaScript's `^` is a bitwise XOR: a power is `Math.pow` (RFD13).
      if (node.op === '^') return `Math.pow(${js(node.left)}, ${js(node.right)})`
      const op = node.op === '=' ? '==' : node.op
      return `(${js(node.left)} ${op} ${js(node.right)})`
    }
    case 'call': {
      const args = node.args.map(js)
      switch (node.fn) {
        case 'if':
          return `(${args[0]} ? ${args[1]} : ${args[2]})`
        case 'sum':
          return `(${args.join(' + ')})`
        case 'product':
          return `(${args.join(' * ')})`
        case 'average':
          return `((${args.join(' + ')}) / ${args.length})`
        case 'min':
          return `Math.min(${args.join(', ')})`
        case 'max':
          return `Math.max(${args.join(', ')})`
        case 'abs':
          return `Math.abs(${args[0]})`
        case 'round':
          helpers.add('rnd')
          return `rnd(${args[0]}, ${args[1] ?? '0'})`
        default:
          throw new Error(`No form script for ${node.fn}`)
      }
    }
    default:
      throw new Error(`No form script for ${node.type}`)
  }
}

/** The helper functions of a generated script (Acrobat's coercion; half away from zero). */
const HELPERS: Record<string, string> = {
  v: 'function v(n) { var f = d.getField(n); if (f == null) return 0; var x = f.value; if (typeof x == "number") return x; x = String(x).replace(/\\s/g, "").replace(",", "."); return /^[+-]?(\\d+\\.?\\d*|\\.\\d+)$/.test(x) ? parseFloat(x) : 0; }',
  rnd: 'function rnd(x, p) { var m = Math.pow(10, p); return (x < 0 ? -1 : 1) * Math.round(Math.abs(x) * m) / m; }',
}

/**
 * The `/AA /C` JavaScript of a calculated field (module notes), or null for a field without a
 * calculation or with one that does not parse or translate.
 */
export function calculationScript(field: Pick<PdfFormFieldRecord, 'calculate'>): string | null {
  if (field.calculate === undefined) return null
  const parsed = parseFormCalculation(field.calculate)
  if (!parsed.ok) return null
  // The subset and names are the model's check; names here are any (the form's own check runs on save).
  const names = new Set(formulaDependencies(parsed.ast))
  if (formCalculationError('', field.calculate, names)) return null
  const simple = simpleAggregate(parsed.ast)
  if (simple)
    return `AFSimple_Calculate(${jsString(simple.op)}, new Array (${simple.names.map(jsString).join(', ')}));`
  const helpers = new Set<string>()
  const expression = jsExpression(parsed.ast, helpers)
  return [
    `${CALCULATION_SCRIPT_MARKER}${jsString(formatFormula(parsed.ast))}`,
    'var d = this;',
    ...['v', 'rnd'].filter((name) => helpers.has(name)).map((name) => HELPERS[name]),
    `var r = ${expression};`,
    'event.value = isFinite(r) ? +r.toPrecision(15) : "";',
  ].join('\n')
}

/** The form's calculation order (`/CO`): the calculated fields' names, empty with a cycle. */
export function calculationOrder(form: {
  readonly fields: readonly Pick<PdfFormFieldRecord, 'name' | 'calculate'>[]
}): string[] {
  return formCalculationOrder(form.fields) ?? []
}

// ---------------------------------------------------------------------------------------------
// Open: reading scripts back

/** The string literals of a JavaScript list (`"a", 'b'`), unescaped; null when anything else. */
function stringLiterals(source: string): string[] | null {
  const out: string[] = []
  const pattern = /\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*(,|$)/y
  let index = 0
  if (!source.trim()) return out
  while (index < source.length) {
    pattern.lastIndex = index
    const match = pattern.exec(source)
    if (!match) return null
    out.push((match[1] ?? match[2]).replace(/\\(.)/gs, '$1'))
    index = pattern.lastIndex
    if (!match[3]) break
  }
  return index >= source.length ? out : null
}

const AF_SIMPLE =
  /^\s*AFSimple_Calculate\s*\(\s*(["'])(SUM|PRD|AVG|MIN|MAX)\1\s*,\s*(?:new\s+Array\s*\(([^)]*)\)|\[([^\]]*)\]|(["'])((?:(?!\5).)*)\5)\s*\)\s*;?\s*$/s

/**
 * The formula a calculation script stands for: `AFSimple_Calculate` with its fields, or a script
 * headed by Auxx's marker (its formula, when it parses and translates); null for any other script.
 */
export function formulaOfCalculationScript(script: string): string | null {
  const simple = AF_SIMPLE.exec(script)
  if (simple) {
    const names =
      simple[6] !== undefined
        ? simple[6]
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
        : stringLiterals(simple[3] ?? simple[4] ?? '')
    if (!names?.length) return null
    return formatFormula({
      type: 'call',
      fn: SIMPLE_FUNCTIONS[simple[2]],
      args: names.map((name) => ({ type: 'name', name })),
    })
  }
  const first = script.trimStart().split('\n', 1)[0].trim()
  if (!first.startsWith(CALCULATION_SCRIPT_MARKER)) return null
  let formula: unknown
  try {
    formula = JSON.parse(first.slice(CALCULATION_SCRIPT_MARKER.length))
  } catch {
    return null
  }
  if (typeof formula !== 'string') return null
  const parsed = parseFormCalculation(formula)
  if (!parsed.ok) return null
  const names = new Set(formulaDependencies(parsed.ast))
  return formCalculationError('', formula, names) ? null : formula
}

/** A file field's calculation script (`/AA /C`), or null. */
const calculationScriptOf = (field: PdfFormField): string | null =>
  field.scripts && Object.hasOwn(field.scripts, 'C') ? field.scripts.C : null

const recognized = new WeakMap<object, ReadonlyMap<string, string>>()
/** The reader's fields `fileFormCalculations` found calculated. */
const calculatedFileFields = new WeakSet<PdfFormField>()

/**
 * Whether a file's field runs a calculation in Auxx (read-only in fill). Known once its form went
 * through `fileFormCalculations`, as `indexFormFields` does for every source.
 */
export const fileFieldCalculated = (field: PdfFormField): boolean => calculatedFileFields.has(field)

/**
 * The file's calculations Auxx runs: field name → formula, for the text fields whose `/AA /C` is
 * recognized (`formulaOfCalculationScript`) and valid on the file's fields (known names, not the
 * field itself, no cycle; a cycle drops every field on it). Cached per reader result.
 */
export function fileFormCalculations(
  form: Pick<PdfFormFields, 'fields'>,
): ReadonlyMap<string, string> {
  const cached = recognized.get(form)
  if (cached) return cached
  const names = new Set(form.fields.map((field) => field.name))
  let found: { name: string; calculate: string }[] = []
  for (const field of form.fields) {
    const script = calculationScriptOf(field)
    if (field.kind !== 'text' || script === null) continue
    const formula = formulaOfCalculationScript(script)
    if (formula !== null && !formCalculationError(field.name, formula, names))
      found.push({ name: field.name, calculate: formula })
  }
  // A cycle drops its fields; look again until none is left.
  for (let cycle = formCalculationCycle(found); cycle; cycle = formCalculationCycle(found)) {
    const on = new Set(cycle)
    found = found.filter((field) => !on.has(field.name))
  }
  const map = new Map(found.map((field) => [field.name, field.calculate]))
  for (const field of form.fields) if (map.has(field.name)) calculatedFileFields.add(field)
  recognized.set(form, map)
  return map
}

/**
 * The fields whose scripts do not run in Auxx: any action but a recognized calculation. With
 * scripts the reader could not place on a field (`strayScripts`, or a reader result without the
 * per-field scripts), null: the whole form's scripts are in doubt.
 */
export function unrecognizedScriptFields(
  form: Pick<PdfFormFields, 'fields' | 'hasScripts' | 'strayScripts'>,
): string[] | null {
  if (!form.hasScripts) return []
  if (form.strayScripts !== false) return null
  const running = fileFormCalculations(form)
  const out: string[] = []
  for (const field of form.fields) {
    const triggers = Object.keys(field.scripts ?? {})
    if (triggers.some((trigger) => trigger !== 'C' || !running.has(field.name)))
      out.push(field.name)
  }
  // `/CO` alone, with every calculation recognized, is no script that fails to run.
  return out
}
