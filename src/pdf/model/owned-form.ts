/**
 * The owned form (schema 25): `records.form` on the PDF document. Absent while the form is the
 * file's (B2: fields derived from the source, only values saved in `records.formValues`); present
 * once the form is adopted (FA17), from then on the document's fields are these records. Values
 * stay in `records.formValues` by name either way (`form.ts`).
 *
 * - **Field and widget (FA20):** a field is the named value (kind, options, format, calculation,
 *   link); a widget is one box of it on one page. Two widgets of one field share its value.
 * - **Names** are unique in the document, never blank; dotted names keep their hierarchy on export,
 *   so no name may be the parent of another (`a` and `a.b`), and no part may be empty.
 * - **Tab order (FA33):** per page, exactly the page's widgets, in Tab order.
 * - **Behaviour later:** formats (FA27, `FA-f`), calculations (FA26, `FA-g`), links (FA35, `FA-j`)
 *   and buttons (FA28, `FA-k`) are saved shapes here; their packages act on them. A calculation is
 *   checked here for syntax, known field names, cycles and whether it translates to an Acrobat
 *   script (`formCalculationTranslationError`, FA26's subset; `FA-g`).
 * - **File objects (FA19):** an adopted field remembers its file object (`fileRef`); the funnel
 *   clears `unchanged` on the first edit of the field or its widgets (`markFormFieldEdits`), so
 *   Export can write untouched fields as the file had them.
 */
import {
  type FormulaNode,
  type FormulaSyntax,
  formulaDependencies,
  type ParseFormulaResult,
  parseFormula,
} from '../../formula/formula'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import type { PdfDocument } from './document'
import { isPdfFormValue, type PdfFormValue, UNSAVEABLE_FIELD_NAME } from './form'
import { isAssetId, isMarkupColor } from './markup-validation'

// ---------------------------------------------------------------------------------------------
// Shapes

/** What kind of field, as PDF says it (`/FT` with its flags). Date and Number are text (FA27). */
export type PdfFormFieldKind =
  | 'text'
  | 'checkbox'
  | 'radio'
  | 'dropdown'
  | 'listbox'
  | 'signature'
  | 'button'

export const PDF_FORM_FIELD_KINDS: readonly PdfFormFieldKind[] = [
  'text',
  'checkbox',
  'radio',
  'dropdown',
  'listbox',
  'signature',
  'button',
]

/** A widget's own rotation (`/MK /R`); PDF widgets take only these (FA21). */
export type PdfFormWidgetRotation = 0 | 90 | 180 | 270
export const PDF_FORM_WIDGET_ROTATIONS: readonly PdfFormWidgetRotation[] = [0, 90, 180, 270]

/** A widget's box in the page frame (mm, the unrotated page, as B2's `rectMm` and markups). */
export interface PdfFormBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** An indirect object of the source file (`12 0 R`). */
export interface PdfFormObjectRef {
  objectNumber: number
  generation: number
}

export type PdfFormFont = 'helvetica' | 'times' | 'courier' | 'inter'
export const PDF_FORM_FONTS: readonly PdfFormFont[] = ['helvetica', 'times', 'courier', 'inter']

export type PdfFormBorderStyle = 'solid' | 'dashed' | 'beveled' | 'inset' | 'underline'
export const PDF_FORM_BORDER_STYLES: readonly PdfFormBorderStyle[] = [
  'solid',
  'dashed',
  'beveled',
  'inset',
  'underline',
]

/** The mark of a checkbox or radio button when on (`/MK /CA`, Inspector "Style"). */
export type PdfFormCheckStyle = 'check' | 'circle' | 'cross' | 'square' | 'star' | 'diamond'
export const PDF_FORM_CHECK_STYLES: readonly PdfFormCheckStyle[] = [
  'check',
  'circle',
  'cross',
  'square',
  'star',
  'diamond',
]

/** Font sizes a widget may name, pt (Inspector: Auto, 6 to 24; files may carry others). */
export const PDF_FORM_FONT_SIZE_MIN_PT = 1
export const PDF_FORM_FONT_SIZE_MAX_PT = 144

export interface PdfFormWidgetStyle {
  font: PdfFormFont
  /** `'auto'` fits the box (`/DA` size 0). */
  fontSize: 'auto' | number
  /** `#rrggbb`. */
  textColor: string
  /** `#rrggbb`; absent: no border. */
  borderColor?: string
  /** pt, 0 or more. */
  borderWidth: number
  borderStyle: PdfFormBorderStyle
  /** `#rrggbb`; absent: transparent. */
  fillColor?: string
  /** Checkboxes and radio buttons: the mark when on; absent: the kind's default. */
  checkStyle?: PdfFormCheckStyle
}

export interface PdfFormWidgetRecord {
  id: string
  pageId: string
  box: PdfFormBox
  rotation: PdfFormWidgetRotation
  style: PdfFormWidgetStyle
  /** A checkbox's or radio button's export value when on; required for a radio button. */
  onValue?: string
  locked?: boolean
  /** The file's widget object, for an adopted widget (FA19). */
  fileRef?: PdfFormObjectRef
}

export type PdfFormTextAlign = 'left' | 'center' | 'right'
export const PDF_FORM_TEXT_ALIGNS: readonly PdfFormTextAlign[] = ['left', 'center', 'right']

export interface PdfFormTextOptions {
  multiline?: boolean
  /** Comb: `maxLength` cells; not with multiline or password. */
  comb?: boolean
  /** A positive whole number; absent: no limit. */
  maxLength?: number
  password?: boolean
  /** Scroll long text (`/Ff` DoNotScroll clear); absent: true. */
  scroll?: boolean
  align: PdfFormTextAlign
}

export interface PdfFormChoiceOption {
  /** The export value. */
  value: string
  label: string
}

export interface PdfFormChoiceOptions {
  options: PdfFormChoiceOption[]
  /** Dropdowns: also takes typed text. */
  editable?: boolean
  /** List boxes: more than one choice. */
  multiSelect?: boolean
  sort?: boolean
}

/** Acrobat's separator styles (`AFNumber_Format` `sepStyle` 0 to 4). */
export type PdfFieldNumberSeparator =
  | 'comma-dot'
  | 'none-dot'
  | 'dot-comma'
  | 'none-comma'
  | 'apostrophe-dot'
export const PDF_FIELD_NUMBER_SEPARATORS: readonly PdfFieldNumberSeparator[] = [
  'comma-dot',
  'none-dot',
  'dot-comma',
  'none-comma',
  'apostrophe-dot',
]
/** Acrobat's negative styles (`negStyle` 0 to 3). */
export type PdfFieldNegativeStyle = 'minus' | 'red' | 'parentheses' | 'red-parentheses'
export const PDF_FIELD_NEGATIVE_STYLES: readonly PdfFieldNegativeStyle[] = [
  'minus',
  'red',
  'parentheses',
  'red-parentheses',
]
export type PdfFieldSpecialFormat = 'zip' | 'zip4' | 'phone' | 'ssn'
export const PDF_FIELD_SPECIAL_FORMATS: readonly PdfFieldSpecialFormat[] = [
  'zip',
  'zip4',
  'phone',
  'ssn',
]

/** A range check (`AFRange_Validate`); at least one end. */
export interface PdfFieldRange {
  min?: number
  max?: number
}

/** A text field's format (FA27); written as Acrobat's standard calls by `FA-f`. */
export type PdfFieldFormat =
  | {
      kind: 'number'
      decimals: number
      separator: PdfFieldNumberSeparator
      negative: PdfFieldNegativeStyle
      currency?: { symbol: string; position: 'before' | 'after' }
      range?: PdfFieldRange
    }
  | { kind: 'percent'; decimals: number; separator: PdfFieldNumberSeparator; range?: PdfFieldRange }
  /** `pattern`: Acrobat's date pattern (`mm/dd/yyyy`). */
  | { kind: 'date'; pattern: string }
  /** `pattern`: Acrobat's time pattern (`HH:MM`, `h:MM tt`, …). */
  | { kind: 'time'; pattern: string }
  | { kind: 'special'; special: PdfFieldSpecialFormat }

/** The document data a field can show (FA35). */
export type PdfFieldDocumentItem =
  | 'page-label'
  | 'sheet-name'
  | 'sheet-number'
  | 'file-name'
  | 'document-title'
  | 'page-number'
  | 'page-count'
  | 'date'
  | 'project'
  | 'user'
export const PDF_FIELD_DOCUMENT_ITEMS: readonly PdfFieldDocumentItem[] = [
  'page-label',
  'sheet-name',
  'sheet-number',
  'file-name',
  'document-title',
  'page-number',
  'page-count',
  'date',
  'project',
  'user',
]

/**
 * A field's **Value from** other than Typed (FA35, FA36), acted on by `FA-j`. Ids are kept as
 * saved: a condition, zone or view deleted later leaves the link unresolved, not invalid.
 */
export type PdfFieldLink =
  | { source: 'document'; item: PdfFieldDocumentItem }
  /** A condition's quantity, optionally only inside one zone or one zone value of a zone set. */
  | {
      source: 'takeoff'
      measurementTypeId: string
      quantity: 1 | 2 | 3
      zoneId?: string
      /**
       * takeoff-fields.md F12: only the parts inside zones that give choice field `fieldId` the
       * value `value` (by name, trimmed and case-insensitive).
       */
      zoneField?: { fieldId: string; value: string }
      /**
       * Before takeoff fields: a category set's value, read as `zoneField` with the set's id as the
       * field's (the fields upgrade rewrites it to `zoneField`; one it could not is read so).
       */
      zone?: { zoneSetId: string; value: string }
    }
  /** A Summary view's total. */
  | { source: 'summary-view'; viewId: string }
  /** The Set's value of the same name (FA36). */
  | { source: 'set' }

/** A push button's action (FA28). */
export type PdfFormButtonAction =
  | { kind: 'reset' }
  | { kind: 'print' }
  | { kind: 'uri'; uri: string }
  | { kind: 'goto'; pageId: string }

export interface PdfFormButton {
  label: string
  imageAssetId?: string
  action: PdfFormButtonAction
}

/** The file's field object of an adopted field and whether it is still as the file had it (FA19). */
export interface PdfFormFileRef extends PdfFormObjectRef {
  unchanged: boolean
}

export interface PdfFormFieldRecord {
  id: string
  /** Unique in the document; dotted names keep their hierarchy on export. */
  name: string
  kind: PdfFormFieldKind
  /** `/TU`. */
  tooltip?: string
  required?: boolean
  readOnly?: boolean
  /** `/Ff` NoExport. */
  noExport?: boolean
  /** `/DV`: what Reset form returns to; its shape follows the kind. */
  defaultValue?: PdfFormValue
  /** Text fields. */
  text?: PdfFormTextOptions
  /** Dropdowns and list boxes. */
  choice?: PdfFormChoiceOptions
  /** Text fields (FA27). */
  format?: PdfFieldFormat
  /** Text fields: formula text on the formula engine, field names as variables (FA26). */
  calculate?: string
  link?: PdfFieldLink
  /** Push buttons (FA28). */
  button?: PdfFormButton
  /** An adopted field's file object (FA19). */
  fileRef?: PdfFormFileRef
  /** At least one. */
  widgets: PdfFormWidgetRecord[]
}

/** `records.form`: the owned form (FA17). */
export interface PdfOwnedForm {
  /** The source `assetId` whose fields were adopted; absent for a form begun in Auxx. */
  adoptedFrom?: string
  fields: PdfFormFieldRecord[]
  /** Per page id, that page's widget ids in Tab order (FA33); pages without widgets absent. */
  tabOrder: { [pageId: string]: string[] }
}

// ---------------------------------------------------------------------------------------------
// Helpers

/** The kind's value shape, for messages and defaults. */
export const formFieldHasValue = (kind: PdfFormFieldKind): boolean =>
  kind !== 'signature' && kind !== 'button'

/** Whether `value` is a value of a field of `kind` (a radio's choice not checked against buttons). */
export function formValueFitsKind(kind: PdfFormFieldKind, value: PdfFormValue): boolean {
  switch (kind) {
    case 'text':
    case 'dropdown':
      return typeof value === 'string'
    case 'checkbox':
      return typeof value === 'boolean'
    case 'radio':
      return typeof value === 'object' && !Array.isArray(value)
    case 'listbox':
      return Array.isArray(value)
    default:
      return false
  }
}

/** The empty value of a kind (a cleared field; what Reset gives without a default). */
export function emptyFormValue(kind: PdfFormFieldKind): PdfFormValue | null {
  switch (kind) {
    case 'text':
    case 'dropdown':
      return ''
    case 'checkbox':
      return false
    case 'listbox':
      return []
    default:
      return null
  }
}

/** The page ids with a widget of the form, in field order. */
export function formWidgetPageIds(form: PdfOwnedForm): string[] {
  const pages: string[] = []
  for (const field of form.fields)
    for (const widget of field.widgets)
      if (!pages.includes(widget.pageId)) pages.push(widget.pageId)
  return pages
}

/**
 * The Tab order of `form` brought in line with its widgets: each page keeps its listed widgets
 * that are still on it, in order, then the page's other widgets in field order (new fields go to
 * the end of their page, FA33); pages without widgets are dropped. Returns a new object.
 */
export function normalizedTabOrder(form: PdfOwnedForm): PdfOwnedForm['tabOrder'] {
  const onPage = new Map<string, string[]>()
  for (const field of form.fields)
    for (const widget of field.widgets) {
      const list = onPage.get(widget.pageId)
      if (list) list.push(widget.id)
      else onPage.set(widget.pageId, [widget.id])
    }
  const out: PdfOwnedForm['tabOrder'] = {}
  for (const [pageId, ids] of onPage) {
    const present = new Set(ids)
    const listed = Object.hasOwn(form.tabOrder, pageId) ? form.tabOrder[pageId] : []
    const ordered = listed.filter((id) => present.delete(id))
    for (const id of ids) if (present.has(id)) ordered.push(id)
    out[pageId] = ordered
  }
  return out
}

/** The parts of a dotted field name. */
const nameParts = (name: string): string[] => name.split('.')

/** Why `name` cannot name a field, or null (shape only; uniqueness is the form's). */
export function formFieldNameError(name: unknown): string | null {
  if (typeof name !== 'string' || !name.trim()) return 'A form field needs a name.'
  if (nameParts(name).some((part) => part === UNSAVEABLE_FIELD_NAME))
    return `A form field named "${name}" cannot be saved.`
  if (nameParts(name).some((part) => !part))
    return `The form field name "${name}" needs a name on each side of every dot.`
  return null
}

/**
 * Why `name` cannot join `taken` (the other fields' names), or null: equal to one, or the parent
 * or child of one (`a` and `a.b` cannot both be fields in PDF's tree).
 */
export function formFieldNameClash(name: string, taken: Iterable<string>): string | null {
  for (const other of taken) {
    if (other === name) return `A form field named "${name}" already exists.`
    if (other.startsWith(`${name}.`) || name.startsWith(`${other}.`))
      return `The form field "${name}" cannot sit beside "${other}": one would hold the other.`
  }
  return null
}

/**
 * `base` if no field of `taken` clashes with it, else `base_2`, `base_3` … (FA24); a name that
 * already ends in `_n` counts on from n (FA22).
 */
export function uniqueFormFieldName(base: string, taken: Iterable<string>): string {
  const names = [...taken]
  if (!formFieldNameClash(base, names)) return base
  const numbered = /^(.*)_(\d+)$/.exec(base)
  const stem = numbered ? numbered[1] : base
  let n = numbered ? Number(numbered[2]) + 1 : 2
  while (formFieldNameClash(`${stem}_${n}`, names)) n++
  return `${stem}_${n}`
}

/** The default name stems of new fields (FA7: `Text1`, `Check2` …). */
export const FORM_FIELD_NAME_STEMS: Readonly<Record<PdfFormFieldKind, string>> = Object.freeze({
  text: 'Text',
  checkbox: 'Check',
  radio: 'Group',
  dropdown: 'Dropdown',
  listbox: 'List',
  signature: 'Signature',
  button: 'Button',
})

/** The first `stem1`, `stem2` … no field of `taken` clashes with. */
export function numberedFormFieldName(stem: string, taken: Iterable<string>): string {
  const names = [...taken]
  let n = 1
  while (formFieldNameClash(`${stem}${n}`, names)) n++
  return `${stem}${n}`
}

// ---------------------------------------------------------------------------------------------
// Calculations

/**
 * The grammar of a form calculation (FA26): field names may be dotted (`order.qty`) or in
 * brackets (`[Line total]`), and `sum`, `product`, `average`, `abs` and `round(x, digits)` are
 * functions.
 */
export const FORM_CALCULATION_SYNTAX: Readonly<FormulaSyntax> = Object.freeze({
  dottedNames: true,
  formFunctions: true,
})

/** Parses a form calculation's text (`FORM_CALCULATION_SYNTAX`). */
export const parseFormCalculation = (formula: string): ParseFormulaResult =>
  parseFormula(formula, FORM_CALCULATION_SYNTAX)

/** The most digits `round(x, digits)` may keep in a form calculation. */
export const FORM_CALCULATION_MAX_ROUND_DIGITS = 10

/**
 * Why a calculation's parsed formula cannot be written as an Acrobat calculation, or null (FA26,
 * the translatable subset): numbers, field names, `+ - * /`, parentheses, `sum`, `product`,
 * `average`, `min`, `max`, `round` (to whole digits 0 to 10), `abs`, and `if(condition, a, b)`
 * whose condition is one comparison. Everything else (units, `pi`, yes/no values, `and`, `or`,
 * `not`, `floor`, `ceil`, comparisons outside a condition) is refused with the reason.
 */
export function formCalculationTranslationError(ast: FormulaNode): string | null {
  const check = (node: FormulaNode, condition = false): string | null => {
    switch (node.type) {
      case 'number':
        return node.unit === 'number' && !node.unitCode
          ? null
          : `${node.text} has a unit; a form calculation takes plain numbers only.`
      case 'pi':
        return '`pi` is not available in a form calculation; write the number.'
      case 'boolean':
        return 'Yes/no values are not available in a form calculation.'
      case 'text':
        return 'Text is not available in a form calculation.'
      case 'name':
        return null
      case 'named':
        return check(node.body)
      case 'unary':
        return node.op === 'not'
          ? '`not` is not available in a form calculation.'
          : check(node.operand)
      case 'binary': {
        const { op } = node
        if (op === 'and' || op === 'or')
          return `\`${op}\` is not available in a form calculation; use one comparison in if.`
        if (op === '+' || op === '-' || op === '*' || op === '/' || op === '^')
          return check(node.left) ?? check(node.right)
        if (!condition) return 'A comparison can only be the condition of if(condition, a, b).'
        return check(node.left) ?? check(node.right)
      }
      case 'call': {
        const { fn, args } = node
        if (fn === 'floor' || fn === 'ceil')
          return `\`${fn}\` is not available in a form calculation; use round.`
        if (
          fn === 'roundup' ||
          fn === 'rounddown' ||
          fn === 'select' ||
          fn === 'band' ||
          fn === 'lookup' ||
          fn === 'convert'
        )
          return `\`${fn}\` is not available in a form calculation.`
        if (fn === 'if') {
          const test = args[0]
          if (test.type !== 'binary' || ['+', '-', '*', '/', '^', 'and', 'or'].includes(test.op))
            return check(test, false) ?? 'The condition of if must be a comparison (a > b).'
          return check(test, true) ?? check(args[1]) ?? check(args[2])
        }
        if (fn === 'round' && args.length === 2) {
          const digits = args[1]
          if (
            digits.type !== 'number' ||
            digits.unit !== 'number' ||
            !Number.isInteger(digits.value) ||
            digits.value > FORM_CALCULATION_MAX_ROUND_DIGITS
          )
            return `The digits of round(x, digits) must be a whole number from 0 to ${FORM_CALCULATION_MAX_ROUND_DIGITS}.`
          return check(args[0])
        }
        for (const arg of args) {
          const error = check(arg)
          if (error) return error
        }
        return null
      }
    }
  }
  return check(ast)
}

/**
 * Why the calculation `formula` of the field `fieldName` cannot be kept, or null: syntax, names
 * that are no field of `names` (or the field itself), and the translation check.
 */
export function formCalculationError(
  fieldName: string,
  formula: string,
  names: ReadonlySet<string>,
): string | null {
  if (!formula.trim()) return `The calculation of "${fieldName}" is empty.`
  const parsed = parseFormCalculation(formula)
  if (!parsed.ok) return `The calculation of "${fieldName}": ${parsed.error}`
  for (const name of formulaDependencies(parsed.ast)) {
    if (name === fieldName) return `The calculation of "${fieldName}" reads the field itself.`
    if (!names.has(name))
      return `The calculation of "${fieldName}" reads "${name}", which is no field.`
  }
  const untranslatable = formCalculationTranslationError(parsed.ast)
  return untranslatable ? `The calculation of "${fieldName}": ${untranslatable}` : null
}

/** What the calculation checks read of a field. */
export type FormCalculationField = Pick<PdfFormFieldRecord, 'name' | 'calculate'>

/** The field names each calculation reads, for the fields whose calculation parses. */
function calculationReads(fields: readonly FormCalculationField[]): Map<string, string[]> {
  const reads = new Map<string, string[]>()
  for (const field of fields) {
    if (field.calculate === undefined) continue
    const parsed = parseFormCalculation(field.calculate)
    if (parsed.ok) reads.set(field.name, formulaDependencies(parsed.ast))
  }
  return reads
}

/**
 * The first calculation cycle among `fields` as the names along it (`['a', 'b', 'a']`), or null.
 * Names are compared exactly, as PDF does.
 */
export function formCalculationCycle(fields: readonly FormCalculationField[]): string[] | null {
  const reads = calculationReads(fields)
  const state = new Map<string, 'open' | 'done'>()
  const path: string[] = []
  const visit = (name: string): string[] | null => {
    const now = state.get(name)
    if (now === 'done') return null
    if (now === 'open') return [...path.slice(path.indexOf(name)), name]
    state.set(name, 'open')
    path.push(name)
    for (const next of reads.get(name) ?? []) {
      const cycle = reads.has(next) ? visit(next) : null
      if (cycle) return cycle
    }
    path.pop()
    state.set(name, 'done')
    return null
  }
  for (const name of reads.keys()) {
    const cycle = visit(name)
    if (cycle) return cycle
  }
  return null
}

/**
 * The calculated fields' names in calculation order (each after the fields it reads), as `/CO`
 * wants; null when there is a cycle.
 */
export function formCalculationOrder(fields: readonly FormCalculationField[]): string[] | null {
  if (formCalculationCycle(fields)) return null
  const reads = calculationReads(fields)
  const order: string[] = []
  const done = new Set<string>()
  const visit = (name: string) => {
    if (done.has(name)) return
    done.add(name)
    for (const next of reads.get(name) ?? []) if (reads.has(next)) visit(next)
    order.push(name)
  }
  for (const name of reads.keys()) visit(name)
  return order
}

// ---------------------------------------------------------------------------------------------
// Validation

const FORM_KEYS = keysOf<PdfOwnedForm>()(['adoptedFrom', 'fields', 'tabOrder'])
const FIELD_KEYS = keysOf<PdfFormFieldRecord>()([
  'id',
  'name',
  'kind',
  'tooltip',
  'required',
  'readOnly',
  'noExport',
  'defaultValue',
  'text',
  'choice',
  'format',
  'calculate',
  'link',
  'button',
  'fileRef',
  'widgets',
])
const WIDGET_KEYS = keysOf<PdfFormWidgetRecord>()([
  'id',
  'pageId',
  'box',
  'rotation',
  'style',
  'onValue',
  'locked',
  'fileRef',
])
const BOX_KEYS = keysOf<PdfFormBox>()(['minX', 'minY', 'maxX', 'maxY'])
const REF_KEYS = keysOf<PdfFormObjectRef>()(['objectNumber', 'generation'])
const FILE_REF_KEYS = keysOf<PdfFormFileRef>()(['objectNumber', 'generation', 'unchanged'])
const STYLE_KEYS = keysOf<PdfFormWidgetStyle>()([
  'font',
  'fontSize',
  'textColor',
  'borderColor',
  'borderWidth',
  'borderStyle',
  'fillColor',
  'checkStyle',
])
const TEXT_KEYS = keysOf<PdfFormTextOptions>()([
  'multiline',
  'comb',
  'maxLength',
  'password',
  'scroll',
  'align',
])
const CHOICE_KEYS = keysOf<PdfFormChoiceOptions>()(['options', 'editable', 'multiSelect', 'sort'])
const OPTION_KEYS = keysOf<PdfFormChoiceOption>()(['value', 'label'])
const RANGE_KEYS = keysOf<PdfFieldRange>()(['min', 'max'])
const BUTTON_KEYS = keysOf<PdfFormButton>()(['label', 'imageAssetId', 'action'])

const isFlag = (value: unknown) => value === undefined || typeof value === 'boolean'
const isWholeNumber = (value: unknown): value is number =>
  isFiniteNumber(value) && Number.isInteger(value) && value >= 0

function unsupported(where: string, value: Record<string, unknown>, keys: readonly string[]) {
  const extra = unsupportedKeys(value, keys)
  return extra.length ? [`${where} has unsupported fields: ${extra.join(', ')}.`] : []
}

function objectRefErrors(where: string, value: unknown, keys: readonly string[]): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors = unsupported(where, value, keys)
  if (
    !isWholeNumber(value.objectNumber) ||
    value.objectNumber < 1 ||
    !isWholeNumber(value.generation)
  )
    errors.push(`${where} needs an object number and generation.`)
  return errors
}

function styleErrors(where: string, style: unknown): string[] {
  if (!isPlainObject(style)) return [`${where} needs its style.`]
  const errors = unsupported(where, style, STYLE_KEYS)
  if (!isOneOf(PDF_FORM_FONTS, style.font)) errors.push(`${where} needs a font.`)
  if (
    style.fontSize !== 'auto' &&
    !(
      isFiniteNumber(style.fontSize) &&
      style.fontSize >= PDF_FORM_FONT_SIZE_MIN_PT &&
      style.fontSize <= PDF_FORM_FONT_SIZE_MAX_PT
    )
  )
    errors.push(
      `${where} needs a font size: auto or ${PDF_FORM_FONT_SIZE_MIN_PT} to ${PDF_FORM_FONT_SIZE_MAX_PT} pt.`,
    )
  if (!isMarkupColor(style.textColor)) errors.push(`${where} needs a text color.`)
  if (style.borderColor !== undefined && !isMarkupColor(style.borderColor))
    errors.push(`${where} has a border color that is not a color.`)
  if (style.fillColor !== undefined && !isMarkupColor(style.fillColor))
    errors.push(`${where} has a fill that is not a color.`)
  if (!isFiniteNumber(style.borderWidth) || style.borderWidth < 0)
    errors.push(`${where} needs a border width of 0 or more.`)
  if (!isOneOf(PDF_FORM_BORDER_STYLES, style.borderStyle))
    errors.push(`${where} needs a border style.`)
  if (style.checkStyle !== undefined && !isOneOf(PDF_FORM_CHECK_STYLES, style.checkStyle))
    errors.push(`${where} has an unknown check style.`)
  return errors
}

function widgetErrors(
  where: string,
  widget: unknown,
  kind: unknown,
  pageIds: ReadonlySet<string>,
): string[] {
  if (!isPlainObject(widget)) return [`${where} must be an object.`]
  const errors = unsupported(where, widget, WIDGET_KEYS)
  if (!isSafeId(widget.id)) errors.push(`${where} needs an id.`)
  if (!isSafeId(widget.pageId) || !pageIds.has(widget.pageId))
    errors.push(`${where} needs a page of the document.`)
  const box = widget.box
  if (!isPlainObject(box)) errors.push(`${where} needs its box.`)
  else {
    errors.push(...unsupported(`${where}'s box`, box, BOX_KEYS))
    if (
      !BOX_KEYS.every((key) => isFiniteNumber(box[key])) ||
      !((box.maxX as number) > (box.minX as number) && (box.maxY as number) > (box.minY as number))
    )
      errors.push(`${where} needs a box with a width and a height.`)
  }
  if (!isOneOf(PDF_FORM_WIDGET_ROTATIONS, widget.rotation))
    errors.push(`${where} turns by 0, 90, 180 or 270 degrees only.`)
  errors.push(...styleErrors(`${where}'s style`, widget.style))
  if (widget.onValue !== undefined) {
    if (kind !== 'checkbox' && kind !== 'radio')
      errors.push(`${where} has an on value, which only checkboxes and radio buttons have.`)
    else if (!isNonBlankText(widget.onValue) || widget.onValue === 'Off')
      errors.push(`${where} needs an on value that is not blank or "Off".`)
  } else if (kind === 'radio') errors.push(`${where} is a radio button and needs its value.`)
  if (!isFlag(widget.locked)) errors.push(`${where}'s lock must be true or false.`)
  if (widget.fileRef !== undefined)
    errors.push(...objectRefErrors(`${where}'s file object`, widget.fileRef, REF_KEYS))
  return errors
}

function rangeErrors(where: string, range: unknown): string[] {
  if (range === undefined) return []
  if (!isPlainObject(range)) return [`${where}'s range must be an object.`]
  const errors = unsupported(`${where}'s range`, range, RANGE_KEYS)
  const { min, max } = range
  if ((min !== undefined && !isFiniteNumber(min)) || (max !== undefined && !isFiniteNumber(max)))
    errors.push(`${where}'s range ends must be numbers.`)
  else if (min === undefined && max === undefined) errors.push(`${where}'s range needs an end.`)
  else if (min !== undefined && max !== undefined && (min as number) > (max as number))
    errors.push(`${where}'s range starts above its end.`)
  return errors
}

function formatErrors(where: string, format: unknown): string[] {
  if (!isPlainObject(format)) return [`${where}'s format must be an object.`]
  const bad = [`${where} has an unknown format.`]
  const decimals = (value: unknown) => isWholeNumber(value) && value <= 10
  switch (format.kind) {
    case 'number': {
      const errors = unsupported(`${where}'s format`, format, [
        'kind',
        'decimals',
        'separator',
        'negative',
        'currency',
        'range',
      ])
      if (!decimals(format.decimals)) errors.push(`${where}'s format needs 0 to 10 decimals.`)
      if (!isOneOf(PDF_FIELD_NUMBER_SEPARATORS, format.separator))
        errors.push(`${where}'s format needs a separator style.`)
      if (!isOneOf(PDF_FIELD_NEGATIVE_STYLES, format.negative))
        errors.push(`${where}'s format needs a negative style.`)
      const currency = format.currency
      if (
        currency !== undefined &&
        !(
          isPlainObject(currency) &&
          unsupportedKeys(currency, ['symbol', 'position']).length === 0 &&
          typeof currency.symbol === 'string' &&
          (currency.position === 'before' || currency.position === 'after')
        )
      )
        errors.push(`${where}'s currency needs a symbol and a side.`)
      errors.push(...rangeErrors(where, format.range))
      return errors
    }
    case 'percent': {
      const errors = unsupported(`${where}'s format`, format, [
        'kind',
        'decimals',
        'separator',
        'range',
      ])
      if (!decimals(format.decimals)) errors.push(`${where}'s format needs 0 to 10 decimals.`)
      if (!isOneOf(PDF_FIELD_NUMBER_SEPARATORS, format.separator))
        errors.push(`${where}'s format needs a separator style.`)
      errors.push(...rangeErrors(where, format.range))
      return errors
    }
    case 'date':
    case 'time': {
      const errors = unsupported(`${where}'s format`, format, ['kind', 'pattern'])
      if (!isNonBlankText(format.pattern)) errors.push(`${where}'s format needs a pattern.`)
      return errors
    }
    case 'special': {
      const errors = unsupported(`${where}'s format`, format, ['kind', 'special'])
      if (!isOneOf(PDF_FIELD_SPECIAL_FORMATS, format.special))
        errors.push(`${where}'s format needs a special kind.`)
      return errors
    }
    default:
      return bad
  }
}

function linkErrors(where: string, link: unknown): string[] {
  if (!isPlainObject(link)) return [`${where}'s link must be an object.`]
  switch (link.source) {
    case 'document': {
      const errors = unsupported(`${where}'s link`, link, ['source', 'item'])
      if (!isOneOf(PDF_FIELD_DOCUMENT_ITEMS, link.item))
        errors.push(`${where}'s link needs a document item.`)
      return errors
    }
    case 'takeoff': {
      const errors = unsupported(`${where}'s link`, link, [
        'source',
        'measurementTypeId',
        'quantity',
        'zoneId',
        'zoneField',
        'zone',
      ])
      if (!isSafeId(link.measurementTypeId)) errors.push(`${where}'s link needs a condition.`)
      if (link.quantity !== 1 && link.quantity !== 2 && link.quantity !== 3)
        errors.push(`${where}'s link needs Quantity 1, 2 or 3.`)
      if (link.zoneId !== undefined && !isSafeId(link.zoneId))
        errors.push(`${where}'s link has a zone that is not an id.`)
      const zone = link.zone
      if (
        zone !== undefined &&
        !(
          isPlainObject(zone) &&
          unsupportedKeys(zone, ['zoneSetId', 'value']).length === 0 &&
          isSafeId(zone.zoneSetId) &&
          typeof zone.value === 'string'
        )
      )
        errors.push(`${where}'s link needs a zone set and a value for its zone value.`)
      const zoneField = link.zoneField
      if (
        zoneField !== undefined &&
        !(
          isPlainObject(zoneField) &&
          unsupportedKeys(zoneField, ['fieldId', 'value']).length === 0 &&
          typeof zoneField.fieldId === 'string' &&
          zoneField.fieldId !== '' &&
          typeof zoneField.value === 'string'
        )
      )
        errors.push(`${where}'s link needs a field and a value for its zone value.`)
      if ([link.zoneId, zone, zoneField].filter((entry) => entry !== undefined).length > 1)
        errors.push(`${where}'s link takes one zone or one zone value, not both.`)
      return errors
    }
    case 'summary-view': {
      const errors = unsupported(`${where}'s link`, link, ['source', 'viewId'])
      if (!isSafeId(link.viewId)) errors.push(`${where}'s link needs a Summary view.`)
      return errors
    }
    case 'set':
      return unsupported(`${where}'s link`, link, ['source'])
    default:
      return [`${where} has an unknown link.`]
  }
}

function buttonErrors(where: string, button: unknown): string[] {
  if (!isPlainObject(button)) return [`${where}'s button must be an object.`]
  const errors = unsupported(`${where}'s button`, button, BUTTON_KEYS)
  if (typeof button.label !== 'string') errors.push(`${where}'s button needs a label.`)
  if (button.imageAssetId !== undefined && !isAssetId(button.imageAssetId))
    errors.push(`${where}'s button image needs an asset id.`)
  const action = button.action
  if (!isPlainObject(action)) errors.push(`${where}'s button needs an action.`)
  else if (action.kind === 'reset' || action.kind === 'print')
    errors.push(...unsupported(`${where}'s button action`, action, ['kind']))
  else if (action.kind === 'uri') {
    errors.push(...unsupported(`${where}'s button action`, action, ['kind', 'uri']))
    if (!isNonBlankText(action.uri)) errors.push(`${where}'s button needs the link it opens.`)
  } else if (action.kind === 'goto') {
    errors.push(...unsupported(`${where}'s button action`, action, ['kind', 'pageId']))
    if (!isSafeId(action.pageId)) errors.push(`${where}'s button needs the page it goes to.`)
  } else errors.push(`${where}'s button has an unknown action.`)
  return errors
}

/** The errors of one field (not its name's uniqueness or calculation; see `ownedFormErrors`). */
function fieldErrors(where: string, field: Record<string, unknown>, pageIds: ReadonlySet<string>) {
  const errors = unsupported(where, field, FIELD_KEYS)
  const kind = field.kind
  if (!isSafeId(field.id)) errors.push(`${where} needs an id.`)
  const nameError = formFieldNameError(field.name)
  if (nameError) errors.push(nameError)
  if (!isOneOf(PDF_FORM_FIELD_KINDS, kind)) {
    errors.push(`${where} has an unknown kind.`)
    return errors
  }
  if (field.tooltip !== undefined && typeof field.tooltip !== 'string')
    errors.push(`${where}'s tooltip must be text.`)
  for (const flag of ['required', 'readOnly', 'noExport'] as const)
    if (!isFlag(field[flag])) errors.push(`${where}'s ${flag} must be true or false.`)

  if (field.text !== undefined) {
    if (kind !== 'text') errors.push(`${where} has text options, which only text fields have.`)
    else if (!isPlainObject(field.text)) errors.push(`${where}'s text options must be an object.`)
    else {
      const text = field.text
      errors.push(...unsupported(`${where}'s text options`, text, TEXT_KEYS))
      for (const flag of ['multiline', 'comb', 'password', 'scroll'] as const)
        if (!isFlag(text[flag])) errors.push(`${where}'s ${flag} must be true or false.`)
      if (text.maxLength !== undefined && !(isWholeNumber(text.maxLength) && text.maxLength > 0))
        errors.push(`${where}'s maximum length must be a whole number above 0.`)
      if (!isOneOf(PDF_FORM_TEXT_ALIGNS, text.align)) errors.push(`${where} needs an alignment.`)
      if (text.comb && (text.maxLength === undefined || text.multiline || text.password))
        errors.push(
          `${where} is a comb field: it needs a maximum length, one line and no password.`,
        )
    }
  } else if (kind === 'text') errors.push(`${where} is a text field and needs its text options.`)

  if (field.choice !== undefined) {
    if (kind !== 'dropdown' && kind !== 'listbox')
      errors.push(`${where} has choices, which only dropdowns and list boxes have.`)
    else if (!isPlainObject(field.choice)) errors.push(`${where}'s choices must be an object.`)
    else {
      const choice = field.choice
      errors.push(...unsupported(`${where}'s choices`, choice, CHOICE_KEYS))
      for (const flag of ['editable', 'multiSelect', 'sort'] as const)
        if (!isFlag(choice[flag])) errors.push(`${where}'s ${flag} must be true or false.`)
      if (choice.editable !== undefined && kind !== 'dropdown')
        errors.push(`${where}: only a dropdown takes typed text.`)
      if (choice.multiSelect !== undefined && kind !== 'listbox')
        errors.push(`${where}: only a list box takes several choices.`)
      if (!Array.isArray(choice.options)) errors.push(`${where} needs its list of choices.`)
      else {
        const values = new Set<string>()
        choice.options.forEach((option, i) => {
          if (
            !isPlainObject(option) ||
            unsupportedKeys(option, OPTION_KEYS).length > 0 ||
            typeof option.value !== 'string' ||
            typeof option.label !== 'string'
          )
            errors.push(`${where}'s choice ${i + 1} needs a value and a label.`)
          else if (values.has(option.value))
            errors.push(`${where} has the choice "${option.value}" twice.`)
          else values.add(option.value)
        })
      }
    }
  } else if (kind === 'dropdown' || kind === 'listbox')
    errors.push(`${where} needs its list of choices.`)

  if (field.format !== undefined) {
    if (kind !== 'text') errors.push(`${where} has a format, which only text fields have.`)
    else errors.push(...formatErrors(where, field.format))
  }
  if (field.calculate !== undefined && kind !== 'text')
    errors.push(`${where} has a calculation, which only text fields have.`)
  if (field.calculate !== undefined && typeof field.calculate !== 'string')
    errors.push(`${where}'s calculation must be text.`)
  if (field.link !== undefined) {
    if (!formFieldHasValue(kind)) errors.push(`${where} holds no value to link.`)
    else errors.push(...linkErrors(where, field.link))
    if (field.calculate !== undefined)
      errors.push(`${where} takes its value from a link or a calculation, not both.`)
  }
  if (field.button !== undefined) {
    if (kind !== 'button') errors.push(`${where} has a button setup, which only buttons have.`)
    else errors.push(...buttonErrors(where, field.button))
  } else if (kind === 'button') errors.push(`${where} is a button and needs its label and action.`)
  if (field.fileRef !== undefined) {
    errors.push(...objectRefErrors(`${where}'s file object`, field.fileRef, FILE_REF_KEYS))
    if (isPlainObject(field.fileRef) && typeof field.fileRef.unchanged !== 'boolean')
      errors.push(`${where}'s file object needs whether it is unchanged.`)
  }

  if (!Array.isArray(field.widgets) || !field.widgets.length)
    errors.push(`${where} needs at least one widget.`)
  else {
    field.widgets.forEach((widget, i) =>
      errors.push(...widgetErrors(`${where}'s widget ${i + 1}`, widget, kind, pageIds)),
    )
    if (kind === 'radio') {
      const values = new Set<unknown>()
      for (const widget of field.widgets as Record<string, unknown>[]) {
        if (widget?.onValue === undefined) continue
        if (values.has(widget.onValue))
          errors.push(`${where} has two radio buttons with the value "${String(widget.onValue)}".`)
        values.add(widget.onValue)
      }
    }
  }

  if (field.defaultValue !== undefined) {
    const value = field.defaultValue
    if (!isPdfFormValue(value) || !formValueFitsKind(kind, value))
      errors.push(`${where}'s default value does not suit a ${kind} field.`)
    else if (kind === 'radio' && Array.isArray(field.widgets)) {
      const radio = (value as { radio: string }).radio
      if (!(field.widgets as Record<string, unknown>[]).some((w) => w?.onValue === radio))
        errors.push(`${where}'s default value is none of its buttons.`)
    }
  }
  return errors
}

/**
 * The errors of `records.form`; empty when valid (absent is valid). `pageIds` are the document's
 * pages and earlier page versions (a widget may stay on an earlier version, as markups do).
 */
export function ownedFormErrors(value: unknown, pageIds: ReadonlySet<string>): string[] {
  if (value === undefined) return []
  if (!isPlainObject(value)) return ['The form must be an object.']
  const errors = unsupported('The form', value, FORM_KEYS)
  if (value.adoptedFrom !== undefined && !isAssetId(value.adoptedFrom))
    errors.push('The form’s adopted source needs an asset id.')
  if (!Array.isArray(value.fields)) {
    errors.push('The form needs its fields.')
    return errors
  }
  const fieldIds = new Set<string>()
  const widgetIds = new Set<string>()
  const names: string[] = []
  const valid: PdfFormFieldRecord[] = []
  value.fields.forEach((field, i) => {
    const where =
      isPlainObject(field) && typeof field.name === 'string' && field.name
        ? `The form field "${field.name}"`
        : `Form field ${i + 1}`
    if (!isPlainObject(field)) {
      errors.push(`${where} must be an object.`)
      return
    }
    const own = fieldErrors(where, field, pageIds)
    errors.push(...own)
    if (isSafeId(field.id)) {
      if (fieldIds.has(field.id)) errors.push(`The form has the field id "${field.id}" twice.`)
      fieldIds.add(field.id)
    }
    if (Array.isArray(field.widgets))
      for (const widget of field.widgets)
        if (isPlainObject(widget) && isSafeId(widget.id)) {
          if (widgetIds.has(widget.id) || fieldIds.has(widget.id))
            errors.push(`The form has the id "${widget.id}" twice.`)
          widgetIds.add(widget.id)
        }
    if (typeof field.name === 'string' && !formFieldNameError(field.name)) {
      const clash = formFieldNameClash(field.name, names)
      if (clash) errors.push(clash)
      names.push(field.name)
    }
    if (!own.length) valid.push(field as unknown as PdfFormFieldRecord)
  })
  for (const id of fieldIds)
    if (widgetIds.has(id)) errors.push(`The form has the id "${id}" twice.`)

  // Calculations: syntax, names and the translation check per field, then cycles.
  const nameSet = new Set(names)
  for (const field of valid)
    if (field.calculate !== undefined) {
      const error = formCalculationError(field.name, field.calculate, nameSet)
      if (error) errors.push(error)
    }
  const cycle = formCalculationCycle(valid)
  if (cycle) errors.push(`The calculations go round in a circle: ${cycle.join(' → ')}.`)

  // Tab order: per page exactly that page's widgets.
  const tabOrder = value.tabOrder
  if (!isPlainObject(tabOrder)) errors.push('The form needs its Tab order.')
  else {
    // From every widget with an id and a page, so a field's own error is not repeated here.
    const onPage = new Map<string, Set<string>>()
    for (const field of value.fields)
      if (isPlainObject(field) && Array.isArray(field.widgets))
        for (const widget of field.widgets) {
          if (!isPlainObject(widget) || !isSafeId(widget.id) || !isSafeId(widget.pageId)) continue
          const set = onPage.get(widget.pageId) ?? new Set<string>()
          set.add(widget.id)
          onPage.set(widget.pageId, set)
        }
    for (const pageId of Object.keys(tabOrder)) {
      const list = tabOrder[pageId]
      const expected = onPage.get(pageId)
      if (!Array.isArray(list) || !list.every(isSafeId))
        errors.push(`The Tab order of page "${pageId}" must be a list of widget ids.`)
      else if (
        !expected ||
        list.length !== expected.size ||
        new Set(list).size !== list.length ||
        !list.every((id) => expected.has(id))
      )
        errors.push(`The Tab order of page "${pageId}" must list exactly that page's widgets.`)
    }
    if (errors.length === 0)
      for (const pageId of onPage.keys())
        if (!Object.hasOwn(tabOrder, pageId))
          errors.push(`The Tab order is missing page "${pageId}".`)
  }
  return errors
}

// ---------------------------------------------------------------------------------------------
// The funnel's follow-up (FA19)

/** Structural equality of saved values; absent and `undefined` keys are equal. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((item, i) => same(item, other[i]))
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  for (const key in x) if (!same(x[key], y[key])) return false
  for (const key in y) if (!(key in x) && y[key] !== undefined) return false
  return true
}

/** A field without what does not change its file object: its lock and the `unchanged` flag. */
function comparable(field: PdfFormFieldRecord): unknown {
  const { fileRef: _ref, widgets, ...rest } = field
  return { ...rest, widgets: widgets.map(({ locked: _locked, ...widget }) => widget) }
}

/**
 * Clears `fileRef.unchanged` on every adopted field the command changed (its properties or
 * widgets; the lock excepted), so no command needs to remember it. A field that was not in the
 * base form (adopted by this command) keeps its flag. Run by the PDF funnel's reconcile step.
 */
export function markFormFieldEdits(base: PdfDocument, candidate: PdfDocument): void {
  const fields = candidate.records.form?.fields
  const before = base.records.form?.fields
  if (!fields || !before) return
  let byId: Map<string, PdfFormFieldRecord> | null = null
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]
    if (!field.fileRef?.unchanged) continue
    byId ??= new Map(before.map((item) => [item.id, item]))
    const old = byId.get(field.id)
    if (old && old !== field && !same(comparable(old), comparable(field)))
      fields[i] = { ...field, fileRef: { ...field.fileRef, unchanged: false } }
  }
}
